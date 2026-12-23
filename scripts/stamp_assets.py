"""Add content fingerprints (?v=<sha256[:10]>) to local CSS/JS links in docs/*.html.

Browsers and the GitHub Pages CDN cache assets/*.css and assets/*.js. Without a
fingerprint, returning visitors can see new HTML styled by an old stylesheet.
Run after editing any asset:  python scripts/stamp_assets.py
tests/test_asset_fingerprints.py fails if a fingerprint is stale.
"""
from __future__ import annotations

import hashlib
import re
import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs"
# The runtime config is rewritten in place by local mode and intercepted by the
# live end-to-end gate, so its URL must stay exact.
UNSTAMPED = {"assets/bionuclei-config.js"}
PATTERN = re.compile(r'((?:href|src)=")(assets/[\w./-]+\.(?:css|js))(?:\?v=[0-9a-f]+)?(")')


def fingerprint(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:10]


# ES modules under assets/studio import each other by relative path. Those
# specifiers carry a fingerprint too, so a new app.js never runs with an old
# cached helper module. A module is stamped after the modules it imports, so a
# change anywhere in the import graph changes every fingerprint above it.
MODULE_DIR = DOCS / "assets" / "studio"
# Also `new URL('./worker.js', import.meta.url)`, which is how the Studio starts its Web Worker.
IMPORT = re.compile(r"""((?:\bfrom\s*|\bimport\s*\(\s*|^import\s*|\bnew\s+URL\s*\(\s*)['"])(\./[\w./-]+\.js)(?:\?v=[0-9a-f]+)?(['"])""", re.M)


def stamp_module_text(text: str, here: Path) -> str:
    def replace(match: re.Match) -> str:
        target = (here.parent / match.group(2)).resolve()
        if not target.is_file():
            return match.group(0)
        return f"{match.group(1)}{match.group(2)}?v={fingerprint(target)}{match.group(3)}"
    return IMPORT.sub(replace, text)


def module_order() -> list[Path]:
    order: list[Path] = []
    seen: set[Path] = set()

    def visit(path: Path, stack: tuple[Path, ...] = ()) -> None:
        if path in seen:
            return
        if path in stack:
            raise SystemExit(f"import cycle through {path.name}")
        for match in IMPORT.finditer(path.read_text(encoding="utf-8")):
            dep = (path.parent / match.group(2)).resolve()
            if dep.is_file():
                visit(dep, stack + (path,))
        seen.add(path)
        order.append(path)

    for path in sorted(MODULE_DIR.glob("*.js")):
        visit(path.resolve())
    return order


def stale_modules() -> list[str]:
    return [p.name for p in module_order() if stamp_module_text(p.read_text(encoding="utf-8"), p) != p.read_text(encoding="utf-8")]


def stamp_modules() -> int:
    changed = 0
    for path in module_order():
        text = path.read_text(encoding="utf-8")
        new = stamp_module_text(text, path)
        if new != text:
            path.write_text(new, encoding="utf-8")
            changed += 1
    return changed


def stamp(html: str) -> str:
    def replace(match: re.Match) -> str:
        asset = DOCS / match.group(2)
        if match.group(2) in UNSTAMPED:
            return f"{match.group(1)}{match.group(2)}{match.group(3)}"
        if not asset.is_file():
            return match.group(0)
        return f"{match.group(1)}{match.group(2)}?v={fingerprint(asset)}{match.group(3)}"
    return PATTERN.sub(replace, html)


def main() -> int:
    print(f"stamped {stamp_modules()} studio module(s)")
    # Studio 2.0 is generated from the Studio page, before the pages are stamped.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import build_studio2
    build_studio2.main([])
    changed = 0
    for page in sorted(DOCS.glob("*.html")):
        text = page.read_text(encoding="utf-8")
        new = stamp(text)
        if new != text:
            page.write_text(new, encoding="utf-8")
            changed += 1
    print(f"stamped {changed} page(s)")
    # V2 pages live in docs/v2 and carry the same kind of fingerprints.
    import build_v2
    build_v2.main([])
    # The installable-app service worker lists fingerprinted URLs, so rebuild it last.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import build_app
    return build_app.main([])


if __name__ == "__main__":
    sys.exit(main())
