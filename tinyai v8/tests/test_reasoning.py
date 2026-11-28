"""
TinyAI - Step 13 symbolic reasoning tests.

Standalone:  python tests/test_reasoning.py     (exit 0 = pass, 1 = fail)
"""

import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from extract_knowledge import KNOWLEDGE_PATH, build_knowledge
from generate_lore_pdfs import USER, build_pdf_bytes
from pdf_ingest import EXTRACTED, MANIFEST, ingest_pdf

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def node_reason(payload):
    script = r'''
const fs = require('fs');
const { ReasoningEngine } = require('./reasoning.js');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const engine = ReasoningEngine.loadSync('data/artifacts/knowledge.json');
const out = {
  nodeVersion: process.version,
  stats: engine.knowledge.stats,
  classifications: [],
  resolutions: {}
};
for (const q of input.classifyCases) out.classifications.push({q, c: engine.classify(q)});
for (const q of input.resolveCases) out.resolutions[q] = engine.resolve(q);
process.stdout.write(JSON.stringify(out));
'''
    r = subprocess.run(["node", "-e", script], cwd=ROOT, input=json.dumps(payload),
                       capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise RuntimeError("node reasoning harness failed with exit %d" % r.returncode)
    return json.loads(r.stdout)


def load_knowledge():
    with open(KNOWLEDGE_PATH, encoding="utf-8") as f:
        return json.load(f)


def remove_manifest_row(filename):
    if not os.path.isfile(MANIFEST):
        return
    man = json.load(open(MANIFEST, encoding="utf-8"))
    man["pdfs"] = [p for p in man.get("pdfs", []) if p.get("filename") != filename]
    with open(MANIFEST, "w", encoding="utf-8") as f:
        json.dump(man, f, indent=2, sort_keys=True)
        f.write("\n")


def main():
    print("=" * 78)
    print("TinyAI Step 13 - symbolic reasoning tests")
    print("=" * 78)

    print("\n[1] artifacts and knowledge extraction")
    check("extract_knowledge.py exists", os.path.isfile(os.path.join(ROOT, "extract_knowledge.py")))
    check("reasoning.js exists", os.path.isfile(os.path.join(ROOT, "reasoning.js")))
    kb = build_knowledge(verbose=False)
    check("knowledge.json exists", os.path.isfile(KNOWLEDGE_PATH), "-> %s" % KNOWLEDGE_PATH)
    check("knowledge has facts", kb["stats"]["facts"] > 100, "-> %d" % kb["stats"]["facts"])
    check("knowledge has subjects", kb["stats"]["subjects"] > 50, "-> %d" % kb["stats"]["subjects"])
    check("manual seed present", any(f["source"] == "manual" and f["subject"] == "you"
                                    for f in kb["facts"]))
    check("personality seed present", any(f["source"] == "personality" and f["kind"] == "identity"
                                         for f in kb["facts"]))
    check("FF6 lore fact present", any(f["subject"] == "kefka palazzo" for f in kb["facts"]))

    print("\n[2] JavaScript reasoning engine")
    node_path = shutil.which("node")
    check("node executable available", node_path is not None, "-> %s" % node_path)
    if node_path is None:
      return 1

    classify_cases = [
        ("who is terra?", "who", "terra"),
        ("who is kefka?", "who", "kefka"),
        ("who are the espers?", "who", "espers"),
        ("who are you?", "identity", "you"),
        ("Hello, who are you?", "identity", "you"),
        ("Hi, what is your name?", "identity_name", "your name"),
        ("where is narshe?", "where", "narshe"),
        ("where is the book?", "where", "book"),
        ("where are the espers?", "where", "espers"),
        ("what is magicite?", "what", "magicite"),
        ("what are espers?", "what", "espers"),
        ("what is tinyai?", "what", "tinyai"),
        ("when does magicite form?", "when", "magicite"),
        ("when is magicite?", "when", "magicite"),
        ("why do humans distrust espers?", "why", "humans distrust espers"),
        ("why is terra afraid?", "why", "terra afraid"),
        ("how many books are there?", "how_many", "books"),
        ("how many maps are there?", "how_many", "maps"),
        ("how does magicite form?", "how", "magicite"),
        ("how can magicite work?", "how", "magicite"),
        ("is terra half human?", "boolean", "terra"),
        ("are espers magical beings?", "boolean", "espers"),
        ("is narshe a city?", "boolean", "narshe"),
        ("does kefka use mockery?", "boolean", "kefka"),
        ("hello.", "small_talk_greeting", "small_talk"),
        ("how are you?", "small_talk_checkin", "small_talk"),
    ]
    resolve_cases = [
        "who is kefka?",
        "who is terra?",
        "what is magicite?",
        "what are espers?",
        "where is narshe?",
        "when does magicite form?",
        "how does magicite form?",
        "how many books are there?",
        "is terra half human?",
        "who are you?",
        "Hello, who are you?",
        "Hi, what is your name?",
        "hello.",
        "how are you?",
        "please draw the flower.",
        "tell me a story.",
    ]
    out = node_reason({
        "classifyCases": [q for q, _, _ in classify_cases],
        "resolveCases": resolve_cases,
    })
    check("node harness returned version", out["nodeVersion"].startswith("v"),
          "-> %s" % out["nodeVersion"])

    print("\n[3] classification accuracy")
    got_by_q = {row["q"]: row["c"] for row in out["classifications"]}
    correct = 0
    for q, want_type, want_subject in classify_cases:
        c = got_by_q[q]
        ok = c.get("type") == want_type and c.get("subject") == want_subject
        correct += int(ok)
        check("classify %-32s" % q, ok, "-> %s/%s" % (c.get("type"), c.get("subject")))
    acc = correct / float(len(classify_cases))
    check("classification accuracy >=95%", acc >= 0.95, "-> %.1f%%" % (100 * acc))

    print("\n[4] knowledge retrieval")
    ans = out["resolutions"]
    retrieval_checks = [
        ("kefka resolves", ans["who is kefka?"], ["kefka", "cruelty"]),
        ("terra resolves", ans["who is terra?"], ["terra", "half", "esper"]),
        ("magicite resolves", ans["what is magicite?"], ["magicite", "esper", "crystallized"]),
        ("espers resolves", ans["what are espers?"], ["espers", "heritage"]),
        ("narshe resolves", ans["where is narshe?"], ["narshe", "city", "esper"]),
        ("when resolves", ans["when does magicite form?"], ["when", "esper", "dies"]),
        ("how resolves", ans["how does magicite form?"], ["magicite", "forms", "when"]),
        ("quantity resolves", ans["how many books are there?"], ["there", "books"]),
        ("boolean resolves", ans["is terra half human?"], ["yes", "terra", "half"]),
        ("personality identity resolves", ans["who are you?"], ["terra", "half", "esper"]),
        ("prefixed identity resolves", ans["Hello, who are you?"], ["terra", "half", "esper"]),
        ("prefixed name resolves", ans["Hi, what is your name?"], ["my", "name", "terra"]),
    ]
    for name, text, words in retrieval_checks:
        low = (text or "").lower()
        check(name, text is not None and all(w in low for w in words), "-> %r" % text)

    print("\n[5] template and graceful fallback behavior")
    check("hello. routes to Terra template", ans["hello."] == "hello. it is good to see you.",
          "-> %r" % ans["hello."])
    check("how are you? routes to Terra check-in template", ans["how are you?"] == "i am here. thank you for asking.",
          "-> %r" % ans["how are you?"])
    for q in ["please draw the flower.", "tell me a story."]:
        check("%s returns null" % q, ans[q] is None, "-> %r" % ans[q])

    print("\n[6] auto-update after new PDF extraction")
    upload_name = "reasoning_auto_update.pdf"
    upload_path = os.path.join(USER, upload_name)
    extracted_path = os.path.join(EXTRACTED, "reasoning_auto_update.txt")
    for p in (upload_path, extracted_path):
        if os.path.exists(p):
            os.remove(p)
    remove_manifest_row(upload_name)
    build_knowledge(verbose=False)

    pdf_bytes = build_pdf_bytes("TinyAI Reasoning Auto Update", [
        "Figaro castle is in the desert.",
        "Banana shrine is under the sand.",
    ])
    os.makedirs(USER, exist_ok=True)
    with open(upload_path, "wb") as f:
        f.write(pdf_bytes)
    entry = ingest_pdf(upload_path, source="user", verbose=False)
    check("auto-update PDF extracted", entry.get("status") == "extracted",
          "-> %s" % entry.get("status"))
    kb2 = load_knowledge()
    has_figaro = any(f.get("subject") == "figaro castle" for f in kb2.get("facts", []))
    check("knowledge.json includes new uploaded fact", has_figaro)
    out2 = node_reason({"classifyCases": [], "resolveCases": ["where is figaro castle?"]})
    figaro_ans = out2["resolutions"]["where is figaro castle?"]
    check("new uploaded fact resolves", figaro_ans is not None and "desert" in figaro_ans.lower(),
          "-> %r" % figaro_ans)

    # Restore curated deliverable state after the auto-update test.
    for p in (upload_path, extracted_path):
        if os.path.exists(p):
            os.remove(p)
    remove_manifest_row(upload_name)
    build_knowledge(verbose=False)

    kb_final = load_knowledge()
    print("\n" + "=" * 78)
    print("knowledge facts       : %d" % kb_final["stats"]["facts"])
    print("knowledge subjects    : %d" % kb_final["stats"]["subjects"])
    print("classification acc    : %.1f%%" % (100 * acc))
    print("sample kefka answer   : %s" % ans["who is kefka?"])
    print("sample template hello : %r" % ans["hello."])
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
