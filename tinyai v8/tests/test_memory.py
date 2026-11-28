"""
TinyAI - Step 16 hybrid conversation memory tests.

Standalone:  python tests/test_memory.py     (exit 0 = pass, 1 = fail)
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


def node_memory(payload):
    script = r'''
const fs = require('fs');
const { ReasoningEngine, pushMemory } = require('./reasoning.js');
const { TinyModel } = require('./inference.js');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const personality = JSON.parse(fs.readFileSync('data/personality.json', 'utf8'));
const reason = ReasoningEngine.loadSync('data/artifacts/knowledge.json');
const model = TinyModel.loadSync();
const out = { nodeVersion: process.version };

let h = [];
for (let i = 0; i < 20; i++) {
  h = pushMemory(h, {
    role: (i % 2 === 0 ? 'user' : 'terra'),
    text: 'message ' + i,
    source: (i % 2 === 0 ? 'transformer' : 'reasoning'),
    timestamp: '2026-09-22T00:00:' + String(i).padStart(2, '0') + 'Z'
  }, 12);
}
out.rolling = { len: h.length, first: h[0], last: h[h.length - 1], roles: h.map(x => x.role) };

let recallHistory = [];
recallHistory = pushMemory(recallHistory, {role:'user', text:'where is narshe?', source:'reasoning'});
recallHistory = pushMemory(recallHistory, {role:'terra', text:'narshe is a cold mining city.', source:'reasoning'});
recallHistory = pushMemory(recallHistory, {role:'user', text:'i saw a silver bird near the garden', source:'transformer'});
recallHistory = pushMemory(recallHistory, {role:'terra', text:'i walk toward the garden.', source:'autonomy'});
out.recall = {
  lastUser: reason.resolve('what did i just ask?', null, recallHistory),
  lastTerra: reason.resolve('what did you say?', null, recallHistory),
  summary: reason.resolve('what did we talk about?', null, recallHistory),
  search: reason.resolve('do you remember when i said silver bird?', null, recallHistory),
  identity: reason.resolve('who are you?', null, recallHistory)
};

let shortHistory = [];
shortHistory = pushMemory(shortHistory, {role:'user', text:'i saw a silver bird', source:'transformer'});
shortHistory = pushMemory(shortHistory, {role:'terra', text:'i listened to its wings', source:'transformer'});
shortHistory = pushMemory(shortHistory, {role:'user', text:'the garden was quiet', source:'transformer'});
shortHistory = pushMemory(shortHistory, {role:'terra', text:'i stood near the garden', source:'autonomy'});
const shortCtx = model.encodeContext('is it still quiet there?', {
  personality, history: shortHistory, contextTokenBudget: 99
});
out.shortContext = {
  n: shortCtx.ids.length,
  display: shortCtx.displayText,
  lines: shortCtx.usedHistoryLines.length,
  encoded: shortCtx.encodedText
};

let longHistory = [];
for (let i = 0; i < 12; i++) {
  longHistory = pushMemory(longHistory, {
    role: (i % 2 === 0 ? 'user' : 'terra'),
    text: 'turn ' + i + ' oldest_marker_' + i + ' with many extra words about castles rivers gardens mountains flowers and memories',
    source: 'transformer'
  });
}
const longCtx = model.encodeContext('can you still hear it?', {
  personality, history: longHistory, contextTokenBudget: 99
});
out.longContext = {
  n: longCtx.ids.length,
  display: longCtx.displayText,
  lines: longCtx.usedHistoryLines.length,
  hasOldest: longCtx.displayText.indexOf('oldest_marker_0') >= 0,
  hasNewest: longCtx.displayText.indexOf('oldest_marker_11') >= 0
};

const gen = model.generate('is it still quiet there?', {
  personality, history: shortHistory, contextTokenBudget: 99,
  maxNewTokens: 4, temperature: 0.0, strictStop: true
});
out.generateContext = {
  n: gen.inputIds.length,
  contextText: gen.contextText,
  encodedText: gen.encodedText
};

process.stdout.write(JSON.stringify(out));
'''
    r = subprocess.run(["node", "-e", script], cwd=ROOT, input=json.dumps(payload),
                       capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise RuntimeError("node memory harness failed with exit %d" % r.returncode)
    return json.loads(r.stdout)


def main():
    print("=" * 78)
    print("TinyAI Step 16 - hybrid conversation memory tests")
    print("=" * 78)

    print("\n[1] Node/runtime availability")
    node_path = shutil.which("node")
    check("node executable available", node_path is not None, "-> %s" % node_path)
    check("reasoning.js exists", os.path.isfile(os.path.join(ROOT, "reasoning.js")))
    check("inference.js exists", os.path.isfile(os.path.join(ROOT, "inference.js")))
    if node_path is None:
        return 1
    out = node_memory({})
    check("node harness returned version", out["nodeVersion"].startswith("v"),
          "-> %s" % out["nodeVersion"])

    print("\n[2] rolling buffer")
    roll = out["rolling"]
    check("history keeps 12 messages", roll["len"] == 12, "-> %d" % roll["len"])
    check("oldest messages dropped first", roll["first"]["text"] == "message 8",
          "-> %s" % roll["first"])
    check("newest message retained", roll["last"]["text"] == "message 19",
          "-> %s" % roll["last"])
    check("roles normalized", set(roll["roles"]) <= {"user", "terra"}, "-> %s" % roll["roles"])

    print("\n[3] symbolic memory recall")
    rec = out["recall"]
    check("meta recall last user", 'silver bird' in rec["lastUser"], "-> %r" % rec["lastUser"])
    check("meta recall last Terra", 'garden' in rec["lastTerra"], "-> %r" % rec["lastTerra"])
    check("summary mentions recent topics", 'garden' in rec["summary"] or 'silver' in rec["summary"],
          "-> %r" % rec["summary"])
    check("search recall finds X", 'silver bird' in rec["search"], "-> %r" % rec["search"])
    check("personality priority", 'terra branford' in rec["identity"], "-> %r" % rec["identity"])

    print("\n[4] neural context window")
    short = out["shortContext"]
    check("short context under 100 tokens", short["n"] < 100, "-> %d" % short["n"])
    check("short context includes last 2 turns", short["lines"] >= 4,
          "-> %d lines" % short["lines"])
    check("context continuity includes older subject", 'silver bird' in short["display"],
          "-> %r" % short["display"])
    check("context uses clean User/Terra transcript", 'User:' in short["display"] and 'Terra:' in short["display"]
          and 'system' not in short["display"].lower(), "-> %r" % short["display"])
    check("encoded context maps Terra to Model", 'Model:' in short["encoded"],
          "-> %r" % short["encoded"])

    print("\n[5] truncation order and generate path")
    long = out["longContext"]
    check("long context under 100 tokens", long["n"] < 100, "-> %d" % long["n"])
    check("oldest turn dropped under pressure", long["hasOldest"] is False,
          "-> %r" % long["display"])
    check("newest turn retained under pressure", long["hasNewest"] is True,
          "-> %r" % long["display"])
    gen = out["generateContext"]
    check("model.generate uses memory under 100 tokens", gen["n"] < 100, "-> %d" % gen["n"])
    check("model.generate context includes recent history", 'garden was quiet' in gen["contextText"],
          "-> %r" % gen["contextText"])

    print("\n" + "=" * 78)
    print("rolling length       : %d" % roll["len"])
    print("short ctx tokens     : %d" % short["n"])
    print("long ctx tokens      : %d" % long["n"])
    print("sample recall        : %s" % rec["lastUser"])
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
