"""
TinyAI - Step 6/11 sanity tests (int8 export format).

Standalone:  python tests/test_export.py     (exit 0 = pass, 1 = fail)

  1. export files          model.bin/model.json created from current best checkpoint
  2. binary layout         offsets/nbytes exactly match declared tensor spans
  3. quantization policy   non-LN tensors int8; LayerNorm tensors float32
  4. numerical parity      de-quantized export logits cosine similarity > 0.999
  5. inference consistency greedy token sequences remain coherent and match float model
  6. integrity            model.bin SHA-256 verified; corrupted binary rejected
"""

import hashlib
import json
import math
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from export import (MODEL_BIN, MODEL_JSON, default_checkpoint, export,
                    is_layernorm_param, load_export, model_from_export,
                    sha256_file)
from tokenizer import TOKENIZER_PATH, Tokenizer
from train import load_checkpoint

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def greedy_tokens(model, tokenizer, prompt, max_new=24):
    ids = [tokenizer.bos_id] + tokenizer.encode(prompt)
    out = []
    for _ in range(max_new):
        x = np.array([ids[-128:]], dtype=np.int64)
        logits = model.forward(x).data[0, -1]
        nid = int(np.argmax(logits))
        if nid == tokenizer.eos_id:
            break
        ids.append(nid)
        out.append(nid)
    return out, tokenizer.decode(ids)


def logits_metrics(a, b):
    av = a.reshape(-1).astype(np.float64)
    bv = b.reshape(-1).astype(np.float64)
    cos = float(np.dot(av, bv) / (np.linalg.norm(av) * np.linalg.norm(bv)))
    return {
        "cos": cos,
        "max_abs": float(np.max(np.abs(av - bv))),
        "mean_abs": float(np.mean(np.abs(av - bv))),
    }


