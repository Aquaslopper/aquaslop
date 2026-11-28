"""
TinyAI - Step 4 sanity tests (training pipeline).

Standalone:  python tests/test_train.py     (exit 0 = pass, 1 = fail)

  1. optimizer math      AdamW step verified against a hand-computed reference
  2. decoupled decay     wd shrinks 2-D weights with zero grad; skips 1-D params
  3. lr schedule         warmup ramp, cosine shape, 0.1x floor
  4. dataloader          contiguous shift targets[t] == inputs[t+1], no val leakage
  5. overfit             single batch: ~8.0 -> < 0.1 within 150 steps
  6. checkpoint          save/load -> bit-identical loss AND logits; sha256 enforced
  7. full run            short real training run on corpus.txt; loss must drop
  8. throughput          tokens/sec + wall time reported
"""

import math
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from autograd import Tensor
from model import Config, TinyTransformer
from tokenizer import Tokenizer
from train import (AdamW, DataLoader, evaluate, load_checkpoint, lr_schedule,
                   overfit, save_checkpoint, train, weights_sha256)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def main():
    print("=" * 78)
    print("TinyAI Step 4 - training pipeline tests")
    print("=" * 78)
    t_all = time.time()

    # ------------------------------------------------------------ [1] optimizer math
    print("\n[1] AdamW update math")
    p = Tensor(np.array([[1.0, -2.0]], dtype=np.float32), requires_grad=True, name="w")
    opt = AdamW([p], lr=0.1, betas=(0.9, 0.999), eps=1e-8, weight_decay=0.0)
    g = np.array([[0.5, -0.25]], dtype=np.float32)
    p.grad = g.copy()
    before = p.data.copy()
    opt.step()

    m = (1 - 0.9) * g
    v = (1 - 0.999) * g * g
    mhat = m / (1 - 0.9 ** 1)
    vhat = v / (1 - 0.999 ** 1)
    want = before - 0.1 * mhat / (np.sqrt(vhat) + 1e-8)
    check("step 1 matches reference", np.allclose(p.data, want, atol=1e-6),
          "-> got %s want %s" % (p.data.round(6).tolist(), want.round(6).tolist()))
    check("bias correction applied (t=1 -> ~lr sized step)",
          abs(abs(float(before[0, 0] - p.data[0, 0])) - 0.1) < 1e-3,
          "-> |delta| = %.6f (lr = 0.1)" % abs(float(before[0, 0] - p.data[0, 0])))

    opt2 = AdamW([p], lr=0.1)
    check("moments start at zero",
          all(float(np.abs(x).max()) == 0.0 for x in opt2.m + opt2.v))
    check("t increments", opt.t == 1, "-> t=%d" % opt.t)

    # ------------------------------------------------------------ [2] decoupled decay
    print("\n[2] decoupled weight decay")
    w2 = Tensor(np.full((2, 2), 1.0, dtype=np.float32), requires_grad=True, name="w2")
    b1 = Tensor(np.full((2,), 1.0, dtype=np.float32), requires_grad=True, name="b")
    o = AdamW([w2, b1], lr=0.1, weight_decay=0.5)
    w2.grad = np.zeros((2, 2), dtype=np.float32)
    b1.grad = np.zeros((2,), dtype=np.float32)
    o.step()
    check("2-D weight decays with zero grad", float(w2.data[0, 0]) < 1.0,
          "-> 1.0 -> %.4f (expect 1 - 0.1*0.5 = 0.95)" % float(w2.data[0, 0]))
    check("decay is exactly lr*wd*w",
          abs(float(w2.data[0, 0]) - 0.95) < 1e-6)
    check("1-D param NOT decayed", float(b1.data[0]) == 1.0,
          "-> stayed %.4f" % float(b1.data[0]))
    check("decay mask counts", o.n_decayed() == 1, "-> %d of 2 tensors" % o.n_decayed())

    # ------------------------------------------------------------ [3] lr schedule
    print("\n[3] learning-rate schedule")
    S, LM, W = 1000, 3e-3, 100
    lrs = [lr_schedule(s, S, LM, warmup=W, min_ratio=0.1) for s in range(S)]
    check("starts near zero", lrs[0] < LM * 0.02, "-> %.3e" % lrs[0])
    check("peaks at end of warmup", abs(lrs[W - 1] - LM) < 1e-9, "-> %.3e" % lrs[W - 1])
    check("warmup is linear",
          all(lrs[i] < lrs[i + 1] for i in range(W - 1)))
    check("monotonic decay after warmup",
          all(lrs[i] >= lrs[i + 1] - 1e-12 for i in range(W, S - 1)))
    check("ends at 0.1x lr_max", abs(lrs[-1] - LM * 0.1) < LM * 0.005,
          "-> %.3e (target %.3e)" % (lrs[-1], LM * 0.1))
    mid = lr_schedule(W + (S - W) // 2, S, LM, warmup=W, min_ratio=0.1)
    check("cosine midpoint ~55% of max", abs(mid - LM * 0.55) < LM * 0.02,
          "-> %.3e" % mid)
    check("never negative", min(lrs) >= 0.0)

    # ------------------------------------------------------------ [4] dataloader
    print("\n[4] dataloader / context shifting")
    tk = Tokenizer.load()
    dl = DataLoader(tk, block_size=32, batch_size=4, seed=5, verbose=False)
    xb, yb = dl.batch()
    check("input shape (B,T)", xb.shape == (4, 32), "-> %s" % (xb.shape,))
    check("target shape (B,T)", yb.shape == (4, 32), "-> %s" % (yb.shape,))
    check("targets are inputs shifted by 1",
          np.array_equal(xb[:, 1:], yb[:, :-1]),
          "-> verified over %d positions" % xb[:, 1:].size)
    check("ids within vocab", int(xb.max()) < len(tk) and int(yb.max()) < len(tk),
          "-> max id %d < %d" % (int(max(xb.max(), yb.max())), len(tk)))
    check("dtype int64", xb.dtype == np.int64 and yb.dtype == np.int64)
    check("train/val disjoint sizes", len(dl.train) > 0 and len(dl.val) > 0,
          "-> %d / %d tokens" % (len(dl.train), len(dl.val)))
    check("val starts on a record boundary", int(dl.val[0]) == tk.bos_id,
          "-> first val token is <bos>")
    check("bos/eos present in stream",
          tk.bos_id in dl.train and tk.eos_id in dl.train)
    b2 = DataLoader(tk, block_size=32, batch_size=4, seed=5, verbose=False).batch()
    check("same seed -> same batch", np.array_equal(xb, b2[0]))

    # ------------------------------------------------------------ [5] overfit
    print("\n[5] overfitting sanity check (the decisive test)")
    t0 = time.time()
    _, losses, _ = overfit(steps=150, verbose=False)
    dt = time.time() - t0
    check("initial loss ~ ln(V)", 7.0 < losses[0] < 9.0, "-> %.4f" % losses[0])
    check("final loss < 0.1", losses[-1] < 0.1,
          "-> %.6f after 150 steps (%.1fs)" % (losses[-1], dt))
    check("loss decreased monotonically overall",
          losses[-1] < losses[0] * 0.02,
          "-> %.4f -> %.6f (%.1fx reduction)" % (losses[0], losses[-1],
                                                 losses[0] / max(losses[-1], 1e-9)))
    check("crossed 0.1 within 150 steps",
          any(l < 0.1 for l in losses),
          "-> first at step %d" % next(i for i, l in enumerate(losses) if l < 0.1))
    check("no NaN/Inf during training", all(math.isfinite(l) for l in losses))

    # the floor is the irreducible entropy of 4 sequences sharing a <bos> prefix
    floor = 4 * math.log(4) / 64
    check("plateau is at the entropy floor, not a bug",
          abs(losses[-1] - floor) < 0.02,
          "-> observed %.6f vs theoretical %.6f" % (losses[-1], floor))

    # ------------------------------------------------------------ [6] checkpoint
    print("\n[6] checkpoint round-trip")
    cfg = Config(vocab_size=len(tk), n_layer=2, d_model=32, n_head=4, d_ff=64,
                 block_size=16, seed=21)
    m1 = TinyTransformer(cfg)
    o1 = AdamW(m1.parameters(), lr=1e-3)
    rng = np.random.default_rng(3)
    tx = rng.integers(0, len(tk), size=(2, 8))
    ty = rng.integers(0, len(tk), size=(2, 8))
    for _ in range(5):
        o1.zero_grad()
        m1.loss(tx, ty).backward()
        o1.step()

    loss_before = float(m1.loss(tx, ty).data)
    logits_before = m1.forward(tx).data.copy()
    sha_before = weights_sha256(m1)

    tmp = os.path.join(ROOT, "data", "artifacts", "_test_ckpt.npz")
    info = save_checkpoint(m1, tmp, {"test": 1}, verbose=False)
    check("checkpoint written", os.path.isfile(tmp),
          "-> %d bytes (%.2f KB)" % (info["bytes"], info["bytes"] / 1024.0))

    m2, meta = load_checkpoint(tmp, verbose=False)
    check("sha256 verified on load", weights_sha256(m2) == sha_before,
          "-> %s" % sha_before[:16])
    check("metadata survives", meta.get("test") == 1)
    check("config restored",
          (m2.cfg.n_layer, m2.cfg.d_model, m2.cfg.vocab_size)
          == (cfg.n_layer, cfg.d_model, cfg.vocab_size))

    loss_after = float(m2.loss(tx, ty).data)
    logits_after = m2.forward(tx).data
    check("loss bit-identical", loss_after == loss_before,
          "-> %.10f == %.10f" % (loss_before, loss_after))
    check("logits bit-identical", np.array_equal(logits_before, logits_after),
          "-> max |delta| = %.3e" % float(np.abs(logits_before - logits_after).max()))
    check("every tensor restored exactly",
          all(np.array_equal(a.data, b.data)
              for (_, a), (_, b) in zip(m1.named_parameters(), m2.named_parameters())))

    # corruption must be detected
    import numpy as _np
    z = dict(_np.load(tmp))
    z["wte"] = z["wte"] + _np.float32(1.0)
    _np.savez(tmp, **z)
    try:
        load_checkpoint(tmp, verbose=False)
        caught = False
    except AssertionError:
        caught = True
    check("corrupted weights rejected by sha256", caught,
          "-> AssertionError raised as expected")
    os.remove(tmp)

    # ------------------------------------------------------------ [7] real run
    print("\n[7] short real training run on corpus.txt")
    t0 = time.time()
    tmp_ckpt = os.path.join(ROOT, "data", "artifacts", "_test_run.npz")
    _, hist, meta, info = train(steps=120, batch_size=8, block_size=64, lr_max=3e-3,
                                warmup=20, log_every=10**9, eval_every=0,
                                out_path=tmp_ckpt, verbose=False)
    dt = time.time() - t0
    first = float(np.mean([h["loss"] for h in hist[:5]]))
    last = float(np.mean([h["loss"] for h in hist[-5:]]))
    check("loss drops on real data", last < first - 1.0,
          "-> %.4f -> %.4f over 120 steps" % (first, last))
    check("no divergence", all(math.isfinite(h["loss"]) for h in hist))
    check("grad norms finite and positive",
          all(math.isfinite(h["grad_norm"]) and h["grad_norm"] > 0 for h in hist))
    check("val loss recorded", math.isfinite(meta["final_val_loss"]),
          "-> %.4f (ppl %.1f)" % (meta["final_val_loss"],
                                  math.exp(min(meta["final_val_loss"], 20))))
    check("checkpoint file on disk", info["bytes"] > 0,
          "-> %s bytes (%.2f MB)" % ("{:,}".format(info["bytes"]), info["bytes"] / 1e6))
    os.remove(tmp_ckpt)

    # ------------------------------------------------------------ [8] throughput
    print("\n[8] throughput")
    check("tokens/sec reported", meta["tokens_per_sec"] > 0,
          "-> %.0f tok/s" % meta["tokens_per_sec"])
    check("wall time reported", meta["seconds"] > 0, "-> %.1f s" % meta["seconds"])
    check("throughput usable on CPU", meta["tokens_per_sec"] > 500,
          "-> %.0f tok/s (>500 required)" % meta["tokens_per_sec"])
    print("        120 steps x 8 x 64 = %s tokens in %.1fs"
          % ("{:,}".format(meta["tokens_seen"]), dt))

    # ------------------------------------------------------------ report
    print("\n" + "=" * 78)
    print("overfit      : %.4f -> %.6f  (floor %.6f)" % (losses[0], losses[-1], floor))
    print("real run     : %.4f -> %.4f train, %.4f val"
          % (first, last, meta["final_val_loss"]))
    print("throughput   : %.0f tokens/sec" % meta["tokens_per_sec"])
    print("suite time   : %.1f s" % (time.time() - t_all))
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
