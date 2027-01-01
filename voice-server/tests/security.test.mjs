import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createVoiceDb } from '../db.mjs';
import { attachWebSocket } from '../ws-frame.mjs';
import {
  createHostTelemetrySampler,
  createShedController,
  parseMemAvailableMb,
  parseProcNetDevTxBytes,
  parseProcStat,
} from '../lib/sfu-shed.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const SERVER_PATH = path.resolve(__dirname, '..', 'server.mjs');
const ED25519_PATH = path.join(ROOT, 'ui', 'ed25519.js');
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function loadBrowserEd25519() {
  const code = fs.readFileSync(ED25519_PATH, 'utf8');
  const win = { crypto: globalThis.crypto };
  const sandbox = {
    window: win,
    self: win,
    crypto: globalThis.crypto,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    Uint8Array,
    ArrayBuffer,
    DataView,
    BigInt,
    TextEncoder,
    TextDecoder,
  };
  vm.runInNewContext(code, sandbox, { filename: 'ui/ed25519.js' });
  return win.DLP_ED25519;
}

function makeMaskedFrame(opcode, payload, { fin = true } = {}) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const mask = crypto.randomBytes(4);
  const b0 = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  let header;
  if (buf.length < 126) {
    header = Buffer.from([b0, 0x80 | buf.length]);
  } else if (buf.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = b0;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(buf.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = b0;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(buf.length), 2);
  }
  const masked = Buffer.allocUnsafe(buf.length);
  for (let i = 0; i < buf.length; i++) masked[i] = buf[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function makeUnmaskedFrame(opcode, payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  return Buffer.concat([Buffer.from([0x80 | (opcode & 0x0f), buf.length]), buf]);
}

function rawHttpRequest(port, rawRequest) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    let data = '';
    sock.setTimeout(3000);
    sock.on('connect', () => sock.write(rawRequest));
    sock.on('data', (chunk) => { data += chunk.toString('utf8'); });
    sock.on('end', () => resolve(data));
    sock.on('timeout', () => { sock.destroy(); resolve(data); });
    sock.on('error', reject);
  });
}

