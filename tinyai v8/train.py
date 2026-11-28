"""
TinyAI - Step 4: pure-NumPy training pipeline (base language modelling only).

Contents
--------
  AdamW        decoupled weight decay, bias-corrected, no-decay on 1-D params
  lr_schedule  linear warmup -> cosine decay to 0.1 * lr_max
  DataLoader   packs records into contiguous block_size+1 windows, shifts inputs/targets
  Checkpoint   .npz save/load with SHA-256 weight verification
  train()      the loop, logging loss / lr / grad-norm / tok-per-sec

Scope: standard next-token cross entropy ONLY. The contrastive grammar objective is
Step 5 and is deliberately absent here.

Usage
  python train.py                       # full base run, writes checkpoint
  python train.py --steps 200 --quiet
  python train.py --overfit             # single-batch memorisation sanity check
"""

import argparse
import hashlib
import json
import math
import os
import sys
import time

import numpy as np

import autograd as ag
from model import Config, TinyTransformer
from tokenizer import Tokenizer

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
ARTIFACTS = os.path.join(DATA, "artifacts")
CORPUS_PATH = os.path.join(DATA, "corpus.txt")
CKPT_PATH = os.path.join(ARTIFACTS, "model_base.npz")


# ======================================================================================
# Optimizer
# ======================================================================================

class AdamW(object):
    """AdamW with DECOUPLED weight decay (Loshchilov & Hutter).

    Decay is applied directly to the parameter, not folded into the gradient, so it is
    independent of the adaptive step size. 1-D parameters (biases, LayerNorm gains) are
    excluded from decay -- decaying them measurably hurts at this scale.
    """

    def __init__(self, params, lr=3e-4, betas=(0.9, 0.999), eps=1e-8,
                 weight_decay=0.01):
        self.params = list(params)
        self.lr = lr
        self.b1, self.b2 = betas
        self.eps = eps
        self.wd = weight_decay
        self.t = 0
        self.m = [np.zeros_like(p.data) for p in self.params]
        self.v = [np.zeros_like(p.data) for p in self.params]
        self.decay_mask = [p.data.ndim >= 2 for p in self.params]

    def n_decayed(self):
        return sum(1 for d in self.decay_mask if d)

    def zero_grad(self):
        for p in self.params:
            p.grad = None

    def global_grad_norm(self):
        tot = 0.0
        for p in self.params:
            if p.grad is not None:
                tot += float((p.grad.astype(np.float64) ** 2).sum())
        return math.sqrt(tot)

    def clip_grad_norm(self, max_norm):
        gn = self.global_grad_norm()
        if max_norm > 0 and gn > max_norm:
            s = max_norm / (gn + 1e-6)
            for p in self.params:
                if p.grad is not None:
                    p.grad = p.grad * s
        return gn

    def step(self, lr=None):
        if lr is not None:
            self.lr = lr
        self.t += 1
        bc1 = 1.0 - self.b1 ** self.t
        bc2 = 1.0 - self.b2 ** self.t
        for i, p in enumerate(self.params):
            if p.grad is None:
                continue
            g = p.grad
            self.m[i] = self.b1 * self.m[i] + (1.0 - self.b1) * g
            self.v[i] = self.b2 * self.v[i] + (1.0 - self.b2) * (g * g)
            mhat = self.m[i] / bc1
            vhat = self.v[i] / bc2
            upd = mhat / (np.sqrt(vhat) + self.eps)
            if self.wd > 0.0 and self.decay_mask[i]:
                # decoupled: applied to the weight itself, scaled by lr
                p.data -= (self.lr * self.wd * p.data).astype(p.data.dtype)
            p.data -= (self.lr * upd).astype(p.data.dtype)

    def state(self):
        return {"t": self.t, "m": self.m, "v": self.v}

    def load_state(self, st):
        self.t = int(st["t"])
        self.m = [np.array(x) for x in st["m"]]
        self.v = [np.array(x) for x in st["v"]]


# ======================================================================================
# LR schedule
# ======================================================================================

def lr_schedule(step, max_steps, lr_max, warmup=100, min_ratio=0.1):
    """Linear warmup then cosine decay to min_ratio * lr_max."""
    if step < warmup:
        return lr_max * (step + 1) / float(warmup)
    prog = (step - warmup) / float(max(1, max_steps - warmup))
    prog = min(1.0, max(0.0, prog))
    cos = 0.5 * (1.0 + math.cos(math.pi * prog))
    return lr_max * (min_ratio + (1.0 - min_ratio) * cos)


# ======================================================================================
# Data
# ======================================================================================

