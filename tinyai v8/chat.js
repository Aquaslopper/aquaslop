/* TinyAI Step 9: browser UI glue. No external dependencies, no network calls beyond
   same-origin static files served by server.py. */
(function () {
  'use strict';

  const MODEL_JSON = 'data/artifacts/model.json';
  const MODEL_BIN = 'data/artifacts/model.bin';
  const TOKENIZER_JSON = 'data/artifacts/tokenizer.json';
  const KNOWLEDGE_JSON = 'data/artifacts/knowledge.json';
  const PERSONALITY_JSON = 'data/personality.json';
  const AUTONOMY_SEEDS_JSON = 'data/autonomy_seeds.json';
  const AUTONOMY_VOCAB_JSON = 'data/autonomy_vocab.json';

  const state = {
    model: null,
    reasoning: null,
    personality: null,
    autonomySeeds: null,
    autonomyVocab: null,
    pdfCache: { cached_pdfs: [] },
    recentAutonomyCategories: [],
    moodState: { score: 0, label: 'neutral', interactions: 0 },
    worldState: { current_location: null, locations: [], last_utterance: '' },
    idleTimer: null,
    lastTransformerResponse: '',
    lastAutonomyResponse: '',
    speakerName: 'Terra',
    history: [],
    busy: false
  };

  function $(id) {
    return document.getElementById(id);
  }

  function setStatus(text, cls) {
    const el = $('loadStatus');
    el.textContent = text;
    el.classList.remove('ready', 'error');
    if (cls) el.classList.add(cls);
  }

  function setReady(ready) {
    $('promptInput').disabled = !ready;
    $('sendButton').disabled = !ready;
    $('tokenHint').textContent = ready ? 'Model ready' : 'Loading…';
  }

  function appendTurn(role, text, extraClass) {
    const log = $('chatHistory');
    const row = document.createElement('div');
    row.className = 'turn' + (extraClass ? ' ' + extraClass : '');
    const speaker = document.createElement('span');
    speaker.className = 'speaker ' + role.toLowerCase();
    speaker.textContent = role;
    const body = document.createElement('span');
    body.className = 'bubble-text';
    body.textContent = text;
    row.appendChild(speaker);
    row.appendChild(body);
    log.appendChild(row);
    log.scrollTop = log.scrollHeight;
    return row;
  }

  function replaceTurn(row, role, text, extraClass, sourceLayer) {
    row.className = 'turn' + (extraClass ? ' ' + extraClass : '');
    if (sourceLayer) row.dataset.source = sourceLayer;
    else row.removeAttribute('data-source');
    row.querySelector('.speaker').className = 'speaker ' + role.toLowerCase();
    row.querySelector('.speaker').textContent = role;
    row.querySelector('.bubble-text').textContent = text;
    const log = $('chatHistory');
    log.scrollTop = log.scrollHeight;
  }

  function removeTurn(row) {
    if (row && row.parentNode) row.parentNode.removeChild(row);
  }

  function removeBootLine() {
    const boot = document.querySelector('.system-line');
    if (boot && boot.parentNode) boot.parentNode.removeChild(boot);
  }

  function cleanUserInput(s) {
    let t = String(s || '').trim();
    if (t.startsWith('User:')) t = t.slice('User:'.length).trim();
    return t;
  }

  function displaySpeaker() {
    if (!state.personality) return state.speakerName;
    return (state.personality.tag || state.personality.display_name || state.personality.name || 'Terra')
      .replace(/:$/, '')
      .split(/\s+/)[0];
  }

  function postProcessResponse(text) {
    let out = state.reasoning ? state.reasoning.correctPronouns(text) : text;
    if (window.TinyAIAutonomy) out = window.TinyAIAutonomy.scrubMeta(out);
    return out;
  }

  function sourceLabel(source) {
    if (source === 'memory') return '💭 memory';
    if (source === 'template') return '💬 template';
    if (source === 'pdf_cache') return '📖 reading';
    if (source === 'transformer') return '🤖 transformer';
    if (source === 'autonomy') return '🌸 autonomy';
    return '🧠 reasoning';
  }

  function turnClassForSource(source) {
    if (source === 'memory') return 'memory-turn';
    if (source === 'template') return 'template-turn';
    if (source === 'pdf_cache') return 'memory-turn';
    if (source === 'transformer') return 'transformer-turn';
    if (source === 'autonomy') return 'autonomy-turn';
    return 'reasoning-turn';
  }

  function isAutonomyFiller(text) {
    if (!state.reasoning || !state.reasoning.classify) return false;
    const c = state.reasoning.classify(text);
    return c && c.type === 'small_talk_silence';
  }

  function rememberAutonomyCategory(category) {
    if (!category) return;
    state.recentAutonomyCategories.push(category);
    state.recentAutonomyCategories = state.recentAutonomyCategories.slice(Math.max(0, state.recentAutonomyCategories.length - 6));
  }

  function rotatedLocalTemplate(rows, category) {
    const recent = [];
    for (let i = state.history.length - 1; i >= 0 && recent.length < 3; i--) {
      const row = state.history[i] || {};
      if (row.source === 'autonomy' && row.category === category) recent.push(row.text);
    }
    for (let j = 0; j < rows.length; j++) {
      if (recent.indexOf(rows[j]) < 0) return rows[j];
    }
    return recent.length ? recent[recent.length - 1] : rows[0];
  }

  function gracefulAutonomyFallback() {
    return rotatedLocalTemplate([
      'i am listening.',
      'i am here, thinking.',
      'the light is gentle right now.'
    ], 'attractor_fallback');
  }

  function remember(role, text, source, category) {
    const entry = {
      role: String(role || '').toLowerCase() === 'user' ? 'user' : 'terra',
      text: String(text || '').trim(),
      timestamp: new Date().toISOString(),
      source: source || 'reasoning'
    };
    if (category) entry.category = category;
    if (!entry.text) return;
    if (window.TinyAIReasoning && window.TinyAIReasoning.pushMemory) {
      state.history = window.TinyAIReasoning.pushMemory(state.history, entry, 12);
    } else {
      state.history.push(entry);
      state.history = state.history.slice(Math.max(0, state.history.length - 12));
    }
  }

  async function loadAutonomyState() {
    try {
      const r = await fetch('api/autonomy/state', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      state.moodState = data.mood || state.moodState;
      state.worldState = data.world || state.worldState;
    } catch (err) {
      console.warn('autonomy state unavailable', err);
    }
  }

  async function saveAutonomyState(location, utterance) {
    try {
      const payload = { mood: state.moodState };
      if (location) payload.location = location;
      if (utterance !== undefined) payload.utterance = utterance;
      const r = await fetch('api/autonomy/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (r.ok) {
        const data = await r.json();
        if (data.state) {
          state.moodState = data.state.mood || state.moodState;
          state.worldState = data.state.world || state.worldState;
        }
      }
    } catch (err) {
      console.warn('autonomy state save failed', err);
    }
  }

  function noteUtterance(userText, terraText) {
    if (!window.TinyAIAutonomy) return;
    state.moodState = window.TinyAIAutonomy.updateMood(state.moodState, userText, terraText);
    const loc = window.TinyAIAutonomy.extractLocation(terraText);
    if (loc) state.worldState.current_location = loc;
    saveAutonomyState(loc, terraText);
  }

  function resetIdleTimer() {
    if (state.idleTimer) clearTimeout(state.idleTimer);
    state.idleTimer = setTimeout(function () {
      if (!state.busy && state.model && state.autonomySeeds) {
        emitAutonomyPulse('', true);
      }
    }, 30000);
  }

  async function emitAutonomyPulse(userText, fromIdle) {
    if (!window.TinyAIAutonomy || !state.model || state.busy || !state.autonomySeeds) return false;
    state.busy = true;
    setReady(false);
    const speaker = displaySpeaker();
    const thinking = appendTurn(speaker, '…', 'thinking');
    await new Promise(function (resolve) { setTimeout(resolve, fromIdle ? 650 : 160); });
    try {
      const out = window.TinyAIAutonomy.generatePulseWithRetry(
        state.model, userText || '.', state.autonomySeeds, state.moodState,
        state.personality, state.reasoning,
        {
          maxNewTokens: 32,
          temperature: 0.0,
          maxAttempts: 3,
          lastResponse: state.lastAutonomyResponse,
          history: state.history,
          worldState: state.worldState,
          recentCategories: state.recentAutonomyCategories,
          vocab: state.autonomyVocab,
          contextTokenBudget: 99
        }
      );
      if (!out || out.suppressed || !out.response) {
        removeTurn(thinking);
        $('tokenHint').textContent = 'Terra stays quiet';
        return false;
      }
      const response = postProcessResponse(out.response);
      if (!response || window.TinyAIAutonomy.isEchoResponse(response, state.lastAutonomyResponse)) {
        removeTurn(thinking);
        $('tokenHint').textContent = 'Terra stays quiet';
        return false;
      }
      replaceTurn(thinking, speaker, response, turnClassForSource('autonomy'), 'autonomy');
      if (userText) remember('user', userText, 'autonomy');
      remember('terra', response, 'autonomy', out.autonomyCategory);
      rememberAutonomyCategory(out.autonomyCategory);
      state.lastAutonomyResponse = response;
      $('tokenHint').textContent = sourceLabel('autonomy');
      noteUtterance(userText || '', response);
      return true;
    } catch (err) {
      console.error(err);
      replaceTurn(thinking, 'System', 'Autonomy error: ' + err.message, 'system-turn');
      $('tokenHint').textContent = 'Error';
      return false;
    } finally {
      state.busy = false;
      setReady(true);
      resetIdleTimer();
      $('promptInput').focus();
    }
  }

  function setLoreOpen(open) {
    const panel = $('lorePanel');
    const btn = $('loreToggle');
    panel.classList.toggle('hidden', !open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      loadLoreManifest();
      loadPdfCache();
    }
  }

  function renderPdfList(pdfs) {
    const list = $('pdfList');
    list.innerHTML = '';
    if (!pdfs || !pdfs.length) {
      const empty = document.createElement('div');
      empty.className = 'pdf-empty';
      empty.textContent = 'No preloaded lore PDFs indexed yet.';
      list.appendChild(empty);
      $('pdfStatus').textContent = 'Preloaded lore archive is empty.';
      return;
    }
    pdfs.slice().sort(function (a, b) {
      return String(a.source + a.filename).localeCompare(String(b.source + b.filename));
    }).forEach(function (p) {
      const card = document.createElement('div');
      card.className = 'pdf-card';
      const title = document.createElement('div');
      title.className = 'pdf-title';
      const name = document.createElement('span');
      name.textContent = p.filename || '(unnamed pdf)';
      const source = document.createElement('span');
      source.className = 'pdf-source';
      source.textContent = p.source || 'unknown';
      title.appendChild(name);
      title.appendChild(source);
      const meta = document.createElement('div');
      meta.className = 'pdf-meta';
      meta.textContent = (p.status || 'unknown') + ' · ' +
        (p.extracted_lines || 0) + ' lines · ' +
        (p.extracted_tokens || 0) + ' tokens';
      card.appendChild(title);
      card.appendChild(meta);
      list.appendChild(card);
    });
    const totalTokens = pdfs.reduce(function (a, p) { return a + (p.extracted_tokens || 0); }, 0);
    $('pdfStatus').textContent = pdfs.length + ' preloaded lore PDF(s), ' + totalTokens + ' extracted tokens.';
  }

  async function loadLoreManifest() {
    try {
      const r = await fetch('api/pdfs', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const manifest = await r.json();
      renderPdfList(manifest.pdfs || []);
    } catch (err) {
      $('pdfStatus').textContent = 'Could not load manifest: ' + err.message;
    }
  }

  function renderPdfCache(cache) {
    state.pdfCache = cache || { cached_pdfs: [] };
    const rows = state.pdfCache.cached_pdfs || [];
    const list = $('pdfCacheList');
    if (!list) return;
    list.innerHTML = '';
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'pdf-empty';
      empty.textContent = 'No recent reading shared yet.';
      list.appendChild(empty);
      $('pdfCacheStatus').textContent = 'Recent reading is empty.';
      return;
    }
    rows.slice().reverse().forEach(function (p) {
      const card = document.createElement('div');
      card.className = 'pdf-card';
      const title = document.createElement('div');
      title.className = 'pdf-title';
      const name = document.createElement('span');
      name.textContent = p.filename || '(shared pdf)';
      const source = document.createElement('span');
      source.className = 'pdf-source';
      source.textContent = p.persistence || 'session';
      title.appendChild(name);
      title.appendChild(source);
      const meta = document.createElement('div');
      meta.className = 'pdf-meta';
      meta.textContent = (p.sentences || []).length + ' memory line(s) · topics: ' +
        ((p.topics || []).slice(0, 6).join(', ') || 'none');
      card.appendChild(title);
      card.appendChild(meta);
      list.appendChild(card);
    });
    $('pdfCacheStatus').textContent = rows.length + ' recent reading PDF(s) cached for this session.';
  }

  async function loadPdfCache() {
    try {
      const r = await fetch('api/pdf_cache', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      renderPdfCache(await r.json());
    } catch (err) {
      $('pdfCacheStatus').textContent = 'Could not load recent reading: ' + err.message;
    }
  }

  async function clearPdfCache() {
    const btn = $('clearPdfCacheButton');
    if (btn) btn.disabled = true;
    try {
      const r = await fetch('api/pdf_cache', { method: 'DELETE' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      renderPdfCache(await r.json());
    } catch (err) {
      $('pdfCacheStatus').textContent = 'Could not clear recent reading: ' + err.message;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function renderTrainStatus(status) {
    status = status || { status: 'idle' };
    let text = 'Fine-tune status: ' + (status.status || 'idle');
    if (typeof status.step === 'number' && typeof status.steps === 'number') {
      text += ' · step ' + status.step + '/' + status.steps;
    }
    if (typeof status.loss === 'number') {
      text += ' · loss ' + status.loss.toFixed(3);
    }
    if (typeof status.final_base_val_loss === 'number') {
      text += ' · base val ' + status.final_base_val_loss.toFixed(3);
    }
    if (status.message) text += ' · ' + status.message;
    $('trainProgress').textContent = text;
    $('trainLoreButton').disabled = status.status === 'running' || status.status === 'queued' || status.thread_running;
    if (status.status === 'complete') {
      $('trainProgress').textContent += ' · reload page to load new weights';
    }
  }

  async function pollFinetuneStatus() {
    try {
      const r = await fetch('api/finetune/status', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const status = await r.json();
      renderTrainStatus(status);
      if (status.status === 'running' || status.status === 'queued' || status.thread_running) {
        setTimeout(pollFinetuneStatus, 1500);
      }
    } catch (err) {
      $('trainProgress').textContent = 'Fine-tune status unavailable: ' + err.message;
    }
  }

  async function startLoreTraining() {
    $('trainProgress').textContent = 'Fine-tune status: starting…';
    $('trainLoreButton').disabled = true;
    try {
      const r = await fetch('api/finetune', { method: 'POST' });
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error(data.error || ('HTTP ' + r.status));
      renderTrainStatus(data.status || { status: 'queued' });
      setTimeout(pollFinetuneStatus, 1000);
    } catch (err) {
      $('trainProgress').textContent = 'Fine-tune failed to start: ' + err.message;
      $('trainLoreButton').disabled = false;
    }
  }

  async function uploadPdf(evt) {
    evt.preventDefault();
    const input = $('pdfInput');
    if (!input.files || !input.files.length) {
      $('pdfStatus').textContent = 'Choose a PDF first.';
      return;
    }
    const fd = new FormData();
    fd.append('pdf', input.files[0]);
    $('pdfCacheStatus').textContent = 'Sharing and reading ' + input.files[0].name + '…';
    $('uploadButton').disabled = true;
    const controller = window.AbortController ? new AbortController() : null;
    const uploadTimer = controller ? setTimeout(function () { controller.abort(); }, 35000) : null;
    try {
      const fetchOpts = { method: 'POST', body: fd };
      if (controller) fetchOpts.signal = controller.signal;
      const r = await fetch('upload_pdf', fetchOpts);
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error(data.error || ('HTTP ' + r.status));
      const e = data.entry || {};
      $('pdfCacheStatus').textContent = 'Terra read ' + (e.filename || input.files[0].name) +
        ' · ' + ((e.sentences || []).length || 0) + ' memory line(s).';
      input.value = '';
      renderPdfCache(data.cache || { cached_pdfs: e.filename ? [e] : [] });
    } catch (err) {
      console.error(err);
      $('pdfCacheStatus').textContent = 'Share failed: ' + (err.name === 'AbortError' ? 'timed out after 35 seconds' : err.message);
    } finally {
      if (uploadTimer) clearTimeout(uploadTimer);
      $('uploadButton').disabled = false;
    }
  }

  async function boot() {
    setReady(false);
    setStatus('Loading model + knowledge…');
    try {
      if (!window.TinyAIInference || !window.TinyAIInference.TinyModel) {
        throw new Error('inference.js did not load');
      }
      const TinyModel = window.TinyAIInference.TinyModel;
      state.model = await TinyModel.load(MODEL_JSON, MODEL_BIN, TOKENIZER_JSON);
      try {
        const pr = await fetch(PERSONALITY_JSON, { cache: 'no-store' });
        if (pr.ok) state.personality = await pr.json();
      } catch (personErr) {
        console.warn(personErr);
        state.personality = null;
      }
      state.speakerName = displaySpeaker();
      if ($('personalityBadge')) {
        $('personalityBadge').textContent = '🌸 chatting with ' + state.speakerName.toLowerCase();
      }
      if (window.TinyAIAutonomy) {
        try {
          state.autonomySeeds = await window.TinyAIAutonomy.loadSeeds(AUTONOMY_SEEDS_JSON);
          if (window.TinyAIAutonomy.loadVocab) {
            state.autonomyVocab = await window.TinyAIAutonomy.loadVocab(AUTONOMY_VOCAB_JSON);
          } else {
            state.autonomyVocab = window.TinyAIAutonomy.DEFAULT_AUTONOMY_VOCAB || null;
          }
          await loadAutonomyState();
        } catch (autoErr) {
          console.warn(autoErr);
          state.autonomySeeds = null;
        }
      }
      if (window.TinyAIReasoning && window.TinyAIReasoning.ReasoningEngine) {
        try {
          state.reasoning = await window.TinyAIReasoning.ReasoningEngine.load(KNOWLEDGE_JSON);
        } catch (reasonErr) {
          console.warn(reasonErr);
          state.reasoning = null;
        }
      }
      await loadPdfCache();
      removeBootLine();
      const factCount = state.reasoning && state.reasoning.knowledge.stats ?
        state.reasoning.knowledge.stats.facts : 0;
      appendTurn('System', 'TinyAI is ready. You are speaking with ' + state.speakerName + '. Reasoning facts: ' + factCount + '.', 'system-turn');
      setStatus('Ready', 'ready');
      setReady(true);
      resetIdleTimer();
      $('promptInput').focus();
    } catch (err) {
      console.error(err);
      setStatus('Load failed', 'error');
      appendTurn('System', 'Could not load local model files: ' + err.message, 'system-turn');
      $('tokenHint').textContent = 'Check server.py';
    }
  }

  async function submitPrompt(evt) {
    evt.preventDefault();
    if (!state.model || state.busy) return;

    const input = $('promptInput');
    const userText = cleanUserInput(input.value);
    const silent = window.TinyAIAutonomy && window.TinyAIAutonomy.isSilentInput(userText);
    const autonomyFiller = isAutonomyFiller(userText);

    input.value = '';
    if (silent || autonomyFiller) {
      if (userText) {
        appendTurn('User', userText);
      }
      await emitAutonomyPulse(userText, false);
      return;
    }

    state.busy = true;
    setReady(false);
    $('tokenHint').textContent = 'Thinking…';

    appendTurn('User', userText);
    const speaker = displaySpeaker();
    const thinking = appendTurn(speaker, '…', 'thinking');

    // Let the browser paint the user's message before the synchronous CPU forward loop.
    await new Promise(function (resolve) { requestAnimationFrame(resolve); });

    try {
      let routed = null;
      if (state.reasoning) {
        routed = state.reasoning.resolveDetailed ?
          state.reasoning.resolveDetailed(userText, state.worldState, state.history, state.pdfCache) :
          (state.reasoning.resolve(userText, state.worldState, state.history, state.pdfCache) ?
            { response: state.reasoning.resolve(userText, state.worldState, state.history, state.pdfCache), source: 'reasoning' } : null);
      }
      if (routed && routed.response) {
        const response = postProcessResponse(routed.response);
        const source = routed.source || 'reasoning';
        remember('user', userText, source);
        remember('terra', response, source, (source === 'template' || source === 'pdf_cache') ? routed.type : null);
        replaceTurn(thinking, speaker, response, turnClassForSource(source), source);
        $('tokenHint').textContent = sourceLabel(source);
        noteUtterance(userText, response);
      } else {
        const genOpts = {
          maxNewTokens: 48,
          temperature: 0.7,
          retryTemperature: 0.9,
          maxAttractorRetries: 3,
          lastResponse: state.lastTransformerResponse,
          strictStop: true,
          personality: state.personality,
          history: state.history,
          contextTokenBudget: 99,
          injectHiddenContext: false
        };
        const out = state.model.generateWithAttractorRetry ?
          state.model.generateWithAttractorRetry(userText, genOpts) :
          state.model.generate(userText, genOpts);
        const response = postProcessResponse(out.response || '');
        if (!response || out.suppressed ||
            (window.TinyAIAutonomy && window.TinyAIAutonomy.isEchoResponse(response, state.lastTransformerResponse))) {
          const fallback = gracefulAutonomyFallback();
          remember('user', userText, 'autonomy');
          remember('terra', fallback, 'autonomy', 'attractor_fallback');
          replaceTurn(thinking, speaker, fallback, turnClassForSource('autonomy'), 'autonomy');
          $('tokenHint').textContent = sourceLabel('autonomy') + ' · attractor fallback';
          noteUtterance(userText, fallback);
        } else {
          remember('user', userText, 'transformer');
          remember('terra', response, 'transformer');
          replaceTurn(thinking, speaker, response, turnClassForSource('transformer'), 'transformer');
          const retries = out.attractor ? out.attractor.retries : 0;
          $('tokenHint').textContent = 'Stop: ' + out.stopReason + ' · ' + sourceLabel('transformer') + (retries ? ' · retries ' + retries : '');
          state.lastTransformerResponse = response;
          noteUtterance(userText, response);
        }
      }
    } catch (err) {
      console.error(err);
      replaceTurn(thinking, 'System', 'Generation error: ' + err.message, 'system-turn');
      $('tokenHint').textContent = 'Error';
    } finally {
      state.busy = false;
      setReady(true);
      input.focus();
      const pulseSoon = window.TinyAIAutonomy && state.autonomySeeds &&
        window.TinyAIAutonomy.shouldPulse('spoken', state.moodState.interactions || 0, { everyN: 3 });
      if (pulseSoon) setTimeout(function () { emitAutonomyPulse('', true); }, 900);
      else resetIdleTimer();
    }
  }

  function onKeyDown(evt) {
    if (evt.key === 'Enter' && !evt.shiftKey) {
      evt.preventDefault();
      $('chatForm').requestSubmit();
    }
  }

  window.addEventListener('DOMContentLoaded', function () {
    $('chatForm').addEventListener('submit', submitPrompt);
    $('promptInput').addEventListener('keydown', onKeyDown);
    $('loreToggle').addEventListener('click', function () {
      setLoreOpen($('lorePanel').classList.contains('hidden'));
    });
    $('loreClose').addEventListener('click', function () { setLoreOpen(false); });
    $('pdfUploadForm').addEventListener('submit', uploadPdf);
    $('clearPdfCacheButton').addEventListener('click', clearPdfCache);
    $('trainLoreButton').addEventListener('click', startLoreTraining);
    loadLoreManifest();
    pollFinetuneStatus();
    boot();
  });

  // Exposed only for manual debugging in the browser console.
  window.TinyAIChat = state;
}());
