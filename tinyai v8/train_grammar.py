"""
TinyAI - Step 5: joint LM + contrastive grammar fine-tuning.

This stage starts from data/artifacts/model_base.npz and adds a margin-ranking
objective over clean/corrupted sentence pairs.  It does NOT change the architecture,
tokenizer, or base corpus.  Gradients from the contrastive hinge flow through the same
LM logits, baking grammar preference into the shared transformer trunk.

Run:
  python3 train_grammar.py --steps 300 --lambda-contrastive 0.3 --margin 1.5

Output:
  data/artifacts/model_grammar.npz
"""

import argparse
import math
import os
import time
from collections import Counter, defaultdict

import numpy as np

import autograd as ag
from corruption import RULES, corpus_lines, make_pairs, word_diff
from corpus import utterance_of
from tokenizer import Tokenizer
from train import (ARTIFACTS, CKPT_PATH, AdamW, DataLoader, evaluate,
                   load_checkpoint, lr_schedule, save_checkpoint)

GRAMMAR_CKPT = os.path.join(ARTIFACTS, "model_grammar.npz")


# ======================================================================================
# Pair packing + scoring
# ======================================================================================


def pack_lines(tokenizer, lines, block_size=128):
    """Pack variable-length lines as next-token LM arrays with ignored padding."""
    seqs = []
    for line in lines:
        seq = [tokenizer.bos_id] + tokenizer.encode(line) + [tokenizer.eos_id]
        assert len(seq) - 1 <= block_size, \
            "encoded line exceeds block_size: %d > %d  %r" % (len(seq) - 1, block_size, line)
        seqs.append(seq)
    T = max(len(s) - 1 for s in seqs)
    x = np.full((len(seqs), T), tokenizer.pad_id, dtype=np.int64)
    y = np.full((len(seqs), T), -1, dtype=np.int64)
    for i, s in enumerate(seqs):
        n = len(s) - 1
        x[i, :n] = s[:-1]
        y[i, :n] = s[1:]
    return x, y


class PairLoader(object):
    """Deterministic train/validation split over clean-vs-corrupted line pairs."""

    def __init__(self, tokenizer, batch_size=8, block_size=128, val_frac=0.10,
                 seed=1337, verbose=True):
        self.tk = tokenizer
        self.bs = batch_size
        self.block = block_size
        self.rng = np.random.default_rng(seed + 17)

        pairs = make_pairs(corpus_lines(), seed=seed)
        assert pairs, "no corruptible pairs generated"
        perm = np.random.default_rng(seed).permutation(len(pairs))
        n_val = max(64, int(len(pairs) * val_frac))
        val_idx = set(int(i) for i in perm[:n_val])
        self.val_pairs = [pairs[i] for i in range(len(pairs)) if i in val_idx]
        self.train_pairs = [pairs[i] for i in range(len(pairs)) if i not in val_idx]

        if verbose:
            tr = Counter(r for _, _, r in self.train_pairs)
            va = Counter(r for _, _, r in self.val_pairs)
            print("[pairs] total             : %d" % len(pairs))
            print("[pairs] train / val       : %d / %d" % (len(self.train_pairs), len(self.val_pairs)))
            print("[pairs] train rule mix    : %s" % dict(sorted(tr.items())))
            print("[pairs] val rule mix      : %s" % dict(sorted(va.items())))
            edits = Counter(word_diff(utterance_of(c).split(), utterance_of(b).split())
                            for c, b, _ in pairs)
            print("[pairs] edits per pair    : %s" % dict(sorted(edits.items())))

    def batch(self):
        idx = self.rng.integers(0, len(self.train_pairs), size=self.bs)
        batch = [self.train_pairs[int(i)] for i in idx]
        clean = [p[0] for p in batch]
        bad = [p[1] for p in batch]
        rules = [p[2] for p in batch]
        cx, cy = pack_lines(self.tk, clean, self.block)
        bx, by = pack_lines(self.tk, bad, self.block)
        return cx, cy, bx, by, rules

    def val_subset(self, n=None):
        if n is None or n >= len(self.val_pairs):
            return list(self.val_pairs)
        return list(self.val_pairs[:n])


# --------------------------------------------------------------------------------------
# Numpy-only scoring helpers (no gradient). Scores are mean log-probability per token.
# --------------------------------------------------------------------------------------


