"""
TinyAI - Step 20 user PDF memory cache tests.

Standalone:  python tests/test_pdf_cache.py     (exit 0 = pass, 1 = fail)
"""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

from generate_lore_pdfs import build_pdf_bytes
from pdf_ingest import (PDF_MEMORY_CACHE, cache_user_pdf, clear_pdf_memory_cache,
                        load_manifest, load_pdf_memory_cache)

MANIFEST = os.path.join(ROOT, "pdfs", "manifest.json")
KNOWLEDGE = os.path.join(ROOT, "data", "artifacts", "knowledge.json")
USER = os.path.join(ROOT, "pdfs", "user")
EXTRACTED = os.path.join(ROOT, "pdfs", "extracted")

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def wait_for_server(port, proc, timeout=8.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        if proc.poll() is not None:
            return False, "process exited early: %s" % proc.returncode
        try:
            with urllib.request.urlopen("http://127.0.0.1:%d/api/pdfs" % port, timeout=0.5) as r:
                return r.status == 200, "HTTP %d" % r.status
        except Exception as e:
            last = e
            time.sleep(0.1)
    return False, repr(last)


def post_pdf(port, filename, pdf_bytes):
    boundary = "----TinyAICacheBoundary"
    body = (
        ("--%s\r\n" % boundary).encode("ascii") +
        ('Content-Disposition: form-data; name="pdf"; filename="%s"\r\n' % filename).encode("ascii") +
        b"Content-Type: application/pdf\r\n\r\n" + pdf_bytes + b"\r\n" +
        ("--%s--\r\n" % boundary).encode("ascii")
    )
    req = urllib.request.Request(
        "http://127.0.0.1:%d/upload_pdf" % port,
        data=body,
        method="POST",
        headers={
            "Content-Type": "multipart/form-data; boundary=%s" % boundary,
            "Content-Length": str(len(body)),
        },
    )
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=10.0) as r:
        payload = json.loads(r.read().decode("utf-8"))
    return r.status, payload, time.time() - t0


def get_json(port, path):
    with urllib.request.urlopen("http://127.0.0.1:%d%s" % (port, path), timeout=5.0) as r:
        return r.status, json.loads(r.read().decode("utf-8"))


def delete_cache(port):
    req = urllib.request.Request("http://127.0.0.1:%d/api/pdf_cache" % port, method="DELETE")
    with urllib.request.urlopen(req, timeout=5.0) as r:
        return r.status, json.loads(r.read().decode("utf-8"))


def node_reason_cache(cache):
    script = r'''
const fs = require('fs');
const { ReasoningEngine, pushMemory } = require('./reasoning.js');
const cache = JSON.parse(fs.readFileSync(0, 'utf8'));
const r = ReasoningEngine.loadSync('data/artifacts/knowledge.json');
let h = [];
const first = r.resolveDetailed('what is crystal shrine?', {}, h, cache);
h = pushMemory(h, {role:'terra', text:first.response, source:first.source, category:first.type});
const second = r.resolveDetailed('what is crystal shrine?', {}, h, cache);
const permanent = r.resolveDetailed('what is magicite?', {}, [], cache);
process.stdout.write(JSON.stringify({first, second, permanent}));
'''
    p = subprocess.run(["node", "-e", script], cwd=ROOT, input=json.dumps(cache),
                       capture_output=True, text=True, timeout=120)
    if p.returncode != 0:
        print(p.stdout)
        print(p.stderr)
        raise RuntimeError("node reasoning cache test failed")
    return json.loads(p.stdout)


def snapshot_workspace():
    tmp = tempfile.mkdtemp(prefix="tinyai_pdf_cache_test_")
    shutil.copy2(MANIFEST, os.path.join(tmp, "manifest.json"))
    shutil.copy2(KNOWLEDGE, os.path.join(tmp, "knowledge.json"))
    if os.path.isfile(PDF_MEMORY_CACHE):
        shutil.copy2(PDF_MEMORY_CACHE, os.path.join(tmp, "pdf_memory_cache.json"))
    os.makedirs(os.path.join(tmp, "user"), exist_ok=True)
    os.makedirs(os.path.join(tmp, "extracted"), exist_ok=True)
    if os.path.isdir(USER):
        for name in os.listdir(USER):
            shutil.copy2(os.path.join(USER, name), os.path.join(tmp, "user", name))
    if os.path.isdir(EXTRACTED):
        for name in os.listdir(EXTRACTED):
            shutil.copy2(os.path.join(EXTRACTED, name), os.path.join(tmp, "extracted", name))
    return tmp


