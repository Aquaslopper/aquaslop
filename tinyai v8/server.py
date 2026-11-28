"""
TinyAI static server + Step 10 PDF ingestion endpoints.

Pure Python stdlib server for the offline browser UI.

Run from the tinyai directory:
    python3 server.py

Then open:
    http://localhost:8000/

Endpoints:
    GET    /api/pdfs       -> preloaded/permanent manifest JSON
    GET    /api/pdf_cache  -> recent user reading cache
    DELETE /api/pdf_cache  -> clear recent user reading cache
    POST   /upload_pdf     -> multipart user PDF upload, save, cache for session memory

No external dependencies.  Fine-tuning is intentionally NOT triggered here; Step 10 only
stores, extracts, cleans, tokenizes, caches, and indexes PDF text for Step 11.
"""

import argparse
import functools
import http.server
import json
import mimetypes
import os
import re
import socketserver
import sys
import threading
import traceback
from urllib.parse import unquote, urlparse

from generate_lore_pdfs import USER, ensure_dirs
from pdf_ingest import (cache_user_pdf, clear_pdf_memory_cache,
                        load_manifest, load_pdf_memory_cache)
from finetune import finetune as run_finetune, read_status, write_status
from extract_knowledge import build_knowledge

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_HOST = "0.0.0.0"
DEFAULT_PORT = 8000
MAX_UPLOAD_BYTES = 64 * 1024 * 1024
FINETUNE_THREAD = None
FINETUNE_LOCK = threading.Lock()
MOOD_STATE = os.path.join(HERE, "data", "mood_state.json")
WORLD_STATE = os.path.join(HERE, "data", "world_state.json")

MIME_OVERRIDES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".bin": "application/octet-stream",
    ".txt": "text/plain; charset=utf-8",
    ".pdf": "application/pdf",
    ".wasm": "application/wasm",
}


def _json_bytes(obj):
    return (json.dumps(obj, sort_keys=True, indent=2) + "\n").encode("utf-8")


def _utc_now():
    import time
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _read_json_file(path, default):
    try:
        if os.path.isfile(path):
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
    except Exception:
        pass
    return dict(default)


def _write_json_file(path, payload):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(payload, f, indent=2, sort_keys=True)
        f.write("\n")
    os.replace(tmp, path)


def _mood_label(score):
    if score > 0.25:
        return "positive"
    if score < -0.25:
        return "negative"
    return "neutral"


def read_autonomy_state():
    mood = _read_json_file(MOOD_STATE, {
        "score": 0.0, "label": "neutral", "interactions": 0, "updated_utc": _utc_now()
    })
    world = _read_json_file(WORLD_STATE, {
        "current_location": None, "locations": [], "last_utterance": "", "updated_utc": _utc_now()
    })
    return {"mood": mood, "world": world}


def update_autonomy_state(payload):
    state = read_autonomy_state()
    mood = state["mood"]
    world = state["world"]
    incoming_mood = payload.get("mood") if isinstance(payload, dict) else None
    if isinstance(incoming_mood, dict):
        score = max(-1.0, min(1.0, float(incoming_mood.get("score", mood.get("score", 0.0)))))
        mood.update({
            "score": score,
            "label": incoming_mood.get("label") or _mood_label(score),
            "interactions": int(incoming_mood.get("interactions", mood.get("interactions", 0))),
            "updated_utc": _utc_now(),
        })
    location = payload.get("location") if isinstance(payload, dict) else None
    utterance = payload.get("utterance") if isinstance(payload, dict) else None
    if location:
        location = re.sub(r"[^a-zA-Z0-9 _-]+", "", str(location)).strip().lower()
        if location:
            locs = list(world.get("locations", []))
            if location not in locs:
                locs.append(location)
            world.update({
                "current_location": location,
                "locations": locs[-50:],
                "updated_utc": _utc_now(),
            })
    if utterance is not None:
        world["last_utterance"] = str(utterance)[:500]
        world["updated_utc"] = _utc_now()
    _write_json_file(MOOD_STATE, mood)
    _write_json_file(WORLD_STATE, world)
    return {"mood": mood, "world": world}


