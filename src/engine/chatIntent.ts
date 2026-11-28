import { CosineSimilarity } from "@nlpjs/similarity";

// Examples describe what the player might say, not what Aqua should reply.
const INTENTS = [
  { topic: "food", phrases: [
    "I'm starving", "I'm famished", "I'm peckish", "I'm ravenous", "grab a bite",
    "could go for a bite", "my stomach is growling", "my stomach is rumbling",
  ] },
  { topic: "rest", phrases: [
    "nap", "I could use a nap", "need a nap", "take a nap", "take a break", "need a break",
    "I'm worn out", "lie down", "hit the hay", "call it a night",
  ] },
  { topic: "greeting", phrases: [
    "howdy", "hiya", "good morning", "good afternoon", "good evening", "what's up",
    "how's it going", "nice to see you",
  ] },
] as const;

export type ChatTopic = typeof INTENTS[number]["topic"];

const FILLER = new Set("a an the i im am is are we you my aqua can could would please just really so very feeling lets".split(" "));
const NEGATION = new Set("no not never without cannot cant dont wont isnt arent didnt wasnt werent doesnt wouldnt couldnt shouldnt havent hasnt".split(" "));

function tokenize(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().replace(/['‘’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function features(tokens: string[]): string[] {
  // NLP.js counts terms in plain objects; prefix keys so e.g. "constructor" is just a word.
  return tokens.filter((word) => !FILLER.has(word)).map((word) => `w:${word}`);
}

const similarity = new CosineSimilarity();
const examples = INTENTS.map(({ topic, phrases }) => ({
  topic, vectors: phrases.map((phrase) => features(tokenize(phrase))),
}));

/** A local, wording-only hint. Prefer no hint to guessing from a weak or mixed match. */
export function inferChatTopic(text: string): ChatTopic | undefined {
  if (text.length > 256) return undefined;
  const tokens = tokenize(text);
  if (tokens.some((word) => NEGATION.has(word))) return undefined;
  const input = features(tokens);
  if (!input.length) return undefined;

  const [best, next] = examples.map(({ topic, vectors }) => ({
    topic, score: Math.max(...vectors.map((example) => similarity.similarity(input, example))),
  })).sort((a, b) => b.score - a.score);

  // A single word shared with a two-word example (cosine ~0.71) isn't enough.
  return best.score >= 0.8 && best.score - next.score >= 0.25 ? best.topic : undefined;
}
