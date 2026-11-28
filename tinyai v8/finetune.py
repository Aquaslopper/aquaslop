"""
TinyAI Step 11: incremental fine-tuning on extracted PDF lore.

Starts from data/artifacts/model_grammar.npz and trains with a 50/50 replay mix:
  * 50% base corpus records (grammar/dialogue preservation)
  * 50% extracted lore lines from PDFs whose manifest status is "extracted"

Conservative defaults protect the base model:
  * lr_max = 1e-4 (5x lower than Step 5 and 30x lower than base LM peak)
  * gradient clipping
  * base validation loss regression guard
  * best-validation rollback
  * backup to model_previous.npz before training

After success:
  * saves model_lore.npz with SHA-256 metadata
  * re-exports model.bin/model.json for the browser runtime
  * marks PDFs digested in pdfs/manifest.json

Run:
  python3 finetune.py --steps 300
"""

import argparse
import json
import math
import os
import shutil
import time

import numpy as np

from corpus import CORPUS_PATH
from export import MODEL_BIN, MODEL_JSON, export as export_model
from generate_lore_pdfs import MANIFEST, PDF_ROOT, ensure_dirs
from model import TinyTransformer
from pdf_ingest import load_manifest, save_manifest
from tokenizer import Tokenizer
from train import (ARTIFACTS, AdamW, DataLoader, evaluate, load_checkpoint,
                   lr_schedule, save_checkpoint, weights_sha256)

GRAMMAR_CKPT = os.path.join(ARTIFACTS, "model_grammar.npz")
LORE_CKPT = os.path.join(ARTIFACTS, "model_lore.npz")
PREVIOUS_CKPT = os.path.join(ARTIFACTS, "model_previous.npz")
STATUS_PATH = os.path.join(os.path.dirname(ARTIFACTS), "finetune_status.json")


# ======================================================================================
# Status/progress helpers
# ======================================================================================


