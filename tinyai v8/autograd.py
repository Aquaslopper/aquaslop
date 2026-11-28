"""
TinyAI - minimal reverse-mode autograd over numpy.

Scope note (Step 3)
-------------------
This file exists because the approved framework is pure NumPy: unlike torch, nothing
here provides gradients for free, so "verify gradients flow through all layers" is
impossible without a backward implementation. This module supplies ONLY the op-level
forward/backward pairs the architecture needs. It contains no optimizer, no training
loop, no data pipeline -- those are Step 4.

Every op records a closure on a tape; Tensor.backward() walks it in reverse
topological order. Tested against central finite differences in tests/test_model.py.
"""

import numpy as np

# Sentinel installed on freed intermediates after backward(); touching one raises
# a clear error instead of silently reading a stale activation.
_FREED = np.empty(0, dtype=np.float32)


class Tensor(object):
    __slots__ = ("data", "grad", "requires_grad", "_backward", "_prev", "name")

    def __init__(self, data, requires_grad=False, prev=(), backward=None, name=""):
        self.data = data
        self.requires_grad = requires_grad
        self.grad = None
        self._backward = backward
        self._prev = prev
        self.name = name

    @property
    def shape(self):
        return self.data.shape

    def item(self):
        """Scalar value, with a clear error if the tape has already been freed."""
        assert self.data is not _FREED, (
            "this tensor's data was released by backward(); read .item()/.data "
            "BEFORE calling backward()")
        return float(self.data)

    def __repr__(self):
        return "Tensor(shape=%s, requires_grad=%s, name=%r)" % (
            self.data.shape, self.requires_grad, self.name)

    def zero_grad(self):
        self.grad = None

    def backward(self):
        """Seed d(self)/d(self)=1 and propagate. `self` must be a scalar."""
        assert self.data.size == 1, "backward() only from a scalar loss"
        topo, seen = [], set()

        def build(t):
            if id(t) in seen:
                return
            seen.add(id(t))
            for p in t._prev:
                build(p)
            topo.append(t)

        build(self)
        self.grad = np.ones_like(self.data)
        for t in reversed(topo):
            if t._backward is not None and t.grad is not None:
                t._backward(t.grad)

        # Release the tape. Without this the whole graph -- including every
        # (B, H, T, T) attention matrix and the closures holding their forward
        # activations -- stays reachable until the next forward pass, which OOM-kills
        # a 2 GB box at B=16, T=128.
        # A non-leaf is exactly a tensor with a _backward closure; leaves (parameters)
        # have none, and their .grad must survive for the optimizer.
        for t in topo:
            if t._backward is not None:
                t._backward = None      # drops captured forward activations
                t._prev = ()
                t.grad = None
                t.data = _FREED


def _accum(t, g):
    """Accumulate gradient into t, respecting its dtype."""
    if not t.requires_grad:
        return
    g = g.astype(t.data.dtype, copy=False)
    t.grad = g.copy() if t.grad is None else t.grad + g


def _unbroadcast(g, shape):
    """Reduce g to `shape`, undoing numpy broadcasting."""
    while g.ndim > len(shape):
        g = g.sum(axis=0)
    for i, s in enumerate(shape):
        if s == 1 and g.shape[i] != 1:
            g = g.sum(axis=i, keepdims=True)
    return g


def _mk(data, parents, bwd, name=""):
    req = any(p.requires_grad for p in parents)
    out = Tensor(data, requires_grad=req, prev=tuple(parents) if req else (),
                 backward=bwd if req else None, name=name)
    return out


# ======================================================================================
# Ops
# ======================================================================================

def add(a, b):
    out_data = a.data + b.data

    def bwd(g):
        _accum(a, _unbroadcast(g, a.data.shape))
        _accum(b, _unbroadcast(g, b.data.shape))
    return _mk(out_data, (a, b), bwd, "add")


def mul(a, b):
    out_data = a.data * b.data

    def bwd(g):
        _accum(a, _unbroadcast(g * b.data, a.data.shape))
        _accum(b, _unbroadcast(g * a.data, b.data.shape))
    return _mk(out_data, (a, b), bwd, "mul")


def scale(a, k):
    out_data = a.data * k

    def bwd(g):
        _accum(a, g * k)
    return _mk(out_data, (a,), bwd, "scale")


