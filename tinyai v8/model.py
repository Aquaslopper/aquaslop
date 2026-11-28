"""
TinyAI - Step 3: tiny causal transformer (architecture + forward pass only).

Locked hyperparameters
----------------------
    n_layer = 4        d_model = 128       n_head = 4
    d_ff    = 512      block   = 128       vocab   = 3000

Shape convention used throughout:  B = batch, T = time/context, C = d_model,
H = heads, Hd = head dim (= C // H), V = vocab.

Positional embedding choice: LEARNED, not sinusoidal.
  * The context is fixed at 128 and never extrapolates, so sinusoidal's main advantage
    (length generalisation) buys nothing here.
  * It costs 128 x 128 = 16,384 params = 1.4% of the model, negligible against the budget.
  * It quantizes to int8 exactly like every other matrix, so export/JS stay uniform --
    no trigonometric reconstruction to reimplement byte-identically in tokenizer.js's
    sibling inference.js. Fewer moving parts across the Python/JS boundary.

Weight tying: the LM head reuses the token-embedding matrix (transposed). Saves
3000 x 128 = 384,000 params (~24% of an untied model) and is standard for small LMs
where the embedding table dominates.

NO training code here: no optimizer, no data loading, no loss loop. Step 4.

Run:  python model.py     (prints param breakdown + a shape-annotated forward pass)
"""

import json
import math
import os

import numpy as np

import autograd as ag
from autograd import Tensor

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")

DTYPE = np.float32


class Config(object):
    def __init__(self, vocab_size=3000, n_layer=4, d_model=128, n_head=4,
                 d_ff=512, block_size=128, seed=1337):
        assert d_model % n_head == 0, "d_model must divide evenly into n_head"
        self.vocab_size = vocab_size
        self.n_layer = n_layer
        self.d_model = d_model
        self.n_head = n_head
        self.d_ff = d_ff
        self.block_size = block_size
        self.seed = seed
        self.head_dim = d_model // n_head

    def to_dict(self):
        return {k: v for k, v in self.__dict__.items()}

    def __repr__(self):
        return ("Config(vocab=%d, layers=%d, d_model=%d, heads=%d, d_ff=%d, block=%d)"
                % (self.vocab_size, self.n_layer, self.d_model, self.n_head,
                   self.d_ff, self.block_size))


# ======================================================================================
# Parameter construction
# ======================================================================================

def _param(rng, shape, std, name):
    w = rng.normal(0.0, std, size=shape).astype(DTYPE)
    return Tensor(w, requires_grad=True, name=name)


def _ones(shape, name):
    return Tensor(np.ones(shape, dtype=DTYPE), requires_grad=True, name=name)


def _zeros(shape, name):
    return Tensor(np.zeros(shape, dtype=DTYPE), requires_grad=True, name=name)


