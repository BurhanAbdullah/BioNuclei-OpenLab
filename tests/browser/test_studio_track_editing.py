"""Correcting tracks by hand in Studio's Tracking panel, in a real browser, on the synthetic demo movie.
Split, join, mark a division, delete and undo must change the tables, keep every point, and appear in
the exported record."""
from __future__ import annotations

import json

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402

POINTS = "() => window.BioNucleiStudio.trackTool.result.tracks.reduce((n, t) => n + t.points.length, 0)"
TRACK = "id => { const t = window.BioNucleiStudio.trackTool.result.tracks.find(x => x.id === id); return t && { first: t.points[0].t, last: t.points.at(-1).t, parent: t.parent }; }"


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_track_corrections_change_the_result_and_are_recorded(server, browser, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_sample(p)  # tools show once an image is open
        p.click("#studioSteps a[href='#trackCard']")
        p.click("#trkDemo")
        p.wait_for_selector("#trkRun", state="visible")
        p.click("#trkRun")
        p.wait_for_selector("#trkResults:not([hidden])", timeout=120000)
        total = p.evaluate(POINTS)
        n = p.evaluate("() => window.BioNucleiStudio.trackTool.result.tracks.length")
        # Pick a long track without daughters and select it in the table.
        tid = p.evaluate("() => { const r = window.BioNucleiStudio.trackTool.result; const kids = new Set(r.tracks.map(t => t.parent)); return r.tracks.filter(t => !kids.has(t.id) && t.points.length > 10).sort((a, b) => b.points.length - a.points.length)[0].id; }")
        p.click("#trkEdit summary")
        assert p.is_disabled("#trkSplit")
        p.click(f"#trkTable tr[data-id='{tid}']")
        assert f"Track {tid}:" in p.inner_text("#trkEditSel")
        t = p.evaluate(TRACK, tid)
        mid = (t["first"] + t["last"]) // 2
        p.evaluate(f"() => {{ const s = document.getElementById('tSlider'); s.value = {mid}; s.dispatchEvent(new Event('input', {{ bubbles: true }})); }}")
        p.wait_for_function(f"window.BioNucleiStudio.t === {mid}")
        # Split at the frame shown: one more track, same points; the first part keeps its number.
        p.click("#trkSplit")
        assert p.evaluate("() => window.BioNucleiStudio.trackTool.result.tracks.length") == n + 1
        assert p.evaluate(POINTS) == total
        assert p.evaluate(TRACK, tid)["last"] == mid - 1
        new_id = max(p.evaluate("() => window.BioNucleiStudio.trackTool.result.tracks.map(t => t.id)"))
        assert p.evaluate(TRACK, new_id)["first"] == mid
        # Join the two parts back.
        p.click(f"#trkTable tr[data-id='{tid}']") if f"Track {tid}:" not in p.inner_text("#trkEditSel") else None
        p.fill("#trkJoinId", str(new_id))
        p.click("#trkJoin")
        assert p.evaluate("() => window.BioNucleiStudio.trackTool.result.tracks.length") == n
        assert p.evaluate(TRACK, tid) == {**t, "parent": t["parent"]}
        # A division that is impossible is refused with a reason; nothing changes.
        p.fill("#trkParentId", str(tid))
        p.click("#trkSetParent")
        assert "own parent" in p.inner_text("#studioMsg")
        # Delete, then undo.
        p.click("#trkDelete")
        assert p.evaluate("() => window.BioNucleiStudio.trackTool.result.tracks.length") == n - 1
        p.click("#trkEditUndo")
        assert p.evaluate("() => window.BioNucleiStudio.trackTool.result.tracks.length") == n
        assert "2 corrections by hand: split, join" in p.inner_text("#trkEditLog")
        record = json.loads(saved(p, "[data-save='json']"))
        assert [e["op"] for e in record["corrections_by_hand"]] == ["split", "join"]
        assert record["summary"]["corrected_by_hand"] == 2 and record["summary"]["tracks"] == n
        assert not errors, errors
    finally:
        ctx.close()
