"""
TinyAI - Step 2: BPE subword tokenizer.

Design notes that matter for the JS port (Step 7)
-------------------------------------------------
* Pre-tokenization is intentionally trivial so it can be reproduced byte-identically
  in JavaScript without regex-dialect risk:
      text -> split on single spaces -> prefix each word with '_' (word-boundary mark)
  '_' never occurs in cleaned corpus text (charset is a-z 0-9 space ' . ? , - :), so
  it is a safe sentinel.
* Special tokens are matched BEFORE word splitting and are atomic: 'User:' and 'Model:'
  can never be split by BPE.
* Merges are applied by rank, lowest rank first, repeatedly, until no merge applies.
  Tie-break during TRAINING is (-frequency, pair) lexicographic -> fully deterministic,
  no RNG anywhere in this file.
* decode() is exact concatenation: join token strings, then '_' -> ' '.

Vocabulary sizing
-----------------
The base corpus has only ~300 distinct word-forms over a 28-char alphabet, so BPE
reaches exhaustion (every word is a single token) after ~538 merges -- a natural
vocabulary of ~572. The approved target is 3000, so the remainder is emitted as
<reserved_N> placeholder slots. This is deliberate, not padding for its own sake:
the embedding table is sized 3000 x d_model from the start, and PDF lore ingestion
(Steps 10-11) fills reserved slots with newly-learned merges WITHOUT resizing or
reinitialising any trained weights.

Run:  python tokenizer.py
"""

import json
import os
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
CORPUS_PATH = os.path.join(DATA, "corpus.txt")
TOKENIZER_PATH = os.path.join(DATA, "artifacts", "tokenizer.json")

VERSION = 1
WORD_MARK = "_"
TARGET_VOCAB = 3000

PAD, UNK, BOS, EOS = "<pad>", "<unk>", "<bos>", "<eos>"
USER_TAG, MODEL_TAG = "User:", "Model:"
# Order fixes the id assignment; never reorder (weights depend on it).
SPECIALS = [PAD, UNK, BOS, EOS, USER_TAG, MODEL_TAG]


# ======================================================================================
# Pre-tokenization
# ======================================================================================

PUNCT = set(".?,-:")


def split_word(word):
    """Split one raw word into alphanumeric runs and standalone punctuation.

    The word-boundary mark is attached to the FIRST piece only, so that decoding by
    plain concatenation restores the original spacing:
        'map?'   -> ['_map', '?']     -> '_map?'   -> ' map?'
        'well,'  -> ['_well', ',']    -> '_well,'  -> ' well,'
    Keeping punctuation separate stops 'map.', 'map?' and 'map' collapsing into three
    unrelated tokens, and lets '?' act as a single learnable question signal.
    """
    pieces = []
    run = ""
    for ch in word:
        if ch in PUNCT:
            if run:
                pieces.append(run)
                run = ""
            pieces.append(ch)
        else:
            run += ch
    if run:
        pieces.append(run)
    if not pieces:
        return []
    pieces[0] = WORD_MARK + pieces[0]
    return pieces


def pretokenize(text):
    """Split cleaned text into atomic specials and '_'-prefixed word pieces.

    Returns a list of (kind, string) where kind is 'special' or 'word'.
    Mirrored exactly by tokenizer.js in Step 7.
    """
    out = []
    i = 0
    n = len(text)
    buf = ""

    def flush():
        if buf:
            for w in buf.split(" "):
                if w:
                    for piece in split_word(w):
                        out.append(("word", piece))

    while i < n:
        hit = None
        for s in (USER_TAG, MODEL_TAG):
            if text.startswith(s, i):
                hit = s
                break
        if hit:
            flush()
            buf = ""
            out.append(("special", hit))
            i += len(hit)
            # a single space after a tag is absorbed by the next word's '_'
            if i < n and text[i] == " ":
                i += 1
        else:
            buf += text[i]
            i += 1
    flush()
    return out


# ======================================================================================
# Training
# ======================================================================================

def _pair_counts(words, freqs):
    pairs = Counter()
    for w, syms in words.items():
        f = freqs[w]
        for a, b in zip(syms, syms[1:]):
            pairs[(a, b)] += f
    return pairs


def _apply_merge(syms, a, b):
    out = []
    i = 0
    while i < len(syms):
        if i < len(syms) - 1 and syms[i] == a and syms[i + 1] == b:
            out.append(a + b)
            i += 2
        else:
            out.append(syms[i])
            i += 1
    return tuple(out)


LORE_TERMS = [
    "terra", "branford", "locke", "cole", "celes", "chere", "edgar", "sabin",
    "shadow", "cyan", "gau", "setzer", "mog", "relm", "strago", "kefka",
    "palazzo", "gestahl", "leo", "esper", "espers", "magicite", "magitek",
    "empire", "returners", "figaro", "narshe", "doma", "vector", "thamasa",
    "ruin", "balance", "warring", "triad", "falcon", "airship", "opera",
    "human", "half", "court", "mage", "villain", "treasure", "hunter",
    "former", "imperial", "general", "crystallized", "magical", "beings",
]