def _safe_pdf_filename(name):
    name = (name or "upload.pdf").replace("\\", "/").split("/")[-1]
    name = re.sub(r"[^A-Za-z0-9_.-]+", "_", name).strip("._") or "upload.pdf"
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    return name


def _parse_content_disposition(value):
    out = {}
    for part in value.split(";"):
        part = part.strip()
        if "=" in part:
            k, v = part.split("=", 1)
            v = v.strip().strip('"')
            out[k.lower()] = v
        elif part:
            out[part.lower()] = True
    return out


def _parse_multipart(body, content_type):
    m = re.search(r"boundary=(?:\"([^\"]+)\"|([^;]+))", content_type or "", re.I)
    if not m:
        raise ValueError("missing multipart boundary")
    boundary = (m.group(1) or m.group(2)).encode("ascii", errors="strict")
    marker = b"--" + boundary
    files = []
    for part in body.split(marker):
        # Preserve file bytes exactly. Remove only MIME framing CRLF, never all
        # trailing newlines (PDF files commonly end with a final LF after %%EOF).
        if part.startswith(b"\r\n"):
            part = part[2:]
        if not part or part.startswith(b"--"):
            continue
        if part.endswith(b"\r\n"):
            part = part[:-2]
        if b"\r\n\r\n" not in part:
            continue
        head, data = part.split(b"\r\n\r\n", 1)
        if data.endswith(b"\r\n"):
            data = data[:-2]
        headers = {}
        for line in head.decode("latin-1").split("\r\n"):
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.lower().strip()] = v.strip()
        cd = _parse_content_disposition(headers.get("content-disposition", ""))
        if "filename" in cd:
            files.append({
                "field": cd.get("name", "file"),
                "filename": cd.get("filename", "upload.pdf"),
                "content_type": headers.get("content-type", "application/octet-stream"),
                "data": data,
            })
    return files


def _finetune_worker():
    try:
        run_finetune(verbose=True)
        build_knowledge(verbose=True)
    except Exception as e:
        write_status("error", message=str(e), error=repr(e))
        raise