def sequence_nll_np(logits, targets, ignore_index=-1):
    z = logits.astype(np.float64) - logits.astype(np.float64).max(axis=-1, keepdims=True)
    logp = z - np.log(np.exp(z).sum(axis=-1, keepdims=True))
    keep = targets != ignore_index
    safe = np.clip(targets, 0, logits.shape[-1] - 1)
    b = np.arange(targets.shape[0])[:, None]
    t = np.arange(targets.shape[1])[None, :]
    nll = -(logp[b, t, safe] * keep).sum(axis=1)
    denom = np.maximum(keep.sum(axis=1), 1)
    return nll / denom


def score_pairs(model, tokenizer, pairs, margin=1.5, batch_size=32, block_size=128):
    """Return contrastive discrimination metrics over held-out pairs."""
    gaps = []
    by_rule = defaultdict(lambda: [0, 0])   # correct, total
    hinges = []
    for lo in range(0, len(pairs), batch_size):
        chunk = pairs[lo:lo + batch_size]
        clean = [p[0] for p in chunk]
        bad = [p[1] for p in chunk]
        rules = [p[2] for p in chunk]
        cx, cy = pack_lines(tokenizer, clean, block_size)
        bx, by = pack_lines(tokenizer, bad, block_size)
        nll_c = sequence_nll_np(model.forward(cx).data, cy)
        nll_b = sequence_nll_np(model.forward(bx).data, by)
        gap = (-nll_c) - (-nll_b)           # score_clean - score_bad
        hinge = np.maximum(0.0, margin - gap)
        gaps.extend([float(x) for x in gap])
        hinges.extend([float(x) for x in hinge])
        for g, r in zip(gap, rules):
            by_rule[r][0] += int(g > 0.0)
            by_rule[r][1] += 1
    gaps = np.array(gaps, dtype=np.float64)
    hinges = np.array(hinges, dtype=np.float64)
    return {
        "n_pairs": int(len(gaps)),
        "accuracy": float(np.mean(gaps > 0.0)) if len(gaps) else 0.0,
        "margin_accuracy": float(np.mean(gaps >= margin)) if len(gaps) else 0.0,
        "mean_gap": float(gaps.mean()) if len(gaps) else 0.0,
        "min_gap": float(gaps.min()) if len(gaps) else 0.0,
        "p05_gap": float(np.percentile(gaps, 5)) if len(gaps) else 0.0,
        "contrastive_loss": float(hinges.mean()) if len(hinges) else 0.0,
        "by_rule_accuracy": {r: (c / max(t, 1)) for r, (c, t) in sorted(by_rule.items())},
    }


# ======================================================================================
# Training
# ======================================================================================