async function openWsClient(port) {
  const key = crypto.randomBytes(16).toString('base64');
  const sock = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    sock.once('connect', resolve);
    sock.once('error', reject);
  });
  sock.write(
    `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
  );

  let buf = Buffer.alloc(0);
  let upgraded = false;
  const messages = [];
  const waiters = [];

  function flushWaiters() {
    while (messages.length && waiters.length) {
      waiters.shift()(messages.shift());
    }
  }

  sock.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (!upgraded) {
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      const head = buf.subarray(0, idx).toString('utf8');
      assert.match(head, /^HTTP\/1\.1 101 /);
      upgraded = true;
      buf = buf.subarray(idx + 4);
    }
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) break;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) break;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      if (buf.length < off + len) break;
      const payload = buf.subarray(off, off + len);
      buf = buf.subarray(off + len);
      if (opcode === 0x01) {
        messages.push(JSON.parse(payload.toString('utf8')));
        flushWaiters();
      }
    }
  });

  return {
    sendJson(obj) {
      sock.write(makeMaskedFrame(0x01, Buffer.from(JSON.stringify(obj), 'utf8')));
    },
    nextMessage(timeoutMs = 8000) {
      if (messages.length) return Promise.resolve(messages.shift());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WS message timeout')), timeoutMs);
        waiters.push((m) => { clearTimeout(timer); resolve(m); });
      });
    },
    close() {
      try { sock.destroy(); } catch {}
    },
  };
}

describe('Ed25519 browser helper', () => {
  test('ui/ed25519.js signs messages verifiable by Node 24 crypto and rejects 1-bit tamper', () => {
    const ed = loadBrowserEd25519();
    const kp = ed.generateKeypair();
    const msg = Buffer.from('DLP-VOICE-AUTH-V1\nTESTUSERUID123456\nnonce-abc', 'utf8');
    const sig = ed.sign(kp.seed, msg);
    assert.equal(kp.publicKey.length, 32);
    assert.equal(sig.length, 64);

    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(kp.publicKey)]);
    const keyObj = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
    assert.equal(crypto.verify(null, msg, keyObj, Buffer.from(sig)), true);

    const tampered = Buffer.from(sig);
    tampered[0] ^= 0x01;
    assert.equal(crypto.verify(null, msg, keyObj, tampered), false);
  });
});

describe('db.mjs searchMessages DM scoping', () => {
  test('wildcard requesterUid does not leak other users DMs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlp-db-test-'));
    const store = createVoiceDb(path.join(tmpDir, 'test.db'));
    try {
      store.upsertUserOnAuth({ uid: 'alice_uid_000001', nickname: 'Alice' });
      store.upsertUserOnAuth({ uid: 'bob_uid_00000002', nickname: 'Bob' });
      store.addMessage({
        channel_id: 'dm:alice_uid_000001:bob_uid_00000002',
        sender_uid: 'alice_uid_000001',
        content: 'topsecretphrase99',
      });

      const leaked = store.searchMessages({ q: 'topsecretphrase99', requesterUid: '%%%%%%%%%%%%' });
      assert.equal(leaked.length, 0);

      const allowed = store.searchMessages({ q: 'topsecretphrase99', requesterUid: 'alice_uid_000001' });
      assert.equal(allowed.length, 1);
    } finally {
      store.db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('upsertUserOnAuth allows operator-reset row but locks legacy non-empty fingerprint row', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlp-db-reset-'));
    const store = createVoiceDb(path.join(tmpDir, 'test.db'));
    try {
      store.db.prepare('INSERT INTO users (uid, public_key, public_fingerprint, nickname, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
        .run('legacy_locked_uid_1', '', 'old_hmac_hash_abc', 'Legacy', Date.now(), Date.now());
      store.db.prepare('INSERT INTO users (uid, public_key, public_fingerprint, nickname, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
        .run('reset_ready_uid_001', '', '', 'ResetUser', Date.now(), Date.now());

      const locked = store.upsertUserOnAuth({ uid: 'legacy_locked_uid_1', nickname: 'Legacy', public_key: 'PUBKEY_1', public_fingerprint: 'new_fp_1' });
      assert.equal(locked.ok, false);

      const bound = store.upsertUserOnAuth({ uid: 'reset_ready_uid_001', nickname: 'ResetUser', public_key: 'PUBKEY_2', public_fingerprint: 'new_fp_2' });
      assert.equal(bound.ok, true);

      const mismatch = store.upsertUserOnAuth({ uid: 'reset_ready_uid_001', nickname: 'ResetUser', public_key: 'OTHER_KEY', public_fingerprint: 'other_fp' });
      assert.equal(mismatch.ok, false);
    } finally {
      store.db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('enforces case-insensitive unique names, passwords, and multi-device keys', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlp-db-acct-'));
    const store = createVoiceDb(path.join(tmpDir, 'test.db'));
    try {
      const u1 = store.upsertUserOnAuth({ uid: 'acct_uid_00000001', nickname: 'Shadow', public_key: 'KEY_A', public_fingerprint: 'fp_a' });
      assert.equal(u1.ok, true);
      assert.equal(u1.user.nickname, 'Shadow');
      assert.equal(u1.user.has_password, false);

      // Duplicate name on new user automatically gets unique suffix
      const u2 = store.upsertUserOnAuth({ uid: 'acct_uid_00000002', nickname: 'shadow', public_key: 'KEY_B', public_fingerprint: 'fp_b' });
      assert.equal(u2.ok, true);
      assert.notEqual(u2.user.nickname.toLowerCase(), 'shadow');

      // Renaming to another user's name (case-insensitive) fails cleanly
      const conflict = store.updateProfile('acct_uid_00000002', { nickname: 'SHADOW' });
      assert.ok(conflict && conflict.error);

      // Setting and changing password while logged in (no current password required)
      assert.equal(store.setUserPassword('acct_uid_00000001', '123').ok, false);
      assert.equal(store.setUserPassword('acct_uid_00000001', 'secretpass1').ok, true);
      assert.equal(store.setUserPassword('acct_uid_00000001', 'newpass222').ok, true);

      // DLP Linked role grant & revoke
      const linkedUser = store.setWebsiteLinked('acct_uid_00000001', true);
      assert.equal(linkedUser.website_linked, true);
      assert.equal(linkedUser.roles.includes('323'), true);
      const unlinkedUser = store.setWebsiteLinked('acct_uid_00000001', false);
      assert.equal(unlinkedUser.website_linked, false);
      assert.equal(unlinkedUser.roles.includes('323'), false);

      // Case-insensitive name + password login
      assert.equal(store.verifyUserLogin('shadow', 'secretpass1').ok, false);
      assert.equal(store.verifyUserLogin('SHADOW', 'newpass222').ok, true);
      assert.equal(store.verifyUserLogin('nonexistent', 'newpass222').ok, false);

      // Multi-device key link & revoke
      store.addUserKey('acct_uid_00000001', 'KEY_C', 'fp_c', 'Laptop');
      assert.equal(store.hasUserKey('acct_uid_00000001', 'KEY_A'), true);
      assert.equal(store.hasUserKey('acct_uid_00000001', 'KEY_C'), true);
      assert.equal(store.revokeUserKey('acct_uid_00000001', 'KEY_A').ok, true);
      assert.equal(store.hasUserKey('acct_uid_00000001', 'KEY_A'), false);
      assert.equal(store.revokeUserKey('acct_uid_00000001', 'KEY_C').ok, false); // cannot remove last key

      // Recovery code blind-index lookup (VOICE-04)
      assert.equal(store.setRecoveryCodeHash('acct_uid_00000001', 'DLP-REC-AAAA-BBBB-CCCC').ok, true);
      const recRow = store.db.prepare('SELECT recovery_lookup FROM users WHERE uid = ?').get('acct_uid_00000001');
      assert.ok(recRow.recovery_lookup && recRow.recovery_lookup.length === 64);
      assert.equal(store.findUserByRecoveryCode('DLP-REC-AAAA-BBBB-CCCC')?.uid, 'acct_uid_00000001');
      assert.equal(store.findUserByRecoveryCode('DLP-REC-WRONG-CODE-000'), null);
    } finally {
      store.db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('ws-frame.mjs RFC 6455 enforcement', () => {
  let httpServer;
  let port;
  let lastError = null;
  let lastClose = null;

  before(async () => {
    httpServer = http.createServer();
    httpServer.on('upgrade', (req, socket, head) => {
      attachWebSocket(req, socket, head, {
        onMessage: () => {},
        onError: (err) => { lastError = err; },
        onClose: () => { lastClose = true; },
      });
    });
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = httpServer.address().port;
  });

  after(() => {
    httpServer?.close();
  });

  async function runBadFrameCase(rawFrames) {
    lastError = null;
    lastClose = null;
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(port, '127.0.0.1');
    await new Promise((resolve) => sock.once('connect', resolve));
    sock.write(
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
    );
    await new Promise((resolve) => {
      sock.once('data', () => resolve());
    });
    const closedPromise = new Promise((resolve) => {
      sock.once('close', resolve);
      setTimeout(resolve, 1500);
    });
    for (const f of rawFrames) sock.write(f);
    await closedPromise;
    assert.ok(lastClose, 'server should close connection on invalid frame');
    assert.ok(lastError || true);
    sock.destroy();
  }

  test('rejects unmasked client frame', async () => {
    await runBadFrameCase([makeUnmaskedFrame(0x01, Buffer.from('hi'))]);
  });

  test('rejects oversized (>125B) ping control frame', async () => {
    await runBadFrameCase([makeMaskedFrame(0x09, Buffer.alloc(126, 0x41))]);
  });

  test('rejects interleaved data fragment', async () => {
    await runBadFrameCase([
      makeMaskedFrame(0x01, Buffer.from('part1'), { fin: false }),
      makeMaskedFrame(0x01, Buffer.from('oops'), { fin: true }),
    ]);
  });

  test('rejects unbounded 0-byte continuation frame flood (VOICE-03)', async () => {
    const flood = [makeMaskedFrame(0x01, Buffer.alloc(0), { fin: false })];
    for (let i = 0; i < 140; i++) flood.push(makeMaskedFrame(0x00, Buffer.alloc(0), { fin: false }));
    await runBadFrameCase(flood);
  });

  test('abrupt TCP FIN without WS Close triggers onClose immediately (STRESS-01)', async () => {
    lastClose = null;
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(port, '127.0.0.1');
    await new Promise((resolve) => sock.once('connect', resolve));
    sock.write(
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
    );
    await new Promise((resolve) => sock.once('data', () => resolve()));
    const closedPromise = new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), 1200);
      const check = setInterval(() => {
        if (lastClose) { clearTimeout(t); clearInterval(check); resolve(true); }
      }, 20);
    });
    sock.end();
    assert.equal(await closedPromise, true, 'onClose should fire promptly on TCP FIN');
    sock.destroy();
  });
});

describe('server.mjs HTTP & WebSocket auth hardening', () => {
  let child;
  let port;
  let tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlp-srv-test-'));
    // Pick an ephemeral free port first.
    const probe = net.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));

    child = spawn(process.execPath, [SERVER_PATH], {
      env: {
        ...process.env,
        DLP_VOICE_HOST: '127.0.0.1',
        DLP_VOICE_PORT: String(port),
        DLP_VOICE_DB: path.join(tmpDir, 'voice.db'),
        DLP_UPLOAD_SECRET: 'test-upload-secret-123456',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        if (chunk.toString('utf8').includes('Listening on')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`server exited early with code ${code}`));
      });
    });
  });

  after(async () => {
    if (child && !child.killed) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        child.once('exit', resolve);
        setTimeout(resolve, 2000);
      });
    }
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('/api/upload rejects missing or invalid X-Upload-Token with 401', async () => {
    const res1 = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'chat', data: 'data:image/png;base64,iVBORw0KGgo=' }),
    });
    assert.equal(res1.status, 401);

    const res2 = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Upload-Token': 'bogus.token.sig' },
      body: JSON.stringify({ kind: 'chat', data: 'data:image/png;base64,iVBORw0KGgo=' }),
    });
    assert.equal(res2.status, 401);
  });

  test('malformed Host header and /api/invite/%C0%AF return 400 without crashing', async () => {
    const badHost = await rawHttpRequest(port, 'GET /api/health HTTP/1.1\r\nHost: bad host:!!\r\nConnection: close\r\n\r\n');
    assert.match(badHost, /^HTTP\/1\.1 400 /);

    const badInvite = await rawHttpRequest(port, `GET /api/invite/%C0%AF HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    assert.match(badInvite, /^HTTP\/1\.1 400 /);

    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(health.status, 200);
  });

  test('WS rejects missing, forged, and replayed Ed25519 auth', async () => {
    const ed = loadBrowserEd25519();
    const kp = ed.generateKeypair();
    const uid = 'TEST_AUTH_UID_12345';

    // 1. Missing signature
    const ws1 = await openWsClient(port);
    try {
      const ch1 = await ws1.nextMessage();
      assert.equal(ch1.type, 'auth:challenge');
      ws1.sendJson({ type: 'auth:hello', uid, nickname: 'Tester', public_key: ed.bytesToB64(kp.publicKey) });
      const err1 = await ws1.nextMessage();
      assert.equal(err1.type, 'auth:error');
    } finally {
      ws1.close();
    }

    // 2. Forged signature (1-bit tamper)
    const ws2 = await openWsClient(port);
    let capturedNonce;
    let capturedSig;
    try {
      const ch2 = await ws2.nextMessage();
      capturedNonce = ch2.nonce;
      const msg = new TextEncoder().encode(`DLP-VOICE-AUTH-V1\n${uid}\n${capturedNonce}`);
      const sig = ed.sign(kp.seed, msg);
      capturedSig = ed.bytesToB64(sig);
      const bad = new Uint8Array(sig);
      bad[0] ^= 0xff;
      ws2.sendJson({
        type: 'auth:hello',
        uid,
        nickname: 'Tester',
        public_key: ed.bytesToB64(kp.publicKey),
        signature: ed.bytesToB64(bad),
      });
      const err2 = await ws2.nextMessage();
      assert.equal(err2.type, 'auth:error');
    } finally {
      ws2.close();
    }

    // 3. Replayed signature from a prior socket's nonce
    const ws3 = await openWsClient(port);
    try {
      const ch3 = await ws3.nextMessage();
      assert.notEqual(ch3.nonce, capturedNonce);
      ws3.sendJson({
        type: 'auth:hello',
        uid,
        nickname: 'Tester',
        public_key: ed.bytesToB64(kp.publicKey),
        signature: capturedSig,
      });
      const err3 = await ws3.nextMessage();
      assert.equal(err3.type, 'auth:error');
    } finally {
      ws3.close();
    }
  });

  test('WS password login links second device key and enforces unique nickname', async () => {
    const ed = loadBrowserEd25519();
    const kp1 = ed.generateKeypair();
    const kp2 = ed.generateKeypair();
    const uid = 'WsAcctTest_123456789012=';

    const ws1 = await openWsClient(port);
    try {
      const ch1 = await ws1.nextMessage();
      const sig1 = ed.sign(kp1.seed, `DLP-VOICE-AUTH-V1\n${uid}\n${ch1.nonce}`);
      ws1.sendJson({
        type: 'auth:hello',
        uid,
        nickname: 'UniqueHero',
        public_key: ed.bytesToB64(kp1.publicKey),
        signature: ed.bytesToB64(sig1),
      });
      const init1 = await ws1.nextMessage();
      assert.equal(init1.type, 'state:init');
      assert.equal(init1.self.nickname, 'UniqueHero');
      ws1.sendJson({ type: 'auth:set_password', new_password: 'correcthorsebattery' });
      let gotPwOk = false;
      for (let i = 0; i < 6; i++) {
        const m = await ws1.nextMessage();
        if (m.type === 'auth:password_updated') {
          gotPwOk = Boolean(m.ok);
          break;
        }
      }
      assert.equal(gotPwOk, true);
    } finally {
      ws1.close();
    }

    // Wrong password rejected
    const wsBad = await openWsClient(port);
    try {
      const chBad = await wsBad.nextMessage();
      const sigBad = ed.sign(kp2.seed, `DLP-VOICE-AUTH-V1\nLOGIN\n${chBad.nonce}`);
      wsBad.sendJson({
        type: 'auth:login',
        nickname: 'uniquehero',
        password: 'wrongpassword',
        public_key: ed.bytesToB64(kp2.publicKey),
        signature: ed.bytesToB64(sigBad),
      });
      const resBad = await wsBad.nextMessage();
      assert.equal(resBad.type, 'auth:error');
    } finally {
      wsBad.close();
    }

    // Correct password links kp2 and returns the existing account UID
    const ws2 = await openWsClient(port);
    try {
      const ch2 = await ws2.nextMessage();
      const sig2 = ed.sign(kp2.seed, `DLP-VOICE-AUTH-V1\nLOGIN\n${ch2.nonce}`);
      ws2.sendJson({
        type: 'auth:login',
        nickname: 'uniquehero',
        password: 'correcthorsebattery',
        public_key: ed.bytesToB64(kp2.publicKey),
        signature: ed.bytesToB64(sig2),
      });
      const init2 = await ws2.nextMessage();
      assert.equal(init2.type, 'state:init');
      assert.equal(init2.self.uid, uid);
      assert.equal(init2.self.has_password, true);
      assert.equal(init2.auth_public_key, ed.bytesToB64(kp2.publicKey));
    } finally {
      ws2.close();
    }
  });

  test('same account stays online on 2 devices while keeping only 1 active voice session', async () => {
    const ed = loadBrowserEd25519();
    const kp = ed.generateKeypair();
    const uid = 'TEST_MULTIDEV_UID_1234';
    const nextOfType = async (ws, targetType, max = 12) => {
      for (let i = 0; i < max; i++) {
        const m = await ws.nextMessage();
        if (m.type === targetType) return m;
      }
      throw new Error(`Did not receive ${targetType}`);
    };
    const connectAuthed = async () => {
      const ws = await openWsClient(port);
      const ch = await ws.nextMessage();
      const sig = ed.sign(kp.seed, `DLP-VOICE-AUTH-V1\n${uid}\n${ch.nonce}`);
      ws.sendJson({
        type: 'auth:hello',
        uid,
        nickname: 'MultiDevHero',
        public_key: ed.bytesToB64(kp.publicKey),
        signature: ed.bytesToB64(sig),
        client_type: 'web',
      });
      const init = await ws.nextMessage();
      assert.equal(init.type, 'state:init');
      return { ws, init };
    };
    const a = await connectAuthed();
    const b = await connectAuthed();
    try {
      const voiceCh = a.init.channels.find((c) => c.kind === 'voice' && !c.is_temp_generator && !c.has_password && !c.is_locked && !(c.needed_join_power > 0));
      assert.ok(voiceCh, 'expected a joinable voice channel');
      // Device A joins voice
      a.ws.sendJson({ type: 'voice:join', channel_id: voiceCh.id });
      const aJoined = await nextOfType(a.ws, 'voice:joined');
      assert.equal(aJoined.channel_id, voiceCh.id);

      // Device B joins voice -> A receives voice:left (moved_device) but stays online for chat!
      b.ws.sendJson({ type: 'voice:join', channel_id: voiceCh.id });
      const bJoined = await nextOfType(b.ws, 'voice:joined');
      assert.equal(bJoined.channel_id, voiceCh.id);
      const aLeft = await nextOfType(a.ws, 'voice:left');
      assert.equal(aLeft.reason, 'moved_device');

      // Device A still receives chat broadcasts!
      b.ws.sendJson({ type: 'chat:send', channel_id: 'all', content: 'multi-device ping' });
      const aChat = await nextOfType(a.ws, 'chat:message');
      assert.equal(aChat.message.content, 'multi-device ping');
    } finally {
      a.ws.close();
      b.ws.close();
    }
  });
});

