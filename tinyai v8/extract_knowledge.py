"""
TinyAI Step 13: lightweight symbolic knowledge extraction.

Builds data/artifacts/knowledge.json from:
  * pdfs/extracted/*.txt lore lines
  * data/corpus.txt base corpus/model-answer lines
  * a tiny manual common-sense seed

The extractor is intentionally simple and offline: regex patterns only, no external NLP.
It is used by reasoning.js in the browser before falling back to the transformer.

Run:
  python3 extract_knowledge.py
"""

import argparse
import json
import os
import re
import time

from corpus import CORPUS_PATH, clean_line

ROOT = os.path.dirname(os.path.abspath(__file__))
ARTIFACTS = os.path.join(ROOT, "data", "artifacts")
KNOWLEDGE_PATH = os.path.join(ARTIFACTS, "knowledge.json")
PERSONALITY_PATH = os.path.join(ROOT, "data", "personality.json")
EXTRACTED = os.path.join(ROOT, "pdfs", "extracted")

WORD_NUMBERS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12,
}

STOP_SUBJECT_PREFIXES = {
    "a", "an", "the", "this", "that", "these", "those", "some", "any"
}

LOCATION_WORDS = {
    "city", "kingdom", "capital", "realm", "land", "continent", "tower",
    "world", "castle", "room", "house", "field", "market", "road", "river",
    "park", "school", "mine", "mines", "desert", "north", "south", "east",
    "west", "inside", "outside", "under", "beside", "near", "behind",
}

LOCATION_PREPS = (
    "in ", "on ", "at ", "under ", "beside ", "near ", "behind ",
    "inside ", "outside ", "from ", "within ", "around ", "by "
)

MANUAL_FACTS = [
    ("we", "are", "here", "manual", "common_sense", "we are here."),
    ("you", "are", "the model", "manual", "identity", "you are the model."),
    ("i", "am", "the user", "manual", "identity", "i am the user."),
    ("tinyai", "is", "a local browser language model", "manual", "definition",
     "tinyai is a local browser language model."),
]


def load_personality(path=PERSONALITY_PATH):
    if not os.path.isfile(path):
        return None
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def personality_summary(p):
    if not p:
        return None
    keys = ("id", "name", "display_name", "tag", "pronouns", "traits",
            "speech_style", "hidden_context", "singular_subjects")
    return {k: p.get(k) for k in keys if k in p}


