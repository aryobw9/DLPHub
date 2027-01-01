(function() {
	//#region src/audio-worklet-global-scope-shim.ts
	if (!("self" in globalThis)) Object.defineProperty(globalThis, "self", {
		configurable: true,
		value: globalThis
	});
	if (!("location" in globalThis)) Object.defineProperty(globalThis, "location", {
		configurable: true,
		value: { href: "https://audio-worklet.local/audio-worklet-processor.js" }
	});
	if (!("TextDecoder" in globalThis)) {
		class AudioWorkletTextDecoder {
			encoding;
			constructor(label = "utf-8") {
				this.encoding = label.toLowerCase();
			}
			decode(input) {
				const bytes = this.toBytes(input);
				if (this.encoding === "utf-16le" || this.encoding === "utf-16") return this.decodeUtf16Le(bytes);
				return this.decodeUtf8(bytes);
			}
			toBytes(input) {
				if (input === void 0) return new Uint8Array();
				if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
				return new Uint8Array(input);
			}
			decodeUtf16Le(bytes) {
				const codeUnits = [];
				for (let i = 0; i + 1 < bytes.length; i += 2) codeUnits.push(bytes[i] | bytes[i + 1] << 8);
				return String.fromCharCode(...codeUnits);
			}
			decodeUtf8(bytes) {
				const codePoints = [];
				for (let i = 0; i < bytes.length;) {
					const first = bytes[i++];
					if (first < 128) {
						codePoints.push(first);
						continue;
					}
					if ((first & 224) === 192 && i < bytes.length) {
						codePoints.push((first & 31) << 6 | bytes[i++] & 63);
						continue;
					}
					if ((first & 240) === 224 && i + 1 < bytes.length) {
						codePoints.push((first & 15) << 12 | (bytes[i++] & 63) << 6 | bytes[i++] & 63);
						continue;
					}
					if ((first & 248) === 240 && i + 2 < bytes.length) {
						codePoints.push((first & 7) << 18 | (bytes[i++] & 63) << 12 | (bytes[i++] & 63) << 6 | bytes[i++] & 63);
						continue;
					}
					codePoints.push(65533);
				}
				return String.fromCodePoint(...codePoints);
			}
		}
		Object.defineProperty(globalThis, "TextDecoder", {
			configurable: true,
			value: AudioWorkletTextDecoder
		});
	}
	if (!("URL" in globalThis)) {
		class AudioWorkletURL {
			href;
			constructor(url, base) {
				if (base !== void 0 && url === ".") {
					const lastSlash = base.lastIndexOf("/");
					this.href = lastSlash >= 0 ? base.slice(0, lastSlash + 1) : base;
					return;
				}
				this.href = url;
			}
			toString() {
				return this.href;
			}
			static createObjectURL() {
				throw new Error("URL.createObjectURL is not available in AudioWorklet.");
			}
			static revokeObjectURL() {}
		}
		Object.defineProperty(globalThis, "URL", {
			configurable: true,
			value: AudioWorkletURL
		});
	}
	if (!("crypto" in globalThis)) Object.defineProperty(globalThis, "crypto", {
		configurable: true,
		value: { getRandomValues(array) {
			if (array) {
				const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
				for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
			}
			return array;
		} }
	});
	if (!("TextEncoder" in globalThis)) {
		class AudioWorkletTextEncoder {
			encoding = "utf-8";
			encode(input = "") {
				const bytes = [];
				for (const char of input) {
					const code = char.codePointAt(0) ?? 0;
					if (code < 128) bytes.push(code);
					else if (code < 2048) bytes.push(192 | code >> 6, 128 | code & 63);
					else if (code < 65536) bytes.push(224 | code >> 12, 128 | code >> 6 & 63, 128 | code & 63);
					else bytes.push(240 | code >> 18, 128 | code >> 12 & 63, 128 | code >> 6 & 63, 128 | code & 63);
				}
				return Uint8Array.from(bytes);
			}
		}
		Object.defineProperty(globalThis, "TextEncoder", {
			configurable: true,
			value: AudioWorkletTextEncoder
		});
	}
	//#endregion
	//#region forks/deepfilternet/df.js
	var DFState = class {
		__destroy_into_raw() {
			const ptr = this.__wbg_ptr;
			this.__wbg_ptr = 0;
			DFStateFinalization.unregister(this);
			return ptr;
		}
		free() {
			const ptr = this.__destroy_into_raw();
			wasm.__wbg_dfstate_free(ptr, 0);
		}
	};
	if (Symbol.dispose) DFState.prototype[Symbol.dispose] = DFState.prototype.free;
	/**
	* Create a DeepFilterNet Model
	*
	* Args:
	*     - path: File path to a DeepFilterNet tar.gz onnx model
	*     - atten_lim: Attenuation limit in dB.
	*
	* Returns:
	*     - DF state doing the full processing: stft, DNN noise reduction, istft.
	* @param {Uint8Array} model_bytes
	* @param {number} atten_lim
	* @returns {number}
	*/
	function df_create(model_bytes, atten_lim) {
		const ptr0 = passArray8ToWasm0(model_bytes, wasm.__wbindgen_malloc_command_export);
		const len0 = WASM_VECTOR_LEN;
		return wasm.df_create(ptr0, len0, atten_lim) >>> 0;
	}
	/**
	* Get DeepFilterNet frame size in samples.
	* @param {number} st
	* @returns {number}
	*/
	function df_get_frame_length(st) {
		return wasm.df_get_frame_length(st) >>> 0;
	}
	/**
	* Processes a chunk of samples.
	*
	* Args:
	*     - df_state: Created via df_create()
	*     - input: Input buffer of length df_get_frame_length()
	*     - output: Output buffer of length df_get_frame_length()
	*
	* Returns:
	*     - Local SNR of the current frame.
	* @param {number} st
	* @param {Float32Array} input
	* @returns {Float32Array}
	*/
	function df_process_frame(st, input) {
		const ptr0 = passArrayF32ToWasm0(input, wasm.__wbindgen_malloc_command_export);
		const len0 = WASM_VECTOR_LEN;
		return wasm.df_process_frame(st, ptr0, len0);
	}
	function __wbg_get_imports() {
		return {
			__proto__: null,
			"./df_bg.js": {
				__proto__: null,
				__wbg___wbindgen_throw_6b64449b9b9ed33c: function(arg0, arg1) {
					throw new Error(getStringFromWasm0(arg0, arg1));
				},
				__wbg_getRandomValues_cc7f052a444bb2ce: function() {
					return handleError(function(arg0, arg1) {
						globalThis.crypto.getRandomValues(getArrayU8FromWasm0(arg0, arg1));
					}, arguments);
				},
				__wbg_new_from_slice_b6858b485924da4e: function(arg0, arg1) {
					return new Float32Array(getArrayF32FromWasm0(arg0, arg1));
				},
				__wbindgen_init_externref_table: function() {
					const table = wasm.__wbindgen_externrefs;
					const offset = table.grow(4);
					table.set(0, void 0);
					table.set(offset + 0, void 0);
					table.set(offset + 1, null);
					table.set(offset + 2, true);
					table.set(offset + 3, false);
				}
			}
		};
	}
	var DFStateFinalization = typeof FinalizationRegistry === "undefined" ? {
		register: () => {},
		unregister: () => {}
	} : new FinalizationRegistry((ptr) => wasm.__wbg_dfstate_free(ptr >>> 0, 1));
	function addToExternrefTable0(obj) {
		const idx = wasm.__externref_table_alloc_command_export();
		wasm.__wbindgen_externrefs.set(idx, obj);
		return idx;
	}
	function getArrayF32FromWasm0(ptr, len) {
		ptr = ptr >>> 0;
		return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
	}
	function getArrayU8FromWasm0(ptr, len) {
		ptr = ptr >>> 0;
		return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
	}
	var cachedFloat32ArrayMemory0 = null;
	function getFloat32ArrayMemory0() {
		if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
		return cachedFloat32ArrayMemory0;
	}
	function getStringFromWasm0(ptr, len) {
		ptr = ptr >>> 0;
		return decodeText(ptr, len);
	}
	var cachedUint8ArrayMemory0 = null;
	function getUint8ArrayMemory0() {
		if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
		return cachedUint8ArrayMemory0;
	}
	function handleError(f, args) {
		try {
			return f.apply(this, args);
		} catch (e) {
			const idx = addToExternrefTable0(e);
			wasm.__wbindgen_exn_store_command_export(idx);
		}
	}
	function passArray8ToWasm0(arg, malloc) {
		const ptr = malloc(arg.length * 1, 1) >>> 0;
		getUint8ArrayMemory0().set(arg, ptr / 1);
		WASM_VECTOR_LEN = arg.length;
		return ptr;
	}
	function passArrayF32ToWasm0(arg, malloc) {
		const ptr = malloc(arg.length * 4, 4) >>> 0;
		getFloat32ArrayMemory0().set(arg, ptr / 4);
		WASM_VECTOR_LEN = arg.length;
		return ptr;
	}
	var cachedTextDecoder = new TextDecoder("utf-8", {
		ignoreBOM: true,
		fatal: true
	});
	cachedTextDecoder.decode();
	var MAX_SAFARI_DECODE_BYTES = 2146435072;
	var numBytesDecoded = 0;
	function decodeText(ptr, len) {
		numBytesDecoded += len;
		if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
			cachedTextDecoder = new TextDecoder("utf-8", {
				ignoreBOM: true,
				fatal: true
			});
			cachedTextDecoder.decode();
			numBytesDecoded = len;
		}
		return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
	}
	var WASM_VECTOR_LEN = 0, wasm;
	function __wbg_finalize_init(instance, module) {
		wasm = instance.exports;
		cachedFloat32ArrayMemory0 = null;
		cachedUint8ArrayMemory0 = null;
		wasm.__wbindgen_start();
		return wasm;
	}
	function initSync(module) {
		if (wasm !== void 0) return wasm;
		if (module !== void 0) if (Object.getPrototypeOf(module) === Object.prototype) ({module} = module);
		else console.warn("using deprecated parameters for `initSync()`; pass a single object instead");
		const imports = __wbg_get_imports();
		if (!(module instanceof WebAssembly.Module)) module = new WebAssembly.Module(module);
		return __wbg_finalize_init(new WebAssembly.Instance(module, imports), module);
	}
	//#endregion
	//#region src/float32-ring-buffer.ts
	var Float32RingBuffer = class {
		storage;
		readIndex = 0;
		writeIndex = 0;
		availableSamples = 0;
		constructor(size) {
			this.storage = new Float32Array(size);
		}
		availableRead() {
			return this.availableSamples;
		}
		availableWrite() {
			return this.storage.length - this.availableSamples;
		}
		push(source) {
			const len = source.length;
			if (len === 0) return;
			const cap = this.storage.length;
			let src = source;
			if (len > cap) {
				src = source.subarray(len - cap);
			}
			const overflow = src.length - this.availableWrite();
			if (overflow > 0) {
				this.readIndex = (this.readIndex + overflow) % cap;
				this.availableSamples -= overflow;
			}
			let remaining = src.length;
			let sourceOffset = 0;
			while (remaining > 0) {
				const chunk = Math.min(remaining, cap - this.writeIndex);
				this.storage.set(src.subarray(sourceOffset, sourceOffset + chunk), this.writeIndex);
				this.writeIndex = (this.writeIndex + chunk) % cap;
				this.availableSamples += chunk;
				remaining -= chunk;
				sourceOffset += chunk;
			}
		}
		pullInto(target) {
			if (target.length > this.availableSamples) return false;
			let remaining = target.length;
			let targetOffset = 0;
			while (remaining > 0) {
				const chunk = Math.min(remaining, this.storage.length - this.readIndex);
				target.set(this.storage.subarray(this.readIndex, this.readIndex + chunk), targetOffset);
				this.readIndex = (this.readIndex + chunk) % this.storage.length;
				this.availableSamples -= chunk;
				remaining -= chunk;
				targetOffset += chunk;
			}
			return true;
		}
		clear() {
			this.readIndex = 0;
			this.writeIndex = 0;
			this.availableSamples = 0;
		}
	};
	//#endregion
	//#region src/pause-gate.ts
	var INPUT_HISTORY_FRAMES = 4;
	var DIGITAL_SILENCE_DB = -90;
	/**
	* Attenuates the pauses of an already denoised signal, frame by frame.
	*
	* The denoiser runs at a gentle limit so speech keeps no gating artefacts; this gate removes up to
	* `extraAttenuationDb` more in pauses. Speech is detected on the denoised frames, where it stands far above the
	* residual noise whatever the noise type, and which the denoiser kept (so keystrokes and other noise bursts it removes
	* do not count). Output is delayed by `lookaheadFrames`, so the gate ramps open over those
	* frames and is fully open when the first speech frame comes out.
	*/
	var PauseGate = class {
		options;
		queue = [];
		writeIndex = 0;
		readIndex = 0;
		queued = 0;
		frameLen = 0;
		silence = new Float32Array(0);
		gainDb = 0;
		hangover = 0;
		speechRun = 0;
		floorDb;
		inputLevelsDb = new Float64Array(INPUT_HISTORY_FRAMES);
		inputHistCount = 0;
		inputHistIdx = 0;
		constructor(options) {
			this.options = options;
		}
		_ensureBuffers(len) {
			if (this.frameLen === len) return;
			this.frameLen = len;
			const cap = Math.max(1, this.options.lookaheadFrames) + 1;
			this.queue = new Array(cap);
			for (let i = 0; i < cap; i++) this.queue[i] = new Float32Array(len);
			this.silence = new Float32Array(len);
			this.writeIndex = 0;
			this.readIndex = 0;
			this.queued = 0;
		}
		/**
		* Takes one denoised frame and the input frame the denoiser was just given, and returns the gated frame from
		* `lookaheadFrames` earlier (silence at first).
		*/
		process(frame, input) {
			const { extraAttenuationDb, lookaheadFrames, hangoverFrames, releaseDbPerFrame, speechAboveFloorDb, maxSpeechAttenuationDb } = this.options;
			this._ensureBuffers(frame.length);
			const levelDb = levelOf(frame);
			this.inputLevelsDb[this.inputHistIdx] = levelOf(input);
			this.inputHistIdx = (this.inputHistIdx + 1) % INPUT_HISTORY_FRAMES;
			if (this.inputHistCount < INPUT_HISTORY_FRAMES) this.inputHistCount++;
			let maxInDb = -Infinity;
			for (let i = 0; i < this.inputHistCount; i++) {
				const v = this.inputLevelsDb[i];
				if (v > maxInDb) maxInDb = v;
			}
			const keptByDenoiser = levelDb - maxInDb > -maxSpeechAttenuationDb;
			if (levelDb > DIGITAL_SILENCE_DB) {
				this.floorDb = Math.min(levelDb, (this.floorDb ?? levelDb) + .1);
				const speech = levelDb > this.floorDb + speechAboveFloorDb && keptByDenoiser;
				this.speechRun = speech ? this.speechRun + 1 : 0;
				if (this.speechRun >= (this.options.minSpeechFrames ?? 1)) this.hangover = lookaheadFrames + hangoverFrames;
			} else this.speechRun = 0;
			const cap = this.queue.length;
			const slot = this.queue[this.writeIndex];
			for (let i = 0; i < frame.length; i++) {
				const s = frame[i];
				slot[i] = Number.isFinite(s) ? s : 0.0;
			}
			this.writeIndex = (this.writeIndex + 1) % cap;
			this.queued++;
			if (this.queued <= lookaheadFrames) {
				this.silence.fill(0);
				return this.silence;
			}
			const delayed = this.queue[this.readIndex];
			this.readIndex = (this.readIndex + 1) % cap;
			this.queued--;
			const fromDb = this.gainDb;
			if (this.hangover > 0) {
				this.hangover--;
				this.gainDb = Math.min(0, this.gainDb + extraAttenuationDb / Math.max(1, lookaheadFrames));
			} else this.gainDb = Math.max(-extraAttenuationDb, this.gainDb - releaseDbPerFrame);
			for (let i = 0; i < delayed.length; i++) {
				const db = fromDb + (this.gainDb - fromDb) * i / delayed.length;
				const y = delayed[i] * 10 ** (db / 20);
				delayed[i] = Number.isFinite(y) ? y : 0.0;
			}
			return delayed;
		}
	};
	function levelOf(frame) {
		let energy = 0;
		for (let i = 0; i < frame.length; i++) {
			const s = Number.isFinite(frame[i]) ? frame[i] : 0.0;
			energy += s * s;
		}
		return 10 * Math.log10(energy / frame.length + 1e-12);
	}
	//#endregion
	//#region src/post-gain.ts
	var DEFAULT_POST_GAIN = {
		targetDb: -23,
		maxGainDb: 15,
		minGainDb: -10,
		speechThresholdDb: -45,
		adaptDbPerFrame: .05,
		ceiling: .9
	};
	/**
	* Levels the denoised voice, frame by frame, in place of the browser's automatic gain control (which runs before the
	* denoiser and raises the noise along with the voice). The gain only moves on speech frames, and a frame whose peak
	* would exceed the ceiling is scaled down for that frame alone, so nothing clips.
	*/
	var PostGain = class {
		options;
		gainDb = 0;
		constructor(options = DEFAULT_POST_GAIN) {
			this.options = options;
		}
		get currentGainDb() {
			return this.gainDb;
		}
		process(frame) {
			const { targetDb, maxGainDb, minGainDb, speechThresholdDb, adaptDbPerFrame, ceiling } = this.options;
			let energy = 0;
			let peak = 0;
			for (const sample of frame) {
				energy += sample * sample;
				peak = Math.max(peak, Math.abs(sample));
			}
			const levelDb = 10 * Math.log10(energy / frame.length + 1e-12);
			const fromDb = this.gainDb;
			if (levelDb > speechThresholdDb) {
				const wantedDb = Math.min(maxGainDb, Math.max(minGainDb, targetDb - levelDb));
				const step = Math.max(-adaptDbPerFrame, Math.min(adaptDbPerFrame, wantedDb - this.gainDb));
				this.gainDb += step;
			}
			const limit = peak > 0 ? ceiling / peak : Infinity;
			for (let i = 0; i < frame.length; i++) {
				const gain = Math.min(10 ** ((fromDb + (this.gainDb - fromDb) * i / frame.length) / 20), limit);
				frame[i] *= gain;
			}
			return frame;
		}
	};
	//#endregion
	//#region src/load-monitor.ts
	/**
	* Tells whether a real-time loop keeps up: sums the time spent per frame over windows of `windowFrames` frames, and
	* reports once when two windows in a row exceeded `maxLoad` of real time. One slow window is a hiccup (a tab switch,
	* garbage collection); two are a machine that is too slow.
	*/
	var LoadMonitor = class {
		windowFrames;
		frameDurationMs;
		maxLoad;
		coarseTimer;
		warmupRemaining = 20;
		framesInWindow = 0;
		busyMs = 0;
		smoothedLoad = 0;
		hasWindow = false;
		overloadedWindows = 0;
		reported = false;
		constructor(windowFrames, frameDurationMs, maxLoad, coarseTimer = false) {
			this.windowFrames = coarseTimer ? Math.max(windowFrames, 400) : windowFrames;
			this.frameDurationMs = frameDurationMs;
			this.maxLoad = maxLoad;
			this.coarseTimer = coarseTimer;
		}
		/** Records one frame; returns the load of the window when this frame triggers the report, undefined otherwise. */
		record(elapsedMs) {
			if (this.warmupRemaining > 0) {
				this.warmupRemaining--;
				return;
			}
			const safeMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
			this.busyMs += safeMs;
			this.framesInWindow++;
			if (this.framesInWindow < this.windowFrames) return;
			const rawLoad = this.busyMs / (this.windowFrames * this.frameDurationMs);
			this.framesInWindow = 0;
			this.busyMs = 0;
			// Smooth coarse 1 ms Date.now() measurements to prevent boundary rounding false positives
			const load = this.coarseTimer
				? (this.hasWindow ? (this.smoothedLoad * 0.5 + rawLoad * 0.5) : rawLoad)
				: rawLoad;
			this.smoothedLoad = load;
			this.hasWindow = true;
			const requiredWindows = this.coarseTimer ? 3 : 2;
			this.overloadedWindows = load > this.maxLoad ? this.overloadedWindows + 1 : 0;
			if (this.overloadedWindows >= requiredWindows && !this.reported) {
				this.reported = true;
				return load;
			}
		}
	};
	/**
	* Collects the per-window load and the slow frames of a real-time loop, and returns a single report after
	* `reportAfterWindows` windows (then nothing). Meant for telemetry: how heavy the denoiser really is on users'
	* machines, where the overload check only says when it is too heavy.
	*/
	var LoadSampler = class {
		windowFrames;
		frameDurationMs;
		reportAfterWindows;
		slowFrameMs;
		windowLoads = [];
		framesInWindow = 0;
		busyMs = 0;
		slowFrames = 0;
		frames = 0;
		reported = false;
		constructor(windowFrames, frameDurationMs, reportAfterWindows, slowFrameMs = 3) {
			this.windowFrames = windowFrames;
			this.frameDurationMs = frameDurationMs;
			this.reportAfterWindows = reportAfterWindows;
			this.slowFrameMs = slowFrameMs;
		}
		record(elapsedMs) {
			if (this.reported) return;
			this.frames++;
			if (elapsedMs >= this.slowFrameMs) this.slowFrames++;
			this.busyMs += elapsedMs;
			this.framesInWindow++;
			if (this.framesInWindow < this.windowFrames) return;
			this.windowLoads.push(this.busyMs / (this.windowFrames * this.frameDurationMs));
			this.framesInWindow = 0;
			this.busyMs = 0;
			if (this.windowLoads.length < this.reportAfterWindows) return;
			this.reported = true;
			const sorted = [...this.windowLoads].sort((a, b) => a - b);
			const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
			return {
				windows: sorted.length,
				medianLoad: at(.5),
				p95Load: at(.95),
				maxLoad: sorted[sorted.length - 1],
				slowFrames: this.slowFrames,
				frames: this.frames
			};
		}
	};
	//#endregion
	//#region src/deepfilternet-shared.ts
	var DEEPFILTERNET_AUDIO_WORKLET_PROCESSOR_NAME = "workadventure-deepfilternet";
	/** DeepFilterNet3 runs at 48 kHz only. */
	var DEEPFILTERNET_SAMPLE_RATE = 48e3;
	//#endregion
	//#region src/deepfilternet-worklet-processor.ts
	var RING_BUFFER_CAPACITY = 4096;
	var hasHighResTimer = typeof performance !== "undefined" && typeof performance.now === "function";
	var now = hasHighResTimer ? () => performance.now() : () => Date.now();
	// df_bg.wasm exports df_create() returning a raw Box<DFState> pointer without a
	// matching df_free export (__wbg_dfstate_free expects a wasm-bindgen RefCell wrapper
	// and throws/traps on raw pointers). Cache the live DFState singleton at module scope
	// so switching channels/mics reuses it cleanly with 0 MB leaked.
	var cachedDfState = void 0;
	var cachedDfFrameSamples = 0;
	var cachedDfAttenLim = null;
	var cachedDfPoisoned = false;
	var cachedZeroFrame = new Float32Array(0);
	var DeepFilterNetProcessor = class extends AudioWorkletProcessor {
		bypassUntilReady;
		state;
		disposed = false;
		frameSamples = 0;
		frame = new Float32Array(0);
		sanitizedInput = new Float32Array(128);
		telemetry = false;
		vadOnly = false;
		nrDbSmooth = 0.0;
		speechProb = 0.0;
		statsFrameCount = 0;
		statsMsg = {
			type: "dsp_stats",
			reductionDb: 0.0,
			vadProb: 0.0,
			speechProb: 0.0,
			transientActive: false
		};
		pauseGate;
		postGain;
		loadMonitor;
		loadSampler;
		inputRing = new Float32RingBuffer(RING_BUFFER_CAPACITY);
		outputRing = new Float32RingBuffer(RING_BUFFER_CAPACITY);
		constructor(options) {
			super();
			const processorOptions = options.processorOptions;
			this.bypassUntilReady = processorOptions.bypassUntilReady;
			if (typeof processorOptions.telemetry === "boolean") this.telemetry = processorOptions.telemetry;
			if (typeof processorOptions.vadOnly === "boolean") this.vadOnly = processorOptions.vadOnly;
			this.port.onmessage = (event) => {
				const data = event && event.data;
				if (!data || typeof data !== "object") return;
				if (data.type === "dispose") {
					this.dispose();
				} else if (data.type === "params") {
					if (typeof data.telemetry === "boolean") this.telemetry = data.telemetry;
					if (typeof data.vadOnly === "boolean") this.vadOnly = data.vadOnly;
					if (typeof data.speechAttenuationDb === "number" && Number.isFinite(data.speechAttenuationDb) && this.state !== void 0 && wasm && typeof wasm.df_set_atten_lim === "function") {
						try {
							wasm.df_set_atten_lim(this.state, data.speechAttenuationDb);
							cachedDfAttenLim = data.speechAttenuationDb;
						} catch {}
					}
				}
			};
			try {
				if (sampleRate !== 48e3) throw new Error(`DeepFilterNet3 needs a ${DEEPFILTERNET_SAMPLE_RATE} Hz AudioContext, got ${sampleRate} Hz.`);
				initSync({ module: processorOptions.wasmModule });
				const attenDb = Number.isFinite(processorOptions.speechAttenuationDb) ? processorOptions.speechAttenuationDb : 100;
				if (cachedDfState !== void 0 && !cachedDfPoisoned) {
					this.state = cachedDfState;
					this.frameSamples = cachedDfFrameSamples;
					if (typeof wasm.df_set_atten_lim === "function" && cachedDfAttenLim !== attenDb) {
						try {
							wasm.df_set_atten_lim(this.state, attenDb);
							cachedDfAttenLim = attenDb;
						} catch {}
					}
					// Flush STFT overlap history with 2 silent frames so stale tail audio does not bleed across sessions
					if (cachedZeroFrame.length !== this.frameSamples) cachedZeroFrame = new Float32Array(this.frameSamples);
					for (let f = 0; f < 2; f++) df_process_frame(this.state, cachedZeroFrame);
				} else {
					this.state = df_create(new Uint8Array(processorOptions.modelBytes), attenDb);
					this.frameSamples = df_get_frame_length(this.state);
					cachedDfState = this.state;
					cachedDfFrameSamples = this.frameSamples;
					cachedDfAttenLim = attenDb;
					cachedDfPoisoned = false;
				}
				this.frame = new Float32Array(this.frameSamples);
				if (processorOptions.pauseGate) this.pauseGate = new PauseGate(processorOptions.pauseGate);
				if (processorOptions.postGain) this.postGain = new PostGain(processorOptions.postGain);
				if (processorOptions.maxLoad > 0) this.loadMonitor = new LoadMonitor(200, this.frameSamples / sampleRate * 1e3, processorOptions.maxLoad, !hasHighResTimer);
				if (processorOptions.loadReportAfterMs > 0) this.loadSampler = new LoadSampler(200, this.frameSamples / sampleRate * 1e3, Math.max(1, Math.round(processorOptions.loadReportAfterMs / 2e3)));
				const ready = {
					type: "ready",
					frameSamples: this.frameSamples
				};
				this.port.postMessage(ready);
			} catch (error) {
				this.fail(error);
			}
		}
		process(inputs, outputs) {
			if (this.disposed) return false;
			const input = inputs[0]?.[0];
			const outChs = outputs[0];
			const output = outChs?.[0];
			if (!output) return true;
			const mirrorStereo = () => {
				for (let c = 1; c < outChs.length; c++) outChs[c].set(output);
			};
			if (!input) {
				output.fill(0);
				mirrorStereo();
				return true;
			}
			if (this.state === void 0) {
				if (this.bypassUntilReady) {
					const len = Math.min(input.length, output.length);
					for (let i = 0; i < len; i++) {
						const s = input[i];
						output[i] = Number.isFinite(s) ? s : 0.0;
					}
					if (len < output.length) output.fill(0, len);
				} else output.fill(0);
				mirrorStereo();
				return true;
			}
			try {
				// Sanitize every input sample before entering inputRing/WASM so NaN/Inf can never poison DFState
				if (input.length > this.sanitizedInput.length) this.sanitizedInput = new Float32Array(input.length);
				const san = this.sanitizedInput;
				for (let i = 0; i < input.length; i++) {
					const s = input[i];
					san[i] = Number.isFinite(s) ? s : 0.0;
				}
				this.inputRing.push(san.subarray(0, input.length));
				while (this.inputRing.availableRead() >= this.frameSamples) {
					this.inputRing.pullInto(this.frame);
					const startedAt = now();
					const denoised = df_process_frame(this.state, this.frame);
					let denNonFinite = false;
					for (let i = 0; i < denoised.length; i++) {
						if (!Number.isFinite(denoised[i])) {
							denoised[i] = 0.0;
							denNonFinite = true;
						}
					}
					if (denNonFinite) cachedDfPoisoned = true;
					if (this.telemetry || this.vadOnly) {
						let inSq = 0.0;
						let outSq = 0.0;
						const fLen = this.frameSamples;
						for (let i = 0; i < fLen; i++) {
							const xi = this.frame[i];
							const yi = denoised[i];
							inSq += xi * xi;
							outSq += yi * yi;
						}
						const inRms = Math.sqrt(inSq / fLen);
						const outRms = Math.sqrt(outSq / fLen);
						if (inSq > 1e-8) {
							const drop = Math.max(0, Math.min(48, -10 * Math.log10(Math.max(1e-10, outSq) / inSq)));
							this.nrDbSmooth += (drop - this.nrDbSmooth) * 0.25;
						} else {
							this.nrDbSmooth *= 0.92;
						}
						const speechEnergy = Math.max(0, Math.min(1, (outRms - 0.002) / 0.025));
						const retention = inRms > 0.003 ? Math.max(0, Math.min(1, outRms / inRms)) : 0.0;
						const rawSpeech = Math.max(0, Math.min(1, speechEnergy * (0.4 + 0.6 * retention)));
						this.speechProb += (rawSpeech > this.speechProb ? 0.35 : 0.14) * (rawSpeech - this.speechProb);
						this.statsFrameCount++;
						// 8 frames * 10 ms = 80 ms (~12.5 Hz)
						if (this.statsFrameCount >= 8) {
							this.statsFrameCount = 0;
							const sp = Math.round(this.speechProb * 100) / 100;
							const msg = this.statsMsg;
							msg.reductionDb = Math.round(this.nrDbSmooth * 10) / 10;
							msg.vadProb = sp;
							msg.speechProb = sp;
							msg.transientActive = false;
							this.port.postMessage(msg);
						}
					} else {
						this.statsFrameCount = 0;
					}
					const gated = this.pauseGate ? this.pauseGate.process(denoised, this.frame) : denoised;
					const processed = this.postGain ? this.postGain.process(gated) : gated;
					for (let i = 0; i < processed.length; i++) {
						if (!Number.isFinite(processed[i])) processed[i] = 0.0;
					}
					this.outputRing.push(processed);
					const elapsedMs = now() - startedAt;
					const overloadLoad = this.loadMonitor?.record(elapsedMs);
					const loadReport = this.loadSampler?.record(elapsedMs);
					if (loadReport) {
						const message = {
							type: "load-report",
							...loadReport
						};
						this.port.postMessage(message);
					}
					if (overloadLoad !== void 0) {
						const overload = {
							type: "overload",
							load: overloadLoad
						};
						this.port.postMessage(overload);
					}
				}
				if (!this.outputRing.pullInto(output)) output.fill(0);
				else {
					for (let i = 0; i < output.length; i++) {
						if (!Number.isFinite(output[i])) output[i] = 0.0;
					}
				}
				mirrorStereo();
			} catch (error) {
				this.fail(error);
				if (this.bypassUntilReady) {
					const len = Math.min(input.length, output.length);
					for (let i = 0; i < len; i++) {
						const s = input[i];
						output[i] = Number.isFinite(s) ? s : 0.0;
					}
					if (len < output.length) output.fill(0, len);
				} else output.fill(0);
				mirrorStereo();
			}
			return true;
		}
		dispose() {
			this.disposed = true;
			// Do NOT call wasm.__wbg_dfstate_free on df_create()'s raw Box<DFState> pointer:
			// it throws/traps. Keep cachedDfState alive at module scope for 0 MB leak reuse.
			this.state = void 0;
			this.inputRing.clear();
			this.outputRing.clear();
		}
		fail(error) {
			this.state = void 0;
			this.inputRing.clear();
			this.outputRing.clear();
			const message = {
				type: "error",
				message: error instanceof Error ? error.message : String(error)
			};
			if (error instanceof WebAssembly.RuntimeError) cachedDfPoisoned = true;
			this.port.postMessage(message);
		}
	};
	registerProcessor(DEEPFILTERNET_AUDIO_WORKLET_PROCESSOR_NAME, DeepFilterNetProcessor);
	//#endregion
})();
