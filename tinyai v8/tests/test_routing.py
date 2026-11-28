"""
TinyAI - Step 17 routing hierarchy tests.

Standalone:  python tests/test_routing.py     (exit 0 = pass, 1 = fail)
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


def node_routing():
    script = r'''
const fs = require('fs');
const { ReasoningEngine, pushMemory } = require('./reasoning.js');
const A = require('./autonomy.js');
const reasoning = ReasoningEngine.loadSync('data/artifacts/knowledge.json');
let transformerCalls = 0;
let autonomyCalls = 0;
let history = [];
history = pushMemory(history, {role:'user', text:'i saw a silver bird near the garden', source:'transformer'});
history = pushMemory(history, {role:'terra', text:'i listened to its wings.', source:'transformer'});

const fakeModel = {
  generate: function (prompt, opts) {
    transformerCalls += 1;
    return {
      response: 'the weather feels strange and quiet.',
      stopReason: 'eos',
      contextText: 'User: ' + prompt + '\nTerra:',
      inputIds: [1, 2, 3]
    };
  }
};

function route(userText) {
  const c = reasoning.classify(userText);
  if (A.isSilentInput(userText) || (c && c.type === 'small_talk_silence')) {
    autonomyCalls += 1;
    return {source:'autonomy', type: c.type || 'silent_input', response: '', transformerCalls, autonomyCalls};
  }
  const detailed = reasoning.resolveDetailed(userText, {current_location: 'garden'}, history);
  if (detailed && detailed.response) {
    return {
      source: detailed.source,
      type: detailed.type,
      response: detailed.response,
      classification: detailed.classification,
      transformerCalls,
      autonomyCalls
    };
  }
  const out = fakeModel.generate(userText, {history});
  return {source:'transformer', type:'fallback', response: out.response, transformerCalls, autonomyCalls};
}

const cases = {
  hello: route('hello'),
  identity: route('who are you?'),
  memory: route('what did i say?'),
  thanks: route('thanks'),
  filler: route('okay'),
  boolean: route('is terra half human?'),
  novel: route('the weather is strange today')
};
const chat = fs.readFileSync('chat.js', 'utf8');
const css = fs.readFileSync('style.css', 'utf8');
const out = {
  nodeVersion: process.version,
  cases,
  transformerCalls,
  autonomyCalls,
  chatLabels: {
    reasoning: chat.indexOf('🧠 reasoning') >= 0,
    memory: chat.indexOf('💭 memory') >= 0,
    template: chat.indexOf('💬 template') >= 0,
    transformer: chat.indexOf('🤖 transformer') >= 0,
    autonomy: chat.indexOf('🌸 autonomy') >= 0,
    dataset: chat.indexOf('dataset.source') >= 0
  },
  cssLabels: {
    reasoning: css.indexOf('🧠 reasoning') >= 0,
    memory: css.indexOf('💭 memory') >= 0,
    template: css.indexOf('💬 template') >= 0,
    transformer: css.indexOf('🤖 transformer') >= 0,
    autonomy: css.indexOf('🌸 autonomy') >= 0
  }
};
process.stdout.write(JSON.stringify(out));
'''
    r = subprocess.run(["node", "-e", script], cwd=ROOT, capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise RuntimeError("node routing harness failed with exit %d" % r.returncode)
    return json.loads(r.stdout)


def main():
    print("=" * 78)
    print("TinyAI Step 17 - layer routing priority tests")
    print("=" * 78)

    print("\n[1] runtime availability")
    node_path = shutil.which("node")
    check("node executable available", node_path is not None, "-> %s" % node_path)
    check("reasoning.js exists", os.path.isfile(os.path.join(ROOT, "reasoning.js")))
    check("chat.js exists", os.path.isfile(os.path.join(ROOT, "chat.js")))
    check("style.css exists", os.path.isfile(os.path.join(ROOT, "style.css")))
    if node_path is None:
        return 1
    out = node_routing()
    check("node harness returned version", out["nodeVersion"].startswith("v"),
          "-> %s" % out["nodeVersion"])

    print("\n[2] four-tier routing priority")
    cases = out["cases"]
    check("identity uses reasoning", cases["identity"]["source"] == "reasoning"
          and cases["identity"]["type"] == "identity",
          "-> %s" % cases["identity"])
    check("yes/no fact uses reasoning", cases["boolean"]["source"] == "reasoning"
          and cases["boolean"]["type"] == "boolean",
          "-> %s" % cases["boolean"])
    check("memory question uses memory", cases["memory"]["source"] == "memory"
          and "silver bird" in cases["memory"]["response"],
          "-> %s" % cases["memory"])
    check("hello uses small-talk template", cases["hello"]["source"] == "template"
          and cases["hello"]["response"] == "hello. it is good to see you.",
          "-> %s" % cases["hello"])
    check("thanks uses small-talk template", cases["thanks"]["source"] == "template"
          and cases["thanks"]["response"] == "you are welcome.",
          "-> %s" % cases["thanks"])
    check("silence filler routes to autonomy", cases["filler"]["source"] == "autonomy"
          and cases["filler"]["type"] == "small_talk_silence",
          "-> %s" % cases["filler"])
    check("novel statement reaches transformer", cases["novel"]["source"] == "transformer"
          and "weather" in cases["novel"]["response"],
          "-> %s" % cases["novel"])
    check("only novel input called transformer", out["transformerCalls"] == 1,
          "-> %d" % out["transformerCalls"])

    print("\n[3] source attribution labels")
    for key, ok in out["chatLabels"].items():
        check("chat source label %s" % key, ok, "-> %s" % out["chatLabels"])
    for key, ok in out["cssLabels"].items():
        check("css source label %s" % key, ok, "-> %s" % out["cssLabels"])

    print("\n" + "=" * 78)
    print("sample reasoning : %s" % cases["identity"]["response"])
    print("sample memory    : %s" % cases["memory"]["response"])
    print("sample template  : %s" % cases["hello"]["response"])
    print("sample fallback  : %s" % cases["novel"]["response"])
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