class DataLoader(object):
    """Packs the corpus into one contiguous token stream, then serves random
    (block_size + 1) windows sliced into inputs[:-1] / targets[1:].

    Records are wrapped in <bos> ... <eos> so the model learns where an utterance
    begins and ends -- required for the stop-token behaviour in requirement 5.
    """

    def __init__(self, tokenizer, corpus_path=CORPUS_PATH, block_size=128,
                 batch_size=16, val_frac=0.05, seed=1337, verbose=True):
        self.tk = tokenizer
        self.block = block_size
        self.bs = batch_size
        self.rng = np.random.default_rng(seed)

        raw = open(corpus_path, "r", encoding="ascii").read()
        records = [r.strip("\n").replace("\n", " ") for r in raw.split("\n\n") if r.strip()]

        ids = []
        for r in records:
            ids.append(tokenizer.bos_id)
            ids.extend(tokenizer.encode(r))
            ids.append(tokenizer.eos_id)
        stream = np.array(ids, dtype=np.int32)

        n_val = int(len(stream) * val_frac)
        # split on a record boundary so val never starts mid-utterance
        cut = len(stream) - n_val
        while cut < len(stream) and stream[cut] != tokenizer.bos_id:
            cut += 1
        self.train = stream[:cut]
        self.val = stream[cut:]

        self.n_records = len(records)
        if verbose:
            print("[data] corpus            : %s (%d bytes)"
                  % (corpus_path, os.path.getsize(corpus_path)))
            print("[data] records           : %d" % self.n_records)
            print("[data] total tokens      : %d  (train %d / val %d)"
                  % (len(stream), len(self.train), len(self.val)))
            print("[data] block_size        : %d   batch_size: %d" % (self.block, self.bs))
            print("[data] tokens per batch  : %d" % (self.block * self.bs))
            print("[data] steps per epoch   : %.1f"
                  % (len(self.train) / float(self.block * self.bs)))

    def _windows(self, stream, n, rng):
        hi = len(stream) - (self.block + 1)
        assert hi > 0, "corpus shorter than block_size+1"
        starts = rng.integers(0, hi, size=n)
        win = np.stack([stream[s:s + self.block + 1] for s in starts])
        return win[:, :-1].astype(np.int64), win[:, 1:].astype(np.int64)

    def batch(self):
        return self._windows(self.train, self.bs, self.rng)

    def val_batches(self, n=8, seed=99):
        rng = np.random.default_rng(seed)
        return [self._windows(self.val, self.bs, rng) for _ in range(n)]


# ======================================================================================
# Checkpointing
# ======================================================================================

def weights_sha256(model):
    h = hashlib.sha256()
    for name, p in model.named_parameters():
        h.update(name.encode("ascii"))
        h.update(np.ascontiguousarray(p.data).tobytes())
    return h.hexdigest()


def save_checkpoint(model, path=CKPT_PATH, meta=None, verbose=True):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    arrays = {name: p.data for name, p in model.named_parameters()}
    digest = weights_sha256(model)
    payload = dict(arrays)
    payload["__config__"] = np.frombuffer(
        json.dumps(model.cfg.to_dict(), sort_keys=True).encode("ascii"), dtype=np.uint8)
    payload["__meta__"] = np.frombuffer(
        json.dumps(meta or {}, sort_keys=True).encode("ascii"), dtype=np.uint8)
    payload["__sha256__"] = np.frombuffer(digest.encode("ascii"), dtype=np.uint8)
    np.savez(path, **payload)
    size = os.path.getsize(path)
    if verbose:
        print("[ckpt] saved             : %s" % path)
        print("[ckpt] tensors           : %d" % len(arrays))
        print("[ckpt] sha256            : %s" % digest)
        print("[ckpt] file size         : %d bytes (%.2f MB)" % (size, size / 1e6))
    return {"path": path, "bytes": size, "sha256": digest}


def load_checkpoint(path=CKPT_PATH, verbose=True):
    z = np.load(path, allow_pickle=False)
    cfg_d = json.loads(bytes(z["__config__"]).decode("ascii"))
    cfg_d.pop("head_dim", None)
    cfg = Config(**cfg_d)
    model = TinyTransformer(cfg)
    loaded = 0
    for name, p in model.named_parameters():
        assert name in z, "checkpoint missing tensor %r" % name
        a = z[name]
        assert a.shape == p.data.shape, \
            "shape mismatch %s: ckpt %s vs model %s" % (name, a.shape, p.data.shape)
        p.data = a.astype(np.float32)
        loaded += 1
    want = bytes(z["__sha256__"]).decode("ascii")
    got = weights_sha256(model)
    assert want == got, "SHA-256 MISMATCH\n  expected %s\n  got      %s" % (want, got)
    meta = json.loads(bytes(z["__meta__"]).decode("ascii"))
    if verbose:
        print("[ckpt] loaded            : %s (%d bytes)" % (path, os.path.getsize(path)))
        print("[ckpt] tensors restored  : %d" % loaded)
        print("[ckpt] sha256 VERIFIED   : %s" % got)
    return model, meta


