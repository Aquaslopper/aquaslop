"""
TinyAI - Step 6: quantization + browser weight export.

Exports the Step 5 grammar checkpoint into two runtime files:

  data/artifacts/model.bin   contiguous binary tensor payload
  data/artifacts/model.json  config, tensor offsets, quantization scales

Quantization policy
-------------------
* All NON-LayerNorm tensors are symmetric int8:
      scale = max(abs(W)) / 127
      W_i8  = round(W / scale)
      W_hat = W_i8 * scale
  This includes token embeddings (wte), positional embeddings (wpe), linear/QKV/MLP
  weights, and their small biases. Quantizing non-LN biases saves ~13.8 KB vs f32.

* LayerNorm gains/biases stay float32 for numerical stability:
      h*.ln*.g, h*.ln*.b, lnf.g, lnf.b

The resulting layout is deliberately simple for the Step 8 JS runtime: seek to `offset`,
read `nbytes`, decode as either signed int8 plus scalar `scale` or little-endian f32.
The LM head is tied to `wte`, so no separate head tensor is exported.

Run:
  python3 export.py
"""

import argparse
import hashlib
import json
import os
import time

import numpy as np

from model import Config, TinyTransformer
from train import ARTIFACTS, load_checkpoint, weights_sha256
from tokenizer import TOKENIZER_PATH

GRAMMAR_CKPT = os.path.join(ARTIFACTS, "model_grammar.npz")
LORE_CKPT = os.path.join(ARTIFACTS, "model_lore.npz")
MODEL_BIN = os.path.join(ARTIFACTS, "model.bin")
MODEL_JSON = os.path.join(ARTIFACTS, "model.json")


# ======================================================================================
# Tensor policy and helpers
# ======================================================================================


def is_layernorm_param(name):
    """Only LayerNorm parameters remain float32 in the browser payload."""
    return name == "lnf.g" or name == "lnf.b" or ".ln1." in name or ".ln2." in name


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def quantize_symmetric_i8(a):
    """Return (q_int8, scale_float). Zero tensors use scale=1.0 and all-zero q."""
    arr = np.asarray(a, dtype=np.float32)
    max_abs = float(np.max(np.abs(arr))) if arr.size else 0.0
    scale = max_abs / 127.0 if max_abs > 0.0 else 1.0
    q = np.round(arr / scale).clip(-127, 127).astype(np.int8)
    return q, float(scale)


def dequantize_i8(q, scale):
    return np.asarray(q, dtype=np.float32) * np.float32(scale)


def _tensor_role(name):
    if name == "wte":
        return "token_embedding_tied_lm_head"
    if name == "wpe":
        return "position_embedding"
    if is_layernorm_param(name):
        return "layernorm"
    if name.endswith(".b"):
        return "bias"
    return "weight"


def _layer_layout(cfg):
    layers = []
    for i in range(cfg.n_layer):
        p = "h%d" % i
        layers.append({
            "ln1": {"g": p + ".ln1.g", "b": p + ".ln1.b"},
            "attn": {"w": p + ".attn.w", "b": p + ".attn.b"},
            "proj": {"w": p + ".proj.w", "b": p + ".proj.b"},
            "ln2": {"g": p + ".ln2.g", "b": p + ".ln2.b"},
            "fc": {"w": p + ".fc.w", "b": p + ".fc.b"},
            "fcp": {"w": p + ".fcp.w", "b": p + ".fcp.b"},
        })
    return layers


# ======================================================================================
# Export / import
# ======================================================================================


def default_checkpoint():
    return LORE_CKPT if os.path.isfile(LORE_CKPT) else GRAMMAR_CKPT


