"""The installable app: manifest, icons, service worker freshness and safety rules."""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"


def manifest() -> dict:
    return json.loads((DOCS / "manifest.webmanifest").read_text(encoding="utf-8"))


def test_manifest_is_complete_and_scoped():
    m = manifest()
    for key in ("id", "name", "short_name", "start_url", "scope", "display", "theme_color", "background_color", "icons"):
        assert m.get(key), key
    assert m["display"] == "standalone"
    assert m["scope"] == "./" and m["start_url"].startswith("./"), "app must stay inside the site"
    assert (DOCS / m["start_url"][2:].split("?")[0]).is_file()
    assert m["theme_color"].lower() == "#7b1638"


def test_manifest_icons_exist_with_declared_sizes():
    m = manifest()
    purposes = set()
    for icon in m["icons"] + [i for s in m.get("shortcuts", []) for i in s.get("icons", [])]:
        path = DOCS / icon["src"]
        assert path.is_file(), icon["src"]
        purposes.add(icon.get("purpose", "any"))
        if path.suffix == ".png":
            w, h = Image.open(path).size
            assert icon["sizes"] == f"{w}x{h}", (icon["src"], icon["sizes"], (w, h))
    assert {"any", "maskable"} <= purposes
    for shot in m.get("screenshots", []):
        w, h = Image.open(DOCS / shot["src"]).size
        assert shot["sizes"] == f"{w}x{h}"


def test_every_page_links_manifest_and_install_script():
    for page in sorted(DOCS.glob("*.html")):
        if page.name == "offline.html":
            continue
        text = page.read_text(encoding="utf-8")
        if 'http-equiv="refresh"' in text and "<title>" not in text:
            continue  # bare redirect stub
        assert 'rel="manifest" href="manifest.webmanifest"' in text, page.name
        assert re.search(r'src="assets/pwa\.js\?v=[0-9a-f]{10}" defer', text), page.name


def test_service_worker_is_current():
    out = subprocess.run([sys.executable, str(ROOT / "scripts" / "build_app.py"), "--check"], capture_output=True, text=True)
    assert out.returncode == 0, out.stdout + out.stderr


def test_service_worker_only_caches_own_get_requests():
    sw = (DOCS / "sw.js").read_text(encoding="utf-8")
    assert "if (request.method !== 'GET') return false;" in sw
    assert "if (url.origin !== self.location.origin) return false;" in sw
    assert "response.type !== 'basic'" in sw and "no-store" in sw
    assert "pageKey(url)" in sw, "pages must be stored without their query string"
    assert not re.search(r"https?://", sw.split("const PRECACHE")[1]), "precache must hold only this site's files"
    assert "importScripts" not in sw and "eval(" not in sw


def test_precache_lists_only_existing_files_and_the_offline_shell():
    sw = (DOCS / "sw.js").read_text(encoding="utf-8")
    urls = json.loads(re.search(r"const PRECACHE = (\[.*?\]);", sw, re.S).group(1))
    for u in urls:
        assert (DOCS / u.split("?")[0]).is_file(), u
    for need in ("bionuclei-studio.html", "offline.html", "assets/showcase/sample_bbbc039.tif", "manifest.webmanifest"):
        assert need in urls, need
    assert any(u.startswith("assets/studio/app.js?v=") for u in urls)
    assert sum((DOCS / u.split("?")[0]).stat().st_size for u in urls) < 5_000_000, "offline shell should stay small"


def test_install_script_has_no_network_calls_or_tracking():
    js = (DOCS / "assets" / "pwa.js").read_text(encoding="utf-8")
    for bad in ("fetch(", "XMLHttpRequest", "sendBeacon", "http://", "https://", "localStorage", "document.cookie"):
        assert bad not in js, bad
