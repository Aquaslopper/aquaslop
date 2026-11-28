"""
TinyAI Step 10: pure-stdlib PDF text extraction and lore manifest tracking.

Lifecycle:
  PDF -> parse streams -> FlateDecode -> extract text strings -> clean_line()
      -> split into <=12-word lore lines -> tokenize/count -> cache -> manifest

No third-party PDF library. This extractor targets simple text PDFs, including the
stdlib-generated preloaded FF6 lore PDFs from generate_lore_pdfs.py. User PDFs with
image-only scans or exotic encodings will be recorded as extraction errors instead of
silently succeeding.

Run:
  python3 pdf_ingest.py --preloaded
  python3 pdf_ingest.py path/to/file.pdf --source user
"""

import argparse
import hashlib
import json
import os
import re
import time
import traceback
import zlib

from corpus import CORPUS_PATH, MAX_WORDS, clean_line, word_count
from generate_lore_pdfs import EXTRACTED, MANIFEST, PDF_ROOT, PRELOADED, USER, ensure_dirs
from tokenizer import Tokenizer

DATA_ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
PDF_MEMORY_CACHE = os.path.join(DATA_ROOT, "pdf_memory_cache.json")

STREAM_RE = re.compile(rb"<<(.*?)>>\s*stream\r?\n(.*?)\r?\nendstream", re.S)
SENTENCE_RE = re.compile(r"[^.!?]+[.!?]?")
EXTRACTION_TIMEOUT_SEC = 30.0
MAX_DECOMPRESSED_STREAM_BYTES = 8 * 1024 * 1024


class PdfExtractionTimeout(TimeoutError):
    pass


def deadline_after(timeout_sec=EXTRACTION_TIMEOUT_SEC):
    return time.monotonic() + float(timeout_sec or EXTRACTION_TIMEOUT_SEC)


def check_deadline(deadline, stage="PDF extraction"):
    if deadline is not None and time.monotonic() > deadline:
        raise PdfExtractionTimeout("%s exceeded %.0fs timeout" % (stage, EXTRACTION_TIMEOUT_SEC))


def decompress_with_guard(payload, path, deadline=None):
    dec = zlib.decompressobj()
    out = bytearray()
    chunk_size = 64 * 1024
    for i in range(0, len(payload), chunk_size):
        check_deadline(deadline, "PDF stream decompression")
        out.extend(dec.decompress(payload[i:i + chunk_size], MAX_DECOMPRESSED_STREAM_BYTES - len(out) + 1))
        if len(out) > MAX_DECOMPRESSED_STREAM_BYTES:
            raise ValueError("PDF stream too large after decompression in %s" % path)
    check_deadline(deadline, "PDF stream decompression")
    out.extend(dec.flush(MAX_DECOMPRESSED_STREAM_BYTES - len(out) + 1))
    if len(out) > MAX_DECOMPRESSED_STREAM_BYTES:
        raise ValueError("PDF stream too large after decompression in %s" % path)
    return bytes(out)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def load_manifest():
    ensure_dirs()
    if not os.path.isfile(MANIFEST):
        return {"pdfs": []}
    with open(MANIFEST, "r", encoding="utf-8") as f:
        data = json.load(f)
    if "pdfs" not in data or not isinstance(data["pdfs"], list):
        data = {"pdfs": []}
    return data


def save_manifest(manifest):
    ensure_dirs()
    tmp = MANIFEST + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(manifest, f, indent=2, sort_keys=True)
        f.write("\n")
    os.replace(tmp, MANIFEST)


def manifest_by_sha(manifest):
    return {p.get("sha256"): p for p in manifest.get("pdfs", []) if p.get("sha256")}


def decode_pdf_literal(raw):
    """Decode a PDF literal string body (bytes between parentheses)."""
    out = bytearray()
    i = 0
    while i < len(raw):
        c = raw[i]
        if c != 0x5C:  # backslash
            out.append(c)
            i += 1
            continue
        i += 1
        if i >= len(raw):
            break
        e = raw[i]
        i += 1
        table = {
            ord("n"): b"\n", ord("r"): b"\r", ord("t"): b"\t",
            ord("b"): b"\b", ord("f"): b"\f", ord("("): b"(",
            ord(")"): b")", ord("\\"): b"\\",
        }
        if e in table:
            out.extend(table[e])
        elif 48 <= e <= 55:  # octal escape, up to three digits including e
            digits = bytes([e])
            for _ in range(2):
                if i < len(raw) and 48 <= raw[i] <= 55:
                    digits += bytes([raw[i]])
                    i += 1
                else:
                    break
            out.append(int(digits, 8) & 0xFF)
        elif e in (10, 13):
            # escaped line continuation; consume optional LF after CR
            if e == 13 and i < len(raw) and raw[i] == 10:
                i += 1
        else:
            out.append(e)
    return out.decode("latin-1", errors="replace")


