"""
TinyAI - Step 5a: corruption generator for the contrastive grammar objective.

Produces UNGRAMMATICAL negatives from clean corpus lines via small, targeted edits.
Four rule families (matching the corpus generator's guaranteed properties):

  SVA    subject-verb agreement     "the cat runs."   -> "the cat run."
  DETN   determiner-noun number     "a book"          -> "a books"
  TENSE  tense after aux/modal      "can open"        -> "can opened"
  ORDER  local word-order swap      "the small dog"   -> "small the dog"

Every corruption keeps the word count identical and changes 1-2 word positions
(never more than 3), so pairs differ by a minimal targeted edit -- not noise.

CORRECTNESS GUARDS (why each rule cannot accidentally emit grammatical text):
  * s3 -> base only when the detected subject is 3rd-singular AND past != base
    ("reads" -> "read" after "the man" would be valid PAST TENSE for verbs like
    "read" whose past equals the base form -- those verbs are excluded).
  * base -> s3 only when the subject is detectably NOT 3rd-singular
    ("we reads" is a violation regardless of tense collisions).
  * is/are, was/were, do/does, am/is swaps are safe both ways: the subject's
    number is fixed by the original grammatical sentence.
  * DETN only fires after an UNAMBIGUOUS determiner ("the" works with both
    numbers, so it is excluded).
  * TENSE (aux + base -> aux + past) is skipped when past == base ("can read").
  * ORDER only swaps a determiner/preposition with its right neighbour --
    swapping e.g. verb+adverb ("runs quickly" -> "quickly runs") is grammatical
    and therefore never used.

Deterministic: corrupt_line(line, seed) is a pure function.

Run:  python corruption.py     (prints rule coverage + samples for inspection)
"""

import hashlib
import random
import sys

from corpus import (ANIMATE, THINGS, PLACES, TRANS, INTRANS, ADJ,
                    USER_TAG, MODEL_TAG, CORPUS_PATH, utterance_of)

# --------------------------------------------------------------------------------------
# Lexicon-derived lookup tables
# --------------------------------------------------------------------------------------

VERBS = list(TRANS) + list(INTRANS)                      # (base, s3, past)
S3_TO_BASE = {s3: base for base, s3, past in VERBS if past != base}
BASE_TO_S3 = {base: s3 for base, s3, past in VERBS}
BASE_TO_PAST = {base: past for base, s3, past in VERBS if past != base}

NOUNS = list(ANIMATE) + list(THINGS) + list(PLACES)      # (sing, plur)
SING_TO_PLUR = dict(NOUNS)
PLUR_TO_SING = {p: s for s, p in NOUNS}

ADJ_SET = set(ADJ)

# Copula / auxiliary number swaps: always a violation in the flipped direction
# because the subject's number is pinned by the original grammatical line.
COPULA_SWAP = {"is": "are", "are": "is", "was": "were", "were": "was",
               "does": "do", "do": "does", "am": "is"}

DET_SING_UNAMB = {"a", "an", "this", "that"}
DET_PLUR_UNAMB = {"some", "many", "these", "those", "two", "three", "four", "five"}
DETS = DET_SING_UNAMB | DET_PLUR_UNAMB | {"the"}
PREPS = {"in", "on", "under", "near", "behind", "beside", "inside"}
AUX = {"can", "will", "should", "must", "not", "please", "to"}

RULES = ("SVA", "DETN", "TENSE", "ORDER")

_PUNCT = ".?,"


def _split(word):
    """'dog.' -> ('dog', '.')  ;  'runs' -> ('runs', '')"""
    core = word.rstrip(_PUNCT)
    return core, word[len(core):]


def subject_number(words):
    """Best-effort subject number from the first NP of a declarative line.
    Returns 'sing', 'plur', or 'unknown' (rules requiring a number skip 'unknown')."""
    if not words:
        return "unknown"
    w0, _ = _split(words[0])
    if w0 in ("he", "she", "it"):
        return "sing"
    if w0 in ("i", "you", "we", "they"):
        return "plur"                # "not 3rd-singular" for agreement purposes
    if w0 in DET_SING_UNAMB:
        return "sing"
    if w0 in DET_PLUR_UNAMB:
        return "plur"
    if w0 == "the" and len(words) >= 2:
        for i in (1, 2):             # noun directly after, or after one adjective
            if i >= len(words):
                break
            wi, _ = _split(words[i])
            if wi in SING_TO_PLUR:
                return "sing"
            if wi in PLUR_TO_SING:
                return "plur"
            if wi not in ADJ_SET:
                break
    return "unknown"


# --------------------------------------------------------------------------------------
# The four rules.  Each takes the word list and an rng; returns a NEW word list or
# None when the rule does not apply to this line.
# --------------------------------------------------------------------------------------

def rule_sva(words, rng):
    """Break subject-verb agreement with a single verb/copula substitution."""
    subj = subject_number(words)
    cands = []
    for i, w in enumerate(words):
        core, punct = _split(w)
        if core in COPULA_SWAP:
            cands.append((i, COPULA_SWAP[core] + punct))
        elif subj == "sing" and core in S3_TO_BASE:
            cands.append((i, S3_TO_BASE[core] + punct))
        elif subj == "plur" and core in BASE_TO_S3:
            # guard: verb must not directly follow an aux ("can reads" is TENSE-ish
            # but still fine as a violation; keep it -- however "to read" after
            # "not"/"will" etc. stays a violation too, so no extra guard needed)
            cands.append((i, BASE_TO_S3[core] + punct))
    if not cands:
        return None
    i, repl = cands[rng.randrange(len(cands))]
    out = list(words)
    out[i] = repl
    return out


