"""
TinyAI - Step 10 PDF ingestion tests.

Standalone:  python tests/test_pdf_ingest.py     (exit 0 = pass, 1 = fail)

  1. generate_lore_pdfs.py creates valid stdlib-built PDF files
  2. pdf_ingest.py extracts text, cleans it, and chunks to <=12 words/line
  3. manifest.json tracks extraction state and prevents duplicate extraction by SHA
  4. server.py accepts a multipart PDF upload and saves it under pdfs/user/ cache-only
  5. /api/pdfs returns the preloaded manifest JSON
"""

import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from corpus import clean_line, word_count
from generate_lore_pdfs import (EXTRACTED, MANIFEST, PDF_ROOT, PRELOADED, USER,
                                build_pdf_bytes, generate_all)
from pdf_ingest import (PDF_MEMORY_CACHE, clean_and_chunk_text, extract_pdf_text,
                        ingest_pdf, ingest_preloaded, load_manifest, sha256_file)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def wait_for_server(proc, timeout=8.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        if proc.poll() is not None:
            return False, "process exited early: %s" % proc.returncode
        try:
            with urllib.request.urlopen("http://127.0.0.1:8000/api/pdfs", timeout=0.5) as r:
                return r.status == 200, "HTTP %d" % r.status
        except Exception as e:
            last = e
            time.sleep(0.1)
    return False, repr(last)


def post_pdf(filename, data):
    boundary = "TinyAIUploadBoundary"
    body = bytearray()
    body.extend(("--%s\r\n" % boundary).encode("ascii"))
    body.extend(("Content-Disposition: form-data; name=\"pdf\"; filename=\"%s\"\r\n" % filename).encode("ascii"))
    body.extend(b"Content-Type: application/pdf\r\n\r\n")
    body.extend(data)
    body.extend(("\r\n--%s--\r\n" % boundary).encode("ascii"))
    req = urllib.request.Request(
        "http://127.0.0.1:8000/upload_pdf",
        data=bytes(body),
        method="POST",
        headers={
            "Content-Type": "multipart/form-data; boundary=%s" % boundary,
            "Content-Length": str(len(body)),
        },
    )
    with urllib.request.urlopen(req, timeout=15.0) as r:
        return r.status, json.loads(r.read().decode("utf-8"))


def main():
    print("=" * 78)
    print("TinyAI Step 10 - PDF generation/ingestion tests")
    print("=" * 78)

    print("\n[1] generated lore PDFs")
    paths = generate_all(verbose=False)
    expected = {"ff6_characters.pdf", "ff6_world_and_espers.pdf", "ff6_dialogue.pdf"}
    got = {os.path.basename(p) for p in paths}
    check("three expected preloaded PDFs", got == expected, "-> %s" % sorted(got))
    for p in paths:
        data = open(p, "rb").read()
        name = os.path.basename(p)
        check("%s has PDF header" % name, data.startswith(b"%PDF-1."))
        check("%s has EOF marker" % name, b"%%EOF" in data[-64:])
        check("%s uses FlateDecode stream" % name, b"/FlateDecode" in data and b"stream" in data)
        check("%s non-trivial size" % name, len(data) > 1500, "-> %d bytes" % len(data))

    print("\n[2] extraction / cleaning / chunking")
    lore_keywords = set()
    total_lines = 0
    total_tokens = 0
    for p in sorted(paths):
        raw = extract_pdf_text(p)
        lines = clean_and_chunk_text(raw)
        name = os.path.basename(p)
        total_lines += len(lines)
        check("%s raw text extracted" % name, len(raw) > 1000, "-> %d chars" % len(raw))
        check("%s cleaned lines produced" % name, len(lines) >= 40, "-> %d" % len(lines))
        check("%s chunks <=12 words" % name, all(word_count(line) <= 12 for line in lines))
        check("%s lines are clean_line-stable" % name, all(clean_line(line) == line for line in lines))
        check("%s ASCII-only cache candidates" % name,
              all(line.encode("ascii", errors="ignore").decode("ascii") == line for line in lines))
        joined = " ".join(lines)
        for kw in ("terra", "locke", "celes", "kefka", "esper", "magicite", "returners"):
            if kw in joined:
                lore_keywords.add(kw)
    check("lore keywords survived cleaning", len(lore_keywords) >= 6,
          "-> %s" % sorted(lore_keywords))
    check("total extracted line candidates >100", total_lines > 100, "-> %d" % total_lines)

    print("\n[3] manifest and deduplication")
    entries = ingest_preloaded(verbose=False)
    manifest = load_manifest()
    pre = [p for p in manifest["pdfs"] if p.get("source") == "preloaded"]
    check("manifest exists", os.path.isfile(MANIFEST), "-> %s" % MANIFEST)
    check("manifest has three preloaded records", len(pre) == 3, "-> %d" % len(pre))
    required_keys = {"filename", "sha256", "extracted_tokens", "status", "source"}
    check("manifest records required keys", all(required_keys <= set(p) for p in pre))
    check("all preloaded status extracted or digested",
          all(p.get("status") in ("extracted", "digested") for p in pre),
          "-> %s" % {p["filename"]: p.get("status") for p in pre})
    check("all preloaded token counts positive", all(p.get("extracted_tokens", 0) > 500 for p in pre),
          "-> %s" % {p["filename"]: p.get("extracted_tokens") for p in pre})
    before_count = len(load_manifest()["pdfs"])
    dup = ingest_pdf(os.path.join(PRELOADED, "ff6_characters.pdf"), "preloaded", verbose=False)
    after_count = len(load_manifest()["pdfs"])
    check("duplicate SHA marked duplicate", bool(dup.get("duplicate")) is True)
    check("duplicate ingest does not add manifest row", before_count == after_count,
          "-> %d == %d" % (before_count, after_count))

    print("\n[4] extracted cache format")
    extracted_files = [f for f in os.listdir(EXTRACTED) if f.endswith(".txt")]
    check("extracted cache files exist", len(extracted_files) >= 3, "-> %s" % sorted(extracted_files))
    cache_ok = True
    for fn in extracted_files:
        for line in open(os.path.join(EXTRACTED, fn), encoding="ascii"):
            line = line.strip()
            if not line:
                continue
            if word_count(line) > 12 or clean_line(line) != line:
                cache_ok = False
                print("    bad cache line %s: %r" % (fn, line))
                break
    check("all cached lines match base corpus cleaning constraints", cache_ok)

    print("\n[5] server upload endpoint")
    upload_pdf = build_pdf_bytes("TinyAI Upload Test Lore", [
        "A moogle archivist records a new local lore page for the Returners.",
        "Terra reads the page, and Celes files it beside magicite notes.",
        "This document proves browser uploads can be stored and extracted offline.",
    ])
    upload_name = "upload_test_lore.pdf"
    upload_path = os.path.join(USER, upload_name)
    if os.path.exists(upload_path):
        os.remove(upload_path)
    cache_before = open(PDF_MEMORY_CACHE, encoding="utf-8").read() if os.path.isfile(PDF_MEMORY_CACHE) else '{"cached_pdfs": []}\n'

    proc = subprocess.Popen(
        [sys.executable, "server.py", "--host", "127.0.0.1", "--port", "8000"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        ok, detail = wait_for_server(proc)
        check("server starts for upload test", ok, "-> %s" % detail)
        if not ok:
            return 1
        status, resp = post_pdf(upload_name, upload_pdf)
        check("POST /upload_pdf returns 200", status == 200, "-> %d" % status)
        check("upload response ok", resp.get("ok") is True, "-> %s" % resp)
        check("uploaded PDF saved under pdfs/user", os.path.isfile(upload_path),
              "-> %s" % upload_path)
        digest = hashlib.sha256(upload_pdf).hexdigest()
        manifest2 = load_manifest()
        has_sha = any(p.get("sha256") == digest for p in manifest2.get("pdfs", []))
        cache2 = json.load(open(PDF_MEMORY_CACHE, encoding="utf-8"))
        has_cache_sha = any(p.get("sha256") == digest for p in cache2.get("cached_pdfs", []))
        check("uploaded PDF does not appear in manifest", not has_sha)
        check("uploaded PDF appears in user cache", has_cache_sha)
        with urllib.request.urlopen("http://127.0.0.1:8000/api/pdfs", timeout=5.0) as r:
            api = json.loads(r.read().decode("utf-8"))
        check("GET /api/pdfs returns manifest", "pdfs" in api and len(api["pdfs"]) >= 3,
              "-> %d rows" % len(api.get("pdfs", [])))

        # Leave the workspace in curated-preloaded state after the upload test.
        if os.path.exists(upload_path):
            os.remove(upload_path)
        with open(PDF_MEMORY_CACHE, "w", encoding="utf-8") as f:
            f.write(cache_before)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)

    manifest3 = load_manifest()
    total_tokens = sum(int(p.get("extracted_tokens", 0)) for p in manifest3.get("pdfs", []))
    print("\n" + "=" * 78)
    print("preloaded PDFs       : %s" % ", ".join(sorted(expected)))
    print("manifest rows        : %d" % len(manifest3.get("pdfs", [])))
    print("manifest tokens      : %d" % total_tokens)
    print("pdf root             : %s" % PDF_ROOT)
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
