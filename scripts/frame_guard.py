"""Put the clickjacking guard (docs/assets/frame-guard.js) first in the <head> of every page in docs/.

It goes right after the Content-Security-Policy tag (or after <head> where a page has none), as a plain,
blocking script so it runs before the page is drawn. Idempotent. --check exits 1 if a page lacks it.
Run scripts/stamp_assets.py afterwards to fingerprint the URL."""
from __future__ import annotations

import re
import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs"
TAG = re.compile(r'<script src="(?:\.\./)*assets/frame-guard\.js(?:\?v=[0-9a-f]+)?"></script>')


def tag_for(page: Path) -> str:
    depth = len(page.relative_to(DOCS).parts) - 1
    return f'<script src="{"../" * depth}assets/frame-guard.js"></script>'


def add(text: str, tag: str) -> str:
    if TAG.search(text):
        return text
    m = re.search(r'<meta http-equiv="Content-Security-Policy"[^>]*>', text) or re.search(r"<head[^>]*>", text, re.I)
    if not m:
        raise ValueError("no <head>")
    return text[: m.end()] + tag + text[m.end():]


def pages():
    return sorted(p for p in DOCS.rglob("*.html") if "node_modules" not in p.parts)


def main(argv):
    missing, changed = [], 0
    for p in pages():
        s = p.read_text(encoding="utf-8")
        if "--check" in argv:
            if not TAG.search(s):
                missing.append(str(p.relative_to(DOCS)))
            continue
        new = add(s, tag_for(p))
        if new != s:
            p.write_text(new, encoding="utf-8"); changed += 1
    if "--check" in argv:
        if missing:
            print("pages without the frame guard:", ", ".join(missing)); return 1
        print(f"checked {len(pages())} pages"); return 0
    print(f"added the frame guard to {changed} pages")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
