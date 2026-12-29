#!/usr/bin/env python3
"""Build the V2 website: site_v2/pages/*.html (content) into docs/v2/*.html (finished pages).

V2 lives in its own folder, with its own styles and scripts in docs/assets/v2/. It never
writes to an existing page, so the production site is unchanged whether or not V2 is there.
Each content file starts with "key: value" lines (title, description, scripts, csp, class) and a
blank line. Every V2 page carries noindex until launch. See docs/WEBSITE_V2.md.

    python scripts/build_v2.py          # write pages
    python scripts/build_v2.py --check  # exit 1 if a page is out of date
"""
from __future__ import annotations

import hashlib
import json
import re
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS, SRC = ROOT / "docs", ROOT / "site_v2" / "pages"
OUT, ASSETS = DOCS / "v2", DOCS / "assets" / "v2"
REPO = "https://github.com/BurhanAbdullah/BioNuclei-OpenLab"
LIVE = False  # set to True at launch: removes noindex and the preview line

NAV = [("studio.html", "Studio"), ("biomcp.html", "BioImagingMCP"), ("ai.html", "AI"), ("temporal.html", "Temporal"),
       ("validation.html", "Validation"), ("demos.html", "Demos"), ("docs.html", "Docs"), ("research.html", "Research")]
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; "
       "font-src 'self'; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'")
IMPORT = re.compile(r"""((?:\bfrom\s*|\bimport\s*\(\s*)['"])(\.{1,2}/[\w./-]+\.js)(?:\?v=[0-9a-f]+)?(['"])""")
LINK = re.compile(r'((?:href|src)=")(\.\./assets/[\w./-]+\.(?:css|js))(?:\?v=[0-9a-f]+)?(")')
TAGS = {"available": ("ok", "Available"), "experimental": ("exp", "Experimental"), "planned": ("plan", "Planned"), "tested": ("ok", "Tested"), "external": ("ext", "External")}


def fp(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:10]


BAD, CURRENT, MODULE = ' class="bad"', ' aria-current="page"', ' type="module"'


def stamped_js(path: Path) -> str:
    return IMPORT.sub(lambda m: f"{m[1]}{m[2]}?v={fp((path.parent / m[2]).resolve())}{m[3]}", path.read_text(encoding="utf-8"))


def track_table() -> str:
    """The tracking scores, read from the retained results file so the page cannot drift from it."""
    data = json.loads((DOCS / "validation" / "nuclei_tracking_synthetic.json").read_text(encoding="utf-8"))
    rows = "".join(
        f'<tr{BAD if s["name"].startswith("Hard") else ""}><th scope="row">{s["name"].removeprefix("Hard: ").capitalize()}</th>'
        f'<td class="num">{s["detection_precision"]:.3f}</td><td class="num">{s["detection_recall"]:.3f}</td><td class="num">{s["link_precision"]:.3f}</td><td class="num">{s["link_recall"]:.3f}</td>'
        f'<td class="num">{s["divisions_correct"]} of {s["divisions_true"]}</td><td class="num">{s["divisions_found"] - s["divisions_correct"]}</td></tr>' for s in data["scenarios"])
    return ('<div class="tw" tabindex="0" role="region" aria-label="Tracking scores on synthetic movies"><table><thead><tr><th scope="col">Synthetic movie</th><th scope="col" class="num">Nuclei precision</th>'
            '<th scope="col" class="num">Nuclei recall</th><th scope="col" class="num">Link precision</th><th scope="col" class="num">Link recall</th><th scope="col" class="num">Divisions found</th>'
            f'<th scope="col" class="num">False divisions</th></tr></thead><tbody>{rows}</tbody></table></div>')


def seconds(name: str) -> int:
    """Length of an MP4 from its movie header, so captions state the real length."""
    b = (DOCS / "assets" / "video" / f"{name}.mp4").read_bytes()
    i = b.index(b"mvhd") + 4
    at, fmt = (i + 20, ">IQ") if b[i] else (i + 12, ">II")
    scale, length = struct.unpack_from(fmt, b, at)
    return round(length / scale)


VIDEOS = [
    ("studio-how-it-works", "Studio 1.x, start to finish", "Open the sample, outline nuclei, filter the table, measure chromatin, count foci in a synthetic stack, turn it in 3-D and export."),
    ("v2-manual-labels", "Correct outlines by hand", "Layers, paint, fill, erase and undo on the public sample image. The measurements follow each stroke."),
    ("v2-assistant", "Ask the assistant", "Ask in words, approve the plan, read the summary, filter the table and count spots. Nothing installed and nothing uploaded."),
    ("studio2-assistant", "The trained model through BioMCP", "Pair the runtime, ask in words, approve the plan and read a summary that names its sources. 131 nuclei."),
    ("lab-how-it-works", "The trained model in the Lab", "One image, 131 nuclei, the table, the report, and then the data is deleted. Recorded on a local copy of the server, which is faster than the public one."),
    ("v2-temporal", "Track nuclei through time", "A synthetic movie: outlines, paths, division candidates and the lineage."),
    ("install-howto", "Install the app", "Add Studio to Windows or Mac from the browser. Browser menus are shown as diagrams."),
]


