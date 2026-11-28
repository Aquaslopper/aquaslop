"""
TinyAI - Step 1: base corpus generation + cleaning pass.

Purpose
-------
Build a small, deterministic corpus that teaches SYNTAX and DIALOGUE STRUCTURE only.
Deliberately contains NO world facts and NO named entities / lore -- that arrives later
through the PDF ingestion + incremental fine-tuning pipeline.

Every record is generated from a grammar template with guaranteed agreement
(subject-verb number, determiner-noun number, tense consistency). This matters because
Step 5 trains a CONTRASTIVE grammar objective by programmatically corrupting exactly
these properties -- the base corpus must be provably correct for the negatives to mean
anything.

Output
------
data/corpus.txt        blank-line-separated records (statement or dialogue)
data/corpus_stats.json counts, sizes, vocabulary report

Run:  python corpus.py
"""

import json
import os
import random
import re
import sys
import unicodedata
from collections import Counter

SEED = 1337
MAX_WORDS = 12
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
CORPUS_PATH = os.path.join(DATA, "corpus.txt")
STATS_PATH = os.path.join(DATA, "corpus_stats.json")

USER_TAG = "User:"
MODEL_TAG = "Model:"

# --------------------------------------------------------------------------------------
# Cleaning pass.  Also reused by the PDF ingestion pipeline in Step 10, so it must be
# robust to real-world text, not just to our own generated lines.
# --------------------------------------------------------------------------------------

_PUNCT_MAP = {
    "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"',
    "\u2013": "-", "\u2014": "-", "\u2026": "...", "\u00a0": " ",
}
_ALLOWED = re.compile(r"[^a-z0-9 '\.\?,\-:]")


def clean_line(line):
    """Normalize one line to the restricted ASCII form the tokenizer will see.

    Idempotent: clean_line(clean_line(x)) == clean_line(x).
    Speaker tags are preserved with their capital letter; everything else is lowercased
    to keep the subword vocabulary small.
    """
    for bad, good in _PUNCT_MAP.items():
        line = line.replace(bad, good)
    line = unicodedata.normalize("NFKD", line)
    line = line.encode("ascii", "ignore").decode("ascii")

    tag = ""
    stripped = line.lstrip()
    for t in (USER_TAG, MODEL_TAG):
        if stripped.startswith(t):
            tag = t
            line = stripped[len(t):]
            break

    line = line.lower()
    line = _ALLOWED.sub(" ", line)
    line = re.sub(r"\s+", " ", line).strip()
    line = re.sub(r"\s+([\.\?,])", r"\1", line)
    line = re.sub(r"([\.\?,])\1+", r"\1", line)
    return (tag + " " + line).strip() if tag else line


def utterance_of(line):
    """Strip the speaker tag, returning just the spoken text."""
    for t in (USER_TAG, MODEL_TAG):
        if line.startswith(t):
            return line[len(t):].strip()
    return line


def word_count(line):
    u = utterance_of(line)
    return len([w for w in u.split() if w.strip(".?,-")])


# --------------------------------------------------------------------------------------
# Lexicon.  Generic vocabulary only -- no proper nouns, no lore.
# --------------------------------------------------------------------------------------

ANIMATE = [
    ("man", "men"), ("woman", "women"), ("boy", "boys"), ("girl", "girls"),
    ("child", "children"), ("teacher", "teachers"), ("student", "students"),
    ("friend", "friends"), ("doctor", "doctors"), ("farmer", "farmers"),
    ("singer", "singers"), ("writer", "writers"), ("driver", "drivers"),
    ("dog", "dogs"), ("cat", "cats"), ("bird", "birds"), ("horse", "horses"),
]

THINGS = [
    ("book", "books"), ("table", "tables"), ("chair", "chairs"), ("car", "cars"),
    ("letter", "letters"), ("window", "windows"), ("box", "boxes"), ("key", "keys"),
    ("lamp", "lamps"), ("door", "doors"), ("map", "maps"), ("cup", "cups"),
    ("stone", "stones"), ("flower", "flowers"), ("basket", "baskets"),
]

PLACES = [
    ("house", "houses"), ("garden", "gardens"), ("room", "rooms"), ("city", "cities"),
    ("river", "rivers"), ("road", "roads"), ("park", "parks"), ("school", "schools"),
    ("market", "markets"), ("kitchen", "kitchens"), ("field", "fields"),
]

