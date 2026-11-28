/*
 * TinyAI - Step 8: JavaScript transformer inference runtime.
 *
 * Loads the Step 6 export:
 *   data/artifacts/model.bin   contiguous int8/f32 tensor payload
 *   data/artifacts/model.json  architecture, tensor offsets, quantization scales
 *   data/artifacts/tokenizer.json via tokenizer.js
 *
 * Runtime features:
 *   - Dequantizes int8 tensors with W = q * scale into Float32Array weights.
 *   - Executes the same Pre-LN causal transformer as model.py.
 *   - Uses tied token embedding / LM head (wte).
 *   - Supports greedy decoding, temperature sampling, and top-k filtering.
 *   - Strict stop logic prevents runaway multi-turn transcripts.
 *
 * Pure vanilla JS. No npm dependencies. Works in Node.js and browser.
 */

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require('./tokenizer.js'));
  } else {
    root.TinyAIInference = factory(root.TinyAITokenizer);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TokenizerModule) {
  'use strict';

  const DEFAULT_JSON = 'data/artifacts/model.json';
  const DEFAULT_BIN = 'data/artifacts/model.bin';
  const DEFAULT_TOKENIZER = 'data/artifacts/tokenizer.json';
  const F = Math.fround;
  const GELU_K = F(Math.sqrt(2.0 / Math.PI));

  function hasNodeFs() {
    if (typeof require !== 'function') return false;
    try { require('fs'); return true; } catch (err) { return false; }
  }

  function readTextSync(path) {
    const fs = require('fs');
    return fs.readFileSync(path, 'utf8');
  }

  function readBinarySync(path) {
    const fs = require('fs');
    const b = fs.readFileSync(path);
    // Slice because Node Buffers often share a larger backing ArrayBuffer.
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  }

  async function readTextAsync(url) {
    if (hasNodeFs()) return readTextSync(url);
    const r = await fetch(url);
    if (!r.ok) throw new Error('failed to load ' + url + ': HTTP ' + r.status);
    return await r.text();
  }

  async function readBinaryAsync(url) {
    if (hasNodeFs()) return readBinarySync(url);
    const r = await fetch(url);
    if (!r.ok) throw new Error('failed to load ' + url + ': HTTP ' + r.status);
    return await r.arrayBuffer();
  }

  function sha256HexSync(bytes) {
    if (typeof require !== 'function') return null;
    const crypto = require('crypto');
    return crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  }

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || 'assertion failed');
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function argmax(xs) {
    let bi = 0;
    let bv = xs[0];
    for (let i = 1; i < xs.length; i++) {
      const v = xs[i];
      if (v > bv) { bv = v; bi = i; }
    }
    return bi;
  }

  function sampleLogits(logits, opts) {
    opts = opts || {};
    const temperature = opts.temperature === undefined ? 1.0 : Number(opts.temperature);
    const topK = opts.topK === undefined ? 0 : Number(opts.topK);
    const rng = opts.rng || (opts.seed === undefined ? Math.random : mulberry32(Number(opts.seed)));
    if (temperature <= 0 || opts.greedy) return argmax(logits);

    const V = logits.length;
    let indices;
    if (topK > 0 && topK < V) {
      indices = Array.from({ length: V }, function (_, i) { return i; });
      indices.sort(function (a, b) { return logits[b] - logits[a]; });
      indices = indices.slice(0, topK);
    } else {
      indices = Array.from({ length: V }, function (_, i) { return i; });
    }

    let maxv = -Infinity;
    for (let i = 0; i < indices.length; i++) {
      const v = logits[indices[i]] / temperature;
      if (v > maxv) maxv = v;
    }
    const probs = new Float64Array(indices.length);
    let sum = 0.0;
    for (let i = 0; i < indices.length; i++) {
      const p = Math.exp(logits[indices[i]] / temperature - maxv);
      probs[i] = p;
      sum += p;
    }
    let r = rng() * sum;
    for (let i = 0; i < indices.length; i++) {
      r -= probs[i];
      if (r <= 0) return indices[i];
    }
    return indices[indices.length - 1];
  }

  function stripUserPrefix(s) {
    let t = String(s || '').trim();
    if (t.startsWith('User:')) t = t.slice('User:'.length).trim();
    return t;
  }

  function normalizePersonality(personality) {
    if (!personality) return null;
    const name = personality.name || personality.display_name || 'terra';
    const display = personality.display_name || name;
    const tag = personality.tag || (display.split(/\s+/)[0] + ':');
    return {
      name: String(name).toLowerCase(),
      displayName: String(display),
      tag: String(tag),
      hiddenContext: personality.hidden_context || ''
    };
  }

  function formatTurn(prompt, personality) {
    // With a personality, the visible template is User: ... \nTerra:.
    // The neural model was trained on Model:, so encodeTextForModel maps the visible
    // character tag back to Model: before tokenization.
    const pinfo = normalizePersonality(personality);
    const tag = pinfo ? pinfo.tag : 'Model:';
    let p = String(prompt || '').trim();
    if (p.startsWith('User:')) {
      if (p.indexOf(tag) >= 0 || p.indexOf('Model:') >= 0) return p;
      return p + '\n' + tag;
    }
    p = stripUserPrefix(p);
    return 'User: ' + p + '\n' + tag;
  }

  function normalizeHistoryRole(role) {
    role = String(role || '').toLowerCase();
    if (role === 'model' || role === 'terra') return 'terra';
    return role === 'user' ? 'user' : role;
  }

  function formatHistoryLine(entry, personality) {
    const pinfo = normalizePersonality(personality);
    const role = normalizeHistoryRole(entry && entry.role);
    const text = String(entry && entry.text || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    if (role === 'user') return 'User: ' + stripUserPrefix(text);
    if (role === 'terra') return (pinfo ? pinfo.tag : 'Model:') + ' ' + text;
    return '';
  }

  function tokenCountForText(tokenizer, text, personality, opts) {
    return 1 + tokenizer.encode(encodeTextForModel(text, personality, opts)).length;
  }

  function buildMemoryDisplay(prompt, personality, history, tokenizer, opts) {
    opts = opts || {};
    const budget = Math.min(Number(opts.contextTokenBudget || 99), 99);
    const current = formatTurn(prompt, personality);
    const entries = (Array.isArray(history) ? history : []).slice(-12);
    let lines = entries.map(function (e) { return formatHistoryLine(e, personality); }).filter(Boolean);
    lines.push(current);
    if (opts.prefix) lines[lines.length - 1] = lines[lines.length - 1] + ' ' + String(opts.prefix).trim();
    while (lines.length > 1 && tokenCountForText(tokenizer, lines.join('\n'), personality, opts) >= budget) {
      lines.shift();
    }
    // If the current turn itself is too long, keep the normal assertion path honest;
    // chat input is capped, so this should not happen in the browser.
    return {
      display: lines.join('\n'),
      usedHistoryLines: lines.slice(0, -1),
      tokenBudget: budget
    };
  }

  function encodeTextForModel(text, personality, opts) {
    // tokenizer.py splits only on literal spaces and the corpus flattens dialogue
    // records with spaces. Normalize turn-template newlines before tokenization.
    const pinfo = normalizePersonality(personality);
    opts = opts || {};
    let s = String(text);
    if (pinfo) {
      // Preserve learned dialogue behavior: Terra: is the visible role, Model: is the
      // trained token seen by the transformer. Hidden context is opt-in because the
      // tiny model is sensitive to unfamiliar prefixes.
      s = s.split(pinfo.tag).join('Model:');
      if (opts.injectHiddenContext && pinfo.hiddenContext) {
        s = pinfo.hiddenContext + ' ' + s;
      }
    }
    return s.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function cleanResponse(text, personality) {
    let s = String(text || '');
    const pinfo = normalizePersonality(personality);
    const nl = s.indexOf('\n');
    if (nl >= 0) s = s.slice(0, nl);
    const tags = ['User:', 'Model:'];
    if (pinfo) tags.push(pinfo.tag, pinfo.tag.toLowerCase());
    let cut = -1;
    for (let i = 0; i < tags.length; i++) {
      const j = s.indexOf(tags[i]);
      if (j >= 0 && (cut < 0 || j < cut)) cut = j;
    }
    if (cut >= 0) s = s.slice(0, cut);
    return s.trim();
  }

  function normalizedWords(text) {
    return String(text || '').toLowerCase().match(/[a-z']+/g) || [];
  }

  function hasWord(text, rows) {
    const set = new Set(rows || []);
    return normalizedWords(text).some(function (w) { return set.has(w); });
  }

  function userMentionsAttractorSubject(userText, subject) {
    const words = {
      flower: ['flower', 'flowers', 'bloom', 'blooms', 'blooming', 'petal', 'petals', 'garden', 'gardens'],
      window: ['window', 'windows'],
      book: ['book', 'books', 'page', 'pages', 'read', 'reading']
    };
    return hasWord(userText, words[subject] || [subject]);
  }

  function detectAttractorResponse(response, userText, opts) {
    opts = opts || {};
    const r = String(response || '').trim();
    const low = r.toLowerCase();
    if (!r) return { attractor: true, reason: 'empty' };
    if (opts.lastResponse && cleanResponse(r).toLowerCase() === cleanResponse(opts.lastResponse).toLowerCase()) {
      return { attractor: true, reason: 'duplicate_echo' };
    }
    if (/\bi\s+do\s+not\s+know\b/.test(low)) return { attractor: true, reason: 'reasoning_leak_unknown' };
    if (/\bi\s+cannot\s+answer(?:\s+that)?\b/.test(low)) return { attractor: true, reason: 'reasoning_leak_cannot_answer' };
    if (/\b(?:the|a)\s+flower\b/.test(low) && !userMentionsAttractorSubject(userText, 'flower')) {
      return { attractor: true, reason: 'unrequested_flower' };
    }
    const m = low.match(/\bi\s+(?:will\s+carry|hold)\s+(?:the|a)\s+(flower|window|book)\b/);
    if (m && !userMentionsAttractorSubject(userText, m[1])) {
      return { attractor: true, reason: 'unrequested_carry_hold_' + m[1] };
    }
    return { attractor: false, reason: 'ok' };
  }

  function retrySeed(opts, attempt) {
    if (opts && opts.seed !== undefined) return (Number(opts.seed) || 0) + attempt * 7919;
    return (Date.now() + Math.floor(Math.random() * 1000000) + attempt * 7919) >>> 0;
  }

  class TinyModel {
    constructor(meta, arrayBuffer, tokenizer) {
      this.meta = meta;
      this.tokenizer = tokenizer || null;
      this.cfg = meta.config;
      this.V = this.cfg.vocab_size;
      this.C = this.cfg.d_model;
      this.H = this.cfg.n_head;
      this.Hd = Math.floor(this.C / this.H);
      this.FF = this.cfg.d_ff;
      this.L = this.cfg.n_layer;
      this.blockSize = this.cfg.block_size;
      this.tensors = Object.create(null);
      this.tensorInfo = meta.tensors;
      this._loadTensors(arrayBuffer);

      // Hot tensor aliases.
      this.wte = this.tensors.wte;
      this.wpe = this.tensors.wpe;
      this.lnf_g = this.tensors['lnf.g'];
      this.lnf_b = this.tensors['lnf.b'];

      this.userId = tokenizer ? tokenizer.ids['User:'] : 4;
      this.modelId = tokenizer ? tokenizer.ids['Model:'] : 5;
      this.eosId = tokenizer ? tokenizer.eosId : 3;
    }

    static loadSync(jsonPath, binPath, tokenizerPath) {
      jsonPath = jsonPath || DEFAULT_JSON;
      binPath = binPath || DEFAULT_BIN;
      tokenizerPath = tokenizerPath || DEFAULT_TOKENIZER;
      const meta = JSON.parse(readTextSync(jsonPath));
      const bin = readBinarySync(binPath);
      if (meta.model_bin_sha256) {
        const got = sha256HexSync(bin);
        assert(got === meta.model_bin_sha256,
          'model.bin SHA-256 mismatch: expected ' + meta.model_bin_sha256 + ' got ' + got);
      }
      let tokenizer = null;
      if (TokenizerModule && TokenizerModule.Tokenizer) {
        tokenizer = TokenizerModule.Tokenizer.load(tokenizerPath);
      }
      return new TinyModel(meta, bin, tokenizer);
    }

    static async load(jsonPath, binPath, tokenizerPath) {
      jsonPath = jsonPath || DEFAULT_JSON;
      binPath = binPath || DEFAULT_BIN;
      tokenizerPath = tokenizerPath || DEFAULT_TOKENIZER;
      const meta = JSON.parse(await readTextAsync(jsonPath));
      const bin = await readBinaryAsync(binPath);
      let tokenizer = null;
      if (TokenizerModule && TokenizerModule.Tokenizer) {
        const maybe = TokenizerModule.Tokenizer.load(tokenizerPath);
        tokenizer = (maybe && typeof maybe.then === 'function') ? await maybe : maybe;
      }
      return new TinyModel(meta, bin, tokenizer);
    }

    _loadTensors(arrayBuffer) {
      const raw = new Uint8Array(arrayBuffer);
      const order = this.meta.tensor_order;
      let declared = 0;
      for (let oi = 0; oi < order.length; oi++) {
        const name = order[oi];
        const info = this.meta.tensors[name];
        const off = info.offset | 0;
        const nbytes = info.nbytes | 0;
        const shape = info.shape;
        const nelem = shape.reduce(function (a, b) { return a * b; }, 1);
        declared += nbytes;
        assert(off >= 0 && off + nbytes <= raw.byteLength, 'tensor out of range: ' + name);

        if (info.dtype === 'int8') {
          assert(nbytes === nelem, 'bad int8 span for ' + name);
          const q = new Int8Array(arrayBuffer, off, nbytes);
          const out = new Float32Array(nelem);
          const scale = Number(info.scale);
          for (let i = 0; i < nelem; i++) out[i] = F(q[i] * scale);
          this.tensors[name] = out;
        } else if (info.dtype === 'float32') {
          assert(nbytes === nelem * 4, 'bad float32 span for ' + name);
          // Offsets are 4-byte aligned in export.py, but copy to own storage anyway.
          const view = new DataView(arrayBuffer, off, nbytes);
          const out = new Float32Array(nelem);
          for (let i = 0; i < nelem; i++) out[i] = view.getFloat32(i * 4, true);
          this.tensors[name] = out;
        } else {
          throw new Error('unsupported dtype for ' + name + ': ' + info.dtype);
        }
      }
      assert(declared === raw.byteLength, 'declared tensor bytes != model.bin length');
    }

    _layerNorm(x, gamma, beta, rows, cols) {
      const out = new Float32Array(rows * cols);
      for (let r = 0; r < rows; r++) {
        const base = r * cols;
        let sum = F(0.0);
        for (let c = 0; c < cols; c++) sum = F(sum + x[base + c]);
        const mu = F(sum / cols);
        let vsum = F(0.0);
        for (let c = 0; c < cols; c++) {
          const d = F(x[base + c] - mu);
          vsum = F(vsum + F(d * d));
        }
        const variance = F(vsum / cols);
        const inv = F(1.0 / Math.sqrt(F(variance + 1e-5)));
        for (let c = 0; c < cols; c++) {
          const xhat = F(F(x[base + c] - mu) * inv);
          out[base + c] = F(F(xhat * gamma[c]) + beta[c]);
        }
      }
      return out;
    }

    _matmulBias(a, rows, kdim, w, cols, b) {
      // a: (rows, kdim), w: (kdim, cols), b: (cols) or null -> (rows, cols)
      const out = new Float32Array(rows * cols);
      for (let r = 0; r < rows; r++) {
        const abase = r * kdim;
        const obase = r * cols;
        for (let j = 0; j < cols; j++) {
          let sum = b ? b[j] : F(0.0);
          for (let k = 0; k < kdim; k++) {
            sum = F(sum + F(a[abase + k] * w[k * cols + j]));
          }
          out[obase + j] = sum;
        }
      }
      return out;
    }

    _geluInPlace(x) {
      for (let i = 0; i < x.length; i++) {
        const v = x[i];
        const v2 = F(v * v);
        const v3 = F(v2 * v);
        const inner = F(GELU_K * F(v + F(0.044715 * v3)));
        const t = F(Math.tanh(inner));
        x[i] = F(F(0.5 * v) * F(1.0 + t));
      }
      return x;
    }

    _attention(h, layerPrefix, T) {
      const C = this.C, H = this.H, Hd = this.Hd;
      const attnW = this.tensors[layerPrefix + '.attn.w'];
      const attnB = this.tensors[layerPrefix + '.attn.b'];
      const projW = this.tensors[layerPrefix + '.proj.w'];
      const projB = this.tensors[layerPrefix + '.proj.b'];
      const qkv = this._matmulBias(h, T, C, attnW, 3 * C, attnB); // (T, 3C)
      const y = new Float32Array(T * C);
      const scores = new Float32Array(T);
      const probs = new Float32Array(T);
      const scale = F(1.0 / Math.sqrt(Hd));

      for (let head = 0; head < H; head++) {
        const hOff = head * Hd;
        for (let tq = 0; tq < T; tq++) {
          // q[tq, head] dot k[tk, head], tk <= tq
          let maxScore = -Infinity;
          for (let tk = 0; tk <= tq; tk++) {
            let dot = F(0.0);
            const qbase = tq * 3 * C + hOff;
            const kbase = tk * 3 * C + C + hOff;
            for (let d = 0; d < Hd; d++) {
              dot = F(dot + F(qkv[qbase + d] * qkv[kbase + d]));
            }
            const s = F(dot * scale);
            scores[tk] = s;
            if (s > maxScore) maxScore = s;
          }
          let denom = F(0.0);
          for (let tk = 0; tk <= tq; tk++) {
            const e = F(Math.exp(F(scores[tk] - maxScore)));
            probs[tk] = e;
            denom = F(denom + e);
          }
          for (let d = 0; d < Hd; d++) {
            let acc = F(0.0);
            for (let tk = 0; tk <= tq; tk++) {
              const p = F(probs[tk] / denom);
              const vbase = tk * 3 * C + 2 * C + hOff;
              acc = F(acc + F(p * qkv[vbase + d]));
            }
            y[tq * C + hOff + d] = acc;
          }
        }
      }
      return this._matmulBias(y, T, C, projW, C, projB); // (T, C)
    }

    _hidden(inputIds) {
      const ids = Array.from(inputIds, Number);
      const T = ids.length;
      const C = this.C;
      assert(T > 0, 'inputIds must be non-empty');
      assert(T <= this.blockSize, 'sequence length ' + T + ' exceeds block_size ' + this.blockSize);
      const x = new Float32Array(T * C);
      for (let t = 0; t < T; t++) {
        const id = ids[t] | 0;
        assert(id >= 0 && id < this.V, 'token id out of range: ' + id);
        const wteBase = id * C;
        const wpeBase = t * C;
        const outBase = t * C;
        for (let c = 0; c < C; c++) {
          x[outBase + c] = F(this.wte[wteBase + c] + this.wpe[wpeBase + c]);
        }
      }

      let cur = x;
      for (let li = 0; li < this.L; li++) {
        const p = 'h' + li;
        const ln1 = this._layerNorm(cur, this.tensors[p + '.ln1.g'], this.tensors[p + '.ln1.b'], T, C);
        const att = this._attention(ln1, p, T);
        for (let i = 0; i < cur.length; i++) cur[i] = F(cur[i] + att[i]);

        const ln2 = this._layerNorm(cur, this.tensors[p + '.ln2.g'], this.tensors[p + '.ln2.b'], T, C);
        let h = this._matmulBias(ln2, T, C, this.tensors[p + '.fc.w'], this.FF, this.tensors[p + '.fc.b']);
        h = this._geluInPlace(h);
        h = this._matmulBias(h, T, this.FF, this.tensors[p + '.fcp.w'], C, this.tensors[p + '.fcp.b']);
        for (let i = 0; i < cur.length; i++) cur[i] = F(cur[i] + h[i]);
      }
      return this._layerNorm(cur, this.lnf_g, this.lnf_b, T, C);
    }

    _projectAll(hidden, T) {
      const C = this.C, V = this.V;
      const logits = new Float32Array(T * V);
      for (let t = 0; t < T; t++) {
        const hbase = t * C;
        const obase = t * V;
        for (let v = 0; v < V; v++) {
          let sum = F(0.0);
          const wbase = v * C;
          for (let c = 0; c < C; c++) {
            sum = F(sum + F(hidden[hbase + c] * this.wte[wbase + c]));
          }
          logits[obase + v] = sum;
        }
      }
      return logits;
    }

    _projectLast(hidden, T) {
      const C = this.C, V = this.V;
      const logits = new Float32Array(V);
      const hbase = (T - 1) * C;
      for (let v = 0; v < V; v++) {
        let sum = F(0.0);
        const wbase = v * C;
        for (let c = 0; c < C; c++) {
          sum = F(sum + F(hidden[hbase + c] * this.wte[wbase + c]));
        }
        logits[v] = sum;
      }
      return logits;
    }

    forward(inputIds, opts) {
      opts = opts || {};
      const T = inputIds.length;
      const h = this._hidden(inputIds);
      if (opts.lastOnly) return this._projectLast(h, T);
      return this._projectAll(h, T);
    }

    nextLogits(inputIds) {
      return this.forward(inputIds, { lastOnly: true });
    }

    encodeContext(prompt, opts) {
      opts = opts || {};
      assert(this.tokenizer, 'encodeContext requires tokenizer.json to be loaded');
      const personality = opts.personality || null;
      const prefix = String(opts.prefix || '').trim();
      const built = buildMemoryDisplay(prompt, personality, opts.history || [], this.tokenizer,
        Object.assign({}, opts, { prefix }));
      const display = built.display;
      const encodedText = encodeTextForModel(display, personality, opts);
      const ids = [this.tokenizer.bosId].concat(this.tokenizer.encode(encodedText));
      assert(ids.length < 100 || !opts.contextTokenBudget, 'memory prompt exceeds 100-token budget');
      assert(ids.length <= this.blockSize, 'prompt exceeds context window');
      return {
        displayText: display,
        encodedText,
        ids,
        personality: normalizePersonality(personality),
        prefix,
        usedHistoryLines: built.usedHistoryLines,
        tokenBudget: built.tokenBudget
      };
    }

    generate(prompt, opts) {
      opts = opts || {};
      assert(this.tokenizer, 'generate requires tokenizer.json to be loaded');
      const maxNewTokens = opts.maxNewTokens === undefined ? 64 : opts.maxNewTokens;
      const temperature = opts.temperature === undefined ? 0.0 : opts.temperature;
      const topK = opts.topK === undefined ? 0 : opts.topK;
      const strictStop = opts.strictStop === undefined ? true : Boolean(opts.strictStop);
      const context = this.encodeContext(prompt, opts);
      const ids = context.ids.slice();
      const generated = [];
      const rng = opts.rng || (opts.seed === undefined ? Math.random : mulberry32(Number(opts.seed)));
      let stopReason = 'max_new_tokens';

      for (let step = 0; step < maxNewTokens; step++) {
        const window = ids.slice(Math.max(0, ids.length - this.blockSize));
        const logits = this.nextLogits(window);
        const nid = sampleLogits(logits, {
          greedy: temperature <= 0 || opts.greedy === true,
          temperature,
          topK,
          rng
        });

        if (nid === this.eosId) { stopReason = 'eos'; break; }
        if (strictStop && (nid === this.userId || nid === this.modelId)) {
          stopReason = (nid === this.userId) ? 'user_tag' : 'model_tag';
          break;
        }

        ids.push(nid);
        generated.push(nid);
        const partial = this.tokenizer.decode(generated);
        if (strictStop && partial.indexOf('\n') >= 0) { stopReason = 'newline'; break; }
        const charTag = context.personality ? context.personality.tag : null;
        const charTagLower = charTag ? charTag.toLowerCase() : null;
        if (strictStop && (partial.indexOf('User:') >= 0 || partial.indexOf('Model:') >= 0 ||
            (charTag && partial.indexOf(charTag) >= 0) ||
            (charTagLower && partial.toLowerCase().indexOf(charTagLower) >= 0))) {
          stopReason = 'turn_boundary';
          break;
        }
      }

      const raw = this.tokenizer.decode(generated);
      const combinedRaw = context.prefix ? (context.prefix + (raw ? ' ' + raw : '')) : raw;
      const response = cleanResponse(combinedRaw, opts.personality || null);
      return {
        prompt: String(prompt || ''),
        contextText: context.displayText,
        encodedText: context.encodedText,
        inputIds: context.ids,
        generatedIds: generated,
        prefix: context.prefix,
        response,
        rawResponse: raw,
        combinedRawResponse: combinedRaw,
        fullText: this.tokenizer.decode(context.ids.concat(generated)),
        stopReason
      };
    }

    generateWithAttractorRetry(prompt, opts) {
      opts = opts || {};
      const maxRetries = opts.maxAttractorRetries === undefined ? 3 : Number(opts.maxAttractorRetries);
      const attempts = [];
      let lastOut = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const genOpts = Object.assign({}, opts);
        if (attempt > 0) {
          genOpts.temperature = opts.retryTemperature === undefined ? 0.9 : Number(opts.retryTemperature);
          genOpts.greedy = false;
          genOpts.seed = retrySeed(opts, attempt);
        }
        const out = this.generate(prompt, genOpts);
        lastOut = out;
        const detection = detectAttractorResponse(out.response, prompt, { lastResponse: opts.lastResponse });
        attempts.push({ attempt: attempt + 1, response: out.response, reason: detection.reason });
        if (!detection.attractor) {
          out.attractor = { suppressed: false, retries: attempt, attempts, reason: 'ok' };
          return out;
        }
      }
      lastOut = lastOut || { prompt: String(prompt || ''), response: '', stopReason: 'not_run' };
      lastOut.response = '';
      lastOut.attractor = {
        suppressed: true,
        retries: maxRetries,
        attempts,
        reason: 'all_attempts_attractor'
      };
      lastOut.suppressed = true;
      lastOut.suppressReason = 'attractor';
      return lastOut;
    }
  }

  return {
    TinyModel,
    argmax,
    sampleLogits,
    formatTurn,
    encodeTextForModel,
    cleanResponse,
    normalizePersonality,
    formatHistoryLine,
    buildMemoryDisplay,
    userMentionsAttractorSubject,
    detectAttractorResponse
  };
}));