class TinyAIRequestHandler(http.server.SimpleHTTPRequestHandler):
    server_version = "TinyAIHTTP/1.1"

    def guess_type(self, path):
        ext = os.path.splitext(path)[1].lower()
        if ext in MIME_OVERRIDES:
            return MIME_OVERRIDES[ext]
        return mimetypes.guess_type(path)[0] or "application/octet-stream"

    def end_headers(self):
        # Keep browser behaviour deterministic while developing locally.
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stdout.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))
        sys.stdout.flush()

    def translate_path(self, path):
        # Same idea as SimpleHTTPRequestHandler, but explicitly anchored to
        # self.directory and with URL decoding kept visible for auditability.
        path = path.split("?", 1)[0].split("#", 1)[0]
        path = unquote(path)
        words = [w for w in path.split("/") if w]
        out = self.directory
        for w in words:
            if os.path.dirname(w) or w in (os.curdir, os.pardir):
                continue
            out = os.path.join(out, w)
        return out

    def send_json(self, obj, status=200):
        data = _json_bytes(obj)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/pdfs":
            ensure_dirs()
            self.send_json(load_manifest())
            return
        if path == "/api/pdf_cache":
            self.send_json(load_pdf_memory_cache())
            return
        if path == "/api/finetune/status":
            status = read_status()
            global FINETUNE_THREAD
            status["thread_running"] = bool(FINETUNE_THREAD and FINETUNE_THREAD.is_alive())
            self.send_json(status)
            return
        if path == "/api/autonomy/state":
            self.send_json(read_autonomy_state())
            return
        return super().do_GET()

    def do_DELETE(self):
        path = urlparse(self.path).path
        if path == "/api/pdf_cache":
            self.send_json(clear_pdf_memory_cache())
            return
        self.send_error(404, "unknown endpoint")

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/autonomy/update":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length) if length > 0 else b"{}"
                payload = json.loads(raw.decode("utf-8") or "{}")
                self.send_json({"ok": True, "state": update_autonomy_state(payload)})
            except Exception as e:
                self.send_json({"ok": False, "error": str(e)}, status=400)
            return
        if path == "/api/finetune":
            global FINETUNE_THREAD
            with FINETUNE_LOCK:
                if FINETUNE_THREAD and FINETUNE_THREAD.is_alive():
                    status = read_status()
                    status["thread_running"] = True
                    self.send_json({"ok": True, "already_running": True, "status": status})
                    return
                write_status("queued", message="fine-tune queued from browser")
                FINETUNE_THREAD = threading.Thread(target=_finetune_worker, daemon=True)
                FINETUNE_THREAD.start()
            self.send_json({"ok": True, "started": True, "status": read_status()})
            return
        if path != "/upload_pdf":
            self.send_error(404, "unknown endpoint")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json({"ok": False, "error": "bad Content-Length"}, status=400)
            return
        if length <= 0 or length > MAX_UPLOAD_BYTES:
            self.send_json({"ok": False, "error": "upload size out of range"}, status=400)
            return
        ctype = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in ctype.lower():
            self.send_json({"ok": False, "error": "expected multipart/form-data"}, status=400)
            return

        body = self.rfile.read(length)
        try:
            files = _parse_multipart(body, ctype)
        except Exception as e:
            self.send_json({"ok": False, "error": str(e)}, status=400)
            return
        if not files:
            self.send_json({"ok": False, "error": "no file part found"}, status=400)
            return

        part = files[0]
        filename = _safe_pdf_filename(part["filename"])
        data = part["data"]
        if not data.startswith(b"%PDF-"):
            self.send_json({"ok": False, "error": "uploaded file is not a PDF"}, status=400)
            return
        try:
            ensure_dirs()
            dest = os.path.join(USER, filename)
            with open(dest, "wb") as f:
                f.write(data)

            entry = cache_user_pdf(dest, timeout_sec=30.0, verbose=True)
            self.send_json({
                "ok": True,
                "saved_as": os.path.relpath(dest, HERE),
                "entry": entry,
                "cache": load_pdf_memory_cache(),
            })
        except Exception as e:
            print("[server] upload_pdf failed: %s: %s" % (type(e).__name__, e))
            traceback.print_exc()
            self.send_json({"ok": False, "error": str(e), "error_type": type(e).__name__}, status=500)


def make_server(host=DEFAULT_HOST, port=DEFAULT_PORT, directory=HERE):
    handler = functools.partial(TinyAIRequestHandler, directory=directory)
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    return http.server.ThreadingHTTPServer((host, port), handler)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Serve TinyAI static browser UI")
    ap.add_argument("--host", default=DEFAULT_HOST,
                    help="bind address (default: 0.0.0.0; open localhost:8000 locally)")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT,
                    help="port (default: 8000)")
    ap.add_argument("--directory", default=HERE,
                    help="static root (default: this tinyai directory)")
    args = ap.parse_args(argv)

    root = os.path.abspath(args.directory)
    ensure_dirs()
    build_knowledge(verbose=True)
    os.chdir(root)
    with make_server(args.host, args.port, root) as httpd:
        print("[server] root      : %s" % root)
        print("[server] serving   : http://localhost:%d/" % args.port)
        print("[server] bind      : %s:%d" % (args.host, args.port))
        print("[server] endpoints : GET /api/pdfs, GET/DELETE /api/pdf_cache, POST /upload_pdf")
        print("[server] finetune  : POST /api/finetune, GET /api/finetune/status")
        print("[server] autonomy  : GET /api/autonomy/state, POST /api/autonomy/update")
        print("[server] stop      : Ctrl+C")
        sys.stdout.flush()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n[server] stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
