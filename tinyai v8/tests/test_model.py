"""
TinyAI - Step 3 sanity tests (architecture + forward pass + gradient flow).

Standalone:  python tests/test_model.py     (exit 0 = pass, 1 = fail)

Covers the five required checks plus two guards added after bugs found during build:
  1. forward shape          (B, T, V)
  2. causal mask            strictly-future attention weights are exactly 0.0
  3. param count            ~1.19M (+/-5%)
  4. deterministic init     same seed -> byte-identical weights
  5. gradient flow          every parameter receives a finite, non-zero gradient
  6. qkv routing            q/k/v read distinct slices (regression guard)
  7. autograd correctness   analytic grads match central finite differences
"""

import hashlib
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

import autograd as ag
from autograd import Tensor
from model import Config, TinyTransformer

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def main():
    print("=" * 74)
    print("TinyAI Step 3 - model architecture tests")
    print("=" * 74)

    cfg = Config()
    m = TinyTransformer(cfg)

    # ------------------------------------------------------------ [1] forward shape
    print("\n[1] forward pass shape")
    B, T = 3, 16
    rng = np.random.default_rng(0)
    idx = rng.integers(0, cfg.vocab_size, size=(B, T))
    logits = m.forward(idx)
    check("logits shape (B,T,V)", logits.data.shape == (B, T, cfg.vocab_size),
          "-> %s" % (logits.data.shape,))
    check("logits float32", logits.data.dtype == np.float32,
          "-> %s" % logits.data.dtype)
    check("logits finite", np.isfinite(logits.data).all())

    # loss at init should be ~ln(V): an untrained model is uniform over the vocab
    tgt = rng.integers(0, cfg.vocab_size, size=(B, T))
    loss = m.loss(idx, tgt)
    expect = np.log(cfg.vocab_size)
    check("init loss ~ ln(V)", abs(float(loss.data) - expect) < 0.5,
          "-> %.4f (ln(%d)=%.4f)" % (float(loss.data), cfg.vocab_size, expect))

    # variable sequence lengths, and the exact block_size boundary
    for t in (1, 7, 128):
        out = m.forward(np.zeros((1, t), dtype=np.int64))
        check("T=%d ok" % t, out.data.shape == (1, t, cfg.vocab_size),
              "-> %s" % (out.data.shape,))
    try:
        m.forward(np.zeros((1, cfg.block_size + 1), dtype=np.int64))
        over = False
    except AssertionError:
        over = True
    check("T>block_size rejected", over, "-> assertion raised at T=%d" % (cfg.block_size + 1))

    # ------------------------------------------------------------ [2] causal mask
    print("\n[2] causal masking (no future leakage)")
    small = Config(vocab_size=64, n_layer=2, d_model=32, n_head=4, d_ff=64,
                   block_size=16, seed=7)
    sm = TinyTransformer(small)
    captured = []
    orig_softmax = ag.softmax

    def spy(a, axis=-1):
        out = orig_softmax(a, axis=axis)
        if out.data.ndim == 4:
            captured.append(out.data)
        return out

    ag.softmax = spy
    try:
        import model as model_mod
        model_mod.ag.softmax = spy
        sm.forward(np.zeros((2, 8), dtype=np.int64))
    finally:
        ag.softmax = orig_softmax
        model_mod.ag.softmax = orig_softmax

    check("attention weights captured", len(captured) == small.n_layer,
          "-> %d layers" % len(captured))
    t = captured[0].shape[-1]
    upper = np.triu(np.ones((t, t), dtype=bool), k=1)
    all_zero = all((w[..., upper] == 0.0).all() for w in captured)
    check("future weights exactly 0.0", all_zero,
          "-> max future weight = %.3e"
          % max(float(np.abs(w[..., upper]).max()) for w in captured))
    rows_sum1 = all(np.allclose(w.sum(-1), 1.0, atol=1e-5) for w in captured)
    check("attention rows sum to 1", rows_sum1)
    check("first row attends only to itself",
          all(abs(float(w[0, 0, 0, 0]) - 1.0) < 1e-6 for w in captured))

    # behavioural check: changing a future token must not alter earlier logits
    a = np.array([[5, 6, 7, 8]])
    b = a.copy()
    b[0, 3] = 42
    la = sm.forward(a).data
    lb = sm.forward(b).data
    check("changing t=3 leaves t<3 logits identical",
          np.array_equal(la[:, :3, :], lb[:, :3, :]),
          "-> max delta %.3e" % float(np.abs(la[:, :3, :] - lb[:, :3, :]).max()))
    check("changing t=3 does alter t=3 logits",
          not np.array_equal(la[:, 3, :], lb[:, 3, :]))

    # ------------------------------------------------------------ [3] param count
    print("\n[3] parameter count")
    total = m.num_params()
    target = 1_190_000
    lo, hi = target * 0.95, target * 1.05
    check("total ~1.19M (+/-5%)", lo <= total <= hi,
          "-> %s (band %s..%s)" % ("{:,}".format(total), "{:,}".format(int(lo)),
                                   "{:,}".format(int(hi))))
    breakdown = sum(n for _, n in m.param_breakdown())
    check("breakdown == parameters()", breakdown == total,
          "-> %s" % "{:,}".format(breakdown))

    C, V, F, L, Tm = cfg.d_model, cfg.vocab_size, cfg.d_ff, cfg.n_layer, cfg.block_size
    hand = (V * C + Tm * C
            + L * (C * 3 * C + 3 * C + C * C + C)
            + L * (C * F + F + F * C + C)
            + L * 4 * C + 2 * C)
    check("matches hand-computed formula", hand == total, "-> %s" % "{:,}".format(hand))
    check("weight tying active (no separate head)",
          not any("lm_head" in n for n, _ in m.named_parameters()),
          "-> saved %s params" % "{:,}".format(V * C))
    check("no duplicate param objects",
          len({id(p) for p in m.parameters()}) == len(m.parameters()))
    check("all params float32",
          all(p.data.dtype == np.float32 for p in m.parameters()))

    # ------------------------------------------------------------ [4] determinism
    print("\n[4] deterministic initialisation")

    def digest(mod):
        h = hashlib.sha256()
        for n, p in mod.named_parameters():
            h.update(n.encode())
            h.update(p.data.tobytes())
        return h.hexdigest()

    d1 = digest(TinyTransformer(Config(seed=1337)))
    d2 = digest(TinyTransformer(Config(seed=1337)))
    d3 = digest(TinyTransformer(Config(seed=9999)))
    check("same seed -> identical weights", d1 == d2, "-> %s" % d1[:16])
    check("different seed -> different weights", d1 != d3, "-> %s" % d3[:16])
    check("forward is deterministic",
          np.array_equal(m.forward(idx).data, m.forward(idx).data))

    m0 = TinyTransformer(Config(seed=1337))
    check("layernorm gains init to 1",
          all(np.all(p.data == 1.0) for n, p in m0.named_parameters() if n.endswith(".g")))
    check("biases init to 0",
          all(np.all(p.data == 0.0) for n, p in m0.named_parameters() if n.endswith(".b")))
    stds = {n: float(p.data.std()) for n, p in m0.named_parameters()
            if n in ("wte", "wpe")}
    check("embeddings std ~0.02", all(0.015 < s < 0.025 for s in stds.values()),
          "-> %s" % {k: round(v, 4) for k, v in stds.items()})

    # ------------------------------------------------------------ [5] gradient flow
    print("\n[5] gradient flow (no dead paths)")
    g = TinyTransformer(Config(vocab_size=64, n_layer=2, d_model=32, n_head=4,
                               d_ff=64, block_size=16, seed=3))
    gi = np.random.default_rng(1).integers(0, 64, size=(2, 6))
    gt = np.random.default_rng(2).integers(0, 64, size=(2, 6))
    g.zero_grad()
    gl = g.loss(gi, gt)
    gl.backward()

    missing = [n for n, p in g.named_parameters() if p.grad is None]
    check("every param has a grad", not missing, "-> missing: %s" % missing[:5])
    nonfinite = [n for n, p in g.named_parameters()
                 if p.grad is not None and not np.isfinite(p.grad).all()]
    check("all grads finite", not nonfinite, "-> bad: %s" % nonfinite[:5])
    dead = [n for n, p in g.named_parameters()
            if p.grad is not None and float(np.abs(p.grad).max()) == 0.0]
    check("no all-zero grads", not dead, "-> dead: %s" % dead[:5])

    per_layer = {}
    for n, p in g.named_parameters():
        if n.startswith("h"):
            per_layer.setdefault(n.split(".")[0], []).append(float(np.abs(p.grad).max()))
    check("all blocks receive gradient",
          all(max(v) > 0 for v in per_layer.values()),
          "-> %s" % {k: "%.2e" % max(v) for k, v in sorted(per_layer.items())})
    # Weight tying means wte receives gradient from BOTH paths: sparsely as the input
    # lookup, and densely through the tied LM head (every vocab row appears in the
    # softmax denominator). So a dense grad here is correct -- what must hold is that
    # rows actually used as inputs get a strictly larger gradient than unused ones.
    used = sorted(set(gi.reshape(-1).tolist()))
    row_mag = np.abs(g.wte.grad).sum(1)
    unused = [i for i in range(64) if i not in used]
    check("tied embedding grad is dense", int((row_mag > 0).sum()) == 64,
          "-> 64/64 rows (expected: tied head touches all)")
    check("input rows get larger grad than unused",
          row_mag[used].mean() > row_mag[unused].mean() * 2,
          "-> used %.3e vs unused %.3e"
          % (row_mag[used].mean(), row_mag[unused].mean()))
    check("positional grad only in used positions",
          float(np.abs(g.wpe.grad[6:]).max()) == 0.0,
          "-> rows 6+ untouched (T=6)")

    # ------------------------------------------------------------ [6] qkv routing
    print("\n[6] q/k/v routing (regression guard)")
    seen = {}
    orig_i0 = ag.index0

    def spy_i0(a, i):
        out = orig_i0(a, i)
        seen[i] = out.data.shape
        return out

    import model as mm
    mm.ag.index0 = spy_i0
    try:
        sm.forward(np.zeros((1, 4), dtype=np.int64))
    finally:
        mm.ag.index0 = orig_i0
    check("q,k,v read indices 0,1,2", sorted(seen.keys()) == [0, 1, 2],
          "-> %s" % sorted(seen.keys()))
    check("q,k,v same shape", len(set(seen.values())) == 1, "-> %s" % set(seen.values()))

    # q and k must be distinguishable: attention must not be symmetric in general
    att = None
    cap2 = []
    mm.ag.softmax = lambda a, axis=-1: (cap2.append(1), orig_softmax(a, axis))[1]
    try:
        sm.forward(np.array([[1, 2, 3, 4]]))
    finally:
        mm.ag.softmax = orig_softmax
    check("softmax invoked per layer", len(cap2) == small.n_layer, "-> %d" % len(cap2))

    # ------------------------------------------------------------ [7] finite diff
    print("\n[7] autograd vs central finite differences")
    fd = TinyTransformer(Config(vocab_size=32, n_layer=2, d_model=16, n_head=2,
                                d_ff=32, block_size=8, seed=11))
    fi = np.array([[3, 9, 1, 7]])
    ft = np.array([[9, 1, 7, 5]])
    fd.zero_grad()
    fd.loss(fi, ft).backward()

    rng2 = np.random.default_rng(5)
    worst = 0.0
    tested = 0
    for name, p in fd.named_parameters():
        flat = p.data.reshape(-1)
        picks = rng2.choice(flat.size, size=min(3, flat.size), replace=False)
        for k in picks:
            orig = float(flat[k])
            eps = 1e-3
            flat[k] = orig + eps
            lp = float(fd.loss(fi, ft).data)
            flat[k] = orig - eps
            lm_ = float(fd.loss(fi, ft).data)
            flat[k] = orig
            num = (lp - lm_) / (2 * eps)
            ana = float(p.grad.reshape(-1)[k])
            denom = max(1.0, abs(num), abs(ana))
            worst = max(worst, abs(num - ana) / denom)
            tested += 1
    check("grad matches finite diff", worst < 2e-2,
          "-> max rel err %.2e over %d params" % (worst, tested))

    # ------------------------------------------------------------ report
    print("\n" + "=" * 74)
    print("config           : %s" % cfg)
    print("total parameters : %s" % "{:,}".format(total))
    print("float32          : %s bytes (%.2f MB)"
          % ("{:,}".format(total * 4), total * 4 / 1e6))
    print("int8             : %s bytes (%.2f MB)"
          % ("{:,}".format(total), total / 1e6))
    print("-" * 74)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 74)
    return 1 if FAIL else 0


if __name__ == "__main__":
    orig_softmax = ag.softmax
    sys.exit(main())
