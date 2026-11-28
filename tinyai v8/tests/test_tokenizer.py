"""
TinyAI - Step 2 sanity tests.

Standalone:  python tests/test_tokenizer.py     (exit 0 = pass, 1 = fail)

Contract verified here:
  round-trip     decode(encode(x)) == x on every corpus line
  specials       <pad>/<unk>/<bos>/<eos>/User:/Model: reserved, atomic, stable ids
  OOV fallback   fantasy words split into subwords, never <unk>, never all-chars
  determinism    retrain -> byte-identical tokenizer.json
  portability    JSON is ASCII, no floats, ids contiguous -> safe for tokenizer.js
"""

import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from corpus import CORPUS_PATH
from tokenizer import (BOS, EOS, MODEL_TAG, PAD, SPECIALS, TOKENIZER_PATH, UNK,
                       USER_TAG, WORD_MARK, Tokenizer, pretokenize, split_word)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def main():
    print("=" * 74)
    print("TinyAI Step 2 - tokenizer sanity tests")
    print("=" * 74)

    # ------------------------------------------------------------------ [1] artifact
    print("\n[1] artifact")
    check("tokenizer.json exists", os.path.isfile(TOKENIZER_PATH), "-> %s" % TOKENIZER_PATH)
    if FAIL:
        print("\nRun `python tokenizer.py` first.")
        return 1
    size = os.path.getsize(TOKENIZER_PATH)
    tk = Tokenizer.load()
    model = tk.model
    check("non-empty", size > 0, "-> %d bytes (%.2f KB)" % (size, size / 1024.0))
    check("vocab in 2000-4000", 2000 <= len(tk) <= 4000, "-> %d" % len(tk))
    check("vocab entries unique", len(set(tk.vocab)) == len(tk.vocab))
    check("ids contiguous 0..N-1", all(tk.ids[t] == i for i, t in enumerate(tk.vocab)))

    # ------------------------------------------------------------------ [2] specials
    print("\n[2] special tokens")
    check("all specials present", all(s in tk.ids for s in SPECIALS))
    check("pad=0 unk=1 bos=2 eos=3",
          (tk.pad_id, tk.unk_id, tk.bos_id, tk.eos_id) == (0, 1, 2, 3),
          "-> %s" % [tk.pad_id, tk.unk_id, tk.bos_id, tk.eos_id])
    check("User: id stable", tk.ids[USER_TAG] == 4, "-> %d" % tk.ids[USER_TAG])
    check("Model: id stable", tk.ids[MODEL_TAG] == 5, "-> %d" % tk.ids[MODEL_TAG])

    # tags must be ATOMIC - one id, never split
    for tag in (USER_TAG, MODEL_TAG):
        ids = tk.encode(tag)
        check("%r is one token" % tag, ids == [tk.ids[tag]], "-> %s" % ids)

    line = "User: hello. Model: hi."
    ids = tk.encode(line)
    check("tags atomic mid-line", ids.count(tk.ids[USER_TAG]) == 1
          and ids.count(tk.ids[MODEL_TAG]) == 1, "-> %s" % tk.tokens(line))

    # no merge may ever produce a special-token string
    merged = {a + b for a, b in model["merges"]}
    check("no merge collides with special", not (merged & set(SPECIALS)))

    # bos/eos wrapping
    w = tk.encode("the cat sleeps.", add_bos=True, add_eos=True)
    check("bos/eos wrap", w[0] == tk.bos_id and w[-1] == tk.eos_id,
          "-> %s ... %s" % (w[:2], w[-2:]))
    check("specials skipped in decode", tk.decode(w) == "the cat sleeps.",
          "-> %r" % tk.decode(w))
    check("specials kept when asked", BOS in tk.decode(w, skip_special=False))

    # ------------------------------------------------------------------ [3] roundtrip
    print("\n[3] round-trip on corpus")
    lines = [l for l in open(CORPUS_PATH, encoding="ascii").read().split("\n") if l.strip()]
    bad = []
    counts = []
    for l in lines:
        ids = tk.encode(l)
        counts.append(len(ids))
        if tk.decode(ids) != l:
            bad.append((l, tk.decode(ids)))
    check("decode(encode(x))==x all lines", not bad,
          "-> %d/%d lines ok%s" % (len(lines) - len(bad), len(lines),
                                   ("; first bad %r -> %r" % bad[0]) if bad else ""))
    check("no <unk> on corpus", not any(tk.unk_id in tk.encode(l) for l in lines))

    full = open(CORPUS_PATH, encoding="ascii").read()
    recs = [r.strip("\n") for r in full.split("\n\n") if r.strip()]
    multi = [r for r in recs if "\n" in r]
    ok = all(tk.decode(tk.encode(r.replace("\n", " "))) == r.replace("\n", " ")
             for r in multi[:200])
    check("multi-turn records round-trip", ok, "-> %d checked" % min(200, len(multi)))

    # ------------------------------------------------------------------ [4] edge cases
    print("\n[4] edge cases")
    edges = ["", "a", ".", "?", "hello", "i do not know.", "there are two books.",
             "User: how many books are there?", "Model: i do not know.",
             "the cat's toy.", "a-b", "what? yes, no.", "12 books.",
             "User: hi. Model: hello. User: bye."]
    for e in edges:
        got = tk.decode(tk.encode(e))
        check("round-trip %r" % e, got == e.strip(), "-> %r" % got)

    # ------------------------------------------------------------------ [5] OOV
    print("\n[5] OOV / fantasy vocabulary fallback")
    lore = ["kefka", "sephiroth", "materia", "chocobo", "moogle", "esper", "midgar",
            "zidane", "setzer", "quistis", "jecht", "bahamut", "tifa", "barret",
            "cloud", "terra", "celes", "airship", "summoner", "crystal"]
    unk_hits = [w for w in lore if tk.unk_id in tk.encode(w)]
    check("no <unk> on lore words", not unk_hits, "-> offenders: %s" % unk_hits)

    rt = [w for w in lore if tk.decode(tk.encode(w)) != w]
    check("lore words round-trip", not rt, "-> offenders: %s" % rt)

    npieces = {w: len(tk.encode(w)) for w in lore}
    avg = sum(npieces.values()) / float(len(lore))
    check("subword not char-fragmentation", avg < 6.0,
          "-> avg %.2f pieces/word (char-level would be ~%.1f)"
          % (avg, sum(len(w) for w in lore) / float(len(lore))))

    merged_any = [w for w in lore if any(len(p) >= 2 for p in tk.tokens(w))]
    check("every lore word uses >=1 multi-char piece", len(merged_any) == len(lore),
          "-> %d/%d" % (len(merged_any), len(lore)))
    print("        e.g. kefka=%s  sephiroth=%s" % (tk.tokens("kefka"), tk.tokens("sephiroth")))

    # alphabet must cover all letters so future lore is always encodable
    missing = [c for c in "abcdefghijklmnopqrstuvwxyz0123456789" if c not in tk.ids]
    check("full a-z 0-9 in vocab", not missing, "-> missing %s" % missing)

    # ------------------------------------------------------------------ [6] reserved
    print("\n[6] reserved capacity for PDF ingestion")
    res = [t for t in tk.vocab if t.startswith("<reserved_")]
    check("reserved slots exist", len(res) > 0, "-> %d free slots" % len(res))
    check("reserved are trailing",
          tk.vocab[len(tk.vocab) - len(res):] == res)
    check("natural+reserved==vocab",
          model["natural_vocab"] + model["reserved"] == len(tk.vocab),
          "-> %d + %d = %d" % (model["natural_vocab"], model["reserved"], len(tk.vocab)))

    # ------------------------------------------------------------------ [7] JS parity
    print("\n[7] JS portability of the serialized format")
    txt = open(TOKENIZER_PATH, encoding="ascii").read()
    try:
        txt.encode("ascii")
        a_ok = True
    except UnicodeEncodeError:
        a_ok = False
    check("file is pure ASCII", a_ok)
    check("no floats in model",
          not any(isinstance(v, float) for v in model.values()))
    check("merges are [str,str]",
          all(isinstance(m, list) and len(m) == 2 and all(isinstance(x, str) for x in m)
              for m in model["merges"]))
    check("word_mark absent from corpus text", WORD_MARK not in full,
          "-> '%s' is a safe sentinel" % WORD_MARK)
    check("split_word attaches mark to head only",
          split_word("map?") == [WORD_MARK + "map", "?"],
          "-> %s" % split_word("map?"))
    check("pretokenize handles tag+space",
          pretokenize("User: hi") == [("special", USER_TAG), ("word", WORD_MARK + "hi")])

    # ------------------------------------------------------------------ [8] determinism
    print("\n[8] determinism")
    before = open(TOKENIZER_PATH, "rb").read()
    r = subprocess.run([sys.executable, "tokenizer.py"], cwd=ROOT,
                       capture_output=True, text=True)
    after = open(TOKENIZER_PATH, "rb").read()
    check("retrain exit 0", r.returncode == 0)
    check("byte-identical retrain", before == after, "-> %d bytes both runs" % len(after))
    tk2 = Tokenizer.load()
    check("encodings stable across reload",
          all(tk.encode(l) == tk2.encode(l) for l in lines[:500]))

    # ------------------------------------------------------------------ report
    total = sum(counts)
    chars = sum(len(l) for l in lines)
    print("\n" + "=" * 74)
    print("tokenizer.json   : %s" % TOKENIZER_PATH)
    print("file size        : %d bytes (%.2f KB)" % (size, size / 1024.0))
    print("vocab size       : %d  (natural %d + reserved %d)"
          % (len(tk), model["natural_vocab"], model["reserved"]))
    print("merges learned   : %d%s" % (len(model["merges"]),
                                       "  [BPE exhausted]" if model["exhausted"] else ""))
    print("corpus lines     : %d   total tokens: %d" % (len(lines), total))
    print("tokens per line  : mean %.2f   max %d   min %d"
          % (total / float(len(lines)), max(counts), min(counts)))
    print("chars per token  : %.2f   compression: %.2fx vs char-level"
          % (chars / float(total), chars / float(total)))
    print("lore avg pieces  : %.2f" % avg)
    print("-" * 74)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 74)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