def _bpe_with_merges(word, merges):
    syms = list(word)
    ranks = {(a, b): i for i, (a, b) in enumerate(merges)}
    if len(syms) < 2:
        return syms
    while True:
        best, best_rank = None, None
        for i in range(len(syms) - 1):
            r = ranks.get((syms[i], syms[i + 1]))
            if r is not None and (best_rank is None or r < best_rank):
                best, best_rank = i, r
        if best is None:
            return syms
        syms[best:best + 2] = [syms[best] + syms[best + 1]]
        if len(syms) == 1:
            return syms


def add_lore_reserved_merges(model):
    """Use reserved ids for extracted-lore whole-word pieces without resizing.

    Existing ids and existing merge ranks are untouched. New merges are appended after
    the base BPE merges, and each new merged symbol replaces the next trailing
    <reserved_N> token. This activates the Step 2 reserved-slot strategy while keeping
    the embedding table shape fixed at 3000.
    """
    extracted = os.path.join(HERE, "pdfs", "extracted")
    if not os.path.isdir(extracted):
        model["lore_merges"] = 0
        return 0
    text = " "
    for fn in sorted(os.listdir(extracted)):
        if fn.endswith(".txt"):
            text += open(os.path.join(extracted, fn), encoding="ascii", errors="ignore").read() + " "
    present = []
    words = set(w.strip(".?,-:'") for w in text.lower().split())
    for term in LORE_TERMS:
        if term in words:
            present.append(term)

    vocab = model["vocab"]
    merges = [tuple(m) for m in model["merges"]]
    vocab_set = set(vocab)
    natural = int(model["natural_vocab"])
    added = 0

    def reserve_token(tok):
        nonlocal natural, added
        if tok in vocab_set:
            return
        assert natural < len(vocab), "no reserved tokenizer slots left for lore merges"
        assert vocab[natural].startswith("<reserved_"), "reserved slots are not trailing"
        vocab[natural] = tok
        vocab_set.add(tok)
        natural += 1
        added += 1

    for term in present:
        target = WORD_MARK + term
        while True:
            pieces = _bpe_with_merges(target, merges)
            if len(pieces) <= 1:
                reserve_token(pieces[0])
                break
            a, b = pieces[0], pieces[1]
            new = a + b
            if (a, b) not in merges:
                merges.append((a, b))
            reserve_token(new)
    model["merges"] = [list(m) for m in merges]
    model["natural_vocab"] = natural
    model["reserved"] = len(vocab) - natural
    model["lore_merges"] = added
    return added


def train(corpus_path=CORPUS_PATH, target_vocab=TARGET_VOCAB, verbose=True):
    text = open(corpus_path, "r", encoding="ascii").read()
    lines = [l for l in text.split("\n") if l.strip()]

    freqs = Counter()
    for line in lines:
        for kind, tok in pretokenize(line):
            if kind == "word":
                freqs[tok] += 1

    # The alphabet must cover every character that could EVER be encoded, not just the
    # ones present in this corpus. The base corpus happens to contain no j, q or z, so a
    # corpus-derived alphabet would make 'zidane' and 'setzer' permanently unencodable
    # (<unk>) no matter how much lore is ingested later. Seed the full legal charset.
    BASE_CHARS = set("abcdefghijklmnopqrstuvwxyz0123456789") | PUNCT | {WORD_MARK, "'"}
    alphabet = sorted({ch for w in freqs for ch in w} | BASE_CHARS)
    words = {w: tuple(w) for w in freqs}

    budget = target_vocab - len(SPECIALS) - len(alphabet)
    merges = []
    if verbose:
        print("[tokenizer] distinct word-forms : %d" % len(freqs))
        print("[tokenizer] alphabet size       : %d  %s" % (len(alphabet), "".join(alphabet)))
        print("[tokenizer] merge budget        : %d" % budget)

    while len(merges) < budget:
        pairs = _pair_counts(words, freqs)
        if not pairs:
            break
        # deterministic: highest frequency, then lexicographically smallest pair
        (a, b), cnt = min(pairs.items(), key=lambda kv: (-kv[1], kv[0]))
        if cnt < 2:
            break
        merges.append((a, b))
        for w in words:
            if a in words[w]:
                words[w] = _apply_merge(words[w], a, b)

    exhausted = len(merges) < budget

    vocab = list(SPECIALS) + list(alphabet) + [a + b for a, b in merges]
    natural = len(vocab)
    reserved = 0
    while len(vocab) < target_vocab:
        vocab.append("<reserved_%d>" % reserved)
        reserved += 1

    model = {
        "version": VERSION,
        "word_mark": WORD_MARK,
        "specials": SPECIALS,
        "alphabet": alphabet,
        "merges": [list(m) for m in merges],
        "vocab": vocab,
        "natural_vocab": natural,
        "reserved": reserved,
        "exhausted": exhausted,
    }
    lore_added = add_lore_reserved_merges(model)
    if verbose:
        print("[tokenizer] merges learned      : %d%s"
              % (len(model["merges"]), "  (BPE exhausted)" if exhausted else ""))
        print("[tokenizer] lore reserved merges: %d" % lore_added)
        print("[tokenizer] natural vocab       : %d" % model["natural_vocab"])
        print("[tokenizer] reserved slots      : %d" % model["reserved"])
        print("[tokenizer] final vocab size    : %d" % len(vocab))
    return model


