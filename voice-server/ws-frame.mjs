// Zero-dependency RFC 6455 WebSocket server helper for Node.js.
// Handles upgrade validation, initial head bytes, TCP chunking, 7/16/64-bit
// lengths, client masking, strict fragmentation rules, UTF-8 validation,
// ping/pong heartbeats, slow-client eviction, and clean close.

import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WS_KEY_RE = /^[A-Za-z0-9+/]{22}==$/;
const DEFAULT_MAX_PAYLOAD = 64 * 1024; // 64 KB signaling/chat cap (uploads use HTTP /api/upload)
const MAX_CONTROL_PAYLOAD = 125;
const MAX_FRAG_COUNT = 128;
const MAX_WRITE_BUFFER = 2 * 1024 * 1024;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export function encodeFrame(opcode, payloadBuf) {
  const buf = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf);
  const len = buf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, buf]);
}

function rejectUpgrade(socket, statusLine) {
  try {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {}
  try { socket.destroy(); } catch {}
  return null;
}

export function attachWebSocket(
  req,
  socket,
  head,
  { onMessage, onClose, onError, maxPayload = DEFAULT_MAX_PAYLOAD, getMaxPayload, isOriginAllowed } = {}
) {
  const upgrade = String(req.headers['upgrade'] || '').toLowerCase();
  const version = String(req.headers['sec-websocket-version'] || '').trim();
  const key = String(req.headers['sec-websocket-key'] || '').trim();

  if (upgrade !== 'websocket' || !WS_KEY_RE.test(key)) {
    return rejectUpgrade(socket, '400 Bad Request');
  }
  if (version !== '13') {
    try {
      socket.write('HTTP/1.1 426 Upgrade Required\r\nSec-WebSocket-Version: 13\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    } catch {}
    try { socket.destroy(); } catch {}
    return null;
  }
  if (typeof isOriginAllowed === 'function' && !isOriginAllowed(req.headers['origin'], req)) {
    return rejectUpgrade(socket, '403 Forbidden');
  }

  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    '',
  ];
  socket.write(headers.join('\r\n'));
  socket.setNoDelay(true);
  socket.allowHalfOpen = false;

  let closed = false;
  let closeNotified = false;
  let alive = true;
  let rx = Buffer.alloc(0);
  let rxChunks = head && head.length ? [Buffer.from(head)] : [];
  let rxTotal = rxChunks.length ? rxChunks[0].length : 0;
  let fragOpcode = 0;
  let fragChunks = [];
  let fragBytes = 0;

  const currentLimit = () => (typeof getMaxPayload === 'function' ? getMaxPayload() : maxPayload);

  function notifyClose() {
    if (closeNotified) return;
    closeNotified = true;
    if (onClose) onClose();
  }

  function notifyCloseDeferred() {
    if (closeNotified) return;
    queueMicrotask(() => notifyClose());
  }

  function coalesceRx() {
    if (rxChunks.length === 0) return;
    if (rx.length === 0) {
      rx = rxChunks.length === 1 ? rxChunks[0] : Buffer.concat(rxChunks, rxTotal);
    } else {
      rx = Buffer.concat([rx, ...rxChunks], rx.length + rxTotal);
    }
    rxChunks = [];
    rxTotal = 0;
  }

  function terminateSocket() {
    try { socket.destroy(); } catch {}
  }

  const conn = {
    isAlive: () => alive && !closed,
    isClosed: () => closed,
    sendEncoded(frameBuf) {
      if (closed || socket.destroyed || socket.writableEnded) return;
      if (socket.writableLength > MAX_WRITE_BUFFER) {
        closed = true;
        terminateSocket();
        notifyCloseDeferred();
        return;
      }
      try {
        socket.write(frameBuf);
      } catch (err) {
        if (onError) onError(err);
      }
    },
    sendRaw(opcode, buf) {
      if (closed || socket.destroyed || socket.writableEnded) return;
      if (socket.writableLength > MAX_WRITE_BUFFER) {
        closed = true;
        terminateSocket();
        notifyCloseDeferred();
        return;
      }
      try {
        socket.write(encodeFrame(opcode, buf));
      } catch (err) {
        if (onError) onError(err);
      }
    },
    sendJson(obj) {
      if (closed || socket.destroyed || socket.writableEnded) return;
      try {
        const buf = Buffer.from(JSON.stringify(obj), 'utf8');
        this.sendRaw(0x01, buf);
      } catch (err) {
        if (onError) onError(err);
      }
    },
    ping() {
      if (closed || socket.destroyed || socket.writableEnded) return;
      alive = false;
      this.sendRaw(0x09, Buffer.alloc(0));
    },
    close(code = 1000, reason = '') {
      if (closed) return;
      closed = true;
      try {
        const rBuf = Buffer.from(String(reason).slice(0, 120), 'utf8');
        const payload = Buffer.allocUnsafe(2 + rBuf.length);
        payload.writeUInt16BE(code, 0);
        rBuf.copy(payload, 2);
        if (!socket.destroyed && !socket.writableEnded) {
          socket.write(encodeFrame(0x08, payload));
        }
      } catch {}
      try { socket.end(); } catch {}
      setTimeout(terminateSocket, 250).unref?.();
      notifyCloseDeferred();
    },
  };

  function failProtocol(code, reason) {
    conn.close(code, reason);
  }

  function decodeUtf8OrFail(buf) {
    try {
      return utf8Decoder.decode(buf);
    } catch {
      failProtocol(1007, 'Invalid UTF-8');
      return null;
    }
  }

  function processBuffer() {
    coalesceRx();
    while (!closed && rx.length >= 2) {
      const b0 = rx[0];
      const b1 = rx[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0) {
        failProtocol(1002, 'RSV bits not allowed');
        return;
      }
      if (!masked) {
        failProtocol(1002, 'Client frames must be masked');
        return;
      }

      const isControl = (opcode & 0x08) !== 0;
      if (isControl) {
        if (!fin || len > MAX_CONTROL_PAYLOAD) {
          failProtocol(1002, 'Invalid control frame');
          return;
        }
        if (opcode !== 0x08 && opcode !== 0x09 && opcode !== 0x0a) {
          failProtocol(1002, 'Unknown control opcode');
          return;
        }
      } else if (opcode !== 0x00 && opcode !== 0x01 && opcode !== 0x02) {
        failProtocol(1003, 'Unsupported opcode');
        return;
      }

      const limit = currentLimit();
      if (len === 126) {
        if (rx.length < 4) return;
        len = rx.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (rx.length < 10) return;
        const big = rx.readBigUInt64BE(2);
        if (big > BigInt(limit)) {
          failProtocol(1009, 'Payload too large');
          return;
        }
        len = Number(big);
        offset = 10;
      }

      if (len > limit) {
        failProtocol(1009, 'Payload too large');
        return;
      }
      if (!isControl) {
        if (opcode === 0x00 && fragOpcode === 0) {
          failProtocol(1002, 'Unexpected continuation frame');
          return;
        }
        if (opcode !== 0x00 && fragOpcode !== 0) {
          failProtocol(1002, 'Interleaved data frame');
          return;
        }
        if (fragBytes + len > limit) {
          failProtocol(1009, 'Message too large');
          return;
        }
      }

      if (rx.length < offset + 4 + len) return;
      const mask0 = rx[offset];
      const mask1 = rx[offset + 1];
      const mask2 = rx[offset + 2];
      const mask3 = rx[offset + 3];
      offset += 4;

      const payload = Buffer.from(rx.subarray(offset, offset + len));
      rx = rx.subarray(offset + len);
      // Detach consumed slabs so large buffers are never pinned in memory.
      if (rx.length === 0) {
        rx = Buffer.alloc(0);
      } else if (rx.byteOffset > 0 && rx.byteLength < rx.buffer.byteLength / 2) {
        rx = Buffer.from(rx);
      }

      for (let i = 0; i < payload.length; i++) {
        const m = (i & 3) === 0 ? mask0 : (i & 3) === 1 ? mask1 : (i & 3) === 2 ? mask2 : mask3;
        payload[i] ^= m;
      }
      alive = true;

      if (opcode === 0x08) {
        if (!closed) {
          closed = true;
          try { socket.end(encodeFrame(0x08, Buffer.alloc(0))); } catch {}
          setTimeout(terminateSocket, 250).unref?.();
          notifyCloseDeferred();
        }
        return;
      }
      if (opcode === 0x09) {
        conn.sendRaw(0x0a, payload);
        continue;
      }
      if (opcode === 0x0a) {
        continue;
      }
      if (opcode === 0x02) {
        failProtocol(1003, 'Binary frames not supported');
        return;
      }

      if (opcode === 0x00) {
        if (fragChunks.length >= MAX_FRAG_COUNT) {
          failProtocol(1009, 'Too many fragments');
          return;
        }
        fragChunks.push(payload);
        fragBytes += payload.length;
        if (fin) {
          const full = Buffer.concat(fragChunks);
          const op = fragOpcode;
          fragOpcode = 0;
          fragChunks = [];
          fragBytes = 0;
          if (op === 0x01 && onMessage) {
            const text = decodeUtf8OrFail(full);
            if (text === null) return;
            try { onMessage(text); } catch (err) { if (onError) onError(err); }
          }
        }
      } else if (fin) {
        if (opcode === 0x01 && onMessage) {
          const text = decodeUtf8OrFail(payload);
          if (text === null) return;
          try { onMessage(text); } catch (err) { if (onError) onError(err); }
        }
      } else {
        fragOpcode = opcode;
        fragChunks = [payload];
        fragBytes = payload.length;
      }
    }
  }

  function handleData(chunk) {
    if (closed) return;
    if (!chunk || chunk.length === 0) return;
    rxChunks.push(chunk);
    rxTotal += chunk.length;
    const limit = currentLimit();
    if (rx.length + rxTotal > limit + 16) {
      // Check header early in case an attacker drips huge declared frame headers
      processBuffer();
      if (!closed && rx.length + rxTotal > limit + 16) {
        failProtocol(1009, 'Payload too large');
      }
      return;
    }
    processBuffer();
  }

  socket.on('data', handleData);
  socket.on('end', () => {
    if (!closed) {
      closed = true;
      try { socket.end(); } catch {}
      setTimeout(terminateSocket, 250).unref?.();
      notifyClose();
    }
  });
  socket.on('close', () => {
    if (!closed) {
      closed = true;
      notifyClose();
    }
  });
  socket.on('error', (err) => {
    if (!closed) {
      closed = true;
      if (onError) onError(err);
      notifyClose();
    }
  });

  if (rxChunks.length) {
    // Run after caller assigns client.conn so onMessage sees the live connection handle.
    queueMicrotask(() => {
      if (!closed && (rx.length || rxChunks.length)) processBuffer();
    });
  }

  return conn;
}