def export(checkpoint_path=None, bin_path=MODEL_BIN, json_path=MODEL_JSON,
           verbose=True):
    """Write model.bin/model.json from the current best checkpoint."""
    checkpoint_path = checkpoint_path or default_checkpoint()
    assert os.path.isfile(checkpoint_path), "missing checkpoint: %s" % checkpoint_path
    os.makedirs(os.path.dirname(bin_path), exist_ok=True)
    os.makedirs(os.path.dirname(json_path), exist_ok=True)

    t0 = time.time()
    model, ckpt_meta = load_checkpoint(checkpoint_path, verbose=verbose)
    cfg = model.cfg

    buf = bytearray()
    tensors = {}
    order = []
    q_errors = {}
    dtype_counts = {"int8": 0, "float32": 0}
    raw_f32_bytes = 0

    for name, p in model.named_parameters():
        arr = np.asarray(p.data, dtype=np.float32)
        raw_f32_bytes += int(arr.size * 4)
        offset = len(buf)
        order.append(name)

        if is_layernorm_param(name):
            raw = np.asarray(arr, dtype="<f4").tobytes(order="C")
            buf.extend(raw)
            entry = {
                "shape": list(arr.shape),
                "dtype": "float32",
                "quant": "none",
                "scale": None,
                "offset": offset,
                "nbytes": len(raw),
                "role": _tensor_role(name),
            }
            q_errors[name] = {"max_abs": 0.0, "mean_abs": 0.0}
            dtype_counts["float32"] += 1
        else:
            q, scale = quantize_symmetric_i8(arr)
            raw = q.tobytes(order="C")
            buf.extend(raw)
            deq = dequantize_i8(q, scale)
            err = np.abs(deq - arr)
            entry = {
                "shape": list(arr.shape),
                "dtype": "int8",
                "quant": "symmetric",
                "scale": scale,
                "offset": offset,
                "nbytes": len(raw),
                "role": _tensor_role(name),
            }
            q_errors[name] = {
                "max_abs": float(err.max()) if err.size else 0.0,
                "mean_abs": float(err.mean()) if err.size else 0.0,
            }
            dtype_counts["int8"] += 1

        tensors[name] = entry

    with open(bin_path, "wb") as f:
        f.write(buf)

    bin_sha = sha256_file(bin_path)
    # Sum declared bytes before writing JSON; tests assert this equals file size.
    declared = sum(int(t["nbytes"]) for t in tensors.values())
    assert declared == len(buf), "declared bytes do not match binary buffer"

    meta = {
        "format": "tinyai.int8.v1",
        "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "source_checkpoint": os.path.basename(checkpoint_path),
        "source_checkpoint_sha256": weights_sha256(model),
        "byte_order": "little",
        "storage_order": "row_major_c",
        "tied_lm_head": "wte",
        "quantization": {
            "default": "symmetric_int8_per_tensor",
            "formula": "scale=max(abs(W))/127; q=round(W/scale); deq=q*scale",
            "clip_range": [-127, 127],
            "float32_exceptions": "LayerNorm gains and biases only",
        },
        "config": cfg.to_dict(),
        "tensor_order": order,
        "tensors": tensors,
        "layers": _layer_layout(cfg),
        "final_norm": {"g": "lnf.g", "b": "lnf.b"},
        "files": {
            "model_bin": os.path.basename(bin_path),
            "model_json": os.path.basename(json_path),
            "tokenizer_json": os.path.relpath(TOKENIZER_PATH, os.path.dirname(json_path)),
        },
        "sizes": {
            "raw_float32_bytes": raw_f32_bytes,
            "model_bin_bytes": len(buf),
            "declared_tensor_bytes": declared,
            "compression_vs_float32": raw_f32_bytes / float(max(len(buf), 1)),
        },
        "stats": {
            "tensor_count": len(tensors),
            "dtype_counts": dtype_counts,
            "max_quant_error": max(v["max_abs"] for v in q_errors.values()),
            "mean_quant_error_mean": float(np.mean([v["mean_abs"] for v in q_errors.values()])),
        },
        "model_bin_sha256": bin_sha,
        "checkpoint_meta": {
            "stage": ckpt_meta.get("stage"),
            "final_lm_val_loss": ckpt_meta.get("final_lm_val_loss"),
            "final_contrastive_accuracy": ckpt_meta.get("final_contrastive_accuracy"),
            "final_margin_accuracy": ckpt_meta.get("final_margin_accuracy"),
        },
    }

    # Compact separators keep metadata small enough for the footprint budget.
    with open(json_path, "w", encoding="ascii") as f:
        json.dump(meta, f, sort_keys=True, separators=(",", ":"))

    json_bytes = os.path.getsize(json_path)
    tok_bytes = os.path.getsize(TOKENIZER_PATH) if os.path.isfile(TOKENIZER_PATH) else 0
    total = len(buf) + json_bytes + tok_bytes

    if verbose:
        print("[export] checkpoint        : %s" % checkpoint_path)
        print("[export] tensors           : %d (%d int8 / %d float32)" %
              (len(tensors), dtype_counts["int8"], dtype_counts["float32"]))
        print("[export] raw float32       : %d bytes (%.2f MB)" %
              (raw_f32_bytes, raw_f32_bytes / 1e6))
        print("[export] model.bin         : %s" % bin_path)
        print("[export] model.bin bytes   : %d (%.2f MB, %.2f MiB)" %
              (len(buf), len(buf) / 1e6, len(buf) / (1024.0 * 1024.0)))
        print("[export] model.bin sha256  : %s" % bin_sha)
        print("[export] model.json        : %s" % json_path)
        print("[export] model.json bytes  : %d" % json_bytes)
        print("[export] tokenizer bytes   : %d" % tok_bytes)
        print("[export] runtime payload   : %d bytes (%.2f MB, %.2f MiB)" %
              (total, total / 1e6, total / (1024.0 * 1024.0)))
        print("[export] compression       : %.2fx vs float32 checkpoint tensors" %
              meta["sizes"]["compression_vs_float32"])
        print("[export] max quant error   : %.6f" % meta["stats"]["max_quant_error"])
        print("[export] elapsed           : %.2f s" % (time.time() - t0))
    return meta