def iter_pdf_literals(content, deadline=None):
    """Yield literal strings from a PDF content stream."""
    i = 0
    n = len(content)
    while i < n:
        if (i & 0x3FFF) == 0:
            check_deadline(deadline, "PDF literal scan")
        if content[i] != 0x28:  # '('
            i += 1
            continue
        i += 1
        depth = 1
        start = i
        buf = bytearray()
        esc = False
        while i < n and depth > 0:
            if (i & 0x3FFF) == 0:
                check_deadline(deadline, "PDF literal scan")
            c = content[i]
            if esc:
                buf.append(0x5C)
                buf.append(c)
                esc = False
                i += 1
                continue
            if c == 0x5C:
                esc = True
                i += 1
                continue
            if c == 0x28:
                depth += 1
                buf.append(c)
                i += 1
                continue
            if c == 0x29:
                depth -= 1
                if depth == 0:
                    i += 1
                    break
                buf.append(c)
                i += 1
                continue
            buf.append(c)
            i += 1
        if depth == 0:
            yield decode_pdf_literal(bytes(buf))
        else:
            # malformed literal; abandon this stream
            return


def extract_pdf_text(path, deadline=None):
    """Extract visible text from simple PDF content streams."""
    check_deadline(deadline, "PDF extraction")
    data = open(path, "rb").read()
    if not data.startswith(b"%PDF-"):
        raise ValueError("not a PDF: %s" % path)
    texts = []
    streams = STREAM_RE.findall(data)
    if not streams:
        raise ValueError("no PDF streams found: %s" % path)
    for header, stream in streams:
        check_deadline(deadline, "PDF stream extraction")
        payload = stream.strip(b"\r\n")
        if b"/FlateDecode" in header:
            try:
                payload = decompress_with_guard(payload, path, deadline=deadline)
            except zlib.error as e:
                raise ValueError("FlateDecode failed in %s: %s" % (path, e))
        for s in iter_pdf_literals(payload, deadline=deadline):
            if s.strip():
                texts.append(s.strip())
    text = "\n".join(texts)
    if not text.strip():
        raise ValueError("no extractable text strings found: %s" % path)
    return text


def chunk_clean_sentence(cleaned, max_words=MAX_WORDS):
    cleaned = clean_line(cleaned)
    if not cleaned:
        return []
    if word_count(cleaned) <= max_words:
        return [cleaned]
    words = cleaned.split()
    out, cur, count = [], [], 0
    for w in words:
        inc = 1 if w.strip(".?,-:") else 0
        if cur and count + inc > max_words:
            line = " ".join(cur).strip().rstrip(",;:-")
            if line and line[-1] not in ".?":
                line += "."
            out.append(clean_line(line))
            cur, count = [], 0
        cur.append(w.strip())
        count += inc
    if cur:
        line = " ".join(cur).strip().rstrip(",;:-")
        if line and line[-1] not in ".?":
            line += "."
        out.append(clean_line(line))
    return [x for x in out if x and word_count(x) <= max_words]


def clean_and_chunk_text(text, deadline=None, max_words=MAX_WORDS):
    check_deadline(deadline, "PDF text cleaning")
    text = re.sub(r"\s+", " ", text).strip()
    lines = []
    for m in SENTENCE_RE.finditer(text):
        if len(lines) % 256 == 0:
            check_deadline(deadline, "PDF text cleaning")
        frag = m.group(0).strip()
        if not frag:
            continue
        cleaned = clean_line(frag)
        if not cleaned:
            continue
        lines.extend(chunk_clean_sentence(cleaned, max_words))
    # stable de-dup inside a single PDF
    seen, out = set(), []
    for line in lines:
        if line not in seen:
            seen.add(line)
            out.append(line)
    return out


