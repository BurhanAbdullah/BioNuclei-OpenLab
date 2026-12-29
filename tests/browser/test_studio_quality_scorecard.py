"""Quality scorecard in Studio's Inspect step, in a real browser, on the BBBC039 sample."""
from __future__ import annotations

import json

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_scorecard_on_the_sample(server, browser, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_sample(p)
        p.click("#studioSteps a[href='#inspCard']")
        p.wait_for_function("!document.getElementById('qsOut').hidden", timeout=30000)  # runs by itself for this size
        labels = [li.inner_text() for li in p.locator(".qs-list li").all()]
        assert len(labels) == 7 and any("Outlining nuclei" in t for t in labels) and any("Tracking" in t for t in labels)
        assert "outline nuclei to check" in p.text_content("#qsOut")  # nuclei not outlined yet (inside the closed details)
        # After outlining, crowding is measured and the scorecard updates by itself.
        p.click("#studioSteps a[href='#morphCard']"); p.click("#morphRun")
        p.wait_for_function("(window.BioNucleiStudio.objects?.count || 0) > 100", timeout=60000)
        p.wait_for_function("window.BioNucleiStudio.qualityTool.result?.crowding?.nuclei > 100", timeout=30000)
        p.click("#studioSteps a[href='#inspCard']"); p.click("#qsOut details summary")
        rec = json.loads(saved(p, "#qsJson"))
        assert rec["kind"] == "Image quality scorecard" and len(rec["analyses"]) == 7 and rec["channels"][0]["sharpness"] > 1
        assert rec["image"]["sha256"] and "conventions" in rec["note"]
        # Setting the pixel size by hand is a recorded step, and the scorecard follows it.
        p.click("#calBox summary"); p.fill("#calX", "0.325"); p.click("#calApply")
        p.wait_for_function("window.BioNucleiStudio.stack.calibration?.x === 0.325", timeout=30000)
        assert p.evaluate("window.BioNucleiStudio.stack.history.at(-1).operation") == "set_calibration"
        p.wait_for_function("window.BioNucleiStudio.qualityTool.result?.analyses.find(a => a.label === 'Size and shape in µm').verdict === 'ready'", timeout=30000)
        assert not errors, errors
    finally:
        ctx.close()
