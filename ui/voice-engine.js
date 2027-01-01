// Shared WebRTC Opus (48 kHz, 20ms, DTX, FEC, VBR 96kbps) + WebAudio DSP Voice Engine.
// Used identically by the Tauri Desktop App (ui/voice-engine.js) and Minimal Web Client (/shared/voice-engine.js).
(function (global) {
  const PEER_VOLUMES_KEY = 'dlp_peer_volumes_v1';
  const MAX_PENDING_ICE = 64;
  const VALID_NS_ENGINES = new Set(['none', 'webrtc', 'dlp_spectral', 'rnnoise', 'deepfilter']);
  const VALID_CAPTURE_PROFILES = new Set(['auto', 'wasapi', 'directsound']);
  const REMOTE_CUES = new Set(['join', 'leave', 'whisper_in', 'poke']);

  function mungeOpusSdp(sdp, bitrateBps = 48000) {
    if (!sdp || typeof sdp !== 'string') return sdp;
    const lines = sdp.split(/\r\n/);
    const opusLine = lines.find((l) => l.startsWith('a=rtpmap:') && /opus\/48000/i.test(l));
    if (!opusLine) return sdp;
    const pt = opusLine.slice('a=rtpmap:'.length).split(' ')[0];
    const fmtpPrefix = `a=fmtp:${pt} `;
    const desired = {
      minptime: '10',
      ptime: '20',
      usedtx: '1',
      useinbandfec: '1',
      cbr: '0',
      maxaveragebitrate: String(bitrateBps),
    };
    const idx = lines.findIndex((l) => l.startsWith(fmtpPrefix));
    if (idx >= 0) {
      const existing = lines[idx].slice(fmtpPrefix.length).split(';').map((s) => s.trim()).filter(Boolean);
      const map = new Map();
      for (const kv of existing) {
        const [k, v] = kv.split('=');
        if (k) map.set(k.trim(), (v ?? '').trim());
      }
      for (const [k, v] of Object.entries(desired)) map.set(k, v);
      lines[idx] = fmtpPrefix + [...map.entries()].map(([k, v]) => `${k}=${v}`).join(';');
    } else {
      const rIdx = lines.indexOf(opusLine);
      lines.splice(rIdx + 1, 0, fmtpPrefix + Object.entries(desired).map(([k, v]) => `${k}=${v}`).join(';'));
    }
    return lines.join('\r\n');
  }

  function mungeVideoSdp(sdp, maxKbps = 750, startKbps = 350, minKbps = 30) {
    if (!sdp || typeof sdp !== 'string') return sdp;
    const lines = sdp.split(/\r?\n/);
    const vStart = lines.findIndex((l) => l.startsWith('m=video '));
    if (vStart < 0) return sdp;
    let vEnd = lines.length;
    for (let i = vStart + 1; i < lines.length; i++) {
      if (lines[i].startsWith('m=')) {
        vEnd = i;
        break;
      }
    }

    const section = lines.slice(vStart, vEnd);
    const ptCodec = new Map(); // pt -> lowercase codec name
    const ptApt = new Map();   // rtx pt -> associated codec pt
    const fmtpIdx = new Map(); // pt -> index in section

    for (let i = 1; i < section.length; i++) {
      const line = section[i];
      if (line.startsWith('a=rtpmap:')) {
        const match = line.match(/^a=rtpmap:(\d+)\s+([^/\s]+)\//i);
        if (match) {
          ptCodec.set(match[1], match[2].toLowerCase());
        }
      } else if (line.startsWith('a=fmtp:')) {
        const match = line.match(/^a=fmtp:(\d+)\s+(.*)$/);
        if (match) {
          fmtpIdx.set(match[1], i);
          const aptMatch = match[2].match(/(?:^|;)\s*apt=(\d+)/i);
          if (aptMatch) {
            ptApt.set(match[1], aptMatch[1]);
          }
        }
      }
    }

    // Lowest-bandwidth modern codec order: AV1 -> VP9 -> H.264 -> VP8 (screen-content coding wins).
    const codecTier = (codec) => {
      if (codec === 'av1') return 0;
      if (codec === 'vp9') return 1;
      if (codec === 'h264') return 2;
      if (codec === 'vp8') return 3;
      return 4;
    };

    // Reorder m=video payload types while keeping associated RTX in the same tier.
    const mParts = section[0].split(/\s+/);
    if (mParts.length > 3) {
      const header = mParts.slice(0, 3);
      const pts = mParts.slice(3);
      const ranked = pts.map((pt, idx) => {
        const codec = ptCodec.get(pt) || '';
        const effectiveCodec = codec === 'rtx' && ptApt.has(pt) ? (ptCodec.get(ptApt.get(pt)) || '') : codec;
        return { pt, idx, tier: codecTier(effectiveCodec) };
      });
      ranked.sort((a, b) => (a.tier - b.tier) || (a.idx - b.idx));
      section[0] = header.concat(ranked.map((r) => r.pt)).join(' ');
    }

    // Apply tight bitrate bounds on actual video codecs (skip rtx/red/ulpfec/flexfec).
    const bitrateParams = {
      'x-google-max-bitrate': String(maxKbps),
      'x-google-start-bitrate': String(startKbps),
      'x-google-min-bitrate': String(minKbps),
    };
    const isBitrateCodec = (codec) => codec === 'h264' || codec === 'vp8' || codec === 'vp9' || codec === 'av1';
    const insertFmtpAfter = new Map();

    for (let i = 1; i < section.length; i++) {
      const match = section[i].match(/^a=rtpmap:(\d+)\s+([^/\s]+)\//i);
      if (!match) continue;
      const pt = match[1];
      const codec = match[2].toLowerCase();
      if (!isBitrateCodec(codec)) continue;
      const prefix = `a=fmtp:${pt} `;
      const existingIdx = fmtpIdx.get(pt);
      if (existingIdx !== undefined) {
        const existing = section[existingIdx].slice(prefix.length).split(';').map((s) => s.trim()).filter(Boolean);
        const map = new Map();
        for (const kv of existing) {
          const eq = kv.indexOf('=');
          if (eq > 0) {
            map.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
          } else {
            map.set(kv, null);
          }
        }
        for (const [k, v] of Object.entries(bitrateParams)) map.set(k, v);
        section[existingIdx] = prefix + [...map.entries()].map(([k, v]) => (v === null ? k : `${k}=${v}`)).join(';');
      } else {
        insertFmtpAfter.set(i, prefix + Object.entries(bitrateParams).map(([k, v]) => `${k}=${v}`).join(';'));
      }
    }

    const rebuilt = [];
    let hasBandwidth = false;
    let cLineIdx = -1;
    for (let i = 0; i < section.length; i++) {
      const line = section[i];
      if (line.startsWith('b=AS:')) {
        if (!hasBandwidth) {
          rebuilt.push(`b=AS:${maxKbps}`);
          hasBandwidth = true;
        }
        continue;
      }
      rebuilt.push(line);
      if (cLineIdx < 0 && line.startsWith('c=')) {
        cLineIdx = rebuilt.length - 1;
      }
      if (insertFmtpAfter.has(i)) {
        rebuilt.push(insertFmtpAfter.get(i));
      }
    }
    if (!hasBandwidth) {
      const insertAt = cLineIdx >= 0 ? cLineIdx + 1 : 1;
      rebuilt.splice(insertAt, 0, `b=AS:${maxKbps}`);
    }

    return lines.slice(0, vStart).concat(rebuilt, lines.slice(vEnd)).join('\r\n');
  }

  // GPU BGRA->RGBA uploader using WebGL2/WebGL1 shader + dirty-row texSubImage2D (zero JS byte swap).
  function createCanvasBgraRenderer(canvas, initW, initH) {
    const create2dFallback = () => {
      const ctx2d = canvas.getContext('2d', { alpha: false });
      return {
        upload(buf, fw, fh, y0, yh) {
          if (!ctx2d) return;
          if (canvas.width !== fw || canvas.height !== fh) {
            canvas.width = fw;
            canvas.height = fh;
          }
          const src = new Uint8Array(buf, 20, fw * yh * 4);
          const rgba = new Uint8ClampedArray(src.length);
          for (let i = 0; i < src.length; i += 4) {
            rgba[i] = src[i + 2];
            rgba[i + 1] = src[i + 1];
            rgba[i + 2] = src[i];
            rgba[i + 3] = 255;
          }
          ctx2d.putImageData(new ImageData(rgba, fw, yh), 0, y0);
        },
        dispose() {},
      };
    };

    const glOpts = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'low-power',
    };
    const gl = canvas.getContext('webgl2', glOpts) || canvas.getContext('webgl', glOpts);
    if (!gl) return create2dFallback();

    const vsSrc = `
      attribute vec2 a_pos;
      varying vec2 v_uv;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
        v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
      }`;
    const fsSrc = `
      precision mediump float;
      uniform sampler2D u_tex;
      varying vec2 v_uv;
      void main() {
        vec4 c = texture2D(u_tex, v_uv);
        gl_FragColor = vec4(c.b, c.g, c.r, 1.0);
      }`;

    let vs = null;
    let fs = null;
    let prog = null;
    let vbo = null;
    let tex = null;
    let texW = 0;
    let texH = 0;
    let contextLost = false;

    const cleanupGl = () => {
      try {
        if (tex) gl.deleteTexture(tex);
        if (vbo) gl.deleteBuffer(vbo);
        if (prog) gl.deleteProgram(prog);
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
      } catch {}
      tex = null; vbo = null; prog = null; vs = null; fs = null;
      texW = 0; texH = 0;
    };

    const initPipeline = () => {
      cleanupGl();
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        if (!sh) return null;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          console.warn('[VoiceEngine] WebGL shader compile failed:', gl.getShaderInfoLog(sh));
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      };
      vs = compile(gl.VERTEX_SHADER, vsSrc);
      fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) {
        cleanupGl();
        return false;
      }
      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.warn('[VoiceEngine] WebGL program link failed:', gl.getProgramInfoLog(prog));
        cleanupGl();
        return false;
      }
      gl.useProgram(prog);

      vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'a_pos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

      gl.viewport(0, 0, initW, initH);
      gl.clearColor(0.027, 0.031, 0.043, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return true;
    };

    if (!initPipeline()) {
      return create2dFallback();
    }

    const onContextLost = (ev) => {
      ev.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
      initPipeline();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    return {
      upload(buf, fw, fh, y0, yh) {
        if (contextLost || !tex || !prog) return;
        if (canvas.width !== fw || canvas.height !== fh) {
          canvas.width = fw;
          canvas.height = fh;
        }
        gl.useProgram(prog);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        const bytes = new Uint8Array(buf, 20, fw * yh * 4);
        if (texW !== fw || texH !== fh) {
          texW = fw;
          texH = fh;
          gl.viewport(0, 0, fw, fh);
          if (y0 === 0 && yh === fh) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
          } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, fw, yh, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
          }
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, fw, yh, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      dispose() {
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
        cleanupGl();
      },
    };
  }

  function rmsToDb(rms) {
    if (!rms || rms <= 0.0001) return -60;
    const db = 20 * Math.log10(rms);
    return Math.max(-60, Math.min(0, db));
  }

  class DlpVoiceEngine {
    constructor(opts = {}) {
      this.sendSignal = opts.sendSignal || (() => {});
      this.onSpeakingChange = opts.onSpeakingChange || (() => {});
      this.onPeerSpeaking = opts.onPeerSpeaking || (() => {});
      this.onMeter = opts.onMeter || (() => {});
      this.onStateChange = opts.onStateChange || (() => {});
      this.onClipping = opts.onClipping || (() => {});
      this.onDspStats = opts.onDspStats || (() => {});
      this.onScreenState = opts.onScreenState || (() => {});
      this.onScreenStream = opts.onScreenStream || (() => {});
      this.onScreenStats = opts.onScreenStats || (() => {});
      this.onSfuTokenRequest = opts.onSfuTokenRequest || (() => {});
      this.onDevicesChanged = opts.onDevicesChanged || (() => {});
      this.onMicStatusChange = opts.onMicStatusChange || (() => {});
      this.micStatus = 'idle'; // 'idle' | 'ok' | 'no_device' | 'denied' | 'busy' | 'insecure_context' | 'error'
      this._micErrorDetail = '';
      this._lastInputCount = null;
      this._joinSeq = 0;
      this._iceRefreshWaiters = [];
      this._sfuTokenRefreshTimer = null;
      this._audioCtxSinkId = '';
      this._onUserGesture = () => this._unlockAudioPlayback();
      if (typeof document !== 'undefined') {
        try {
          document.addEventListener('pointerdown', this._onUserGesture, { passive: true, capture: true });
          document.addEventListener('keydown', this._onUserGesture, { passive: true, capture: true });
        } catch {}
      }
      this._audioSinkEl = null;
      this._lastPlaybackCheckAt = 0;
      this._lastAudioCtxTime = null;
      this._lastAutoRecoverAt = 0;
      this._preferredInputId = '';
      this._preferredInputLabel = '';
      this._preferredOutputId = '';
      this._preferredOutputLabel = '';
      this._lastDefaultInputLabel = '';
      this._lastDefaultOutputLabel = '';
      this._deviceChangeTimer = null;
      this._onDeviceChange = () => this._handleDeviceChange();
      if (navigator.mediaDevices?.addEventListener) {
        try { navigator.mediaDevices.addEventListener('devicechange', this._onDeviceChange); } catch {}
      }
      this.workletUrl = opts.workletUrl || './dsp-worklet.js';
      this.vadGateWorkletUrl = opts.vadGateWorkletUrl || './vad-gate-worklet.js';
      this.loopbackWorkletUrl = opts.loopbackWorkletUrl || './loopback-worklet.js';
      this.rnnoiseWorkletUrl = opts.rnnoiseWorkletUrl || './rnnoise-worklet.js';
      this.rnnoiseWasmUrl = opts.rnnoiseWasmUrl || './vendor/rnnoise.wasm';
      this._rnnoiseWorkletLoadedCtx = new WeakSet();
      this._rnnoiseWasmBytes = null;
      this._rnnoiseFailed = false;
      this.deepfilterWorkletUrl = opts.deepfilterWorkletUrl || './deepfilter-worklet.js';
      this.deepfilterWasmUrl = opts.deepfilterWasmUrl || './vendor/deepfilter/df_bg.wasm';
      this.deepfilterModelUrl = opts.deepfilterModelUrl || './vendor/deepfilter/DeepFilterNet3_onnx.tar.gz';
      this._deepfilterWorkletLoadedCtx = new WeakSet();
      this._deepfilterWasmModule = null;
      this._deepfilterModelBytes = null;
      this._deepfilterFailed = false;
      this._clickSuppressorNode = null;
      this._micLock = Promise.resolve();
      this._reacquireSeq = 0;
      this._lastVadProb = 1.0;
      this._activeSoundEls = new Set();
      this.selfUid = opts.selfUid || '';
      this.iceServers = opts.iceServers || [{ urls: 'stun:stun.l.google.com:19302' }];
      this.currentChannelId = opts.channelId ?? null;

      this.settings = {
        inputDeviceId: '',
        outputDeviceId: '',
        captureMode: 'vad', // 'ptt' | 'continuous' | 'vad'
        vadMode: 'volume', // 'volume' | 'hybrid'
        thresholdDb: -36,
        noiseSuppression: true,
        nsEngine: 'webrtc', // 'none' | 'webrtc' | 'dlp_spectral'
        noiseStrength: 0.94, // 0..1
        echoCancellation: true,
        autoGainControl: false,
        typingAttenuation: false,
        playbackDucking: false,
        prioritySpeakerDucking: true,
        duckDb: 15, // 1..40 dB
        pttReleaseDelayEnabled: false,
        pttReleaseDelayMs: 100, // 0..5000 ms
        pttWithVad: false,
        captureModeProfile: 'auto', // 'auto' | 'wasapi' | 'directsound'
        soundboardMuted: false,
        soundboardVolume: 0.55,
        outputVolume: 1.0, // 0..2
        bitrateBps: 48000,
        uiSounds: true,
        uiSoundVolume: 0.35,
        autoRejoinVoice: true,
      };

      this.muted = false;
      this.deafened = false;
      this.pttPressed = false;
      this._lastPttReleaseAt = 0;
      this._lastCaptureProfile = this.settings.captureModeProfile;
      this.testing = false;
      this.speaking = false;
      this.inVoice = false;
      this.lastDb = -60;
      this._smoothDb = -60;
      this._peakHoldDb = -60;
      this._peakHoldUntil = 0;
      this.lastVoiceAboveAt = 0;

      // Server moderation lock (v13)
      this.serverMuted = false;
      this.serverDeafened = false;
      this.timeoutUntil = 0;

      // Priority speakers (v08)
      this.priorityUids = new Set();

      // Whisper peer manager (v09)
      this.whisperPeers = new Map(); // `${direction}:${uid}` -> peer
      this.whispering = false;
      this.incomingWhispers = new Set();
      this.whisperTargets = [];

      // Low-latency P2P Screen Share (720p @ 24 fps, isolated from Opus voice mesh)
      this.screenSharing = false;
      this.screenStream = null;
      this.screenPreviewStream = null;
      this.screenVoiceMutedForViewers = false;
      this.viewerVoiceChatMuted = false;
      this.streamerMutedVoiceChat = false;
      this.screenOutPeers = new Map(); // watcherUid -> RTCPeerConnection
      this.screenInPeers = new Map();  // streamerUid -> { pc, stream, statsPrev, timer }

      // Adaptive bitrate & topology (Hybrid/Full LiveKit SFU)
      this.topologyInfo = {
        topology: 'mesh',
        peer_count: 0,
        recommended_bitrate_bps: 48000,
        sfu_threshold: 2,
        sfu_url: null,
      };
      this.sfuRoom = null;
      this._sfuConnected = false;
      this._sfuRoomKey = '';
      this._sfuMicPub = null;
      this._sfuMicPublishPromise = null;
      this._sfuMicPublishRoom = null;
      this._sfuLastOutPackets = null;
      this._sfuZeroOutStreak = 0;
      this._sfuLastRepublishAt = 0;
      this._sfuScreenPubs = [];
      this._sfuWatching = new Set();
      this._sfuRemoteScreenStreams = new Map();
      this._sfuOpSeq = 0;
      this._sfuReconnectTimer = null;
      this._sfuReconnectAttempts = 0;
      this._knownPeerUids = new Set();
      this._activeTopology = 'mesh';
      this._telemetryPrev = null;
      // Default single-layer screen share so streamer upload & CPU stay flat;
      // enable opts.screenSimulcast=true only if you want dual 720p+360p layers.
      this.settings.screenSimulcast = opts.screenSimulcast === true;

      // Audio graph (split RX playback context & TX capture context so mic rebuilds never interrupt remote voices)
      this.audioCtx = null;
      this.captureCtx = null;
      this._workletLoadedCtx = new WeakSet();
      this._vadGateWorkletLoadedCtx = new WeakSet();
      this.rawMicStream = null;
      this.micSource = null;
      this.highpass = null;
      this.workletNode = null;
      this.vadGateNode = null;
      this.analyser = null;
      this.inputLimiter = null;
      this.outputLimiter = null;
      this._outputLimiterCtx = null;
      this.gateGain = null;
      this.destNode = null;
      this.processedStream = null;
      this.whisperGateGain = null;
      this.whisperDestNode = null;
      this.whisperStream = null;
      this.testSource = null;
      this.testGain = null;
      this.testAudioEl = null;
      this._testCtx = null;

      // Clipping detector state (v14)
      this._clipTimestamps = [];
      this._isClipping = false;
      this._lastClipAt = 0;

      this.peers = new Map(); // uid -> { pc, audioEl, gainNode, sourceNode, analyser, remoteStream, prevStats, speaking }
      this.peerVolumes = new Map(); // uid -> 0..2
      this._loadPeerVolumes();

      this._rafTimer = null;
      this._meterActive = false;
      this._vadBuf = new Float32Array(512);
    }

    _loadPeerVolumes() {
      try {
        if (typeof localStorage === 'undefined') return;
        const raw = localStorage.getItem(PEER_VOLUMES_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;
        for (const [uid, val] of Object.entries(parsed)) {
          const num = Number(val);
          if (Number.isFinite(num)) {
            this.peerVolumes.set(uid, Math.max(0, Math.min(2, num)));
          }
        }
      } catch {}
    }

    _savePeerVolumes() {
      try {
        if (typeof localStorage === 'undefined') return;
        const obj = {};
        for (const [uid, val] of this.peerVolumes.entries()) {
          obj[uid] = val;
        }
        localStorage.setItem(PEER_VOLUMES_KEY, JSON.stringify(obj));
      } catch {}
    }

    _isMicLocked() {
      return Boolean(this.serverMuted || this.serverDeafened || this.isTimedOut());
    }

    isTimedOut() {
      return Number(this.timeoutUntil) > Date.now();
    }

    isWhispering() {
      return Boolean(this.whispering);
    }

    _statePayload() {
      return {
        muted: this.muted,
        deafened: this.deafened,
        speaking: this.speaking,
        whispering: this.whispering,
        serverMuted: this.serverMuted,
        serverDeafened: this.serverDeafened,
        timeoutUntil: this.timeoutUntil,
      };
    }

    setSelfUid(uid) {
      this.selfUid = String(uid || '');
    }

    _runMicLocked(fn) {
      const next = this._micLock.then(() => fn(), () => fn());
      this._micLock = next.catch(() => {});
      return next;
    }

    hasLiveMic() {
      return Boolean(
        this.rawMicStream &&
        this.processedStream &&
        this.rawMicStream.getAudioTracks().some((t) => t.readyState === 'live')
      );
    }

    _setMicStatus(status, detail = '') {
      const nextStatus = status || 'idle';
      const nextDetail = String(detail || '');
      const changed = this.micStatus !== nextStatus || (nextStatus !== 'ok' && nextStatus !== 'idle' && this._micErrorDetail !== nextDetail);
      this.micStatus = nextStatus;
      this._micErrorDetail = nextDetail;
      if (changed) {
        try { this.onMicStatusChange(this.micStatus, this._micErrorDetail); } catch {}
      }
    }

    _classifyMicError(err) {
      const name = String(err?.name || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'denied';
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'no_device';
      if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy';
      return 'error';
    }

    _canCtxSetSinkId() {
      const Ctx = global.AudioContext || global.webkitAudioContext;
      return Boolean(Ctx && typeof Ctx.prototype?.setSinkId === 'function');
    }

    _shouldUseElFallbackForSink() {
      return Boolean(this.settings.outputDeviceId && !this._canCtxSetSinkId());
    }

    _unlockAudioPlayback() {
      try {
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
          this.audioCtx.resume().catch(() => {});
        }
        if (this.captureCtx && this.captureCtx.state === 'suspended') {
          this.captureCtx.resume().catch(() => {});
        }
        if (this.sfuRoom && !this.sfuRoom.canPlaybackAudio) {
          this.sfuRoom.startAudio?.().catch?.(() => {});
        }
        if (!this.deafened) {
          for (const peer of this.peers.values()) {
            if (peer.audioEl && peer.audioEl.paused && !peer.audioEl.muted) {
              peer.audioEl.play().catch(() => {});
            }
          }
          for (const peer of this.whisperPeers.values()) {
            if (peer.direction === 'in' && peer.audioEl && peer.audioEl.paused && !peer.audioEl.muted) {
              peer.audioEl.play().catch(() => {});
            }
          }
          if (this.testAudioEl && this.testing && this.testAudioEl.paused) {
            this.testAudioEl.play().catch(() => {});
          }
        }
      } catch {}
    }

    async retryMic() {
      this._deepfilterFailed = false;
      this._rnnoiseFailed = false;
      if (!this.inVoice && !this.testing && !this.whispering) {
        const stream = await this._acquireMic();
        const ok = this.hasLiveMic();
        if (stream && !this.inVoice && !this.testing && !this.whispering) {
          this._teardownMic();
        }
        return ok;
      }
      await this._reacquireMic(false);
      return this.hasLiveMic();
    }

    setIceServers(servers) {
      if (Array.isArray(servers) && servers.length) {
        this.iceServers = servers;
        for (const peer of this.peers.values()) {
          if (peer.pc && typeof peer.pc.setConfiguration === 'function') {
            try { peer.pc.setConfiguration({ iceServers: this.iceServers }); } catch {}
          }
        }
      }
      if (this._iceRefreshWaiters.length) {
        const waiters = this._iceRefreshWaiters.splice(0);
        for (const resolve of waiters) {
          try { resolve(); } catch {}
        }
      }
    }

    _waitForIceRefresh(timeoutMs = 1500) {
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          const idx = this._iceRefreshWaiters.indexOf(finish);
          if (idx >= 0) this._iceRefreshWaiters.splice(idx, 1);
          resolve();
        };
        const timer = setTimeout(finish, timeoutMs);
        this._iceRefreshWaiters.push(finish);
      });
    }

    _getLatencyHint() {
      return this.settings.captureModeProfile === 'directsound' ? 'balanced' : 'interactive';
    }

    _postWorkletParams() {
      const rawStrength = Number(this.settings.noiseStrength);
      const nsStrength = Math.max(0, Math.min(1, Number.isFinite(rawStrength) ? rawStrength : 0.45));
      const telemetry = Boolean(this._meterActive || this.testing);
      const vadOnly = this.settings.vadMode === 'hybrid';
      if (this.workletNode) {
        try {
          if (this._activeWorkletKind === 'deepfilter') {
            this.workletNode.port.postMessage({
              type: 'params',
              telemetry,
              vadOnly,
            });
          } else if (this._activeWorkletKind === 'rnnoise') {
            this.workletNode.port.postMessage({
              type: 'params',
              mix: nsStrength >= 0.7 ? 1.0 : Math.max(0.55, nsStrength),
              heavyMode: nsStrength >= 0.9,
              telemetry,
              vadOnly,
            });
          } else {
            this.workletNode.port.postMessage({
              nsEnabled: this.settings.nsEngine === 'dlp_spectral' && Boolean(this.settings.noiseSuppression),
              nsStrength,
              typingAttenuation: Boolean(this.settings.typingAttenuation),
              typingStrength: 0.85,
              telemetry,
              vadOnly,
              postNeuralMode: false,
            });
          }
        } catch {}
      }
      if (this._clickSuppressorNode) {
        try {
          this._clickSuppressorNode.port.postMessage({
            nsEnabled: false,
            nsStrength: 0,
            typingAttenuation: Boolean(this.settings.typingAttenuation),
            typingStrength: 0.85,
            telemetry: false,
            vadOnly: false,
            postNeuralMode: true,
          });
        } catch {}
      }
    }

    _postVadGateConfig() {
      if (!this.vadGateNode) return;
      try {
        this.vadGateNode.port.postMessage({
          type: 'config',
          captureMode: this.settings.captureMode || 'vad',
          vadMode: this.settings.vadMode || 'volume',
          thresholdDb: Number(this.settings.thresholdDb),
          muted: Boolean(this.muted || !this.hasLiveMic()),
          micLocked: Boolean(this._isMicLocked()),
          whispering: Boolean(this.whispering),
          pttPressed: Boolean(this.pttPressed),
          pttReleaseDelayEnabled: Boolean(this.settings.pttReleaseDelayEnabled),
          pttReleaseDelayMs: Math.max(0, Math.min(5000, Number(this.settings.pttReleaseDelayMs) || 0)),
          pttWithVad: Boolean(this.settings.pttWithVad),
          inVoice: Boolean(this.inVoice),
          testing: Boolean(this.testing),
          meterActive: Boolean(this._meterActive),
          vadProb: Number.isFinite(this._lastVadProb) ? this._lastVadProb : 1.0,
        });
      } catch {}
    }

    updateSettings(patch) {
      if (!patch || typeof patch !== 'object') return;
      const prevInput = this.settings.inputDeviceId;
      const prevNs = this.settings.noiseSuppression;
      const prevNsEngine = this.settings.nsEngine;
      const prevEc = this.settings.echoCancellation;
      const prevOut = this.settings.outputDeviceId;
      const prevProfile = this._lastCaptureProfile;

      Object.assign(this.settings, patch);

      // Remember explicit user device choices so we can auto-restore when a flaky headset reconnects.
      if (Object.prototype.hasOwnProperty.call(patch, 'inputDeviceId')) {
        this._preferredInputId = this.settings.inputDeviceId || '';
        this._preferredInputLabel = '';
        if (this._preferredInputId) {
          this.listDevices().then(({ inputs }) => {
            const match = inputs.find((d) => d.deviceId === this._preferredInputId);
            if (match?.label) this._preferredInputLabel = match.label;
          }).catch(() => {});
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'outputDeviceId')) {
        this._preferredOutputId = this.settings.outputDeviceId || '';
        this._preferredOutputLabel = '';
        if (this._preferredOutputId) {
          this.listDevices().then(({ outputs }) => {
            const match = outputs.find((d) => d.deviceId === this._preferredOutputId);
            if (match?.label) this._preferredOutputLabel = match.label;
          }).catch(() => {});
        }
      }

      // Keep nsEngine and legacy noiseSuppression boolean synchronized
      if (Object.prototype.hasOwnProperty.call(patch, 'nsEngine')) {
        const eng = VALID_NS_ENGINES.has(patch.nsEngine) ? patch.nsEngine : 'webrtc';
        this.settings.nsEngine = eng;
        this.settings.noiseSuppression = eng !== 'none';
      } else if (Object.prototype.hasOwnProperty.call(patch, 'noiseSuppression')) {
        const enabled = Boolean(patch.noiseSuppression);
        this.settings.noiseSuppression = enabled;
        if (!enabled) {
          this.settings.nsEngine = 'none';
        } else if (this.settings.nsEngine === 'none') {
          this.settings.nsEngine = 'webrtc';
        }
      }

      // Clamp numeric and enum studio settings
      if (Object.prototype.hasOwnProperty.call(patch, 'noiseStrength')) {
        const ns = Number(patch.noiseStrength);
        this.settings.noiseStrength = Number.isFinite(ns) ? Math.max(0, Math.min(1, ns)) : 0.94;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'duckDb')) {
        const dk = Number(patch.duckDb);
        this.settings.duckDb = Number.isFinite(dk) ? Math.max(1, Math.min(40, dk)) : 15;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'pttReleaseDelayMs')) {
        const ms = Number(patch.pttReleaseDelayMs);
        this.settings.pttReleaseDelayMs = Number.isFinite(ms) ? Math.max(0, Math.min(5000, ms)) : 100;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'pttReleaseDelayEnabled')) {
        this.settings.pttReleaseDelayEnabled = Boolean(patch.pttReleaseDelayEnabled);
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'pttWithVad')) {
        this.settings.pttWithVad = Boolean(patch.pttWithVad);
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'captureModeProfile')) {
        this.settings.captureModeProfile = VALID_CAPTURE_PROFILES.has(patch.captureModeProfile)
          ? patch.captureModeProfile
          : 'auto';
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'soundboardMuted')) {
        this.settings.soundboardMuted = Boolean(patch.soundboardMuted);
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'soundboardVolume')) {
        const sv = Number(patch.soundboardVolume);
        this.settings.soundboardVolume = Number.isFinite(sv) ? Math.max(0, Math.min(1, sv)) : 0.55;
      }

      if (this.highpass) {
        this.highpass.frequency.value = this.settings.typingAttenuation ? 80 : 20;
      }

      if (prevNsEngine !== this.settings.nsEngine || prevInput !== this.settings.inputDeviceId) {
        this._deepfilterFailed = false;
        this._rnnoiseFailed = false;
        this._lastVadProb = 1.0;
      }

      // Hot-update DSP worklet and VAD gate parameters immediately without tearing down mic
      this._postWorkletParams();
      this._postVadGateConfig();

      if (prevOut !== this.settings.outputDeviceId) {
        this._applyOutputDevice();
      }
      this._applyOutputVolumes();

      const needWorklet = this.settings.nsEngine === 'deepfilter' || this.settings.nsEngine === 'rnnoise' || this.settings.nsEngine === 'dlp_spectral' || Boolean(this.settings.typingAttenuation);
      const profileChanged = prevProfile !== this.settings.captureModeProfile;
      const inputChanged = prevInput !== this.settings.inputDeviceId;
      const typingNodeMismatch = this.settings.nsEngine === 'rnnoise' && Boolean(this.settings.typingAttenuation) !== Boolean(this._clickSuppressorNode);

      if ((this.inVoice || this.testing) && inputChanged) {
        if (profileChanged) {
          this._lastCaptureProfile = this.settings.captureModeProfile;
        }
        this._reacquireMic(profileChanged);
      } else if (
        this.rawMicStream &&
        (prevNsEngine !== this.settings.nsEngine ||
          prevEc !== this.settings.echoCancellation ||
          profileChanged ||
          typingNodeMismatch ||
          (!this.workletNode && needWorklet))
      ) {
        if (profileChanged) {
          this._lastCaptureProfile = this.settings.captureModeProfile;
        }
        this._reacquireMic(profileChanged);
      } else if (profileChanged) {
        this._lastCaptureProfile = this.settings.captureModeProfile;
      }
    }

    setMeterActive(active) {
      this._meterActive = Boolean(active);
      this._postWorkletParams();
      this._postVadGateConfig();
      if (this._meterActive && (this.inVoice || this.testing || this.whispering)) {
        this._ensureLoop();
      }
    }

    setPrioritySpeakers(uidArray) {
      this.priorityUids = new Set(Array.isArray(uidArray) ? uidArray.filter(Boolean) : []);
      this._applyOutputVolumes();
    }

    setServerModeration({ serverMuted, serverDeafened, timeoutUntil } = {}) {
      if (typeof serverMuted === 'boolean') this.serverMuted = serverMuted;
      if (typeof serverDeafened === 'boolean') this.serverDeafened = serverDeafened;
      if (typeof timeoutUntil === 'number' && Number.isFinite(timeoutUntil)) {
        this.timeoutUntil = timeoutUntil;
      }

      if (this.serverDeafened) {
        this.deafened = true;
        this.muted = true;
      }
      if (this.serverMuted || this.isTimedOut()) {
        this.muted = true;
      }
      if (this._isMicLocked()) {
        if (this.speaking) {
          this.speaking = false;
          this.onSpeakingChange(false);
        }
        if (this.whispering) {
          this.stopWhisper();
        }
        this._applyGate(0);
      }

      this._applyOutputVolumes();
      this._postVadGateConfig();
      this.onStateChange(this._statePayload());
    }

    setMuted(muted) {
      const wantMuted = Boolean(muted);
      if (!wantMuted && this._isMicLocked()) {
        this.muted = true;
        this._applyGate(0);
        this._postVadGateConfig();
        this.onStateChange(this._statePayload());
        return;
      }
      this.muted = wantMuted;
      if (this.muted && this.speaking) {
        this.speaking = false;
        this.onSpeakingChange(false);
      }
      this._applyGate(this.muted ? 0 : (this.whispering ? 1 : null));
      this._postVadGateConfig();
      this.onStateChange(this._statePayload());
    }

    setDeafened(deafened) {
      const wantDeafened = Boolean(deafened);
      if (!wantDeafened && this.serverDeafened) {
        this.deafened = true;
        this.muted = true;
        this._applyOutputVolumes();
        this._postVadGateConfig();
        this.onStateChange(this._statePayload());
        return;
      }
      this.deafened = wantDeafened;
      if (this.deafened) {
        this.muted = true;
        if (this.speaking) {
          this.speaking = false;
          this.onSpeakingChange(false);
        }
        this._applyGate(0);
      } else if (this.serverMuted || this.isTimedOut()) {
        this.muted = true;
      }
      this._applyOutputVolumes();
      this._postVadGateConfig();
      this.onStateChange(this._statePayload());
    }

    setPttPressed(pressed) {
      const next = Boolean(pressed);
      if (this.pttPressed && !next) {
        this._lastPttReleaseAt = performance.now();
      }
      this.pttPressed = next;
      this._postVadGateConfig();
    }

    setPeerVolume(uid, volume01to200) {
      const v = Math.max(0, Math.min(2, Number(volume01to200) / 100));
      if (!Number.isFinite(v)) return;
      this.peerVolumes.set(uid, v);
      this._savePeerVolumes();
      this._applyOutputVolumes();
    }

    resetPeerVolume(uid) {
      this.peerVolumes.delete(uid);
      this._savePeerVolumes();
      this._applyOutputVolumes();
    }

    getPeerVolume(uid) {
      return Math.round((this.peerVolumes.get(uid) ?? 1.0) * 100);
    }

    isSfuActive() {
      return this._activeTopology === 'sfu' && Boolean(this.sfuRoom && this._sfuConnected);
    }

    _sfuLib() {
      return global.LivekitClient || null;
    }

    _getAudioSinkEl() {
      if (this._audioSinkEl && document.body?.contains(this._audioSinkEl)) {
        return this._audioSinkEl;
      }
      if (typeof document === 'undefined' || !document.body) return null;
      let el = document.getElementById('dlp-audio-sink');
      if (!el) {
        el = document.createElement('div');
        el.id = 'dlp-audio-sink';
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;';
        document.body.appendChild(el);
      }
      this._audioSinkEl = el;
      return el;
    }

    async _isAudioCtxStalled() {
      const ctx = this.audioCtx;
      if (!ctx) return false;
      if (ctx.state === 'closed' || ctx.state === 'interrupted') return true;
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch { return true; }
      }
      const t0 = ctx.currentTime;
      await new Promise((r) => setTimeout(r, 120));
      return this.audioCtx === ctx && ctx.currentTime === t0;
    }

    _handleDeviceChange() {
      if (this._deviceChangeTimer) clearTimeout(this._deviceChangeTimer);
      this._deviceChangeTimer = setTimeout(async () => {
        this._deviceChangeTimer = null;
        try {
          const { inputs, outputs } = await this.listDevices();
          let inputLost = false;
          let outputLost = false;
          let inputRestored = false;
          let outputRestored = false;

          // Track OS default device swaps (e.g. USB headset unplugged/replugged while using System Default).
          const curDefIn = inputs.find((d) => d.deviceId === 'default')?.label || '';
          const curDefOut = outputs.find((d) => d.deviceId === 'default')?.label || '';
          const defaultInputChanged = Boolean(this._lastDefaultInputLabel && curDefIn && curDefIn !== this._lastDefaultInputLabel);
          const defaultOutputChanged = Boolean(this._lastDefaultOutputLabel && curDefOut && curDefOut !== this._lastDefaultOutputLabel);
          if (curDefIn) this._lastDefaultInputLabel = curDefIn;
          if (curDefOut) this._lastDefaultOutputLabel = curDefOut;

          // Auto-restore preferred input if it reappeared (match by deviceId or label after USB re-enumeration).
          if (!this.settings.inputDeviceId && (this._preferredInputId || this._preferredInputLabel)) {
            const restored = inputs.find((d) =>
              (this._preferredInputId && d.deviceId === this._preferredInputId) ||
              (this._preferredInputLabel && d.label === this._preferredInputLabel)
            );
            if (restored) {
              this.settings.inputDeviceId = restored.deviceId;
              this._preferredInputId = restored.deviceId;
              if (restored.label) this._preferredInputLabel = restored.label;
              inputRestored = true;
            }
          } else if (this.settings.inputDeviceId) {
            const existing = inputs.find((d) => d.deviceId === this.settings.inputDeviceId);
            if (!existing) {
              // Keep _preferredInputId/_preferredInputLabel intact so we restore on reconnect.
              this.settings.inputDeviceId = '';
              inputLost = true;
            } else if (existing.label && !this._preferredInputLabel) {
              this._preferredInputLabel = existing.label;
            }
          }

          // Auto-restore preferred output if it reappeared.
          if (!this.settings.outputDeviceId && (this._preferredOutputId || this._preferredOutputLabel)) {
            const restored = outputs.find((d) =>
              (this._preferredOutputId && d.deviceId === this._preferredOutputId) ||
              (this._preferredOutputLabel && d.label === this._preferredOutputLabel)
            );
            if (restored) {
              this.settings.outputDeviceId = restored.deviceId;
              this._preferredOutputId = restored.deviceId;
              if (restored.label) this._preferredOutputLabel = restored.label;
              outputRestored = true;
            }
          } else if (this.settings.outputDeviceId) {
            const existing = outputs.find((d) => d.deviceId === this.settings.outputDeviceId);
            if (!existing) {
              this.settings.outputDeviceId = '';
              outputLost = true;
            } else if (existing.label && !this._preferredOutputLabel) {
              this._preferredOutputLabel = existing.label;
            }
          }

          const prevInputCount = this._lastInputCount ?? inputs.length;
          this._lastInputCount = inputs.length;
          const newInputAppeared = inputs.length > prevInputCount;

          const activeTracks = this.rawMicStream?.getAudioTracks?.() || [];
          const micDead = Boolean(
            this.rawMicStream && !activeTracks.some((t) => t.readyState === 'live' && !t.muted)
          );
          const ctxStalled = await this._isAudioCtxStalled();
          const outputNeedsRebuild = outputLost || outputRestored || defaultOutputChanged || ctxStalled;
          const inputNeedsRebuild = this.rawMicStream
            ? (inputLost || inputRestored || defaultInputChanged || micDead)
            : ((newInputAppeared || inputRestored) && this.micStatus !== 'denied');

          if (this.inVoice || this.testing || this.whispering) {
            if (outputNeedsRebuild) {
              // Recreate ONLY playback AudioContext so Chromium rebinds to the live WASAPI endpoint without killing mic capture.
              await this._reacquirePlaybackCtx().catch(() => {});
              await this._applyOutputDevice();
            }
            if (inputNeedsRebuild) {
              await this._reacquireMic(false).catch(() => {});
            } else if (!outputNeedsRebuild) {
              await this._applyOutputDevice();
            }
          } else if (this.audioCtx && outputNeedsRebuild) {
            // Not in voice: close stale AudioContext so the next sound cue / join starts clean.
            try { this.outputLimiter?.disconnect(); } catch {}
            this.outputLimiter = null;
            this._outputLimiterCtx = null;
            this._audioCtxSinkId = '';
            try { await this.audioCtx.close(); } catch {}
            this.audioCtx = null;
            this._lastAudioCtxTime = null;
          }

          this.onDevicesChanged({
            inputs,
            outputs,
            inputDeviceId: this.settings.inputDeviceId,
            outputDeviceId: this.settings.outputDeviceId,
            inputLost,
            outputLost,
            inputRestored,
            outputRestored,
          });
        } catch {}
      }, 500);
    }

    async _attachRemoteAudioPeer(uid, stream, { pc = null, sfu = false } = {}) {
      let peer = this.peers.get(uid);
      if (!peer) {
        peer = {
          uid,
          pc,
          sfu,
          audioEl: null,
          gainNode: null,
          sourceNode: null,
          analyser: null,
          remoteStream: null,
          prevStats: null,
          speaking: false,
          pendingIce: [],
          makingOffer: false,
          ignoreOffer: false,
          iceRestartTimer: null,
          iceCheckTimer: null,
          _attachSeq: 0,
        };
        this.peers.set(uid, peer);
      } else {
        // Close legacy P2P connection when upgrading an existing peer to SFU
        if (sfu && !peer.sfu && peer.pc) {
          if (peer.iceRestartTimer) { clearTimeout(peer.iceRestartTimer); peer.iceRestartTimer = null; }
          if (peer.iceCheckTimer) { clearTimeout(peer.iceCheckTimer); peer.iceCheckTimer = null; }
          try { peer.pc.close(); } catch {}
          peer.pc = null;
        } else if (pc && !peer.pc) {
          peer.pc = pc;
        }
        peer.sfu = sfu;
        if (peer.sourceNode) { try { peer.sourceNode.disconnect(); } catch {} peer.sourceNode = null; }
        if (peer.analyser) { try { peer.analyser.disconnect(); } catch {} peer.analyser = null; }
        if (peer.gainNode) { try { peer.gainNode.disconnect(); } catch {} peer.gainNode = null; }
        if (peer.audioEl) {
          try { peer.audioEl.pause(); } catch {}
          try { peer.audioEl.srcObject = null; } catch {}
          try { peer.audioEl.remove?.(); } catch {}
          peer.audioEl = null;
        }
      }
      const seq = (peer._attachSeq = (peer._attachSeq || 0) + 1);
      peer.remoteStream = stream;
      const audioEl = new Audio();
      audioEl.autoplay = true;
      audioEl.playsInline = true;
      audioEl.srcObject = stream;
      audioEl.muted = this.deafened;
      const sink = this._getAudioSinkEl();
      if (sink) sink.appendChild(audioEl);
      if (typeof audioEl.setSinkId === 'function') {
        try { await audioEl.setSinkId(this.settings.outputDeviceId || ''); } catch {}
      }
      if (this.peers.get(uid) !== peer || peer._attachSeq !== seq) {
        try { audioEl.pause(); } catch {}
        try { audioEl.srcObject = null; } catch {}
        try { audioEl.remove?.(); } catch {}
        return peer;
      }
      peer.audioEl = audioEl;
      try {
        const ctx = await this._ensureAudioCtx();
        if (this.peers.get(uid) !== peer || peer._attachSeq !== seq) {
          try { audioEl.pause(); } catch {}
          try { audioEl.srcObject = null; } catch {}
          try { audioEl.remove?.(); } catch {}
          return peer;
        }
        if (ctx) {
          const limiter = this._ensureOutputLimiter(ctx);
          const src = ctx.createMediaStreamSource(stream);
          const an = ctx.createAnalyser();
          an.fftSize = 512;
          src.connect(an);
          peer.sourceNode = src;
          peer.analyser = an;
          if (this._shouldUseElFallbackForSink()) {
            // AudioContext.setSinkId unavailable for custom output device: route audible output via audioEl
            const target = this.deafened ? 0 : (this.peerVolumes.get(uid) ?? 1.0) * this.settings.outputVolume;
            audioEl.volume = Math.max(0, Math.min(1, target));
            peer.gainNode = null;
          } else {
            const gn = ctx.createGain();
            gn.gain.value = this.deafened ? 0 : (this.peerVolumes.get(uid) ?? 1.0) * this.settings.outputVolume;
            an.connect(gn);
            gn.connect(limiter);
            audioEl.volume = 0;
            peer.gainNode = gn;
          }
        }
      } catch {
        audioEl.volume = 1;
      }
      audioEl.play().catch(() => {});
      const aTrack = stream.getAudioTracks?.()[0];
      if (aTrack) {
        aTrack.addEventListener('unmute', () => {
          if (this.peers.get(uid) !== peer || peer._attachSeq !== seq) return;
          if (this.audioCtx && this.audioCtx.state === 'suspended') {
            this.audioCtx.resume().catch(() => {});
          }
          if (peer.audioEl && peer.audioEl.paused && !this.deafened) {
            peer.audioEl.play().catch(() => {});
          }
        });
      }
      this._applyOutputVolumes();
      return peer;
    }

    async _publishSfuMicTrack(forceRepublish = false) {
      const room = this.sfuRoom;
      if (!room || !this._sfuConnected) return;
      // Only deduplicate if the in-flight publish is for THIS exact LiveKit room instance.
      if (this._sfuMicPublishPromise && this._sfuMicPublishRoom === room) {
        return this._sfuMicPublishPromise;
      }
      const withTimeout = (p, ms) => Promise.race([
        p,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`SFU publish timeout (${ms}ms)`)), ms)),
      ]);
      this._sfuMicPublishRoom = room;
      const pubPromise = (async () => {
        if (this.sfuRoom !== room || !this._sfuConnected) return;
        const lk = this._sfuLib();
        const micTrack = this.processedStream?.getAudioTracks?.()[0];
        if (!lk || !micTrack || micTrack.readyState !== 'live') return;
        if (!micTrack.enabled) micTrack.enabled = true;
        // Skip if this exact live mic track is already published and unmuted
        const curTrack = this._sfuMicPub?.track?.mediaStreamTrack;
        const localAudioCount = room.localParticipant?.audioTrackPublications?.size || 0;
        if (!forceRepublish && curTrack && curTrack.id === micTrack.id && curTrack.readyState === 'live' && localAudioCount > 0) {
          if (this._sfuMicPub.isMuted && !this._isMicLocked() && typeof this._sfuMicPub.unmute === 'function') {
            try { await withTimeout(this._sfuMicPub.unmute(), 4000); } catch {}
          }
          return;
        }
        const isMusic = Boolean(this.topologyInfo?.is_music);
        const bitrate = isMusic
          ? Math.max(96000, Number(this.topologyInfo?.recommended_bitrate_bps) || 96000)
          : (Number(this.topologyInfo?.recommended_bitrate_bps) || this.settings.bitrateBps || 48000);
        try {
          if (this._sfuMicPub?.track) {
            await withTimeout(room.localParticipant.unpublishTrack(this._sfuMicPub.track, false), 4000);
            if (this.sfuRoom === room) this._sfuMicPub = null;
          }
        } catch {
          if (this.sfuRoom === room) this._sfuMicPub = null;
        }
        if (this.sfuRoom !== room || !this._sfuConnected) return;
        try {
          const pub = await withTimeout(
            room.localParticipant.publishTrack(micTrack, {
              name: 'mic',
              source: lk.Track.Source.Microphone,
              dtx: !isMusic,
              red: !isMusic,
              audioPreset: { maxBitrate: bitrate },
            }),
            8000
          );
          if (this.sfuRoom === room) {
            this._sfuMicPub = pub;
            this._sfuZeroOutStreak = 0;
            this._sfuLastOutPackets = null;
            if (pub?.isMuted && !this._isMicLocked() && typeof pub.unmute === 'function') {
              try { await withTimeout(pub.unmute(), 4000); } catch {}
            }
          }
        } catch (err) {
          if (this.sfuRoom === room) this._sfuMicPub = null;
          console.warn('[VoiceEngine] SFU mic publish failed:', err);
        }
      })().finally(() => {
        if (this._sfuMicPublishPromise === pubPromise) {
          this._sfuMicPublishPromise = null;
          this._sfuMicPublishRoom = null;
        }
      });
      this._sfuMicPublishPromise = pubPromise;
      return pubPromise;
    }

    async _publishSfuScreenTracks() {
      if (!this.sfuRoom || !this._sfuConnected || !this.screenStream) return;
      const lk = this._sfuLib();
      if (!lk) return;
      await this._unpublishSfuScreenTracks();
      const fps = Number(this._screenOpts?.fps) || 24;
      const { maxKbps } = this._screenBitrateBudget();
      const useSimulcast = this.settings.screenSimulcast === true;
      for (const vt of this.screenStream.getVideoTracks()) {
        try {
          const pub = await this.sfuRoom.localParticipant.publishTrack(vt, {
            name: 'screen',
            source: lk.Track.Source.ScreenShare,
            simulcast: useSimulcast,
            videoEncoding: { maxBitrate: maxKbps * 1000, maxFramerate: fps },
            screenShareSimulcastLayers: (useSimulcast && lk.VideoPreset)
              ? [new lk.VideoPreset(640, 360, 250_000, Math.min(15, fps))]
              : [],
          });
          if (pub) this._sfuScreenPubs.push(pub);
        } catch (err) {
          console.warn('[VoiceEngine] SFU screen video publish failed:', err);
        }
      }
      for (const at of this.screenStream.getAudioTracks()) {
        try {
          const pub = await this.sfuRoom.localParticipant.publishTrack(at, {
            name: 'screen-audio',
            source: lk.Track.Source.ScreenShareAudio,
            dtx: true,
            red: true,
            audioPreset: { maxBitrate: 48000 },
          });
          if (pub) this._sfuScreenPubs.push(pub);
        } catch {}
      }
    }

    async _unpublishSfuScreenTracks() {
      if (!this._sfuScreenPubs.length) return;
      const pubs = this._sfuScreenPubs.splice(0);
      for (const pub of pubs) {
        try {
          if (this.sfuRoom && pub?.track) {
            await this.sfuRoom.localParticipant.unpublishTrack(pub.track, false);
          }
        } catch {}
      }
    }

    _scheduleSfuTokenRefresh(ttlSec) {
      if (this._sfuTokenRefreshTimer) {
        clearTimeout(this._sfuTokenRefreshTimer);
        this._sfuTokenRefreshTimer = null;
      }
      if (!this.inVoice || this.topologyInfo?.topology !== 'sfu' || !this._sfuConnected) return;
      const ttl = Math.max(60, Number(ttlSec) || Number(this.topologyInfo?.ttl_sec) || 600);
      const delayMs = Math.max(60_000, Math.round(ttl * 0.7 * 1000));
      this._sfuTokenRefreshTimer = setTimeout(() => {
        this._sfuTokenRefreshTimer = null;
        if (this.inVoice && this._sfuConnected && this.topologyInfo?.topology === 'sfu') {
          this.onSfuTokenRequest();
        }
      }, delayMs);
    }

    _scheduleSfuReconnect() {
      if (!this.inVoice || this.topologyInfo?.topology !== 'sfu' || !this._sfuLib()) return;
      if (this._sfuReconnectTimer) return;
      const delays = [1000, 2000, 4000, 8000, 15000];
      const delayMs = delays[Math.min(this._sfuReconnectAttempts, delays.length - 1)];
      this._sfuReconnectAttempts += 1;
      this._sfuReconnectTimer = setTimeout(() => {
        this._sfuReconnectTimer = null;
        if (this.inVoice && this.topologyInfo?.topology === 'sfu' && !this._sfuConnected) {
          this.onSfuTokenRequest();
        }
      }, delayMs);
    }

    async _connectSfu(info) {
      const lk = this._sfuLib();
      if (!lk || !info?.sfu_url || !info?.sfu_token) return false;
      const roomKey = `${info.sfu_url}|${info.sfu_room || this.currentChannelId || ''}`;
      if (this.sfuRoom && this._sfuConnected && this._sfuRoomKey === roomKey) {
        this._activeTopology = 'sfu';
        return true;
      }
      // Deduplicate concurrent connect attempts for the same SFU room (e.g. peer join/leave broadcasts)
      if (this._sfuConnectPromise && this._sfuConnectingKey === roomKey) {
        return this._sfuConnectPromise;
      }
      this._sfuConnectingKey = roomKey;
      const connectPromise = this._connectSfuInner(info, roomKey).finally(() => {
        if (this._sfuConnectPromise === connectPromise) {
          this._sfuConnectPromise = null;
          this._sfuConnectingKey = '';
        }
      });
      this._sfuConnectPromise = connectPromise;
      return connectPromise;
    }

    async _connectSfuInner(info, roomKey) {
      const lk = this._sfuLib();
      if (!lk || !info?.sfu_url || !info?.sfu_token) return false;
      const seq = ++this._sfuOpSeq;
      this._activeTopology = 'sfu';
      await this._disconnectSfu({ clearWatching: false, keepKnown: true });
      if (seq !== this._sfuOpSeq || !this.inVoice) return false;
      const isMusic = Boolean(info.is_music);
      const { Room, RoomEvent, Track } = lk;
      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        stopLocalTrackOnUnpublish: false,
        publishDefaults: {
          dtx: !isMusic,
          red: !isMusic,
          audioPreset: { maxBitrate: isMusic ? 96000 : 48000 },
        },
      });
      this.sfuRoom = room;
      this._sfuRoomKey = roomKey;

      const syncRemoteParticipants = () => {
        if (!room.remoteParticipants) return;
        for (const participant of room.remoteParticipants.values()) {
          const uid = String(participant?.identity || '');
          if (!uid || uid === this.selfUid) continue;
          for (const pub of participant.trackPublications?.values?.() || []) {
            if (pub?.kind === Track.Kind.Audio && pub?.source !== Track.Source.ScreenShareAudio) {
              if (!pub.isSubscribed && typeof pub.setSubscribed === 'function') {
                try { pub.setSubscribed(true); } catch {}
              }
              const mst = pub?.track?.mediaStreamTrack;
              const existing = this.peers.get(uid);
              if (mst && (!existing || !existing.sfu || existing.remoteStream?.getAudioTracks?.()[0]?.id !== mst.id)) {
                this._attachRemoteAudioPeer(uid, new MediaStream([mst]), { pc: null, sfu: true });
              }
            }
          }
        }
      };

      room.on(RoomEvent.TrackPublished, (pub, participant) => {
        if (this.sfuRoom !== room) return;
        const uid = String(participant?.identity || '');
        if (!uid || uid === this.selfUid) return;
        if (pub && pub.kind === Track.Kind.Audio && pub.source !== Track.Source.ScreenShareAudio) {
          try { if (!pub.isSubscribed && typeof pub.setSubscribed === 'function') pub.setSubscribed(true); } catch {}
        }
      });

      room.on(RoomEvent.TrackUnmuted, (pub, participant) => {
        if (this.sfuRoom !== room) return;
        const uid = String(participant?.identity || '');
        if (!uid || uid === this.selfUid) return;
        if (pub?.kind === Track.Kind.Audio && pub?.source !== Track.Source.ScreenShareAudio && pub?.track?.mediaStreamTrack) {
          const existing = this.peers.get(uid);
          if (!existing || !existing.sfu || existing.remoteStream?.getAudioTracks?.()[0]?.id !== pub.track.mediaStreamTrack.id) {
            this._attachRemoteAudioPeer(uid, new MediaStream([pub.track.mediaStreamTrack]), { pc: null, sfu: true });
          } else {
            if (this.audioCtx && this.audioCtx.state === 'suspended') this.audioCtx.resume().catch(() => {});
            if (existing.audioEl && existing.audioEl.paused && !this.deafened) existing.audioEl.play().catch(() => {});
          }
        }
      });

      room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (this.sfuRoom !== room) return;
        if (!room.canPlaybackAudio) {
          try { room.startAudio?.().catch?.(() => {}); } catch {}
        }
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
          this.audioCtx.resume().catch(() => {});
        }
      });

      room.on(RoomEvent.Reconnected, () => {
        if (this.sfuRoom !== room) return;
        this._sfuConnected = true;
        this._sfuReconnectAttempts = 0;
        syncRemoteParticipants();
        if (this.processedStream) {
          this._publishSfuMicTrack();
        }
      });

      if (RoomEvent.ParticipantPermissionsChanged) {
        room.on(RoomEvent.ParticipantPermissionsChanged, (_prev, participant) => {
          if (this.sfuRoom !== room) return;
          if (participant?.identity === this.selfUid && participant?.permissions?.canPublish && this.processedStream) {
            this._publishSfuMicTrack();
          }
        });
      }

      room.on(RoomEvent.TrackSubscribed, (track, pub, participant) => {
        if (this.sfuRoom !== room) return;
        const uid = String(participant?.identity || '');
        if (!uid || uid === this.selfUid) return;
        const src = pub?.source;
        if (src === Track.Source.ScreenShare || src === Track.Source.ScreenShareAudio) {
          let stream = this._sfuRemoteScreenStreams.get(uid);
          if (!stream) {
            stream = new MediaStream();
            this._sfuRemoteScreenStreams.set(uid, stream);
          }
          const mst = track.mediaStreamTrack;
          if (mst && !stream.getTracks().some((t) => t.id === mst.id)) {
            stream.addTrack(mst);
          }
          if (this._sfuWatching.has(uid)) {
            this.onScreenStream(uid, stream);
          }
          return;
        }
        if (track.kind === Track.Kind.Audio && track.mediaStreamTrack) {
          this._attachRemoteAudioPeer(uid, new MediaStream([track.mediaStreamTrack]), { pc: null, sfu: true });
        }
      });

      room.on(RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
        if (this.sfuRoom !== room) return;
        const uid = String(participant?.identity || '');
        const src = pub?.source;
        if (src === Track.Source.ScreenShare || src === Track.Source.ScreenShareAudio) {
          const stream = this._sfuRemoteScreenStreams.get(uid);
          const mst = track?.mediaStreamTrack;
          if (stream && mst) stream.removeTrack(mst);
          if (stream && stream.getTracks().length === 0) {
            this._sfuRemoteScreenStreams.delete(uid);
            if (this._sfuWatching.has(uid)) this.onScreenStream(uid, null);
          }
          return;
        }
        if (track?.kind === Track.Kind.Audio) {
          const p = this.peers.get(uid);
          if (p?.sfu) this.removePeer(uid, { keepKnown: true });
        }
      });

      room.on(RoomEvent.ParticipantDisconnected, (participant) => {
        if (this.sfuRoom !== room) return;
        const uid = String(participant?.identity || '');
        const p = this.peers.get(uid);
        if (p?.sfu) this.removePeer(uid);
        if (this._sfuRemoteScreenStreams.delete(uid) && this._sfuWatching.has(uid)) {
          this.onScreenStream(uid, null);
        }
      });

      room.on(RoomEvent.Disconnected, () => {
        if (this.sfuRoom !== room) return;
        this._sfuConnected = false;
        this._sfuMicPub = null;
        this._scheduleSfuReconnect();
      });

      try {
        await room.connect(info.sfu_url, info.sfu_token, { autoSubscribe: true });
        if (seq !== this._sfuOpSeq || this.sfuRoom !== room || !this.inVoice) {
          try { await room.disconnect(); } catch {}
          return false;
        }
        this._sfuConnected = true;
        this._sfuReconnectAttempts = 0;
        if (this._sfuReconnectTimer) {
          clearTimeout(this._sfuReconnectTimer);
          this._sfuReconnectTimer = null;
        }
        this._activeTopology = 'sfu';
        this._scheduleSfuTokenRefresh(info.ttl_sec ?? this.topologyInfo?.ttl_sec);
        try { await room.startAudio?.(); } catch {}
        syncRemoteParticipants();
        if (this.processedStream) {
          await this._publishSfuMicTrack();
        }
        if (this.screenSharing && this.screenStream) {
          await this._publishSfuScreenTracks();
        }
        // Make-before-break: close legacy P2P voice & screen peers now that SFU is live.
        for (const [uid, peer] of [...this.peers.entries()]) {
          if (!peer.sfu) this.removePeer(uid, { keepKnown: true });
        }
        for (const watcherUid of [...this.screenOutPeers.keys()]) {
          this.handleScreenWatcherLeft(watcherUid);
        }
        for (const streamerUid of [...this.screenInPeers.keys()]) {
          this._disposeScreenInEntry(streamerUid, false);
        }
        return true;
      } catch (err) {
        console.warn('[VoiceEngine] SFU connect failed, scheduling retry:', err);
        if (this.sfuRoom === room) {
          this.sfuRoom = null;
          this._sfuConnected = false;
          this._sfuRoomKey = '';
          this._sfuMicPub = null;
        }
        try { await room.disconnect(); } catch {}
        if (seq === this._sfuOpSeq && this.inVoice && this.topologyInfo?.topology === 'sfu') {
          this._scheduleSfuReconnect();
        }
        return false;
      }
    }

    async _disconnectSfu({ clearWatching = true, keepKnown = false } = {}) {
      if (this._sfuReconnectTimer) {
        clearTimeout(this._sfuReconnectTimer);
        this._sfuReconnectTimer = null;
      }
      if (this._sfuTokenRefreshTimer) {
        clearTimeout(this._sfuTokenRefreshTimer);
        this._sfuTokenRefreshTimer = null;
      }
      this._sfuMicPub = null;
      this._sfuMicPublishPromise = null;
      this._sfuMicPublishRoom = null;
      this._sfuLastOutPackets = null;
      this._sfuZeroOutStreak = 0;
      this._sfuScreenPubs = [];
      this._sfuConnected = false;
      this._sfuRoomKey = '';
      this._sfuRemoteScreenStreams.clear();
      if (clearWatching) this._sfuWatching.clear();
      // Remove existing SFU peer entries BEFORE awaiting room.disconnect() so a newly joined room's peers are never wiped
      for (const [uid, peer] of [...this.peers.entries()]) {
        if (peer.sfu) this.removePeer(uid, { keepKnown });
      }
      const room = this.sfuRoom;
      this.sfuRoom = null;
      if (room) {
        try { await room.disconnect(); } catch {}
      }
    }

    setSfuToken(info) {
      if (!info?.sfu_url || !info?.sfu_token) return;
      this.topologyInfo = { ...this.topologyInfo, ...info };
      if (this.inVoice && this.topologyInfo?.topology === 'sfu') {
        if (this._sfuConnected) {
          this._scheduleSfuTokenRefresh(info.ttl_sec ?? this.topologyInfo?.ttl_sec);
        } else {
          this._connectSfu(this.topologyInfo);
        }
      }
    }

    setTopology(info, peerUids = null) {
      if (!info || typeof info !== 'object') return;
      if (Array.isArray(peerUids)) {
        this._knownPeerUids = new Set(peerUids.filter((u) => u && u !== this.selfUid));
      }
      const prevTopo = this._activeTopology;
      this.topologyInfo = {
        ...this.topologyInfo,
        ...info,
      };
      if (typeof this.topologyInfo.recommended_bitrate_bps === 'number') {
        this.applyAdaptiveBitrate(this.topologyInfo.recommended_bitrate_bps);
      }
      if (!this.inVoice) return;
      if (info.topology === 'sfu' && info.sfu_url && info.sfu_token && this._sfuLib()) {
        this._connectSfu(info);
      } else if (info.topology === 'mesh' && (prevTopo === 'sfu' || this.sfuRoom)) {
        this._sfuOpSeq++;
        this._sfuReconnectAttempts = 0;
        this._activeTopology = 'mesh';
        this._disconnectSfu({ clearWatching: false, keepKnown: true }).then(async () => {
          if (!this.inVoice || this._activeTopology !== 'mesh') return;
          for (const uid of this._knownPeerUids) {
            if (!this.peers.has(uid)) {
              const init = Boolean(this.selfUid && this.selfUid < uid);
              await this.onPeerJoined(uid, init);
            }
          }
          if (this.screenSharing && this.screenStream) {
            // Re-announce active share so P2P watchers reconnect cleanly
            this.sendSignal({
              type: 'screen:start',
              channelId: this.currentChannelId,
              width: this._screenOpts?.width || 1280,
              height: this._screenOpts?.height || 720,
              fps: this._screenOpts?.fps || 24,
              voiceMutedForViewers: this.screenVoiceMutedForViewers,
              hasAudio: Boolean(this.screenStream.getAudioTracks().length),
            });
          }
        });
      }
    }

    async applyAdaptiveBitrate(bps) {
      const num = Number(bps);
      if (!Number.isFinite(num)) return;
      const clamped = Math.round(Math.max(24000, Math.min(128000, num)));
      this.settings.bitrateBps = clamped;
      const applyToSender = async (sender) => {
        if (!sender || !sender.track || sender.track.kind !== 'audio') return;
        try {
          const params = sender.getParameters() || {};
          if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = clamped;
          await sender.setParameters(params);
        } catch {}
      };
      if (this.isSfuActive() && this.sfuRoom) {
        const pubPc = this.sfuRoom.engine?.pcManager?.publisher?.pc;
        if (pubPc) {
          for (const sender of pubPc.getSenders()) {
            await applyToSender(sender);
          }
        }
      }
      for (const peer of this.peers.values()) {
        if (!peer.pc) continue;
        const sender = peer.pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
        await applyToSender(sender);
      }
    }

    async playCue(name) {
      try {
        if (!this.settings.uiSounds) return;
        const baseVol = Math.max(0, Math.min(1, Number(this.settings.uiSoundVolume ?? 0.35)));
        if (baseVol <= 0) return;

        const isRemote = REMOTE_CUES.has(name);
        if (this.deafened && isRemote) return;
        const vol = this.deafened ? baseVol * 0.7 : baseVol;

        const ctx = await this._ensureAudioCtx();
        if (!ctx) return;
        const dest = this._ensureOutputLimiter(ctx) || ctx.destination;
        const now = ctx.currentTime;

        const tone = (freqStart, freqEnd, startOffset, durationSec, type = 'sine', gainScale = 1.0) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = type;
          const t0 = now + startOffset;
          const t1 = t0 + durationSec;
          osc.frequency.setValueAtTime(freqStart, t0);
          if (freqEnd !== freqStart) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t1);
          }
          const peak = Math.max(0.0005, vol * 0.22 * gainScale);
          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.012, durationSec * 0.25));
          gain.gain.exponentialRampToValueAtTime(0.0001, t1);
          osc.connect(gain);
          gain.connect(dest);
          osc.start(t0);
          osc.stop(t1 + 0.01);
        };

        switch (name) {
          case 'join':
            tone(523.25, 523.25, 0, 0.075, 'sine', 0.9);
            tone(659.25, 659.25, 0.055, 0.095, 'sine', 0.85);
            break;
          case 'leave':
            tone(523.25, 493.88, 0, 0.07, 'sine', 0.8);
            tone(392.0, 349.23, 0.055, 0.09, 'sine', 0.75);
            break;
          case 'mute':
            tone(420, 280, 0, 0.055, 'triangle', 0.8);
            break;
          case 'unmute':
            tone(340, 510, 0, 0.055, 'sine', 0.85);
            break;
          case 'deafen':
            tone(380, 300, 0, 0.06, 'triangle', 0.75);
            tone(290, 220, 0.05, 0.075, 'triangle', 0.7);
            break;
          case 'undeafen':
            tone(320, 440, 0, 0.05, 'sine', 0.8);
            tone(480, 640, 0.048, 0.075, 'sine', 0.85);
            break;
          case 'whisper_in':
            tone(880, 1046.5, 0, 0.065, 'sine', 0.65);
            break;
          case 'whisper_out':
            tone(660, 700, 0, 0.05, 'sine', 0.6);
            break;
          case 'poke':
            tone(784, 784, 0, 0.055, 'sine', 0.95);
            tone(987.77, 987.77, 0.07, 0.065, 'sine', 0.95);
            break;
          default:
            break;
        }
      } catch {}
    }

    async playSoundboardClip(clip) {
      try {
        if (!clip || this.deafened || this.settings.soundboardMuted) return;
        const rawVol = Number(this.settings.soundboardVolume);
        const vol = Math.max(0, Math.min(1, Number.isFinite(rawVol) ? rawVol : 0.55));
        if (vol <= 0) return;

        if (clip.audio_url) {
          if (this._activeSoundEls.size >= 3) {
            const oldest = this._activeSoundEls.values().next().value;
            if (oldest) {
              try { oldest.pause(); oldest.src = ''; } catch {}
              this._activeSoundEls.delete(oldest);
            }
          }
          const el = new Audio(clip.audio_url);
          el.volume = vol;
          const cleanup = () => {
            this._activeSoundEls.delete(el);
            try { el.src = ''; } catch {}
          };
          el.addEventListener('ended', cleanup, { once: true });
          el.addEventListener('error', cleanup, { once: true });
          this._activeSoundEls.add(el);
          if (typeof el.setSinkId === 'function' && this.settings.outputDeviceId) {
            try { await el.setSinkId(this.settings.outputDeviceId); } catch {}
          }
          await el.play().catch(cleanup);
          return;
        }

        const ctx = await this._ensureAudioCtx();
        if (!ctx) return;
        const limiter = this._ensureOutputLimiter(ctx) || ctx.destination;
        const now = ctx.currentTime;

        const playTone = (f0, f1, tOff, dur, type = 'sine', g = 0.25, filterHz = 0) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = type;
          const t0 = now + tOff;
          const t1 = t0 + dur;
          osc.frequency.setValueAtTime(f0, t0);
          if (f1 !== f0) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t1);
          }
          const peak = Math.max(0.0005, vol * g);
          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.linearRampToValueAtTime(peak, t0 + Math.min(0.015, dur * 0.2));
          gain.gain.exponentialRampToValueAtTime(0.0001, t1);
          if (filterHz > 0) {
            const flt = ctx.createBiquadFilter();
            flt.type = 'lowpass';
            flt.frequency.setValueAtTime(filterHz, t0);
            osc.connect(flt);
            flt.connect(gain);
          } else {
            osc.connect(gain);
          }
          gain.connect(limiter);
          osc.start(t0);
          osc.stop(t1 + 0.02);
        };

        const playNoise = (tOff, dur, filterType, freqHz, q, g = 0.25) => {
          const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
          const buf = ctx.createBuffer(1, len, ctx.sampleRate);
          const ch = buf.getChannelData(0);
          for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
          const src = ctx.createBufferSource();
          src.buffer = buf;
          const flt = ctx.createBiquadFilter();
          flt.type = filterType;
          flt.frequency.setValueAtTime(freqHz, now + tOff);
          flt.Q.setValueAtTime(q, now + tOff);
          const gain = ctx.createGain();
          const t0 = now + tOff;
          const t1 = t0 + dur;
          gain.gain.setValueAtTime(Math.max(0.0005, vol * g), t0);
          gain.gain.exponentialRampToValueAtTime(0.0001, t1);
          src.connect(flt);
          flt.connect(gain);
          gain.connect(limiter);
          src.start(t0);
          src.stop(t1 + 0.02);
        };

        switch (String(clip.synth_key || '')) {
          case 'horn':
            // Punchy layered stadium air-horn chord
            playTone(349.23, 344.0, 0, 0.20, 'sawtooth', 0.22, 1800);
            playTone(440.0, 434.0, 0, 0.20, 'sawtooth', 0.20, 1800);
            playTone(523.25, 516.0, 0, 0.20, 'sawtooth', 0.20, 1800);
            playTone(349.23, 340.0, 0.22, 0.34, 'sawtooth', 0.24, 2100);
            playTone(440.0, 430.0, 0.22, 0.34, 'sawtooth', 0.22, 2100);
            playTone(523.25, 512.0, 0.22, 0.34, 'sawtooth', 0.22, 2100);
            break;
          case 'gg_fanfare':
            // Celebratory ascending C major fanfare
            playTone(523.25, 523.25, 0.0, 0.14, 'triangle', 0.24, 2800);
            playTone(659.25, 659.25, 0.11, 0.14, 'triangle', 0.24, 2800);
            playTone(783.99, 783.99, 0.22, 0.16, 'triangle', 0.26, 3000);
            playTone(1046.5, 1046.5, 0.34, 0.42, 'sawtooth', 0.18, 2400);
            playTone(523.25, 523.25, 0.34, 0.42, 'triangle', 0.20, 2200);
            playTone(783.99, 783.99, 0.34, 0.42, 'triangle', 0.18, 2400);
            break;
          case 'ready_check':
            // Crisp esports double harmonic chime
            playTone(880.0, 880.0, 0.0, 0.18, 'sine', 0.26);
            playTone(1318.5, 1318.5, 0.0, 0.16, 'triangle', 0.12);
            playTone(1046.5, 1046.5, 0.14, 0.26, 'sine', 0.28);
            playTone(1567.98, 1567.98, 0.14, 0.22, 'triangle', 0.13);
            break;
          case 'alert_ping':
            // Sharp tactical dual-tone radar ping
            playTone(1174.66, 987.77, 0.0, 0.12, 'sine', 0.26);
            playTone(1567.98, 1318.5, 0.11, 0.20, 'sine', 0.24);
            break;
          case 'victory_chime':
            // Sparkling bright major-9th bell shimmer
            playTone(523.25, 523.25, 0.0, 0.55, 'sine', 0.20);
            playTone(659.25, 659.25, 0.06, 0.55, 'sine', 0.19);
            playTone(783.99, 783.99, 0.12, 0.55, 'sine', 0.19);
            playTone(987.77, 987.77, 0.18, 0.60, 'sine', 0.17);
            playTone(1174.66, 1174.66, 0.24, 0.65, 'sine', 0.16);
            break;
          case 'sad_trombone':
            // Classic wah-wah-wah-waaaah brass slide
            playTone(311.13, 293.66, 0.0, 0.26, 'sawtooth', 0.22, 1100);
            playTone(293.66, 277.18, 0.28, 0.26, 'sawtooth', 0.22, 1000);
            playTone(277.18, 261.63, 0.56, 0.26, 'sawtooth', 0.22, 900);
            playTone(261.63, 220.0, 0.84, 0.68, 'sawtooth', 0.24, 820);
            break;
          case 'rimshot':
            // Ba-dum-tss!
            playTone(185, 95, 0.0, 0.12, 'triangle', 0.34);
            playNoise(0.0, 0.08, 'bandpass', 1200, 1.2, 0.18);
            playTone(150, 72, 0.16, 0.14, 'triangle', 0.36);
            playNoise(0.16, 0.09, 'bandpass', 900, 1.0, 0.16);
            playNoise(0.32, 0.48, 'highpass', 5200, 0.8, 0.28);
            break;
          case 'hype_drum':
            // Punchy double kick + snare hit + low boom
            playTone(140, 46, 0.0, 0.18, 'sine', 0.44);
            playNoise(0.0, 0.06, 'lowpass', 700, 0.9, 0.16);
            playTone(145, 48, 0.17, 0.18, 'sine', 0.44);
            playTone(210, 120, 0.32, 0.14, 'triangle', 0.26);
            playNoise(0.32, 0.16, 'bandpass', 2400, 0.9, 0.30);
            playTone(120, 42, 0.48, 0.32, 'sine', 0.46);
            break;
          default:
            playTone(660, 880, 0.0, 0.14, 'sine', 0.22);
            break;
        }
      } catch {}
    }

    async runSelfDiagnostics() {
      const audioCtxState = this.audioCtx ? this.audioCtx.state : 'uninitialized';
      const workletActive = Boolean(this.workletNode);
      const micGranted = Boolean(
        this.rawMicStream &&
        this.rawMicStream.getAudioTracks().some((t) => t.readyState === 'live')
      );

      let inputCount = 0;
      let outputCount = 0;
      try {
        const devs = await this.listDevices();
        inputCount = devs.inputs.length;
        outputCount = devs.outputs.length;
      } catch {}

      let iceHost = 0;
      let iceSrflx = 0;
      let iceRelay = 0;
      let iceLatencyMs = null;

      if (typeof RTCPeerConnection === 'function') {
        let pc = null;
        let timer = null;
        try {
          const t0 = performance.now();
          pc = new RTCPeerConnection({ iceServers: this.iceServers });
          pc.createDataChannel('diag');

          const gatherDone = new Promise((resolve) => {
            timer = setTimeout(resolve, 2500);
            pc.onicecandidate = (ev) => {
              if (!ev.candidate) {
                resolve();
                return;
              }
              if (iceLatencyMs === null) {
                iceLatencyMs = Math.round(performance.now() - t0);
              }
              const cand = ev.candidate.candidate || '';
              const type = ev.candidate.type || (cand.match(/\btyp\s+(host|srflx|relay)\b/i)?.[1] || '').toLowerCase();
              if (type === 'host') iceHost += 1;
              else if (type === 'srflx') iceSrflx += 1;
              else if (type === 'relay') iceRelay += 1;
            };
            pc.onicegatheringstatechange = () => {
              if (pc && pc.iceGatheringState === 'complete') resolve();
            };
          });

          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await gatherDone;
        } catch {
          // Leave counts as gathered so far
        } finally {
          if (timer) clearTimeout(timer);
          if (pc) {
            try { pc.close(); } catch {}
          }
        }
      }

      return {
        audioCtxState,
        workletActive,
        micGranted,
        inputCount,
        outputCount,
        iceHost,
        iceSrflx,
        iceRelay,
        iceLatencyMs,
      };
    }

    async listDevices() {
      if (!navigator.mediaDevices?.enumerateDevices) return { inputs: [], outputs: [] };
      const all = await navigator.mediaDevices.enumerateDevices();
      const inputs = all.filter((d) => d.kind === 'audioinput');
      const outputs = all.filter((d) => d.kind === 'audiooutput');
      if (!this._lastDefaultInputLabel) {
        const defIn = inputs.find((d) => d.deviceId === 'default')?.label || '';
        if (defIn) this._lastDefaultInputLabel = defIn;
      }
      if (!this._lastDefaultOutputLabel) {
        const defOut = outputs.find((d) => d.deviceId === 'default')?.label || '';
        if (defOut) this._lastDefaultOutputLabel = defOut;
      }
      return { inputs, outputs };
    }

    async _ensureAudioCtx() {
      let created = false;
      if (!this.audioCtx || this.audioCtx.state === 'closed') {
        const Ctx = global.AudioContext || global.webkitAudioContext;
        if (!Ctx) return null;
        this.audioCtx = new Ctx({ sampleRate: 48000, latencyHint: this._getLatencyHint() });
        this._audioCtxSinkId = '';
        this._lastAudioCtxTime = null;
        created = true;
      }
      const wantSink = this.settings.outputDeviceId || '';
      if (typeof this.audioCtx.setSinkId === 'function' && (created ? wantSink : wantSink !== this._audioCtxSinkId)) {
        try {
          await this.audioCtx.setSinkId(wantSink);
          this._audioCtxSinkId = wantSink;
        } catch {}
      }
      if (this.audioCtx.state === 'suspended') {
        try { await this.audioCtx.resume(); } catch {}
      }
      return this.audioCtx;
    }

    async _ensureCaptureCtx() {
      if (!this.captureCtx || this.captureCtx.state === 'closed') {
        const Ctx = global.AudioContext || global.webkitAudioContext;
        if (!Ctx) return null;
        this.captureCtx = new Ctx({ sampleRate: 48000, latencyHint: this._getLatencyHint() });
        this._lastCaptureProfile = this.settings.captureModeProfile;
      }
      if (this.captureCtx.state === 'suspended') {
        try { await this.captureCtx.resume(); } catch {}
      }
      return this.captureCtx;
    }

    _disconnectTestPlayback() {
      try { this.testSource?.disconnect(); } catch {}
      try { this.testGain?.disconnect(); } catch {}
      this.testSource = null;
      this.testGain = null;
      this._testCtx = null;
      if (this.testAudioEl) {
        try { this.testAudioEl.pause(); } catch {}
        try { this.testAudioEl.srcObject = null; } catch {}
        try { this.testAudioEl.remove?.(); } catch {}
        this.testAudioEl = null;
      }
    }

    async _syncTestPlayback() {
      this._disconnectTestPlayback();
      if (!this.testing || !this.processedStream) return;
      const vol = this.deafened ? 0 : Math.max(0, Math.min(2, Number(this.settings.outputVolume ?? 1.0)));
      if (this._shouldUseElFallbackForSink()) {
        const el = new Audio();
        el.autoplay = true;
        el.playsInline = true;
        el.srcObject = this.processedStream;
        el.muted = this.deafened;
        el.volume = Math.max(0, Math.min(1, vol));
        const sink = this._getAudioSinkEl();
        if (sink) sink.appendChild(el);
        if (typeof el.setSinkId === 'function' && this.settings.outputDeviceId) {
          try { await el.setSinkId(this.settings.outputDeviceId); } catch {}
        }
        el.play().catch(() => {});
        this.testAudioEl = el;
        return;
      }
      const rxCtx = await this._ensureAudioCtx();
      if (!rxCtx || !this.testing || !this.processedStream) return;
      try {
        const limiter = this._ensureOutputLimiter(rxCtx) || rxCtx.destination;
        const src = rxCtx.createMediaStreamSource(this.processedStream);
        const gn = rxCtx.createGain();
        gn.gain.value = vol;
        src.connect(gn);
        gn.connect(limiter);
        this.testSource = src;
        this.testGain = gn;
        this._testCtx = rxCtx;
      } catch {}
    }

    async _reacquirePlaybackCtx() {
      for (const peer of this.peers.values()) {
        try { peer.sourceNode?.disconnect(); } catch {}
        try { peer.analyser?.disconnect(); } catch {}
        try { peer.gainNode?.disconnect(); } catch {}
        peer.sourceNode = null;
        peer.analyser = null;
        peer.gainNode = null;
      }
      for (const peer of this.whisperPeers.values()) {
        try { peer.sourceNode?.disconnect(); } catch {}
        try { peer.analyser?.disconnect(); } catch {}
        try { peer.gainNode?.disconnect(); } catch {}
        peer.sourceNode = null;
        peer.analyser = null;
        peer.gainNode = null;
      }
      this._disconnectTestPlayback();
      try { this.outputLimiter?.disconnect(); } catch {}
      this.outputLimiter = null;
      this._outputLimiterCtx = null;
      this._audioCtxSinkId = '';
      if (this.audioCtx) {
        try { await this.audioCtx.close(); } catch {}
        this.audioCtx = null;
      }
      this._lastAudioCtxTime = null;
      const ctx = await this._ensureAudioCtx();
      if (!ctx) return;
      const limiter = this._ensureOutputLimiter(ctx);
      const useElFallback = this._shouldUseElFallbackForSink();
      const reattach = (peer) => {
        if (!peer.remoteStream || !limiter) return;
        try {
          const src = ctx.createMediaStreamSource(peer.remoteStream);
          const an = ctx.createAnalyser();
          an.fftSize = 512;
          src.connect(an);
          peer.sourceNode = src;
          peer.analyser = an;
          if (useElFallback) {
            const target = this.deafened ? 0 : (this.peerVolumes.get(peer.uid) ?? 1.0) * this.settings.outputVolume;
            if (peer.audioEl) peer.audioEl.volume = Math.max(0, Math.min(1, target));
            peer.gainNode = null;
          } else {
            const gn = ctx.createGain();
            gn.gain.value = this.deafened ? 0 : (this.peerVolumes.get(peer.uid) ?? 1.0) * this.settings.outputVolume;
            an.connect(gn);
            gn.connect(limiter);
            if (peer.audioEl) peer.audioEl.volume = 0;
            peer.gainNode = gn;
          }
        } catch {
          if (peer.audioEl) {
            const target = this.deafened ? 0 : (this.peerVolumes.get(peer.uid) ?? 1.0) * this.settings.outputVolume;
            peer.audioEl.volume = Math.max(0, Math.min(1, target));
          }
        }
      };
      for (const peer of this.peers.values()) reattach(peer);
      for (const peer of this.whisperPeers.values()) {
        if (peer.direction === 'in') reattach(peer);
      }
      if (this.testing) {
        await this._syncTestPlayback();
      }
      this._applyOutputVolumes();
    }

    _ensureOutputLimiter(ctx) {
      if (!ctx) return null;
      if (this.outputLimiter && this._outputLimiterCtx === ctx) {
        return this.outputLimiter;
      }
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -2;
      lim.knee.value = 3;
      lim.ratio.value = 16;
      lim.attack.value = 0.002;
      lim.release.value = 0.06;
      lim.connect(ctx.destination);
      this.outputLimiter = lim;
      this._outputLimiterCtx = ctx;
      return lim;
    }

    async _acquireMic() {
      return this._runMicLocked(() => this._acquireMicUnlocked());
    }

    async _acquireMicUnlocked() {
      if (!navigator.mediaDevices?.getUserMedia) {
        this._setMicStatus('insecure_context', 'Microphone API unavailable (requires HTTPS or localhost).');
        return null;
      }
      // Pre-check available audio inputs so no-mic users join instantly without a browser error delay.
      let inputs = [];
      try {
        const devs = await this.listDevices();
        inputs = devs.inputs || [];
        this._lastInputCount = inputs.length;
      } catch {}
      if (inputs.length === 0) {
        if (this.rawMicStream || this.destNode) {
          this._teardownMic();
        }
        this._setMicStatus('no_device', 'No microphone detected.');
        return null;
      }

      // Tear down any previous mic graph (e.g. from Begin Test) so we never leak duplicate WASAPI handles.
      if (this.rawMicStream || this.destNode) {
        this._teardownMic();
      }
      const ctx = await this._ensureCaptureCtx();
      if (!ctx) {
        this._setMicStatus('error', 'AudioContext unavailable.');
        return null;
      }

      const wantEngine = this.settings.nsEngine || (this.settings.noiseSuppression ? 'webrtc' : 'none');
      let nsEngine = (wantEngine === 'deepfilter' && this._deepfilterFailed) ? 'rnnoise' : wantEngine;
      if (nsEngine === 'rnnoise' && this._rnnoiseFailed) nsEngine = 'dlp_spectral';
      const useWebRtcNs = nsEngine === 'webrtc';

      const audioConstraints = {
        echoCancellation: Boolean(this.settings.echoCancellation),
        noiseSuppression: useWebRtcNs,
        autoGainControl: Boolean(this.settings.autoGainControl),
        sampleRate: 48000,
        channelCount: 1,
      };
      if (this.settings.inputDeviceId) {
        audioConstraints.deviceId = { exact: this.settings.inputDeviceId };
      }

      try {
        this.rawMicStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
      } catch (err) {
        const cls = this._classifyMicError(err);
        // If the saved deviceId was unplugged or changed after reboot, automatically fall back to system default mic.
        if (audioConstraints.deviceId && cls !== 'denied') {
          console.warn('[VoiceEngine] Saved microphone unavailable, falling back to default:', err?.message || err);
          delete audioConstraints.deviceId;
          this.settings.inputDeviceId = '';
          try {
            this.rawMicStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
            this.listDevices().then((devs) => {
              this.onDevicesChanged({ ...devs, inputDeviceId: '', outputDeviceId: this.settings.outputDeviceId, inputLost: true, outputLost: false });
            }).catch(() => {});
          } catch (err2) {
            const cls2 = this._classifyMicError(err2);
            console.warn('[VoiceEngine] Default microphone unavailable — listen-only mode:', err2?.message || err2);
            this.rawMicStream = null;
            this._setMicStatus(cls2, err2?.message || '');
            return null;
          }
        } else {
          console.warn('[VoiceEngine] Microphone unavailable — listen-only mode:', err?.message || err);
          this.rawMicStream = null;
          this._setMicStatus(cls, err?.message || '');
          return null;
        }
      }

      const capturedTrack = this.rawMicStream.getAudioTracks()[0];
      if (capturedTrack) {
        const capturedStream = this.rawMicStream;
        capturedTrack.addEventListener('ended', () => {
          if (this.rawMicStream === capturedStream && (this.inVoice || this.testing || this.whispering)) {
            setTimeout(() => {
              if (this.rawMicStream === capturedStream && (this.inVoice || this.testing || this.whispering)) {
                this._reacquireMic(false).catch(() => {});
              }
            }, 300);
          }
        }, { once: true });
      }

      this.micSource = ctx.createMediaStreamSource(this.rawMicStream);
      this.highpass = ctx.createBiquadFilter();
      this.highpass.type = 'highpass';
      this.highpass.frequency.value = this.settings.typingAttenuation ? 80 : 20;

      this.workletNode = null;
      this._clickSuppressorNode = null;
      this._activeWorkletKind = null;
      const needDeepFilter = nsEngine === 'deepfilter';
      const needSpectralWorklet = nsEngine === 'dlp_spectral' || (nsEngine === 'rnnoise' && Boolean(this.settings.typingAttenuation));
      const needRnnoise = nsEngine === 'rnnoise';
      if (needDeepFilter || needRnnoise || needSpectralWorklet) {
        let loadedNeural = false;
        if (needDeepFilter) {
          try {
            if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
              throw new Error('AudioWorklet unavailable');
            }
            if (Math.abs(ctx.sampleRate - 48000) > 1) {
              throw new Error(`Unsupported sampleRate ${ctx.sampleRate} Hz`);
            }
            if (!this._deepfilterWasmModule || !this._deepfilterModelBytes) {
              const [wRes, mRes] = await Promise.all([
                fetch(this.deepfilterWasmUrl),
                fetch(this.deepfilterModelUrl),
              ]);
              if (!wRes.ok) throw new Error(`DF wasm HTTP ${wRes.status}`);
              if (!mRes.ok) throw new Error(`DF model HTTP ${mRes.status}`);
              const [wasmBytes, modelBytes] = await Promise.all([
                wRes.arrayBuffer(),
                mRes.arrayBuffer(),
              ]);
              this._deepfilterWasmModule = await WebAssembly.compile(wasmBytes);
              this._deepfilterModelBytes = modelBytes;
            }
            if (!this._deepfilterWorkletLoadedCtx.has(ctx)) {
              await ctx.audioWorklet.addModule(this.deepfilterWorkletUrl);
              this._deepfilterWorkletLoadedCtx.add(ctx);
            }
            const node = new AudioWorkletNode(ctx, 'workadventure-deepfilternet', {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              outputChannelCount: [1],
              channelCount: 1,
              channelCountMode: 'explicit',
              processorOptions: {
                wasmModule: this._deepfilterWasmModule,
                modelBytes: this._deepfilterModelBytes.slice(0),
                // 30 dB cap crushes fans/keyboards/static without chopping soft syllables.
                speechAttenuationDb: 30,
                bypassUntilReady: true,
                maxLoad: 0.85,
              },
            });
            node.port.onmessage = (ev) => {
              const data = ev && ev.data;
              if (!data) return;
              if (data.type === 'dsp_stats') {
                const prob = Number.isFinite(data.vadProb) ? data.vadProb : (Number.isFinite(data.speechProb) ? data.speechProb : null);
                if (prob !== null) {
                  this._lastVadProb = prob;
                  this._postVadGateConfig();
                }
                this.onDspStats(data);
              } else if (data.type === 'ready') {
                this._postWorkletParams();
              } else if (data.type === 'error' || data.type === 'overload') {
                console.warn(`[VoiceEngine] DeepFilterNet3 ${data.type} — falling back to RNNoise:`, data.message || data.load);
                if (!this._deepfilterFailed) {
                  this._deepfilterFailed = true;
                  this._reacquireMic(false).catch(() => {});
                }
              }
            };
            this.workletNode = node;
            this._activeWorkletKind = 'deepfilter';
            loadedNeural = true;
          } catch (err) {
            console.warn('[VoiceEngine] DeepFilterNet3 fallback to RNNoise:', err?.message || err);
            this._deepfilterFailed = true;
          }
        }
        if (!loadedNeural && (needRnnoise || needDeepFilter) && !this._rnnoiseFailed) {
          try {
            if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
              throw new Error('AudioWorklet unavailable');
            }
            if (Math.abs(ctx.sampleRate - 48000) > 1) {
              throw new Error(`Unsupported sampleRate ${ctx.sampleRate} Hz`);
            }
            if (!this._rnnoiseWasmBytes) {
              const res = await fetch(this.rnnoiseWasmUrl);
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              this._rnnoiseWasmBytes = await res.arrayBuffer();
            }
            if (!this._rnnoiseWorkletLoadedCtx.has(ctx)) {
              await ctx.audioWorklet.addModule(this.rnnoiseWorkletUrl);
              this._rnnoiseWorkletLoadedCtx.add(ctx);
            }
            const node = new AudioWorkletNode(ctx, 'dlp-rnnoise-ns');
            node.port.onmessage = (ev) => {
              const data = ev && ev.data;
              if (!data) return;
              if (data.type === 'dsp_stats') {
                if (Number.isFinite(data.vadProb)) {
                  this._lastVadProb = data.vadProb;
                  this._postVadGateConfig();
                }
                this.onDspStats(data);
              } else if (data.type === 'rnnoise_error') {
                console.warn('[VoiceEngine] RNNoise error — falling back to spectral NS:', data.message);
                if (!this._rnnoiseFailed) {
                  this._rnnoiseFailed = true;
                  this._reacquireMic(false).catch(() => {});
                }
              }
            };
            node.port.postMessage({ type: 'init_wasm', wasmBytes: this._rnnoiseWasmBytes.slice(0) });
            this.workletNode = node;
            this._activeWorkletKind = 'rnnoise';
            loadedNeural = true;
          } catch (err) {
            console.warn('[VoiceEngine] RNNoise fallback to spectral NS:', err?.message || err);
            this._rnnoiseFailed = true;
          }
        }
        // Load dlp-spectral-ns as primary NS, or as post-neural click suppressor under RNNoise (skip under DeepFilterNet3).
        const wantClickAfterNeural = loadedNeural && this._activeWorkletKind === 'rnnoise' && Boolean(this.settings.typingAttenuation);
        if (!loadedNeural || wantClickAfterNeural) {
          try {
            if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
              throw new Error('AudioWorklet unavailable');
            }
            if (!this._workletLoadedCtx.has(ctx)) {
              await ctx.audioWorklet.addModule(this.workletUrl);
              this._workletLoadedCtx.add(ctx);
            }
            const node = new AudioWorkletNode(ctx, 'dlp-spectral-ns');
            if (loadedNeural) {
              this._clickSuppressorNode = node;
            } else {
              node.port.onmessage = (ev) => {
                const data = ev && ev.data;
                if (data && data.type === 'dsp_stats') {
                  if (Number.isFinite(data.speechProb)) {
                    this._lastVadProb = data.speechProb;
                    this._postVadGateConfig();
                  }
                  this.onDspStats(data);
                }
              };
              this.workletNode = node;
              this._activeWorkletKind = 'spectral';
            }
          } catch (err) {
            console.warn('[VoiceEngine] DSP worklet fallback to WebRTC NS:', err?.message || err);
            if (!loadedNeural) this.workletNode = null;
            this._clickSuppressorNode = null;
          }
        }
        this._postWorkletParams();
      }

      this.analyser = ctx.createAnalyser();
      // 2048 samples @ 48 kHz = 42.7 ms window (covers almost the entire 50 ms meter tick).
      this.analyser.fftSize = 2048;

      this.inputLimiter = ctx.createDynamicsCompressor();
      this.inputLimiter.threshold.value = -3;
      this.inputLimiter.knee.value = 4;
      this.inputLimiter.ratio.value = 14;
      this.inputLimiter.attack.value = 0.002;
      this.inputLimiter.release.value = 0.08;

      this.destNode = ctx.createMediaStreamDestination();
      this.whisperDestNode = ctx.createMediaStreamDestination();

      this.micSource.connect(this.highpass);
      let tail = this.highpass;
      if (this.workletNode) {
        tail.connect(this.workletNode);
        tail = this.workletNode;
      }
      if (this._clickSuppressorNode) {
        tail.connect(this._clickSuppressorNode);
        tail = this._clickSuppressorNode;
      }
      tail.connect(this.analyser);
      this.analyser.connect(this.inputLimiter);

      // Prefer AudioWorklet VAD/gate ('dlp-vad-gate') so PTT/VAD stays <15ms even while gaming fullscreen.
      this.vadGateNode = null;
      this.gateGain = null;
      this.whisperGateGain = null;
      try {
        if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
          throw new Error('AudioWorklet unavailable');
        }
        if (!this._vadGateWorkletLoadedCtx.has(ctx)) {
          await ctx.audioWorklet.addModule(this.vadGateWorkletUrl);
          this._vadGateWorkletLoadedCtx.add(ctx);
        }
        const gateNode = new AudioWorkletNode(ctx, 'dlp-vad-gate', {
          numberOfInputs: 1,
          numberOfOutputs: 2,
          outputChannelCount: [1, 1],
        });
        gateNode.port.onmessage = (ev) => {
          const data = ev && ev.data;
          if (!data || data.type !== 'gate_state') return;
          if (this.vadGateNode !== gateNode) return;
          const wallNow = Date.now();
          const db = Number.isFinite(data.db) ? data.db : -60;
          const peakDb = Number.isFinite(data.peakDb) ? data.peakDb : db;
          this.lastDb = db;
          this._smoothDb = db;
          this._peakHoldDb = peakDb;
          if (data.clipped) {
            this._clipTimestamps.push(wallNow);
            this._lastClipAt = wallNow;
          }
          if (this._clipTimestamps.length > 0) {
            this._clipTimestamps = this._clipTimestamps.filter((ts) => wallNow - ts <= 1500);
          }
          if (!this._isClipping && this._clipTimestamps.length >= 3) {
            this._isClipping = true;
            this.onClipping(true);
          } else if (this._isClipping && wallNow - this._lastClipAt >= 3000) {
            this._isClipping = false;
            this._clipTimestamps = [];
            this.onClipping(false);
          }
          const nextSpeak = Boolean(data.speaking && this.hasLiveMic() && !this._isMicLocked() && !this.muted && !this.whispering);
          if (nextSpeak !== this.speaking) {
            this.speaking = nextSpeak;
            this._applyOutputVolumes();
            if (this.inVoice) this.onSpeakingChange(nextSpeak);
          }
          if (this._meterActive || this.testing) {
            this.onMeter(db, nextSpeak, peakDb);
          }
        };
        this.inputLimiter.connect(gateNode);
        gateNode.connect(this.destNode, 0);
        gateNode.connect(this.whisperDestNode, 1);
        this.vadGateNode = gateNode;
      } catch (err) {
        console.warn('[VoiceEngine] vad-gate worklet unavailable, using GainNode fallback:', err?.message || err);
        this.gateGain = ctx.createGain();
        const micLockedNow = this._isMicLocked();
        this.gateGain.gain.value = !micLockedNow && !this.muted && this.speaking && !this.whispering ? 1 : 0;
        this.whisperGateGain = ctx.createGain();
        this.whisperGateGain.gain.value = !micLockedNow && this.whispering ? 1 : 0;
        this.inputLimiter.connect(this.gateGain);
        this.gateGain.connect(this.destNode);
        this.inputLimiter.connect(this.whisperGateGain);
        this.whisperGateGain.connect(this.whisperDestNode);
      }

      this.processedStream = this.destNode.stream;
      this.whisperStream = this.whisperDestNode.stream;
      this._setMicStatus('ok', '');
      this._postVadGateConfig();
      if (this.testing) {
        await this._syncTestPlayback();
      }
      this._ensureLoop();
      return this.processedStream;
    }

    async _reacquireMic(recreateCaptureCtx = false) {
      return this._runMicLocked(async () => {
        const seq = ++this._reacquireSeq;
        const oldTrack = this.processedStream?.getAudioTracks?.()[0];
        this._teardownMic();

        if (recreateCaptureCtx && this.captureCtx) {
          try { await this.captureCtx.close(); } catch {}
          this.captureCtx = null;
        }

        if (seq !== this._reacquireSeq) return;
        const stream = await this._acquireMicUnlocked();
        if (seq !== this._reacquireSeq) return;
        const newTrack = stream?.getAudioTracks?.()[0] || null;
        if (this.testing && stream) {
          await this._syncTestPlayback();
        } else {
          this._disconnectTestPlayback();
        }

        if (newTrack && oldTrack !== newTrack) {
          await this._upgradeP2PTrack(newTrack);
          if (this.isSfuActive()) {
            await this._publishSfuMicTrack();
          }
          const newWhisperTrack = this.whisperStream?.getAudioTracks?.()[0];
          if (newWhisperTrack) {
            for (const peer of this.whisperPeers.values()) {
              if (peer.direction !== 'out') continue;
              const sender = peer.pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
              if (sender) {
                try { await sender.replaceTrack(newWhisperTrack); } catch {}
              }
            }
          }
        }
      });
    }

    _teardownMic() {
      if (this.rawMicStream) {
        for (const t of this.rawMicStream.getTracks()) t.stop();
        this.rawMicStream = null;
      }
      if (this.workletNode) {
        try {
          this.workletNode.port.postMessage({ type: this._activeWorkletKind === 'deepfilter' ? 'dispose' : 'destroy' });
        } catch {}
      }
      if (this.vadGateNode) {
        try { this.vadGateNode.port.postMessage({ type: 'dispose' }); } catch {}
      }
      this._disconnectTestPlayback();
      try { this.micSource?.disconnect(); } catch {}
      try { this.highpass?.disconnect(); } catch {}
      try { this.workletNode?.disconnect(); } catch {}
      try { this._clickSuppressorNode?.disconnect(); } catch {}
      try { this.vadGateNode?.disconnect(); } catch {}
      try { this.analyser?.disconnect(); } catch {}
      try { this.inputLimiter?.disconnect(); } catch {}
      try { this.gateGain?.disconnect(); } catch {}
      try { this.whisperGateGain?.disconnect(); } catch {}
      this.micSource = null;
      this.highpass = null;
      this.workletNode = null;
      this._clickSuppressorNode = null;
      this.vadGateNode = null;
      this._activeWorkletKind = null;
      this.analyser = null;
      this.inputLimiter = null;
      this.gateGain = null;
      this.whisperGateGain = null;
      this.destNode = null;
      this.whisperDestNode = null;
      this.processedStream = null;
      this.whisperStream = null;
      this._lastVadProb = 1.0;

      if (this._isClipping) {
        this._isClipping = false;
        this._clipTimestamps = [];
        this.onClipping(false);
      }
    }

    _applyGate(override) {
      if (this.vadGateNode) {
        this._postVadGateConfig();
        return;
      }
      if (!this.captureCtx) return;
      const locked = (this._isMicLocked() && !this.testing) || !this.hasLiveMic();
      const now = this.captureCtx.currentTime;
      const whisperOpen = !locked && this.whispering;
      // Mute normal room feed whenever whispering so only whisper list recipients hear you.
      const roomTarget = (locked || whisperOpen) ? 0 : (override !== null ? override : (this.speaking ? 1 : 0));
      if (this.gateGain) {
        this.gateGain.gain.setTargetAtTime(roomTarget, now, roomTarget ? 0.015 : 0.008);
      }
      if (this.whisperGateGain) {
        const wTarget = whisperOpen ? 1 : 0;
        this.whisperGateGain.gain.setTargetAtTime(wTarget, now, wTarget ? 0.012 : 0.008);
      }
    }

    _applyOutputVolumes() {
      const rawDuckDb = Number(this.settings.duckDb);
      const duckDb = Math.max(1, Math.min(40, Number.isFinite(rawDuckDb) ? rawDuckDb : 15));
      const duckGain = Math.pow(10, -duckDb / 20);
      const selfDuck = (this.settings.playbackDucking && this.speaking) ? duckGain : 1.0;
      let priorityActive = false;
      if (this.settings.prioritySpeakerDucking && this.priorityUids.size > 0) {
        for (const [uid, peer] of this.peers.entries()) {
          if (peer.speaking && this.priorityUids.has(uid)) {
            priorityActive = true;
            break;
          }
        }
      }
      const whisperActive = this.incomingWhispers.size > 0;
      const streamVoiceMuted = Boolean(this.viewerVoiceChatMuted || this.streamerMutedVoiceChat);
      const ctx = this.audioCtx;

      for (const [uid, peer] of this.peers.entries()) {
        const localVol = this.peerVolumes.get(uid) ?? 1.0;
        const isPriority = this.priorityUids.has(uid);
        let duckFactor = selfDuck;
        if (priorityActive && !isPriority) {
          duckFactor = Math.min(duckFactor, duckGain);
        }
        if (whisperActive && !isPriority) {
          duckFactor = Math.min(duckFactor, 0.35);
        }
        const target = (this.deafened || streamVoiceMuted) ? 0 : localVol * this.settings.outputVolume * duckFactor;
        if (peer.gainNode) {
          if (ctx && typeof peer.gainNode.gain.setTargetAtTime === 'function') {
            peer.gainNode.gain.setTargetAtTime(target, ctx.currentTime, 0.03);
          } else {
            peer.gainNode.gain.value = target;
          }
        } else if (peer.audioEl) {
          peer.audioEl.volume = Math.max(0, Math.min(1, target));
        }
        if (peer.audioEl) {
          peer.audioEl.muted = this.deafened || streamVoiceMuted;
          if (!peer.audioEl.muted && peer.audioEl.paused) {
            peer.audioEl.play().catch(() => {});
          }
        }
      }

      // Incoming whisper peers are never ducked by normal room rules
      for (const peer of this.whisperPeers.values()) {
        if (peer.direction !== 'in') continue;
        const localVol = this.peerVolumes.get(peer.uid) ?? 1.0;
        const target = this.deafened ? 0 : localVol * this.settings.outputVolume;
        if (peer.gainNode) {
          if (ctx && typeof peer.gainNode.gain.setTargetAtTime === 'function') {
            peer.gainNode.gain.setTargetAtTime(target, ctx.currentTime, 0.025);
          } else {
            peer.gainNode.gain.value = target;
          }
        } else if (peer.audioEl) {
          peer.audioEl.volume = Math.max(0, Math.min(1, target));
        }
        if (peer.audioEl) {
          peer.audioEl.muted = this.deafened;
          if (!peer.audioEl.muted && peer.audioEl.paused) {
            peer.audioEl.play().catch(() => {});
          }
        }
      }

      // Keep local mic loopback test synced with outputVolume & deafened state
      if (this.testing) {
        const testVol = this.deafened ? 0 : Math.max(0, Math.min(2, Number(this.settings.outputVolume ?? 1.0)));
        if (this.testGain) {
          if (this._testCtx && typeof this.testGain.gain.setTargetAtTime === 'function') {
            this.testGain.gain.setTargetAtTime(testVol, this._testCtx.currentTime, 0.02);
          } else {
            this.testGain.gain.value = testVol;
          }
        }
        if (this.testAudioEl) {
          this.testAudioEl.muted = this.deafened;
          this.testAudioEl.volume = Math.max(0, Math.min(1, testVol));
          if (!this.testAudioEl.muted && this.testAudioEl.paused) {
            this.testAudioEl.play().catch(() => {});
          }
        }
      }
    }

    async _applyOutputDevice() {
      const sinkId = this.settings.outputDeviceId || '';
      const useElFallback = this._shouldUseElFallbackForSink();
      if (this.audioCtx) {
        await this._ensureAudioCtx();
      }
      const applyElSink = async (peer) => {
        if (!peer.audioEl) return;
        if (typeof peer.audioEl.setSinkId === 'function') {
          try { await peer.audioEl.setSinkId(sinkId); } catch {}
        }
        if (this.audioCtx && peer.sourceNode && peer.analyser) {
          if (useElFallback && peer.gainNode) {
            try { peer.analyser.disconnect(peer.gainNode); } catch {}
            try { peer.gainNode.disconnect(); } catch {}
            peer.gainNode = null;
          } else if (!useElFallback && !peer.gainNode) {
            try {
              const limiter = this._ensureOutputLimiter(this.audioCtx);
              const gn = this.audioCtx.createGain();
              gn.gain.value = this.deafened ? 0 : (this.peerVolumes.get(peer.uid) ?? 1.0) * this.settings.outputVolume;
              peer.analyser.connect(gn);
              gn.connect(limiter);
              peer.gainNode = gn;
              peer.audioEl.volume = 0;
            } catch {}
          }
        }
        if (!this.deafened && peer.audioEl.paused) {
          peer.audioEl.play().catch(() => {});
        }
      };
      for (const peer of this.peers.values()) {
        await applyElSink(peer);
      }
      for (const peer of this.whisperPeers.values()) {
        await applyElSink(peer);
      }
      if (this.testing) {
        const wantElForTest = this._shouldUseElFallbackForSink();
        if (Boolean(this.testAudioEl) !== wantElForTest) {
          await this._syncTestPlayback();
        } else if (this.testAudioEl && typeof this.testAudioEl.setSinkId === 'function') {
          try { await this.testAudioEl.setSinkId(sinkId); } catch {}
        }
      }
      this._applyOutputVolumes();
    }

    _ensureLoop() {
      if (this._rafTimer) return;
      this._rafTimer = setInterval(() => {
        if (!this.inVoice && !this.testing && !this.whispering && !this._meterActive && this.incomingWhispers.size === 0) {
          clearInterval(this._rafTimer);
          this._rafTimer = null;
          return;
        }

        const wallNow = Date.now();
        const micLocked = this._isMicLocked();
        if (micLocked && this.whispering) {
          this.stopWhisper();
        }

        // JS fallback VAD/gate when AudioWorklet 'dlp-vad-gate' is unavailable.
        if (!this.vadGateNode) {
          let db = -60;
          let clippedFrame = false;

          if (this.analyser) {
            if (this._vadBuf.length < this.analyser.fftSize) {
              this._vadBuf = new Float32Array(this.analyser.fftSize);
            }
            this.analyser.getFloatTimeDomainData(this._vadBuf);
            let sum = 0;
            const len = this.analyser.fftSize;
            for (let i = 0; i < len; i++) {
              const sample = this._vadBuf[i];
              sum += sample * sample;
              if (!clippedFrame && Math.abs(sample) >= 0.96) {
                clippedFrame = true;
              }
            }
            db = rmsToDb(Math.sqrt(sum / len));
          }

          // Clipping detector (v14): >= 3 frames in 1500ms -> true, hold 3000ms after last clip
          if (clippedFrame) {
            this._clipTimestamps.push(wallNow);
            this._lastClipAt = wallNow;
          }
          if (this._clipTimestamps.length > 0) {
            this._clipTimestamps = this._clipTimestamps.filter((ts) => wallNow - ts <= 1500);
          }
          if (!this._isClipping && this._clipTimestamps.length >= 3) {
            this._isClipping = true;
            this.onClipping(true);
          } else if (this._isClipping && wallNow - this._lastClipAt >= 3000) {
            this._isClipping = false;
            this._clipTimestamps = [];
            this.onClipping(false);
          }

          this.lastDb = db;
          // Classic PPM meter ballistics: fast attack (~0.68), smooth release (~0.16), 700 ms peak hold.
          if (db >= this._smoothDb) {
            this._smoothDb += (db - this._smoothDb) * 0.68;
          } else {
            this._smoothDb += (db - this._smoothDb) * 0.16;
          }
          if (db >= this._peakHoldDb) {
            this._peakHoldDb = db;
            this._peakHoldUntil = wallNow + 700;
          } else if (wallNow >= this._peakHoldUntil) {
            this._peakHoldDb = Math.max(this._smoothDb, this._peakHoldDb - 0.9);
          }
          const meterDb = this._smoothDb;
          const now = performance.now();

          let shouldSpeak = false;
          const hasMic = this.hasLiveMic();
          const thresh = Number(this.settings.thresholdDb);
          const hybridOk = this.settings.vadMode !== 'hybrid' || !this.workletNode || this._lastVadProb >= 0.42;
          const isAbove = hasMic && meterDb >= thresh && hybridOk;
          if (isAbove) this.lastVoiceAboveAt = now;
          const vadActive = hasMic && (isAbove || (now - this.lastVoiceAboveAt < 220));

          const computeModeOpen = () => {
            if (this.settings.captureMode === 'continuous') return true;
            if (this.settings.captureMode === 'ptt') {
              const rawDelay = Number(this.settings.pttReleaseDelayMs);
              const releaseDelayMs = Math.max(0, Math.min(5000, Number.isFinite(rawDelay) ? rawDelay : 0));
              const pttActive = this.pttPressed || (
                Boolean(this.settings.pttReleaseDelayEnabled) &&
                this._lastPttReleaseAt > 0 &&
                (now - this._lastPttReleaseAt < releaseDelayMs)
              );
              return this.settings.pttWithVad ? (pttActive && vadActive) : pttActive;
            }
            return vadActive;
          };

          if (hasMic && !micLocked && !this.muted && !this.whispering && (this.inVoice || this.testing)) {
            shouldSpeak = computeModeOpen();
          } else if (hasMic && this.testing && !this.inVoice && !this.muted) {
            // Local mic loopback test remains usable even if server-muted, honoring captureMode
            shouldSpeak = computeModeOpen();
          }

          if (shouldSpeak !== this.speaking) {
            this.speaking = shouldSpeak;
            this._applyGate(shouldSpeak ? 1 : 0);
            this._applyOutputVolumes();
            if (this.inVoice) this.onSpeakingChange(shouldSpeak);
          }
          if (this._meterActive || this.testing) {
            this.onMeter(meterDb, shouldSpeak, this._peakHoldDb);
          }
        }

        // Check remote peers speaking ring
        let priorityChanged = false;
        for (const [uid, peer] of this.peers.entries()) {
          if (!peer.analyser) continue;
          if (this._vadBuf.length < peer.analyser.fftSize) {
            this._vadBuf = new Float32Array(peer.analyser.fftSize);
          }
          peer.analyser.getFloatTimeDomainData(this._vadBuf);
          const len = peer.analyser.fftSize;
          let s = 0;
          for (let i = 0; i < len; i++) s += this._vadBuf[i] * this._vadBuf[i];
          const rDb = rmsToDb(Math.sqrt(s / len));
          const rSpeak = !this.deafened && rDb > -42;
          if (rSpeak !== peer.speaking) {
            peer.speaking = rSpeak;
            if (this.priorityUids.has(uid)) priorityChanged = true;
            this.onPeerSpeaking(uid, rSpeak);
          }
        }
        if (priorityChanged) {
          this._applyOutputVolumes();
        }

        // Periodic playback, AudioContext stall & SFU track watchdog (every 2s) so audio never stalls silently.
        if (this.inVoice && wallNow - this._lastPlaybackCheckAt >= 2000) {
          this._lastPlaybackCheckAt = wallNow;
          if (this.audioCtx) {
            if (this.audioCtx.state === 'suspended') {
              this.audioCtx.resume().catch(() => {});
            }
            const curT = this.audioCtx.currentTime;
            const ctxStalled =
              this.audioCtx.state === 'closed' ||
              this.audioCtx.state === 'interrupted' ||
              (this.audioCtx.state === 'running' && this._lastAudioCtxTime !== null && curT === this._lastAudioCtxTime);
            this._lastAudioCtxTime = curT;
            if (ctxStalled && wallNow - this._lastAutoRecoverAt >= 5000) {
              this._lastAutoRecoverAt = wallNow;
              this._handleDeviceChange();
            }
          }
          for (const peer of this.peers.values()) {
            if (peer.audioEl && peer.audioEl.paused && !this.deafened) {
              peer.audioEl.play().catch(() => {});
            }
          }
          if (this.isSfuActive() && this.sfuRoom) {
            // Watchdog: ensure local mic track is actually published, enabled, unmuted, and sending packets.
            const micTrack = this.processedStream?.getAudioTracks?.()[0];
            if (micTrack && !micTrack.enabled) micTrack.enabled = true;
            const pubTrack = this._sfuMicPub?.track?.mediaStreamTrack;
            const localAudioCount = this.sfuRoom.localParticipant?.audioTrackPublications?.size || 0;
            if (micTrack && micTrack.readyState === 'live' && !this._isMicLocked()) {
              if (!pubTrack || pubTrack.id !== micTrack.id || pubTrack.readyState !== 'live' || localAudioCount === 0 || this._sfuMicPub?.isMuted) {
                this._publishSfuMicTrack();
              } else if (this.speaking && !this.muted && !this.whispering) {
                const pubPc = this.sfuRoom.engine?.pcManager?.publisher?.pc;
                if (pubPc && typeof pubPc.getStats === 'function') {
                  pubPc.getStats().then((stats) => {
                    if (!this.inVoice || !this.isSfuActive() || !this.speaking) return;
                    let outPkts = 0;
                    stats.forEach((r) => {
                      if (r.type === 'outbound-rtp' && r.kind === 'audio') {
                        outPkts += Number(r.packetsSent || 0);
                      }
                    });
                    if (this._sfuLastOutPackets !== null && outPkts <= this._sfuLastOutPackets) {
                      this._sfuZeroOutStreak += 1;
                      if (this._sfuZeroOutStreak >= 2 && Date.now() - this._sfuLastRepublishAt >= 15000) {
                        this._sfuZeroOutStreak = 0;
                        this._sfuLastRepublishAt = Date.now();
                        console.warn('[VoiceEngine] SFU publisher sending 0 audio packets while speaking — republishing mic track');
                        this._publishSfuMicTrack(true);
                      }
                    } else {
                      this._sfuZeroOutStreak = 0;
                    }
                    this._sfuLastOutPackets = outPkts;
                  }).catch(() => {});
                }
              }
            }
            const lk = this._sfuLib();
            if (lk && this.sfuRoom.remoteParticipants) {
              for (const participant of this.sfuRoom.remoteParticipants.values()) {
                const pUid = String(participant?.identity || '');
                if (!pUid || pUid === this.selfUid) continue;
                for (const pub of participant.trackPublications?.values?.() || []) {
                  if (pub?.kind === lk.Track.Kind.Audio && pub?.source !== lk.Track.Source.ScreenShareAudio) {
                    if (!pub.isSubscribed && typeof pub.setSubscribed === 'function') {
                      try { pub.setSubscribed(true); } catch {}
                    }
                    const mst = pub?.track?.mediaStreamTrack;
                    const existing = this.peers.get(pUid);
                    if (mst && (!existing || !existing.sfu || existing.remoteStream?.getAudioTracks?.()[0]?.id !== mst.id)) {
                      this._attachRemoteAudioPeer(pUid, new MediaStream([mst]), { pc: null, sfu: true });
                    }
                  }
                }
              }
            }
          } else if (this.topologyInfo?.topology === 'sfu' && this._sfuLib() && !this._sfuConnected && !this._sfuConnectPromise && !this._sfuReconnectTimer) {
            this._scheduleSfuReconnect();
          }
        }
      }, 50);
    }

    async beginTest() {
      this.testing = true;
      if (!this.hasLiveMic()) {
        await this._acquireMic();
      }
      if (!this.hasLiveMic()) {
        this.testing = false;
        this._postVadGateConfig();
        try { this.onMicStatusChange(this.micStatus, this._micErrorDetail); } catch {}
        return false;
      }
      this._postWorkletParams();
      this._postVadGateConfig();
      await this._syncTestPlayback();
      this._ensureLoop();
      return true;
    }

    endTest() {
      this.testing = false;
      this._postWorkletParams();
      this._postVadGateConfig();
      this._disconnectTestPlayback();
      if (!this.inVoice && !this.whispering) {
        this._teardownMic();
        this.speaking = false;
      }
      this._smoothDb = -60;
      this._peakHoldDb = -60;
      this._peakHoldUntil = 0;
      this.onMeter(-60, false, -60);
    }

    async joinRoom(peerUids = [], channelId = undefined, topology = null) {
      this.leaveRoom();
      const seq = ++this._joinSeq;
      if (channelId !== undefined) this.currentChannelId = channelId;
      this._knownPeerUids = new Set((peerUids || []).filter((u) => u && u !== this.selfUid));
      this.inVoice = true;
      this._ensureLoop();
      this._ensureAudioCtx().catch(() => {});
      if (topology && typeof topology === 'object') {
        this.topologyInfo = { ...this.topologyInfo, ...topology };
      }
      const wantSfu = Boolean(
        this.topologyInfo?.topology === 'sfu' && this.topologyInfo?.sfu_url && this.topologyInfo?.sfu_token && this._sfuLib()
      );
      if (wantSfu) {
        // Connect SFU and acquire mic/WASM in parallel so remote voices play immediately even without a mic.
        this._micReadyPromise = this._acquireMic().then(async (stream) => {
          if (seq !== this._joinSeq || !this.inVoice) return null;
          if (stream && this.isSfuActive()) {
            await this._publishSfuMicTrack();
          }
          return stream;
        }).finally(() => {
          if (seq === this._joinSeq) this._micReadyPromise = null;
        });
        await this._connectSfu(this.topologyInfo);
        if (seq !== this._joinSeq || !this.inVoice) return;
        // Stay on SFU while server topology is SFU (reconnect scheduler handles transient failures)
        return;
      }

      // Mesh: create recvonly peer connections immediately without blocking on _acquireMic()!
      this._activeTopology = 'mesh';
      const micPromise = (this._micReadyPromise = this._acquireMic().then(async (stream) => {
        if (seq !== this._joinSeq || !this.inVoice) return null;
        const micTrack = stream?.getAudioTracks?.()[0];
        if (micTrack && this._activeTopology === 'mesh') {
          await this._upgradeP2PTrack(micTrack);
        } else if (stream && this.isSfuActive()) {
          await this._publishSfuMicTrack();
        }
        return stream;
      }).finally(() => {
        if (this._micReadyPromise === micPromise) this._micReadyPromise = null;
      }));

      await Promise.allSettled((peerUids || []).map((uid) => {
        const init = Boolean(this.selfUid && this.selfUid < uid);
        return this.onPeerJoined(uid, init);
      }));
      if (seq !== this._joinSeq || !this.inVoice) return;
      this._postVadGateConfig();
    }

    leaveRoom() {
      this._joinSeq++;
      this.inVoice = false;
      this._activeTopology = 'mesh';
      this._telemetryPrev = null;
      this._knownPeerUids.clear();
      this._sfuOpSeq++;
      this._sfuReconnectAttempts = 0;
      this._disconnectSfu({ clearWatching: true });
      this._cleanupScreenShare();
      for (const uid of [...this.peers.keys()]) this.removePeer(uid);
      if (!this.testing && !this.whispering) {
        this._teardownMic();
        this._setMicStatus('idle', '');
      }
      this._postVadGateConfig();
      if (this.speaking) {
        this.speaking = false;
        this.onSpeakingChange(false);
      }
    }

    // ─── Ultra-Low-Bandwidth P2P Screen Share (AV1/VP9 + Dirty-Row GPU Capture) ─

    _emitScreenState() {
      const hasAudio = Boolean(this.screenStream && this.screenStream.getAudioTracks().length);
      this.onScreenState({
        sharing: Boolean(this.screenSharing),
        voiceMutedForViewers: Boolean(this.screenVoiceMutedForViewers),
        hasAudio,
        previewStream: this.screenPreviewStream,
        previewCanvas: this.screenPreviewCanvas || null,
      });
    }

    _screenBitrateBudget() {
      const fps = Number(this._screenOpts?.fps) || 24;
      const h = Number(this._screenOpts?.height) || 720;
      let baseKbps;
      if (h <= 480) {
        baseKbps = fps <= 15 ? 250 : fps <= 30 ? 350 : 550;
      } else if (h <= 720) {
        baseKbps = fps <= 15 ? 500 : fps <= 24 ? 750 : fps <= 30 ? 900 : 1400;
      } else {
        baseKbps = fps <= 15 ? 900 : fps <= 24 ? 1300 : fps <= 30 ? 1700 : 2600;
      }
      // Gently share upload budget when 3+ viewers pull P2P simultaneously.
      const watchers = Math.max(1, this.screenOutPeers.size);
      const scale = watchers >= 3 ? Math.max(0.55, 2 / watchers) : 1;
      const maxKbps = Math.max(200, Math.round(baseKbps * scale));
      const startKbps = Math.max(120, Math.round(maxKbps * 0.45));
      return { maxKbps, startKbps, minKbps: 30 };
    }

    _mungeScreenSdp(sdp) {
      const { maxKbps, startKbps, minKbps } = this._screenBitrateBudget();
      // Enable Opus DTX + FEC at 48 kbps so silent screen audio consumes ~0 kbps.
      return mungeOpusSdp(mungeVideoSdp(sdp, maxKbps, startKbps, minKbps), 48000);
    }

    async _retuneAllScreenSenders() {
      for (const pc of this.screenOutPeers.values()) {
        for (const sender of pc.getSenders()) {
          if (sender.track && sender.track.kind === 'video') {
            await this._tuneScreenVideoSender(sender);
          }
        }
      }
    }

    async _tuneScreenVideoSender(sender) {
      if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return;
      const fps = Number(this._screenOpts?.fps) || 24;
      const { maxKbps } = this._screenBitrateBudget();
      try {
        const params = sender.getParameters() || {};
        if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = maxKbps * 1000;
        params.encodings[0].maxFramerate = fps;
        params.encodings[0].scaleResolutionDownBy = 1;
        params.degradationPreference = fps >= 60 ? 'balanced' : 'maintain-resolution';
        await sender.setParameters(params);
      } catch {}
    }

    async startScreenShare({ width = 1280, height = 720, fps = 24, includeAudio = false, voiceMutedForViewers = false } = {}) {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('Screen sharing is not supported in this environment');
      }
      if (this.screenSharing || this.screenStream) {
        this.stopScreenShare();
      }
      const w = Math.max(640, Math.min(1920, Number(width) || 1280));
      const h = Math.max(360, Math.min(1080, Number(height) || 720));
      const fr = Math.max(10, Math.min(60, Number(fps) || 24));
      this._screenOpts = { width: w, height: h, fps: fr };

      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: w, max: w },
          height: { ideal: h, max: h },
          frameRate: { ideal: fr, max: fr },
        },
        audio: includeAudio
          ? { echoCancellation: true, noiseSuppression: true, autoGainControl: false }
          : false,
      });

      for (const track of stream.getVideoTracks()) {
        try { track.contentHint = fr <= 24 ? 'detail' : 'motion'; } catch {}
        track.addEventListener('ended', () => {
          if (this.screenStream === stream) {
            this.stopScreenShare();
          }
        });
      }

      this.screenStream = stream;
      this.screenPreviewStream = stream;
      this.screenPreviewCanvas = null;
      this.screenSharing = true;
      this.screenVoiceMutedForViewers = Boolean(voiceMutedForViewers);

      const hasAudio = Boolean(stream.getAudioTracks().length);
      this.sendSignal({
        type: 'screen:start',
        channelId: this.currentChannelId,
        width: w,
        height: h,
        fps: fr,
        voiceMutedForViewers: this.screenVoiceMutedForViewers,
        hasAudio,
      });
      if (this.isSfuActive()) {
        await this._publishSfuScreenTracks();
      }
      this._emitScreenState();
      return stream;
    }

    async startCanvasScreenShare(
      captureFn,
      { sourceId, width = 1280, height = 720, fps = 24, voiceMutedForViewers = false, startAudioFn = null, resetCaptureSessionFn = null } = {}
    ) {
      if (typeof captureFn !== 'function' || !sourceId) {
        throw new Error('Select a screen or window to share');
      }
      if (this.screenSharing || this.screenStream) {
        this.stopScreenShare();
      }
      const w = Math.max(320, Math.min(1920, Number(width) || 1280));
      const h = Math.max(180, Math.min(1080, Number(height) || 720));
      const fr = Math.max(10, Math.min(60, Number(fps) || 24));
      this._screenOpts = { width: w, height: h, fps: fr };

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const renderer = createCanvasBgraRenderer(canvas, w, h);

      // Manual frame mode: emit frames to WebRTC ONLY when pixels actually changed.
      const stream = canvas.captureStream(0);
      const videoTrack = stream.getVideoTracks()[0];
      const hasManualFrame = Boolean(videoTrack && typeof videoTrack.requestFrame === 'function');
      if (!hasManualFrame) {
        for (const t of stream.getTracks()) { try { t.stop(); } catch {} }
      }
      const activeStream = hasManualFrame ? stream : canvas.captureStream(fr);
      const activeVTrack = activeStream.getVideoTracks()[0];
      const pushFrame = () => {
        if (hasManualFrame && activeVTrack && activeVTrack.readyState === 'live') {
          try { activeVTrack.requestFrame(); } catch {}
        }
      };
      this._pushScreenFrame = pushFrame;

      let stopped = false;
      let timerId = 0;
      let failCount = 0;
      let needFull = true;
      let lastPushTs = 0;
      const intervalMs = Math.max(16, Math.round(1000 / fr));

      const paintFrame = async () => {
        if (stopped) return;
        const t0 = performance.now();
        try {
          const buf = await captureFn(sourceId, w, h, needFull);
          if (stopped || !buf || buf.byteLength < 4) return;
          const view = new DataView(buf);
          const flag = view.getUint32(0, true);
          if (flag === 0) {
            // Unchanged screen — zero GPU upload, zero encoder work, near-0 kbps.
            failCount = 0;
            if (hasManualFrame && this.screenOutPeers.size > 0 && t0 - lastPushTs > 2000) {
              pushFrame();
              lastPushTs = t0;
            }
          } else if ((flag === 1 || flag === 2) && buf.byteLength >= 20) {
            const fw = view.getUint32(4, true);
            const fh = view.getUint32(8, true);
            const y0 = view.getUint32(12, true);
            const yh = view.getUint32(16, true);
            if (fw > 0 && fh > 0 && yh > 0 && y0 + yh <= fh && buf.byteLength === 20 + fw * yh * 4) {
              renderer.upload(buf, fw, fh, y0, yh);
              needFull = false;
              failCount = 0;
              pushFrame();
              lastPushTs = t0;
            }
          }
        } catch {
          failCount += 1;
          needFull = true;
          if (failCount >= 10 && !stopped) {
            this.stopScreenShare();
            return;
          }
        }
        if (!stopped) {
          const elapsed = performance.now() - t0;
          timerId = setTimeout(paintFrame, Math.max(2, Math.round(intervalMs - elapsed)));
        }
      };

      // Register teardown handle BEFORE first await so immediate stop cancels cleanly.
      let stopAudio = null;
      let audioCtx = null;
      let loopbackNode = null;
      this._screenCaptureStop = () => {
        stopped = true;
        clearTimeout(timerId);
        this._pushScreenFrame = null;
        renderer.dispose();
        if (typeof resetCaptureSessionFn === 'function') {
          try { resetCaptureSessionFn(); } catch {}
        }
        if (stopAudio) {
          try { stopAudio(); } catch {}
          stopAudio = null;
        }
        if (loopbackNode) {
          try { loopbackNode.port.postMessage({ type: 'dispose' }); } catch {}
          try { loopbackNode.disconnect(); } catch {}
          loopbackNode = null;
        }
        if (audioCtx) {
          try { audioCtx.close(); } catch {}
          audioCtx = null;
        }
      };

      // First frame immediately so self-preview and viewers don't flash black.
      await paintFrame();
      if (stopped) {
        for (const t of activeStream.getTracks()) { try { t.stop(); } catch {} }
        return activeStream;
      }

      if (typeof startAudioFn === 'function') {
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          audioCtx = new AC({ sampleRate: 48000 });
          if (Math.abs(audioCtx.sampleRate - 48000) > 1) {
            console.warn('[screen-audio] AudioContext sampleRate is', audioCtx.sampleRate, 'Hz (expected 48000 Hz)');
          }
          await audioCtx.audioWorklet.addModule(this.loopbackWorkletUrl);
          const node = new AudioWorkletNode(audioCtx, 'dlp-loopback-src', {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });
          loopbackNode = node;
          const dest = audioCtx.createMediaStreamDestination();
          node.connect(dest);
          if (audioCtx.state === 'suspended') {
            await audioCtx.resume().catch(() => {});
          }
          const pushPcm = (raw) => {
            if (stopped || !raw) return;
            const len = raw.byteLength || 0;
            if (len < 8) return;
            const buf = raw instanceof ArrayBuffer
              ? raw.slice(0)
              : raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
            const f32 = new Float32Array(buf, 0, Math.floor(buf.byteLength / 4));
            node.port.postMessage(f32, [buf]);
          };
          stopAudio = await startAudioFn(sourceId, pushPcm);
          for (const at of dest.stream.getAudioTracks()) {
            activeStream.addTrack(at);
          }
        } catch (err) {
          console.warn('[screen-audio] native loopback failed, continuing video-only:', err);
          if (loopbackNode) {
            try { loopbackNode.port.postMessage({ type: 'dispose' }); } catch {}
            try { loopbackNode.disconnect(); } catch {}
            loopbackNode = null;
          }
          if (audioCtx) { try { audioCtx.close(); } catch {} audioCtx = null; }
        }
      }

      for (const track of activeStream.getVideoTracks()) {
        try { track.contentHint = fr <= 24 ? 'detail' : 'motion'; } catch {}
        track.addEventListener('ended', () => {
          if (this.screenStream === activeStream) {
            this.stopScreenShare();
          }
        });
      }

      this.screenStream = activeStream;
      this.screenPreviewStream = activeStream;
      this.screenPreviewCanvas = canvas;
      this.screenSharing = true;
      this.screenVoiceMutedForViewers = Boolean(voiceMutedForViewers);

      const hasAudio = Boolean(activeStream.getAudioTracks().length);
      this.sendSignal({
        type: 'screen:start',
        channelId: this.currentChannelId,
        width: w,
        height: h,
        fps: fr,
        voiceMutedForViewers: this.screenVoiceMutedForViewers,
        hasAudio,
      });
      if (this.isSfuActive()) {
        await this._publishSfuScreenTracks();
      }
      this._emitScreenState();
      return activeStream;
    }

    stopScreenShare() {
      const wasSharing = Boolean(this.screenSharing);
      const capStop = this._screenCaptureStop;
      this._screenCaptureStop = null;
      const stream = this.screenStream;
      this.screenStream = null;
      this.screenPreviewStream = null;
      this.screenPreviewCanvas = null;
      this.screenSharing = false;
      this.screenVoiceMutedForViewers = false;

      const unpubPromise = this._unpublishSfuScreenTracks().catch(() => {});
      const cleanupTracks = () => {
        if (capStop) {
          try { capStop(); } catch {}
        }
        if (stream) {
          for (const t of stream.getTracks()) {
            try { t.stop(); } catch {}
          }
        }
      };
      // Wait for SFU unpublish to settle before stopping tracks so LiveKit cleans up publishers cleanly.
      unpubPromise.finally(cleanupTracks);

      for (const watcherUid of [...this.screenOutPeers.keys()]) {
        this.handleScreenWatcherLeft(watcherUid);
      }

      if (wasSharing) {
        this.sendSignal({ type: 'screen:stop' });
        this.onScreenState({ sharing: false });
      }
    }

    _disposeScreenInEntry(streamerUid, notifyNull = true) {
      const entry = this.screenInPeers.get(streamerUid);
      if (entry) {
        if (entry.timer) {
          clearInterval(entry.timer);
          entry.timer = null;
        }
        if (entry.stream) {
          for (const t of entry.stream.getTracks()) {
            try { t.stop(); } catch {}
          }
        }
        try { entry.pc.close(); } catch {}
        this.screenInPeers.delete(streamerUid);
      }
      if (notifyNull) {
        this.onScreenStream(streamerUid, null);
      }
    }

    _startScreenStatsTimer(streamerUid, entry) {
      if (entry.timer) clearInterval(entry.timer);
      entry.timer = setInterval(async () => {
        if (this.screenInPeers.get(streamerUid) !== entry) {
          clearInterval(entry.timer);
          entry.timer = null;
          return;
        }
        try {
          const stats = await entry.pc.getStats();
          let width = 0;
          let height = 0;
          let fps = 0;
          let bytesReceived = 0;
          let codec = '';
          let rttMs = null;
          let nominatedRtt = null;

          stats.forEach((r) => {
            if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) {
              if (r.frameWidth) width = r.frameWidth;
              if (r.frameHeight) height = r.frameHeight;
              if (typeof r.framesPerSecond === 'number') fps = Math.round(r.framesPerSecond);
              if (typeof r.bytesReceived === 'number') bytesReceived = r.bytesReceived;
              if (r.codecId) {
                const c = stats.get(r.codecId);
                if (c?.mimeType) {
                  codec = c.mimeType.replace(/^video\//i, '').toUpperCase();
                }
              }
            } else if (r.type === 'candidate-pair' && r.state === 'succeeded' && typeof r.currentRoundTripTime === 'number') {
              const ms = Math.round(r.currentRoundTripTime * 1000);
              if (r.nominated) nominatedRtt = ms;
              else if (rttMs === null) rttMs = ms;
            }
          });

          const now = Date.now();
          let bitrateKbps = 0;
          if (entry.statsPrev && now > entry.statsPrev.ts && bytesReceived >= entry.statsPrev.bytesReceived) {
            const dt = (now - entry.statsPrev.ts) / 1000;
            bitrateKbps = Math.round(((bytesReceived - entry.statsPrev.bytesReceived) * 8) / 1000 / dt);
          }
          entry.statsPrev = { ts: now, bytesReceived };

          this.onScreenStats(streamerUid, {
            width,
            height,
            fps,
            codec,
            bitrateKbps,
            rttMs: nominatedRtt !== null ? nominatedRtt : rttMs,
          });
        } catch {}
      }, 2000);
    }

    _cleanupScreenShare() {
      this.stopScreenShare();
      for (const streamerUid of [...this.screenInPeers.keys()]) {
        this._disposeScreenInEntry(streamerUid, true);
      }
      this.viewerVoiceChatMuted = false;
      this.streamerMutedVoiceChat = false;
      this.screenVoiceMutedForViewers = false;
      this._applyOutputVolumes();
    }

    async handleScreenWatcherJoined(watcherUid) {
      if (!watcherUid || !this.screenSharing || !this.screenStream) return;
      if (this.isSfuActive()) return;
      this.handleScreenWatcherLeft(watcherUid);

      const pc = new RTCPeerConnection({ iceServers: this.iceServers });
      this.screenOutPeers.set(watcherUid, pc);

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          this.sendSignal({ type: 'screen:ice', to_uid: watcherUid, candidate: ev.candidate });
        }
      };

      pc.onconnectionstatechange = () => {
        if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.screenOutPeers.get(watcherUid) === pc) {
          this.handleScreenWatcherLeft(watcherUid);
        }
      };

      for (const vt of this.screenStream.getVideoTracks()) {
        const sender = pc.addTrack(vt, this.screenStream);
        await this._tuneScreenVideoSender(sender);
      }
      for (const at of this.screenStream.getAudioTracks()) {
        pc.addTrack(at, this.screenStream);
      }
      if (this.screenOutPeers.size >= 3) {
        await this._retuneAllScreenSenders();
      }

      if (this.screenOutPeers.get(watcherUid) !== pc) return;

      try {
        const offer = await pc.createOffer();
        const mungedOffer = { type: offer.type, sdp: this._mungeScreenSdp(offer.sdp) };
        await pc.setLocalDescription(mungedOffer);
        if (this.screenOutPeers.get(watcherUid) !== pc) return;
        this.sendSignal({ type: 'screen:offer', to_uid: watcherUid, sdp: pc.localDescription });
        // Push an immediate frame so late joiners never wait on a static screen.
        if (typeof this._pushScreenFrame === 'function') this._pushScreenFrame();
      } catch (err) {
        console.warn('[VoiceEngine] handleScreenWatcherJoined failed:', err);
        if (this.screenOutPeers.get(watcherUid) === pc) {
          this.handleScreenWatcherLeft(watcherUid);
        }
      }
    }

    handleScreenWatcherLeft(watcherUid) {
      const pc = this.screenOutPeers.get(watcherUid);
      if (!pc) return;
      this.screenOutPeers.delete(watcherUid);
      try { pc.close(); } catch {}
      if (this.screenOutPeers.size >= 2) {
        this._retuneAllScreenSenders().catch(() => {});
      }
    }

    async watchScreen(streamerUid) {
      if (!streamerUid) return;
      this._sfuWatching.add(streamerUid);
      this.sendSignal({ type: 'screen:watch', streamer_uid: streamerUid });
      if (this.isSfuActive()) {
        let sfuStream = this._sfuRemoteScreenStreams.get(streamerUid);
        if ((!sfuStream || !sfuStream.getTracks().length) && this.sfuRoom?.remoteParticipants) {
          const lk = this._sfuLib();
          const participant = this.sfuRoom.remoteParticipants.get(streamerUid);
          if (lk && participant?.trackPublications) {
            const { Track } = lk;
            for (const pub of participant.trackPublications.values()) {
              const src = pub?.source;
              const mst = pub?.track?.mediaStreamTrack;
              if ((src === Track.Source.ScreenShare || src === Track.Source.ScreenShareAudio) && mst) {
                if (!sfuStream) {
                  sfuStream = new MediaStream();
                  this._sfuRemoteScreenStreams.set(streamerUid, sfuStream);
                }
                if (!sfuStream.getTracks().some((t) => t.id === mst.id)) {
                  sfuStream.addTrack(mst);
                }
              }
            }
          }
        }
        if (sfuStream && sfuStream.getTracks().length) {
          this.onScreenStream(streamerUid, sfuStream);
        }
      }
    }

    unwatchScreen(streamerUid) {
      if (!streamerUid) return;
      this._sfuWatching.delete(streamerUid);
      this.sendSignal({ type: 'screen:unwatch', streamer_uid: streamerUid });
      if (this.isSfuActive()) {
        this.onScreenStream(streamerUid, null);
        return;
      }
      this._disposeScreenInEntry(streamerUid, true);
    }

    async handleScreenOffer(fromUid, sdp) {
      if (!fromUid || !sdp) return;
      this._disposeScreenInEntry(fromUid, false);

      const pc = new RTCPeerConnection({ iceServers: this.iceServers });
      const stream = new MediaStream();
      const entry = { pc, stream, statsPrev: null, timer: null, pendingIce: [] };
      this.screenInPeers.set(fromUid, entry);

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          this.sendSignal({ type: 'screen:ice', to_uid: fromUid, candidate: ev.candidate });
        }
      };

      pc.ontrack = (ev) => {
        if (this.screenInPeers.get(fromUid) !== entry) return;
        const receiver = ev.receiver;
        if (receiver) {
          try {
            if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
          } catch {}
          try {
            if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
          } catch {}
        }
        const track = ev.track;
        if (track && !stream.getTracks().some((t) => t.id === track.id)) {
          stream.addTrack(track);
        }
        this.onScreenStream(fromUid, stream);
      };

      pc.onconnectionstatechange = () => {
        if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.screenInPeers.get(fromUid) === entry) {
          // Do not kick SFU screen-share viewers when an old P2P screen PC closes during Mesh->SFU transition.
          this._disposeScreenInEntry(fromUid, this.topologyInfo?.topology !== 'sfu');
        }
      };

      this._startScreenStatsTimer(fromUid, entry);

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        this._flushPendingIce(pc, entry.pendingIce);
        const answer = await pc.createAnswer();
        // Keep AV1/VP9 priority + Opus DTX without clamping a remote streamer's higher resolution/FPS down to local prefs.
        const mungedAnswer = {
          type: answer.type,
          sdp: mungeOpusSdp(mungeVideoSdp(answer.sdp, 2800, 350, 30), 48000),
        };
        await pc.setLocalDescription(mungedAnswer);
        if (this.screenInPeers.get(fromUid) !== entry) return;
        this.sendSignal({ type: 'screen:answer', to_uid: fromUid, sdp: pc.localDescription });
      } catch (err) {
        console.warn('[VoiceEngine] handleScreenOffer failed:', err);
        if (this.screenInPeers.get(fromUid) === entry) {
          this._disposeScreenInEntry(fromUid, true);
        }
      }
    }

    async handleScreenAnswer(fromUid, sdp) {
      const pc = this.screenOutPeers.get(fromUid);
      if (!pc || !sdp) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        if (pc._pendingIce) this._flushPendingIce(pc, pc._pendingIce);
      } catch (err) {
        console.warn('[VoiceEngine] handleScreenAnswer failed:', err);
      }
    }

    async handleScreenIce(fromUid, candidate) {
      if (!fromUid || !candidate) return;
      const outPc = this.screenOutPeers.get(fromUid);
      if (outPc) {
        if (!outPc.remoteDescription) {
          outPc._pendingIce = outPc._pendingIce || [];
          if (outPc._pendingIce.length < MAX_PENDING_ICE) outPc._pendingIce.push(candidate);
        } else {
          try {
            await outPc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch {}
        }
      }
      const inEntry = this.screenInPeers.get(fromUid);
      if (inEntry && inEntry.pc) {
        if (!inEntry.pc.remoteDescription) {
          inEntry.pendingIce = inEntry.pendingIce || [];
          if (inEntry.pendingIce.length < MAX_PENDING_ICE) inEntry.pendingIce.push(candidate);
        } else {
          try {
            await inEntry.pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch {}
        }
      }
    }

    handleScreenStopped(streamerUid) {
      if (!streamerUid) return;
      this._disposeScreenInEntry(streamerUid, true);
    }

    setScreenVoiceMutedForViewers(muted) {
      this.screenVoiceMutedForViewers = Boolean(muted);
      this.sendSignal({
        type: 'screen:update',
        voiceMutedForViewers: this.screenVoiceMutedForViewers,
      });
      if (this.screenSharing) {
        this._emitScreenState();
      }
    }

    setViewerMuteVoiceChat(muted) {
      this.viewerVoiceChatMuted = Boolean(muted);
      this._applyOutputVolumes();
    }

    setStreamerVoiceMutedFlag(streamerActive, mutedByStreamer) {
      this.streamerMutedVoiceChat = Boolean(streamerActive && mutedByStreamer);
      this._applyOutputVolumes();
    }

    // Whisper Peer Manager (v09)
    _whisperKey(uid, direction) {
      return `${direction}:${uid}`;
    }

    async startWhisper(targetUids) {
      if (this._isMicLocked()) return false;
      const targets = [...new Set((Array.isArray(targetUids) ? targetUids : []).filter(Boolean))];
      if (!targets.length) return false;

      if (!this.hasLiveMic()) {
        await this._acquireMic();
      }
      if (!this.hasLiveMic()) {
        try { this.onMicStatusChange(this.micStatus, this._micErrorDetail); } catch {}
        return false;
      }

      // Close previous outgoing whisper PCs
      for (const [key, peer] of [...this.whisperPeers.entries()]) {
        if (peer.direction === 'out') {
          this._closeWhisperPeer(key);
        }
      }

      this.whispering = true;
      this.whisperTargets = targets;
      if (this.speaking) {
        this.speaking = false;
        this.onSpeakingChange(false);
      }
      this._applyGate(null);
      this._postVadGateConfig();
      this._ensureLoop();
      this.playCue('whisper_out');
      this.onStateChange(this._statePayload());

      for (const uid of targets) {
        const peer = this._createWhisperPeer(uid, 'out');
        try {
          const offer = await peer.pc.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false });
          offer.sdp = mungeOpusSdp(offer.sdp, this.settings.bitrateBps);
          await peer.pc.setLocalDescription(offer);
          this.sendSignal({ type: 'rtc:offer', target_uid: uid, sdp: peer.pc.localDescription, whisper: true });
        } catch (err) {
          console.warn('[VoiceEngine] startWhisper createOffer failed:', err);
        }
      }
      return true;
    }

    stopWhisper() {
      for (const [key, peer] of [...this.whisperPeers.entries()]) {
        if (peer.direction === 'out') {
          this._closeWhisperPeer(key);
        }
      }
      this.whispering = false;
      this.whisperTargets = [];
      this._applyGate(null);
      this._postVadGateConfig();
      if (!this.inVoice && !this.testing) {
        this._teardownMic();
        if (this.speaking) {
          this.speaking = false;
          this.onSpeakingChange(false);
        }
      }
      this.onStateChange(this._statePayload());
    }

    handleWhisperIncoming(fromUid) {
      if (!fromUid) return;
      this.incomingWhispers.add(fromUid);
      this.playCue('whisper_in');
      this._applyOutputVolumes();
      this._ensureLoop();
    }

    handleWhisperEnded(fromUid) {
      if (!fromUid) return;
      this.incomingWhispers.delete(fromUid);
      this._closeWhisperPeer(this._whisperKey(fromUid, 'in'));
      this._applyOutputVolumes();
    }

    leaveAllWhispers() {
      for (const key of [...this.whisperPeers.keys()]) {
        this._closeWhisperPeer(key);
      }
      this.incomingWhispers.clear();
      this.whispering = false;
      this.whisperTargets = [];
      this._applyGate(null);
      this._applyOutputVolumes();
      if (!this.inVoice && !this.testing) {
        this._teardownMic();
      }
      this.onStateChange(this._statePayload());
    }

    _createWhisperPeer(uid, direction) {
      const key = this._whisperKey(uid, direction);
      if (this.whisperPeers.has(key)) return this.whisperPeers.get(key);

      const pc = new RTCPeerConnection({ iceServers: this.iceServers });
      const peer = {
        uid,
        direction,
        isWhisper: true,
        pc,
        audioEl: null,
        gainNode: null,
        sourceNode: null,
        analyser: null,
        remoteStream: null,
        speaking: false,
      };
      this.whisperPeers.set(key, peer);

      if (direction === 'out') {
        if (this.whisperStream) {
          for (const track of this.whisperStream.getAudioTracks()) {
            pc.addTrack(track, this.whisperStream);
          }
        }
      } else {
        try { pc.addTransceiver('audio', { direction: 'recvonly' }); } catch {}
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          this.sendSignal({ type: 'rtc:ice', target_uid: uid, candidate: ev.candidate, whisper: true });
        }
      };

      if (direction === 'in') {
        pc.ontrack = async (ev) => {
          const stream = ev.streams?.[0] || new MediaStream([ev.track]);
          peer.remoteStream = stream;
          const audioEl = new Audio();
          audioEl.autoplay = true;
          audioEl.playsInline = true;
          audioEl.srcObject = stream;
          audioEl.muted = this.deafened;
          const sink = this._getAudioSinkEl();
          if (sink) sink.appendChild(audioEl);
          if (typeof audioEl.setSinkId === 'function' && this.settings.outputDeviceId) {
            try { await audioEl.setSinkId(this.settings.outputDeviceId); } catch {}
          }
          peer.audioEl = audioEl;
          try {
            const ctx = await this._ensureAudioCtx();
            if (ctx) {
              const limiter = this._ensureOutputLimiter(ctx);
              const src = ctx.createMediaStreamSource(stream);
              const an = ctx.createAnalyser();
              an.fftSize = 512;
              src.connect(an);
              peer.sourceNode = src;
              peer.analyser = an;
              if (this._shouldUseElFallbackForSink()) {
                const target = this.deafened ? 0 : (this.peerVolumes.get(uid) ?? 1.0) * this.settings.outputVolume;
                audioEl.volume = Math.max(0, Math.min(1, target));
                peer.gainNode = null;
              } else {
                const gn = ctx.createGain();
                gn.gain.value = this.deafened ? 0 : (this.peerVolumes.get(uid) ?? 1.0) * this.settings.outputVolume;
                an.connect(gn);
                gn.connect(limiter);
                audioEl.volume = 0;
                peer.gainNode = gn;
              }
            }
          } catch {
            const target = this.deafened ? 0 : (this.peerVolumes.get(uid) ?? 1.0) * this.settings.outputVolume;
            audioEl.volume = Math.max(0, Math.min(1, target));
          }
          audioEl.play().catch(() => {});
        };
      }

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          if (direction === 'in') {
            this.incomingWhispers.delete(uid);
            this._applyOutputVolumes();
          }
        }
      };

      return peer;
    }

    _closeWhisperPeer(key) {
      const peer = this.whisperPeers.get(key);
      if (!peer) return;
      try { peer.pc.close(); } catch {}
      if (peer.audioEl) {
        try { peer.audioEl.pause(); } catch {}
        try { peer.audioEl.srcObject = null; } catch {}
        try { peer.audioEl.remove?.(); } catch {}
      }
      try { peer.sourceNode?.disconnect(); } catch {}
      try { peer.analyser?.disconnect(); } catch {}
      try { peer.gainNode?.disconnect(); } catch {}
      this.whisperPeers.delete(key);
    }

    _flushPendingIce(pc, queue) {
      if (!pc || !Array.isArray(queue) || !queue.length || !pc.remoteDescription) return;
      while (queue.length) {
        const cand = queue.shift();
        pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
    }

    async _renegotiatePeer(peer, { iceRestart = false } = {}) {
      if (!peer?.pc || peer.sfu || !this.inVoice || peer.makingOffer) return;
      if (peer.pc.signalingState !== 'stable') {
        peer.needsRenegotiate = true;
        return;
      }
      try {
        if (iceRestart && typeof peer.pc.setConfiguration === 'function') {
          try { peer.pc.setConfiguration({ iceServers: this.iceServers }); } catch {}
        }
        peer.ignoreOffer = false;
        peer.needsRenegotiate = false;
        peer.makingOffer = true;
        const offer = await peer.pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: false,
          iceRestart,
        });
        offer.sdp = mungeOpusSdp(offer.sdp, this.settings.bitrateBps);
        await peer.pc.setLocalDescription(offer);
        this.sendSignal({ type: 'rtc:offer', target_uid: peer.uid, sdp: peer.pc.localDescription });
      } catch (err) {
        console.warn('[VoiceEngine] renegotiate failed:', err);
      } finally {
        peer.makingOffer = false;
      }
    }

    async _upgradeP2PTrack(newTrack) {
      if (!newTrack) return;
      for (const peer of this.peers.values()) {
        if (!peer.pc || peer.sfu) continue;
        let replaced = false;
        let needsRenegotiate = false;
        for (const tr of peer.pc.getTransceivers?.() || []) {
          const isAudio = tr.sender?.track?.kind === 'audio' || tr.receiver?.track?.kind === 'audio' || tr.mid === '0';
          if (!isAudio) continue;
          try {
            await tr.sender.replaceTrack(newTrack);
            replaced = true;
            if (tr.direction === 'recvonly' || tr.direction === 'inactive') {
              tr.direction = 'sendrecv';
              needsRenegotiate = true;
            }
            break;
          } catch {}
        }
        if (!replaced && this.processedStream) {
          try {
            peer.pc.addTrack(newTrack, this.processedStream);
            needsRenegotiate = true;
          } catch {}
        }
        if (needsRenegotiate) {
          if (peer.pc.signalingState !== 'stable') {
            peer.needsRenegotiate = true;
          } else {
            await this._renegotiatePeer(peer, { iceRestart: false });
          }
        }
      }
    }

    _attachIceRecovery(peer, targetUid, isWhisper = false) {
      const { pc } = peer;
      const clearTimers = () => {
        if (peer.iceRestartTimer) { clearTimeout(peer.iceRestartTimer); peer.iceRestartTimer = null; }
        if (peer.iceCheckTimer) { clearTimeout(peer.iceCheckTimer); peer.iceCheckTimer = null; }
      };
      const triggerIceRestart = async () => {
        const refreshPromise = this._waitForIceRefresh(1500);
        this.sendSignal({ type: 'ice:refresh' });
        await refreshPromise;
        if (!isWhisper) {
          if (!this.inVoice || this.peers.get(peer.uid) !== peer) return;
          this._renegotiatePeer(peer, { iceRestart: true });
        } else {
          try { pc.restartIce?.(); } catch {}
        }
      };
      pc.oniceconnectionstatechange = () => {
        clearTimers();
        const st = pc.iceConnectionState;
        if (st === 'failed') {
          triggerIceRestart();
        } else if (st === 'disconnected') {
          peer.iceRestartTimer = setTimeout(() => {
            peer.iceRestartTimer = null;
            if (pc.iceConnectionState === 'disconnected') {
              triggerIceRestart();
            }
          }, 3000);
        } else if (st === 'checking' || st === 'new') {
          peer.iceCheckTimer = setTimeout(() => {
            peer.iceCheckTimer = null;
            if (pc.iceConnectionState === 'checking' || pc.iceConnectionState === 'new') {
              triggerIceRestart();
            }
          }, 6000);
        }
      };
      void targetUid;
    }

    async onPeerJoined(uid, initiator) {
      if (!this.inVoice) return;
      if (uid && uid !== this.selfUid) this._knownPeerUids.add(uid);
      if (this.topologyInfo?.topology === 'sfu' && this._sfuLib()) return;
      const peer = this._createPeer(uid, initiator);
      if (initiator) {
        try {
          peer.makingOffer = true;
          const offer = await peer.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
          offer.sdp = mungeOpusSdp(offer.sdp, this.settings.bitrateBps);
          await peer.pc.setLocalDescription(offer);
          this.sendSignal({ type: 'rtc:offer', target_uid: uid, sdp: peer.pc.localDescription });
        } catch (err) {
          console.warn('[VoiceEngine] createOffer failed:', err);
        } finally {
          peer.makingOffer = false;
        }
      }
    }

    _createPeer(uid) {
      if (this.peers.has(uid)) return this.peers.get(uid);
      const pc = new RTCPeerConnection({ iceServers: this.iceServers });
      const peer = {
        uid,
        pc,
        audioEl: null,
        gainNode: null,
        sourceNode: null,
        analyser: null,
        remoteStream: null,
        prevStats: null,
        speaking: false,
        pendingIce: [],
        makingOffer: false,
        ignoreOffer: false,
        needsRenegotiate: false,
        iceRestartTimer: null,
      };
      this.peers.set(uid, peer);
      this._attachIceRecovery(peer, uid, false);

      pc.onsignalingstatechange = () => {
        if (pc.signalingState === 'stable' && peer.needsRenegotiate && !peer.makingOffer && this.inVoice && !peer.sfu) {
          peer.needsRenegotiate = false;
          this._renegotiatePeer(peer, { iceRestart: false });
        }
      };

      if (this.processedStream) {
        for (const track of this.processedStream.getAudioTracks()) {
          pc.addTrack(track, this.processedStream);
        }
      } else {
        try { pc.addTransceiver('audio', { direction: 'recvonly' }); } catch {}
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          this.sendSignal({ type: 'rtc:ice', target_uid: uid, candidate: ev.candidate });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams?.[0] || new MediaStream([ev.track]);
        this._attachRemoteAudioPeer(uid, stream, { pc, sfu: false });
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          if (peer.speaking) {
            peer.speaking = false;
            if (this.priorityUids.has(uid)) this._applyOutputVolumes();
            this.onPeerSpeaking(uid, false);
          }
        }
      };
      return peer;
    }

    async handleOffer(fromUid, sdp, isWhisper = false) {
      if (isWhisper) {
        if (!this.inVoice || this.deafened) return;
        this.incomingWhispers.add(fromUid);
        this._applyOutputVolumes();
        this._ensureLoop();
        const peer = this._createWhisperPeer(fromUid, 'in');
        try {
          await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
          this._flushPendingIce(peer.pc, peer.pendingIce);
          const answer = await peer.pc.createAnswer();
          answer.sdp = mungeOpusSdp(answer.sdp, this.settings.bitrateBps);
          await peer.pc.setLocalDescription(answer);
          this.sendSignal({ type: 'rtc:answer', target_uid: fromUid, sdp: peer.pc.localDescription, whisper: true });
        } catch (err) {
          console.warn('[VoiceEngine] whisper handleOffer failed:', err);
        }
        return;
      }

      if (!this.inVoice) return;
      if (this.isSfuActive() || (this.topologyInfo?.topology === 'sfu' && this._sfuLib())) return;
      const peer = this._createPeer(fromUid);
      const polite = !this.selfUid || this.selfUid < fromUid;
      const offerCollision = peer.makingOffer || peer.pc.signalingState !== 'stable';
      peer.ignoreOffer = !polite && offerCollision;
      if (peer.ignoreOffer) return;

      try {
        if (offerCollision && polite) {
          await peer.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
        }
        await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        peer.ignoreOffer = false;
        this._flushPendingIce(peer.pc, peer.pendingIce);
        const answer = await peer.pc.createAnswer();
        answer.sdp = mungeOpusSdp(answer.sdp, this.settings.bitrateBps);
        await peer.pc.setLocalDescription(answer);
        this.sendSignal({ type: 'rtc:answer', target_uid: fromUid, sdp: peer.pc.localDescription });
      } catch (err) {
        console.warn('[VoiceEngine] handleOffer failed:', err);
      }
    }

    async handleAnswer(fromUid, sdp, isWhisper = false) {
      if (isWhisper) {
        const peer = this.whisperPeers.get(this._whisperKey(fromUid, 'out'));
        if (!peer) return;
        try {
          await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
          this._flushPendingIce(peer.pc, peer.pendingIce);
        } catch (err) {
          console.warn('[VoiceEngine] whisper handleAnswer failed:', err);
        }
        return;
      }

      const peer = this.peers.get(fromUid);
      if (!peer) return;
      try {
        await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        peer.ignoreOffer = false;
        this._flushPendingIce(peer.pc, peer.pendingIce);
      } catch (err) {
        console.warn('[VoiceEngine] handleAnswer failed:', err);
      }
    }

    async handleIce(fromUid, candidate, isWhisper = false) {
      if (!candidate) return;
      if (isWhisper) {
        const candidates = [
          this.whisperPeers.get(this._whisperKey(fromUid, 'in')),
          this.whisperPeers.get(this._whisperKey(fromUid, 'out')),
        ].filter(Boolean);
        for (const peer of candidates) {
          if (!peer.pc.remoteDescription) {
            peer.pendingIce = peer.pendingIce || [];
            if (peer.pendingIce.length < MAX_PENDING_ICE) peer.pendingIce.push(candidate);
          } else {
            try {
              await peer.pc.addIceCandidate(new RTCIceCandidate(candidate));
            } catch {}
          }
        }
        return;
      }

      const peer = this.peers.get(fromUid);
      if (!peer || !peer.pc || peer.ignoreOffer) return;
      if (!peer.pc.remoteDescription) {
        if (peer.pendingIce.length < MAX_PENDING_ICE) peer.pendingIce.push(candidate);
        return;
      }
      try {
        await peer.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {}
    }

    removePeer(uid, { keepKnown = false } = {}) {
      if (!keepKnown) this._knownPeerUids.delete(uid);
      const peer = this.peers.get(uid);
      if (!peer) return;
      if (peer.iceRestartTimer) {
        clearTimeout(peer.iceRestartTimer);
        peer.iceRestartTimer = null;
      }
      if (peer.iceCheckTimer) {
        clearTimeout(peer.iceCheckTimer);
        peer.iceCheckTimer = null;
      }
      try { peer.pc?.close(); } catch {}
      if (peer.audioEl) {
        try { peer.audioEl.pause(); } catch {}
        try { peer.audioEl.srcObject = null; } catch {}
        try { peer.audioEl.remove?.(); } catch {}
      }
      try { peer.sourceNode?.disconnect(); } catch {}
      try { peer.analyser?.disconnect(); } catch {}
      try { peer.gainNode?.disconnect(); } catch {}
      const wasSpeaking = peer.speaking;
      this.peers.delete(uid);
      if (wasSpeaking) {
        if (this.priorityUids.has(uid)) this._applyOutputVolumes();
        this.onPeerSpeaking(uid, false);
      }
    }

    destroy() {
      if (this._deviceChangeTimer) {
        clearTimeout(this._deviceChangeTimer);
        this._deviceChangeTimer = null;
      }
      if (navigator.mediaDevices?.removeEventListener && this._onDeviceChange) {
        try { navigator.mediaDevices.removeEventListener('devicechange', this._onDeviceChange); } catch {}
      }
      if (typeof document !== 'undefined' && this._onUserGesture) {
        try {
          document.removeEventListener('pointerdown', this._onUserGesture, { capture: true });
          document.removeEventListener('keydown', this._onUserGesture, { capture: true });
        } catch {}
      }
      this.leaveRoom();
      this.leaveAllWhispers();
      this.endTest();
      for (const el of this._activeSoundEls) {
        try { el.pause(); el.src = ''; } catch {}
      }
      this._activeSoundEls.clear();
      if (this._rafTimer) {
        clearInterval(this._rafTimer);
        this._rafTimer = null;
      }
      try { this.outputLimiter?.disconnect(); } catch {}
      this.outputLimiter = null;
      this._outputLimiterCtx = null;
      this._audioCtxSinkId = '';
      if (this.captureCtx) {
        try { this.captureCtx.close(); } catch {}
        this.captureCtx = null;
      }
      if (this.audioCtx) {
        try { this.audioCtx.close(); } catch {}
        this.audioCtx = null;
      }
    }

    async getConnectionStats(peerUid) {
      const pcs = [];
      if (this.isSfuActive() && this.sfuRoom) {
        const mgr = this.sfuRoom.engine?.pcManager;
        const pubPc = mgr?.publisher?.pc;
        const subPc = mgr?.subscriber?.pc;
        if (pubPc) pcs.push(pubPc);
        if (subPc) pcs.push(subPc);
      } else {
        const targets = peerUid && this.peers.has(peerUid) ? [this.peers.get(peerUid)] : [...this.peers.values()];
        for (const peer of targets) {
          if (peer?.pc) pcs.push(peer.pc);
        }
      }
      if (!pcs.length) {
        return {
          connected: this.inVoice,
          rttMs: null,
          lossInPct: 0,
          lossOutPct: 0,
          lossTotalPct: 0,
          peerCount: this.peers.size,
          bitrateBps: this.settings.bitrateBps,
        };
      }
      let rttMs = null;
      let packetsIn = 0, lostIn = 0;
      let packetsOut = 0, lostOut = 0;
      for (const pc of pcs) {
        try {
          const stats = await pc.getStats();
          stats.forEach((r) => {
            if (r.type === 'candidate-pair' && r.state === 'succeeded' && typeof r.currentRoundTripTime === 'number') {
              const ms = Math.round(r.currentRoundTripTime * 1000);
              if (r.nominated || rttMs === null) rttMs = ms;
            }
            if (r.type === 'inbound-rtp' && r.kind === 'audio') {
              packetsIn += Number(r.packetsReceived || 0);
              lostIn += Math.max(0, Number(r.packetsLost || 0));
            }
            if (r.type === 'outbound-rtp' && r.kind === 'audio') {
              packetsOut += Number(r.packetsSent || 0);
            }
            if (r.type === 'remote-inbound-rtp' && r.kind === 'audio') {
              lostOut += Math.max(0, Number(r.packetsLost || 0));
              if (rttMs === null && typeof r.roundTripTime === 'number') {
                rttMs = Math.round(r.roundTripTime * 1000);
              }
            }
          });
        } catch {}
      }
      const denomIn = packetsIn + lostIn;
      const denomOut = packetsOut + lostOut;
      const denomAll = denomIn + denomOut;
      const lossInPct = denomIn > 0 ? Math.round((lostIn / denomIn) * 10000) / 100 : 0;
      const lossOutPct = denomOut > 0 ? Math.round((lostOut / denomOut) * 10000) / 100 : 0;
      const lossTotalPct = denomAll > 0 ? Math.round(((lostIn + lostOut) / denomAll) * 10000) / 100 : 0;
      return {
        connected: this.inVoice,
        rttMs,
        lossInPct,
        lossOutPct,
        lossTotalPct,
        peerCount: this.peers.size,
        bitrateBps: this.settings.bitrateBps,
      };
    }

    async getVoiceTelemetryStats() {
      try {
        if (!this.inVoice) return null;
        const isSfu = this.isSfuActive();
        const transport = isSfu ? 'sfu' : 'p2p';
        const pcs = [];
        if (isSfu && this.sfuRoom) {
          const mgr = this.sfuRoom.engine?.pcManager;
          if (mgr?.publisher?.pc) pcs.push(mgr.publisher.pc);
          if (mgr?.subscriber?.pc) pcs.push(mgr.subscriber.pc);
        } else {
          for (const peer of this.peers.values()) {
            if (peer?.pc) pcs.push(peer.pc);
          }
        }
        if (!pcs.length) return null;

        let rttMs = null;
        let rttNominated = false;
        let jitterMs = null;
        let curReceived = 0;
        let curLost = 0;
        let sawInbound = false;

        for (const pc of pcs) {
          let stats;
          try {
            stats = await pc.getStats();
          } catch {
            continue;
          }
          stats.forEach((r) => {
            if (r.type === 'candidate-pair' && r.state === 'succeeded' && typeof r.currentRoundTripTime === 'number' && Number.isFinite(r.currentRoundTripTime)) {
              const ms = Math.round(Math.max(0, Math.min(10000, r.currentRoundTripTime * 1000)) * 10) / 10;
              if (r.nominated || (!rttNominated && rttMs === null)) {
                rttMs = ms;
                if (r.nominated) rttNominated = true;
              }
            }
            if (r.type === 'inbound-rtp' && r.kind === 'audio') {
              sawInbound = true;
              curReceived += Math.max(0, Number(r.packetsReceived || 0));
              curLost += Math.max(0, Number(r.packetsLost || 0));
              if (typeof r.jitter === 'number' && Number.isFinite(r.jitter)) {
                const j = Math.round(Math.max(0, Math.min(5000, r.jitter * 1000)) * 10) / 10;
                if (jitterMs === null || j > jitterMs) jitterMs = j;
              }
            }
            if (r.type === 'remote-inbound-rtp' && r.kind === 'audio') {
              if (rttMs === null && typeof r.roundTripTime === 'number' && Number.isFinite(r.roundTripTime)) {
                rttMs = Math.round(Math.max(0, Math.min(10000, r.roundTripTime * 1000)) * 10) / 10;
              }
              if (typeof r.jitter === 'number' && Number.isFinite(r.jitter)) {
                const j = Math.round(Math.max(0, Math.min(5000, r.jitter * 1000)) * 10) / 10;
                if (jitterMs === null || j > jitterMs) jitterMs = j;
              }
            }
          });
        }

        let lossPct = null;
        if (sawInbound) {
          const prev = this._telemetryPrev;
          const chId = this.currentChannelId ?? null;
          if (prev && prev.channelId === chId && prev.transport === transport && curReceived >= prev.received && curLost >= prev.lost) {
            const deltaReceived = curReceived - prev.received;
            const deltaLost = curLost - prev.lost;
            const denom = deltaLost + deltaReceived;
            if (denom > 0) {
              lossPct = Math.round(Math.max(0, Math.min(100, (deltaLost / denom) * 100)) * 100) / 100;
            }
          }
          this._telemetryPrev = { received: curReceived, lost: curLost, channelId: chId, transport };
        }

        if (rttMs === null && jitterMs === null && lossPct === null) return null;
        return { rtt_ms: rttMs, loss_pct: lossPct, jitter_ms: jitterMs, transport };
      } catch {
        return null;
      }
    }
  }

  global.DlpVoiceEngine = DlpVoiceEngine;
})(window);
