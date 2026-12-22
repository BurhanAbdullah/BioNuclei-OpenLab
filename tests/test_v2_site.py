"""The V2 preview: generated, linked correctly, secure, honest about status, and separate from production."""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS, V2 = ROOT / "docs", ROOT / "docs" / "v2"
PAGES = sorted(V2.glob("*.html"))
REPO = "https://github.com/BurhanAbdullah/BioNuclei-OpenLab/blob/main/"


def text(p):
    return p.read_text(encoding="utf-8")


def test_pages_are_generated_and_current():
    done = subprocess.run([sys.executable, str(ROOT / "scripts" / "build_v2.py"), "--check"], capture_output=True, text=True)
    assert done.returncode == 0, done.stdout
    assert {p.name for p in PAGES} == {p.name for p in (ROOT / "site_v2" / "pages").glob("*.html")}


def test_every_local_link_file_and_anchor_exists():
    broken = []
    for page in PAGES:
        for url in re.findall(r'(?:href|src|poster)="([^"]+)"', text(page)):
            if url.startswith(REPO) and not (ROOT / url.removeprefix(REPO).split("#")[0]).exists():
                broken.append((page.name, url))
            if re.match(r"https?:|data:", url):
                continue
            path, _, anchor = url.partition("#")
            target = (V2 / path.split("?")[0]).resolve() if path else page
            if not target.is_file():
                broken.append((page.name, url))
            elif anchor and target.suffix == ".html" and f'id="{anchor}"' not in text(target):
                broken.append((page.name, url))
    assert not broken, broken


def test_policy_is_strict_and_only_studio2_reaches_this_computer():
    for page in PAGES:
        csp = re.search(r'Content-Security-Policy" content="([^"]+)"', text(page)).group(1)
        assert "script-src 'self';" in csp and "connect-src 'self';" in csp and "object-src 'none'" in csp, page.name
        assert not re.search(r"<script(?![^>]*\bsrc=)", text(page)) and not re.search(r"\son[a-z]+\s*=\s*[\"']", text(page)), page.name
        assert "fonts.googleapis" not in text(page) and "127.0.0.1:47615" not in csp


def test_preview_is_marked_and_production_does_not_point_to_it():
    for page in PAGES:
        assert 'name="robots" content="noindex"' in text(page) and "Preview of the new website" in text(page), page.name
    linked = [p.name for p in DOCS.glob("*.html") if re.search(r'(?:href|src)="(?:\./)?(?:v2/|assets/v2/)', text(p))]
    assert not linked, f"production pages must not link to the preview: {linked}"
    assert "/v2/" not in text(DOCS / "sitemap.xml")


def test_claims_stay_within_the_evidence():
    everything = " ".join(re.sub(r"<[^>]+>", " ", text(p)) for p in PAGES).lower()
    for word in ("state of the art", "state-of-the-art", "world-class", "best-in-class", "revolutionary", "clinically"):
        assert word not in everything, word
    assert "not for clinical diagnosis" in everything
    temporal = text(V2 / "temporal.html")
    for kind in ("Live frame analysis", "Continuous acquisition"):
        assert re.search(kind + r".*?is-plan", temporal, re.S), f"{kind} must be marked Planned"
    assert "not microscopy data" in temporal and "Experimental" in text(V2 / "track.html")


def test_videos_have_posters_captions_and_stay_small():
    for page in PAGES:
        for tag in re.findall(r"<video.*?</video>", text(page), re.S):
            assert "autoplay" not in tag and "muted" in tag and "controls" in tag and 'kind="captions"' in tag, page.name
            for attr, limit in (('poster="([^"]+)"', 300_000), ('<source src="([^"]+)"', 2_000_000)):
                assert ((V2 / re.search(attr, tag).group(1)).resolve()).stat().st_size < limit
