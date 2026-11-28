"""
TinyAI - Step 14 Terra personality layer tests.

Standalone:  python tests/test_personality.py     (exit 0 = pass, 1 = fail)
"""

import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from extract_knowledge import KNOWLEDGE_PATH, PERSONALITY_PATH, build_knowledge

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, sort_keys=True)
        f.write("\n")


def node_personality(payload):
    script = r'''
const fs = require('fs');
const { ReasoningEngine } = require('./reasoning.js');
const { TinyModel, formatTurn, encodeTextForModel } = require('./inference.js');
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const personality = JSON.parse(fs.readFileSync('data/personality.json', 'utf8'));
const engine = ReasoningEngine.loadSync('data/artifacts/knowledge.json');
const out = {nodeVersion: process.version, answers: {}, corrections: {}, prompt: {}};
for (const q of input.questions) out.answers[q] = engine.resolve(q);
for (const s of input.corrections) out.corrections[s] = engine.correctPronouns(s);
out.prompt.visible = formatTurn('hello.', personality);
out.prompt.encoded = encodeTextForModel(out.prompt.visible, personality);
if (input.loadModel) {
  const model = TinyModel.loadSync();
  const gen = model.generate('hello.', {maxNewTokens: 16, temperature: 0.0, strictStop: true, personality});
  out.prompt.contextText = gen.contextText;
  out.prompt.encodedText = gen.encodedText;
  out.prompt.response = engine.correctPronouns(gen.response);
  out.prompt.stopReason = gen.stopReason;
}
process.stdout.write(JSON.stringify(out));
'''
    r = subprocess.run(["node", "-e", script], cwd=ROOT, input=json.dumps(payload),
                       capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        print(r.stdout)
        print(r.stderr)
        raise RuntimeError("node personality harness failed with exit %d" % r.returncode)
    return json.loads(r.stdout)


def main():
    print("=" * 78)
    print("TinyAI Step 14 - Terra personality layer tests")
    print("=" * 78)

    original_personality = read_json(PERSONALITY_PATH)
    original_knowledge = open(KNOWLEDGE_PATH, "rb").read() if os.path.isfile(KNOWLEDGE_PATH) else None

    try:
        print("\n[1] personality artifact")
        kb = build_knowledge(verbose=False)
        check("data/personality.json exists", os.path.isfile(PERSONALITY_PATH), "-> %s" % PERSONALITY_PATH)
        check("personality is Terra", original_personality.get("name") == "terra",
              "-> %s" % original_personality.get("name"))
        for key in ("id", "name", "display_name", "tag", "pronouns", "traits",
                    "speech_style", "preferences", "relationships", "singular_subjects"):
            check("personality has %s" % key, key in original_personality)
        check("knowledge has personality metadata", kb.get("personality", {}).get("name") == "terra")
        check("personality facts injected", any(f.get("source") == "personality" for f in kb.get("facts", [])))

        print("\n[2] identity / preference / relationship resolution")
        questions = [
            "who are you?",
            "what is your name?",
            "what do you like?",
            "what do you dislike?",
            "what do you fear?",
            "how do you feel?",
            "do you know locke?",
            "who is locke?",
            "what is magicite?",
            "hello.",
        ]
        out = node_personality({"questions": questions, "corrections": [], "loadModel": True})
        ans = out["answers"]
        check("identity awareness", ans["who are you?"] is not None and "terra" in ans["who are you?"].lower()
              and "half" in ans["who are you?"].lower(), "-> %r" % ans["who are you?"])
        check("name recall", ans["what is your name?"] == "my name is terra branford.",
              "-> %r" % ans["what is your name?"])
        check("preference recall", ans["what do you like?"] is not None and "quiet kindness" in ans["what do you like?"].lower(),
              "-> %r" % ans["what do you like?"])
        check("dislike recall", ans["what do you dislike?"] is not None and "cruelty" in ans["what do you dislike?"].lower(),
              "-> %r" % ans["what do you dislike?"])
        check("fear recall", ans["what do you fear?"] is not None and "power" in ans["what do you fear?"].lower(),
              "-> %r" % ans["what do you fear?"])
        check("feeling recall", ans["how do you feel?"] is not None and "hopeful" in ans["how do you feel?"].lower(),
              "-> %r" % ans["how do you feel?"])
        locke = ans["who is locke?"] or ""
        check("relationship lookup", "locke" in locke.lower() and "protect" in locke.lower(),
              "-> %r" % locke)
        check("do-you-know relationship lookup", ans["do you know locke?"] == ans["who is locke?"],
              "-> %r" % ans["do you know locke?"])
        check("non-identity factual still resolves", "magicite" in (ans["what is magicite?"] or "").lower()
              and "esper" in (ans["what is magicite?"] or "").lower(),
              "-> %r" % ans["what is magicite?"])
        check("non-factual greeting uses Terra template", ans["hello."] == "hello. it is good to see you.",
              "-> %r" % ans["hello."])

        print("\n[3] prompt wrapping")
        prompt = out["prompt"]
        check("visible prompt uses Terra tag", prompt["visible"] == "User: hello.\nTerra:",
              "-> %r" % prompt["visible"])
        check("encoded prompt preserves trained Model tag", prompt["encoded"] == "User: hello. Model:",
              "-> %r" % prompt["encoded"])
        check("model context text uses Terra", prompt["contextText"] == "User: hello.\nTerra:",
              "-> %r" % prompt["contextText"])
        check("model encoded text uses Model", prompt["encodedText"] == "User: hello. Model:",
              "-> %r" % prompt["encodedText"])
        check("fallback transformer still answers hello", "hello" in prompt["response"].lower()
              or "morning" in prompt["response"].lower(), "-> %r" % prompt["response"])

        print("\n[4] pronoun correction")
        correction_cases = {
            "terra are brave.": "terra is brave.",
            "Terra are here.": "Terra is here.",
            "kefka are cruel.": "kefka is cruel.",
            "narshe are cold.": "narshe is cold.",
            "magicite are powerful.": "magicite is powerful.",
            "locke are kind.": "locke is kind.",
            "celes are guarded.": "celes is guarded.",
            "figaro castle are hidden.": "figaro castle is hidden.",
            "doma are poisoned.": "doma is poisoned.",
            "tinyai are local.": "tinyai is local.",
            "the espers are magical.": "the espers are magical.",
            "there are three books.": "there are three books.",
        }
        out2 = node_personality({"questions": [], "corrections": list(correction_cases), "loadModel": False})
        correct = 0
        for raw, want in correction_cases.items():
            got = out2["corrections"][raw]
            ok = got == want
            correct += int(ok)
            check("correct %r" % raw, ok, "-> %r" % got)
        acc = correct / float(len(correction_cases))
        check("pronoun correction accuracy 100%", acc == 1.0, "-> %.1f%%" % (100 * acc))

        print("\n[5] personality swap")
        celes = dict(original_personality)
        celes.update({
            "id": "celes",
            "name": "celes",
            "display_name": "Celes Chere",
            "tag": "Celes:",
            "hidden_context": "i am celes chere, a former imperial general choosing a new path.",
            "identity": {
                "answer": "i am celes chere, a former imperial general seeking a better path.",
                "name_answer": "my name is celes chere.",
                "feeling_answer": "i feel guarded, but i still choose hope."
            },
            "preferences": {
                "likes": ["music", "freedom", "honest courage"],
                "dislikes": ["the empire's cruelty"],
                "fears": ["becoming only a weapon"],
                "likes_answer": "i like music, freedom, and honest courage.",
                "dislikes_answer": "i dislike the empire's cruelty.",
                "fears_answer": "i fear becoming only a weapon again."
            },
            "relationships": {
                "locke": "locke reminds me that trust can survive even after betrayal.",
                "terra": "terra understands what it means to be used by the empire and still choose kindness."
            },
            "singular_subjects": ["celes", "celes chere", "locke", "terra"]
        })
        write_json(PERSONALITY_PATH, celes)
        kb2 = build_knowledge(verbose=False)
        out3 = node_personality({
            "questions": ["who are you?", "what is your name?", "what do you like?", "who is locke?"],
            "corrections": ["celes are guarded."],
            "loadModel": False,
        })
        check("swapped knowledge metadata", kb2.get("personality", {}).get("name") == "celes")
        check("swap identity updates", "celes" in (out3["answers"]["who are you?"] or "").lower(),
              "-> %r" % out3["answers"]["who are you?"])
        check("swap name updates", out3["answers"]["what is your name?"] == "my name is celes chere.",
              "-> %r" % out3["answers"]["what is your name?"])
        check("swap preference updates", "music" in (out3["answers"]["what do you like?"] or "").lower(),
              "-> %r" % out3["answers"]["what do you like?"])
        check("swap relationship updates", "trust" in (out3["answers"]["who is locke?"] or "").lower(),
              "-> %r" % out3["answers"]["who is locke?"])
        check("swap pronoun correction updates", out3["corrections"]["celes are guarded."] == "celes is guarded.",
              "-> %r" % out3["corrections"]["celes are guarded."])

    finally:
        write_json(PERSONALITY_PATH, original_personality)
        build_knowledge(verbose=False)
        if original_knowledge is not None and not os.path.isfile(KNOWLEDGE_PATH):
            with open(KNOWLEDGE_PATH, "wb") as f:
                f.write(original_knowledge)

    kb_final = read_json(KNOWLEDGE_PATH)
    print("\n" + "=" * 78)
    print("personality          : %s" % kb_final.get("personality", {}).get("display_name"))
    print("knowledge facts      : %d" % kb_final["stats"]["facts"])
    print("pronoun accuracy     : %.1f%%" % (100.0 if 'acc' in locals() and acc == 1.0 else 0.0))
    print("sample identity      : %s" % ans.get("who are you?", "(not run)") if 'ans' in locals() else "sample identity      : (not run)")
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