def existing_clean_lines(exclude_path=None, deadline=None):
    seen = set()
    exclude_abs = os.path.abspath(exclude_path) if exclude_path else None
    if os.path.isfile(CORPUS_PATH):
        for i, line in enumerate(open(CORPUS_PATH, encoding="ascii")):
            if i % 1024 == 0:
                check_deadline(deadline, "PDF duplicate scan")
            line = line.strip()
            if line:
                seen.add(line)
    ensure_dirs()
    if os.path.isdir(EXTRACTED):
        for fn in sorted(os.listdir(EXTRACTED)):
            check_deadline(deadline, "PDF duplicate scan")
            p = os.path.join(EXTRACTED, fn)
            if exclude_abs and os.path.abspath(p) == exclude_abs:
                continue
            if fn.endswith(".txt"):
                for i, line in enumerate(open(p, encoding="ascii", errors="ignore")):
                    if i % 1024 == 0:
                        check_deadline(deadline, "PDF duplicate scan")
                    line = line.strip()
                    if line:
                        seen.add(line)
    return seen


def extracted_name_for(pdf_path):
    base = os.path.basename(pdf_path)
    stem, _ = os.path.splitext(base)
    safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", stem).strip("._") or "pdf"
    return safe + ".txt"


def count_tokens(lines, deadline=None):
    tk = Tokenizer.load()
    total = 0
    for i, line in enumerate(lines):
        if i % 256 == 0:
            check_deadline(deadline, "PDF token counting")
        total += len(tk.encode(line))
    return total


def load_pdf_memory_cache():
    os.makedirs(DATA_ROOT, exist_ok=True)
    if not os.path.isfile(PDF_MEMORY_CACHE):
        return {"cached_pdfs": []}
    with open(PDF_MEMORY_CACHE, "r", encoding="utf-8") as f:
        data = json.load(f)
    if "cached_pdfs" not in data or not isinstance(data["cached_pdfs"], list):
        data = {"cached_pdfs": []}
    return data


def save_pdf_memory_cache(cache):
    os.makedirs(DATA_ROOT, exist_ok=True)
    tmp = PDF_MEMORY_CACHE + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(cache, f, indent=2, sort_keys=True)
        f.write("\n")
    os.replace(tmp, PDF_MEMORY_CACHE)


def clear_pdf_memory_cache():
    cache = {"cached_pdfs": []}
    save_pdf_memory_cache(cache)
    return cache


TOPIC_STOP = {
    "about", "after", "again", "also", "because", "before", "being", "beside",
    "between", "could", "every", "from", "have", "into", "just", "like",
    "little", "more", "near", "only", "over", "said", "some", "that", "their",
    "there", "these", "they", "this", "through", "under", "until", "were", "what",
    "when", "where", "while", "with", "without", "would", "your"
}


def extract_topics(lines, max_topics=12):
    counts = {}
    first = {}
    for line in lines:
        for w in re.findall(r"[a-z0-9']+", line.lower()):
            w = w.strip("'")
            if len(w) < 4 or w in TOPIC_STOP:
                continue
            if w not in first:
                first[w] = len(first)
            counts[w] = counts.get(w, 0) + 1
    ranked = sorted(counts, key=lambda w: (-counts[w], first[w], w))
    return ranked[:max_topics]


def cache_user_pdf(path, timeout_sec=EXTRACTION_TIMEOUT_SEC, verbose=True):
    """Extract a user PDF into the lightweight session reading cache only.

    This intentionally does not write pdfs/manifest.json, does not write extracted text
    cache files, does not rebuild knowledge.json, and does not trigger fine-tuning.
    """
    ensure_dirs()
    deadline = deadline_after(timeout_sec)
    path = os.path.abspath(path)
    digest = sha256_file(path)
    filename = os.path.basename(path)
    raw = extract_pdf_text(path, deadline=deadline)
    sentences = clean_and_chunk_text(raw, deadline=deadline, max_words=20)
    if not sentences:
        raise ValueError("no cacheable sentences found: %s" % path)
    entry = {
        "filename": filename,
        "sha256": digest,
        "uploaded_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "sentences": sentences,
        "topics": extract_topics(sentences),
        "persistence": "session",
    }
    cache = load_pdf_memory_cache()
    cache["cached_pdfs"] = [p for p in cache.get("cached_pdfs", [])
                             if p.get("sha256") != digest and p.get("filename") != filename]
    cache["cached_pdfs"].append(entry)
    save_pdf_memory_cache(cache)
    if verbose:
        print("[pdf-cache] cached %-28s %4d sentences topics=%s" %
              (filename, len(sentences), ",".join(entry["topics"][:6])))
    return entry


