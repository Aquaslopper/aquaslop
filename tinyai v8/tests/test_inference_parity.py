"""
TinyAI - Step 8 JS inference parity tests.

Standalone:  python tests/test_inference_parity.py     (exit 0 = pass, 1 = fail)

Verifies inference.js against Python's de-quantized Step 6 export:
  1. Node runtime loads model.bin/model.json/tokenizer.json with SHA verification.
  2. Forward logits match Python quantized model with max absolute error < 1e-4.
  3. Greedy generation token sequences match Python exactly.
  4. Strict stop logic halts at turn boundaries and strips dialogue tags.
  5. Sampling API supports temperature + top-k and is deterministic with a seed.
"""

import json
import math
import os
import shutil
import subprocess
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from export import MODEL_BIN, MODEL_JSON, model_from_export, sha256_file
from tokenizer import Tokenizer

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def js_harness(payload):
    script = r'''
const fs = require('fs');
const { TinyModel, formatTurn, encodeTextForModel } = require('./inference.js');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const model = TinyModel.loadSync();
const out = {
  nodeVersion: process.version,
  config: model.cfg,
  contexts: {},
  generations: {},
  rawPrompts: {},
  sampling: {},
  formatting: {}
};
for (const [name, ids] of Object.entries(input.contexts)) {
  const logits = model.forward(ids);
  const last = model.nextLogits(ids);
  out.contexts[name] = {
    logits: Array.from(logits),
    last: Array.from(last),
    argmax: last.indexOf(Math.max(...last)),
    n: logits.length
  };
}
for (const prompt of input.prompts) {
  out.generations[prompt] = model.generate(prompt, {maxNewTokens: 32, temperature: 0.0, strictStop: true});
}
for (const prompt of input.rawPrompts) {
  out.rawPrompts[prompt] = model.generate(prompt, {maxNewTokens: 32, temperature: 0.0, strictStop: true});
}
const s1 = model.generate('User: hello.', {maxNewTokens: 12, temperature: 0.8, topK: 5, seed: 7});
const s2 = model.generate('User: hello.', {maxNewTokens: 12, temperature: 0.8, topK: 5, seed: 7});
out.sampling.seededA = s1;
out.sampling.seededB = s2;
out.formatting.display = formatTurn('hello.');
out.formatting.encoded = encodeTextForModel(out.formatting.display);
process.stdout.write(JSON.stringify(out));
'''
    r = subprocess.run(["node", "-e", script], cwd=ROOT, input=json.dumps(payload),
                       capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise RuntimeError("node inference harness failed with exit %d" % r.returncode)
    return json.loads(r.stdout)


def py_format_turn(prompt):
    p = str(prompt or "").strip()
    if p.startswith("User:"):
        if "Model:" in p:
            return p
        return p + "\nModel:"
    if p.startswith("User:"):
        p = p[len("User:"):].strip()
    return "User: " + p + "\nModel:"


def py_encode_for_model(text):
    return " ".join(str(text).replace("\n", " ").split())


def py_generate(model, tk, prompt, max_new=32):
    display = py_format_turn(prompt)
    encoded = py_encode_for_model(display)
    ids = [tk.bos_id] + tk.encode(encoded)
    generated = []
    stop = "max_new_tokens"
    for _ in range(max_new):
        window = ids[-128:]
        logits = model.forward(np.array([window], dtype=np.int64)).data[0, -1]
        nid = int(np.argmax(logits))
        if nid == tk.eos_id:
            stop = "eos"
            break
        if nid == tk.ids["User:"]:
            stop = "user_tag"
            break
        if nid == tk.ids["Model:"]:
            stop = "model_tag"
            break
        ids.append(nid)
        generated.append(nid)
        partial = tk.decode(generated)
        if "\n" in partial:
            stop = "newline"
            break
        if "User:" in partial or "Model:" in partial:
            stop = "turn_boundary"
            break
    raw = tk.decode(generated)
    # Same stripping logic as inference.js cleanResponse.
    response = raw.split("\n", 1)[0]
    cut = len(response)
    for tag in ("User:", "Model:"):
        j = response.find(tag)
        if j >= 0:
            cut = min(cut, j)
    response = response[:cut].strip()
    return {
        "inputIds": ids[:len([tk.bos_id] + tk.encode(encoded))],
        "generatedIds": generated,
        "response": response,
        "rawResponse": raw,
        "stopReason": stop,
        "encodedText": encoded,
    }


def logits_metrics(py, js):
    diff = np.abs(py.reshape(-1).astype(np.float64) - js.reshape(-1).astype(np.float64))
    av = py.reshape(-1).astype(np.float64)
    bv = js.reshape(-1).astype(np.float64)
    cos = float(np.dot(av, bv) / (np.linalg.norm(av) * np.linalg.norm(bv)))
    return float(diff.max()), float(diff.mean()), cos


def main():
    print("=" * 78)
    print("TinyAI Step 8 - JS inference parity tests")
    print("=" * 78)
    t_all = time.time()

    print("\n[1] artifacts / Node runtime")
    node_path = shutil.which("node")
    check("node executable available", node_path is not None, "-> %s" % node_path)
    check("inference.js exists", os.path.isfile(os.path.join(ROOT, "inference.js")))
    check("model.bin exists", os.path.isfile(MODEL_BIN), "-> %s" % MODEL_BIN)
    check("model.json exists", os.path.isfile(MODEL_JSON), "-> %s" % MODEL_JSON)
    if node_path is None:
        return 1

    tk = Tokenizer.load()
    q_model, export_meta = model_from_export(MODEL_BIN, MODEL_JSON)

    contexts = {
        "hello_model": [tk.bos_id] + tk.encode("User: hello. Model:"),
        "where_model": [tk.bos_id] + tk.encode("User: where is the book? Model:"),
        "plain_statement": [tk.bos_id] + tk.encode("the old teacher"),
    }
    prompts = ["User: hello.", "User: where is the book?"]
    raw_prompts = ["hello.", "where is the book?"]
    out = js_harness({"contexts": contexts, "prompts": prompts, "rawPrompts": raw_prompts})
    check("node harness returned version", out["nodeVersion"].startswith("v"),
          "-> %s" % out["nodeVersion"])
    check("JS config matches export", out["config"]["vocab_size"] == export_meta["config"]["vocab_size"]
          and out["config"]["d_model"] == export_meta["config"]["d_model"])
    check("model.bin sha256 known", sha256_file(MODEL_BIN) == export_meta["model_bin_sha256"],
          "-> %s" % export_meta["model_bin_sha256"][:16])

    print("\n[2] logit parity: Python quantized model vs inference.js")
    worst_max = 0.0
    worst_mean = 0.0
    worst_cos = 1.0
    for name, ids in contexts.items():
        py_logits = q_model.forward(np.array([ids], dtype=np.int64)).data[0]
        js_logits = np.array(out["contexts"][name]["logits"], dtype=np.float32).reshape(py_logits.shape)
        mx, mean, cos = logits_metrics(py_logits, js_logits)
        worst_max = max(worst_max, mx)
        worst_mean = max(worst_mean, mean)
        worst_cos = min(worst_cos, cos)
        py_arg = int(np.argmax(py_logits[-1]))
        js_arg = int(out["contexts"][name]["argmax"])
        check("%s max_abs < 1e-4" % name, mx < 1e-4,
              "-> max %.8g mean %.8g cos %.12f" % (mx, mean, cos))
        check("%s next-token argmax matches" % name, py_arg == js_arg,
              "-> %d" % py_arg)

    print("\n[3] deterministic greedy generation parity")
    generation_rows = []
    for prompt in prompts:
        py = py_generate(q_model, tk, prompt, max_new=32)
        js = out["generations"][prompt]
        generation_rows.append((prompt, py, js))
        check("%s generated token ids match" % prompt, py["generatedIds"] == js["generatedIds"],
              "-> %s" % js["generatedIds"])
        check("%s response text matches" % prompt, py["response"] == js["response"],
              "-> %r" % js["response"])
        check("%s stop reason matches" % prompt, py["stopReason"] == js["stopReason"],
              "-> %s" % js["stopReason"])
        check("%s input ids match auto-format" % prompt, py["inputIds"] == js["inputIds"],
              "-> %s" % js["inputIds"])
        print("    %s -> %s  [stop=%s]" % (prompt, js["response"], js["stopReason"]))

    print("\n[4] strict stop-token / turn-boundary halting")
    where = out["generations"]["User: where is the book?"]
    check("where prompt stopped at next User tag", where["stopReason"] == "user_tag",
          "-> %s" % where["stopReason"])
    check("generated ids exclude dialogue tags",
          tk.ids["User:"] not in where["generatedIds"] and tk.ids["Model:"] not in where["generatedIds"],
          "-> %s" % where["generatedIds"])
    check("response strips formatting tags", "User:" not in where["response"] and "Model:" not in where["response"],
          "-> %r" % where["response"])
    check("full text has one User and one Model only", where["fullText"].count("User:") == 1
          and where["fullText"].count("Model:") == 1,
          "-> %r" % where["fullText"])
    hello_raw = out["rawPrompts"]["hello."]
    check("raw prompt auto-formats to User/Model", hello_raw["encodedText"] == "User: hello. Model:",
          "-> %r" % hello_raw["encodedText"])
    check("raw prompt returns clean response only", hello_raw["response"] == "hello, i am here.",
          "-> %r" % hello_raw["response"])
    check("display template uses newline", out["formatting"]["display"] == "User: hello.\nModel:",
          "-> %r" % out["formatting"]["display"])
    check("encoded template normalizes newline", out["formatting"]["encoded"] == "User: hello. Model:",
          "-> %r" % out["formatting"]["encoded"])

    print("\n[5] sampling API smoke")
    s1 = out["sampling"]["seededA"]
    s2 = out["sampling"]["seededB"]
    check("seeded top-k sampling deterministic", s1["generatedIds"] == s2["generatedIds"],
          "-> %s" % s1["generatedIds"])
    check("top-k sample produced valid token ids", all(0 <= int(i) < len(tk) for i in s1["generatedIds"]))
    check("sample response is string", isinstance(s1["response"], str),
          "-> %r" % s1["response"])

    # ------------------------------------------------------------------ report
    print("\n" + "=" * 78)
    print("node version       : %s" % out["nodeVersion"])
    print("contexts tested    : %d" % len(contexts))
    print("worst max_abs      : %.8g" % worst_max)
    print("worst mean_abs     : %.8g" % worst_mean)
    print("worst cosine       : %.12f" % worst_cos)
    for prompt, _py, js in generation_rows:
        print("greedy %-28s -> %-32r ids=%s stop=%s" %
              (prompt, js["response"], js["generatedIds"], js["stopReason"]))
    print("sampling example   : %r ids=%s" % (s1["response"], s1["generatedIds"]))
    print("suite time         : %.2f s" % (time.time() - t_all))
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