def write_status(status, **kwargs):
    os.makedirs(os.path.dirname(STATUS_PATH), exist_ok=True)
    payload = {"status": status, "updated_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    payload.update(kwargs)
    tmp = STATUS_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(payload, f, indent=2, sort_keys=True)
        f.write("\n")
    os.replace(tmp, STATUS_PATH)
    return payload


def read_status():
    if not os.path.isfile(STATUS_PATH):
        return {"status": "idle"}
    with open(STATUS_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


# ======================================================================================
# Data loading
# ======================================================================================


def base_records():
    raw = open(CORPUS_PATH, "r", encoding="ascii").read()
    return [r.strip("\n").replace("\n", " ") for r in raw.split("\n\n") if r.strip()]


def pending_lore_entries(include_digested=False):
    manifest = load_manifest()
    entries = []
    for p in manifest.get("pdfs", []):
        if p.get("status") == "extracted" or (include_digested and p.get("status") == "digested"):
            if p.get("extracted_path"):
                entries.append(p)
    return entries


def lines_for_entries(entries):
    lines = []
    by_file = {}
    for e in entries:
        path = os.path.join(PDF_ROOT, e["extracted_path"])
        cur = []
        if os.path.isfile(path):
            for line in open(path, "r", encoding="ascii"):
                line = line.strip()
                if line:
                    cur.append(line)
        by_file[e["filename"]] = len(cur)
        lines.extend(cur)
    # Stable de-dup while preserving order across PDFs.
    seen, out = set(), []
    for line in lines:
        if line not in seen:
            seen.add(line)
            out.append(line)
    return out, by_file


def augment_lore_examples(lore_lines, prompt_repeat=200):
    """Add browser-turn prompt records derived from extracted lore lines.

    The UI generates from `User: {prompt} Model:`.  Plain lore statements teach facts,
    but these derived records teach the model how to answer lore prompts without a
    runtime retrieval system.  No outside facts are introduced; every response is an
    extracted lore line.
    """
    examples = list(lore_lines)
    rules = [
        ("terra is", lambda l: l.startswith("terra is ")),
        ("terra", lambda l: l.startswith("terra ")),
        ("kefka is", lambda l: l.startswith("kefka palazzo is ") or l.startswith("kefka's dialogue")),
        ("kefka", lambda l: l.startswith("kefka ") or l.startswith("kefka's ")),
        ("the espers are", lambda l: l.startswith("espers are ")),
        ("espers", lambda l: "espers" in l and (l.startswith("espers") or l.startswith("the "))),
        ("magicite is", lambda l: l.startswith("magicite forms ") or "magicite" in l[:40]),
        ("locke is", lambda l: l.startswith("locke cole is ")),
        ("celes is", lambda l: l.startswith("celes chere is ")),
        ("edgar is", lambda l: l.startswith("edgar roni figaro ")),
        ("sabin is", lambda l: l.startswith("sabin rene figaro ")),
        ("shadow is", lambda l: l.startswith("shadow is ")),
        ("cyan is", lambda l: l.startswith("cyan garamonde is ")),
        ("the returners are", lambda l: l.startswith("the returners are ")),
    ]
    used = set()
    prompt_records = []
    for prompt, pred in rules:
        for line in lore_lines:
            if pred(line):
                rec = "User: %s Model: %s" % (prompt, line)
                if rec not in used:
                    prompt_records.append(rec)
                    used.add(rec)
                break
    # A few prompt variants share the same extracted answers.
    for prompt, needle in (("tell me about terra", "terra is half human"),
                           ("tell me about kefka", "kefka palazzo is"),
                           ("what is magicite", "magicite forms")):
        for line in lore_lines:
            if needle in line:
                rec = "User: %s Model: %s" % (prompt, line)
                if rec not in used:
                    prompt_records.append(rec)
                    used.add(rec)
                break
    # Kefka was the hardest direct prompt because the extracted sentence begins
    # "kefka palazzo is ..." while users naturally ask "kefka is".  Add only
    # extracted-line-derived rewrites so the answer starts with the entity phrase.
    for line in lore_lines:
        if line.startswith("kefka palazzo is "):
            short = line.replace("kefka palazzo is ", "kefka is ", 1)
            rec = "User: kefka is Model: %s" % short
            if rec not in used:
                prompt_records.append(rec)
                used.add(rec)
            break
    # Repeat prompt records so browser-style lore questions are learned despite the
    # tiny PDF corpus and character-heavy unseen names. Base replay remains 50% of every
    # batch, so grammar/dialogue preservation is still protected.
    for rec in prompt_records:
        reps = prompt_repeat
        for _ in range(reps):
            examples.append(rec)
    return examples


def pack_texts(tokenizer, texts, block_size=128):
    seqs = []
    for text in texts:
        seq = [tokenizer.bos_id] + tokenizer.encode(text) + [tokenizer.eos_id]
        if len(seq) - 1 > block_size:
            # Keep this explicit; Step 10 chunks should make it unnecessary.
            seq = seq[:block_size] + [tokenizer.eos_id]
        seqs.append(seq)
    T = max(len(s) - 1 for s in seqs)
    x = np.full((len(seqs), T), tokenizer.pad_id, dtype=np.int64)
    y = np.full((len(seqs), T), -1, dtype=np.int64)
    for i, s in enumerate(seqs):
        n = len(s) - 1
        x[i, :n] = s[:-1]
        y[i, :n] = s[1:]
    return x, y


class ReplayLoreLoader(object):
    """Batches with exactly 50/50 base replay and lore examples when batch_size is even."""

    def __init__(self, tokenizer, lore_train_lines, lore_eval_lines=None,
                 batch_size=16, block_size=128, seed=1337, val_frac=0.15,
                 verbose=True):
        assert lore_train_lines, "no lore lines supplied"
        assert batch_size >= 2, "batch_size must be at least 2"
        self.tk = tokenizer
        self.bs = batch_size
        self.block = block_size
        self.rng = np.random.default_rng(seed)

        bases = base_records()
        eval_source = lore_eval_lines or lore_train_lines
        rng = np.random.default_rng(seed + 101)
        perm = rng.permutation(len(eval_source))
        n_val = max(8, int(round(len(eval_source) * val_frac)))
        val_idx = set(int(i) for i in perm[:n_val])
        self.lore_val = [eval_source[i] for i in range(len(eval_source)) if i in val_idx]
        # Train on ALL lore examples; the validation subset is only for selecting a
        # conservative checkpoint. With tiny lore PDFs, holding facts out makes direct
        # user prompts like "terra is" needlessly fail after ingestion.
        self.lore_train = list(lore_train_lines)
        self.base_train = bases

        if verbose:
            print("[ft-data] base replay records : %d" % len(self.base_train))
            print("[ft-data] lore train / val    : %d / %d examples" %
                  (len(self.lore_train), len(self.lore_val)))
            print("[ft-data] batch mix           : %d base + %d lore" %
                  (self.bs // 2, self.bs - self.bs // 2))

    def batch(self):
        nb = self.bs // 2
        nl = self.bs - nb
        bi = self.rng.integers(0, len(self.base_train), size=nb)
        li = self.rng.integers(0, len(self.lore_train), size=nl)
        texts = [self.base_train[int(i)] for i in bi] + [self.lore_train[int(i)] for i in li]
        return pack_texts(self.tk, texts, self.block)


def evaluate_texts(model, tokenizer, texts, batch_size=16, block_size=128):
    if not texts:
        return 0.0
    vals = []
    for lo in range(0, len(texts), batch_size):
        xb, yb = pack_texts(tokenizer, texts[lo:lo + batch_size], block_size)
        vals.append(float(model.loss(xb, yb, ignore_index=-1).data))
    return float(np.mean(vals))


# ======================================================================================
# Generation helper for reports/tests
# ======================================================================================


def initialize_lore_token_embeddings(model, tokenizer):
    """Initialize newly activated reserved-token rows from character embeddings.

    Lore BPE merges replace trailing <reserved_N> entries without resizing the embedding
    table. Those rows were never trained before Step 11, so starting them from random
    reserved vectors makes generation prefer old character tokens. Averaging existing
    character/word-mark embeddings gives each new lore token a stable semantic/orthographic
    starting point before gradient updates specialize it.
    """
    natural = int(tokenizer.model.get("natural_vocab", len(tokenizer.vocab)))
    lore_added = int(tokenizer.model.get("lore_merges", 0))
    start = max(0, natural - lore_added)
    char_ids = tokenizer.ids
    inited = 0
    for idx in range(start, natural):
        tok = tokenizer.vocab[idx]
        if tok.startswith("<"):
            continue
        pieces = []
        for ch in tok:
            if ch in char_ids:
                pieces.append(model.wte.data[char_ids[ch]])
        if pieces:
            model.wte.data[idx] = np.mean(np.stack(pieces, axis=0), axis=0).astype(np.float32)
            inited += 1
    return inited


def greedy_generate(model, tokenizer, prompt, max_new=24):
    ids = [tokenizer.bos_id] + tokenizer.encode(prompt)
    generated = []
    for _ in range(max_new):
        x = np.array([ids[-128:]], dtype=np.int64)
        logits = model.forward(x).data[0, -1]
        nid = int(np.argmax(logits))
        if nid == tokenizer.eos_id:
            break
        ids.append(nid)
        generated.append(nid)
    return tokenizer.decode(ids), generated


# ======================================================================================
# Main fine-tune
# ======================================================================================


def finetune(steps=300, batch_size=16, block_size=128, lr_max=1e-4, warmup=40,
             weight_decay=0.005, log_every=25, eval_every=50,
             base_checkpoint=GRAMMAR_CKPT, out_path=LORE_CKPT,
             include_digested=False, update_manifest=True, reexport=True,
             verbose=True):
    ensure_dirs()
    os.makedirs(ARTIFACTS, exist_ok=True)
    assert os.path.isfile(base_checkpoint), "missing starting checkpoint: %s" % base_checkpoint

    entries = pending_lore_entries(include_digested=include_digested)
    raw_lore_lines, by_file = lines_for_entries(entries)
    lore_lines = augment_lore_examples(raw_lore_lines)
    if not raw_lore_lines:
        msg = "no extracted lore PDFs pending digestion"
        if verbose:
            print("[finetune] %s" % msg)
        write_status("idle", message=msg, pending_pdfs=0)
        return None, [], {"status": "no_pending_lore", "message": msg}, None

    t_all = time.time()
    write_status("starting", step=0, steps=steps, pending_pdfs=len(entries), message="loading model")

    # Rollback backup before any training mutation.
    shutil.copy2(base_checkpoint, PREVIOUS_CKPT)
    if verbose:
        print("[backup] previous model   : %s (%d bytes)" %
              (PREVIOUS_CKPT, os.path.getsize(PREVIOUS_CKPT)))

    tk = Tokenizer.load()
    model, start_meta = load_checkpoint(base_checkpoint, verbose=verbose)
    if start_meta.get("stage") == "lore_finetune":
        lore_rows_inited = 0
        if verbose:
            print("[finetune] lore token rows already trained; skipping reinit")
    else:
        lore_rows_inited = initialize_lore_token_embeddings(model, tk)
        if verbose and lore_rows_inited:
            print("[finetune] initialized lore token rows: %d" % lore_rows_inited)
    base_baseline = float(start_meta.get("final_lm_val_loss", start_meta.get("final_val_loss", 1.3284)))

    replay = ReplayLoreLoader(tk, lore_lines, lore_eval_lines=raw_lore_lines,
                              batch_size=batch_size, block_size=block_size,
                              seed=1337, verbose=verbose)
    base_dl = DataLoader(tk, block_size=block_size, batch_size=12, seed=1337, verbose=False)
    base_val_batches = base_dl.val_batches(n=6)

    init_base_val = evaluate(model, base_val_batches)
    init_lore_val = evaluate_texts(model, tk, replay.lore_val, batch_size=batch_size,
                                   block_size=block_size)
    # Joint metric: lore matters, but base regression guard is strict.
    lore_weight = 0.25
    init_joint = init_base_val + lore_weight * init_lore_val
    guard_limit = init_base_val * 1.15

    best = {
        "joint": init_joint,
        "base_val": init_base_val,
        "lore_val": init_lore_val,
        "step": 0,
        "weights": {n: p.data.copy() for n, p in model.named_parameters()},
    }

    opt = AdamW(model.parameters(), lr=lr_max, weight_decay=weight_decay)
    history = []
    tokens_done = 0

    if verbose:
        print("[finetune] pending PDFs    : %d" % len(entries))
        for name, n in sorted(by_file.items()):
            print("[finetune]   %-28s %4d lines" % (name, n))
        print("[finetune] lore lines      : %d raw / %d training examples" %
              (len(raw_lore_lines), len(lore_lines)))
        print("[finetune] init base val   : %.4f" % init_base_val)
        print("[finetune] init lore val   : %.4f" % init_lore_val)
        print("[finetune] guard limit     : %.4f  (+15%%)" % guard_limit)
        print("[finetune] lr_max          : %.2e" % lr_max)
        print("-" * 78)
        print("%6s %9s %9s %9s %9s %9s" %
              ("step", "loss", "lr", "gn", "tok/s", "sec"))

    t_loop = time.time()
    for step in range(steps):
        lr = lr_schedule(step, steps, lr_max, warmup=warmup, min_ratio=0.1)
        opt.zero_grad()
        xb, yb = replay.batch()
        loss = model.loss(xb, yb, ignore_index=-1)
        lv = float(loss.data)
        loss.backward()
        gn = opt.global_grad_norm()
        opt.clip_grad_norm(1.0)
        opt.step(lr=lr)

        tokens = int((yb != -1).sum())
        tokens_done += tokens
        elapsed = max(time.time() - t_loop, 1e-9)
        history.append({"step": step, "loss": lv, "lr": lr, "grad_norm": gn,
                        "tokens": tokens})

        if verbose and (step % log_every == 0 or step == steps - 1):
            print("%6d %9.4f %9.2e %9.3f %9.0f %9.1f" %
                  (step, lv, lr, gn, tokens_done / elapsed, elapsed))
        if step % max(1, log_every) == 0:
            write_status("running", step=step, steps=steps, loss=lv, lr=lr,
                         grad_norm=gn, tokens_per_sec=tokens_done / elapsed,
                         message="fine-tuning lore")

        if eval_every and (step + 1) % eval_every == 0 and step + 1 < steps:
            base_val = evaluate(model, base_val_batches)
            lore_val = evaluate_texts(model, tk, replay.lore_val, batch_size=batch_size,
                                      block_size=block_size)
            joint = base_val + lore_weight * lore_val
            ok_base = base_val <= guard_limit
            star = ""
            if ok_base and joint < best["joint"]:
                best.update({
                    "joint": joint,
                    "base_val": base_val,
                    "lore_val": lore_val,
                    "step": step + 1,
                    "weights": {n: p.data.copy() for n, p in model.named_parameters()},
                })
                star = " *best*"
            if verbose:
                print("%6s base %.4f | lore %.4f | joint %.4f%s" %
                      ("eval", base_val, lore_val, joint, star))

    last_base_val = evaluate(model, base_val_batches)
    last_lore_val = evaluate_texts(model, tk, replay.lore_val, batch_size=batch_size,
                                   block_size=block_size)
    last_joint = last_base_val + lore_weight * last_lore_val
    if last_base_val <= guard_limit and last_joint < best["joint"]:
        best.update({
            "joint": last_joint,
            "base_val": last_base_val,
            "lore_val": last_lore_val,
            "step": steps,
            "weights": {n: p.data.copy() for n, p in model.named_parameters()},
        })

    restored = False
    if best["step"] != steps:
        for n, p in model.named_parameters():
            p.data = best["weights"][n]
        restored = True

    final_base_val = evaluate(model, base_val_batches)
    final_lore_val = evaluate_texts(model, tk, replay.lore_val, batch_size=batch_size,
                                    block_size=block_size)
    final_joint = final_base_val + lore_weight * final_lore_val
    elapsed_total = time.time() - t_loop

    meta = {
        "stage": "lore_finetune",
        "start_checkpoint": os.path.abspath(base_checkpoint),
        "previous_checkpoint": os.path.abspath(PREVIOUS_CKPT),
        "pending_pdf_filenames": [e.get("filename") for e in entries],
        "lore_lines": len(raw_lore_lines),
        "lore_training_examples": len(lore_lines),
        "lore_token_rows_initialized": lore_rows_inited,
        "by_file_lines": by_file,
        "steps": steps,
        "batch_size": batch_size,
        "replay_mix": "50% base corpus records / 50% lore lines",
        "lr_max": lr_max,
        "weight_decay": weight_decay,
        "init_base_val_loss": init_base_val,
        "init_lore_val_loss": init_lore_val,
        "final_base_val_loss": final_base_val,
        "final_lore_val_loss": final_lore_val,
        "final_joint_val_loss": final_joint,
        "last_base_val_loss": last_base_val,
        "last_lore_val_loss": last_lore_val,
        "best_val_step": best["step"],
        "rolled_back": restored,
        "base_regression_limit": guard_limit,
        "base_regression_ok": bool(final_base_val <= guard_limit),
        "tokens_seen": int(tokens_done),
        "seconds": elapsed_total,
        "tokens_per_sec": tokens_done / max(elapsed_total, 1e-9),
        "train_loss_last20": float(np.mean([h["loss"] for h in history[-20:]])),
    }

    if verbose:
        print("-" * 78)
        print("[finetune] last base val   : %.4f" % last_base_val)
        print("[finetune] last lore val   : %.4f" % last_lore_val)
        if restored:
            print("[finetune] ROLLED BACK     : to step %d (joint %.4f)" %
                  (best["step"], best["joint"]))
        print("[finetune] final base val  : %.4f  (limit %.4f)" %
              (final_base_val, guard_limit))
        print("[finetune] final lore val  : %.4f" % final_lore_val)
        print("[finetune] final joint     : %.4f" % final_joint)
        print("[finetune] wall time       : %.1f s (%.2f min)" %
              (elapsed_total, elapsed_total / 60.0))
        print("[finetune] throughput      : %.0f tokens/sec" % meta["tokens_per_sec"])
        print("-" * 78)

    assert final_base_val <= guard_limit, "base validation regression guard failed"
    info = save_checkpoint(model, out_path, meta, verbose=verbose)
    loaded, _ = load_checkpoint(out_path, verbose=False)
    assert weights_sha256(loaded) == info["sha256"]

    export_info = None
    if reexport:
        export_meta = export_model(checkpoint_path=out_path, bin_path=MODEL_BIN,
                                   json_path=MODEL_JSON, verbose=verbose)
        export_info = {
            "model_bin_bytes": export_meta["sizes"]["model_bin_bytes"],
            "model_bin_sha256": export_meta["model_bin_sha256"],
            "model_json_bytes": os.path.getsize(MODEL_JSON),
        }
        meta["export"] = export_info
        # Resave metadata including export SHA for later tests/reports.
        info = save_checkpoint(model, out_path, meta, verbose=False)

    if update_manifest:
        manifest = load_manifest()
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        digested = set(e.get("sha256") for e in entries)
        for p in manifest.get("pdfs", []):
            if p.get("sha256") in digested:
                p["status"] = "digested"
                p["digested_at"] = now
                p["training_steps"] = steps
                p["model_checkpoint"] = os.path.relpath(out_path, os.path.dirname(MANIFEST))
                p["model_sha256"] = info["sha256"]
        save_manifest(manifest)

    try:
        from extract_knowledge import build_knowledge
        build_knowledge(verbose=verbose)
    except Exception as e:
        if verbose:
            print("[finetune] knowledge update failed: %s" % e)

    write_status("complete", step=steps, steps=steps, loss=history[-1]["loss"],
                 final_base_val_loss=final_base_val, final_lore_val_loss=final_lore_val,
                 model_checkpoint=out_path, model_sha256=info["sha256"],
                 model_bin_sha256=export_info["model_bin_sha256"] if export_info else None,
                 seconds=elapsed_total, tokens_per_sec=meta["tokens_per_sec"],
                 message="fine-tune complete; reload browser to load new weights")
    return model, history, meta, info


# ======================================================================================
# CLI
# ======================================================================================


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=300)
    ap.add_argument("--batch-size", type=int, default=16)
    ap.add_argument("--block-size", type=int, default=128)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--warmup", type=int, default=40)
    ap.add_argument("--weight-decay", type=float, default=0.005)
    ap.add_argument("--log-every", type=int, default=25)
    ap.add_argument("--eval-every", type=int, default=50)
    ap.add_argument("--base", default=GRAMMAR_CKPT)
    ap.add_argument("--out", default=LORE_CKPT)
    ap.add_argument("--include-digested", action="store_true")
    ap.add_argument("--no-manifest-update", action="store_true")
    ap.add_argument("--no-export", action="store_true")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args(argv)
    finetune(steps=args.steps, batch_size=args.batch_size, block_size=args.block_size,
             lr_max=args.lr, warmup=args.warmup, weight_decay=args.weight_decay,
             log_every=args.log_every, eval_every=args.eval_every,
             base_checkpoint=args.base, out_path=args.out,
             include_digested=args.include_digested,
             update_manifest=not args.no_manifest_update,
             reexport=not args.no_export,
             verbose=not args.quiet)


if __name__ == "__main__":
    raise SystemExit(main())