# ======================================================================================
# Eval
# ======================================================================================

def evaluate(model, batches):
    tot, n = 0.0, 0
    for xb, yb in batches:
        tot += float(model.loss(xb, yb).data)
        n += 1
    return tot / max(1, n)


# ======================================================================================
# Training
# ======================================================================================

def train(steps=1200, batch_size=16, block_size=128, lr_max=3e-3, warmup=100,
          weight_decay=0.01, grad_clip=1.0, log_every=25, eval_every=100,
          seed=1337, out_path=CKPT_PATH, verbose=True):
    t_start = time.time()
    tk = Tokenizer.load()

    cfg = Config(vocab_size=len(tk), block_size=block_size, seed=seed)
    model = TinyTransformer(cfg)
    loader = DataLoader(tk, block_size=block_size, batch_size=batch_size,
                        seed=seed, verbose=verbose)
    opt = AdamW(model.parameters(), lr=lr_max, betas=(0.9, 0.999), eps=1e-8,
                weight_decay=weight_decay)

    if verbose:
        print("[train] %s" % cfg)
        print("[train] parameters       : %s" % "{:,}".format(model.num_params()))
        print("[train] tensors          : %d  (decayed %d / no-decay %d)"
              % (len(opt.params), opt.n_decayed(), len(opt.params) - opt.n_decayed()))
        print("[train] optimizer        : AdamW b1=%.1f b2=%.3f eps=%g wd=%g"
              % (opt.b1, opt.b2, opt.eps, opt.wd))
        print("[train] lr schedule      : warmup %d -> cosine to %.0f%% of %.2e"
              % (warmup, 10, lr_max))
        print("[train] steps            : %d   grad_clip: %.1f" % (steps, grad_clip))
        print("-" * 78)
        print("%6s %10s %10s %10s %9s %10s" %
              ("step", "loss", "lr", "grad_norm", "tok/s", "elapsed"))
        print("-" * 78)

    val_batches = loader.val_batches(n=6)
    best = {"val": float("inf"), "step": -1, "weights": None}
    history = []
    tokens_done = 0
    init_loss = None
    t_loop = time.time()

    for step in range(steps):
        lr = lr_schedule(step, steps, lr_max, warmup=warmup, min_ratio=0.1)
        xb, yb = loader.batch()

        opt.zero_grad()
        loss = model.loss(xb, yb)
        lv = float(loss.data)   # read BEFORE backward(): backward frees the tape
        loss.backward()
        gn = opt.clip_grad_norm(grad_clip)
        opt.step(lr)

        assert np.isfinite(lv), "loss diverged to %r at step %d" % (lv, step)
        if init_loss is None:
            init_loss = lv
        tokens_done += xb.size
        history.append({"step": step, "loss": lv, "lr": lr, "grad_norm": gn})

        if verbose and (step % log_every == 0 or step == steps - 1):
            el = time.time() - t_loop
            print("%6d %10.4f %10.2e %10.3f %9.0f %9.1fs"
                  % (step, lv, lr, gn, tokens_done / max(el, 1e-9), el))

        if eval_every and (step + 1) % eval_every == 0 and step + 1 < steps:
            vl = evaluate(model, val_batches)
            # Keep the weights with the best validation loss. The corpus is small
            # (4k records) relative to 1.19M params, so train loss keeps falling long
            # after val bottoms out; saving the last step would ship an overfit model.
            star = ""
            if vl < best["val"]:
                best["val"] = vl
                best["step"] = step + 1
                best["weights"] = {n: p.data.copy() for n, p in model.named_parameters()}
                star = " *best*"
            if verbose:
                print("%6s %10.4f   <- validation (ppl %.1f)%s"
                      % ("eval", vl, math.exp(min(vl, 20)), star))

    elapsed = time.time() - t_loop
    final_train = float(np.mean([h["loss"] for h in history[-20:]]))
    last_val = evaluate(model, val_batches)

    # Restore the best-validation weights if the final step is worse.
    restored = False
    if best["weights"] is not None and best["val"] < last_val:
        for n, p in model.named_parameters():
            p.data = best["weights"][n]
        restored = True
    final_val = evaluate(model, val_batches)
    tps = tokens_done / max(elapsed, 1e-9)

    if verbose:
        print("-" * 78)
        print("[train] initial loss     : %.4f  (ln(V) = %.4f)"
              % (init_loss, math.log(cfg.vocab_size)))
        print("[train] final train loss : %.4f  (mean of last 20 steps)" % final_train)
        print("[train] last-step val    : %.4f  (perplexity %.2f)"
              % (last_val, math.exp(min(last_val, 20))))
        if restored:
            print("[train] ROLLED BACK      : to step %d (val %.4f) -- last step overfit"
                  % (best["step"], best["val"]))
        print("[train] final val loss   : %.4f  (perplexity %.2f)"
              % (final_val, math.exp(min(final_val, 20))))
        print("[train] tokens seen      : %s" % "{:,}".format(tokens_done))
        print("[train] wall time        : %.1f s (%.2f min)" % (elapsed, elapsed / 60.0))
        print("[train] throughput       : %.0f tokens/sec" % tps)
        print("[train] sec / step       : %.3f" % (elapsed / max(1, steps)))
        print("-" * 78)

    meta = {
        "step": steps, "init_loss": init_loss, "final_train_loss": final_train,
        "final_val_loss": final_val, "last_step_val_loss": last_val,
        "best_val_step": best["step"], "rolled_back": restored, "tokens_seen": int(tokens_done),
        "seconds": round(elapsed, 2), "tokens_per_sec": round(tps, 1),
        "lr_max": lr_max, "warmup": warmup, "batch_size": batch_size,
        "block_size": block_size, "weight_decay": weight_decay, "seed": seed,
        "objective": "next-token cross entropy (Step 4; no grammar loss yet)",
    }
    info = save_checkpoint(model, out_path, meta, verbose=verbose)
    if verbose:
        print("[train] total wall time  : %.1f s" % (time.time() - t_start))
    return model, history, meta, info


