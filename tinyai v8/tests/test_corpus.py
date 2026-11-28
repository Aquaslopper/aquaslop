"""
TinyAI - Step 1 sanity tests.

Runs standalone (no pytest required):   python tests/test_corpus.py
Exit code 0 = all pass, 1 = failure.

Asserts the contract that every later step depends on:
  - length      : no line exceeds MAX_WORDS
  - formatting  : restricted ASCII, no double spaces, terminal punctuation
  - dialogue    : strict alternating User:/Model:, always User-first, Model-last
  - dedup       : no duplicate records
  - determinism : same seed -> byte-identical file
  - cleaning    : clean_line is idempotent and strips real-world junk
  - file        : exists, non-empty, size reported
"""

import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from corpus import (CORPUS_PATH, STATS_PATH, MAX_WORDS, MODEL_TAG, USER_TAG,
                    clean_line, utterance_of, word_count)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    if cond:
        PASS.append(name)
        print("  [PASS] %s %s" % (name, detail))
    else:
        FAIL.append(name)
        print("  [FAIL] %s %s" % (name, detail))


def main():
    print("=" * 74)
    print("TinyAI Step 1 - corpus sanity tests")
    print("=" * 74)

    # ---------------------------------------------------------------- file exists
    print("\n[1] file presence")
    check("corpus exists", os.path.isfile(CORPUS_PATH), "-> %s" % CORPUS_PATH)
    check("stats exists", os.path.isfile(STATS_PATH), "-> %s" % STATS_PATH)
    if FAIL:
        print("\nRun `python corpus.py` first.")
        return 1

    size = os.path.getsize(CORPUS_PATH)
    raw = open(CORPUS_PATH, "r", encoding="ascii").read()
    check("corpus non-empty", size > 0, "-> %d bytes (%.2f KB)" % (size, size / 1024.0))
    stats = json.load(open(STATS_PATH))

    records = [r.strip("\n") for r in raw.split("\n\n") if r.strip()]
    lines = [l for l in raw.split("\n") if l.strip()]

    # ---------------------------------------------------------------- length
    print("\n[2] length constraint (<= %d words)" % MAX_WORDS)
    too_long = [l for l in lines if word_count(l) > MAX_WORDS]
    longest = max(lines, key=word_count)
    check("no line over limit", not too_long,
          "-> longest is %d words: %r" % (word_count(longest), longest))
    check("no empty utterance", all(utterance_of(l).strip() for l in lines))

    # ---------------------------------------------------------------- encoding
    print("\n[3] encoding / formatting")
    try:
        raw.encode("ascii")
        ascii_ok = True
    except UnicodeEncodeError:
        ascii_ok = False
    check("pure ASCII", ascii_ok)

    bad_chars = set(re.findall(r"[^a-z0-9 '\.\?,\-:\nUM]", raw))
    check("charset restricted", not bad_chars, "-> unexpected: %r" % sorted(bad_chars))
    check("no double spaces", "  " not in raw)
    check("no trailing space", not re.search(r"[ \t]+\n", raw))
    check("no tabs", "\t" not in raw)
    check("unix newlines", "\r" not in raw)
    check("ends with newline", raw.endswith("\n"))
    check("no 3+ blank lines", "\n\n\n" not in raw)

    unterminated = [l for l in lines if not utterance_of(l).endswith((".", "?"))]
    check("terminal punctuation", not unterminated,
          "-> %d unterminated" % len(unterminated))

    space_before_punct = [l for l in lines if re.search(r"\s[\.\?,]", l)]
    check("no space before punct", not space_before_punct)

    # ---------------------------------------------------------------- dedup
    print("\n[4] deduplication")
    check("records unique", len(records) == len(set(records)),
          "-> %d records, %d unique" % (len(records), len(set(records))))

    # ---------------------------------------------------------------- dialogue
    print("\n[5] dialogue structure")
    dialogs = [r for r in records if USER_TAG in r or MODEL_TAG in r]
    stmts = [r for r in records if r not in dialogs]

    alt_ok = True
    first_ok = True
    last_ok = True
    tag_space_ok = True
    for d in dialogs:
        turns = d.split("\n")
        if not turns[0].startswith(USER_TAG):
            first_ok = False
        if not turns[-1].startswith(MODEL_TAG):
            last_ok = False
        for i, t in enumerate(turns):
            want = USER_TAG if i % 2 == 0 else MODEL_TAG
            if not t.startswith(want):
                alt_ok = False
            if not t.startswith(want + " "):
                tag_space_ok = False

    check("dialogues present", len(dialogs) > 0, "-> %d dialogue records" % len(dialogs))
    check("statements present", len(stmts) > 0, "-> %d statement records" % len(stmts))
    check("strict alternation", alt_ok)
    check("User speaks first", first_ok)
    check("Model speaks last", last_ok)
    check("tag followed by space", tag_space_ok)

    tagged = [l for l in lines if l.startswith((USER_TAG, MODEL_TAG))]
    check("User/Model line counts equal",
          stats["user_lines"] == stats["model_lines"],
          "-> %d / %d" % (stats["user_lines"], stats["model_lines"]))

    inner = [l for l in tagged if USER_TAG in utterance_of(l) or MODEL_TAG in utterance_of(l)]
    check("no tag inside utterance", not inner)

    stmt_lines = [l for r in stmts for l in r.split("\n")]
    check("statements are single-line", all(len(r.split("\n")) == 1 for r in stmts))
    check("statements carry no tag",
          not any(l.startswith((USER_TAG, MODEL_TAG)) for l in stmt_lines))

    # ---------------------------------------------------------------- lore check
    print("\n[6] no lore / proper nouns leaked in")
    caps = set(re.findall(r"(?<![\n])\b[A-Z][a-z]+", raw)) - {"User", "Model"}
    check("no capitalised proper nouns", not caps, "-> found %r" % sorted(caps)[:8])

    # ---------------------------------------------------------------- cleaning
    print("\n[7] clean_line behaviour")
    check("idempotent on corpus", all(clean_line(l) == l for l in lines))

    cases = [
        ("The  DOG   RAN .", "the dog ran."),
        # ellipsis deliberately collapses to a single period: repeated terminal
        # punctuation is normalised away so the tokenizer never sees "..." as a unit.
        ("\u201cSmart\u201d quotes \u2014 dashes\u2026", "smart quotes - dashes."),
        ("User:  Hello   THERE!", "User: hello there"),
        ("caf\u00e9 na\u00efve", "cafe naive"),
        ("a\tb", "a b"),
        ("Model: I am well ,  thanks.", "Model: i am well, thanks."),
    ]
    for src, want in cases:
        got = clean_line(src)
        check("clean %r" % src, got == want, "-> %r" % got)

    check("idempotent on junk",
          all(clean_line(clean_line(s)) == clean_line(s) for s, _ in cases))

    # ---------------------------------------------------------------- determinism
    print("\n[8] determinism (same seed -> same bytes)")
    before = open(CORPUS_PATH, "rb").read()
    r = subprocess.run([sys.executable, "corpus.py"], cwd=ROOT,
                       capture_output=True, text=True)
    after = open(CORPUS_PATH, "rb").read()
    check("regen exit 0", r.returncode == 0)
    check("byte-identical rebuild", before == after,
          "-> %d bytes both runs" % len(after))

    # ---------------------------------------------------------------- stats
    print("\n[9] stats file agrees with corpus")
    check("stats.lines matches", stats["lines"] == len(lines),
          "-> %d" % stats["lines"])
    check("stats.records matches", stats["records"] == len(records),
          "-> %d" % stats["records"])
    check("stats.bytes matches", stats["bytes"] == size, "-> %d" % stats["bytes"])
    check("stats.max_words matches", stats["max_words"] == max(word_count(l) for l in lines),
          "-> %d" % stats["max_words"])

    # ---------------------------------------------------------------- report
    print("\n" + "=" * 74)
    print("corpus      : %s" % CORPUS_PATH)
    print("size        : %d bytes (%.2f KB)" % (size, size / 1024.0))
    print("records     : %d   lines: %d" % (len(records), len(lines)))
    print("dialogues   : %d   statements: %d" % (len(dialogs), len(stmts)))
    print("unique words: %d   max words/line: %d   mean: %.2f"
          % (stats["unique_words"], stats["max_words"], stats["mean_words"]))
    print("-" * 74)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 74)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
