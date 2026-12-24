"""Studio's tools are grouped as the lab asked (24 December 2026): Processing, Analysis, Tracking,
Visualisation. Every tool is in exactly one group, on both Studio pages."""
from __future__ import annotations

import re
from pathlib import Path

import pytest

DOCS = Path(__file__).resolve().parents[1] / "docs"
GROUPS = ["Processing", "Analysis", "Tracking", "Visualisation"]
EXPECTED = {
    "Processing": ["open", "inspect", "process"],
    "Analysis": ["regions", "morph", "foci", "chromatin", "organelles", "phenotype", "spatial", "batch", "assistant"],
    "Tracking": ["tracking", "molecules"],
    "Visualisation": ["channels", "view3d", "export", "viewer"],  # the 2-D viewer link is hidden in some layouts, so it comes last
}


def groups(page):
    html = (DOCS / page).read_text()
    nav = html[html.index('<nav id="studioSteps"'):html.index("</nav>", html.index('<nav id="studioSteps"'))]
    out = {}
    for name, body in re.findall(r'<p class="st-group">([^<]+)</p>\s*<ul>(.*?)</ul>', nav, re.S):
        out[name] = re.findall(r'<li data-step="([a-z0-9]+)"', body)
    return out


@pytest.mark.parametrize("page, extra", [("bionuclei-studio.html", []), ("bionuclei-studio2.html", ["runtime"])])
def test_four_groups_hold_every_tool_once(page, extra):
    g = groups(page)
    assert list(g) == GROUPS
    want = {k: v + (extra if k == "Analysis" else []) for k, v in EXPECTED.items()}
    assert g == want
    steps = [s for v in g.values() for s in v]
    assert len(steps) == len(set(steps))