def restore_workspace(tmp):
    shutil.copy2(os.path.join(tmp, "manifest.json"), MANIFEST)
    shutil.copy2(os.path.join(tmp, "knowledge.json"), KNOWLEDGE)
    cache_backup = os.path.join(tmp, "pdf_memory_cache.json")
    if os.path.isfile(cache_backup):
        shutil.copy2(cache_backup, PDF_MEMORY_CACHE)
    elif os.path.isfile(PDF_MEMORY_CACHE):
        os.remove(PDF_MEMORY_CACHE)
    for path, sub in [(USER, "user"), (EXTRACTED, "extracted")]:
        if os.path.isdir(path):
            shutil.rmtree(path)
        os.makedirs(path, exist_ok=True)
        backup_dir = os.path.join(tmp, sub)
        for name in os.listdir(backup_dir):
            shutil.copy2(os.path.join(backup_dir, name), os.path.join(path, name))
    shutil.rmtree(tmp)


def main():
    print("=" * 78)
    print("TinyAI Step 20 - user PDF memory cache tests")
    print("=" * 78)

    print("\n[1] artifacts and syntax")
    check("pdf_memory_cache.json exists", os.path.isfile(PDF_MEMORY_CACHE), "-> %s" % PDF_MEMORY_CACHE)
    cache0 = load_pdf_memory_cache()
    check("cache has cached_pdfs list", isinstance(cache0.get("cached_pdfs"), list))
    check("server.py exists", os.path.isfile(os.path.join(ROOT, "server.py")))
    check("chat.js exists", os.path.isfile(os.path.join(ROOT, "chat.js")))
    check("reasoning.js exists", os.path.isfile(os.path.join(ROOT, "reasoning.js")))

    print("\n[2] direct cache extraction")
    tmp = snapshot_workspace()
    try:
        clear_pdf_memory_cache()
        pdf_path = os.path.join(USER, "direct_cache_probe.pdf")
        os.makedirs(USER, exist_ok=True)
        pdf_bytes = build_pdf_bytes("Direct Cache Probe", [
            "Crystal shrine glows beside the river for the local test.",
            "Silver bell rests in the quiet market after sunset.",
        ])
        with open(pdf_path, "wb") as f:
            f.write(pdf_bytes)
        before_manifest = sha(MANIFEST)
        before_knowledge = sha(KNOWLEDGE)
        entry = cache_user_pdf(pdf_path, timeout_sec=30.0, verbose=False)
        after_manifest = sha(MANIFEST)
        after_knowledge = sha(KNOWLEDGE)
        check("cache_user_pdf writes cache entry", entry["filename"] == "direct_cache_probe.pdf"
              and entry["persistence"] == "session", "-> %s" % entry)
        check("cache sentences <=20 words", all(len(s.split()) <= 20 for s in entry["sentences"]),
              "-> %s" % entry["sentences"])
        check("topics extracted", "crystal" in entry["topics"] or "shrine" in entry["topics"],
              "-> %s" % entry["topics"])
        check("direct cache does not modify manifest", before_manifest == after_manifest)
        check("direct cache does not modify knowledge", before_knowledge == after_knowledge)
        reason = node_reason_cache(load_pdf_memory_cache())
        check("reasoning finds cached content", reason["first"]["source"] == "pdf_cache"
              and reason["first"]["response"].startswith("i read that"),
              "-> %s" % reason["first"])
        check("cache phrasing rotates", reason["second"]["source"] == "pdf_cache"
              and reason["second"]["response"] != reason["first"]["response"],
              "-> %s / %s" % (reason["first"]["response"], reason["second"]["response"]))
        check("permanent lore still wins before cache", reason["permanent"]["source"] == "reasoning"
              and "magicite" in reason["permanent"]["response"],
              "-> %s" % reason["permanent"])
        try:
            cache_user_pdf(pdf_path, timeout_sec=0.000001, verbose=False)
            timed_out = False
        except TimeoutError:
            timed_out = True
        check("timeout handling preserved", timed_out)
    finally:
        restore_workspace(tmp)

    print("\n[3] server upload cache endpoint")
    tmp = snapshot_workspace()
    port = 8020
    log_path = "/tmp/tinyai_pdf_cache_server.log"
    proc = subprocess.Popen(
        [sys.executable, "server.py", "--host", "127.0.0.1", "--port", str(port)],
        cwd=ROOT,
        stdout=open(log_path, "w", encoding="utf-8"),
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        ok, detail = wait_for_server(port, proc)
        check("server starts", ok, "-> %s" % detail)
        if not ok:
            return 1
        clear_status, cleared = delete_cache(port)
        check("DELETE /api/pdf_cache clears cache", clear_status == 200 and cleared.get("cached_pdfs") == [],
              "-> %s" % cleared)
        pdf_bytes = build_pdf_bytes("Upload Cache Probe", [
            "Crystal shrine glows beside the river for uploaded memory.",
            "Copper lantern waits beside the market path.",
        ])
        before_manifest = sha(MANIFEST)
        before_knowledge = sha(KNOWLEDGE)
        status, resp, seconds = post_pdf(port, "cache_upload_probe.pdf", pdf_bytes)
        after_manifest = sha(MANIFEST)
        after_knowledge = sha(KNOWLEDGE)
        check("POST /upload_pdf returns 200", status == 200, "-> %d" % status)
        check("upload response ok", resp.get("ok") is True, "-> %s" % resp)
        check("upload completes in <5 seconds", seconds < 5.0, "-> %.3f s" % seconds)
        check("upload writes pdf memory cache", resp.get("entry", {}).get("filename") == "cache_upload_probe.pdf"
              and resp.get("cache", {}).get("cached_pdfs"), "-> %s" % resp.get("entry"))
        check("upload does not modify manifest", before_manifest == after_manifest)
        check("upload does not modify knowledge", before_knowledge == after_knowledge)
        status, api_cache = get_json(port, "/api/pdf_cache")
        check("GET /api/pdf_cache returns cached PDFs", status == 200 and len(api_cache.get("cached_pdfs", [])) == 1,
              "-> %s" % api_cache)
        status, api_manifest = get_json(port, "/api/pdfs")
        check("preloaded manifest endpoint unchanged", status == 200 and len(api_manifest.get("pdfs", [])) == 3,
              "-> %d rows" % len(api_manifest.get("pdfs", [])))
        status, cleared = delete_cache(port)
        check("cache clearing works", status == 200 and cleared.get("cached_pdfs") == [],
              "-> %s" % cleared)
        server_src = open(os.path.join(ROOT, "server.py"), encoding="utf-8").read()
        start = server_src.index('if path != "/upload_pdf":')
        upload_block = server_src[start:server_src.index('def main', start)]
        check("upload server path does not trigger finetune", "start_finetune" not in upload_block
              and "build_knowledge" not in upload_block and "ingest_pdf" not in upload_block)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        restore_workspace(tmp)

    print("\n[4] UI guards")
    chat = open(os.path.join(ROOT, "chat.js"), encoding="utf-8").read()
    index = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
    check("upload has AbortController timeout", "AbortController" in chat and "35000" in chat)
    check("upload button re-enabled in finally", "uploadButton').disabled = false" in chat)
    check("upload flow does not call finetune status", "uploadPdf" in chat and "api/finetune/status" not in chat[chat.index("async function uploadPdf"):chat.index("async function boot")])
    check("UI labels user uploads as sharing text", "Share a Text with Terra" in index)
    check("train button labeled preloaded only", "Train on Preloaded Lore Only" in index)

    print("\n" + "=" * 78)
    print("last upload seconds : %.3f" % seconds)
    print("sample cache answer : %s" % reason["first"]["response"])
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