# (base, third_person_singular, past)
TRANS = [
    ("read", "reads", "read"), ("carry", "carries", "carried"),
    ("open", "opens", "opened"), ("close", "closes", "closed"),
    ("find", "finds", "found"), ("hold", "holds", "held"),
    ("clean", "cleans", "cleaned"), ("paint", "paints", "painted"),
    ("move", "moves", "moved"), ("keep", "keeps", "kept"),
    ("want", "wants", "wanted"), ("see", "sees", "saw"),
    ("like", "likes", "liked"), ("break", "breaks", "broke"),
    ("build", "builds", "built"), ("draw", "draws", "drew"),
    ("fix", "fixes", "fixed"), ("bring", "brings", "brought"),
]

INTRANS = [
    ("sleep", "sleeps", "slept"), ("run", "runs", "ran"), ("walk", "walks", "walked"),
    ("laugh", "laughs", "laughed"), ("sing", "sings", "sang"), ("wait", "waits", "waited"),
    ("arrive", "arrives", "arrived"), ("listen", "listens", "listened"),
    ("work", "works", "worked"), ("rest", "rests", "rested"),
    ("smile", "smiles", "smiled"), ("stand", "stands", "stood"), ("sit", "sits", "sat"),
]

ADJ = ["small", "large", "old", "new", "quiet", "bright", "heavy", "light", "warm",
       "cold", "red", "blue", "green", "clean", "empty", "full", "long", "short",
       "happy", "calm"]

ADV = ["quickly", "slowly", "quietly", "gladly", "carefully", "often", "always",
       "never", "sometimes", "early", "late"]

PREP = ["in", "on", "under", "near", "behind", "beside", "inside"]

DET_SING = ["the", "a", "this", "that"]
DET_PLUR = ["the", "some", "two", "three", "many", "these", "those"]

# (subject, object, is_third_singular)
PRONOUNS = [("i", "me", False), ("you", "you", False), ("he", "him", True),
            ("she", "her", True), ("it", "it", True), ("we", "us", False),
            ("they", "them", False)]


def art(det, word):
    """Fix a/an against the following word."""
    if det == "a" and word[0] in "aeiou":
        return "an"
    return det


def np_sing(rng, pool, adj_prob=0.35):
    noun = rng.choice(pool)[0]
    adj = rng.choice(ADJ) if rng.random() < adj_prob else None
    head = adj if adj else noun
    det = art(rng.choice(DET_SING), head)
    return " ".join(x for x in (det, adj, noun) if x)


def np_plur(rng, pool, adj_prob=0.35):
    noun = rng.choice(pool)[1]
    adj = rng.choice(ADJ) if rng.random() < adj_prob else None
    det = rng.choice(DET_PLUR)
    return " ".join(x for x in (det, adj, noun) if x)


# --------------------------------------------------------------------------------------
# Statement / question templates.  Each returns a single line.
# --------------------------------------------------------------------------------------