def matmul(a, b):
    """Batched matmul: (..., m, k) @ (..., k, n) -> (..., m, n)"""
    out_data = np.matmul(a.data, b.data)

    def bwd(g):
        _accum(a, _unbroadcast(np.matmul(g, np.swapaxes(b.data, -1, -2)), a.data.shape))
        _accum(b, _unbroadcast(np.matmul(np.swapaxes(a.data, -1, -2), g), b.data.shape))
    return _mk(out_data, (a, b), bwd, "matmul")


def transpose(a, axes=None):
    out_data = np.transpose(a.data, axes)
    inv = None if axes is None else np.argsort(axes)

    def bwd(g):
        _accum(a, np.transpose(g, inv))
    return _mk(out_data, (a,), bwd, "transpose")


def reshape(a, shape):
    old = a.data.shape
    out_data = a.data.reshape(shape)

    def bwd(g):
        _accum(a, g.reshape(old))
    return _mk(out_data, (a,), bwd, "reshape")


def embedding(weight, idx):
    """weight (V, C), idx (B, T) int -> (B, T, C)"""
    out_data = weight.data[idx]

    def bwd(g):
        gw = np.zeros_like(weight.data)
        np.add.at(gw, idx, g)
        _accum(weight, gw)
    return _mk(out_data, (weight,), bwd, "embedding")


def slice_rows(a, n):
    """First n rows of a (T_max, C) parameter -> (n, C)"""
    out_data = a.data[:n]

    def bwd(g):
        gw = np.zeros_like(a.data)
        gw[:n] = g
        _accum(a, gw)
    return _mk(out_data, (a,), bwd, "slice_rows")


def index0(a, i):
    """Select index i along axis 0, dropping that axis: (N, ...) -> (...)"""
    out_data = a.data[i]

    def bwd(g):
        gw = np.zeros_like(a.data)
        gw[i] = g
        _accum(a, gw)
    return _mk(out_data, (a,), bwd, "index0")


def gelu(a):
    """Tanh approximation (matches the common GPT-2 formulation)."""
    x = a.data
    k = np.sqrt(2.0 / np.pi).astype(x.dtype) if hasattr(np.sqrt(2.0 / np.pi), "astype") \
        else np.float64(np.sqrt(2.0 / np.pi))
    inner = k * (x + 0.044715 * x ** 3)
    t = np.tanh(inner)
    out_data = (0.5 * x * (1.0 + t)).astype(x.dtype)

    def bwd(g):
        dinner = k * (1.0 + 3 * 0.044715 * x ** 2)
        d = 0.5 * (1.0 + t) + 0.5 * x * (1.0 - t ** 2) * dinner
        _accum(a, g * d)
    return _mk(out_data, (a,), bwd, "gelu")


def softmax(a, axis=-1):
    x = a.data
    z = x - x.max(axis=axis, keepdims=True)
    e = np.exp(z)
    p = e / e.sum(axis=axis, keepdims=True)

    def bwd(g):
        s = (g * p).sum(axis=axis, keepdims=True)
        _accum(a, p * (g - s))
    return _mk(p, (a,), bwd, "softmax")


def causal_mask(a):
    """a (B, H, T, T) -> same, with strictly-upper-triangular set to -inf.

    Future positions receive exactly 0 probability after softmax, and receive no
    gradient (their slots are zeroed on the way back).
    """
    T = a.data.shape[-1]
    m = np.triu(np.ones((T, T), dtype=bool), k=1)
    out_data = np.where(m, np.array(-np.inf, dtype=a.data.dtype), a.data)

    def bwd(g):
        _accum(a, np.where(m, 0, g))
    return _mk(out_data, (a,), bwd, "causal_mask")


def layernorm(a, gamma, beta, eps=1e-5):
    """Normalize over the last axis."""
    x = a.data
    mu = x.mean(axis=-1, keepdims=True)
    xc = x - mu
    var = (xc ** 2).mean(axis=-1, keepdims=True)
    inv = 1.0 / np.sqrt(var + eps)
    xhat = xc * inv
    out_data = xhat * gamma.data + beta.data

    def bwd(g):
        C = x.shape[-1]
        gx_hat = g * gamma.data
        gx = inv / C * (C * gx_hat
                        - gx_hat.sum(axis=-1, keepdims=True)
                        - xhat * (gx_hat * xhat).sum(axis=-1, keepdims=True))
        _accum(a, gx)
        _accum(gamma, _unbroadcast((g * xhat).reshape(-1, C).sum(axis=0), gamma.data.shape))
        _accum(beta, _unbroadcast(g.reshape(-1, C).sum(axis=0), beta.data.shape))
    return _mk(out_data, (a, gamma, beta), bwd, "layernorm")