def train_grammar(steps=300, lm_batch_size=12, pair_batch_size=8, block_size=128,
                  lr_max=5e-4, warmup=50, weight_decay=0.01,
                  lambda_contrastive=0.3, margin=1.5,
                  log_every=25, eval_every=50,
                  base_path=CKPT_PATH, out_path=GRAMMAR_CKPT,
                  verbose=True):
    assert os.path.isfile(base_path), "missing base checkpoint: %s" % base_path
    t_all = time.time()
    tk = Tokenizer.load()
    model, base_meta = load_checkpoint(base_path, verbose=verbose)
    base_val = float(base_meta.get("final_val_loss", 1.3547))

    dl = DataLoader(tk, block_size=block_size, batch_size=lm_batch_size,
                    seed=1337, verbose=verbose)
    pair_loader = PairLoader(tk, batch_size=pair_batch_size, block_size=block_size,
                             seed=1337, verbose=verbose)
    val_batches = dl.val_batches(n=6)
    val_pairs = pair_loader.val_subset()

    init_lm_val = evaluate(model, val_batches)
    init_disc = score_pairs(model, tk, val_pairs, margin=margin, block_size=block_size)
    init_joint = init_lm_val + lambda_contrastive * init_disc["contrastive_loss"]

    best = {
        "joint": init_joint,
        "lm_val": init_lm_val,
        "contrastive_val": init_disc["contrastive_loss"],
        "acc": init_disc["accuracy"],
        "step": 0,
        "weights": {n: p.data.copy() for n, p in model.named_parameters()},
    }

    opt = AdamW(model.parameters(), lr=lr_max, weight_decay=weight_decay)
    history = []
    tokens_done = 0

    if verbose:
        print("[step5] base val loss     : %.4f" % base_val)
        print("[step5] init lm val       : %.4f" % init_lm_val)
        print("[step5] init contrast acc : %.1f%%  margin>=%.2f: %.1f%%  hinge %.4f"
              % (100 * init_disc["accuracy"], margin,
                 100 * init_disc["margin_accuracy"], init_disc["contrastive_loss"]))
        print("[step5] objective         : total = lm + %.2f * contrastive" % lambda_contrastive)
        print("[step5] margin            : %.3f nats/token" % margin)
        print("-" * 78)
        print("%6s %9s %9s %9s %9s %9s %9s" %
              ("step", "lm", "contr", "total", "lr", "gn", "tok/s"))

    t_loop = time.time()
    for step in range(steps):
        lr = lr_schedule(step, steps, lr_max, warmup=warmup, min_ratio=0.1)
        opt.zero_grad()

        xb, yb = dl.batch()
        lm_loss = model.loss(xb, yb)

        cx, cy, bx, by, _rules = pair_loader.batch()
        clean_logits = model.forward(cx)
        bad_logits = model.forward(bx)
        c_loss = ag.contrastive_margin_loss(clean_logits, cy, bad_logits, by,
                                            margin=margin)
        total_loss = ag.add(lm_loss, ag.scale(c_loss, lambda_contrastive))

        # Capture scalars BEFORE backward; backward frees non-leaf tape data.
        lv = float(lm_loss.data)
        cv = float(c_loss.data)
        tv = float(total_loss.data)

        total_loss.backward()
        gn_before = opt.global_grad_norm()
        opt.clip_grad_norm(1.0)
        opt.step(lr=lr)

        tokens_done += int(xb.size + cx.size + bx.size)
        elapsed = max(time.time() - t_loop, 1e-9)
        history.append({"step": step, "lm_loss": lv, "contrastive_loss": cv,
                        "total_loss": tv, "lr": lr, "grad_norm": gn_before})

        if verbose and (step % log_every == 0 or step == steps - 1):
            print("%6d %9.4f %9.4f %9.4f %9.2e %9.3f %9.0f" %
                  (step, lv, cv, tv, lr, gn_before, tokens_done / elapsed))

        if eval_every and (step + 1) % eval_every == 0 and step + 1 < steps:
            lm_val = evaluate(model, val_batches)
            disc = score_pairs(model, tk, val_pairs, margin=margin, block_size=block_size)
            joint = lm_val + lambda_contrastive * disc["contrastive_loss"]
            ok_lm = lm_val <= base_val * 1.10
            star = ""
            if ok_lm and joint < best["joint"]:
                best.update({
                    "joint": joint,
                    "lm_val": lm_val,
                    "contrastive_val": disc["contrastive_loss"],
                    "acc": disc["accuracy"],
                    "step": step + 1,
                    "weights": {n: p.data.copy() for n, p in model.named_parameters()},
                })
                star = " *best*"
            if verbose:
                print("%6s lm %.4f | contr %.4f | joint %.4f | acc %.1f%% | marg %.1f%%%s" %
                      ("eval", lm_val, disc["contrastive_loss"], joint,
                       100 * disc["accuracy"], 100 * disc["margin_accuracy"], star))

    last_lm_val = evaluate(model, val_batches)
    last_disc = score_pairs(model, tk, val_pairs, margin=margin, block_size=block_size)
    last_joint = last_lm_val + lambda_contrastive * last_disc["contrastive_loss"]
    if last_lm_val <= base_val * 1.10 and last_joint < best["joint"]:
        best.update({
            "joint": last_joint,
            "lm_val": last_lm_val,
            "contrastive_val": last_disc["contrastive_loss"],
            "acc": last_disc["accuracy"],
            "step": steps,
            "weights": {n: p.data.copy() for n, p in model.named_parameters()},
        })

    restored = False
    if best["weights"] is not None and best["step"] != steps:
        # Restore the best validation-joint weights subject to the LM-regression guard.
        for n, p in model.named_parameters():
            p.data = best["weights"][n]
        restored = True

    final_lm_val = evaluate(model, val_batches)
    final_disc = score_pairs(model, tk, val_pairs, margin=margin, block_size=block_size)
    final_joint = final_lm_val + lambda_contrastive * final_disc["contrastive_loss"]
    elapsed_total = time.time() - t_loop

    recent = history[-20:] if len(history) >= 20 else history
    train_lm = float(np.mean([h["lm_loss"] for h in recent]))
    train_c = float(np.mean([h["contrastive_loss"] for h in recent]))
    train_total = float(np.mean([h["total_loss"] for h in recent]))

    meta = {
        "stage": "grammar_contrastive",
        "base_checkpoint": os.path.abspath(base_path),
        "base_val_loss": base_val,
        "initial_lm_val_loss": init_lm_val,
        "initial_contrastive_accuracy": init_disc["accuracy"],
        "initial_margin_accuracy": init_disc["margin_accuracy"],
        "initial_contrastive_loss": init_disc["contrastive_loss"],
        "final_lm_val_loss": final_lm_val,
        "final_contrastive_accuracy": final_disc["accuracy"],
        "final_margin_accuracy": final_disc["margin_accuracy"],
        "final_contrastive_loss": final_disc["contrastive_loss"],
        "final_joint_val_loss": final_joint,
        "last_lm_val_loss": last_lm_val,
        "last_contrastive_loss": last_disc["contrastive_loss"],
        "last_joint_val_loss": last_joint,
        "best_val_step": best["step"],
        "rolled_back": restored,
        "lambda_contrastive": lambda_contrastive,
        "margin": margin,
        "steps": steps,
        "tokens_seen_including_pairs": int(tokens_done),
        "seconds": elapsed_total,
        "tokens_per_sec": tokens_done / max(elapsed_total, 1e-9),
        "train_lm_loss_last20": train_lm,
        "train_contrastive_loss_last20": train_c,
        "train_total_loss_last20": train_total,
        "lm_regression_limit": base_val * 1.10,
        "lm_regression_ok": bool(final_lm_val <= base_val * 1.10),
    }

    if verbose:
        print("-" * 78)
        print("[step5] last lm val       : %.4f" % last_lm_val)
        print("[step5] last contrast val : %.4f  acc %.1f%%  margin %.1f%%" %
              (last_disc["contrastive_loss"], 100 * last_disc["accuracy"],
               100 * last_disc["margin_accuracy"]))
        if restored:
            print("[step5] ROLLED BACK       : to step %d (joint %.4f)" %
                  (best["step"], best["joint"]))
        print("[step5] final lm val      : %.4f  (limit %.4f)" %
              (final_lm_val, base_val * 1.10))
        print("[step5] final contrast    : %.4f  acc %.1f%%  margin %.1f%%" %
              (final_disc["contrastive_loss"], 100 * final_disc["accuracy"],
               100 * final_disc["margin_accuracy"]))
        print("[step5] final joint val   : %.4f" % final_joint)
        print("[step5] wall time         : %.1f s (%.2f min)" %
              (elapsed_total, elapsed_total / 60.0))
        print("[step5] throughput        : %.0f tokens/sec" % meta["tokens_per_sec"])
        print("-" * 78)

    info = save_checkpoint(model, out_path, meta, verbose=verbose)
    # Immediate integrity check.
    _loaded, _meta = load_checkpoint(out_path, verbose=False)
    if verbose:
        print("[ckpt] reload verified    : %s" % out_path)
    return model, history, meta, info


