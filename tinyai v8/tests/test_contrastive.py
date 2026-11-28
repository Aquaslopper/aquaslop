"""
TinyAI - Step 5 sanity tests (contrastive grammar objective).

Standalone:  python tests/test_contrastive.py     (exit 0 = pass, 1 = fail)

  1. corruption validity     targeted 1-3 word edits, all four rules covered
  2. contrastive op          hinge loss gradients push clean up / corrupted down
  3. pre-training scoring    random-init is ~chance; base checkpoint measurement logged
  4. post-training scoring   model_grammar prefers clean on >85% held-out pairs
  5. LM regression guard     grammar checkpoint val loss <= base * 1.10
  6. checkpoint integrity    round-trip exact; SHA-256 catches corruption

Important empirical note:
The Step 5 directive expected the Step 4 base checkpoint to score clean vs corrupted
near chance (~50%).  The actual trained base checkpoint does NOT: LM-only training on a
100%-grammatical corpus already prefers clean lines strongly.  This suite therefore
asserts chance behaviour on RANDOM weights (to prove the metric is neutral), records the
base checkpoint's true pre-contrastive accuracy, and applies the >85% acceptance gate to
the grammar-fine-tuned checkpoint.
"""

import math
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from autograd import Tensor, contrastive_margin_loss
from corruption import RULES, corpus_lines, make_pairs, word_diff
from corpus import utterance_of
from model import Config, TinyTransformer
from tokenizer import Tokenizer
from train import CKPT_PATH, DataLoader, evaluate, load_checkpoint, weights_sha256
from train_grammar import GRAMMAR_CKPT, PairLoader, pack_lines, score_pairs

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def main():
    print("=" * 78)
    print("TinyAI Step 5 - contrastive grammar tests")
    print("=" * 78)
    t_all = time.time()
    tk = Tokenizer.load()

    # ------------------------------------------------------------ [1] corruptions
    print("\n[1] corruption validity")
    lines = corpus_lines()
    pairs = make_pairs(lines, seed=1337)
    check("corruptible coverage high", len(pairs) > 0.95 * len(lines),
          "-> %d / %d lines" % (len(pairs), len(lines)))
    rules = sorted(set(r for _, _, r in pairs))
    check("all four rule families present", rules == sorted(RULES), "-> %s" % rules)
    check("deterministic generation", pairs[:200] == make_pairs(lines, seed=1337)[:200])

    diffs = []
    same_token_len = 0
    order_diffs = []
    for clean, bad, rule in pairs:
        cw = utterance_of(clean).split()
        bw = utterance_of(bad).split()
        diffs.append(word_diff(cw, bw))
        if len(tk.encode(clean)) == len(tk.encode(bad)):
            same_token_len += 1
        if rule == "ORDER":
            order_diffs.append(word_diff(cw, bw))
    check("every corruption changes the line", all(c != b for c, b, _ in pairs))
    check("word count preserved", all(len(utterance_of(c).split()) == len(utterance_of(b).split())
                                      for c, b, _ in pairs))
    check("edits are targeted (1-3 words)", all(1 <= d <= 3 for d in diffs),
          "-> min=%d max=%d" % (min(diffs), max(diffs)))
    check("single-substitution rules make one edit",
          all(word_diff(utterance_of(c).split(), utterance_of(b).split()) == 1
              for c, b, r in pairs if r in ("SVA", "DETN", "TENSE")))
    check("word-order rule is a local two-word swap",
          order_diffs and all(d == 2 for d in order_diffs),
          "-> %d ORDER pairs" % len(order_diffs))
    check("token lengths are usually identical", same_token_len > 0.90 * len(pairs),
          "-> %.1f%%" % (100 * same_token_len / len(pairs)))

    for rule in RULES:
        ex = next((p for p in pairs if p[2] == rule), None)
        if ex:
            print("    %-6s %s  ->  %s" % (rule, ex[0], ex[1]))

    # ------------------------------------------------------------ [2] op gradients
    print("\n[2] contrastive hinge op")
    clean = Tensor(np.zeros((1, 2, 3), dtype=np.float32), requires_grad=True, name="clean")
    bad = Tensor(np.zeros((1, 2, 3), dtype=np.float32), requires_grad=True, name="bad")
    targets = np.array([[1, 2]], dtype=np.int64)
    loss = contrastive_margin_loss(clean, targets, bad, targets, margin=1.0)
    lv = float(loss.data)
    loss.backward()
    check("hinge is active at equal scores", abs(lv - 1.0) < 1e-6, "-> %.6f" % lv)
    check("clean target logits get negative gradient",
          clean.grad[0, 0, 1] < 0 and clean.grad[0, 1, 2] < 0,
          "-> %.4f %.4f" % (clean.grad[0, 0, 1], clean.grad[0, 1, 2]))
    check("corrupted target logits get positive gradient",
          bad.grad[0, 0, 1] > 0 and bad.grad[0, 1, 2] > 0,
          "-> %.4f %.4f" % (bad.grad[0, 0, 1], bad.grad[0, 1, 2]))
    check("logit gradients sum to zero per distribution",
          abs(float(clean.grad.sum())) < 1e-5 and abs(float(bad.grad.sum())) < 1e-5)

    inactive_clean = Tensor(np.zeros((1, 1, 3), dtype=np.float32), requires_grad=True)
    inactive_bad = Tensor(np.zeros((1, 1, 3), dtype=np.float32), requires_grad=True)
    inactive_clean.data[0, 0, 1] = 8.0       # clean already much better
    inactive_bad.data[0, 0, 1] = -8.0
    inactive = contrastive_margin_loss(inactive_clean, np.array([[1]]),
                                       inactive_bad, np.array([[1]]), margin=1.0)
    ilv = float(inactive.data)
    inactive.backward()
    check("inactive hinge returns zero", ilv == 0.0, "-> %.6f" % ilv)
    check("inactive hinge gives no gradient",
          inactive_clean.grad is None and inactive_bad.grad is None)

    # ------------------------------------------------------------ [3] pre-training scoring
    print("\n[3] pre-training scoring discrimination")
    pl = PairLoader(tk, batch_size=8, block_size=128, seed=1337, verbose=False)
    val_pairs = pl.val_subset(128)
    rand_model = TinyTransformer(Config(vocab_size=len(tk), n_layer=2, d_model=32,
                                        n_head=4, d_ff=64, block_size=128, seed=202))
    rand_score = score_pairs(rand_model, tk, val_pairs, margin=1.5, block_size=128)
    check("random-init baseline is near chance",
          0.25 <= rand_score["accuracy"] <= 0.75,
          "-> %.1f%% clean-preferred" % (100 * rand_score["accuracy"]))

    base_model, base_meta = load_checkpoint(CKPT_PATH, verbose=False)
    base_score = score_pairs(base_model, tk, val_pairs, margin=1.5, block_size=128)
    check("base checkpoint pre-contrastive measurement recorded",
          0.0 <= base_score["accuracy"] <= 1.0,
          "-> %.1f%% clean-preferred, hinge %.4f"
          % (100 * base_score["accuracy"], base_score["contrastive_loss"]))
    check("base is already grammar-sensitive (empirical deviation from ~50%)",
          base_score["accuracy"] > 0.85,
          "-> %.1f%%" % (100 * base_score["accuracy"]))

    # ------------------------------------------------------------ [4] post-training scoring
    print("\n[4] post-training scoring discrimination")
    check("grammar checkpoint exists", os.path.isfile(GRAMMAR_CKPT), "-> %s" % GRAMMAR_CKPT)
    if os.path.isfile(GRAMMAR_CKPT):
        grammar_model, grammar_meta = load_checkpoint(GRAMMAR_CKPT, verbose=False)
        grammar_score = score_pairs(grammar_model, tk, val_pairs, margin=1.5, block_size=128)
        check("post-training prefers clean >85%",
              grammar_score["accuracy"] > 0.85,
              "-> %.1f%%" % (100 * grammar_score["accuracy"]))
        check("contrastive hinge did not get worse",
              grammar_score["contrastive_loss"] <= base_score["contrastive_loss"] + 1e-5,
              "-> %.4f <= %.4f" % (grammar_score["contrastive_loss"],
                                    base_score["contrastive_loss"]))
        check("minimum held-out gap is not pathological",
              grammar_score["min_gap"] > -0.25,
              "-> min %.4f nats/token" % grammar_score["min_gap"])
        for r, acc in sorted(grammar_score["by_rule_accuracy"].items()):
            check("rule %s accuracy >85%%" % r, acc > 0.85, "-> %.1f%%" % (100 * acc))
    else:
        grammar_model, grammar_meta, grammar_score = None, {}, {}

    # ------------------------------------------------------------ [5] LM regression
    print("\n[5] LM regression guard")
    if grammar_model is not None:
        dl = DataLoader(tk, block_size=128, batch_size=12, seed=1337, verbose=False)
        val_batches = dl.val_batches(n=6)
        base_val = float(base_meta.get("final_val_loss", 1.3547))
        grammar_val = evaluate(grammar_model, val_batches)
        limit = base_val * 1.10
        check("grammar LM val loss finite", math.isfinite(grammar_val), "-> %.4f" % grammar_val)
        check("LM degradation <=10%", grammar_val <= limit,
              "-> %.4f <= %.4f" % (grammar_val, limit))
        if grammar_meta:
            check("checkpoint metadata records LM guard",
                  bool(grammar_meta.get("lm_regression_ok", False)) is True)
            check("checkpoint metadata records lambda",
                  abs(float(grammar_meta.get("lambda_contrastive", -1)) - 0.3) < 1e-9)

    # ------------------------------------------------------------ [6] checkpoint integrity
    print("\n[6] checkpoint round-trip")
    if grammar_model is not None:
        m2, meta2 = load_checkpoint(GRAMMAR_CKPT, verbose=False)
        check("sha256 verifies on reload", weights_sha256(m2) == weights_sha256(grammar_model),
              "-> %s" % weights_sha256(m2)[:16])
        rng = np.random.default_rng(9)
        x = rng.integers(0, len(tk), size=(2, 16), dtype=np.int64)
        y = rng.integers(0, len(tk), size=(2, 16), dtype=np.int64)
        loss1 = float(grammar_model.loss(x, y).data)
        loss2 = float(m2.loss(x, y).data)
        logits1 = grammar_model.forward(x).data
        logits2 = m2.forward(x).data
        check("loss bit-identical", loss1 == loss2, "-> %.10f == %.10f" % (loss1, loss2))
        check("logits bit-identical", np.array_equal(logits1, logits2),
              "-> max |delta| %.3e" % float(np.abs(logits1 - logits2).max()))

        tmp = os.path.join(ROOT, "data", "artifacts", "_test_grammar_corrupt.npz")
        z = dict(np.load(GRAMMAR_CKPT, allow_pickle=False))
        z["wte"] = z["wte"] + np.float32(1.0)
        np.savez(tmp, **z)
        try:
            load_checkpoint(tmp, verbose=False)
            caught = False
        except AssertionError:
            caught = True
        check("corrupted grammar weights rejected by sha256", caught)
        if os.path.exists(tmp):
            os.remove(tmp)

    # ------------------------------------------------------------ report
    print("\n" + "=" * 78)
    print("corruptions  : %d pairs from %d unique lines" % (len(pairs), len(lines)))
    print("random acc   : %.1f%%" % (100 * rand_score["accuracy"]))
    print("base acc     : %.1f%% | hinge %.4f | mean gap %.4f" %
          (100 * base_score["accuracy"], base_score["contrastive_loss"], base_score["mean_gap"]))
    if grammar_score:
        print("grammar acc  : %.1f%% | hinge %.4f | mean gap %.4f" %
              (100 * grammar_score["accuracy"], grammar_score["contrastive_loss"],
               grammar_score["mean_gap"]))
    print("suite time   : %.1f s" % (time.time() - t_all))
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