def cross_entropy(logits, targets, ignore_index=-1):
    """logits (N, V) float, targets (N,) int -> scalar mean NLL over non-ignored."""
    x = logits.data
    N, V = x.shape
    z = x - x.max(axis=-1, keepdims=True)
    e = np.exp(z)
    p = e / e.sum(axis=-1, keepdims=True)
    keep = targets != ignore_index
    n = max(int(keep.sum()), 1)
    idx = np.arange(N)
    nll = -np.log(np.maximum(p[idx, np.clip(targets, 0, V - 1)], 1e-12))
    loss = float((nll * keep).sum() / n)
    out_data = np.array(loss, dtype=x.dtype)

    def bwd(g):
        d = p.copy()
        d[idx, np.clip(targets, 0, V - 1)] -= 1.0
        d *= keep[:, None]
        _accum(logits, (d / n) * g)
    return _mk(out_data, (logits,), bwd, "cross_entropy")


def contrastive_margin_loss(clean_logits, clean_targets, bad_logits, bad_targets,
                            margin=1.0, ignore_index=-1):
    """Pairwise sequence ranking loss for Step 5 grammar contrastive training.

    clean_logits: (B, Tc, V), clean_targets: (B, Tc)
    bad_logits:   (B, Tb, V), bad_targets:   (B, Tb)

    Each sequence score is mean log-probability per predicted token.  Because score
    = -mean_nll, the hinge is:

        max(0, margin - score_clean + score_bad)
      = max(0, margin + nll_clean - nll_bad)

    The returned scalar is the mean hinge over the batch (inactive pairs contribute
    exactly zero gradient).  The op is implemented directly instead of composing from
    cross_entropy because Step 5 needs one score per PAIR, not one mean over the whole
    batch.
    """
    xc = clean_logits.data
    xb = bad_logits.data
    Bc, Tc, Vc = xc.shape
    Bb, Tb, Vb = xb.shape
    assert Bc == Bb, "clean/bad batch size mismatch"
    assert Vc == Vb, "clean/bad vocab mismatch"
    B = Bc

    def nll_and_prob(x, targets):
        B0, T0, V0 = x.shape
        z = x - x.max(axis=-1, keepdims=True)
        e = np.exp(z)
        p = e / e.sum(axis=-1, keepdims=True)
        keep = targets != ignore_index
        denom = keep.sum(axis=1).astype(x.dtype)
        denom = np.maximum(denom, 1.0)
        safe = np.clip(targets, 0, V0 - 1)
        b = np.arange(B0)[:, None]
        t = np.arange(T0)[None, :]
        lp = np.log(np.maximum(p[b, t, safe], 1e-12))
        nll = -(lp * keep).sum(axis=1) / denom
        return nll.astype(x.dtype), p, keep, safe, denom

    nll_c, pc, keep_c, safe_c, denom_c = nll_and_prob(xc, clean_targets)
    nll_b, pb, keep_b, safe_b, denom_b = nll_and_prob(xb, bad_targets)
    hinge = margin + nll_c - nll_b
    active = hinge > 0
    out_data = np.array((hinge * active).sum() / max(B, 1), dtype=xc.dtype)

    def bwd(g):
        gg = float(g)
        if not np.any(active):
            return

        def grad_logits(p, targets, keep, safe, denom, sign):
            B0, T0, V0 = p.shape
            d = p.copy()
            b = np.arange(B0)[:, None]
            t = np.arange(T0)[None, :]
            d[b, t, safe] -= 1.0
            d *= keep[:, :, None]
            coeff = (active.astype(p.dtype) / max(B0, 1)) / denom
            d *= (coeff[:, None, None] * sign * gg)
            return d

        _accum(clean_logits, grad_logits(pc, clean_targets, keep_c, safe_c, denom_c, +1.0))
        _accum(bad_logits, grad_logits(pb, bad_targets, keep_b, safe_b, denom_b, -1.0))

    return _mk(out_data, (clean_logits, bad_logits), bwd, "contrastive_margin_loss")
