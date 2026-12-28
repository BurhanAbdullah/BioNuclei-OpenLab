"""Every content page carries the same navigation and footer, written by scripts/site_chrome.py."""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"


def test_pages_match_the_shared_navigation_and_footer() -> None:
    done = subprocess.run([sys.executable, str(ROOT / "scripts" / "site_chrome.py"), "--check"], capture_output=True, text=True)
    assert done.returncode == 0, done.stdout + done.stderr


def test_every_content_page_marks_itself_once_and_links_resolve() -> None:
    pages = [p for p in DOCS.glob("*.html") if 'class="site-nav"' in p.read_text(encoding="utf-8")]
    assert len(pages) >= 25
    names = {p.name for p in DOCS.glob("*.html")}
    for page in pages:
        html = page.read_text(encoding="utf-8")
        nav = re.search(r'<nav class="site-nav".*?</nav>', html, re.S).group(0)
        assert nav.count('aria-current="page"') <= 1, page.name
        assert 'href="#main"' in html and 'id="main"' in html, f"{page.name} needs a skip link and a main landmark"
        for href in re.findall(r'href="([^"#:]+\.html)"', nav + re.search(r'<footer class="site-footer".*?</footer>', html, re.S).group(0)):
            assert href in names, f"{page.name} links to missing {href}"


def test_the_site_script_no_longer_rewrites_pages() -> None:
    js = (DOCS / "assets" / "site.js").read_text(encoding="utf-8")
    for removed in ("innerHTML", "head>style", "eyepiece", "addSection"):
        assert removed not in js, f"site.js must not {removed}: page content belongs in the HTML"


def test_homepage_shows_real_benchmark_output_with_its_source() -> None:
    html = (DOCS / "index.html").read_text(encoding="utf-8")
    for src in ("showcase_truth.webp", "showcase_prediction.webp", "showcase_raw.webp"):
        assert f"assets/showcase/{src}" in html
    assert "public domain (CC0)" in html and "not because it is the best" in html
    # Both benchmarks, including the weaker independent one.
    for number in ("0.970", "0.873", "0.753", "0.550"):
        assert number in html


def test_homepage_passes_the_deploy_time_website_check() -> None:
    """The Pages deploy runs scripts/check_website.py on the published homepage. Run its list here."""
    import importlib.util

    spec = importlib.util.spec_from_file_location("check_website", ROOT / "scripts" / "check_website.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    html = (DOCS / "index.html").read_text(encoding="utf-8")
    assert re.search(r"<title[^>]*>[^<]*BioNuclei", html)
    missing = [item for item in module.REQUIRED_HOMEPAGE_CONTENT if item not in html]
    assert not missing, missing


def test_how_it_works_recordings_are_real_files_with_posters_and_captions() -> None:
    """Recordings exist, stay small, never autoplay, and each has a poster and a caption."""
    pages = {"index.html": 4, "bionuclei.html": 4, "bionuclei-lab.html": 1, "studio2-guide.html": 5}
    # Short clips stay under 2 MB. The one full walkthrough (about six minutes of interface text) may
    # be up to 10 MB, approved by the maintainer on 28 December 2026; it never preloads.
    long_ok = {"assets/video/studio-walkthrough.mp4": 10_000_000}
    for page, expected in pages.items():
        html = (DOCS / page).read_text(encoding="utf-8")
        videos = re.findall(r"<video[^>]*>.*?</video>", html, re.S)
        assert len(videos) == expected, page
        for tag in videos:
            assert "autoplay" not in tag and "controls" in tag and "muted" in tag, page
            poster = re.search(r'poster="([^"]+)"', tag).group(1)
            source = re.search(r'<source src="([^"]+)" type="video/mp4"', tag).group(1)
            described = re.search(r'aria-describedby="([^"]+)"', tag).group(1)
            assert (DOCS / poster).stat().st_size < 300_000, poster
            assert (DOCS / source).stat().st_size < long_ok.get(source, 2_000_000), source
            if source in long_ok:
                assert 'preload="none"' in tag, source
            assert f'id="{described}"' in html, f"{page}: caption {described} missing"


def test_every_library_image_has_a_recorded_source_and_licence() -> None:
    """Real microscopy images only, each with source, licence and display changes recorded."""
    import json as _json

    lib = DOCS / "assets" / "library"
    records = {r["file"]: r for r in _json.loads((lib / "library.json").read_text(encoding="utf-8"))}
    attribution = (lib / "ATTRIBUTION.md").read_text(encoding="utf-8")
    files = {p.name for p in lib.glob("*.webp")}
    assert files and files == set(records), "every image needs a library.json record and vice versa"
    for name, r in records.items():
        for key in ("dataset", "image_id", "source_png_sha256", "licence", "source", "display_processing", "description"):
            assert r.get(key), f"{name}: {key} missing"
        assert re.fullmatch(r"[0-9a-f]{64}", r["source_png_sha256"]), name
        assert r["dataset"].split()[0].rstrip("v1") in attribution or "BBBC038" in attribution
    for page in DOCS.glob("*.html"):
        for src in re.findall(r'src="assets/library/([^"]+)"', page.read_text(encoding="utf-8")):
            assert src in records, f"{page.name} shows {src}, which has no provenance record"


def test_sitemap_lists_only_pages_that_exist() -> None:
    base = "https://burhanabdullah.github.io/BioNuclei-OpenLab/"
    urls = re.findall(r"<loc>([^<]+)</loc>", (DOCS / "sitemap.xml").read_text(encoding="utf-8"))
    missing = [u for u in urls if not (DOCS / (u.removeprefix(base) or "index.html")).is_file()]
    assert not missing, missing
    assert {base + p for p in ("bionuclei-studio.html", "bionuclei-studio2.html", "studio2-guide.html", "bionuclei-lab.html")} <= set(urls)


def test_try_it_page_shows_one_real_run_with_its_files() -> None:
    """No made-up numbers: the page, the example files and the retained record agree."""
    import csv
    import json as _json

    run = DOCS / "examples" / "bionuclei-output"
    html = (DOCS / "bionuclei-demo.html").read_text(encoding="utf-8")
    record = _json.loads((DOCS / "assets" / "showcase" / "showcase.json").read_text(encoding="utf-8"))["image"]
    found = _json.loads((run / "results.json").read_text(encoding="utf-8"))["n_instances"]
    with open(run / "measurements.csv", encoding="utf-8", newline="") as handle:
        rows = len(list(csv.DictReader(handle)))
    assert found == rows == record["n_pred"]
    assert f'<b id="instances">{found}</b>' in html and f'<b>{record["n_true"]}</b>' in html
    for name in ("segmentation_mask.tif", "overlay.tif", "measurements.csv", "results.json", "provenance.json"):
        assert (run / name).is_file() and f'href="examples/bionuclei-output/{name}"' in html
    script = (DOCS / "assets" / "page-demo.js").read_text(encoding="utf-8")
    assert "illustration" not in html.lower() and "instances:42" not in script
