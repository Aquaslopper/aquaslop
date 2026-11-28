"""
TinyAI - Step 12 launcher tests.

Standalone:  python tests/test_launcher.py     (exit 0 = pass, 1 = fail)
"""

import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print("  [%s] %s %s" % ("PASS" if cond else "FAIL", name, detail))


def read(path, mode="r"):
    with open(os.path.join(ROOT, path), mode, encoding=None if "b" in mode else "utf-8") as f:
        return f.read()


def strip_quoted(line):
    out = []
    quoted = False
    i = 0
    while i < len(line):
        ch = line[i]
        if ch == '"':
            quoted = not quoted
            out.append(' ')
        elif quoted:
            out.append(' ')
        else:
            out.append(ch)
        i += 1
    return "".join(out), quoted


def batch_parse_ok(text):
    """Very small Windows batch sanity parser.

    This is intentionally not a cmd.exe emulator. It catches the mistakes that matter for
    this launcher: unbalanced quotes, unbalanced IF/ELSE parentheses, empty commands, and
    missing core commands.
    """
    balance = 0
    commands = []
    for lineno, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.lower().startswith("rem ") or line.startswith("::"):
            continue
        no_quotes, in_quote = strip_quoted(line)
        if in_quote:
            return False, "line %d has unbalanced quotes" % lineno
        balance += no_quotes.count("(") - no_quotes.count(")")
        if balance < 0:
            return False, "line %d closes too many blocks" % lineno
        commands.append(line)
    if balance != 0:
        return False, "parentheses are unbalanced: %d" % balance
    lowered = "\n".join(commands).lower()
    required = ["@echo off", "setlocal", "cd /d", "start", "timeout", "endlocal"]
    missing = [c for c in required if c not in lowered]
    if missing:
        return False, "missing commands: %s" % ", ".join(missing)
    return True, "basic parse ok"


def main():
    print("=" * 78)
    print("TinyAI Step 12 - launcher tests")
    print("=" * 78)

    print("\n[1] required files")
    for path in ("run.bat", "README.md", "requirements.txt"):
        check("%s exists" % path, os.path.isfile(os.path.join(ROOT, path)))

    bat = read("run.bat")
    bat_low = bat.lower()
    bat_bytes = read("run.bat", "rb")

    print("\n[2] run.bat startup behavior")
    check("uses script directory", 'cd /d "%~dp0"' in bat, "-> cd /d %~dp0")
    check("starts visible server terminal", re.search(r'start\s+"tinyai server"\s+cmd\s+/k', bat_low) is not None)
    check("server.py command present", "python server.py --host 0.0.0.0 --port 8000" in bat_low)
    check("references localhost URL", "http://localhost:8000/" in bat)
    check("waits 2-3 seconds", re.search(r'timeout\s+/t\s+[23]\b', bat_low) is not None)
    check("prints server starting message", "Server starting" in bat)
    check("prints stop instruction", "To stop" in bat and "server" in bat_low)

    print("\n[3] Firefox fallbacks")
    check("64-bit Firefox path", r"C:\Program Files\Mozilla Firefox\firefox.exe" in bat)
    check("32-bit Firefox path", r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe" in bat)
    check("PATH Firefox fallback", "start firefox" in bat_low)
    check("default-browser fallback", 'start "" "http://localhost:8000/"' in bat)

    print("\n[4] batch syntax sanity")
    ok, detail = batch_parse_ok(bat)
    check("basic batch parse", ok, "-> %s" % detail)
    check("Windows CRLF line endings", b"\r\n" in bat_bytes)
    check("no smart quotes", all(c not in bat for c in "“”‘’"))
    check("does not require internet", "http://" in bat and "localhost" in bat_low and "https://" not in bat_low)

    print("\n[5] README and requirements")
    readme = read("README.md")
    req = read("requirements.txt")
    readme_low = readme.lower()
    check("README describes TinyAI", "tinyai" in readme_low and "local" in readme_low and "browser" in readme_low)
    check("README says double-click run.bat", "double-click" in readme_low and "run.bat" in readme_low)
    check("README documents PDF upload", "upload" in readme_low and "pdf" in readme_low and "lore archives" in readme_low)
    check("README documents fine-tuning", "train on lore" in readme_low or "fine-tune" in readme_low)
    check("README notes Python 3", "python 3" in readme_low)
    check("README explains stop", "close" in readme_low and "server" in readme_low)
    req_lines = [l.strip() for l in req.splitlines() if l.strip() and not l.strip().startswith("#")]
    check("requirements contains only numpy", req_lines == ["numpy>=1.20"], "-> %r" % req_lines)
    check("requirements notes no other dependencies", "no other dependencies" in req.lower())

    print("\n" + "=" * 78)
    print("PASSED %d / %d" % (len(PASS), len(PASS) + len(FAIL)))
    if FAIL:
        print("FAILED: %s" % ", ".join(FAIL))
    print("=" * 78)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