# ======================================================================================
# CLI
# ======================================================================================


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=300)
    ap.add_argument("--lm-batch-size", type=int, default=12)
    ap.add_argument("--pair-batch-size", type=int, default=8)
    ap.add_argument("--block-size", type=int, default=128)
    ap.add_argument("--lr", type=float, default=5e-4)
    ap.add_argument("--warmup", type=int, default=50)
    ap.add_argument("--weight-decay", type=float, default=0.01)
    ap.add_argument("--lambda-contrastive", type=float, default=0.3)
    ap.add_argument("--margin", type=float, default=1.5)
    ap.add_argument("--log-every", type=int, default=25)
    ap.add_argument("--eval-every", type=int, default=50)
    ap.add_argument("--base", default=CKPT_PATH)
    ap.add_argument("--out", default=GRAMMAR_CKPT)
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    train_grammar(steps=args.steps, lm_batch_size=args.lm_batch_size,
                  pair_batch_size=args.pair_batch_size, block_size=args.block_size,
                  lr_max=args.lr, warmup=args.warmup,
                  weight_decay=args.weight_decay,
                  lambda_contrastive=args.lambda_contrastive,
                  margin=args.margin, log_every=args.log_every,
                  eval_every=args.eval_every, base_path=args.base,
                  out_path=args.out, verbose=not args.quiet)


if __name__ == "__main__":
    main()
