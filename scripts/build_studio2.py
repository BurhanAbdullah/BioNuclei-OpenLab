#!/usr/bin/env python3
"""Build docs/bionuclei-studio2.html from docs/bionuclei-studio.html.

Studio 2.0 is the same workstation with the local runtime panel added, so it is
generated, not copied by hand: the two pages cannot drift apart. The only other
differences are the title, the brand, the version selector state, the rail entry
for the runtime and a Content-Security-Policy that also allows the runtime on
this computer (127.0.0.1:47615). Run after editing the Studio page; stamp_assets.py
runs it too, and a test checks the file is up to date.
"""
from __future__ import annotations

import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs"
SOURCE = DOCS / "bionuclei-studio.html"
TARGET = DOCS / "bionuclei-studio2.html"
RUNTIME = "http://127.0.0.1:47615 http://localhost:47615"

ASSISTANT_CARD = '''
    <section class="ws-card" id="assistantCard" aria-labelledby="asTitle">
      <p class="ws-label">Studio 2.0 · Assistant</p>
      <h2 id="asTitle">Ask in your own words</h2>
      <p class="st-status-line"><span class="ws-badge st-tested">Tested</span> <span class="ws-muted">Nothing to install. Nothing is computed until you say so. The right plan for 47 of 48 requests written in advance.</span></p>
      <details class="st-meaning"><summary>How it works</summary><p>Fixed rules turn your words into Studio steps. It is not a language model, so it understands a limited set of requests and tells you when it does not. The steps press the same controls you can press yourself, in this page. Only the trained model uploads anything: one plane, after you approve it by name. Tested means that it does what it says. The tools it runs keep their own status, and most are Experimental.</p></details>
      <div id="assistantMount"><p class="ws-muted">Loading the assistant.</p></div>
    </section>
'''

RUNTIME_CARD = '''
    <section class="ws-card" id="runtimeCard" aria-labelledby="rtTitle">
      <p class="ws-label">Studio 2.0 · Local runtime</p>
      <h2 id="rtTitle">Trained model on your computer</h2>
      <p class="st-status-line"><span class="ws-badge is-plane st-exp">Experimental</span> <span class="ws-muted">Optional. A small program runs BioImagingMCP and the trained model here, so nothing is uploaded.</span></p>
      <div id="runtimeMount"><p class="ws-muted">Loading the runtime panel.</p></div>
    </section>
'''


def build(text: str) -> str:
    def swap(old: str, new: str, count: int = 1) -> None:
        nonlocal text
        if text.count(old) != count:
            raise SystemExit(f"build_studio2: expected {count} of {old[:60]!r} in the Studio page, found {text.count(old)}")
        text = text.replace(old, new)

    swap("<title>Image Studio | BioNuclei</title>", "<title>Image Studio 2.0 | BioNuclei</title>")
    swap("connect-src 'self' https://bionuclei-community-analyzer.onrender.com;",
         f"connect-src 'self' https://bionuclei-community-analyzer.onrender.com {RUNTIME};")
    swap('data-check-updates="studio"', 'data-check-updates="studio2"')
    swap("<span>BioNuclei <b>Studio</b></span>", "<span>BioNuclei <b>Studio 2.0</b></span>")
    swap('<a href="bionuclei-studio.html" aria-current="page" title="Studio 1.x', '<a href="bionuclei-studio.html" title="Studio 1.x')
    swap('<a href="bionuclei-studio2.html" title="Studio 2.0:', '<a href="bionuclei-studio2.html" aria-current="page" title="Studio 2.0:')
    swap('<a href="bionuclei-studio.html" aria-current="page">Image Studio</a>',
         '<a href="bionuclei-studio.html">Image Studio</a>\n    <a href="bionuclei-studio2.html" aria-current="page">Studio 2.0</a>')
    swap('<a class="st-version is-current" href="bionuclei-studio.html" aria-current="page">',
         '<a class="st-version" href="bionuclei-studio.html">')
    swap('<a class="st-version" href="bionuclei-studio2.html">',
         '<a class="st-version is-current" href="bionuclei-studio2.html" aria-current="page">')
    start = text.index('<li data-step="assistant"')
    end = text.index("</li>", start) + len("</li>")
    text = text[:start] + ('<li data-step="assistant"><a href="#assistantCard" title="Ask in words, approve the plan, read a summary">'
                           '<svg class="st-ic"><use href="#i-assistant"/></svg><span>Assistant</span></a></li>\n        '
                           '<li data-step="runtime"><a href="#runtimeCard" title="Local runtime, BioImagingMCP tools and approved runs">'
                           '<svg class="st-ic"><use href="#i-device"/></svg><span>Runtime</span></a></li>') + text[end:]
    swap('    <div id="studioWork" hidden>', ASSISTANT_CARD.lstrip("\n") + RUNTIME_CARD.lstrip("\n") + '\n    <div id="studioWork" hidden>')
    swap('<script type="module" src="assets/studio/app.js',
         '<script type="module" src="assets/studio2/assistant-ui.js"></script>\n<script type="module" src="assets/studio2/runtime-ui.js"></script>\n<script type="module" src="assets/studio/app.js')
    text = renumber_steps(text)
    return "<!-- Generated by scripts/build_studio2.py from bionuclei-studio.html. Edit that page, not this one. -->\n" + text


def renumber_steps(text: str) -> str:
    """Write each tool card's "Step N ·" label from the card's place in the tool bar, counting only tools
    that have a link (Studio 1.x shows the assistant as a placeholder without one)."""
    import re
    start = text.index('<nav id="studioSteps"')
    nav = text[start:text.index("</nav>", start)]
    order = re.findall(r'<a href="#([A-Za-z0-9]+)"', nav)
    for k, card in enumerate(order, 1):
        for m in list(re.finditer(rf'id="{card}"', text)):
            seg = text[m.end():m.end() + 600]
            nxt = [seg.find(f'id="{other}"') for other in order if other != card]
            seg = seg[:min([i for i in nxt if i >= 0], default=len(seg))]  # only this card's own label
            mm = re.search(r"Step (\d+) ·", seg)
            if mm:
                a, b = m.end() + mm.start(), m.end() + mm.end()
                text = text[:a] + f"Step {k} ·" + text[b:]
    return text


def main(argv: list[str]) -> int:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from stamp_assets import stamp  # the same fingerprints the other pages get
    new = stamp(build(SOURCE.read_text(encoding="utf-8")))
    if "--check" in argv:
        return 0 if TARGET.is_file() and TARGET.read_text(encoding="utf-8") == new else 1
    if not TARGET.is_file() or TARGET.read_text(encoding="utf-8") != new:
        TARGET.write_text(new, encoding="utf-8")
        print(f"wrote {TARGET.relative_to(DOCS.parent)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
