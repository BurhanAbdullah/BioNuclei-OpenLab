"""Segmentation review queue in Studio, in a real browser, on the BBBC039 sample."""
from __future__ import annotations

import json

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_review_queue_on_the_sample(server, browser, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_sample(p)
        p.click("#studioSteps a[href='#morphCard']"); p.click("#morphRun")
        p.wait_for_function("(window.BioNucleiStudio.objects?.count || 0) > 100", timeout=60000)
        p.wait_for_function("window.BioNucleiStudio.reviewTool.queue?.items.length > 0", timeout=30000)
        n0 = p.evaluate("window.BioNucleiStudio.nucleiTool.result.rows.length")
        flagged = p.evaluate("window.BioNucleiStudio.reviewTool.queue.items.length")
        assert p.evaluate("window.BioNucleiStudio.reviewTool.refresh().items.length") == flagged  # refresh() rebuilds and returns the same queue
        p.click("#rvBox summary")
        assert f"{flagged} of {n0} nuclei flagged" in p.inner_text("#rvSay")
        # Next selects the first flagged nucleus, zooms in and says why it was flagged.
        p.click("#rvNext")
        first = p.evaluate("window.BioNucleiStudio.reviewTool.queue.items[0].object_id")
        assert p.evaluate("window.BioNucleiStudio.labelLayer.state.selected") == first
        assert p.evaluate("window.BioNucleiStudio.scale") >= 1
        assert p.inner_text("#rvWhat").startswith(f"Nucleus {first}")
        # Looks right marks it and moves on.
        p.click("#rvOk")
        assert p.evaluate("window.BioNucleiStudio.reviewTool.reviewed.size") == 1
        second = p.evaluate("window.BioNucleiStudio.labelLayer.state.selected")
        assert second != first
        # Delete the second one with the existing tool: the before/after figures follow.
        p.click("#morphDelete")
        p.wait_for_function(f"window.BioNucleiStudio.nucleiTool.result.rows.length === {n0 - 1}", timeout=30000)
        rec = json.loads(saved(p, "#rvJson"))
        assert rec["before"]["nuclei"] == n0 and rec["after"]["nuclei"] == n0 - 1 and rec["after"]["hand_edits"] == 1
        assert [m["object_id"] for m in rec["marked_right"]] == [first] and rec["status"] == "Experimental"
        assert "Hand edits" in p.inner_text("#rvTable")
        assert not errors, errors
    finally:
        ctx.close()
