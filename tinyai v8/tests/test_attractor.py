"""
TinyAI - Step 19 transformer attractor suppression and open-ended templates.

Standalone:  python tests/test_attractor.py     (exit 0 = pass, 1 = fail)
"""

import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def node_attractor():
    script = r'''
const fs = require('fs');
const I = require('./inference.js');
const { ReasoningEngine, pushMemory } = require('./reasoning.js');
const reasoning = ReasoningEngine.loadSync('data/artifacts/knowledge.json');

function fakeRetry(responses, prompt, opts) {
  const calls = [];
  const fake = {
    generate: function (_prompt, genOpts) {
      calls.push({prompt: _prompt, temperature: genOpts.temperature, seed: genOpts.seed, greedy: genOpts.greedy});
      const response = responses[Math.min(calls.length - 1, responses.length - 1)];
      return {response, stopReason: 'eos', inputIds: [1,2,3], generatedIds: [4,5]};
    }
  };
  const out = I.TinyModel.prototype.generateWithAttractorRetry.call(fake, prompt, opts || {});
  return {out, calls};
}

const detections = {
  flower: I.detectAttractorResponse('i will carry the flower.', 'tell me something', {}),
  flowerAsked: I.detectAttractorResponse('i will carry the flower.', 'tell me about flowers', {}),
  windowCarry: I.detectAttractorResponse('i will carry the window.', 'tell me something', {}),
  bookHold: I.detectAttractorResponse('i hold the book.', 'say something', {}),
  unknown: I.detectAttractorResponse('i do not know.', 'tell me something', {}),
  cannot: I.detectAttractorResponse('i cannot answer that.', 'tell me something', {}),
  duplicate: I.detectAttractorResponse('the light is quiet.', 'tell me something', {lastResponse: 'the light is quiet.'})
};

const retry = fakeRetry([
  'i will carry the flower.',
  'i hold the book.',
  'the light is quiet tonight.'
], 'tell me something', {temperature: 0.7, maxAttractorRetries: 3, retryTemperature: 0.9, seed: 10});
const retryFail = fakeRetry([
  'i will carry the flower.',
  'i hold the book.',
  'i do not know.',
  'i cannot answer that.'
], 'tell me something', {temperature: 0.7, maxAttractorRetries: 3, retryTemperature: 0.9, seed: 20});
const flowerAllowed = fakeRetry([
  'i will carry the flower.'
], 'tell me about flowers', {temperature: 0.7, maxAttractorRetries: 3, seed: 30});

const templateInputs = {
  tell_share: 'tell me something',
  presence: 'are you there',
  learning: 'what did you learn?',
  recent_activity: 'where did you go?',
  reflection: 'how was it?'
};
const templates = {};
for (const [kind, q] of Object.entries(templateInputs)) {
  templates[kind] = reasoning.resolveDetailed(q, {current_location: 'garden'}, []);
}
const world = {
  withLocation: reasoning.resolveDetailed('where did you go?', {current_location: 'river'}, []),
  withoutLocation: reasoning.resolveDetailed('where did you go?', {}, [])
};
let history = [];
const rotation = [];
for (let i = 0; i < 4; i++) {
  const d = reasoning.resolveDetailed('tell me something', {}, history);
  rotation.push(d.response);
  history = pushMemory(history, {role: 'terra', text: d.response, source: 'template', category: d.type});
}
const graceful = retryFail.out.response || 'i am listening.';
const chat = fs.readFileSync('chat.js', 'utf8');
const out = {
  nodeVersion: process.version,
  detections,
  retry,
  retryFail,
  flowerAllowed,
  templates,
  world,
  rotation,
  graceful,
  chatFallback: chat.indexOf('gracefulAutonomyFallback') >= 0 && chat.indexOf('i am listening.') >= 0
};
process.stdout.write(JSON.stringify(out));
'''
    r = subprocess.run(["node", "-e", script], cwd=ROOT, capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise RuntimeError("node attractor harness failed with exit %d" % r.returncode)
    return json.loads(r.stdout)


def main():
    print("=" * 78)
    print("TinyAI Step 19 - attractor suppression and open-ended template tests")
    print("=" * 78)

    print("\n[1] runtime availability")
    node_path = shutil.which("node")
    check("node executable available", node_path is not None, "-> %s" % node_path)
    check("inference.js exists", os.path.isfile(os.path.join(ROOT, "inference.js")))
    check("reasoning.js exists", os.path.isfile(os.path.join(ROOT, "reasoning.js")))
    check("chat.js exists", os.path.isfile(os.path.join(ROOT, "chat.js")))
    if node_path is None:
        return 1
    out = node_attractor()
    check("node harness returned version", out["nodeVersion"].startswith("v"),
          "-> %s" % out["nodeVersion"])

    print("\n[2] attractor detection and retries")
    det = out["detections"]
    check("unrequested flower detected", det["flower"]["attractor"] is True,
          "-> %s" % det["flower"])
    check("user-invoked flowers allowed", det["flowerAsked"]["attractor"] is False,
          "-> %s" % det["flowerAsked"])
    check("window carry attractor detected", det["windowCarry"]["attractor"] is True,
          "-> %s" % det["windowCarry"])
    check("book hold attractor detected", det["bookHold"]["attractor"] is True,
          "-> %s" % det["bookHold"])
    check("transformer unknown leak detected", det["unknown"]["attractor"] is True,
          "-> %s" % det["unknown"])
    check("transformer cannot-answer leak detected", det["cannot"]["attractor"] is True,
          "-> %s" % det["cannot"])
    check("duplicate transformer echo detected", det["duplicate"]["attractor"] is True,
          "-> %s" % det["duplicate"])
    retry = out["retry"]
    check("retry eventually accepts clean output", retry["out"]["response"] == "the light is quiet tonight.",
          "-> %s" % retry["out"])
    check("retry count recorded", retry["out"]["attractor"]["retries"] == 2,
          "-> %s" % retry["out"]["attractor"])
    check("retry temperature bumped", retry["calls"][1]["temperature"] == 0.9
          and retry["calls"][2]["temperature"] == 0.9,
          "-> %s" % retry["calls"])
    check("retry seed changed", retry["calls"][1]["seed"] != retry["calls"][2]["seed"],
          "-> %s" % retry["calls"])
    check("failed retries suppress response", out["retryFail"]["out"].get("suppressed") is True
          and out["retryFail"]["out"]["response"] == "",
          "-> %s" % out["retryFail"]["out"])
    check("user-invoked flower accepted without retry", out["flowerAllowed"]["out"]["response"] == "i will carry the flower."
          and out["flowerAllowed"]["out"]["attractor"]["retries"] == 0,
          "-> %s" % out["flowerAllowed"])

    print("\n[3] open-ended template coverage")
    for kind, row in out["templates"].items():
        check("%s routes to template" % kind, row["source"] == "template"
              and row["type"].startswith("small_talk_") and row["response"],
              "-> %s" % row)

    print("\n[4] world-state recent activity")
    check("where did you go uses world location", out["world"]["withLocation"]["response"] == "i was near the river. it felt quiet.",
          "-> %s" % out["world"]["withLocation"])
    check("where did you go falls back without location", out["world"]["withoutLocation"]["response"] == "i was here. just listening.",
          "-> %s" % out["world"]["withoutLocation"])

    print("\n[5] rotation and graceful degradation")
    rot = out["rotation"]
    check("template rotates first three variants", len(set(rot[:3])) == 3,
          "-> %s" % rot)
    check("rotation allows oldest after all recent variants used", rot[3] == rot[0],
          "-> %s" % rot)
    check("graceful fallback nonempty", isinstance(out["graceful"], str) and len(out["graceful"].strip()) > 0,
          "-> %r" % out["graceful"])
    check("chat has graceful autonomy fallback", out["chatFallback"] is True)

    print("\n" + "=" * 78)
    print("accepted retry response : %s" % retry["out"]["response"])
    print("retry attempts          : %d" % len(retry["out"]["attractor"]["attempts"]))
    print("template rotation       : %s" % rot)
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