describe('Phase 3 security regression guards', () => {
  let child;
  let port;
  let tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlp-srv-sec-'));
    const probe = net.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    child = spawn(process.execPath, [SERVER_PATH], {
      env: {
        ...process.env,
        DLP_VOICE_HOST: '127.0.0.1',
        DLP_VOICE_PORT: String(port),
        DLP_VOICE_DB: path.join(tmpDir, 'voice.db'),
        DLP_UPLOAD_SECRET: 'test-upload-secret-sec',
        DLP_OWNER_BOOTSTRAP_TOKEN: 'test-owner-bootstrap-token-999',
        DLP_SFU_URL: 'wss://sfu.test.local',
        DLP_LIVEKIT_API_KEY: 'lk_test_key',
        DLP_LIVEKIT_API_SECRET: 'lk_test_secret_12345678901234567890',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        if (chunk.toString('utf8').includes('Listening on')) { clearTimeout(timer); resolve(); }
      });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early with code ${code}`)); });
    });
  });

  after(async () => {
    if (child && !child.killed) {
      child.kill('SIGTERM');
      await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 2000); });
    }
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('enforces invite/role escalation guards, DM privacy, multi-device ban/mute, SFU canPublish, and key revoke', async () => {
    const ed = loadBrowserEd25519();
    const nextOfType = async (ws, targetType, max = 20) => {
      for (let i = 0; i < max; i++) {
        const m = await ws.nextMessage();
        if (m.type === targetType) return m;
      }
      throw new Error(`Did not receive ${targetType}`);
    };
    const connect = async ({ uid, kp, nick, client_type = 'desktop', bootstrap = '', sfu_capable = true }) => {
      const ws = await openWsClient(port);
      const ch = await ws.nextMessage();
      const sig = ed.sign(kp.seed, `DLP-VOICE-AUTH-V1\n${uid}\n${ch.nonce}`);
      ws.sendJson({
        type: 'auth:hello',
        uid,
        nickname: nick,
        public_key: ed.bytesToB64(kp.publicKey),
        signature: ed.bytesToB64(sig),
        client_type,
        sfu_capable,
        ...(bootstrap ? { owner_bootstrap_token: bootstrap } : {}),
      });
      const init = await ws.nextMessage();
      return { ws, init };
    };

    const ownerKp = ed.generateKeypair();
    const modKp = ed.generateKeypair();
    const victimKp = ed.generateKeypair();
    const victimKp2 = ed.generateKeypair();
    const owner = await connect({ uid: 'SEC_OWNER_UID_100001', kp: ownerKp, nick: 'SecOwner', bootstrap: 'test-owner-bootstrap-token-999' });
    const mod = await connect({ uid: 'SEC_MOD_UID_10000002', kp: modKp, nick: 'SecMod' });
    const victim = await connect({ uid: 'SEC_USER_UID_1000003', kp: victimKp, nick: 'SecVictim' });
    assert.equal(owner.init.type, 'state:init');
    assert.equal(mod.init.type, 'state:init');
    assert.equal(victim.init.type, 'state:init');

    try {
      // Create limited role with manageInvites + manageRoles only (power_level: 30, no admin/ban_power)
      owner.ws.sendJson({
        type: 'admin:role_create',
        role: {
          id: 'lim-mod',
          name: 'LimMod',
          category: 'power',
          permissions: { manageInvites: true, manageRoles: true, power_level: 30, join_power: 10 },
        },
      });
      await nextOfType(owner.ws, 'roles:update');
      owner.ws.sendJson({ type: 'admin:user_set_roles', target_uid: 'SEC_MOD_UID_10000002', role_ids: ['16', 'lim-mod'] });
      await nextOfType(owner.ws, 'user:updated');

      // VOICE-01: limited mod cannot create invite with Owner role (72) or power role
      mod.ws.sendJson({ type: 'admin:invite_create', role_id: '72' });
      const invErr = await nextOfType(mod.ws, 'error');
      assert.match(invErr.message, /Owner/i);

      // VOICE-02: limited mod cannot elevate a role with admin:true, truthy admin:1, or ban_power:100
      mod.ws.sendJson({
        type: 'admin:role_update',
        id: '16',
        patch: { permissions: { admin: true, ban_power: 100, power_level: 10 } },
      });
      const roleErr = await nextOfType(mod.ws, 'error');
      assert.match(roleErr.message, /Cannot grant/i);
      mod.ws.sendJson({
        type: 'admin:role_update',
        id: '16',
        patch: { permissions: { admin: 1, power_level: 10 } },
      });
      const truthyRoleErr = await nextOfType(mod.ws, 'error');
      assert.match(truthyRoleErr.message, /Cannot grant/i);

      // Non-owner cannot escalate to Owner via admin:template_import
      mod.ws.sendJson({
        type: 'admin:template_import',
        template: { schema: 'dlp-server-template-v1', roles: [{ id: 'lim-mod', name: 'LimMod', category: 'power', permissions: { owner: true, power_level: 100 } }] },
      });
      const tplErr = await nextOfType(mod.ws, 'error');
      assert.match(tplErr.message, /Owner|permission/i);

      // VOICE-06: DM privacy 'none' blocks non-admin sender on colon-delimited dm: channel
      owner.ws.sendJson({ type: 'profile:update', patch: { privacy: { dm: 'none' } } });
      await nextOfType(owner.ws, 'user:updated');
      const dmId = 'SEC_OWNER_UID_100001' < 'SEC_USER_UID_1000003'
        ? 'dm:SEC_OWNER_UID_100001:SEC_USER_UID_1000003'
        : 'dm:SEC_USER_UID_1000003:SEC_OWNER_UID_100001';
      victim.ws.sendJson({ type: 'chat:send', channel_id: dmId, content: 'unsolicited dm' });
      const dmErr = await nextOfType(victim.ws, 'error');
      assert.match(dmErr.message, /disabled direct messages/i);

      // VOICE-10: auth:revoke_key kicks live session authenticated with revoked key
      victim.ws.sendJson({ type: 'auth:set_password', new_password: 'victimpassword123' });
      await nextOfType(victim.ws, 'auth:password_updated');
      const victim2Ws = await openWsClient(port);
      const ch2 = await victim2Ws.nextMessage();
      const sig2 = ed.sign(victimKp2.seed, `DLP-VOICE-AUTH-V1\nLOGIN\n${ch2.nonce}`);
      victim2Ws.sendJson({
        type: 'auth:login',
        nickname: 'SecVictim',
        password: 'victimpassword123',
        public_key: ed.bytesToB64(victimKp2.publicKey),
        signature: ed.bytesToB64(sig2),
        sfu_capable: true,
      });
      const v2Init = await nextOfType(victim2Ws, 'state:init');
      assert.equal(v2Init.self.uid, 'SEC_USER_UID_1000003');
      victim.ws.sendJson({ type: 'auth:revoke_key', public_key: ed.bytesToB64(victimKp2.publicKey) });
      const revokedMsg = await nextOfType(victim2Ws, 'auth:error');
      assert.match(revokedMsg.message, /revoked/i);
      victim2Ws.close();

      // VOICE-05 + VOICE-08: server-mute enforces on extraSession AND SFU JWT has canPublish: false
      const voiceCh = owner.init.channels.find((c) => c.kind === 'voice' && !c.is_temp_generator && !c.has_password && !c.is_locked && !(c.needed_join_power > 0));
      owner.ws.sendJson({ type: 'voice:join', channel_id: voiceCh.id });
      await nextOfType(owner.ws, 'voice:joined');
      const vExtra = await connect({ uid: 'SEC_USER_UID_1000003', kp: victimKp, nick: 'SecVictim' });
      owner.ws.sendJson({ type: 'admin:user_voice_mod', target_uid: 'SEC_USER_UID_1000003', server_muted: true });
      const vMod1 = await nextOfType(victim.ws, 'voice:mod_enforced');
      const vMod2 = await nextOfType(vExtra.ws, 'voice:mod_enforced');
      assert.equal(vMod1.server_muted, true);
      assert.equal(vMod2.server_muted, true);

      vExtra.ws.sendJson({ type: 'voice:join', channel_id: voiceCh.id, sfu_capable: true });
      const vExtraJoined = await nextOfType(vExtra.ws, 'voice:joined');
      assert.equal(vExtraJoined.topology.topology, 'sfu');
      const jwtPayload = JSON.parse(Buffer.from(vExtraJoined.topology.sfu_token.split('.')[1], 'base64url').toString('utf8'));
      assert.equal(jwtPayload.video.canPublish, false);

      // VOICE-05: ban disconnects both primary and extra session without promoting extra
      owner.ws.sendJson({ type: 'admin:ban_create', target_uid: 'SEC_USER_UID_1000003', scope: 'uid', reason: 'test ban' });
      const b1 = await nextOfType(victim.ws, 'auth:banned');
      const b2 = await nextOfType(vExtra.ws, 'auth:banned');
      assert.equal(b1.scope, 'uid');
      assert.equal(b2.scope, 'uid');
      vExtra.ws.close();
    } finally {
      owner.ws.close();
      mod.ws.close();
      victim.ws.close();
    }
  });
});

describe('sfu-shed.mjs real-telemetry hysteresis & room selection', () => {
  test('parses Linux /proc/{stat,meminfo,net/dev} accurately', () => {
    const stat = parseProcStat('cpu  100 20 30 500 50 10 15 5 0 0\n');
    assert.deepEqual(stat, { idle: 550, total: 730 });
    assert.equal(parseMemAvailableMb('MemTotal: 4000000 kB\nMemAvailable: 2048000 kB\n'), 2000);
    const net = parseProcNetDevTxBytes(
      'lo: 1 2 3 4 5 6 7 8 999999999 10\n' +
      'docker0: 1 2 3 4 5 6 7 8 500000 10\n' +
      'ens160: 100 10 0 0 0 0 0 0 12345678 10\n'
    );
    assert.deepEqual(net, { iface: 'ens160', txBytes: 12345678 });
  });

  test('ignores brief spikes, activates on sustained overload, holds in deadband, and recovers after cooldown', () => {
    const ctrl = createShedController({
      enterCpuPct: 82, exitCpuPct: 62,
      enterTxMbps: 80, exitTxMbps: 55,
      enterMemMb: 350, exitMemMb: 600,
      enterUsers: 140, exitUsers: 112,
      enterStrikes: 3, exitStrikes: 4,
    });
    // Brief spike (2 ticks) must NOT activate
    assert.equal(ctrl.sample({ cpuPct: 90, txMbps: 20, memAvailMb: 2000, sfuUsers: 40 }).active, false);
    assert.equal(ctrl.sample({ cpuPct: 91, txMbps: 20, memAvailMb: 2000, sfuUsers: 40 }).active, false);
    assert.equal(ctrl.sample({ cpuPct: 50, txMbps: 20, memAvailMb: 2000, sfuUsers: 40 }).active, false);

    // 3 sustained TX-saturation ticks (even with low user count!) MUST activate
    assert.equal(ctrl.sample({ cpuPct: 55, txMbps: 85, memAvailMb: 2000, sfuUsers: 32 }).active, false);
    assert.equal(ctrl.sample({ cpuPct: 55, txMbps: 88, memAvailMb: 2000, sfuUsers: 32 }).active, false);
    const hit = ctrl.sample({ cpuPct: 55, txMbps: 92, memAvailMb: 2000, sfuUsers: 32 });
    assert.equal(hit.active, true);
    assert.equal(hit.changed, true);
    assert.equal(hit.shouldShedWave, true);
    assert.match(hit.reason, /tx:/);

    // Deadband stops shedding waves immediately without clearing shed mode
    const mid = ctrl.sample({ cpuPct: 70, txMbps: 65, memAvailMb: 1800, sfuUsers: 30 });
    assert.equal(mid.active, true);
    assert.equal(mid.shouldShedWave, false);

    // Recovery requires 4 consecutive healthy ticks
    for (let i = 0; i < 3; i++) {
      assert.equal(ctrl.sample({ cpuPct: 40, txMbps: 25, memAvailMb: 2000, sfuUsers: 28 }).active, true);
    }
    const cleared = ctrl.sample({ cpuPct: 40, txMbps: 25, memAvailMb: 2000, sfuUsers: 28 });
    assert.equal(cleared.active, false);
    assert.equal(cleared.changed, true);
  });

  test('sheds smallest non-sharing <=4 rooms first and protects 5+ and 3+ screen-share rooms', () => {
    const ctrl = createShedController({ screenThreshold: 3, maxRoomsPerWave: 2 });
    const picked = ctrl.pickRoomsToShed([
      { id: 'r_big', memberCount: 6, allSfuCapable: true, hasShare: false, topology: 'sfu' },
      { id: 'r_share3', memberCount: 3, allSfuCapable: true, hasShare: true, topology: 'sfu' },
      { id: 'r_share2', memberCount: 2, allSfuCapable: true, hasShare: true, topology: 'sfu' },
      { id: 'r_4', memberCount: 4, allSfuCapable: true, hasShare: false, topology: 'sfu' },
      { id: 'r_2', memberCount: 2, allSfuCapable: true, hasShare: false, topology: 'sfu' },
      { id: 'r_3', memberCount: 3, allSfuCapable: true, hasShare: false, topology: 'sfu' },
      { id: 'r_legacy', memberCount: 2, allSfuCapable: false, hasShare: false, topology: 'mesh' },
    ]);
    assert.deepEqual(picked, ['r_2', 'r_3']);
  });
});

describe('Wave 2A multi-server & global vs. server roles isolation', () => {
  let child;
  let port;
  let tmpDir;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlp-srv-w2a-'));
    const probe = net.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    child = spawn(process.execPath, [SERVER_PATH], {
      env: {
        ...process.env,
        DLP_VOICE_HOST: '127.0.0.1',
        DLP_VOICE_PORT: String(port),
        DLP_VOICE_DB: path.join(tmpDir, 'voice.db'),
        DLP_UPLOAD_SECRET: 'test-upload-secret-w2a',
        DLP_OWNER_BOOTSTRAP_TOKEN: 'test-owner-bootstrap-w2a',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        if (chunk.toString('utf8').includes('Listening on')) { clearTimeout(timer); resolve(); }
      });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early with code ${code}`)); });
    });
  });

  after(async () => {
    if (child && !child.killed) {
      child.kill('SIGTERM');
      await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 2000); });
    }
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('enforces hidden global roles, server-owner boundaries, server-scoped CRUD/bans, and upload quota', async () => {
    const ed = loadBrowserEd25519();
    const nextOfType = async (ws, targetType, max = 25) => {
      for (let i = 0; i < max; i++) {
        const m = await ws.nextMessage();
        if (m.type === targetType) return m;
      }
      throw new Error(`Did not receive ${targetType}`);
    };
    const connect = async ({ uid, kp, nick, client_type = 'desktop', bootstrap = '' }) => {
      const ws = await openWsClient(port);
      const ch = await ws.nextMessage();
      const sig = ed.sign(kp.seed, `DLP-VOICE-AUTH-V1\n${uid}\n${ch.nonce}`);
      ws.sendJson({
        type: 'auth:hello',
        uid,
        nickname: nick,
        public_key: ed.bytesToB64(kp.publicKey),
        signature: ed.bytesToB64(sig),
        client_type,
        ...(bootstrap ? { owner_bootstrap_token: bootstrap } : {}),
      });
      const init = await ws.nextMessage();
      return { ws, init };
    };

    const gOwner = await connect({ uid: 'W2A_GOWNER_100001', kp: ed.generateKeypair(), nick: 'GlobalOwner', bootstrap: 'test-owner-bootstrap-w2a' });
    const sOwner = await connect({ uid: 'W2A_SOWNER_100002', kp: ed.generateKeypair(), nick: 'SubOwner' });
    const member = await connect({ uid: 'W2A_MEMBER_100003', kp: ed.generateKeypair(), nick: 'SubMember' });

    try {
      // Global Owner creates a public sub-server owned by sOwner with bot_access_enabled = false & 5MB quota
      gOwner.ws.sendJson({
        type: 'server:create',
        name: 'Squad Arena',
        visibility: 'public',
        owner_uid: 'W2A_SOWNER_100002',
        max_upload_mb: 5,
        bot_access_enabled: false,
      });
      const created = await nextOfType(gOwner.ws, 'server:created');
      const srvId = created.server.id;
      assert.ok(srvId.startsWith('srv_'));

      // Global Owner sees hidden global roles; sOwner does NOT
      assert.equal(gOwner.init.roles.some((r) => r.id === 'global_owner'), true);
      assert.equal(sOwner.init.roles.some((r) => r.id === 'global_owner'), false);
      assert.equal(sOwner.init.roles.some((r) => r.id === 'global_admin'), false);

      // sOwner switches to their server
      sOwner.ws.sendJson({ type: 'server:switch', server_id: srvId });
      const sw = await nextOfType(sOwner.ws, 'server:switched');
      assert.equal(sw.active_server_id, srvId);
      assert.equal(sw.server_perms.isServerOwner, true);
      assert.equal(sw.server_perms.isGlobalAdmin, false);
      assert.equal(sw.roles.some((r) => r.id === 'global_owner' || r.id === 'global_admin'), false);

      // member joins the public server
      member.ws.sendJson({ type: 'server:join', server_id: srvId });
      const mSw = await nextOfType(member.ws, 'server:switched');
      assert.equal(mSw.active_server_id, srvId);

      // 1) sOwner CANNOT assign global roles (VIP 320 / global_admin)
      sOwner.ws.sendJson({ type: 'admin:user_set_roles', target_uid: 'W2A_MEMBER_100003', role_ids: ['320'] });
      await nextOfType(sOwner.ws, 'error');
      sOwner.ws.sendJson({ type: 'global_role:assign', uid: 'W2A_MEMBER_100003', role_id: 'global_admin', assign: true });
      const gAssignErr = await nextOfType(sOwner.ws, 'error');
      assert.match(gAssignErr.message, /Global admin/i);

      // 2) sOwner CANNOT update restricted global config keys
      for (const badKey of ['default_bitrate_bps', 'max_slots', 'lockdown_enabled', 'automod_block_links']) {
        sOwner.ws.sendJson({ type: 'admin:config_update', patch: { [badKey]: badKey === 'lockdown_enabled' ? true : 100 } });
        const cfgErr = await nextOfType(sOwner.ws, 'error');
        assert.match(cfgErr.message, /Global Admins/i);
      }

      // 3) sOwner CANNOT access global bans, backups, health, bots (bot_access_enabled = 0), create server, or delete 'main'
      for (const msg of [
        { type: 'admin:ban_create', target_uid: 'W2A_MEMBER_100003', reason: 'nope' },
        { type: 'admin:backup_list' },
        { type: 'admin:health' },
        { type: 'admin:bots_config_get' },
        { type: 'server:create', name: 'Illegal' },
        { type: 'server:delete', server_id: 'main' },
      ]) {
        sOwner.ws.sendJson(msg);
        const err = await nextOfType(sOwner.ws, 'error');
        assert.ok(err.message.length > 0);
      }

      // 4) sOwner CAN update their server overview fields
      sOwner.ws.sendJson({
        type: 'admin:config_update',
        patch: {
          server_name: 'Squad Arena Pro',
          welcome_message: 'Welcome fighters!',
          community_rules: 'Be respectful.',
          auto_afk_mins: 15,
          auto_afk_channel_id: `${srvId}_afk`,
        },
      });
      const srvUpdated = await nextOfType(sOwner.ws, 'server:updated');
      assert.equal(srvUpdated.server.name, 'Squad Arena Pro');
      assert.equal(srvUpdated.server.welcome_message, 'Welcome fighters!');
      assert.equal(srvUpdated.server.auto_afk_mins, 15);

      // 5) sOwner CAN create a server role with icon_url
      sOwner.ws.sendJson({
        type: 'admin:role_create',
        role: { name: 'SquadLead', category: 'cosmetic', color: '#22c55e', icon_url: './uploads/11111111-1111-1111-1111-111111111111.png' },
      });
      const rolesUp = await nextOfType(sOwner.ws, 'roles:update');
      const cap = rolesUp.roles.find((r) => r.name === 'SquadLead');
      assert.ok(cap);
      assert.equal(cap.scope, 'server');
      assert.equal(cap.server_id, srvId);
      assert.equal(cap.icon_url, './uploads/11111111-1111-1111-1111-111111111111.png');

      // 6) sOwner CAN create a channel, invite, emoji, and server-scoped ban + revoke
      sOwner.ws.sendJson({ type: 'admin:channel_create', channel: { name: 'Scrims', kind: 'voice' } });
      const chUp = await nextOfType(sOwner.ws, 'channels:update');
      assert.ok(chUp.channels.some((c) => c.name === 'Scrims'));

      sOwner.ws.sendJson({ type: 'admin:invite_create', max_uses: 5 });
      const invData = await nextOfType(sOwner.ws, 'admin:invites_data');
      assert.equal(invData.server_id, srvId);
      assert.ok(invData.created?.code);

      sOwner.ws.sendJson({ type: 'admin:emoji_add', name: 'gg', kind: 'emoji', url: './uploads/22222222-2222-2222-2222-222222222222.png' });
      const emojiMsg = await nextOfType(sOwner.ws, 'server:emojis');
      assert.equal(emojiMsg.server_id, srvId);
      assert.ok(emojiMsg.emojis.some((e) => e.name === 'gg'));

      sOwner.ws.sendJson({ type: 'server:ban_create', target_uid: 'W2A_MEMBER_100003', reason: 'toxic' });
      const banList1 = await nextOfType(sOwner.ws, 'server:bans_list');
      assert.equal(banList1.bans.length, 1);
      const banId = banList1.bans[0].id;
      sOwner.ws.sendJson({ type: 'server:ban_remove', ban_id: banId });
      const banList2 = await nextOfType(sOwner.ws, 'server:bans_list');
      assert.equal(banList2.bans.length, 0);

      // 7) Per-server upload quota rejects upload exceeding max_upload_mb
      const db = createVoiceDb(path.join(tmpDir, 'voice.db'));
      try {
        db.recordUploadMeta({
          filename: 'seed-quota-fill.png',
          owner_uid: 'W2A_SOWNER_100002',
          size_bytes: 5 * 1024 * 1024,
          is_temp: 0,
          expires_at: 0,
          bot_id: '',
          server_id: srvId,
        });
      } finally {
        db.db.close();
      }
      const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
      const uploadRes = await fetch(`http://127.0.0.1:${port}/api/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Upload-Token': sOwner.init.upload_token,
          'X-Server-Id': srvId,
        },
        body: JSON.stringify({ kind: 'chat', dataBase64: pngBytes.toString('base64') }),
      });
      assert.equal(uploadRes.status, 413);
      const uploadJson = await uploadRes.json();
      assert.match(uploadJson.error, /quota/i);

      // 8) Transparent avatar (avatar_nobg) is VIP-only: non-VIP forced false, VIP/Owner allowed true
      member.ws.sendJson({ type: 'profile:update', patch: { avatar_nobg: true } });
      let nonVipUpd;
      for (let i = 0; i < 10; i++) {
        const m = await nextOfType(member.ws, 'user:updated');
        if (m.user?.uid === 'W2A_MEMBER_100003') { nonVipUpd = m; break; }
      }
      assert.equal(nonVipUpd.user.avatar_nobg, false);
      gOwner.ws.sendJson({ type: 'profile:update', patch: { avatar_nobg: true } });
      let vipUpd;
      for (let i = 0; i < 10; i++) {
        const m = await nextOfType(gOwner.ws, 'user:updated');
        if (m.user?.uid === 'W2A_GOWNER_100001') { vipUpd = m; break; }
      }
      assert.equal(vipUpd.user.avatar_nobg, true);
    } finally {
      gOwner.ws.close();
      sOwner.ws.close();
      member.ws.close();
    }
  });
});

describe('Phase 1-3 voice audit regression tests', () => {
  test('db.mjs caches getChannelById & evaluateChannelPerm and invalidates on writes', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlp-db-cache-'));
    const store = createVoiceDb(path.join(tmpDir, 'test.db'));
    try {
      store.upsertUserOnAuth({ uid: 'CACHE_USER_000001', nickname: 'CacheHero', public_key: 'CK1', public_fingerprint: 'cfp1' });
      const role = store.createRole({ id: 'cache-role', name: 'CacheRole', category: 'fun', color: '#38bdf8' });
      const ch = store.createChannel({ name: 'Cache Room', kind: 'voice' });
      assert.equal(store.getChannelById(ch.id)?.name, 'Cache Room');

      store.updateChannel(ch.id, { name: 'Cache Room v2' });
      assert.equal(store.getChannelById(ch.id)?.name, 'Cache Room v2');

      store.validateAndSetRoles('CACHE_USER_000001', ['16', role.id]);
      assert.equal(store.evaluateChannelPerm('CACHE_USER_000001', ch.id, 'speak'), 'inherit');

      store.setChannelPermissions(ch.id, [{ role_id: role.id, perm_key: 'speak', mode: 'deny' }]);
      assert.equal(store.evaluateChannelPerm('CACHE_USER_000001', ch.id, 'speak'), 'deny');

      // Removing role invalidates user_roles cache immediately.
      store.validateAndSetRoles('CACHE_USER_000001', ['16']);
      assert.equal(store.evaluateChannelPerm('CACHE_USER_000001', ch.id, 'speak'), 'inherit');

      // Re-adding role and granting owner permission on role invalidates power cache.
      store.validateAndSetRoles('CACHE_USER_000001', ['16', role.id]);
      assert.equal(store.evaluateChannelPerm('CACHE_USER_000001', ch.id, 'speak'), 'deny');
      store.updateRole(role.id, { category: 'power', permissions: { owner: true, power_level: 100 } });
      assert.equal(store.evaluateChannelPerm('CACHE_USER_000001', ch.id, 'speak'), 'allow');

      // Deleting role invalidates both role and channel_permissions caches.
      store.deleteRole(role.id);
      assert.equal(store.evaluateChannelPerm('CACHE_USER_000001', ch.id, 'speak'), 'inherit');

      // getServerMember exposes per-server moderation flags.
      store.setServerMemberVoiceMod('main', 'CACHE_USER_000001', { server_muted: true, server_deafened: false, timeout_until: 0 });
      const member = store.getServerMember('main', 'CACHE_USER_000001');
      assert.equal(member?.server_muted, true);
      assert.equal(member?.server_deafened, false);

      store.deleteChannel(ch.id);
      assert.equal(store.getChannelById(ch.id), null);
    } finally {
      store.db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('sfu-shed.mjs pins auto-detected NIC across counter crossover', (t) => {
    let call = 0;
    const origNow = Date.now;
    let fakeNow = 1_000_000;
    t.mock.method(Date, 'now', () => fakeNow);
    t.mock.method(fs, 'readFileSync', (p) => {
      if (p === '/proc/stat') {
        return call === 0
          ? 'cpu  100 0 0 900 0 0 0 0\n'
          : 'cpu  150 0 0 950 0 0 0 0\n';
      }
      if (p === '/proc/meminfo') {
        return 'MemAvailable: 2048000 kB\n';
      }
      if (p === '/proc/net/dev') {
        if (call === 0) {
          return (
            'ens160: 0 0 0 0 0 0 0 0 10000000 0\n' +
            'ens192: 0 0 0 0 0 0 0 0 5000000 0\n'
          );
        }
        // ens192 overtakes ens160; pinned ens160 must still compute txMbps.
        return (
          'ens160: 0 0 0 0 0 0 0 0 12500000 0\n' +
          'ens192: 0 0 0 0 0 0 0 0 99000000 0\n'
        );
      }
      return '';
    });

    try {
      const readMetrics = createHostTelemetrySampler({ iface: '' });
      const m1 = readMetrics();
      assert.equal(m1.iface, 'ens160');
      assert.equal(m1.txMbps, null);

      call = 1;
      fakeNow += 1000;
      const m2 = readMetrics();
      assert.equal(m2.iface, 'ens160');
      assert.equal(m2.txMbps, 20); // 2.5MB * 8 / 1s = 20 Mbps
    } finally {
      Date.now = origNow;
    }
  });

  test('ws-frame.mjs handles chunked 1-byte drips and defers onClose from conn.close()', async () => {
    const received = [];
    let closedSync = null;
    let activeConn = null;
    let closeCount = 0;

    const srv = http.createServer();
    srv.on('upgrade', (req, socket, head) => {
      activeConn = attachWebSocket(req, socket, head, {
        onMessage: (text) => received.push(text),
        onClose: () => { closeCount++; },
      });
    });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;

    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(port, '127.0.0.1');
    try {
      await new Promise((resolve) => sock.once('connect', resolve));
      sock.write(
        `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
      await new Promise((resolve) => sock.once('data', resolve));

      const msgText = JSON.stringify({ type: 'ping', data: 'chunked-hello-world-12345' });
      const frame = makeMaskedFrame(0x01, Buffer.from(msgText, 'utf8'));
      for (let i = 0; i < frame.length; i++) {
        sock.write(frame.subarray(i, i + 1));
      }

      const gotMsg = await new Promise((resolve) => {
        const deadline = Date.now() + 2000;
        const t = setInterval(() => {
          if (received.length) { clearInterval(t); resolve(received[0]); }
          else if (Date.now() > deadline) { clearInterval(t); resolve(null); }
        }, 10);
      });
      assert.equal(gotMsg, msgText);

      const beforeClose = closeCount;
      activeConn.close(1000, 'test deferred');
      closedSync = closeCount > beforeClose;
      assert.equal(closedSync, false, 'onClose must be deferred via microtask');

      await new Promise((resolve) => queueMicrotask(() => setTimeout(resolve, 20)));
      assert.equal(closeCount, 1);
    } finally {
      sock.destroy();
      srv.close();
    }
  });

  test('server enforces has_mic, sfu:token_unavailable, ttl_sec/canSubscribe, legacy SFU rejection, cross-server mod, channel delete eviction, whisper & screen guards', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlp-srv-audit-'));
    const probe = net.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));

    const child = spawn(process.execPath, [SERVER_PATH], {
      env: {
        ...process.env,
        DLP_VOICE_HOST: '127.0.0.1',
        DLP_VOICE_PORT: String(port),
        DLP_VOICE_DB: path.join(tmpDir, 'voice.db'),
        DLP_UPLOAD_SECRET: 'test-upload-secret-audit',
        DLP_OWNER_BOOTSTRAP_TOKEN: 'test-owner-bootstrap-audit',
        DLP_SFU_URL: 'wss://sfu.audit.local',
        DLP_LIVEKIT_API_KEY: 'lk_audit_key',
        DLP_LIVEKIT_API_SECRET: 'lk_audit_secret_12345678901234567890',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        if (chunk.toString('utf8').includes('Listening on')) { clearTimeout(timer); resolve(); }
      });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early with code ${code}`)); });
    });

    const ed = loadBrowserEd25519();
    const nextOfType = async (ws, targetType, max = 30) => {
      for (let i = 0; i < max; i++) {
        const m = await ws.nextMessage();
        if (m.type === targetType) return m;
      }
      throw new Error(`Did not receive ${targetType}`);
    };
    const connect = async ({ uid, kp, nick, client_type = 'desktop', bootstrap = '', sfu_capable = true }) => {
      const ws = await openWsClient(port);
      const ch = await ws.nextMessage();
      const sig = ed.sign(kp.seed, `DLP-VOICE-AUTH-V1\n${uid}\n${ch.nonce}`);
      ws.sendJson({
        type: 'auth:hello',
        uid,
        nickname: nick,
        public_key: ed.bytesToB64(kp.publicKey),
        signature: ed.bytesToB64(sig),
        client_type,
        sfu_capable,
        ...(bootstrap ? { owner_bootstrap_token: bootstrap } : {}),
      });
      const init = await ws.nextMessage();
      return { ws, init };
    };

    const owner = await connect({ uid: 'AUD_OWNER_100001', kp: ed.generateKeypair(), nick: 'AuditOwner', bootstrap: 'test-owner-bootstrap-audit' });
    const u1 = await connect({ uid: 'AUD_USER1_100002', kp: ed.generateKeypair(), nick: 'AuditUser1' });
    const legacy = await connect({ uid: 'AUD_LEGACY_10003', kp: ed.generateKeypair(), nick: 'AuditLegacy', sfu_capable: false });

    try {
      // 1. sfu:refresh_token outside SFU returns sfu:token_unavailable
      u1.ws.sendJson({ type: 'sfu:refresh_token' });
      const unavail = await nextOfType(u1.ws, 'sfu:token_unavailable');
      assert.equal(unavail.topology, 'mesh');

      // 2. whisper:start outside voice is rejected
      u1.ws.sendJson({ type: 'whisper:start', target_type: 'users', target_ids: ['AUD_OWNER_100001'] });
      const wErr = await nextOfType(u1.ws, 'error');
      assert.match(wErr.message, /Join a voice channel/i);

      // 3. Create sub-server and voice channel, join with owner & u1
      owner.ws.sendJson({ type: 'server:create', name: 'Audit Realm', visibility: 'public', owner_uid: 'AUD_OWNER_100001' });
      const srvCreated = await nextOfType(owner.ws, 'server:created');
      const srvId = srvCreated.server.id;
      owner.ws.sendJson({ type: 'server:switch', server_id: srvId });
      const ownerSw = await nextOfType(owner.ws, 'server:switched');
      const srvVoiceCh = ownerSw.channels.find((c) => c.kind === 'voice' && !c.is_default);
      assert.ok(srvVoiceCh);

      u1.ws.sendJson({ type: 'server:join', server_id: srvId });
      await nextOfType(u1.ws, 'server:switched');

      // Server-mute u1 in sub-server BEFORE joining voice -> enforced upon entering voice!
      owner.ws.sendJson({ type: 'server:voice_mod', target_uid: 'AUD_USER1_100002', server_muted: true, server_deafened: true });
      await nextOfType(owner.ws, 'admin:ok');

      owner.ws.sendJson({ type: 'voice:join', channel_id: srvVoiceCh.id, sfu_capable: true });
      await nextOfType(owner.ws, 'voice:joined');

      u1.ws.sendJson({ type: 'voice:join', channel_id: srvVoiceCh.id, sfu_capable: true });
      const u1ModEnf = await nextOfType(u1.ws, 'voice:mod_enforced');
      assert.equal(u1ModEnf.server_muted, true);
      assert.equal(u1ModEnf.server_deafened, true);
      const u1Joined = await nextOfType(u1.ws, 'voice:joined');
      assert.equal(u1Joined.topology.topology, 'sfu');
      assert.equal(u1Joined.topology.ttl_sec, 600);
      const u1Jwt = JSON.parse(Buffer.from(u1Joined.topology.sfu_token.split('.')[1], 'base64url').toString('utf8'));
      assert.equal(u1Jwt.video.canPublish, false);
      assert.equal(u1Jwt.video.canSubscribe, false);

      // 4. screen:start rejected while muted/deafened
      u1.ws.sendJson({ type: 'screen:start', width: 640, height: 360, fps: 24 });
      const ssErr = await nextOfType(u1.ws, 'error');
      assert.match(ssErr.message, /muted|deafened|timed out/i);

      // 5. sfu_capable:false client rejected from joining active SFU room
      legacy.ws.sendJson({ type: 'server:join', server_id: srvId });
      await nextOfType(legacy.ws, 'server:switched');
      legacy.ws.sendJson({ type: 'voice:join', channel_id: srvVoiceCh.id, sfu_capable: false });
      const legErr = await nextOfType(legacy.ws, 'error');
      assert.match(legErr.message, /update or refresh/i);

      // 6. has_mic boolean in voice:state exposed in presence:update
      owner.ws.sendJson({ type: 'voice:state', has_mic: false });
      let sawHasMicFalse = false;
      for (let i = 0; i < 15; i++) {
        const p = await nextOfType(owner.ws, 'presence:update');
        const me = p.online.find((x) => x.uid === 'AUD_OWNER_100001');
        if (me && me.has_mic === false) { sawHasMicFalse = true; break; }
      }
      assert.equal(sawHasMicFalse, true);

      // 7. sfu:refresh_token inside SFU returns ttl_sec: 600 and canSubscribe: false for deafened user
      u1.ws.sendJson({ type: 'sfu:refresh_token' });
      const refreshed = await nextOfType(u1.ws, 'sfu:token');
      assert.equal(refreshed.ttl_sec, 600);
      const rJwt = JSON.parse(Buffer.from(refreshed.sfu_token.split('.')[1], 'base64url').toString('utf8'));
      assert.equal(rJwt.video.canSubscribe, false);

      // 8. admin:channel_delete evicts occupants with reason: 'channel_deleted' and resets per-server mod on leave
      owner.ws.sendJson({ type: 'admin:channel_delete', id: srvVoiceCh.id });
      const u1Reset = await nextOfType(u1.ws, 'voice:mod_enforced');
      assert.equal(u1Reset.server_muted, false);
      assert.equal(u1Reset.server_deafened, false);
      const u1Left = await nextOfType(u1.ws, 'voice:left');
      assert.equal(u1Left.reason, 'channel_deleted');

      // 9. whisper:start rate limit (10 per 10s)
      const mainCh = owner.init.channels.find((c) => c.kind === 'voice' && !c.is_temp_generator && !c.has_password && !c.is_locked && !(c.needed_join_power > 0));
      owner.ws.sendJson({ type: 'voice:join', channel_id: mainCh.id, sfu_capable: true });
      await nextOfType(owner.ws, 'voice:joined');
      let gotWhisperRl = false;
      for (let i = 0; i < 12; i++) {
        owner.ws.sendJson({ type: 'whisper:start', target_type: 'users', target_ids: ['AUD_USER1_100002'] });
      }
      for (let i = 0; i < 20; i++) {
        const m = await owner.ws.nextMessage();
        if (m.type === 'error' && /Slow down starting whispers/i.test(m.message || '')) {
          gotWhisperRl = true;
          break;
        }
      }
      assert.equal(gotWhisperRl, true);
    } finally {
      owner.ws.close();
      u1.ws.close();
      legacy.ws.close();
      child.kill('SIGTERM');
      await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 2000); });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