def rule_detn(words, rng):
    """Break determiner-noun number agreement: flip the noun after an
    unambiguous determiner (optionally spanning one adjective)."""
    cands = []
    for i, w in enumerate(words[:-1]):
        det, _ = _split(w)
        if det not in DET_SING_UNAMB and det not in DET_PLUR_UNAMB:
            continue
        j = i + 1
        cj, _ = _split(words[j])
        if cj in ADJ_SET and j + 1 < len(words):
            j += 1
            cj, _ = _split(words[j])
        core, punct = _split(words[j])
        if det in DET_SING_UNAMB and core in SING_TO_PLUR:
            cands.append((j, SING_TO_PLUR[core] + punct))
        elif det in DET_PLUR_UNAMB and core in PLUR_TO_SING:
            cands.append((j, PLUR_TO_SING[core] + punct))
    if not cands:
        return None
    j, repl = cands[rng.randrange(len(cands))]
    out = list(words)
    out[j] = repl
    return out


def rule_tense(words, rng):
    """Break tense consistency: base verb after an aux/modal/'please'/'not'/'to'
    becomes past ("can open" -> "can opened")."""
    cands = []
    for i in range(1, len(words)):
        prev, _ = _split(words[i - 1])
        core, punct = _split(words[i])
        if prev in AUX and core in BASE_TO_PAST:
            cands.append((i, BASE_TO_PAST[core] + punct))
    if not cands:
        return None
    i, repl = cands[rng.randrange(len(cands))]
    out = list(words)
    out[i] = repl
    return out


def rule_order(words, rng):
    """Local word-order violation: swap a determiner or preposition with its
    right-hand neighbour ("the small dog" -> "small the dog")."""
    cands = []
    for i in range(len(words) - 1):
        core, punct = _split(words[i])
        nxt, npunct = _split(words[i + 1])
        if punct or npunct:                  # never move punctuation mid-sentence
            continue
        if core in DETS and (nxt in ADJ_SET or nxt in SING_TO_PLUR
                             or nxt in PLUR_TO_SING):
            cands.append(i)
        elif core in PREPS and nxt in DETS:
            cands.append(i)
    if not cands:
        return None
    i = cands[rng.randrange(len(cands))]
    out = list(words)
    out[i], out[i + 1] = out[i + 1], out[i]
    return out


_RULE_FN = {"SVA": rule_sva, "DETN": rule_detn, "TENSE": rule_tense,
            "ORDER": rule_order}


# --------------------------------------------------------------------------------------
# Public API
# --------------------------------------------------------------------------------------

def word_diff(a_words, b_words):
    """Number of differing positions (word counts must match)."""
    assert len(a_words) == len(b_words), "corruption changed word count"
    return sum(1 for x, y in zip(a_words, b_words) if x != y)


def corrupt_line(line, seed, rules=RULES):
    """Corrupt one clean corpus line.  Preserves the speaker tag.

    Returns (corrupted_line, rule_name) or (None, None) when no rule applies
    (e.g. 'hello.' has nothing to corrupt).  Deterministic in (line, seed).
    """
    stable = int(hashlib.sha256(line.encode("ascii")).hexdigest()[:8], 16)
    rng = random.Random(stable ^ seed)
    tag = ""
    text = line
    for t in (USER_TAG, MODEL_TAG):
        if line.startswith(t):
            tag = t
            text = line[len(t):].strip()
            break
    words = text.split()
    if len(words) < 2:
        return None, None
    order = list(rules)
    rng.shuffle(order)
    for name in order:
        out = _RULE_FN[name](words, rng)
        if out is not None and out != words:
            nd = word_diff(words, out)
            assert 1 <= nd <= 3, "rule %s made %d edits on %r" % (name, nd, line)
            corrupted = " ".join(out)
            return (tag + " " + corrupted).strip() if tag else corrupted, name
    return None, None


def make_pairs(lines, seed=1337, rules=RULES):
    """[(clean_line, corrupted_line, rule), ...] for every corruptible line."""
    pairs = []
    for k, ln in enumerate(lines):
        bad, rule = corrupt_line(ln, seed + k, rules)
        if bad is not None:
            pairs.append((ln, bad, rule))
    return pairs


def corpus_lines(path=CORPUS_PATH):
    """Unique lines of the corpus, original order preserved."""
    raw = open(path, "r", encoding="ascii").read()
    seen, out = set(), []
    for rec in raw.split("\n\n"):
        for ln in rec.strip("\n").split("\n"):
            ln = ln.strip()
            if ln and ln not in seen:
                seen.add(ln)
                out.append(ln)
    return out


# --------------------------------------------------------------------------------------
# Inspection run
# --------------------------------------------------------------------------------------

if __name__ == "__main__":
    lines = corpus_lines()
    pairs = make_pairs(lines)
    from collections import Counter
    by_rule = Counter(r for _, _, r in pairs)
    print("[corruption] unique corpus lines : %d" % len(lines))
    print("[corruption] corruptible         : %d  (%.1f%%)"
          % (len(pairs), 100.0 * len(pairs) / len(lines)))
    print("[corruption] rule mix            : %s" % dict(sorted(by_rule.items())))
    edit_counts = Counter()
    for clean, bad, rule in pairs:
        edit_counts[word_diff(utterance_of(clean).split(),
                              utterance_of(bad).split())] += 1
    print("[corruption] edits per pair      : %s" % dict(sorted(edit_counts.items())))

    rng = random.Random(7)
    print("\n--- samples (rule | clean -> corrupted) ---")
    shown = {r: 0 for r in RULES}
    for clean, bad, rule in rng.sample(pairs, len(pairs)):
        if shown[rule] >= 4:
            continue
        shown[rule] += 1
        print("%-6s | %s" % (rule, clean))
        print("       | %s" % bad)
        if all(v >= 4 for v in shown.values()):
            break