def normalize_spaces(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def sentence(s):
    s = normalize_spaces(s).strip(" ,;:")
    if not s:
        return ""
    if s[-1] not in ".?":
        s += "."
    return s


def normalize_line(raw):
    line = normalize_spaces(raw)
    if line.startswith("Model:"):
        line = line[len("Model:"):].strip()
    elif line.startswith("User:"):
        # User prompts are usually questions/commands, not facts.
        return ""
    line = clean_line(line)
    return sentence(line)


def canonical_subject(raw):
    s = normalize_spaces(raw).lower()
    s = s.replace("'s", "")
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    s = normalize_spaces(s)
    words = s.split()
    while words and words[0] in STOP_SUBJECT_PREFIXES:
        words.pop(0)
    return " ".join(words)


def valid_subject(subject):
    if not subject:
        return False
    words = subject.split()
    if len(words) > 5:
        return False
    bad = {"i", "you", "we", "he", "she", "it", "they", "there"}
    if subject in bad:
        return True  # manual/common dialogue subjects are allowed
    if any(w in {"while", "because", "when", "and"} for w in words[:-1]):
        return False
    return True


def aliases_for(subject):
    aliases = {subject}
    words = subject.split()
    if len(words) > 1:
        first = words[0]
        if first not in STOP_SUBJECT_PREFIXES and len(first) > 1:
            aliases.add(first)
        # Also map surname-free possessive/compound heads such as "kefka poison".
        if first in {"terra", "kefka", "locke", "celes", "edgar", "sabin", "cyan",
                     "shadow", "gau", "setzer", "mog", "relm", "strago", "gestahl"}:
            aliases.add(first)
    return sorted(aliases)


def locationish(obj):
    o = obj.lower()
    if o.startswith(LOCATION_PREPS):
        return True
    words = set(re.sub(r"[^a-z0-9 ]+", " ", o).split())
    return bool(words & LOCATION_WORDS)


def add_fact(facts, subject, predicate, obj, source, kind, line, confidence=1.0,
             priority=0, aliases=None):
    subject = canonical_subject(subject)
    obj = normalize_spaces(obj).strip(" .")
    line = sentence(line)
    if not valid_subject(subject) or not obj or not line:
        return
    all_aliases = set(aliases_for(subject))
    for a in aliases or []:
        ca = canonical_subject(a)
        if ca:
            all_aliases.add(ca)
    fact = {
        "subject": subject,
        "predicate": predicate,
        "object": obj,
        "kind": kind,
        "answer": line,
        "source": source,
        "aliases": sorted(all_aliases),
        "confidence": float(confidence),
        "priority": int(priority),
    }
    facts.append(fact)


def add_personality_facts(facts, personality):
    if not personality:
        return
    ident = personality.get("identity", {})
    prefs = personality.get("preferences", {})
    display = personality.get("display_name") or personality.get("name") or "terra"
    name = personality.get("name") or display.lower()
    source = "personality"
    priority = 100

    identity_answer = ident.get("answer") or ("i am %s." % display)
    add_fact(facts, "you", "are", display, source, "identity", identity_answer,
             confidence=1.0, priority=priority,
             aliases=["yourself", "identity", "terra", name, display])
    add_fact(facts, "your name", "is", display, source, "identity_name",
             ident.get("name_answer") or ("my name is %s." % display),
             confidence=1.0, priority=priority, aliases=["name", "my name"])
    add_fact(facts, "you", "feel", "hopeful", source, "feeling",
             ident.get("feeling_answer") or "i feel hopeful.",
             confidence=1.0, priority=priority, aliases=["feelings", "mood"])

    if prefs.get("likes_answer"):
        add_fact(facts, "you", "like", ", ".join(prefs.get("likes", [])),
                 source, "preference_like", prefs["likes_answer"],
                 confidence=1.0, priority=priority, aliases=["likes", "preference"])
    if prefs.get("dislikes_answer"):
        add_fact(facts, "you", "dislike", ", ".join(prefs.get("dislikes", [])),
                 source, "preference_dislike", prefs["dislikes_answer"],
                 confidence=1.0, priority=priority, aliases=["dislikes"])
    if prefs.get("fears_answer"):
        add_fact(facts, "you", "fear", ", ".join(prefs.get("fears", [])),
                 source, "preference_fear", prefs["fears_answer"],
                 confidence=1.0, priority=priority, aliases=["fears"])

    for rel, answer in sorted((personality.get("relationships") or {}).items()):
        add_fact(facts, rel, "relationship", answer, source, "relationship",
                 answer, confidence=1.0, priority=priority,
                 aliases=[rel, "know " + rel])

    if personality.get("backstory_anchor"):
        add_fact(facts, name, "backstory", personality["backstory_anchor"], source,
                 "backstory", personality["backstory_anchor"], confidence=1.0,
                 priority=priority, aliases=[display, "terra"])


def extract_facts_from_line(line, source):
    facts = []
    line = normalize_line(line)
    if not line:
        return facts
    bare = line[:-1] if line.endswith(".") else line

    # Quantity: "there are four books." -> subject=books, quantity=four.
    m = re.match(r"^(?:there are|there is)\s+([a-z0-9]+)\s+(.+)$", bare)
    if m:
        qty, subject = m.group(1), canonical_subject(m.group(2))
        add_fact(facts, subject, "quantity", qty, source, "quantity", line)

    # Process/time: "magicite forms when an esper dies..."
    m = re.match(r"^(.+?)\s+(forms|forms again|appears|appears again)\s+when\s+(.+)$", bare)
    if m:
        add_fact(facts, m.group(1), m.group(2), "when " + m.group(3),
                 source, "process", line)
        add_fact(facts, m.group(1), "when", m.group(3), source, "time", line)

    # Cause/reason: "humans distrust espers because ..."
    if " because " in bare:
        left, right = bare.split(" because ", 1)
        subject = left
        words = left.split()
        if len(words) >= 2:
            subject = " ".join(words[-2:])
        add_fact(facts, subject, "because", right, source, "cause", line, confidence=0.75)

    # Definitions/locations: "terra is half human...", "narshe is a cold city..."
    m = re.match(r"^(.+?)\s+(is|are|was|were|am)\s+(.+)$", bare)
    if m:
        subj, verb, obj = m.group(1), m.group(2), m.group(3)
        kind = "location" if locationish(obj) else "definition"
        add_fact(facts, subj, verb, obj, source, kind, line)
        # Extra location fact for embedded "from narshe" style objects.
        fm = re.search(r"\bfrom\s+(.+)$", obj)
        if fm:
            add_fact(facts, subj, "location", "from " + fm.group(1), source, "location", line)

    # Lightweight event/action facts useful for what/when/how fallback.
    m = re.match(r"^(.+?)\s+(begins|becomes|rises|seeks|uses|destroys|teaches|turns|restrains|moves|reshapes)\s+(.+)$", bare)
    if m:
        add_fact(facts, m.group(1), m.group(2), m.group(3), source, "event", line, confidence=0.7)

    return facts


def iter_source_lines():
    # Manual seed first so basic Wh-questions have deterministic answers.
    for subject, pred, obj, source, kind, answer in MANUAL_FACTS:
        yield source, answer

    if os.path.isfile(CORPUS_PATH):
        with open(CORPUS_PATH, "r", encoding="ascii", errors="ignore") as f:
            for line in f:
                line = line.strip()
                if line:
                    yield "data/corpus.txt", line

    if os.path.isdir(EXTRACTED):
        for fn in sorted(os.listdir(EXTRACTED)):
            if not fn.endswith(".txt"):
                continue
            path = os.path.join(EXTRACTED, fn)
            with open(path, "r", encoding="ascii", errors="ignore") as f:
                for line in f:
                    line = line.strip()
                    if line:
                        yield os.path.relpath(path, ROOT), line


def build_knowledge(out_path=KNOWLEDGE_PATH, verbose=True):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    raw_facts = []
    personality = load_personality()
    add_personality_facts(raw_facts, personality)
    source_counts = {}
    if personality:
        source_counts["personality"] = len([f for f in raw_facts if f.get("source") == "personality"])
    for source, line in iter_source_lines():
        source_counts[source] = source_counts.get(source, 0) + 1
        raw_facts.extend(extract_facts_from_line(line, source))

    # Stable de-duplication.
    facts = []
    seen = set()
    for f in raw_facts:
        key = (f["subject"], f["predicate"], f["object"], f["kind"], f["answer"])
        if key in seen:
            continue
        seen.add(key)
        facts.append(f)

    by_subject = {}
    aliases = {}
    kind_counts = {}
    for i, f in enumerate(facts):
        by_subject.setdefault(f["subject"], []).append(i)
        kind_counts[f["kind"]] = kind_counts.get(f["kind"], 0) + 1
        for a in f.get("aliases", []):
            aliases.setdefault(a, f["subject"])
            by_subject.setdefault(a, []).append(i)

    # Remove duplicate indices within alias buckets while preserving order.
    for k, vals in list(by_subject.items()):
        out = []
        seen_idx = set()
        for v in vals:
            if v not in seen_idx:
                out.append(v)
                seen_idx.add(v)
        by_subject[k] = out

    singular_subjects = sorted(set((personality or {}).get("singular_subjects", [])))
    payload = {
        "version": 2,
        "built_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "description": "TinyAI symbolic facts extracted offline from corpus, lore PDFs, and personality JSON.",
        "personality": personality_summary(personality),
        "singular_subjects": singular_subjects,
        "facts": facts,
        "by_subject": by_subject,
        "aliases": aliases,
        "stats": {
            "facts": len(facts),
            "subjects": len(by_subject),
            "sources": len(source_counts),
            "by_kind": kind_counts,
            "source_lines": source_counts,
            "singular_subjects": len(singular_subjects),
        },
    }

    tmp = out_path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(payload, f, indent=2, sort_keys=True)
        f.write("\n")
    os.replace(tmp, out_path)

    if verbose:
        size = os.path.getsize(out_path)
        print("[knowledge] written       : %s" % out_path)
        print("[knowledge] file size     : %d bytes" % size)
        print("[knowledge] facts/subjects: %d / %d" % (len(facts), len(by_subject)))
        print("[knowledge] kinds         : %s" % kind_counts)
    return payload


def main(argv=None):
    ap = argparse.ArgumentParser(description="Extract TinyAI symbolic knowledge")
    ap.add_argument("--out", default=KNOWLEDGE_PATH)
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args(argv)
    build_knowledge(out_path=args.out, verbose=not args.quiet)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
