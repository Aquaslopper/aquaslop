/* TinyAI Step 13: browser/Node symbolic reasoning engine.
   Pure vanilla JavaScript, zero runtime dependencies in the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TinyAIReasoning = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_KNOWLEDGE = 'data/artifacts/knowledge.json';
  const DEFAULT_PERSONALITY = 'data/personality.json';
  const STOP_WORDS = new Set([
    'a', 'an', 'the', 'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were',
    'am', 'be', 'been', 'being', 'do', 'does', 'did', 'can', 'could', 'should',
    'would', 'will', 'shall', 'of', 'to', 'for', 'with', 'and', 'or', 'in', 'on',
    'at', 'by', 'from', 'about', 'there', 'please', 'tell', 'me'
  ]);
  const LOCATION_WORDS = new Set([
    'city', 'kingdom', 'capital', 'realm', 'land', 'continent', 'tower', 'world',
    'castle', 'room', 'house', 'field', 'market', 'road', 'river', 'park', 'school',
    'mine', 'mines', 'desert', 'north', 'south', 'east', 'west', 'inside', 'outside',
    'under', 'beside', 'near', 'behind'
  ]);

  function collapse(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function normalize(s) {
    s = collapse(s).toLowerCase();
    if (s.indexOf('user:') === 0) s = collapse(s.slice(5));
    if (s.indexOf('model:') >= 0) s = collapse(s.split('model:')[0]);
    s = s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    s = s.replace(/[?!]+$/g, '').replace(/[.]+$/g, '');
    s = s.replace(/[^a-z0-9' ]+/g, ' ');
    return collapse(s);
  }

  function canonicalSubject(s) {
    s = normalize(s).replace(/'s\b/g, '');
    s = s.replace(/\b(located|called|named)\b/g, ' ');
    s = collapse(s);
    const words = s.split(' ').filter(Boolean);
    while (words.length && ['a', 'an', 'the', 'this', 'that', 'these', 'those', 'some'].indexOf(words[0]) >= 0) {
      words.shift();
    }
    return words.join(' ');
  }

  function contentWords(s) {
    return normalize(s).split(' ').filter(function (w) {
      return w && !STOP_WORDS.has(w) && w.length > 1;
    });
  }

  function smallTalkKind(q) {
    q = normalize(q);
    if (/^(hello|hi|hey|good morning|good evening|good afternoon)\b/.test(q)) return 'greeting';
    if (/^(goodbye|bye|see you|see you later)\b/.test(q)) return 'farewell';
    if (/^(thank you|thanks|thank you very much)\b/.test(q)) return 'thanks';
    if (/^(nice to meet you|that is kind|that's kind|you are kind|youre kind)\b/.test(q)) return 'compliment';
    if (/^(okay|ok|i see|hm+|hmm+|mm+)\b/.test(q)) return 'silence';
    if (/^how are you\b/.test(q)) return 'checkin';
    if (/^(tell me|tell me something|tell me anything|say something|share|share something|talk to me)$/.test(q)) return 'tell_share';
    if (/^(you still here|are you there|are you still there|are you still here|still with me)$/.test(q)) return 'presence';
    if (/^(what did you learn|what did you find|what did you see)\b/.test(q)) return 'learning';
    if (/^(where did you go|what were you doing|where were you)\b/.test(q)) return 'recent_activity';
    if (/^(how was it|what do you think|how do you feel about that)\b/.test(q)) return 'reflection';
    return null;
  }

  function trimActionTail(s) {
    return collapse(s.replace(/\b(form|forms|formed|happen|happens|occur|occurs|start|starts|begin|begins|work|works|made|make|created|create)$/g, ''));
  }

  function bareSubjectFromRest(rest) {
    rest = canonicalSubject(rest);
    // For yes/no questions, keep the entity head and leave the rest as modifiers.
    const words = rest.split(' ').filter(Boolean);
    if (!words.length) return '';
    return words[0];
  }

  function normalizeRole(role) {
    role = String(role || '').toLowerCase();
    if (role === 'model' || role === 'terra') return 'terra';
    return role === 'user' ? 'user' : role;
  }

  function memoryEntry(role, text, source, timestamp) {
    return {
      role: normalizeRole(role),
      text: collapse(text),
      timestamp: timestamp || (new Date()).toISOString(),
      source: source || 'reasoning'
    };
  }

  function pushMemory(history, entry, limit) {
    limit = limit || 12;
    const out = Array.isArray(history) ? history.slice() : [];
    const e = memoryEntry(entry.role, entry.text, entry.source, entry.timestamp);
    if (entry && entry.category) e.category = entry.category;
    if (entry && entry.templateKind) e.templateKind = entry.templateKind;
    if (e.role && e.text) out.push(e);
    return out.slice(Math.max(0, out.length - limit));
  }

  function lastMemoryByRole(history, role) {
    role = normalizeRole(role);
    history = Array.isArray(history) ? history : [];
    for (let i = history.length - 1; i >= 0; i--) {
      if (normalizeRole(history[i].role) === role && collapse(history[i].text)) return history[i];
    }
    return null;
  }

  function searchMemory(history, needle) {
    const q = normalize(needle);
    if (!q) return null;
    history = Array.isArray(history) ? history : [];
    for (let i = history.length - 1; i >= 0; i--) {
      const text = history[i] && history[i].text || '';
      if (normalize(text).indexOf(q) >= 0) return history[i];
    }
    return null;
  }

  function memoryTopics(history) {
    const stop = new Set(['what','when','where','who','why','how','did','you','say','ask','the','and','that','this','with','about','just','there','here','your','name','are','were','was','is','am','i','me','my','we','talk','talked']);
    const seen = new Set();
    const out = [];
    (Array.isArray(history) ? history : []).forEach(function (row) {
      contentWords(row.text || '').forEach(function (w) {
        if (!stop.has(w) && !seen.has(w)) { seen.add(w); out.push(w); }
      });
    });
    return out.slice(-6);
  }

  function cachedPdfRows(pdfCache) {
    if (!pdfCache) return [];
    if (Array.isArray(pdfCache)) return pdfCache;
    return Array.isArray(pdfCache.cached_pdfs) ? pdfCache.cached_pdfs : [];
  }

  function cacheQueryTerms(c, rawInput) {
    const stop = new Set(['what','when','where','who','why','how','did','does','do','you','read','text','pdf','say','said','about','tell','me','shared','gave','learn','find','see','is','are','was','were','the','and','that','this']);
    let text = '';
    if (c && c.subject && c.subject !== 'small_talk' && c.subject !== 'memory') text += ' ' + c.subject;
    if (c && c.normalized) text += ' ' + c.normalized;
    text += ' ' + (rawInput || '');
    const seen = new Set();
    const out = [];
    contentWords(text).forEach(function (w) {
      if (!stop.has(w) && !seen.has(w)) { seen.add(w); out.push(w); }
    });
    return out;
  }

  function searchPdfCache(pdfCache, c, rawInput) {
    const terms = cacheQueryTerms(c, rawInput);
    if (!terms.length) return null;
    let best = null;
    cachedPdfRows(pdfCache).forEach(function (pdf) {
      const topics = new Set((pdf.topics || []).map(function (w) { return normalize(w); }));
      (pdf.sentences || []).forEach(function (line) {
        const hay = normalize(line);
        let score = 0;
        terms.forEach(function (t) {
          if (hay.indexOf(t) >= 0) score += 3;
          if (topics.has(t)) score += 1;
        });
        if (score > 0 && (!best || score > best.score)) {
          best = { score: score, sentence: sentence(line), filename: pdf.filename || '', topics: pdf.topics || [] };
        }
      });
    });
    return best;
  }

  function cacheResponseVariant(answer, history) {
    answer = sentence(answer).replace(/[.!?]+$/g, '');
    const variants = [
      'i read that ' + answer + '.',
      'you shared a text about that. it said ' + answer + '.',
      'the text you gave me mentioned ' + answer + '.'
    ];
    const recent = [];
    history = Array.isArray(history) ? history : [];
    for (let i = history.length - 1; i >= 0 && recent.length < 3; i--) {
      const row = history[i] || {};
      if (row.source === 'pdf_cache') recent.push(row.text);
    }
    for (let j = 0; j < variants.length; j++) {
      if (recent.indexOf(variants[j]) < 0) return variants[j];
    }
    return recent.length ? recent[recent.length - 1] : variants[0];
  }

  function stripConversationalEdges(q) {
    q = collapse(q);
    let prev = '';
    while (q !== prev) {
      prev = q;
      q = collapse(q.replace(/^(hello|hi|hey|so|well|okay|ok|um)\b\s*/i, ''));
    }
    q = collapse(q.replace(/\b(please|thanks|thank you)\b\s*$/i, ''));
    return q;
  }

  function fuzzyTrimToQuestion(q) {
    q = stripConversationalEdges(q);
    if (!q) return q;
    const patterns = [
      /\bwhat\s+is\s+your\s+name\b/i,
      /\bwho\s+are\s+you\b/i,
      /\bwhat\s+do\s+you\s+like\b/i,
      /\bwhat\s+do\s+you\s+dislike\b/i,
      /\bwhat\s+do\s+you\s+fear\b/i,
      /\bhow\s+do\s+you\s+feel\b/i,
      /\bdo\s+you\s+remember\b/i,
      /\bdo\s+you\s+know\b/i,
      /\bhow\s+many\b/i,
      /\b(who|what|where|when|why|how)\b/i
    ];
    let best = -1;
    for (let i = 0; i < patterns.length; i++) {
      const m = q.match(patterns[i]);
      if (m && (best < 0 || m.index < best)) best = m.index;
    }
    if (best > 0) q = q.slice(best);
    return stripConversationalEdges(q);
  }

  function questionPriority(q) {
    if (/^(what is your name|what's your name|who are you|who is speaking|what do you like|what do you dislike|what do you fear|how do you feel|do you remember|what did i|what did you|what did we|what were we|what have we|do you know)\b/.test(q)) return 0;
    if (/^(who|what|where|when|why|how)\b/.test(q)) return 1;
    if (/^(is|are|was|were|am|do|does|did|can|could|should|has|have)\b/.test(q)) return 2;
    return 3;
  }

  function candidateQuestionFragments(question) {
    let raw = String(question || '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    raw = raw.replace(/^\s*User:\s*/i, '');
    raw = raw.split(/\bModel:\b/i)[0];
    raw = raw.replace(/[!?]+/g, '?');
    const rough = [raw];
    raw.split(/[?;]+/).forEach(function (part) {
      rough.push(part);
      part.split(/\s*,\s*/).forEach(function (sub) { rough.push(sub); });
    });
    const seen = new Set();
    const out = [];
    rough.forEach(function (frag) {
      let q = normalize(frag);
      q = fuzzyTrimToQuestion(q);
      if (!q || seen.has(q)) return;
      seen.add(q);
      out.push(q);
    });
    out.sort(function (a, b) { return questionPriority(a) - questionPriority(b); });
    return out;
  }

  function classifyPrepared(q) {
    if (!q) {
      return { type: null, subject: '', modifiers: [], normalized: q };
    }

    let m;
    if (/^(where are you|where am i with you|where do you stand)$/.test(q)) {
      return { type: 'world_location', subject: 'you', modifiers: [], normalized: q };
    }
    if (/^(what is around you|what's around you|what do you see around you|what surrounds you)$/.test(q)) {
      return { type: 'world_around', subject: 'you', modifiers: [], normalized: q };
    }
    if (/^(what is your name|what's your name)$/.test(q)) {
      return { type: 'identity_name', subject: 'your name', modifiers: [], normalized: q };
    }
    if (/^(who are you|who is speaking)$/.test(q)) {
      return { type: 'identity', subject: 'you', modifiers: [], normalized: q };
    }
    if (/^(what do you like|what are your likes|what is your favorite thing|what's your favorite thing)/.test(q)) {
      return { type: 'preference_like', subject: 'you', modifiers: [], normalized: q };
    }
    if (/^(what do you dislike|what do you hate|what are your dislikes)/.test(q)) {
      return { type: 'preference_dislike', subject: 'you', modifiers: [], normalized: q };
    }
    if (/^(what do you fear|what are you afraid of|what scares you)/.test(q)) {
      return { type: 'preference_fear', subject: 'you', modifiers: [], normalized: q };
    }
    if (/^(how do you feel|how are you feeling|what do you feel)/.test(q)) {
      return { type: 'feeling', subject: 'you', modifiers: [], normalized: q };
    }
    if ((m = q.match(/^(?:do|does|did)\s+you\s+know\s+(.+)$/))) {
      return { type: 'relationship', subject: canonicalSubject(m[1]), modifiers: [], normalized: q };
    }
    if (/^(what did i just ask|what did i ask|what did i just say|what did i say)$/.test(q)) {
      return { type: 'memory_last_user', subject: 'memory', modifiers: [], normalized: q };
    }
    if (/^(what did you just say|what did you say|what was your last answer)$/.test(q)) {
      return { type: 'memory_last_terra', subject: 'memory', modifiers: [], normalized: q };
    }
    if (/^(what did we talk about|what were we talking about|what have we discussed)$/.test(q)) {
      return { type: 'memory_summary', subject: 'memory', modifiers: [], normalized: q };
    }
    if ((m = q.match(/^do you remember(?: when i said| that i said| me saying)?\s+(.+)$/))) {
      return { type: 'memory_search', subject: 'memory', query: canonicalSubject(m[1]) || normalize(m[1]), modifiers: [], normalized: q };
    }
    if ((m = q.match(/^(?:what does the text say about|what did the text say about|what did you read about|what did i share about|tell me about)\s+(.+)$/))) {
      return { type: 'pdf_cache_search', subject: canonicalSubject(m[1]), modifiers: [], normalized: q };
    }
    const small = smallTalkKind(q);
    if (small) {
      return { type: 'small_talk_' + small, subject: 'small_talk', modifiers: [], normalized: q };
    }
    if ((m = q.match(/^how many\s+(.+?)(?:\s+(?:are|is|were|was)\b.*)?$/))) {
      return { type: 'how_many', subject: canonicalSubject(m[1]), modifiers: [], normalized: q };
    }
    if ((m = q.match(/^who\s+(?:is|are|was|were)\s+(.+)$/))) {
      return { type: 'who', subject: canonicalSubject(m[1]), modifiers: [], normalized: q };
    }
    if ((m = q.match(/^where\s+(?:is|are|was|were)\s+(.+)$/))) {
      return { type: 'where', subject: canonicalSubject(m[1]), modifiers: [], normalized: q };
    }
    if ((m = q.match(/^what\s+(?:is|are|was|were)\s+(.+)$/))) {
      return { type: 'what', subject: canonicalSubject(m[1]), modifiers: [], normalized: q };
    }
    if ((m = q.match(/^when\s+(?:is|are|was|were|do|does|did)\s+(.+)$/))) {
      return { type: 'when', subject: canonicalSubject(trimActionTail(m[1])), modifiers: [], normalized: q };
    }
    if ((m = q.match(/^why\s+(?:is|are|was|were|do|does|did)\s+(.+)$/))) {
      return { type: 'why', subject: canonicalSubject(m[1]), modifiers: [], normalized: q };
    }
    if ((m = q.match(/^how\s+(?:is|are|was|were|do|does|did|can|could|should)\s+(.+)$/))) {
      return { type: 'how', subject: canonicalSubject(trimActionTail(m[1])), modifiers: [], normalized: q };
    }
    if ((m = q.match(/^(is|are|was|were|am|do|does|did|can|could|should|has|have)\s+(.+)$/))) {
      const rest = canonicalSubject(m[2]);
      const subject = bareSubjectFromRest(rest);
      const mod = collapse(rest.slice(subject.length));
      return { type: 'boolean', subject, modifiers: contentWords(mod), verb: m[1], normalized: q };
    }
    return { type: null, subject: '', modifiers: [], normalized: q };
  }

  function staticClassify(question) {
    const candidates = candidateQuestionFragments(question);
    for (let i = 0; i < candidates.length; i++) {
      const c = classifyPrepared(candidates[i]);
      if (c.type) return c;
    }
    const q = candidates[0] || normalize(question);
    return classifyPrepared(q);
  }

  function sentence(s) {
    s = collapse(s);
    if (!s) return '';
    return /[.?]$/.test(s) ? s : s + '.';
  }

  function objectHasLocationWords(f) {
    const words = contentWords((f.object || '') + ' ' + (f.answer || ''));
    for (const w of words) if (LOCATION_WORDS.has(w)) return true;
    return false;
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function collectSingularSubjects(knowledge) {
    const excluded = new Set(['there', 'we', 'you', 'i', 'they', 'he', 'she', 'it']);
    const out = new Set((knowledge && knowledge.singular_subjects || []).filter(function (s) {
      return !excluded.has(canonicalSubject(s));
    }));
    const facts = knowledge && knowledge.facts || [];
    for (const f of facts) {
      if (!f || !f.subject) continue;
      if (f.kind === 'quantity') continue;
      const s = canonicalSubject(f.subject);
      if (s && !excluded.has(s) && s.split(' ').length <= 3 && !s.endsWith('s')) out.add(s);
      for (const a of (f.aliases || [])) {
        const ca = canonicalSubject(a);
        if (ca && !excluded.has(ca) && ca.split(' ').length <= 3 && !ca.endsWith('s')) out.add(ca);
      }
    }
    return Array.from(out).filter(Boolean).sort(function (a, b) { return b.length - a.length; });
  }

  function correctPronounsWithSubjects(text, subjects) {
    let out = String(text || '');
    for (const s of subjects || []) {
      if (!s) continue;
      const re = new RegExp('\\b(' + escapeRegExp(s) + ')\\s+are\\b', 'gi');
      out = out.replace(re, function (_, subj) { return subj + ' is'; });
    }
    return out;
  }

  function terraStyle(personality) {
    const style = normalize(personality && personality.speech_style || '');
    const traits = normalize((personality && personality.traits || []).join(' '));
    return /soft|empathy|kind|gentle|reflective|brave/.test(style + ' ' + traits);
  }

  function smallTalkVariants(kind, personality, worldState) {
    const terra = terraStyle(personality);
    if (kind === 'greeting') return [terra ? 'hello. it is good to see you.' : 'hello.'];
    if (kind === 'farewell') return [terra ? 'goodbye. stay safe.' : 'goodbye.'];
    if (kind === 'thanks') return ['you are welcome.'];
    if (kind === 'compliment') return ['i am glad we speak.'];
    if (kind === 'checkin') return [terra ? 'i am here. thank you for asking.' : 'i am well, thank you.'];
    if (kind === 'tell_share') return [
      'i am not sure what to say. the wind is quiet today.',
      'i was listening to the silence. it felt kind.',
      'there is a warmth in the garden. i was thinking of it.'
    ];
    if (kind === 'presence') return [
      'yes. i am here.',
      'i am here. i was quiet, that is all.',
      'i am with you.'
    ];
    if (kind === 'learning') return [
      'i learned that quiet can be kind.',
      'i saw the light change on the water.',
      'i found that some questions do not need answers.'
    ];
    if (kind === 'recent_activity') {
      const loc = worldState && worldState.current_location;
      return [loc ? 'i was near the ' + loc + '. it felt quiet.' : 'i was here. just listening.'];
    }
    if (kind === 'reflection') return [
      'it felt gentle. i am still holding it.',
      'i am not sure. it moved through me softly.',
      'i think it was good. i am not sure how to say why.'
    ];
    return [];
  }

  function recentTemplateTexts(kind, variants, history) {
    const recent = [];
    const type = 'small_talk_' + kind;
    history = Array.isArray(history) ? history : [];
    for (let i = history.length - 1; i >= 0 && recent.length < 3; i--) {
      const row = history[i] || {};
      if (row.source !== 'template') continue;
      if (row.category === type || row.templateKind === kind || variants.indexOf(row.text) >= 0) recent.push(row.text);
    }
    return recent;
  }

  function rotatedTemplate(kind, variants, history) {
    if (!variants.length) return null;
    const recent = recentTemplateTexts(kind, variants, history);
    for (let i = 0; i < variants.length; i++) {
      if (recent.indexOf(variants[i]) < 0) return variants[i];
    }
    return recent.length ? recent[recent.length - 1] : variants[0];
  }

  function smallTalkResponse(kind, personality, history, worldState) {
    return rotatedTemplate(kind, smallTalkVariants(kind, personality, worldState), history);
  }

  function sourceForType(type) {
    if (!type) return null;
    if (type.indexOf('memory_') === 0) return 'memory';
    if (type.indexOf('pdf_cache') === 0) return 'pdf_cache';
    if (type.indexOf('small_talk_') === 0) return type === 'small_talk_silence' ? 'autonomy' : 'template';
    return 'reasoning';
  }

  class ReasoningEngine {
    constructor(knowledge) {
      this.knowledge = knowledge || { facts: [], by_subject: {}, aliases: {}, stats: {} };
      this.facts = this.knowledge.facts || [];
      this.bySubject = this.knowledge.by_subject || {};
      this.aliases = this.knowledge.aliases || {};
      this.personality = this.knowledge.personality || null;
      this.singularSubjects = collectSingularSubjects(this.knowledge);
      this.subjects = Object.keys(this.bySubject).sort(function (a, b) { return b.length - a.length; });
    }

    static async load(path) {
      path = path || DEFAULT_KNOWLEDGE;
      const r = await fetch(path, { cache: 'no-store' });
      if (!r.ok) throw new Error('knowledge load failed: HTTP ' + r.status);
      return new ReasoningEngine(await r.json());
    }

    static loadSync(path) {
      path = path || DEFAULT_KNOWLEDGE;
      // Node-only helper used by tests; browser path uses fetch above.
      const fs = require('fs');
      return new ReasoningEngine(JSON.parse(fs.readFileSync(path, 'utf8')));
    }

    bestKnownSubject(rest) {
      const r = canonicalSubject(rest);
      if (!r) return '';
      for (const s of this.subjects) {
        if (r === s || r.indexOf(s + ' ') === 0) return s;
      }
      return bareSubjectFromRest(r);
    }

    classify(question) {
      const c = staticClassify(question);
      if (c.type === 'boolean' && c.normalized) {
        const rest = canonicalSubject(c.normalized.replace(/^(is|are|was|were|am|do|does|did|can|could|should|has|have)\s+/, ''));
        const subj = this.bestKnownSubject(rest);
        if (subj) {
          c.subject = subj;
          c.modifiers = contentWords(rest.slice(subj.length));
        }
      }
      if ((c.type === 'when' || c.type === 'how') && c.subject) {
        c.subject = this.bestKnownSubject(c.subject);
      }
      return c;
    }

    factIndices(subject) {
      subject = canonicalSubject(subject);
      const variants = [subject];
      if (subject.endsWith('s')) variants.push(subject.slice(0, -1));
      variants.push(this.aliases[subject]);
      const out = [];
      const seen = new Set();
      for (const v of variants) {
        if (!v) continue;
        const ids = this.bySubject[v] || [];
        for (const id of ids) if (!seen.has(id)) { out.push(id); seen.add(id); }
      }
      return out;
    }

    factsFor(subject) {
      return this.factIndices(subject).map((i) => this.facts[i]).filter(Boolean);
    }

    scoreFact(f, type, subject) {
      let score = Number(f.priority || 0);
      if (f.subject === subject) score += 20;
      if ((f.aliases || []).indexOf(subject) >= 0) score += 10;
      if (String(f.source || '').indexOf('pdfs/extracted') === 0) score += 4;
      if (f.source === 'personality') score += 8;
      if (type === 'identity') {
        if (f.kind === 'identity') score += 100;
      } else if (type === 'identity_name') {
        if (f.kind === 'identity_name') score += 100;
        if (f.kind === 'identity') score += 60;
      } else if (type === 'preference_like') {
        if (f.kind === 'preference_like') score += 100;
      } else if (type === 'preference_dislike') {
        if (f.kind === 'preference_dislike') score += 100;
      } else if (type === 'preference_fear') {
        if (f.kind === 'preference_fear') score += 100;
      } else if (type === 'feeling') {
        if (f.kind === 'feeling') score += 100;
      } else if (type === 'relationship') {
        if (f.kind === 'relationship') score += 100;
        if (f.kind === 'definition') score += 25;
      } else if (type === 'who' || type === 'what') {
        if (f.kind === 'identity') score += 90;
        if (f.kind === 'relationship') score += 85;
        if (f.kind === 'backstory') score += 70;
        if (f.kind === 'definition') score += 60;
        if (f.kind === 'process') score += 45;
        if (f.kind === 'location') score += 35;
        if (f.kind === 'event') score += 15;
        if (f.predicate === 'is' || f.predicate === 'are' || f.predicate === 'am') score += 10;
      } else if (type === 'where') {
        if (f.kind === 'location') score += 65;
        if (objectHasLocationWords(f)) score += 25;
      } else if (type === 'when') {
        if (f.kind === 'time') score += 70;
        if (f.kind === 'process') score += 45;
        if (/\bwhen\b/.test(f.answer || '')) score += 30;
      } else if (type === 'why') {
        if (f.kind === 'cause') score += 75;
        if (/\bbecause\b/.test(f.answer || '')) score += 25;
      } else if (type === 'how') {
        if (f.kind === 'process') score += 70;
        if (f.kind === 'time') score += 45;
        if (f.kind === 'event') score += 20;
      } else if (type === 'how_many') {
        if (f.kind === 'quantity') score += 80;
      }
      return score;
    }

    bestFact(subject, type) {
      subject = canonicalSubject(subject);
      const facts = this.factsFor(subject);
      if (!facts.length) return null;
      const ranked = facts.slice().sort((a, b) => this.scoreFact(b, type, subject) - this.scoreFact(a, type, subject));
      const best = ranked[0];
      return this.scoreFact(best, type, subject) > 0 ? best : null;
    }

    booleanResolve(c) {
      const facts = this.factsFor(c.subject);
      if (!facts.length) return null;
      const mods = c.modifiers || [];
      if (!mods.length) {
        const f = this.bestFact(c.subject, 'what');
        return f ? sentence(f.answer) : null;
      }
      for (const f of facts) {
        const hay = normalize((f.object || '') + ' ' + (f.answer || ''));
        let ok = true;
        for (const m of mods) {
          if (hay.indexOf(m) < 0) { ok = false; break; }
        }
        if (ok) return 'yes, ' + sentence(f.answer);
      }
      return null;
    }

    correctPronouns(text) {
      return correctPronounsWithSubjects(text, this.singularSubjects);
    }

    worldResolve(c, worldState) {
      worldState = worldState || {};
      const loc = worldState.current_location;
      if (!loc) return null;
      if (c.type === 'world_location') return 'i am near the ' + loc + '.';
      if (c.type === 'world_around') return 'i am near the ' + loc + ', listening to what moves around me.';
      return null;
    }

    memoryResolve(c, history) {
      history = Array.isArray(history) ? history : [];
      if (c.type === 'memory_last_user') {
        const row = lastMemoryByRole(history, 'user');
        return row ? 'you just asked, "' + row.text + '".' : 'i do not remember a recent question.';
      }
      if (c.type === 'memory_last_terra') {
        const row = lastMemoryByRole(history, 'terra');
        return row ? 'i said, "' + row.text + '".' : 'i do not remember what i said last.';
      }
      if (c.type === 'memory_summary') {
        const topics = memoryTopics(history);
        if (!topics.length) return 'we have only just begun talking.';
        if (topics.length === 1) return 'we were talking about ' + topics[0] + '.';
        return 'we were talking about ' + topics.slice(0, -1).join(', ') + ', and ' + topics[topics.length - 1] + '.';
      }
      if (c.type === 'memory_search') {
        const row = searchMemory(history, c.query || '');
        if (!row) return null;
        const who = normalizeRole(row.role) === 'user' ? 'you said' : 'i said';
        return 'i remember ' + who + ', "' + row.text + '".';
      }
      return null;
    }

    smallTalkResolve(c, history, worldState) {
      if (!c || c.type.indexOf('small_talk_') !== 0) return null;
      const kind = c.type.replace('small_talk_', '');
      return smallTalkResponse(kind, this.personality, history, worldState);
    }

    resolveDetailed(input, worldState, history, pdfCache) {
      const c = typeof input === 'string' ? this.classify(input) : (input || {});
      if (!c.type || !c.subject) {
        const cacheOnly = searchPdfCache(pdfCache, c, typeof input === 'string' ? input : '');
        return cacheOnly ? {
          response: cacheResponseVariant(cacheOnly.sentence, history),
          source: 'pdf_cache',
          type: 'pdf_cache_search',
          classification: c,
          cache: cacheOnly
        } : null;
      }
      let answer = null;
      const source = sourceForType(c.type);
      if (c.type === 'small_talk_silence') {
        return { response: null, source: 'autonomy', type: c.type, classification: c };
      }
      if (c.type.indexOf('memory_') === 0) answer = this.memoryResolve(c, history);
      else if (c.type.indexOf('small_talk_') === 0) answer = this.smallTalkResolve(c, history, worldState);
      else if (c.type === 'world_location' || c.type === 'world_around') answer = this.worldResolve(c, worldState);
      else if (c.type === 'boolean') answer = this.booleanResolve(c);
      else if (c.type !== 'pdf_cache_search') {
        const f = this.bestFact(c.subject, c.type);
        answer = f ? sentence(f.answer) : null;
      }
      answer = answer ? this.correctPronouns(answer) : null;
      if (answer) return { response: answer, source: source, type: c.type, classification: c };
      const cacheHit = searchPdfCache(pdfCache, c, typeof input === 'string' ? input : '');
      return cacheHit ? {
        response: cacheResponseVariant(cacheHit.sentence, history),
        source: 'pdf_cache',
        type: 'pdf_cache_search',
        classification: c,
        cache: cacheHit
      } : null;
    }

    resolve(input, worldState, history, pdfCache) {
      const detailed = this.resolveDetailed(input, worldState, history, pdfCache);
      return detailed && detailed.response ? detailed.response : null;
    }
  }

  function classify(question) {
    return staticClassify(question);
  }

  function resolve(classification, knowledge, worldState, history, pdfCache) {
    return new ReasoningEngine(knowledge).resolve(classification, worldState, history, pdfCache);
  }

  function correctPronouns(text, knowledge) {
    return correctPronounsWithSubjects(text, collectSingularSubjects(knowledge || {}));
  }

  return {
    ReasoningEngine,
    classify,
    resolve,
    correctPronouns,
    memoryEntry,
    pushMemory,
    lastMemoryByRole,
    searchMemory,
    memoryTopics,
    searchPdfCache,
    cacheResponseVariant,
    smallTalkKind,
    smallTalkVariants,
    smallTalkResponse,
    sourceForType,
    normalize,
    canonicalSubject,
    DEFAULT_KNOWLEDGE,
    DEFAULT_PERSONALITY
  };
}));
