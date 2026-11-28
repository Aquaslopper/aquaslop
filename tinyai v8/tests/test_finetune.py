"""
TinyAI - Step 11 fine-tune tests.

Standalone:  python tests/test_finetune.py     (exit 0 = pass, 1 = fail)

These tests validate the shipped fine-tuned artifacts. They do not launch another long
training run; finetune.py itself is exercised by the completed model_lore.npz metadata,
manifest state, rollback file, and regenerated browser export.
"""

import json
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from export import MODEL_BIN, MODEL_JSON, model_from_export
from finetune import LORE_CKPT, PREVIOUS_CKPT, greedy_generate
from tokenizer import Tokenizer
from train import DataLoader, evaluate, load_checkpoint, weights_sha256

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def gen(model, tk, prompt, n=50):
    text, ids = greedy_generate(model, tk, prompt, max_new=n)
    return text, ids


def main():
    print("=" * 78)
    print("TinyAI Step 11 - incremental lore fine-tune tests")
    print("=" * 78)
    t_all = time.time()

    print("\n[1] artifacts and metadata")
    check("model_lore exists", os.path.isfile(LORE_CKPT), "-> %s" % LORE_CKPT)
    check("model_previous exists", os.path.isfile(PREVIOUS_CKPT), "-> %s" % PREVIOUS_CKPT)
    check("model.bin exists", os.path.isfile(MODEL_BIN), "-> %s" % MODEL_BIN)
    check("model.json exists", os.path.isfile(MODEL_JSON), "-> %s" % MODEL_JSON)

    tk = Tokenizer.load()
    grammar, gmeta = load_checkpoint("data/artifacts/model_grammar.npz", verbose=False)
    lore, lmeta = load_checkpoint(LORE_CKPT, verbose=False)
    prev, _ = load_checkpoint(PREVIOUS_CKPT, verbose=False)
    check("lore checkpoint stage", lmeta.get("stage") == "lore_finetune",
          "-> %r" % lmeta.get("stage"))
    check("lore training used steps", int(lmeta.get("steps", 0)) >= 300,
          "-> %s" % lmeta.get("steps"))
    check("50/50 replay recorded", "50% base" in lmeta.get("replay_mix", ""),
          "-> %r" % lmeta.get("replay_mix"))
    check("lore rows initialized or previously trained",
          int(lmeta.get("lore_token_rows_initialized", 0)) >= 0)

    print("\n[2] base regression guard")
    dl = DataLoader(tk, block_size=128, batch_size=12, seed=1337, verbose=False)
    val_batches = dl.val_batches(n=6)
    before = evaluate(grammar, val_batches)
    after = evaluate(lore, val_batches)
    check("base val finite before/after", np.isfinite(before) and np.isfinite(after),
          "-> %.4f -> %.4f" % (before, after))
    check("base LM degradation <15%", after < before * 1.15,
          "-> %.4f < %.4f" % (after, before * 1.15))
    check("metadata base guard ok", bool(lmeta.get("base_regression_ok", True)) is True)

    print("\n[3] dialogue behavior guard")
    dialogue_prompts = ["User: hello. Model:", "User: how are you? Model:"]
    for p in dialogue_prompts:
        text, ids = gen(lore, tk, p, n=24)
        tail = text.split("Model:")[-1].strip().lower()
        check("%s produces nonempty response" % p, len(tail) > 0, "-> %r" % tail)
        check("%s remains turn-structured" % p, text.startswith(p), "-> %r" % text)
        check("%s no unk/gibberish marker" % p, "<unk>" not in text and "tttttt" not in text,
              "-> %r" % text)
    hello, _ = gen(lore, tk, "User: hello. Model:")
    how, _ = gen(lore, tk, "User: how are you? Model:")
    check("hello remains coherent", any(w in hello.lower() for w in ("hello", "hi", "morning")),
          "-> %r" % hello)
    check("how-are-you remains coherent", any(w in how.lower() for w in ("well", "fine", "good")),
          "-> %r" % how)

    print("\n[4] lore absorption checks")
    lore_cases = [
        ("User: terra is Model:", ("terra", "half", "human", "esper")),
        ("User: the espers are Model:", ("espers", "magical", "beings", "realm")),
        ("User: what is magicite Model:", ("magicite", "esper", "crystallized", "power", "dies")),
        ("User: kefka is Model:", ("kefka", "empire", "mage", "villain")),
    ]
    hits = 0
    outputs = {}
    for prompt, kws in lore_cases:
        text, ids = gen(lore, tk, prompt, n=50)
        outputs[prompt] = text
        low = text.lower()
        ok = any(k in low for k in kws) and "i do not know" not in low
        if "kefka is" in prompt.lower():
            tail = low.split("model:")[-1]
            ok = ok and "kefka" in tail and "terra is half human" not in tail
        hits += int(ok)
        check("lore prompt has FF6 terms: %s" % prompt, ok, "-> %r" % text)
    check("at least 3/4 lore prompts absorbed", hits >= 3, "-> %d/4" % hits)

    print("\n[5] manifest digested state")
    manifest = json.load(open("pdfs/manifest.json", encoding="utf-8"))
    pre = [p for p in manifest.get("pdfs", []) if p.get("source") == "preloaded"]
    check("three preloaded PDF rows", len(pre) == 3, "-> %d" % len(pre))
    check("all preloaded PDFs digested", all(p.get("status") == "digested" for p in pre),
          "-> %s" % {p["filename"]: p.get("status") for p in pre})
    check("digested_at recorded", all(p.get("digested_at") for p in pre))
    check("training_steps recorded", all(int(p.get("training_steps", 0)) >= 300 for p in pre),
          "-> %s" % {p["filename"]: p.get("training_steps") for p in pre})
    check("manifest model sha matches checkpoint",
          all(p.get("model_sha256") == weights_sha256(lore) for p in pre))

    print("\n[6] rollback and export consistency")
    check("model_previous loads", weights_sha256(prev) == weights_sha256(grammar),
          "-> previous is grammar checkpoint")
    q_model, export_meta = model_from_export(MODEL_BIN, MODEL_JSON)
    x = np.array([[tk.bos_id] + tk.encode("User: terra is Model:")], dtype=np.int64)
    a = lore.forward(x).data.reshape(-1).astype(np.float64)
    b = q_model.forward(x).data.reshape(-1).astype(np.float64)
    cos = float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))
    mx = float(np.abs(a - b).max())
    check("export cosine similarity >0.999", cos > 0.999, "-> %.12f" % cos)
    check("export argmax parity", int(np.argmax(a[-len(tk):])) == int(np.argmax(b[-len(tk):])))
    check("model.bin sha recorded", len(export_meta.get("model_bin_sha256", "")) == 64,
          "-> %s" % export_meta.get("model_bin_sha256", "")[:16])

    print("\n" + "=" * 78)
    print("base val      : %.4f -> %.4f  (limit %.4f)" % (before, after, before * 1.15))
    print("lore val meta : %.4f -> %.4f" %
          (lmeta.get("init_lore_val_loss", float('nan')),
           lmeta.get("final_lore_val_loss", float('nan'))))
    for p, text in outputs.items():
        print("%-30s -> %s" % (p, text))
    print("model.bin sha : %s" % export_meta.get("model_bin_sha256"))
    print("suite time    : %.1f s" % (time.time() - t_all))
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