def video_list() -> str:
    return "\n".join(
        f'<div><figure class="scope"><video controls muted playsinline preload="none" width="1280" height="760" poster="../assets/video/{n}.jpg" aria-describedby="v{i}">'
        f'<source src="../assets/video/{n}.mp4" type="video/mp4"><track kind="captions" src="../assets/video/{n}.en.vtt" srclang="en" label="English"></video></figure>'
        f'<h3>{t}</h3><p id="v{i}">{d} {seconds(n)} seconds.</p></div>' for i, (n, t, d) in enumerate(VIDEOS))


def page(path: Path) -> str:
    head, body = path.read_text(encoding="utf-8").split("\n\n", 1)
    if "@TRACK@" in body:
        body = body.replace("@TRACK@", track_table())
    if "@VIDEOS@" in body:
        body = body.replace("@VIDEOS@", video_list())
    meta = dict(line.split(": ", 1) for line in head.splitlines())
    body = re.sub(r"\{\{(\w+)\}\}", lambda m: '<span class="tag is-{}">{}</span>'.format(*TAGS[m[1]]) if m[1] in TAGS else {"repo": REPO}[m[1]], body)
    name = path.name
    nav = "".join(f'<a href="{h}"{CURRENT if h == name else ""}>{t}</a>' for h, t in NAV)
    scripts = "".join(f'<script{MODULE if s.startswith("m:") else ""} src="../assets/{s.removeprefix("m:")}"></script>\n' for s in meta.get("scripts", "").split())
    preview = "" if LIVE else '<p class="preview">Preview of the new website. <a href="../index.html">Go to the current site</a></p>'
    robots = "" if LIVE else '<meta name="robots" content="noindex">'
    html = f"""<!doctype html>
<!-- Generated by scripts/build_v2.py from site_v2/pages/{name}. Edit that file, not this one. -->
<html lang="en">
<head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="{CSP}"><script src="../assets/frame-guard.js"></script><meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="viewport" content="width=device-width,initial-scale=1">{robots}
<title>{meta["title"]} | BioNuclei</title>
<meta name="description" content="{meta["description"]}">
<link rel="icon" href="../assets/logo-mark.svg" type="image/svg+xml"><link rel="icon" href="../assets/favicon-32.png" type="image/png" sizes="32x32">
<link rel="preload" href="../assets/fonts/red-hat-text-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<script src="../assets/v2/v2.js"></script>
<link rel="stylesheet" href="../assets/v2/v2.css">
</head>
<body class="{meta.get("class", "")}">
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap top-in"><a class="brand" href="index.html"{' aria-current="page"' if name == "index.html" else ""}><img src="../assets/logo-mark.svg" alt="" width="28" height="28">BioNuclei</a>
<button class="menu" type="button" aria-expanded="false" aria-controls="nav">Menu</button>
<nav id="nav" aria-label="Primary">{nav}<a href="{REPO}">GitHub</a></nav>
<div class="top-end"><button class="theme" type="button" data-theme-toggle>Dark</button><a class="btn" href="../bionuclei-studio.html">Open Studio</a></div></div></header>
{preview}<main id="main">
{body.strip()}
</main>
<footer class="foot"><div class="wrap foot-in">
<div><b>BioNuclei</b><p>Open software for fluorescence microscopy. Research use only, not for clinical diagnosis.</p></div>
<div><b>Use</b><a href="../bionuclei-studio.html">Studio 1.x</a><a href="../bionuclei-studio2.html">Studio 2.0</a><a href="../bionuclei-lab.html">Lab</a><a href="track.html">Temporal workspace</a></div>
<div><b>Learn</b><a href="docs.html">Documentation</a><a href="demos.html">Demonstrations</a><a href="validation.html">Validation</a><a href="research.html">Research</a></div>
<div><b>Project</b><a href="{REPO}">GitHub</a><a href="../team.html">People</a><a href="{REPO}/blob/main/docs/LIMITATIONS.md">Limitations</a><a href="{REPO}/blob/main/SECURITY.md">Security</a><a href="{REPO}/blob/main/docs/LICENSES_AND_THIRD_PARTY.md">Licences</a></div>
</div></footer>
{scripts}</body>
</html>
"""
    return LINK.sub(lambda m: f"{m[1]}{m[2]}?v={fp((OUT / m[2]).resolve())}{m[3]}", html)


def main(argv: list[str]) -> int:
    check, stale = "--check" in argv, []

    def put(path: Path, text: str) -> None:
        if not path.is_file() or path.read_text(encoding="utf-8") != text:
            stale.append(path.name)
            if not check:
                path.write_text(text, encoding="utf-8")

    OUT.mkdir(exist_ok=True)
    for _ in range(3):  # scripts import each other, so repeat until the fingerprints settle
        for js in sorted(ASSETS.glob("*.js")):
            put(js, stamped_js(js))
    for src in sorted(SRC.glob("*.html")):
        put(OUT / src.name, page(src))
    if check and stale:
        print("Run python scripts/build_v2.py. Out of date:", ", ".join(stale))
        return 1
    print(f"V2: {len(list(SRC.glob('*.html')))} pages, {len(set(stale))} file(s) {'out of date' if check else 'written'}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