class TinyTransformer(object):
    """Pre-LN causal transformer. Pre-LN (not post-LN) because it trains stably at
    small scale without a learning-rate warmup schedule."""

    def __init__(self, config):
        self.cfg = cfg = config
        rng = np.random.default_rng(cfg.seed)
        C, H, F, L, V = cfg.d_model, cfg.n_head, cfg.d_ff, cfg.n_layer, cfg.vocab_size

        std = 0.02
        # GPT-2 style: scale residual-output projections by 1/sqrt(2*n_layer) so the
        # residual stream variance does not grow with depth.
        res_std = std / math.sqrt(2 * L)

        self.wte = _param(rng, (V, C), std, "wte")          # (V, C) token embedding
        self.wpe = _param(rng, (cfg.block_size, C), std, "wpe")  # (T_max, C) positional

        self.blocks = []
        for i in range(L):
            b = {
                "ln1_g": _ones((C,), "h%d.ln1.g" % i),
                "ln1_b": _zeros((C,), "h%d.ln1.b" % i),
                "attn_w": _param(rng, (C, 3 * C), std, "h%d.attn.w" % i),   # qkv fused
                "attn_b": _zeros((3 * C,), "h%d.attn.b" % i),
                "proj_w": _param(rng, (C, C), res_std, "h%d.proj.w" % i),
                "proj_b": _zeros((C,), "h%d.proj.b" % i),
                "ln2_g": _ones((C,), "h%d.ln2.g" % i),
                "ln2_b": _zeros((C,), "h%d.ln2.b" % i),
                "fc_w": _param(rng, (C, F), std, "h%d.fc.w" % i),
                "fc_b": _zeros((F,), "h%d.fc.b" % i),
                "fcp_w": _param(rng, (F, C), res_std, "h%d.fcp.w" % i),
                "fcp_b": _zeros((C,), "h%d.fcp.b" % i),
            }
            self.blocks.append(b)

        self.lnf_g = _ones((C,), "lnf.g")
        self.lnf_b = _zeros((C,), "lnf.b")
        # LM head is tied to wte -- no separate parameter.

    # ---------------------------------------------------------------- introspection
    def parameters(self):
        ps = [self.wte, self.wpe]
        for b in self.blocks:
            ps.extend([b["ln1_g"], b["ln1_b"], b["attn_w"], b["attn_b"],
                       b["proj_w"], b["proj_b"], b["ln2_g"], b["ln2_b"],
                       b["fc_w"], b["fc_b"], b["fcp_w"], b["fcp_b"]])
        ps.extend([self.lnf_g, self.lnf_b])
        return ps

    def named_parameters(self):
        return [(p.name, p) for p in self.parameters()]

    def num_params(self):
        return sum(p.data.size for p in self.parameters())

    def zero_grad(self):
        for p in self.parameters():
            p.zero_grad()

    def param_breakdown(self):
        cfg = self.cfg
        C, F, L, V, T = (cfg.d_model, cfg.d_ff, cfg.n_layer, cfg.vocab_size,
                         cfg.block_size)
        per_attn = C * 3 * C + 3 * C + C * C + C
        per_mlp = C * F + F + F * C + C
        per_ln = 4 * C
        rows = [
            ("token embedding wte (tied w/ head)", V * C),
            ("positional embedding wpe", T * C),
            ("attention x%d (qkv + proj)" % L, L * per_attn),
            ("mlp x%d (fc + proj)" % L, L * per_mlp),
            ("layernorms x%d (ln1 + ln2)" % L, L * per_ln),
            ("final layernorm", 2 * C),
        ]
        return rows

    # ---------------------------------------------------------------- forward
    def forward(self, idx, verbose=False):
        """idx: int array (B, T) -> logits Tensor (B, T, V)"""
        cfg = self.cfg
        B, T = idx.shape
        C, H, Hd, V = cfg.d_model, cfg.n_head, cfg.head_dim, cfg.vocab_size
        assert T <= cfg.block_size, "sequence length %d exceeds block_size %d" % (
            T, cfg.block_size)

        def log(tag, t):
            if verbose:
                print("    %-34s %s" % (tag, tuple(t.data.shape)))

        # ---- embeddings -------------------------------------------- (B, T, C)
        tok = ag.embedding(self.wte, idx)                    # (B, T, C)
        pos = ag.slice_rows(self.wpe, T)                     # (T, C) broadcast over B
        x = ag.add(tok, Tensor(pos.data, requires_grad=False) if False else pos)
        assert x.data.shape == (B, T, C), \
            "embedding out: expected %s got %s" % ((B, T, C), x.data.shape)
        log("embedding out (B,T,C)", x)

        # ---- transformer blocks ------------------------------------
        for i, b in enumerate(self.blocks):
            x = self._block(x, b, B, T, C, H, Hd, i, log, verbose)
            assert x.data.shape == (B, T, C), \
                "block %d out: expected %s got %s" % (i, (B, T, C), x.data.shape)

        # ---- final norm + tied LM head ------------------------------ (B, T, V)
        x = ag.layernorm(x, self.lnf_g, self.lnf_b)          # (B, T, C)
        log("final layernorm (B,T,C)", x)

        flat = ag.reshape(x, (B * T, C))                     # (B*T, C)
        head = ag.transpose(self.wte, (1, 0))                # (C, V) -- tied weights
        logits = ag.matmul(flat, head)                       # (B*T, V)
        logits = ag.reshape(logits, (B, T, V))               # (B, T, V)
        assert logits.data.shape == (B, T, V), \
            "logits: expected %s got %s" % ((B, T, V), logits.data.shape)
        log("logits (B,T,V)", logits)
        return logits

    def _block(self, x, b, B, T, C, H, Hd, i, log, verbose):
        if verbose:
            print("  -- block %d --" % i)

        # ---- causal self-attention (pre-LN) -------------------------
        h = ag.layernorm(x, b["ln1_g"], b["ln1_b"])          # (B, T, C)
        log("ln1 (B,T,C)", h)

        flat = ag.reshape(h, (B * T, C))                     # (B*T, C)
        qkv = ag.add(ag.matmul(flat, b["attn_w"]), b["attn_b"])   # (B*T, 3C)
        qkv = ag.reshape(qkv, (B, T, 3, H, Hd))              # (B, T, 3, H, Hd)
        qkv = ag.transpose(qkv, (2, 0, 3, 1, 4))             # (3, B, H, T, Hd)
        log("qkv (3,B,H,T,Hd)", qkv)

        q = ag.index0(qkv, 0)                                # (B, H, T, Hd)
        k = ag.index0(qkv, 1)                                # (B, H, T, Hd)
        v = ag.index0(qkv, 2)                                # (B, H, T, Hd)
        assert q.data.shape == k.data.shape == v.data.shape == (B, H, T, Hd), \
            "q/k/v: expected %s got %s/%s/%s" % ((B, H, T, Hd), q.data.shape,
                                                 k.data.shape, v.data.shape)

        att = ag.matmul(q, ag.transpose(k, (0, 1, 3, 2)))    # (B, H, T, T)
        att = ag.scale(att, 1.0 / math.sqrt(Hd))
        assert att.data.shape == (B, H, T, T), \
            "attn scores: expected %s got %s" % ((B, H, T, T), att.data.shape)
        att = ag.causal_mask(att)                            # (B, H, T, T) upper = -inf
        att = ag.softmax(att, axis=-1)                       # (B, H, T, T) rows sum to 1
        log("attn weights (B,H,T,T)", att)

        y = ag.matmul(att, v)                                # (B, H, T, Hd)
        y = ag.transpose(y, (0, 2, 1, 3))                    # (B, T, H, Hd)
        y = ag.reshape(y, (B * T, C))                        # (B*T, C)
        y = ag.add(ag.matmul(y, b["proj_w"]), b["proj_b"])   # (B*T, C)
        y = ag.reshape(y, (B, T, C))                         # (B, T, C)
        assert y.data.shape == (B, T, C), \
            "attention out: expected %s got %s" % ((B, T, C), y.data.shape)
        log("attention out (B,T,C)", y)

        x = ag.add(x, y)                                     # residual (B, T, C)

        # ---- feed-forward -------------------------------------------
        h = ag.layernorm(x, b["ln2_g"], b["ln2_b"])          # (B, T, C)
        flat = ag.reshape(h, (B * T, C))                     # (B*T, C)
        h = ag.add(ag.matmul(flat, b["fc_w"]), b["fc_b"])    # (B*T, F)
        h = ag.gelu(h)                                       # (B*T, F)
        h = ag.add(ag.matmul(h, b["fcp_w"]), b["fcp_b"])     # (B*T, C)
        h = ag.reshape(h, (B, T, C))                         # (B, T, C)
        log("mlp out (B,T,C)", h)

        x = ag.add(x, h)                                     # residual (B, T, C)
        log("block out (B,T,C)", x)
        return x

    # ---------------------------------------------------------------- loss helper
    def loss(self, idx, targets, ignore_index=-1):
        """Next-token cross entropy. Provided so Step 3 can verify gradient flow;
        the training loop that *uses* it is Step 4."""
        B, T = idx.shape
        logits = self.forward(idx)
        flat = ag.reshape(logits, (B * T, self.cfg.vocab_size))
        return ag.cross_entropy(flat, targets.reshape(-1), ignore_index)