# ======================================================================================
# Tokenizer
# ======================================================================================

class Tokenizer(object):

    def __init__(self, model):
        self.model = model
        self.vocab = model["vocab"]
        self.ids = {t: i for i, t in enumerate(self.vocab)}
        self.ranks = {(a, b): i for i, (a, b) in enumerate(model["merges"])}
        self.specials = set(model["specials"])
        self.pad_id = self.ids[PAD]
        self.unk_id = self.ids[UNK]
        self.bos_id = self.ids[BOS]
        self.eos_id = self.ids[EOS]

    # -------------------------------------------------------------- persistence
    @classmethod
    def load(cls, path=TOKENIZER_PATH):
        with open(path, "r", encoding="ascii") as f:
            return cls(json.load(f))

    @staticmethod
    def save(model, path=TOKENIZER_PATH):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="ascii", newline="\n") as f:
            json.dump(model, f, indent=1, sort_keys=True)
            f.write("\n")
        return os.path.getsize(path)

    # -------------------------------------------------------------- core BPE
    def _bpe(self, word):
        """Apply learned merges to one '_'-prefixed word, lowest rank first."""
        syms = list(word)
        if len(syms) < 2:
            return syms
        while True:
            best = None
            best_rank = None
            for i in range(len(syms) - 1):
                r = self.ranks.get((syms[i], syms[i + 1]))
                if r is not None and (best_rank is None or r < best_rank):
                    best_rank = r
                    best = i
            if best is None:
                return syms
            syms[best:best + 2] = [syms[best] + syms[best + 1]]
            if len(syms) == 1:
                return syms

    # -------------------------------------------------------------- public API
    def encode(self, text, add_bos=False, add_eos=False):
        out = [self.bos_id] if add_bos else []
        for kind, tok in pretokenize(text):
            if kind == "special":
                out.append(self.ids[tok])
            else:
                for piece in self._bpe(tok):
                    out.append(self.ids.get(piece, self.unk_id))
        if add_eos:
            out.append(self.eos_id)
        return out

    def decode(self, ids, skip_special=True):
        parts = []
        for i in ids:
            t = self.vocab[i]
            if t in (PAD, BOS, EOS) and skip_special:
                continue
            # Speaker tags carry no word mark of their own (pretokenize absorbs the
            # space that follows them), so re-attach one here or multi-turn text
            # decodes as 'hi.Model: hello.' instead of 'hi. Model: hello.'
            if t in (USER_TAG, MODEL_TAG):
                t = WORD_MARK + t
            parts.append(t)
        return "".join(parts).replace(WORD_MARK, " ").strip()

    def tokens(self, text):
        """Human-readable token strings (for debugging / tests)."""
        return [self.vocab[i] for i in self.encode(text)]

    def __len__(self):
        return len(self.vocab)


# ======================================================================================
# Build
# ======================================================================================

def build():
    print("[tokenizer] corpus              : %s (%d bytes)"
          % (CORPUS_PATH, os.path.getsize(CORPUS_PATH)))
    model = train()
    size = Tokenizer.save(model)
    tk = Tokenizer.load()

    lines = [l for l in open(CORPUS_PATH, encoding="ascii").read().split("\n") if l.strip()]
    counts = [len(tk.encode(l)) for l in lines]
    total = sum(counts)

    print("[tokenizer] written             : %s" % TOKENIZER_PATH)
    print("[tokenizer] file size           : %d bytes (%.2f KB)" % (size, size / 1024.0))
    print("[tokenizer] corpus lines        : %d" % len(lines))
    print("[tokenizer] total tokens        : %d" % total)
    print("[tokenizer] tokens per line     : mean %.2f  max %d  min %d"
          % (total / len(lines), max(counts), min(counts)))
    print("[tokenizer] chars per token     : %.2f"
          % (sum(len(l) for l in lines) / float(total)))

    demo = "User: where is the map?"
    print("[tokenizer] demo                : %r" % demo)
    print("[tokenizer]   tokens            : %s" % tk.tokens(demo))
    print("[tokenizer]   ids               : %s" % tk.encode(demo))
    print("[tokenizer]   decode            : %r" % tk.decode(tk.encode(demo)))
    for w in ("kefka", "sephiroth", "materia"):
        print("[tokenizer]   oov %-10s    : %s" % (w, tk.tokens(w)))
    return model


if __name__ == "__main__":
    build()
    sys.exit(0)