def main():
    print("=" * 78)
    print("TinyAI Step 6 - quantized export tests")
    print("=" * 78)
    t_all = time.time()

    # ------------------------------------------------------------ [1] export files
    print("\n[1] export files")
    meta = export(verbose=False)
    check("model.bin exists", os.path.isfile(MODEL_BIN), "-> %s" % MODEL_BIN)
    check("model.json exists", os.path.isfile(MODEL_JSON), "-> %s" % MODEL_JSON)
    check("tokenizer.json exists", os.path.isfile(TOKENIZER_PATH), "-> %s" % TOKENIZER_PATH)

    bin_bytes = os.path.getsize(MODEL_BIN)
    json_bytes = os.path.getsize(MODEL_JSON)
    tok_bytes = os.path.getsize(TOKENIZER_PATH)
    payload = bin_bytes + json_bytes + tok_bytes
    check("model.bin is compact", bin_bytes < 1_250_000,
          "-> %d bytes (%.2f MiB)" % (bin_bytes, bin_bytes / (1024.0 * 1024.0)))
    check("runtime payload under ~1.25 MiB", payload < int(1.25 * 1024 * 1024),
          "-> %d bytes (%.2f MiB)" % (payload, payload / (1024.0 * 1024.0)))

    # ------------------------------------------------------------ [2] binary layout
    print("\n[2] binary layout assertions")
    with open(MODEL_JSON, "r", encoding="ascii") as f:
        j = json.load(f)
    tensors = j["tensors"]
    order = j["tensor_order"]
    declared = sum(int(tensors[n]["nbytes"]) for n in order)
    check("declared bytes equal model.bin size", declared == bin_bytes,
          "-> %d == %d" % (declared, bin_bytes))
    check("metadata declared bytes agree", j["sizes"]["declared_tensor_bytes"] == bin_bytes)
    check("model.bin sha256 matches json", sha256_file(MODEL_BIN) == j["model_bin_sha256"],
          "-> %s" % j["model_bin_sha256"][:16])

    cursor = 0
    contiguous = True
    type_sizes_ok = True
    for name in order:
        t = tensors[name]
        shape = tuple(int(x) for x in t["shape"])
        nelem = int(np.prod(shape))
        nbytes = int(t["nbytes"])
        if int(t["offset"]) != cursor:
            contiguous = False
        cursor += nbytes
        if t["dtype"] == "int8":
            type_sizes_ok = type_sizes_ok and (nbytes == nelem)
        elif t["dtype"] == "float32":
            type_sizes_ok = type_sizes_ok and (nbytes == nelem * 4)
        else:
            type_sizes_ok = False
    check("offsets are contiguous and gap-free", contiguous and cursor == bin_bytes,
          "-> final cursor %d" % cursor)
    check("dtype byte spans are exact", type_sizes_ok)
    check("all 52 tensors declared", len(order) == 52 and len(tensors) == 52,
          "-> %d" % len(order))
    check("architecture metadata present",
          all(k in j["config"] for k in ("n_layer", "n_head", "d_model", "vocab_size", "block_size")))
    check("layer layout has 4 blocks", len(j["layers"]) == 4)
    check("lm head is tied to wte", j["tied_lm_head"] == "wte")

    # ------------------------------------------------------------ [3] quantization policy
    print("\n[3] quantization policy")
    ln_float = all(tensors[n]["dtype"] == "float32" for n in order if is_layernorm_param(n))
    non_ln_i8 = all(tensors[n]["dtype"] == "int8" for n in order if not is_layernorm_param(n))
    check("LayerNorm params are float32", ln_float)
    check("all non-LayerNorm tensors are int8", non_ln_i8)
    check("expected dtype counts", j["stats"]["dtype_counts"] == {"float32": 18, "int8": 34},
          "-> %s" % j["stats"]["dtype_counts"])
    check("all int8 scales positive",
          all(float(tensors[n]["scale"]) > 0.0 for n in order if tensors[n]["dtype"] == "int8"))
    check("quantization error bounded", j["stats"]["max_quant_error"] < 0.002,
          "-> %.6f" % j["stats"]["max_quant_error"])

    arrays, loaded_meta = load_export()
    check("load_export returns every tensor", len(arrays) == 52)
    check("embedding shape restored", arrays["wte"].shape == (3000, 128),
          "-> %s" % (arrays["wte"].shape,))
    check("qkv weight shape restored", arrays["h0.attn.w"].shape == (128, 384))

    # ------------------------------------------------------------ [4] numerical parity
    print("\n[4] numerical parity")
    float_model, _ = load_checkpoint(default_checkpoint(), verbose=False)
    q_model, _ = model_from_export()
    tk = Tokenizer.load()

    rng = np.random.default_rng(123)
    random_x = rng.integers(0, len(tk), size=(4, 32), dtype=np.int64)
    prompt_x = np.array([[tk.bos_id] + tk.encode("User: where is the book?")], dtype=np.int64)
    hello_x = np.array([[tk.bos_id] + tk.encode("User: hello.")], dtype=np.int64)
    metrics = []
    for label, x in (("random", random_x), ("where", prompt_x), ("hello", hello_x)):
        a = float_model.forward(x).data
        b = q_model.forward(x).data
        m = logits_metrics(a, b)
        metrics.append(m)
        ok = (m["cos"] > 0.999) or (m["max_abs"] < 0.05)
        check("%s logits parity" % label, ok,
              "-> cos %.8f, max %.4f, mean %.4f" % (m["cos"], m["max_abs"], m["mean_abs"]))
    check("mean abs logit error small", max(m["mean_abs"] for m in metrics) < 0.04,
          "-> max mean %.5f" % max(m["mean_abs"] for m in metrics))

    # ------------------------------------------------------------ [5] inference consistency
    print("\n[5] inference consistency")
    for prompt in ("User: hello.", "User: where is the book?"):
        ftok, ftxt = greedy_tokens(float_model, tk, prompt)
        qtok, qtxt = greedy_tokens(q_model, tk, prompt)
        check("%s token sequence matches" % prompt, qtok == ftok,
              "-> %s" % qtok[:12])
        check("%s output keeps prompt" % prompt, qtxt.startswith(prompt),
              "-> %r" % qtxt)
        check("%s output has Model turn" % prompt, "Model:" in qtxt,
              "-> %r" % qtxt)
        check("%s output has no <unk>" % prompt, "<unk>" not in qtxt)
        print("    %s -> %s" % (prompt, qtxt))

    # ------------------------------------------------------------ [6] integrity
    print("\n[6] binary integrity")
    raw = open(MODEL_BIN, "rb").read()
    check("sha256 helper agrees with hashlib",
          sha256_file(MODEL_BIN) == hashlib.sha256(raw).hexdigest())
    corrupt = os.path.join(ROOT, "data", "artifacts", "_model_corrupt.bin")
    with open(corrupt, "wb") as f:
        f.write(raw[:-1] + bytes([raw[-1] ^ 0x01]))
    try:
        load_export(corrupt, MODEL_JSON, verify_sha=True)
        caught = False
    except AssertionError:
        caught = True
    check("corrupted model.bin rejected by sha256", caught)
    if os.path.exists(corrupt):
        os.remove(corrupt)

    # ------------------------------------------------------------ report
    print("\n" + "=" * 78)
    print("model.bin    : %d bytes (%.2f MB / %.2f MiB)" %
          (bin_bytes, bin_bytes / 1e6, bin_bytes / (1024.0 * 1024.0)))
    print("model.json   : %d bytes" % json_bytes)
    print("tokenizer    : %d bytes" % tok_bytes)
    print("payload      : %d bytes (%.2f MB / %.2f MiB)" %
          (payload, payload / 1e6, payload / (1024.0 * 1024.0)))
    print("best cosine  : %.8f" % max(m["cos"] for m in metrics))
    print("worst cosine : %.8f" % min(m["cos"] for m in metrics))
    print("suite time   : %.1f s" % (time.time() - t_all))
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
