/* TinyAI v8 scores a fixed menu of authored lines; it cannot emit dialogue. */
importScripts('tokenizer.js', 'inference.js');

let modelPromise;
function getModel() {
  if (!modelPromise) {
    modelPromise = TinyAIInference.TinyModel.load('model.json', 'model.bin', 'tokenizer.json')
      .catch((error) => {
        modelPromise = undefined;
        throw error;
      });
  }
  return modelPromise;
}

function tokenLogProbability(logits, tokenId) {
  let max = -Infinity;
  for (let i = 0; i < logits.length; i++) if (logits[i] > max) max = logits[i];
  let expSum = 0;
  for (let i = 0; i < logits.length; i++) expSum += Math.exp(logits[i] - max);
  return logits[tokenId] - max - Math.log(expSum);
}

function scoreLine(model, contextIds, line) {
  const ids = contextIds.slice();
  // A short prefix keeps this pure-JS scorer responsive even on modest phones.
  const targets = model.tokenizer.encode(line).slice(0, 8);
  if (!targets.length) return -Infinity;
  let score = 0;
  for (const target of targets) {
    score += tokenLogProbability(model.nextLogits(ids), target);
    ids.push(target);
    if (ids.length >= model.blockSize) break;
  }
  return score / Math.max(1, ids.length - contextIds.length);
}

self.onmessage = async (event) => {
  const { id, input, choices } = event.data || {};
  if (!Number.isInteger(id)) return;
  try {
    if (!Array.isArray(choices) || choices.length < 2 || choices.length > 12 || choices.some((line) => typeof line !== 'string')) {
      throw new Error('invalid authored-line menu');
    }
    const model = await getModel();
    const context = model.encodeContext(`User: ${String(input || '').slice(0, 180)}\nModel:`, {
      contextTokenBudget: 90,
    });
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < choices.length; i++) {
      const score = scoreLine(model, context.ids, choices[i]);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    self.postMessage({ id, choice: bestIndex });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