def gen_statement(rng):
    t = rng.randrange(14)
    people = ANIMATE
    objs = THINGS
    allnouns = ANIMATE + THINGS + PLACES

    if t == 0:                                            # SV present, singular
        base, s3, past = rng.choice(INTRANS)
        return "%s %s." % (np_sing(rng, people), s3)
    if t == 1:                                            # SV present, plural
        base, s3, past = rng.choice(INTRANS)
        return "%s %s." % (np_plur(rng, people), base)
    if t == 2:                                            # SV + adverb
        base, s3, past = rng.choice(INTRANS)
        return "%s %s %s." % (np_sing(rng, people), s3, rng.choice(ADV))
    if t == 3:                                            # SVO present singular
        base, s3, past = rng.choice(TRANS)
        return "%s %s %s." % (np_sing(rng, people), s3, np_sing(rng, objs))
    if t == 4:                                            # SVO present plural
        base, s3, past = rng.choice(TRANS)
        return "%s %s %s." % (np_plur(rng, people), base, np_plur(rng, objs))
    if t == 5:                                            # SVO past
        base, s3, past = rng.choice(TRANS)
        return "%s %s %s." % (np_sing(rng, people), past, np_sing(rng, objs))
    if t == 6:                                            # copula + adjective
        sing = rng.random() < 0.5
        if sing:
            return "%s is %s." % (np_sing(rng, allnouns, 0.0), rng.choice(ADJ))
        return "%s are %s." % (np_plur(rng, allnouns, 0.0), rng.choice(ADJ))
    if t == 7:                                            # copula past
        sing = rng.random() < 0.5
        if sing:
            return "%s was %s." % (np_sing(rng, allnouns, 0.0), rng.choice(ADJ))
        return "%s were %s." % (np_plur(rng, allnouns, 0.0), rng.choice(ADJ))
    if t == 8:                                            # locative PP
        return "%s is %s %s." % (np_sing(rng, objs, 0.0), rng.choice(PREP),
                                 np_sing(rng, PLACES))
    if t == 9:                                            # pronoun subject
        subj, obj, third = rng.choice(PRONOUNS)
        base, s3, past = rng.choice(TRANS)
        return "%s %s %s." % (subj, s3 if third else base, np_sing(rng, objs))
    if t == 10:                                           # negation
        sing = rng.random() < 0.5
        base, s3, past = rng.choice(TRANS)
        if sing:
            return "%s does not %s %s." % (np_sing(rng, people, 0.0), base,
                                           np_sing(rng, objs, 0.0))
        return "%s do not %s %s." % (np_plur(rng, people, 0.0), base,
                                     np_plur(rng, objs, 0.0))
    if t == 11:                                           # modal
        modal = rng.choice(["can", "will", "should", "must"])
        base, s3, past = rng.choice(TRANS)
        return "%s %s %s %s." % (np_sing(rng, people, 0.0), modal, base,
                                 np_sing(rng, objs))
    if t == 12:                                           # yes/no question
        sing = rng.random() < 0.5
        base, s3, past = rng.choice(INTRANS)
        if sing:
            return "does %s %s?" % (np_sing(rng, people, 0.0), base)
        return "do %s %s?" % (np_plur(rng, people, 0.0), base)
    # t == 13                                             # wh-question
    wh = rng.choice(["where", "when", "why"])
    base, s3, past = rng.choice(INTRANS)
    return "%s does %s %s?" % (wh, np_sing(rng, people, 0.0), base)


# --------------------------------------------------------------------------------------
# Dialogue templates.  Teach turn structure, direct address, and -- importantly -- the
# habit of admitting ignorance instead of inventing facts.
# --------------------------------------------------------------------------------------

def gen_dialogue(rng):
    t = rng.randrange(10)
    people = ANIMATE
    objs = THINGS

    if t == 0:                                            # greeting
        u = rng.choice(["hello.", "hi there.", "good morning.", "good evening.",
                        "hello, are you there?"])
        m = rng.choice(["hello.", "hi.", "good morning.", "good evening.",
                        "hello, i am here."])
        return [u, m]
    if t == 1:                                            # how are you
        u = rng.choice(["how are you?", "how are you today?", "are you well?"])
        m = rng.choice(["i am well, thank you.", "i am fine.", "i am well.",
                        "i am good, thank you."])
        return [u, m]
    if t == 2:                                            # locate an object
        obj = rng.choice(objs)[0]
        place = rng.choice(PLACES)[0]
        prep = rng.choice(PREP)
        return ["where is the %s?" % obj,
                "the %s is %s the %s." % (obj, prep, place)]
    if t == 3:                                            # property question
        obj = rng.choice(objs)[0]
        adj = rng.choice(ADJ)
        return ["is the %s %s?" % (obj, adj),
                rng.choice(["yes, the %s is %s." % (obj, adj),
                            "no, the %s is not %s." % (obj, adj)])]
    if t == 4:                                            # unknown -> refuse to invent
        obj = rng.choice(objs + list(PLACES))[0]
        u = rng.choice(["what is the %s?" % obj, "who owns the %s?" % obj,
                        "when did the %s arrive?" % obj])
        m = rng.choice(["i do not know.", "i do not know that.",
                        "i cannot answer that.", "i have no answer for that."])
        return [u, m]
    if t == 5:                                            # request an action
        base, s3, past = rng.choice(TRANS)
        obj = rng.choice(objs)[0]
        return ["please %s the %s." % (base, obj),
                rng.choice(["yes, i will %s the %s." % (base, obj),
                            "i will %s the %s now." % (base, obj)])]
    if t == 6:                                            # clarification
        obj = rng.choice(objs)[0]
        return [rng.choice(["say that again.", "i do not understand.",
                            "can you repeat that?"]),
                rng.choice(["the %s is here." % obj, "i said the %s is ready." % obj,
                            "yes, i will repeat it."])]
    if t == 7:                                            # counting
        n = rng.choice(["two", "three", "four", "five"])
        obj = rng.choice(objs)[1]
        return ["how many %s are there?" % obj, "there are %s %s." % (n, obj)]
    if t == 8:                                            # three-turn exchange
        obj = rng.choice(objs)[0]
        place = rng.choice(PLACES)[0]
        return ["where is the %s?" % obj,
                "the %s is in the %s." % (obj, place),
                "thank you.",
                rng.choice(["you are welcome.", "you are welcome, goodbye."])]
    # t == 9                                              # farewell
    u = rng.choice(["goodbye.", "bye for now.", "that is all, goodbye."])
    m = rng.choice(["goodbye.", "goodbye, see you soon.", "bye."])
    return [u, m]