# ======================================================================================
# Report
# ======================================================================================

def report(cfg=None):
    cfg = cfg or Config()
    m = TinyTransformer(cfg)
    total = m.num_params()

    print("=" * 74)
    print("TinyAI model architecture")
    print("=" * 74)
    print(cfg)
    print("head_dim = %d   weight tying = ON (lm_head shares wte)" % cfg.head_dim)
    print("-" * 74)
    print("%-42s %12s %8s" % ("component", "params", "share"))
    print("-" * 74)
    acc = 0
    for name, n in m.param_breakdown():
        acc += n
        print("%-42s %12s %7.1f%%" % (name, "{:,}".format(n), 100.0 * n / total))
    print("-" * 74)
    print("%-42s %12s %7.1f%%" % ("TOTAL", "{:,}".format(total), 100.0))
    assert acc == total, "breakdown %d != parameters() %d" % (acc, total)

    f32 = total * 4
    i8 = total * 1
    print("-" * 74)
    print("float32 footprint : %10s bytes  (%6.2f MB)" % ("{:,}".format(f32), f32 / 1e6))
    print("int8 footprint    : %10s bytes  (%6.2f MB)" % ("{:,}".format(i8), i8 / 1e6))
    print("tokenizer.json    : %10s bytes  (%6.2f MB)"
          % ("{:,}".format(70340), 70340 / 1e6))
    print("est. browser total: %10s bytes  (%6.2f MB)  [int8 + tokenizer]"
          % ("{:,}".format(i8 + 70340), (i8 + 70340) / 1e6))
    print("budget            : 10.00 MB  ->  %.1f%% used" % (100.0 * (i8 + 70340) / 10e6))
    print("=" * 74)

    print("\nforward pass, shape trace (B=2, T=8):")
    idx = np.zeros((2, 8), dtype=np.int64)
    logits = m.forward(idx, verbose=True)
    print("\noutput logits shape: %s  dtype=%s" % (tuple(logits.data.shape),
                                                   logits.data.dtype))
    return m


if __name__ == "__main__":
    report()
