/* TinyAI Step 15/17: invisible autonomy layer.
   It never writes instructions into Terra's context. It only chooses first-person
   fragments that become the beginning of Terra's own utterance. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TinyAIAutonomy = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_SEEDS = 'data/autonomy_seeds.json';
  const DEFAULT_VOCAB = 'data/autonomy_vocab.json';
  const DEFAULT_AUTONOMY_VOCAB = {
    locations: ['garden', 'river', 'window', 'room', 'path', 'tree', 'sky', 'market', 'field', 'hill', 'door', 'corner'],
    objects: ['book', 'flower', 'cup', 'cloak', 'map', 'stone', 'letter', 'leaf', 'candle', 'ribbon'],
    sensory: ['wind', 'birds', 'footsteps', 'light', 'shadow', 'rain', 'silence', 'warmth', 'chill'],
    abstracts: ['quiet', 'peace', 'warmth', 'home', 'sleep', 'kindness', 'rest'],
    companions: ['locke', 'friend', 'someone', 'them']
  };
  const CATEGORY_ORDER = ['going_somewhere', 'doing_something', 'wanting_something', 'sensing_something', 'withdrawing', 'seeking_companions'];
  const FORBIDDEN_META = ['ai', 'model', 'system', 'prompt', 'token', 'language', 'trained'];
  const FORBIDDEN_DIRECTIVES = ['you must', 'you should', 'narrate', 'describe', 'act'];
  const POSITIVE = ['love', 'kind', 'kindness', 'hope', 'friend', 'friends', 'safe', 'thank', 'good', 'happy', 'brave', 'protect', 'trust'];
  const NEGATIVE = ['hate', 'hurt', 'afraid', 'fear', 'sad', 'cruel', 'alone', 'lost', 'angry', 'pain', 'kill', 'poison', 'control'];
  const INVALID_AUTONOMY_NOUNS = ['empire', 'empires', 'magicite', 'esper', 'espers', 'kefka', 'weapon', 'weapons'];
  const TEMPLATE_ARTIFACTS = [/\b(user|terra|model)\s*:/i, /\bthe\s+[a-z]+\s*'s\s+are\b/i, /\bi\s+cannot\s+answer\b/i, /\bi\s+do\s+not\s+know\b/i];

  const SEED_SHAPES = {
    going_somewhere: [/^i (?:walk toward|step into|find myself near|wander to)$/],
    doing_something: [/^i (?:reach for|hold|touch|pick up)$/],
    wanting_something: [/^i (?:want|wish for|long for|think of)$/],
    sensing_something: [/^i (?:hear|see|feel|smell)$/],
    withdrawing: [/^i (?:step away from|turn from|look away from|move away from)$/],
    seeking_companions: [/^i (?:look for|wait for|listen for|call for)$/]
  };

  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function collapse(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function lower(s) { return collapse(s).toLowerCase(); }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function hasTerm(text, terms) {
    const t = lower(text);
    return terms.some(function (term) {
      return new RegExp('(^|[^a-z])' + escapeRegExp(term) + '([^a-z]|$)', 'i').test(t);
    });
  }

  function hasTemplateCollision(text) {
    const t = String(text || '');
    return TEMPLATE_ARTIFACTS.some(function (re) { return re.test(t); });
  }

  function seedMatchesCategory(seed, category) {
    const s = lower(seed).replace(/[.!?]$/g, '');
    const rows = SEED_SHAPES[category] || [];
    return rows.some(function (re) { return re.test(s); });
  }

  function categoryForSeed(seed) {
    for (let i = 0; i < CATEGORY_ORDER.length; i++) {
      const cat = CATEGORY_ORDER[i];
      if (seedMatchesCategory(seed, cat)) return cat;
    }
    return null;
  }

  function normalizeVocab(vocab) {
    vocab = vocab || DEFAULT_AUTONOMY_VOCAB;
    const out = {};
    Object.keys(DEFAULT_AUTONOMY_VOCAB).forEach(function (key) {
      const rows = Array.isArray(vocab[key]) ? vocab[key] : DEFAULT_AUTONOMY_VOCAB[key];
      out[key] = rows.map(function (w) { return lower(w); }).filter(Boolean);
    });
    return out;
  }

  function validateVocab(vocab) {
    vocab = normalizeVocab(vocab);
    const errors = [];
    Object.keys(DEFAULT_AUTONOMY_VOCAB).forEach(function (key) {
      if (!Array.isArray(vocab[key]) || !vocab[key].length) errors.push(key + ' is empty');
      (vocab[key] || []).forEach(function (w) {
        if (!/^[a-z]+$/.test(w)) errors.push(key + ' has invalid noun ' + w);
        if (hasTerm(w, FORBIDDEN_META.concat(FORBIDDEN_DIRECTIVES))) errors.push(key + ' has forbidden noun ' + w);
      });
    });
    return errors;
  }

  async function loadVocab(path) {
    path = path || DEFAULT_VOCAB;
    const r = await fetch(path, { cache: 'no-store' });
    if (!r.ok) throw new Error('autonomy vocab load failed: HTTP ' + r.status);
    const vocab = normalizeVocab(await r.json());
    const errors = validateVocab(vocab);
    if (errors.length) throw new Error('invalid autonomy vocab: ' + errors.join('; '));
    return vocab;
  }

  function loadVocabSync(path) {
    path = path || DEFAULT_VOCAB;
    const fs = require('fs');
    const vocab = normalizeVocab(JSON.parse(fs.readFileSync(path, 'utf8')));
    const errors = validateVocab(vocab);
    if (errors.length) throw new Error('invalid autonomy vocab: ' + errors.join('; '));
    return vocab;
  }

  function validateSeeds(seeds) {
    const errors = [];
    Object.keys(seeds || {}).forEach(function (cat) {
      const rows = seeds[cat];
      if (!Array.isArray(rows) || rows.length === 0) errors.push(cat + ' is empty');
      if (CATEGORY_ORDER.indexOf(cat) < 0) errors.push(cat + ' is unknown');
      (rows || []).forEach(function (seed) {
        const s = lower(seed);
        if (!/^i\s+[a-z]/.test(s)) errors.push(seed + ' is not first-person present-tense');
        if (hasTerm(s, FORBIDDEN_DIRECTIVES)) errors.push(seed + ' contains directive language');
        if (hasTerm(s, FORBIDDEN_META)) errors.push(seed + ' contains meta language');
        if (/\byou\b/.test(s)) errors.push(seed + ' uses second person');
        if (/[.!?]$/.test(s)) errors.push(seed + ' should be a fragment, not a full sentence');
        if (CATEGORY_ORDER.indexOf(cat) >= 0 && !seedMatchesCategory(seed, cat)) {
          errors.push(seed + ' does not match ' + cat + ' seed grammar');
        }
      });
    });
    return errors;
  }

  async function loadSeeds(path) {
    path = path || DEFAULT_SEEDS;
    const r = await fetch(path, { cache: 'no-store' });
    if (!r.ok) throw new Error('autonomy seed load failed: HTTP ' + r.status);
    const seeds = await r.json();
    const errors = validateSeeds(seeds);
    if (errors.length) throw new Error('invalid autonomy seeds: ' + errors.join('; '));
    return seeds;
  }

  function loadSeedsSync(path) {
    path = path || DEFAULT_SEEDS;
    const fs = require('fs');
    const seeds = JSON.parse(fs.readFileSync(path, 'utf8'));
    const errors = validateSeeds(seeds);
    if (errors.length) throw new Error('invalid autonomy seeds: ' + errors.join('; '));
    return seeds;
  }

  function isSilentInput(text) {
    const t = lower(text);
    if (!t) return true;
    if (/^[.。…!?\-_,;:]+$/.test(t)) return true;
    return /^(hm+|hmm+|mm+|uh+|um+|\.\.\.)$/.test(t);
  }

  function valence(text) {
    const t = lower(text);
    let score = 0;
    POSITIVE.forEach(function (w) { if (new RegExp('\\b' + escapeRegExp(w) + '\\b').test(t)) score += 0.15; });
    NEGATIVE.forEach(function (w) { if (new RegExp('\\b' + escapeRegExp(w) + '\\b').test(t)) score -= 0.18; });
    return clamp(score, -0.6, 0.6);
  }

  function moodLabel(score) {
    if (score > 0.25) return 'positive';
    if (score < -0.25) return 'negative';
    return 'neutral';
  }

  function updateMood(mood, userText, terraText) {
    mood = mood || { score: 0, label: 'neutral', interactions: 0 };
    const delta = valence(userText) + 0.5 * valence(terraText || '');
    const score = clamp(Number(mood.score || 0) * 0.85 + delta, -1, 1);
    return {
      score,
      label: moodLabel(score),
      interactions: Number(mood.interactions || 0) + 1
    };
  }

  function categoriesForMood(mood) {
    const label = typeof mood === 'string' ? mood : (mood && mood.label) || moodLabel((mood && mood.score) || 0);
    if (label === 'positive') return ['wanting_something', 'sensing_something', 'seeking_companions'];
    if (label === 'negative') return ['withdrawing', 'sensing_something', 'doing_something'];
    return ['going_somewhere', 'doing_something', 'wanting_something', 'sensing_something'];
  }

  function words(text) {
    return (String(text || '').toLowerCase().match(/[a-z0-9']+/g) || [])
      .filter(function (w) { return w && !/^[']+$/.test(w); });
  }

  function containsVocabularyTerm(text, rows) {
    const set = new Set(rows || []);
    return words(text).some(function (w) { return set.has(w); });
  }

  function allSourceNouns(vocab) {
    vocab = normalizeVocab(vocab);
    return [].concat(vocab.locations, vocab.objects, vocab.sensory, vocab.abstracts, vocab.companions);
  }

  function termsForCategory(category, vocab) {
    vocab = normalizeVocab(vocab);
    if (category === 'going_somewhere') return vocab.locations;
    if (category === 'doing_something') return vocab.objects;
    if (category === 'wanting_something') return [].concat(vocab.objects, vocab.abstracts);
    if (category === 'sensing_something') return vocab.sensory;
    if (category === 'withdrawing') return allSourceNouns(vocab);
    if (category === 'seeking_companions') return vocab.companions;
    return allSourceNouns(vocab);
  }

  function hasInvalidAutonomyNoun(text) {
    return containsVocabularyTerm(text, INVALID_AUTONOMY_NOUNS);
  }

  function scrubMeta(text) {
    const t = collapse(text);
    if (!t) return '';
    if (hasTerm(t, FORBIDDEN_META)) return '';
    if (hasTerm(t, FORBIDDEN_DIRECTIVES)) return '';
    return t;
  }

  function firstSentence(text) {
    const t = collapse(text);
    const m = t.match(/^(.+?[.!?])(?:\s|$)/);
    return m ? m[1].trim() : t;
  }

  function extractLocation(text) {
    const t = lower(text);
    const patterns = [
      /\bi\s+(?:walk|step|wander|go|move|return)\s+(?:toward|to|into|near|inside|through)\s+(?:the\s+)?([a-z][a-z ]{1,40}?)(?:[,.!?]|\s+and\b|$)/,
      /\bi\s+find\s+myself\s+near\s+(?:the\s+)?([a-z][a-z ]{1,40}?)(?:[,.!?]|\s+and\b|$)/,
      /\bi\s+(?:am|stand|sit|wait)\s+(?:in|near|beside|by|under)\s+(?:the\s+)?([a-z][a-z ]{1,40}?)(?:[,.!?]|\s+and\b|$)/
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = t.match(patterns[i]);
      if (m) return collapse(m[1].replace(/\b(i|and|then)\b.*$/g, '')).replace(/^(a|an|the)\s+/, '');
    }
    return null;
  }

  function shouldPulse(input, interactionCount, config) {
    config = config || {};
    if (isSilentInput(input)) return true;
    const every = Number(config.everyN || 3);
    if (every > 0 && interactionCount > 0 && interactionCount % every === 0) return true;
    return false;
  }

  function cleanupPunctuation(text) {
    let t = collapse(text).replace(/\s+([.,!?;:])/g, '$1');
    t = t.replace(/([([{])\s+/g, '$1').replace(/\s+([)\]}])/g, '$1');
    if (t && !/[.!?]$/.test(t)) t += '.';
    return t;
  }

  function meaningfulWords(text) {
    return words(text);
  }

  function stripSeedPrefix(response, seed) {
    const cleaned = cleanupPunctuation(response);
    const re = new RegExp('^\\s*' + escapeRegExp(cleanupPunctuation(seed).replace(/[.!?]$/g, '')) + '\\b\\s*', 'i');
    return collapse(cleaned.replace(re, '')).replace(/^[-–—:,.!?\s]+/, '');
  }

  function isEchoResponse(response, previous) {
    if (!response || !previous) return false;
    return cleanupPunctuation(response).toLowerCase() === cleanupPunctuation(previous).toLowerCase();
  }

  function validateCategoryContinuation(category, response, seed, vocab) {
    category = category || categoryForSeed(seed);
    if (!category) return { ok: true, reason: 'ok', category: null };
    vocab = normalizeVocab(vocab);
    if (!seedMatchesCategory(seed, category)) {
      return { ok: false, reason: 'seed_shape', category: category };
    }
    if (hasTemplateCollision(response)) {
      return { ok: false, reason: 'template_collision', category: category };
    }
    const remainder = stripSeedPrefix(response, seed);
    if (hasInvalidAutonomyNoun(remainder)) {
      return { ok: false, reason: 'invalid_noun', category: category, remainder: remainder };
    }
    const terms = termsForCategory(category, vocab);
    if (!containsVocabularyTerm(remainder, terms)) {
      return { ok: false, reason: 'category_mismatch', category: category, remainder: remainder };
    }
    return { ok: true, reason: 'ok', category: category, remainder: remainder };
  }

  function validateAutonomyResponse(response, seed, opts) {
    opts = opts || {};
    const cleaned = cleanupPunctuation(response);
    if (!cleaned || !scrubMeta(cleaned)) return { ok: false, response: '', reason: 'meta_or_empty' };
    if (hasTemplateCollision(cleaned)) return { ok: false, response: '', reason: 'template_collision' };
    if (isEchoResponse(cleaned, opts.lastResponse)) return { ok: false, response: '', reason: 'echo' };
    const remainder = stripSeedPrefix(cleaned, seed);
    const n = meaningfulWords(remainder).length;
    if (n < (opts.minAdditionalWords || 2)) {
      return { ok: false, response: '', reason: 'too_short', remainder: remainder, words: n };
    }
    const cat = validateCategoryContinuation(opts.category || opts.autonomyCategory, cleaned, seed, opts.vocab);
    if (!cat.ok) {
      return { ok: false, response: '', reason: cat.reason, remainder: remainder, words: n, category: cat.category };
    }
    return { ok: true, response: cleaned, reason: 'ok', remainder: remainder, words: n, category: cat.category };
  }

  function inferAutonomyCategory(text, seeds, vocab) {
    const t = lower(text).replace(/[.!?]$/g, '');
    seeds = seeds || {};
    for (let i = 0; i < CATEGORY_ORDER.length; i++) {
      const cat = CATEGORY_ORDER[i];
      const rows = seeds[cat] || [];
      for (let j = 0; j < rows.length; j++) {
        const seed = lower(rows[j]);
        if (t.indexOf(seed) === 0) {
          const v = validateCategoryContinuation(cat, text, seed, vocab);
          return v.ok ? cat : cat;
        }
      }
    }
    for (let k = 0; k < CATEGORY_ORDER.length; k++) {
      const cat2 = CATEGORY_ORDER[k];
      if (containsVocabularyTerm(t, termsForCategory(cat2, vocab))) {
        if (cat2 === 'wanting_something' && !/^i\s+(?:want|wish|long|think)\b/.test(t)) continue;
        if (cat2 === 'doing_something' && !/^i\s+(?:reach|hold|touch|pick)\b/.test(t)) continue;
        if (cat2 === 'going_somewhere' && !/^i\s+(?:walk|step|wander|find)\b/.test(t)) continue;
        if (cat2 === 'sensing_something' && !/^i\s+(?:hear|see|feel|smell)\b/.test(t)) continue;
        return cat2;
      }
    }
    return null;
  }

  function recentAutonomyCategories(history, seeds, vocab) {
    const out = [];
    (Array.isArray(history) ? history : []).forEach(function (row) {
      if (!row || row.source !== 'autonomy') return;
      const cat = row.category || row.autonomyCategory || inferAutonomyCategory(row.text || '', seeds, vocab);
      if (cat) out.push(cat);
    });
    return out.slice(-6);
  }

  function recentCategoriesFromOptions(opts, seeds, vocab) {
    opts = opts || {};
    let recent = Array.isArray(opts.recentCategories) ? opts.recentCategories.slice() : [];
    if (!recent.length) recent = recentAutonomyCategories(opts.history || [], seeds, vocab);
    if (!recent.length && opts.worldState) {
      const explicit = opts.worldState.last_category || opts.worldState.last_autonomy_category;
      if (explicit) recent.push(explicit);
      const inferred = inferAutonomyCategory(opts.worldState.last_utterance || '', seeds, vocab);
      if (inferred) recent.push(inferred);
    }
    return recent.filter(function (cat) { return CATEGORY_ORDER.indexOf(cat) >= 0; }).slice(-6);
  }

  function filterAvailable(seeds, cats) {
    return cats.filter(function (cat) { return seeds && seeds[cat] && seeds[cat].length; });
  }

  function preferCategories(seeds, preferred, fallback) {
    const p = filterAvailable(seeds, preferred);
    return p.length ? p : filterAvailable(seeds, fallback);
  }

  function routeCategoriesForContext(seeds, mood, opts) {
    opts = opts || {};
    const vocab = normalizeVocab(opts.vocab);
    const all = filterAvailable(seeds || {}, CATEGORY_ORDER);
    let cats = filterAvailable(seeds || {}, categoriesForMood(mood));
    if (!cats.length) cats = all.slice();
    const recent = recentCategoriesFromOptions(opts, seeds || {}, vocab);
    const last = recent[recent.length - 1] || '';
    const lastTwo = recent.slice(-2);

    if (last === 'doing_something') {
      cats = preferCategories(seeds, ['sensing_something'], cats);
    } else if (last === 'sensing_something') {
      cats = preferCategories(seeds, ['doing_something', 'wanting_something'], cats);
    } else if (lastTwo.indexOf('going_somewhere') >= 0) {
      cats = preferCategories(seeds, ['sensing_something', 'doing_something'], cats);
    }

    if (last === 'going_somewhere') cats = cats.filter(function (cat) { return cat !== 'going_somewhere'; });
    if (lastTwo.length === 2 && lastTwo[0] === lastTwo[1]) {
      cats = cats.filter(function (cat) { return cat !== lastTwo[1]; });
    }
    if (!cats.length) {
      cats = all.filter(function (cat) { return !(last === 'going_somewhere' && cat === 'going_somewhere'); });
    }
    if (!cats.length) cats = all.slice();
    return cats;
  }

  function chooseSeed(seeds, mood, rng, opts) {
    rng = rng || Math.random;
    opts = opts || {};
    const cats = routeCategoriesForContext(seeds || {}, mood, opts);
    const fallback = filterAvailable(seeds || {}, CATEGORY_ORDER);
    const useCats = cats.length ? cats : fallback;
    const cat = useCats[Math.floor(rng() * useCats.length) % useCats.length];
    const rows = seeds[cat] || [];
    const seed = rows[Math.floor(rng() * rows.length) % rows.length];
    return { category: cat, seed: seed };
  }

  function generatePulse(model, userText, seed, personality, reasoning, opts) {
    opts = opts || {};
    const category = opts.category || opts.autonomyCategory || categoryForSeed(seed);
    const out = model.generate(userText || '.', {
      maxNewTokens: opts.maxNewTokens || 32,
      temperature: opts.temperature === undefined ? 0.0 : opts.temperature,
      strictStop: true,
      personality: personality || null,
      prefix: seed,
      history: opts.history || [],
      contextTokenBudget: opts.contextTokenBudget || 99,
      injectHiddenContext: false
    });
    let response = firstSentence(out.response || seed);
    if (reasoning && reasoning.correctPronouns) response = reasoning.correctPronouns(response);
    response = cleanupPunctuation(scrubMeta(response));
    const validation = validateAutonomyResponse(response, seed, Object.assign({}, opts, {
      category: category,
      vocab: opts.vocab
    }));
    if (!validation.ok) return Object.assign({}, out, {
      response: '', autonomySeed: seed, suppressed: true, suppressReason: validation.reason,
      validation: validation
    });
    return Object.assign({}, out, {
      response: validation.response, autonomySeed: seed, suppressed: false, validation: validation
    });
  }

  function flattenSeeds(seeds, mood, opts) {
    opts = opts || {};
    const cats = routeCategoriesForContext(seeds || {}, mood, opts);
    const rows = [];
    cats.forEach(function (cat) { (seeds[cat] || []).forEach(function (seed) { rows.push({ category: cat, seed }); }); });
    CATEGORY_ORDER.forEach(function (cat) {
      if (cats.indexOf(cat) >= 0) return;
      (seeds[cat] || []).forEach(function (seed) { rows.push({ category: cat, seed }); });
    });
    return rows;
  }

  function generatePulseWithRetry(model, userText, seeds, mood, personality, reasoning, opts) {
    opts = opts || {};
    const maxAttempts = opts.maxAttempts || 3;
    const rng = opts.rng || Math.random;
    const vocab = normalizeVocab(opts.vocab);
    const rows = flattenSeeds(seeds || {}, mood || { label: 'neutral' }, Object.assign({}, opts, { vocab: vocab }));
    const tried = new Set();
    const failures = [];
    for (let attempt = 0; attempt < maxAttempts && tried.size < rows.length; attempt++) {
      let row = rows[Math.floor(rng() * rows.length) % rows.length];
      let guard = 0;
      while (tried.has(row.category + '|' + row.seed) && guard++ < rows.length) {
        row = rows[(rows.indexOf(row) + 1) % rows.length];
      }
      tried.add(row.category + '|' + row.seed);
      const out = generatePulse(model, userText, row.seed, personality, reasoning,
        Object.assign({}, opts, { category: row.category, vocab: vocab }));
      out.autonomyCategory = row.category;
      out.attempt = attempt + 1;
      if (!out.suppressed) return out;
      failures.push({ seed: row.seed, category: row.category, reason: out.suppressReason });
    }
    return { response: '', suppressed: true, suppressReason: 'all_attempts_failed', failures: failures };
  }

  return {
    DEFAULT_SEEDS,
    DEFAULT_VOCAB,
    DEFAULT_AUTONOMY_VOCAB,
    FORBIDDEN_META,
    FORBIDDEN_DIRECTIVES,
    validateSeeds,
    validateVocab,
    loadSeeds,
    loadSeedsSync,
    loadVocab,
    loadVocabSync,
    normalizeVocab,
    isSilentInput,
    valence,
    updateMood,
    moodLabel,
    categoriesForMood,
    routeCategoriesForContext,
    chooseSeed,
    scrubMeta,
    firstSentence,
    cleanupPunctuation,
    meaningfulWords,
    stripSeedPrefix,
    isEchoResponse,
    hasTemplateCollision,
    validateCategoryContinuation,
    validateAutonomyResponse,
    categoryForSeed,
    inferAutonomyCategory,
    recentAutonomyCategories,
    extractLocation,
    shouldPulse,
    generatePulse,
    generatePulseWithRetry
  };
}));
