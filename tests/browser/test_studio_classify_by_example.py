"""Classify nuclei by example in Studio's Phenotype panel, in a real browser, on the BBBC039 sample."""
from __future__ import annotations

import json

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402

ROWS = "() => window.BioNucleiStudio.nucleiTool.result.rows.map(r => ({ id: r.object_id, area: r.area_px }))"


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_marked_nuclei_teach_a_classifier_that_sorts_the_rest(server, browser, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_sample(p)
        p.click("#studioSteps a[href='#morphCard']"); p.click("#morphRun")
        p.wait_for_function("(window.BioNucleiStudio.objects?.count || 0) > 100", timeout=60000)
        p.click("#studioSteps a[href='#phenoCard']")
        p.click("#phLearn summary")
        rows = sorted(p.evaluate(ROWS), key=lambda r: r["area"])
        small, large = [r["id"] for r in rows[:3]], [r["id"] for r in rows[-3:]]
        p.click("#phLearnRun")
        assert "at least two classes" in p.inner_text("#studioMsg")  # nothing marked yet
        for cls, ids in ((0, large), (1, small)):
            p.select_option("#phLearnClass", str(cls))
            for i in ids:
                p.evaluate(f"window.BioNucleiStudio.nucleiTool.select({i})")
                p.click("#phLearnAdd")
        assert "3 Both high" in p.inner_text("#phLearnCount") and "3 High Y only" in p.inner_text("#phLearnCount")
        p.click("#phLearnRun")
        p.wait_for_function("/Sorted \\d+ nuclei from 6 examples/.test(document.getElementById('phLearnSay').textContent)")
        assert p.is_checked("input[name=phMode][value=learned]")
        assert p.locator("#phPlot .ph-gate").count() == 0  # gates are not the rule now
        record = json.loads(saved(p, "#phJson"))
        assert record["rule_used"] == "learned from examples"
        L = record["learned"]
        assert L["examples_per_class"] == [3, 3, 0, 0] and not any(c.startswith(("centroid", "object_id", "bbox")) for c in L["columns"])
        big = sum(c["nuclei"] for c in record["classes"][:1]); small_n = record["classes"][1]["nuclei"]
        assert big > 0 and small_n > 0 and big + small_n == len(rows)
        # The smallest nuclei are sorted with the small examples, the largest with the large ones.
        cls_of = p.evaluate("ids => ids.map(i => window.BioNucleiStudio.phenotype.classOf(i)?.name)", [r["id"] for r in rows[3:8]] + [r["id"] for r in rows[-8:-3]])
        assert cls_of[:5] == ["High Y only"] * 5 and cls_of[5:] == ["Both high"] * 5, cls_of
        # Back to the gates, then outlining again clears the examples.
        p.check("input[name=phMode][value=gates]")
        assert p.locator("#phPlot .ph-gate").count() == 2
        p.click("#studioSteps a[href='#morphCard']"); p.click("#morphRun")
        p.wait_for_function("/examples were cleared/.test(document.getElementById('phLearnSay').textContent)", timeout=60000)
        assert not errors, errors
    finally:
        ctx.close()
