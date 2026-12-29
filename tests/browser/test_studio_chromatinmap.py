"""ChromatinMap in Studio's Chromatin panel, in a real browser, on the BBBC039 sample."""
from __future__ import annotations

import csv
import io
import json

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_chromatinmap_on_the_sample(server, browser, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_sample(p)
        p.click("#studioSteps a[href='#morphCard']"); p.click("#morphRun")
        p.wait_for_function("(window.BioNucleiStudio.objects?.count || 0) > 100", timeout=60000)
        n = p.evaluate("new Set(window.BioNucleiStudio.objects.labels).size - 1")
        p.click("#studioSteps a[href='#chromatinCard']")
        p.click("#cmBox summary")
        p.click("#cmRun")
        p.wait_for_function("!document.getElementById('cmOut').hidden", timeout=60000)
        assert p.locator("#cmTable tbody tr").count() == 4
        assert p.locator("#cmChart svg .cm-line").count() == 1
        assert "Dominant scale" in p.inner_text("#cmDominant")
        # A map is drawn, with its legend; the selected nucleus shows its own values.
        p.select_option("#cmMap", "band:4")
        assert p.is_visible("#cmLegend")
        first = p.evaluate("window.BioNucleiStudio.chromatinMapTool.result.nuclei[0].object_id")
        p.evaluate(f"window.BioNucleiStudio.nucleiTool.select({first})")
        p.wait_for_function(f"document.getElementById('cmPick').textContent.startsWith('Nucleus {first}:')")
        rows = list(csv.DictReader(io.StringIO(saved(p, "#cmCsv"))))
        assert len(rows) == n and "band_energy_s8" in rows[0] and "glcm_contrast_s2" in rows[0] and "dominant_scale_px" in rows[0]
        rec = json.loads(saved(p, "#cmJson"))
        assert rec["status"] == "Experimental" and "not by themselves" in rec["interpretation"].lower()
        assert rec["scales_px"] == [1, 2, 4, 8] and len(rec["nuclei"]) == n and rec["image"]["sha256"]
        # Re-outlining marks the profile as stale and removes the map.
        p.click("#studioSteps a[href='#morphCard']"); p.click("#morphRun")
        p.click("#studioSteps a[href='#chromatinCard']")
        p.wait_for_function("!document.getElementById('cmStale').hidden", timeout=60000)
        assert p.input_value("#cmMap") == ""
        assert not errors, errors
    finally:
        ctx.close()
