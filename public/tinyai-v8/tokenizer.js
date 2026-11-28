/*
 * TinyAI - Step 7: browser/Node BPE tokenizer.
 *
 * Mirrors tokenizer.py exactly for runtime encoding/decoding:
 *   - User: and Model: are matched atomically before word splitting.
 *   - One following space after a dialogue tag is absorbed, just like Python.
 *   - Words split into alphanumeric runs plus standalone punctuation . ? , - :
 *   - The first piece of each word gets WORD_MARK '_' only.
 *   - BPE applies the lowest-rank merge repeatedly until no merge applies.
 *   - decode joins token strings, re-attaches '_' before speaker tags, replaces
 *     '_' with spaces, and trims the result.
 *
 * Pure vanilla JavaScript. No npm dependencies. Works in:
 *   - Node.js:    const { Tokenizer } = require('./tokenizer.js')
 *                 const tk = Tokenizer.load('data/artifacts/tokenizer.json')
 *   - Browser:    const tk = await TinyAITokenizer.Tokenizer.load('tokenizer.json')
 */

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.TinyAITokenizer = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PAD = '<pad>';
  const UNK = '<unk>';
  const BOS = '<bos>';
  const EOS = '<eos>';
  const USER_TAG = 'User:';
  const MODEL_TAG = 'Model:';
  const WORD_MARK = '_';
  const PUNCT = new Set(['.', '?', ',', '-', ':']);
  const PAIR_SEP = '\u0000';

  function pairKey(a, b) {
    return a + PAIR_SEP + b;
  }

  function splitWord(word) {
    // Equivalent to tokenizer.py split_word(word).
    const pieces = [];
    let run = '';
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      if (PUNCT.has(ch)) {
        if (run.length) {
          pieces.push(run);
          run = '';
        }
        pieces.push(ch);
      } else {
        run += ch;
      }
    }
    if (run.length) pieces.push(run);
    if (!pieces.length) return [];
    pieces[0] = WORD_MARK + pieces[0];
    return pieces;
  }

  function pretokenize(text) {
    // Equivalent to tokenizer.py pretokenize(text). Returns [kind, token] pairs.
    const out = [];
    let i = 0;
    const n = text.length;
    let buf = '';

    function flush() {
      if (!buf.length) return;
      const words = buf.split(' ');
      for (let wi = 0; wi < words.length; wi++) {
        const w = words[wi];
        if (!w) continue;
        const pieces = splitWord(w);
        for (let pi = 0; pi < pieces.length; pi++) {
          out.push(['word', pieces[pi]]);
        }
      }
    }

    while (i < n) {
      let hit = null;
      if (text.startsWith(USER_TAG, i)) hit = USER_TAG;
      else if (text.startsWith(MODEL_TAG, i)) hit = MODEL_TAG;

      if (hit !== null) {
        flush();
        buf = '';
        out.push(['special', hit]);
        i += hit.length;
        // A single space after a tag is absorbed by the next word's '_'.
        if (i < n && text[i] === ' ') i += 1;
      } else {
        buf += text[i];
        i += 1;
      }
    }
    flush();
    return out;
  }

  function normalizeEncodeOptions(opts) {
    // Supports JS style {addBos, addEos} and Python-ish {add_bos, add_eos}.
    opts = opts || {};
    return {
      addBos: Boolean(opts.addBos || opts.add_bos),
      addEos: Boolean(opts.addEos || opts.add_eos),
      typed: Boolean(opts.typed)
    };
  }

  class Tokenizer {
    constructor(model) {
      this.model = model;
      this.vocab = model.vocab;
      this.ids = Object.create(null);
      for (let i = 0; i < this.vocab.length; i++) this.ids[this.vocab[i]] = i;

      this.ranks = new Map();
      const merges = model.merges || [];
      for (let i = 0; i < merges.length; i++) {
        this.ranks.set(pairKey(merges[i][0], merges[i][1]), i);
      }

      this.specials = new Set(model.specials || []);
      this.padId = this.ids[PAD];
      this.unkId = this.ids[UNK];
      this.bosId = this.ids[BOS];
      this.eosId = this.ids[EOS];

      // Python-compatible aliases for test/debug convenience.
      this.pad_id = this.padId;
      this.unk_id = this.unkId;
      this.bos_id = this.bosId;
      this.eos_id = this.eosId;
    }

    static fromJSON(modelOrText) {
      const model = (typeof modelOrText === 'string') ? JSON.parse(modelOrText) : modelOrText;
      return new Tokenizer(model);
    }

    static load(pathOrUrl) {
      // Node path load when fs is available; browser URL load otherwise.
      const p = pathOrUrl || 'data/artifacts/tokenizer.json';
      if (typeof require === 'function') {
        try {
          const fs = require('fs');
          const text = fs.readFileSync(p, 'utf8');
          return Tokenizer.fromJSON(text);
        } catch (err) {
          // In a bundled/browser-like environment require may exist but fs may not.
          if (typeof fetch !== 'function') throw err;
        }
      }
      if (typeof fetch === 'function') {
        return fetch(p).then(function (r) {
          if (!r.ok) throw new Error('failed to load tokenizer: ' + p + ' HTTP ' + r.status);
          return r.json();
        }).then(function (json) { return new Tokenizer(json); });
      }
      throw new Error('Tokenizer.load needs Node fs or browser fetch');
    }

    _bpe(word) {
      // Equivalent to tokenizer.py Tokenizer._bpe(word).
      const syms = [];
      for (let i = 0; i < word.length; i++) syms.push(word[i]);
      if (syms.length < 2) return syms;

      while (true) {
        let best = -1;
        let bestRank = null;
        for (let i = 0; i < syms.length - 1; i++) {
          const r = this.ranks.get(pairKey(syms[i], syms[i + 1]));
          if (r !== undefined && (bestRank === null || r < bestRank)) {
            bestRank = r;
            best = i;
          }
        }
        if (best < 0) return syms;
        syms.splice(best, 2, syms[best] + syms[best + 1]);
        if (syms.length === 1) return syms;
      }
    }

    encode(text, opts) {
      const o = normalizeEncodeOptions(opts);
      const out = [];
      if (o.addBos) out.push(this.bosId);
      const parts = pretokenize(text);
      for (let i = 0; i < parts.length; i++) {
        const kind = parts[i][0];
        const tok = parts[i][1];
        if (kind === 'special') {
          out.push(this.ids[tok]);
        } else {
          const pieces = this._bpe(tok);
          for (let j = 0; j < pieces.length; j++) {
            const id = this.ids[pieces[j]];
            out.push(id === undefined ? this.unkId : id);
          }
        }
      }
      if (o.addEos) out.push(this.eosId);
      return o.typed ? Int32Array.from(out) : out;
    }

    decode(ids, opts) {
      opts = opts || {};
      const skipSpecial = (opts.skipSpecial !== undefined) ? Boolean(opts.skipSpecial)
        : (opts.skip_special !== undefined) ? Boolean(opts.skip_special)
          : true;
      const parts = [];
      for (let k = 0; k < ids.length; k++) {
        const id = Number(ids[k]);
        if (id < 0 || id >= this.vocab.length || !Number.isInteger(id)) {
          throw new RangeError('token id out of range: ' + ids[k]);
        }
        let t = this.vocab[id];
        if ((t === PAD || t === BOS || t === EOS) && skipSpecial) continue;
        // Speaker tags carry no word mark in the vocab. Re-attach one so multi-turn
        // records decode as 'hi. Model:' rather than 'hi.Model:'.
        if (t === USER_TAG || t === MODEL_TAG) t = WORD_MARK + t;
        parts.push(t);
      }
      return parts.join('').split(WORD_MARK).join(' ').trim();
    }

    tokens(text) {
      const ids = this.encode(text);
      const toks = [];
      for (let i = 0; i < ids.length; i++) toks.push(this.vocab[ids[i]]);
      return toks;
    }

    get length() {
      return this.vocab.length;
    }
  }

  return {
    Tokenizer,
    splitWord,
    pretokenize,
    constants: { PAD, UNK, BOS, EOS, USER_TAG, MODEL_TAG, WORD_MARK }
  };
}));