def ingest_pdf(path, source=None, verbose=True, timeout_sec=EXTRACTION_TIMEOUT_SEC):
    """Extract/cache one PDF and update manifest.

    Returns the manifest entry. If the same SHA-256 already exists, the existing entry
    is returned with an added transient key `duplicate: True` (not written to disk).
    """
    ensure_dirs()
    deadline = deadline_after(timeout_sec)
    path = os.path.abspath(path)
    if source is None:
        source = "preloaded" if os.path.abspath(path).startswith(os.path.abspath(PRELOADED)) else "user"
    digest = sha256_file(path)
    manifest = load_manifest()
    by_sha = manifest_by_sha(manifest)
    if digest in by_sha:
        existing = dict(by_sha[digest])
        existing["duplicate"] = True
        if verbose:
            print("[pdf] duplicate          : %s -> %s" % (os.path.basename(path), existing["filename"]))
        return existing

    filename = os.path.basename(path)
    # If the same source filename is regenerated with different bytes, replace its
    # manifest record instead of accumulating stale entries. Exact duplicates are still
    # caught above by SHA-256 and do not re-extract.
    manifest["pdfs"] = [p for p in manifest.get("pdfs", [])
                         if not (p.get("filename") == filename and p.get("source") == source)]

    entry = {
        "filename": filename,
        "sha256": digest,
        "source": source,
        "status": "extracting",
        "bytes": os.path.getsize(path),
        "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }

    try:
        raw = extract_pdf_text(path, deadline=deadline)
        lines = clean_and_chunk_text(raw, deadline=deadline)
        out_name = extracted_name_for(path)
        out_path = os.path.join(EXTRACTED, out_name)
        seen = existing_clean_lines(exclude_path=out_path, deadline=deadline)
        unique = []
        for line in lines:
            if line not in seen:
                seen.add(line)
                unique.append(line)

        with open(out_path, "w", encoding="ascii", newline="\n") as f:
            for line in unique:
                f.write(line + "\n")

        entry.update({
            "status": "extracted",
            "extracted_path": os.path.relpath(out_path, PDF_ROOT),
            "extracted_lines": len(unique),
            "extracted_tokens": count_tokens(unique, deadline=deadline),
            "raw_text_chars": len(raw),
        })
        if verbose:
            print("[pdf] extracted %-28s %4d lines %5d tokens" %
                  (entry["filename"], entry["extracted_lines"], entry["extracted_tokens"]))
    except Exception as e:
        entry.update({
            "status": "error",
            "error": str(e),
            "error_type": type(e).__name__,
            "extracted_lines": 0,
            "extracted_tokens": 0,
        })
        if verbose:
            print("[pdf] ERROR %-32s %s: %s" % (entry["filename"], type(e).__name__, e))
            traceback.print_exc()

    manifest["pdfs"].append(entry)
    save_manifest(manifest)
    if entry.get("status") == "extracted":
        try:
            from extract_knowledge import build_knowledge
            build_knowledge(verbose=verbose)
        except Exception as e:
            if verbose:
                print("[pdf] knowledge update failed: %s: %s" % (type(e).__name__, e))
                traceback.print_exc()
    return entry


def ingest_preloaded(verbose=True):
    ensure_dirs()
    entries = []
    for fn in sorted(os.listdir(PRELOADED)):
        if fn.lower().endswith(".pdf"):
            entries.append(ingest_pdf(os.path.join(PRELOADED, fn), "preloaded", verbose=verbose))
    return entries


def manifest_summary():
    manifest = load_manifest()
    rows = []
    for p in manifest.get("pdfs", []):
        rows.append((p.get("filename"), p.get("source"), p.get("status"),
                     p.get("extracted_lines", 0), p.get("extracted_tokens", 0)))
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description="Extract/cache TinyAI lore PDFs")
    ap.add_argument("paths", nargs="*", help="PDF files to ingest")
    ap.add_argument("--preloaded", action="store_true", help="ingest pdfs/preloaded/*.pdf")
    ap.add_argument("--source", default=None, choices=(None, "preloaded", "user"),
                    help="source label for explicit paths")
    ap.add_argument("--summary", action="store_true", help="print manifest summary")
    args = ap.parse_args(argv)

    if args.preloaded:
        ingest_preloaded(verbose=True)
    for p in args.paths:
        ingest_pdf(p, source=args.source, verbose=True)
    if args.summary or (not args.preloaded and not args.paths):
        for row in manifest_summary():
            print("[manifest] %-28s source=%-9s status=%-9s lines=%4d tokens=%5d" % row)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
