"""
TinyAI - Step 9 static server/UI tests.

Standalone:  python tests/test_server.py     (exit 0 = pass, 1 = fail)

  1. server starts on localhost:8000 using pure stdlib server.py
  2. critical files are served with correct MIME types
  3. index.html references all required UI/runtime assets
  4. UI files are self-contained/offline and contain the required FF6-style layout hooks
"""

import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def wait_for_server(url, proc, timeout=8.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        if proc.poll() is not None:
            return False, "process exited early with code %s" % proc.returncode
        try:
            with urllib.request.urlopen(url, timeout=0.5) as r:
                return True, "HTTP %d" % r.status
        except Exception as e:
            last = e
            time.sleep(0.1)
    return False, repr(last)


def fetch(path, method="GET"):
    req = urllib.request.Request("http://127.0.0.1:8000/" + path, method=method)
    with urllib.request.urlopen(req, timeout=5.0) as r:
        body = r.read()
        return r.status, r.headers, body


def main():
    print("=" * 78)
    print("TinyAI Step 9 - UI/static server tests")
    print("=" * 78)

    print("\n[1] required files")
    required = [
        "index.html", "style.css", "chat.js", "server.py",
        "tokenizer.js", "inference.js",
        "data/artifacts/model.bin", "data/artifacts/model.json",
        "data/artifacts/tokenizer.json",
    ]
    for p in required:
        full = os.path.join(ROOT, p)
        check("%s exists" % p, os.path.isfile(full),
              "-> %d bytes" % os.path.getsize(full) if os.path.isfile(full) else "")

    print("\n[2] server startup on port 8000")
    proc = subprocess.Popen(
        [sys.executable, "server.py", "--host", "127.0.0.1", "--port", "8000"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        ok, detail = wait_for_server("http://127.0.0.1:8000/", proc)
        check("server starts and serves /", ok, "-> %s" % detail)
        if not ok:
            try:
                out = proc.communicate(timeout=1)[0]
            except Exception:
                out = ""
            print(out)
            return 1

        print("\n[3] MIME types")
        mime_expect = {
            "index.html": "text/html",
            "style.css": "text/css",
            "chat.js": "application/javascript",
            "tokenizer.js": "application/javascript",
            "inference.js": "application/javascript",
            "data/artifacts/model.json": "application/json",
            "data/artifacts/tokenizer.json": "application/json",
            "data/artifacts/model.bin": "application/octet-stream",
        }
        bodies = {}
        for path, want in mime_expect.items():
            status, headers, body = fetch(path)
            ctype = headers.get("Content-Type", "")
            bodies[path] = body
            check("%s served" % path, status == 200, "-> HTTP %d" % status)
            check("%s MIME" % path, ctype.startswith(want), "-> %s" % ctype)
            check("%s non-empty" % path, len(body) > 0, "-> %d bytes" % len(body))

        print("\n[4] index references")
        index = bodies["index.html"].decode("utf-8")
        for asset in ("style.css", "tokenizer.js", "inference.js", "chat.js"):
            check("index references %s" % asset, asset in index)
        check("index contains chat history box", "id=\"chatHistory\"" in index)
        check("index contains input box", "id=\"promptInput\"" in index and "id=\"sendButton\"" in index)
        check("index contains loading indicator", "id=\"loadStatus\"" in index)

        chat = bodies["chat.js"].decode("utf-8")
        check("chat.js loads model.json", "data/artifacts/model.json" in chat)
        check("chat.js loads model.bin", "data/artifacts/model.bin" in chat)
        check("chat.js loads tokenizer.json", "data/artifacts/tokenizer.json" in chat)
        check("chat.js calls model.generate", ".generate(" in chat)
        check("chat.js keeps in-memory history", "history: []" in chat and "state.history.push" in chat)

        print("\n[5] offline FF6-style layout hooks")
        css = bodies["style.css"].decode("utf-8")
        check("procedural SVG background present", "data:image/svg+xml" in css)
        check("pixelated rendering requested", "image-rendering: pixelated" in css)
        check("chat panel height near 60vh", "60vh" in css and ".chat-panel" in css)
        check("input panel height near 15-20vh", "18vh" in css and ".input-panel" in css)
        check("visible gap via flex gap", "gap:" in css and ".screen" in css)
        check("double-line dialogue border", ".ff6-box::before" in css and "border: 2px solid" in css)
        check("blue vertical gradient", "linear-gradient(180deg" in css)
        external_refs = ["src=\"http", "src='http", "href=\"http", "href='http",
                         "url(\"http", "url('http", "fetch(\"http", "fetch('http"]
        blob = index + css + chat
        check("no external http assets in UI", not any(x in blob for x in external_refs))

        print("\n[6] server stdlib sanity")
        server_py = open(os.path.join(ROOT, "server.py"), encoding="utf-8").read()
        forbidden = ["flask", "fastapi", "django", "aiohttp", "requests"]
        check("server uses http.server", "http.server" in server_py)
        check("server has MIME overrides", "MIME_OVERRIDES" in server_py)
        check("server has no external framework imports",
              not any(x in server_py.lower() for x in forbidden))

    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)

    sizes = {p: os.path.getsize(os.path.join(ROOT, p)) for p in required}
    print("\n" + "=" * 78)
    print("UI asset sizes:")
    for p in ("index.html", "style.css", "chat.js", "server.py"):
        print("  %-12s %7d bytes" % (p, sizes[p]))
    print("runtime assets:")
    for p in ("tokenizer.js", "inference.js", "data/artifacts/model.bin",
              "data/artifacts/model.json", "data/artifacts/tokenizer.json"):
        print("  %-30s %7d bytes" % (p, sizes[p]))
    print("-" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
