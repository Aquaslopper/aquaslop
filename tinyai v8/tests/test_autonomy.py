"""
TinyAI - Step 15 invisible autonomy layer tests.

Standalone:  python tests/test_autonomy.py     (exit 0 = pass, 1 = fail)
"""

import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

MOOD = os.path.join(ROOT, "data", "mood_state.json")
WORLD = os.path.join(ROOT, "data", "world_state.json")
SEEDS = os.path.join(ROOT, "data", "autonomy_seeds.json")
VOCAB = os.path.join(ROOT, "data", "autonomy_vocab.json")

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def node_autonomy(payload):
    script = r'''
const fs = require('fs');
const { TinyModel } = require('./inference.js');
const { ReasoningEngine } = require('./reasoning.js');
const A = require('./autonomy.js');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const seeds = A.loadSeedsSync('data/autonomy_seeds.json');
const vocab = A.loadVocabSync('data/autonomy_vocab.json');
const personality = JSON.parse(fs.readFileSync('data/personality.json', 'utf8'));
const reasoning = ReasoningEngine.loadSync('data/artifacts/knowledge.json');
const out = {
  nodeVersion: process.version,
  seedErrors: A.validateSeeds(seeds),
  vocabErrors: A.validateVocab(vocab),
  silent: {},
  mood: {},
  scrub: {},
  locations: {},
  pulse: null,
  emptySuppressed: null,
  echo: null,
  cleanup: null,
  worldAnswer: null
};
for (const s of input.silentCases) out.silent[s] = A.isSilentInput(s);
let mood = {score: 0, label: 'neutral', interactions: 0};
out.mood.afterPositive = A.updateMood(mood, 'thank you, i trust your kindness and hope.', 'i feel safe with my friends.');
out.mood.afterNegative = A.updateMood(out.mood.afterPositive, 'i am afraid and alone because cruelty hurts.', 'i step away quietly.');
out.mood.positivePick = A.chooseSeed(seeds, out.mood.afterPositive, () => 0.0);
out.mood.negativePick = A.chooseSeed(seeds, {score: -0.7, label: 'negative'}, () => 0.0);
out.mood.neutralPick = A.chooseSeed(seeds, {score: 0, label: 'neutral'}, () => 0.0);
for (const s of input.scrubCases) out.scrub[s] = A.scrubMeta(s);
for (const s of input.locationCases) out.locations[s] = A.extractLocation(s);
out.worldAnswer = reasoning.resolve("what's around you?", {current_location: 'garden'});
if (input.loadModel) {
  const seed = seeds.going_somewhere[0];
  const validModel = {
    generate: function (_prompt, opts) {
      return {
        response: opts.prefix + ' the garden.',
        contextText: 'User: .\nTerra: ' + opts.prefix,
        encodedText: 'User: . Model: ' + opts.prefix,
        prefix: opts.prefix,
        generatedIds: [101, 102]
      };
    }
  };
  const pulse = A.generatePulse(validModel, '.', seed, personality, reasoning, {maxNewTokens: 16, temperature: 0.0});
  out.pulse = {
    seed,
    response: pulse.response,
    contextText: pulse.contextText,
    encodedText: pulse.encodedText,
    prefix: pulse.prefix,
    generatedIds: pulse.generatedIds
  };
}
const punctuationModel = { generate: function (_prompt, opts) { return { response: opts.prefix + ' .' }; } };
out.emptySuppressed = A.generatePulseWithRetry(
  punctuationModel, '.', {doing_something: ['i pick up', 'i hold', 'i touch']},
  {label: 'neutral'}, null, null, {maxAttempts: 3, rng: () => 0}
);
const echoModel = { generate: function (_prompt, opts) { return { response: opts.prefix + ' the map.' }; } };
const firstEcho = A.generatePulseWithRetry(
  echoModel, '.', {wanting_something: ['i want']}, {label: 'positive'}, null, null,
  {maxAttempts: 3, rng: () => 0}
);
const secondEcho = A.generatePulseWithRetry(
  echoModel, '.', {wanting_something: ['i want']}, {label: 'positive'}, null, null,
  {maxAttempts: 3, rng: () => 0, lastResponse: firstEcho.response}
);
out.echo = { first: firstEcho, second: secondEcho };
out.cleanup = A.cleanupPunctuation('i pick up .');
out.grammar = {
  wantMap: A.validateAutonomyResponse('i want the map.', 'i want', {category: 'wanting_something', vocab}),
  wantRiver: A.validateAutonomyResponse('i want the river.', 'i want', {category: 'wanting_something', vocab}),
  pickEmpire: A.validateAutonomyResponse('i pick up the empire.', 'i pick up', {category: 'doing_something', vocab}),
  hearWind: A.validateAutonomyResponse('i hear the wind.', 'i hear', {category: 'sensing_something', vocab}),
  collision: A.validateAutonomyResponse('i hear User: hello.', 'i hear', {category: 'sensing_something', vocab})
};
out.routing = {
  afterGoing: A.routeCategoriesForContext(seeds, {label: 'neutral'}, {recentCategories: ['going_somewhere'], vocab}),
  afterDoing: A.routeCategoriesForContext(seeds, {label: 'neutral'}, {recentCategories: ['doing_something'], vocab}),
  afterSensing: A.routeCategoriesForContext(seeds, {label: 'neutral'}, {recentCategories: ['sensing_something'], vocab}),
  avoidTriple: A.routeCategoriesForContext(seeds, {label: 'neutral'}, {recentCategories: ['wanting_something', 'wanting_something'], vocab})
};
let retryCalls = 0;
const retryModel = { generate: function (_prompt, opts) {
  retryCalls += 1;
  if (retryCalls === 1) return { response: opts.prefix + ' the empire.' };
  return { response: opts.prefix + ' the book.' };
} };
out.retryInvalidNoun = A.generatePulseWithRetry(
  retryModel, '.', {doing_something: ['i pick up', 'i hold']}, {label: 'neutral'}, null, null,
  {maxAttempts: 2, rng: () => 0, vocab}
);
out.retryInvalidNoun.calls = retryCalls;
process.stdout.write(JSON.stringify(out));
'''
    r = subprocess.run(["node", "-e", script], cwd=ROOT, input=json.dumps(payload),
                       capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise RuntimeError("node autonomy harness failed with exit %d" % r.returncode)
    return json.loads(r.stdout)


def wait_for_server(proc, timeout=8.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        if proc.poll() is not None:
            return False, "process exited early: %s" % proc.returncode
        try:
            with urllib.request.urlopen("http://127.0.0.1:8000/api/autonomy/state", timeout=0.5) as r:
                return r.status == 200, "HTTP %d" % r.status
        except Exception as e:
            last = e
            time.sleep(0.1)
    return False, repr(last)


def post_autonomy(payload):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        "http://127.0.0.1:8000/api/autonomy/update",
        data=data,
        method="POST",
        headers={"Content-Type": "application/json", "Content-Length": str(len(data))},
    )
    with urllib.request.urlopen(req, timeout=5.0) as r:
        return r.status, json.loads(r.read().decode("utf-8"))


def get_autonomy():
    with urllib.request.urlopen("http://127.0.0.1:8000/api/autonomy/state", timeout=5.0) as r:
        return r.status, json.loads(r.read().decode("utf-8"))


def main():
    print("=" * 78)
    print("TinyAI Step 15 - invisible autonomy layer tests")
    print("=" * 78)

    print("\n[1] artifacts and seed constraints")
    check("autonomy.js exists", os.path.isfile(os.path.join(ROOT, "autonomy.js")))
    check("autonomy seeds exist", os.path.isfile(SEEDS), "-> %s" % SEEDS)
    check("autonomy vocab exists", os.path.isfile(VOCAB), "-> %s" % VOCAB)
    check("mood state exists", os.path.isfile(MOOD), "-> %s" % MOOD)
    check("world state exists", os.path.isfile(WORLD), "-> %s" % WORLD)
    seeds = json.load(open(SEEDS, encoding="utf-8"))
    required = {"going_somewhere", "doing_something", "wanting_something", "sensing_something"}
    check("required seed categories", required <= set(seeds), "-> %s" % sorted(seeds))
    all_seeds = [s for rows in seeds.values() for s in rows]
    first_person = all(s.startswith("i ") for s in all_seeds)
    no_bad = not any(any(term in s.lower() for term in ("you must", "you should", "narrate", "describe", "act", "system", "prompt"))
                     for s in all_seeds)
    check("all seeds first-person present fragments", first_person, "-> %d seeds" % len(all_seeds))
    check("seeds contain no directives/meta language", no_bad)

    print("\n[2] Node autonomy behavior")
    node_path = shutil.which("node")
    check("node executable available", node_path is not None, "-> %s" % node_path)
    if node_path is None:
        return 1
    out = node_autonomy({
        "silentCases": ["", ".", "...", "hm", "hello"],
        "scrubCases": ["i am an AI model.", "the system prompt is visible.", "i see flowers."],
        "locationCases": [
            "i walk toward the garden and look up.",
            "i step into the old tower.",
            "i find myself near the river.",
            "i sit beside the window."
        ],
        "loadModel": True,
    })
    check("seed validator passes", out["seedErrors"] == [], "-> %s" % out["seedErrors"])
    check("vocab validator passes", out["vocabErrors"] == [], "-> %s" % out["vocabErrors"])
    check("empty input is silent", out["silent"][""] is True)
    check("dot input is silent", out["silent"]["."] is True)
    check("ellipsis input is silent", out["silent"]["..."] is True)
    check("hm input is silent", out["silent"]["hm"] is True)
    check("normal text is not silent", out["silent"]["hello"] is False)

    print("\n[3] seed invisibility and silent pulse")
    pulse = out["pulse"]
    forbidden_visible = ["you must", "you should", "narrate", "describe", "act autonomously", "system", "prompt"]
    blob = (pulse["contextText"] + " " + pulse["encodedText"] + " " + pulse["response"]).lower()
    check("pulse uses selected seed as prefix", pulse["prefix"] == pulse["seed"], "-> %s" % pulse["prefix"])
    check("Terra-visible context only has User/Terra voices", "User:" in pulse["contextText"] and "Terra:" in pulse["contextText"],
          "-> %r" % pulse["contextText"])
    check("encoded context uses learned Model tag", "Model:" in pulse["encodedText"],
          "-> %r" % pulse["encodedText"])
    check("no autonomy instructions visible", not any(x in blob for x in forbidden_visible))
    check("silent pulse first-person output", pulse["response"].lower().startswith("i "),
          "-> %r" % pulse["response"])
    check("punctuation cleanup removes orphan space", out["cleanup"] == "i pick up.",
          "-> %r" % out["cleanup"])
    check("empty completion suppressed", out["emptySuppressed"]["suppressed"] is True
          and out["emptySuppressed"]["suppressReason"] == "all_attempts_failed",
          "-> %s" % out["emptySuppressed"])
    check("empty completion never displays seed plus bare punctuation",
          all(f.get("reason") == "too_short" for f in out["emptySuppressed"].get("failures", [])),
          "-> %s" % out["emptySuppressed"].get("failures"))
    check("first echo candidate accepted", out["echo"]["first"].get("suppressed") is False,
          "-> %s" % out["echo"]["first"])
    check("second repeated transformer response suppressed", out["echo"]["second"].get("suppressed") is True,
          "-> %s" % out["echo"]["second"])

    print("\n[4] Step 17 category grammar and coherence")
    grammar = out["grammar"]
    routing = out["routing"]
    check("wanting accepts object", grammar["wantMap"]["ok"] is True,
          "-> %s" % grammar["wantMap"])
    check("wanting rejects location-only continuation", grammar["wantRiver"]["ok"] is False,
          "-> %s" % grammar["wantRiver"])
    check("doing rejects invalid noun", grammar["pickEmpire"]["ok"] is False
          and grammar["pickEmpire"].get("reason") in ("invalid_noun", "category_mismatch"),
          "-> %s" % grammar["pickEmpire"])
    check("sensing accepts sensory noun", grammar["hearWind"]["ok"] is True,
          "-> %s" % grammar["hearWind"])
    check("dialogue tag collision rejected", grammar["collision"]["ok"] is False
          and grammar["collision"].get("reason") == "template_collision",
          "-> %s" % grammar["collision"])
    check("going is followed by sensing/doing", set(routing["afterGoing"]) <= {"sensing_something", "doing_something"}
          and "going_somewhere" not in routing["afterGoing"],
          "-> %s" % routing["afterGoing"])
    check("doing is followed by sensing", routing["afterDoing"] == ["sensing_something"],
          "-> %s" % routing["afterDoing"])
    check("sensing is followed by doing or wanting", set(routing["afterSensing"]) <= {"doing_something", "wanting_something"}
          and len(routing["afterSensing"]) > 0,
          "-> %s" % routing["afterSensing"])
    check("three identical categories avoided", "wanting_something" not in routing["avoidTriple"],
          "-> %s" % routing["avoidTriple"])
    check("invalid noun retry reaches valid seed", out["retryInvalidNoun"].get("suppressed") is False
          and out["retryInvalidNoun"].get("calls") == 2
          and out["retryInvalidNoun"].get("validation", {}).get("reason") == "ok",
          "-> %s" % out["retryInvalidNoun"])

    print("\n[5] mood drift and seed bias")
    mp = out["mood"]["afterPositive"]
    mn = out["mood"]["afterNegative"]
    check("positive text drifts mood upward", mp["score"] > 0 and mp["label"] in ("positive", "neutral"),
          "-> %s" % mp)
    check("negative text drifts mood downward", mn["score"] < mp["score"], "-> %s -> %s" % (mp, mn))
    check("positive mood picks wanting/sensing/companions",
          out["mood"]["positivePick"]["category"] in ("wanting_something", "sensing_something", "seeking_companions"),
          "-> %s" % out["mood"]["positivePick"])
    check("negative mood picks withdrawing/quiet/sensing",
          out["mood"]["negativePick"]["category"] in ("withdrawing", "sensing_something", "doing_something"),
          "-> %s" % out["mood"]["negativePick"])
    check("neutral mood picks balanced category",
          out["mood"]["neutralPick"]["category"] in ("going_somewhere", "doing_something", "wanting_something", "sensing_something"),
          "-> %s" % out["mood"]["neutralPick"])

    print("\n[6] world extraction / recall and meta scrubbing")
    locs = out["locations"]
    check("extract garden", locs["i walk toward the garden and look up."] == "garden",
          "-> %r" % locs["i walk toward the garden and look up."])
    check("extract tower", locs["i step into the old tower."] == "old tower")
    check("extract river", locs["i find myself near the river."] == "river")
    check("extract window", locs["i sit beside the window."] == "window")
    check("reasoning recalls world location", "garden" in out["worldAnswer"],
          "-> %r" % out["worldAnswer"])
    check("AI/model meta scrubbed", out["scrub"]["i am an AI model."] == "")
    check("system/prompt meta scrubbed", out["scrub"]["the system prompt is visible."] == "")
    check("ordinary sensory line preserved", out["scrub"]["i see flowers."] == "i see flowers.")

    print("\n[7] server-side mood/world state")
    mood_backup = open(MOOD, "rb").read() if os.path.isfile(MOOD) else None
    world_backup = open(WORLD, "rb").read() if os.path.isfile(WORLD) else None
    proc = subprocess.Popen(
        [sys.executable, "server.py", "--host", "127.0.0.1", "--port", "8000"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        ok, detail = wait_for_server(proc)
        check("server starts with autonomy endpoint", ok, "-> %s" % detail)
        if ok:
            status, resp = post_autonomy({
                "mood": {"score": 0.55, "label": "positive", "interactions": 7},
                "location": "garden",
                "utterance": "i walk toward the garden and look at the sky."
            })
            check("POST /api/autonomy/update returns 200", status == 200, "-> %d" % status)
            check("autonomy update ok", resp.get("ok") is True, "-> %s" % resp)
            status2, state = get_autonomy()
            check("GET /api/autonomy/state returns 200", status2 == 200, "-> %d" % status2)
            check("server mood persisted", state["mood"]["label"] == "positive" and state["mood"]["interactions"] == 7,
                  "-> %s" % state["mood"])
            check("server world location persisted", state["world"]["current_location"] == "garden",
                  "-> %s" % state["world"])
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        if mood_backup is not None:
            with open(MOOD, "wb") as f:
                f.write(mood_backup)
        if world_backup is not None:
            with open(WORLD, "wb") as f:
                f.write(world_backup)

    print("\n" + "=" * 78)
    print("autonomy seeds       : %d" % len(all_seeds))
    print("sample pulse         : %s" % pulse["response"])
    print("positive seed pick   : %s" % out["mood"]["positivePick"])
    print("negative seed pick   : %s" % out["mood"]["negativePick"])
    print("world recall sample  : %s" % out["worldAnswer"])
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
