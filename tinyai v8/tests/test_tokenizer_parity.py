"""
TinyAI - Step 7 tokenizer parity tests (Python tokenizer.py vs tokenizer.js).

Standalone:  python tests/test_tokenizer_parity.py     (exit 0 = pass, 1 = fail)

Verifies the browser/Node tokenizer mirrors tokenizer.py exactly:
  1. Node can load tokenizer.js with zero npm dependencies
  2. vocab ids and special ids match tokenizer.json
  3. splitWord / pretokenize parity
  4. encode/tokens/decode parity over dialogue, punctuation, lore/OOV, specials
  5. decode(encode(s)) round-trip for cleaned strings
  6. typed Int32Array output contains the same ids as normal arrays
"""

import json
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from tokenizer import (BOS, EOS, MODEL_TAG, PAD, TOKENIZER_PATH, UNK, USER_TAG,
                       Tokenizer, pretokenize, split_word)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def node_eval(payload):
    script = r'''
const fs = require('fs');
const { Tokenizer, splitWord, pretokenize, constants } = require('./tokenizer.js');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const tk = Tokenizer.load('data/artifacts/tokenizer.json');
const out = {
  nodeVersion: process.version,
  vocabLength: tk.length,
  ids: {
    pad: tk.padId,
    unk: tk.unkId,
    bos: tk.bosId,
    eos: tk.eosId,
    user: tk.ids[constants.USER_TAG],
    model: tk.ids[constants.MODEL_TAG]
  },
  split: {},
  pretokenize: {},
  cases: []
};
for (const w of input.splitWords) out.split[w] = splitWord(w);
for (const s of input.pretokenizeStrings) out.pretokenize[s] = pretokenize(s);
for (const s of input.cases) {
  const ids = tk.encode(s);
  const wrapped = tk.encode(s, {addBos: true, addEos: true});
  const typed = Array.from(tk.encode(s, {typed: true}));
  out.cases.push({
    text: s,
    ids,
    typed,
    tokens: tk.tokens(s),
    decode: tk.decode(ids),
    wrapped,
    wrappedDecodeSkip: tk.decode(wrapped),
    wrappedDecodeKeep: tk.decode(wrapped, {skipSpecial: false})
  });
}
process.stdout.write(JSON.stringify(out));
'''
    r = subprocess.run(["node", "-e", script], cwd=ROOT, input=json.dumps(payload),
                       capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise RuntimeError("node parity harness failed with exit %d" % r.returncode)
    return json.loads(r.stdout)


def cleaned_roundtrip_expected(s):
    """Strings in this bucket are intentionally already in tokenizer-clean form."""
    return s.strip()


def main():
    print("=" * 78)
    print("TinyAI Step 7 - JS tokenizer parity tests")
    print("=" * 78)
    t_all = time.time()

    tk = Tokenizer.load()

    # Cases deliberately include only tokenizer-clean strings for the round-trip gate.
    # Capitalized lore names are tested separately for parity because tokenizer.py expects
    # corpus-cleaned lowercase input and therefore emits <unk> for uppercase letters.
    clean_cases = [
        "",
        "a",
        ".",
        "?",
        "hello",
        "User: hello.",
        "Model: hi.",
        "User: hello. Model: hi.",
        "User: hi. Model: hello. User: bye.",
        "User: where is the book? Model: the book is in the garden.",
        "Model: i do not know.",
        "what? yes, no.",
        "wait... what??",
        "a-b",
        "key: map.",
        "the cat's toy.",
        "12 books.",
        "some books are near the table.",
        "does the girl run?",
        "the old teacher reads this box.",
        "kefka",
        "terra",
        "zidane",
        "exdeath",
        "sephiroth",
        "materia",
        "chocobo",
        "moogle",
        "bahamut",
        "airship",
        "summoner",
        "crystal",
    ]
    uppercase_lore = ["Kefka", "Terra", "Zidane", "Exdeath"]
    literal_special_strings = ["<bos>", "<eos>", "<pad>", "<unk>", "<bos> hello <eos>"]
    cases = clean_cases + uppercase_lore + literal_special_strings

    split_words = ["map?", "well,", "a-b", "key:", "wait...??", "cat's", ""]
    pretokenize_strings = [
        "User: hi",
        "Model: hello.",
        "User: hi. Model: hello.",
        "what? yes, no.",
        "Kefka",
        "<bos> hello <eos>",
    ]

    print("\n[1] Node harness")
    node_path = shutil.which("node")
    check("node executable available", node_path is not None, "-> %s" % node_path)
    check("tokenizer.js exists", os.path.isfile(os.path.join(ROOT, "tokenizer.js")))
    if node_path is None:
        print("Node.js is required for this parity test in the sandbox.")
        return 1

    out = node_eval({
        "cases": cases,
        "splitWords": split_words,
        "pretokenizeStrings": pretokenize_strings,
    })
    check("node harness returned version", out["nodeVersion"].startswith("v"),
          "-> %s" % out["nodeVersion"])

    print("\n[2] vocab / special ids")
    check("vocab length matches", out["vocabLength"] == len(tk),
          "-> JS %d / Python %d" % (out["vocabLength"], len(tk)))
    expected_ids = {
        "pad": tk.ids[PAD], "unk": tk.ids[UNK], "bos": tk.ids[BOS],
        "eos": tk.ids[EOS], "user": tk.ids[USER_TAG], "model": tk.ids[MODEL_TAG],
    }
    check("special ids match", out["ids"] == expected_ids,
          "-> %s" % out["ids"])
    check("canonical special ids", expected_ids ==
          {"pad": 0, "unk": 1, "bos": 2, "eos": 3, "user": 4, "model": 5})

    print("\n[3] splitWord / pretokenize parity")
    split_ok = True
    for w in split_words:
        py = split_word(w)
        js = out["split"][w]
        if py != js:
            split_ok = False
            print("    split mismatch %r: py=%s js=%s" % (w, py, js))
    check("splitWord matches Python", split_ok, "-> %d words" % len(split_words))

    pre_ok = True
    for s in pretokenize_strings:
        py = [[a, b] for a, b in pretokenize(s)]
        js = out["pretokenize"][s]
        if py != js:
            pre_ok = False
            print("    pretokenize mismatch %r: py=%s js=%s" % (s, py, js))
    check("pretokenize matches Python", pre_ok, "-> %d strings" % len(pretokenize_strings))

    print("\n[4] encode/tokens/decode parity")
    case_by_text = {c["text"]: c for c in out["cases"]}
    token_total = 0
    token_mismatches = 0
    encode_bad = []
    token_string_bad = []
    decode_bad = []
    typed_bad = []
    wrapped_bad = []
    for s in cases:
        js = case_by_text[s]
        py_ids = tk.encode(s)
        py_tokens = tk.tokens(s)
        py_dec = tk.decode(py_ids)
        py_wrapped = tk.encode(s, add_bos=True, add_eos=True)
        py_wrapped_skip = tk.decode(py_wrapped)
        py_wrapped_keep = tk.decode(py_wrapped, skip_special=False)

        token_total += max(len(py_ids), len(js["ids"]))
        if py_ids != js["ids"]:
            encode_bad.append((s, py_ids, js["ids"]))
            # position-wise mismatch count for reporting
            for i in range(max(len(py_ids), len(js["ids"]))):
                a = py_ids[i] if i < len(py_ids) else None
                b = js["ids"][i] if i < len(js["ids"]) else None
                token_mismatches += int(a != b)
        if py_tokens != js["tokens"]:
            token_string_bad.append((s, py_tokens, js["tokens"]))
        if py_dec != js["decode"]:
            decode_bad.append((s, py_dec, js["decode"]))
        if py_ids != js["typed"]:
            typed_bad.append((s, py_ids, js["typed"]))
        if (py_wrapped != js["wrapped"] or py_wrapped_skip != js["wrappedDecodeSkip"]
                or py_wrapped_keep != js["wrappedDecodeKeep"]):
            wrapped_bad.append((s, py_wrapped, js["wrapped"],
                                py_wrapped_keep, js["wrappedDecodeKeep"]))

    match_rate = 1.0 - (token_mismatches / float(max(token_total, 1)))
    check("encode ids match Python", not encode_bad,
          "-> %d/%d cases, token match %.2f%%" %
          (len(cases) - len(encode_bad), len(cases), 100 * match_rate))
    check("token strings match Python", not token_string_bad,
          "-> %d/%d cases" % (len(cases) - len(token_string_bad), len(cases)))
    check("decode matches Python", not decode_bad,
          "-> %d/%d cases" % (len(cases) - len(decode_bad), len(cases)))
    check("typed Int32Array ids match", not typed_bad,
          "-> %d/%d cases" % (len(cases) - len(typed_bad), len(cases)))
    check("BOS/EOS wrapped encode/decode matches", not wrapped_bad,
          "-> %d/%d cases" % (len(cases) - len(wrapped_bad), len(cases)))

    if encode_bad:
        s, py, js = encode_bad[0]
        print("    first encode mismatch %r: py=%s js=%s" % (s, py, js))
    if decode_bad:
        s, py, js = decode_bad[0]
        print("    first decode mismatch %r: py=%r js=%r" % (s, py, js))

    print("\n[5] round-trip fidelity on tokenizer-clean strings")
    rt_bad = []
    for s in clean_cases:
        got = case_by_text[s]["decode"]
        want = cleaned_roundtrip_expected(s)
        if got != want:
            rt_bad.append((s, want, got))
    check("decode(encode(s)) === s for cleaned strings", not rt_bad,
          "-> %d/%d" % (len(clean_cases) - len(rt_bad), len(clean_cases)))
    if rt_bad:
        print("    first round-trip mismatch: %r want=%r got=%r" % rt_bad[0])

    lower_no_unk = [s for s in clean_cases if s in ("kefka", "terra", "zidane", "exdeath")
                    and tk.unk_id not in tk.encode(s)]
    check("lowercase fantasy names avoid <unk>", len(lower_no_unk) == 4,
          "-> %s" % lower_no_unk)
    upper_match = all(case_by_text[s]["ids"] == tk.encode(s) for s in uppercase_lore)
    check("uppercase proper nouns match Python fallback", upper_match,
          "-> %s" % {s: case_by_text[s]["tokens"] for s in uppercase_lore})

    print("\n[6] special preservation")
    sample = "User: hello. Model: hi."
    wrapped = case_by_text[sample]["wrapped"]
    kept = case_by_text[sample]["wrappedDecodeKeep"]
    skipped = case_by_text[sample]["wrappedDecodeSkip"]
    check("wrapped ids include BOS/EOS", wrapped[0] == tk.bos_id and wrapped[-1] == tk.eos_id,
          "-> %s ... %s" % (wrapped[:2], wrapped[-2:]))
    check("decode skipSpecial removes BOS/EOS", skipped == sample, "-> %r" % skipped)
    check("decode keepSpecial preserves BOS/EOS strings", BOS in kept and EOS in kept,
          "-> %r" % kept)
    check("dialogue tags stay atomic", case_by_text[sample]["ids"].count(tk.ids[USER_TAG]) == 1
          and case_by_text[sample]["ids"].count(tk.ids[MODEL_TAG]) == 1,
          "-> %s" % case_by_text[sample]["tokens"])

    # ------------------------------------------------------------------ report
    print("\n" + "=" * 78)
    print("node version      : %s" % out["nodeVersion"])
    print("test strings      : %d" % len(cases))
    print("token comparisons : %d" % token_total)
    print("token match rate  : %.2f%%" % (100 * match_rate))
    print("round trips       : %d/%d cleaned strings" % (len(clean_cases) - len(rt_bad), len(clean_cases)))
    print("example User ids  : %s" % case_by_text["User: hello."]["ids"])
    print("example Kefka     : %s -> %s" % (case_by_text["Kefka"]["tokens"],
                                            case_by_text["Kefka"]["decode"]))
    print("example kefka     : %s -> %s" % (case_by_text["kefka"]["tokens"],
                                            case_by_text["kefka"]["decode"]))
    print("suite time        : %.2f s" % (time.time() - t_all))
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