def load_export(bin_path=MODEL_BIN, json_path=MODEL_JSON, verify_sha=True):
    """Read exported binary metadata and return (arrays, meta). Arrays are f32."""
    with open(json_path, "r", encoding="ascii") as f:
        meta = json.load(f)
    raw = open(bin_path, "rb").read()
    if verify_sha:
        got = hashlib.sha256(raw).hexdigest()
        assert got == meta["model_bin_sha256"], \
            "model.bin SHA-256 mismatch: expected %s got %s" % (meta["model_bin_sha256"], got)
    arrays = {}
    for name in meta["tensor_order"]:
        t = meta["tensors"][name]
        off = int(t["offset"])
        nbytes = int(t["nbytes"])
        chunk = raw[off:off + nbytes]
        assert len(chunk) == nbytes, "short read for tensor %s" % name
        shape = tuple(int(x) for x in t["shape"])
        if t["dtype"] == "float32":
            arr = np.frombuffer(chunk, dtype="<f4").copy().reshape(shape)
        elif t["dtype"] == "int8":
            q = np.frombuffer(chunk, dtype=np.int8).copy().reshape(shape)
            arr = dequantize_i8(q, float(t["scale"]))
        else:
            raise AssertionError("unsupported exported dtype %r for %s" % (t["dtype"], name))
        arrays[name] = arr.astype(np.float32, copy=False)
    return arrays, meta


def model_from_export(bin_path=MODEL_BIN, json_path=MODEL_JSON, verify_sha=True):
    """Instantiate TinyTransformer and load de-quantized export arrays."""
    arrays, meta = load_export(bin_path, json_path, verify_sha=verify_sha)
    cfg_d = dict(meta["config"])
    cfg_d.pop("head_dim", None)
    model = TinyTransformer(Config(**cfg_d))
    loaded = 0
    for name, p in model.named_parameters():
        assert name in arrays, "missing tensor in export: %s" % name
        assert arrays[name].shape == p.data.shape, \
            "shape mismatch %s: export %s vs model %s" % (name, arrays[name].shape, p.data.shape)
        p.data = arrays[name].astype(np.float32, copy=True)
        loaded += 1
    assert loaded == len(arrays), "unused tensors in export"
    return model, meta


# ======================================================================================
# CLI
# ======================================================================================


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--checkpoint", default=None)
    ap.add_argument("--bin", default=MODEL_BIN)
    ap.add_argument("--json", default=MODEL_JSON)
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    export(args.checkpoint, args.bin, args.json, verbose=not args.quiet)


if __name__ == "__main__":
    main()
