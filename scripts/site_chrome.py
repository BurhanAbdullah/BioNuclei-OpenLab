"""Write one navigation bar and one footer into every content page of the site.

The site is static HTML on GitHub Pages. Each content page used to carry its own copy of
the navigation, and docs/assets/site.js then rewrote it in the browser. This script keeps a
single template here instead, marks the current page, and adds a skip link. Run it after
adding or renaming a page, then run scripts/stamp_assets.py. tests/test_site_chrome.py
checks that every page matches.

    python scripts/site_chrome.py          # rewrite pages
    python scripts/site_chrome.py --check  # exit 1 if any page differs
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs"
REPO = "https://github.com/BurhanAbdullah/BioNuclei-OpenLab"

# Menus: (label, [(href, title, description)]). The current page is marked from these.
MENUS = [
    ("Platform", [
        ("bionuclei.html", "Overview", "What BioNuclei does and how"),
        ("bionuclei-studio.html", "Image Studio", "Studio 1.x: analyse images in your browser"),
        ("bionuclei-studio2.html", "Studio 2.0", "Ask in words, approve the plan"),
        ("studio2-guide.html", "Assistant guide", "Set up and use the Studio 2.0 assistant"),
        ("bionuclei-lab.html", "Lab", "Trained nuclei model on the server"),
        ("bionuclei-analysis.html", "Analyses", "Every measurement"),
        ("bionuclei-formats.html", "Formats", "TIFF, ND2, CZI, LIF, OME-Zarr"),
        ("microscope-integration.html", "Microscopes", "Exporting from your system"),
        ("bionuclei-use.html", "How to use", "From image to report"),
    ]),
    ("Ecosystem", [
        ("biomcp.html", "BioImagingMCP", "MCP server: AI assistants run scientific software"),
        ("biofm.html", "BioFM", "Foundation model plans"),
        ("biowf.html", "BioWF", "Reproducible workflows"),
        ("bioskills.html", "BioSkills", "Packaged analysis skills"),
    ]),
]
LINKS = [("gallery.html", "Gallery"), ("team.html", "People")]
# Pages that belong to a menu without being listed in it.
EXTRA = {"dataset-bbbc038.html": "Evidence", "dataset-bbbc039.html": "Evidence", "dataset-s-biad634.html": "Evidence",
         "dataset-s-bsst265.html": "Evidence", "e5-status.html": "Evidence", "products.html": "Platform",
         "bionuclei-demo.html": "Platform", "community.html": None}

GITHUB_ICON = ('<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 '
               '3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13'
               '-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 '
               '0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 '
               '2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 '
               '1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>')


def nav_html(page: str) -> str:
    def cur(href: str) -> str:
        return ' aria-current="page"' if href == page else ""
    groups = []
    for label, items in MENUS:
        here = any(h == page for h, _, _ in items) or EXTRA.get(page) == label
        links = "".join(f'<a href="{h}"{cur(h)}>{t}<small>{d}</small></a>' for h, t, d in items)
        groups.append(f'<div class="nav-group{" current" if here else ""}"><button class="nav-group-label" type="button" '
                      f'aria-expanded="false">{label}</button><div class="nav-submenu">{links}</div></div>')
    plain = "".join(f'<a href="{h}"{cur(h)}>{t}</a>' for h, t in LINKS)
    return (f'<a class="skip-link" href="#main">Skip to content</a>'
            f'<nav class="site-nav" aria-label="Primary"><div class="wrap nav-inner">'
            f'<a class="brand" href="index.html"><img src="assets/logo-mark.svg" class="mark" alt="" width="30" height="30"><span>BioNuclei</span></a>'
            f'<div class="nav-links">{"".join(groups)}{plain}</div>'
            f'<div class="nav-cta"><a class="nav-github" href="{REPO}" aria-label="BioNuclei on GitHub">{GITHUB_ICON}<span>GitHub</span></a>'
            f'<button class="nav-install" type="button" data-install-app hidden>Install app</button>'
            f'<a class="btn primary small" href="bionuclei-studio.html">Open Studio</a>'
            f'<button class="nav-toggle" type="button" aria-expanded="false" aria-label="Open navigation">Menu</button></div>'
            f'</div></nav>')


FOOTER = (
    '<footer class="site-footer"><div class="wrap"><div class="foot-grid">'
    '<div><a class="foot-brand" href="index.html"><img src="assets/logo-mark.svg" alt="" width="28" height="28"><span>BioNuclei</span></a>'
    '<p>Open software for fluorescence microscopy. Built by Burhan Abdullah.</p></div>'
    '<div><h3>Use</h3><a href="bionuclei-studio.html">Image Studio</a><a href="bionuclei-studio2.html">Studio 2.0</a><a href="bionuclei-lab.html">Lab</a>'
    '<a href="bionuclei-analysis.html">Analyses</a><a href="bionuclei-formats.html">Formats</a><a href="bionuclei-use.html">How to use</a><a href="studio2-guide.html">Assistant guide</a></div>'
    '<div><h3>Research</h3><a href="results.html">Results</a><a href="research.html">Research record</a>'
    '<a href="datasets.html">Datasets</a><a href="bionuclei-science.html">Model and data</a><a href="architecture.html">Architecture</a></div>'
    '<div><h3>Project</h3><a href="gallery.html">Gallery</a><a href="team.html">People</a>'
    '<a href="community.html">Community</a><a href="biomcp.html">Ecosystem</a></div>'
    f'<div><h3>Code</h3><a href="{REPO}">GitHub repository</a><a href="{REPO}/blob/main/docs/LIMITATIONS.md">Limitations</a>'
    f'<a href="{REPO}/blob/main/SECURITY.md">Security</a><a href="{REPO}/blob/main/docs/LICENSES_AND_THIRD_PARTY.md">Licences</a></div>'
    '</div><div class="foot-bottom"><span>&copy; <span data-year>2026</span> Burhan Abdullah. Open source.</span>'
    '<span>Research software. Not for clinical diagnosis.</span></div></div></footer>'
)

NAV_RE = re.compile(r'(?:<a class="skip-link"[^>]*>[^<]*</a>)?\s*<nav class="site-nav".*?</nav>', re.S)
FOOT_RE = re.compile(r'<footer class="site-footer".*?</footer>', re.S)


def pages() -> list[Path]:
    return sorted(p for p in DOCS.glob("*.html") if 'class="site-nav"' in p.read_text(encoding="utf-8"))


def render(path: Path) -> str:
    html = path.read_text(encoding="utf-8")
    html = NAV_RE.sub(lambda m: nav_html(path.name), html, count=1)
    html = FOOT_RE.sub(lambda m: FOOTER, html, count=1)
    # The skip link needs a target.
    if 'id="main"' not in html:
        html = re.sub(r"<main(?![^>]*\bid=)", '<main id="main"', html, count=1)
    return html


def main(argv: list[str]) -> int:
    check = "--check" in argv
    stale = []
    for path in pages():
        new = render(path)
        if new != path.read_text(encoding="utf-8"):
            stale.append(path.name)
            if not check:
                path.write_text(new, encoding="utf-8")
    if check and stale:
        print("Pages out of step with scripts/site_chrome.py:", ", ".join(stale))
        return 1
    print(("checked" if check else "wrote"), len(pages()), "pages", ("" if not stale else f"({len(stale)} changed)"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