# ======================================================================================
# Overfit sanity check
# ======================================================================================

def overfit(steps=150, n_seq=4, seq_len=16, lr=3e-3, seed=1337, verbose=True):
    """Memorise a single tiny batch. If backprop + AdamW are correct, loss must
    collapse from ~ln(V) to near zero. This is the strongest cheap signal that the
    whole gradient path is sound."""
    tk = Tokenizer.load()
    lines = ["the small dog sleeps.", "User: where is the map?",
             "Model: the map is in the room.", "two birds sing quietly."]
    seqs = []
    for l in lines[:n_seq]:
        ids = [tk.bos_id] + tk.encode(l) + [tk.eos_id]
        ids = (ids + [tk.pad_id] * seq_len)[:seq_len + 1]
        seqs.append(ids)
    arr = np.array(seqs, dtype=np.int64)
    xb, yb = arr[:, :-1], arr[:, 1:]

    cfg = Config(vocab_size=len(tk), block_size=max(seq_len, 8), seed=seed)
    model = TinyTransformer(cfg)
    opt = AdamW(model.parameters(), lr=lr, weight_decay=0.0)

    if verbose:
        print("[overfit] batch shape    : x%s y%s" % (xb.shape, yb.shape))
        print("[overfit] target         : loss < 0.1 within %d steps" % steps)
    losses = []
    for s in range(steps):
        opt.zero_grad()
        loss = model.loss(xb, yb)
        lv = float(loss.data)   # read BEFORE backward(): backward frees the tape
        loss.backward()
        opt.clip_grad_norm(1.0)
        opt.step(lr_schedule(s, steps, lr, warmup=10, min_ratio=0.1))
        losses.append(lv)
        if verbose and (s % 25 == 0 or s == steps - 1):
            print("[overfit] step %4d      : loss %.6f" % (s, losses[-1]))
    return model, losses, (xb, yb)


# ======================================================================================
# CLI
# ======================================================================================

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=1200)
    ap.add_argument("--batch-size", type=int, default=16)
    ap.add_argument("--block-size", type=int, default=128)
    ap.add_argument("--lr", type=float, default=3e-3)
    ap.add_argument("--warmup", type=int, default=100)
    ap.add_argument("--weight-decay", type=float, default=0.01)
    ap.add_argument("--log-every", type=int, default=25)
    ap.add_argument("--out", type=str, default=CKPT_PATH)
    ap.add_argument("--overfit", action="store_true")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args()

    if a.overfit:
        _, losses, _ = overfit()
        print("[overfit] first %.4f -> last %.6f" % (losses[0], losses[-1]))
        print("[overfit] %s" % ("PASS" if losses[-1] < 0.1 else "FAIL"))
        return 0 if losses[-1] < 0.1 else 1

    train(steps=a.steps, batch_size=a.batch_size, block_size=a.block_size,
          lr_max=a.lr, warmup=a.warmup, weight_decay=a.weight_decay,
          log_every=a.log_every, out_path=a.out, verbose=not a.quiet)
    return 0


if __name__ == "__main__":
    sys.exit(main())
