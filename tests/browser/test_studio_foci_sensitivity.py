"""Foci threshold-sensitivity test in Studio's Foci panel, in a real browser, on the BBBC039 sample."""
from __future__ import annotations

import csv
import io
import json

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_threshold_test_on_the_sample(server, browser, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_sample(p)
        p.click("#studioSteps a[href='#morphCard']"); p.click("#morphRun")
        p.wait_for_function("(window.BioNucleiStudio.objects?.count || 0) > 100", timeout=60000)
        p.click("#studioSteps a[href='#fociCard']")
        p.select_option("#nucSource", "morph")
        p.click("#fociRun")
        p.wait_for_function("window.BioNucleiStudio.fociTool.result?.spots?.length > 0", timeout=60000)
        p.click("#fsBox summary"); p.click("#fsRun")
        p.wait_for_function("!document.getElementById('fsOut').hidden", timeout=60000)
        rows = p.locator("#fsTable tbody tr")
        assert rows.count() == 3
        spots = [int(rows.nth(i).locator("td").nth(2).inner_text()) for i in range(3)]
        assert spots[0] >= spots[1] >= spots[2], spots
        assert spots[1] == p.evaluate("window.BioNucleiStudio.fociTool.result.spots.length")  # yours = the detection on screen
        say = p.inner_text("#fsSay")
        assert "Sensitivity index" in say and "not included" in say
        rec = json.loads(saved(p, "#fsJson"))
        assert rec["kind"] == "Foci threshold sensitivity" and rec["verdict"] in ("stable", "moderate", "sensitive") and len(rec["levels"]) == 3
        assert rec["settings"]["sensitivity"] == 5 and "convention" in rec
        table = list(csv.DictReader(io.StringIO(saved(p, "#fsCsv"))))
        n = p.evaluate("window.BioNucleiStudio.objects.count")
        assert len(table) == n and len(table[0]) == 4
        # A new detection hides the old test.
        p.click("#fociRun"); p.wait_for_function("document.getElementById('fsOut').hidden", timeout=60000)
        assert not errors, errors
    finally:
        ctx.close()