def format_dialogue(turns):
    out = []
    for i, text in enumerate(turns):
        tag = USER_TAG if i % 2 == 0 else MODEL_TAG
        out.append("%s %s" % (tag, text))
    return out


# --------------------------------------------------------------------------------------
# Build
# --------------------------------------------------------------------------------------

def build(target_statements=2600, target_dialogues=1400, max_attempts=400000):
    rng = random.Random(SEED)
    statements = set()
    dialogues = set()
    attempts = 0
    rejected_long = 0

    while (len(statements) < target_statements or len(dialogues) < target_dialogues):
        attempts += 1
        if attempts > max_attempts:
            print("[warn] hit max_attempts=%d; lexicon may be too small" % max_attempts)
            break

        if len(statements) < target_statements:
            line = clean_line(gen_statement(rng))
            if word_count(line) > MAX_WORDS:
                rejected_long += 1
            elif line:
                statements.add(line)

        if len(dialogues) < target_dialogues:
            turns = [clean_line(t) for t in format_dialogue(gen_dialogue(rng))]
            if any(word_count(t) > MAX_WORDS for t in turns):
                rejected_long += 1
            elif all(turns):
                dialogues.add("\n".join(turns))

    records = sorted(statements) + sorted(dialogues)
    rng.shuffle(records)

    os.makedirs(DATA, exist_ok=True)
    text = "\n\n".join(records) + "\n"
    with open(CORPUS_PATH, "w", encoding="ascii", newline="\n") as f:
        f.write(text)

    lines = [l for l in text.split("\n") if l.strip()]
    vocab = Counter()
    for l in lines:
        for w in utterance_of(l).replace(".", " ").replace("?", " ").replace(",", " ").split():
            vocab[w] += 1

    size = os.path.getsize(CORPUS_PATH)
    stats = {
        "seed": SEED,
        "records": len(records),
        "statement_records": len(statements),
        "dialogue_records": len(dialogues),
        "lines": len(lines),
        "user_lines": sum(1 for l in lines if l.startswith(USER_TAG)),
        "model_lines": sum(1 for l in lines if l.startswith(MODEL_TAG)),
        "bytes": size,
        "max_words": max(word_count(l) for l in lines),
        "mean_words": round(sum(word_count(l) for l in lines) / len(lines), 2),
        "unique_words": len(vocab),
        "generation_attempts": attempts,
        "rejected_too_long": rejected_long,
    }
    with open(STATS_PATH, "w", encoding="ascii", newline="\n") as f:
        json.dump(stats, f, indent=2, sort_keys=True)

    print("[corpus] path            : %s" % CORPUS_PATH)
    print("[corpus] records         : %d  (statements %d / dialogues %d)"
          % (stats["records"], stats["statement_records"], stats["dialogue_records"]))
    print("[corpus] lines           : %d  (User %d / Model %d)"
          % (stats["lines"], stats["user_lines"], stats["model_lines"]))
    print("[corpus] words per line  : max %d, mean %.2f  (limit %d)"
          % (stats["max_words"], stats["mean_words"], MAX_WORDS))
    print("[corpus] unique words    : %d" % stats["unique_words"])
    print("[corpus] attempts        : %d  (rejected too long: %d)"
          % (stats["generation_attempts"], stats["rejected_too_long"]))
    print("[corpus] file size       : %d bytes (%.2f KB)" % (size, size / 1024.0))
    print("[corpus] stats written   : %s (%d bytes)"
          % (STATS_PATH, os.path.getsize(STATS_PATH)))
    return stats


if __name__ == "__main__":
    sys.exit(0 if build() else 0)
