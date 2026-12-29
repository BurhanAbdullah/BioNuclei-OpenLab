"""Ripley's K and L in Studio's Spatial panel, in a real browser, on the BBBC039 sample."""
from __future__ import annotations

import json

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_ripley_on_the_sample(server, browser, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_sample(p)
        p.click("#studioSteps a[href='#morphCard']"); p.click("#morphRun")
        p.wait_for_function("(window.BioNucleiStudio.objects?.count || 0) > 100", timeout=60000)
        n = p.evaluate("window.BioNucleiStudio.nucleiTool.result.rows.length")
        p.click("#studioSteps a[href='#spatialCard']")
        p.click("#rkBox summary")
        p.select_option("#rkSims", "19")
        p.click("#rkRun")
        p.wait_for_function("!document.getElementById('rkOut').hidden", timeout=60000)
        text = p.inner_text("#rkOut")
        assert "global test p =" in text and "19 random patterns" in text
        assert p.locator("#rkOut svg.rk-chart path.rk-obs").count() == 1
        record = json.loads(saved(p, "#rkJson"))
        assert record["n"] == n and record["sims"] == 19 and len(record["radii"]) == 40
        assert 0 < record["p_global"] <= 1 and record["kind"] == "Ripley's K and L" and record["status"] == "Experimental"
        w, h = record["image"]["width_px"], record["image"]["height_px"]
        assert record["radii"][-1] == pytest.approx(min(w, h) / 4 * (record["image"]["pixel_size"] or 1), rel=1e-9)
        curve = saved(p, "#rkCsv").strip().splitlines()
        assert curve[0].startswith("r_") and len(curve) == 41
        # A long run can be stopped. The run yields to the page every 40 ms, so a click right after starting is seen.
        p.select_option("#rkSims", "999")
        stopped = p.evaluate("""async () => { const t = Date.now(), run = window.BioNucleiStudio.ripleyTool.run();
            document.getElementById('rkStop').click(); const r = await run; return { r, ms: Date.now() - t }; }""")
        assert stopped["r"] is None and p.inner_text("#rkSay") == "Stopped."
        assert p.is_enabled("#rkRun")
        assert not errors, errors
    finally:
        ctx.close()
