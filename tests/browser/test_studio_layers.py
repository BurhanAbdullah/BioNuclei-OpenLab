"""Layers panel, label painting, command palette, playback and drop-anywhere in Image Studio."""
from __future__ import annotations

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

STATE = "window.BioNucleiStudio.labelLayer.state"


@pytest.fixture
def page(server, browser):
    p = browser.new_page(service_workers="block", viewport={"width": 1600, "height": 900})
    p.errors = []
    p.on("pageerror", lambda e: p.errors.append(str(e)))
    p.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    yield p
    assert not p.errors, p.errors


def open_sample(page):
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    page.wait_for_timeout(300)


def at(page, x, y):
    b = page.locator("#studioCanvas").bounding_box()
    w, h = page.evaluate("[document.getElementById('studioCanvas').width, document.getElementById('studioCanvas').height]")
    return b["x"] + (x + 0.5) * b["width"] / w, b["y"] + (y + 0.5) * b["height"] / h


def drag(page, points):
    page.mouse.move(*at(page, *points[0]))
    page.mouse.down()
    for p in points[1:]:
        page.mouse.move(*at(page, *p))
    page.mouse.up()


def test_layer_list_shows_channels_and_results_and_controls_the_view(page):
    open_sample(page)
    assert page.is_visible("#layersDock"), "open by default on a wide screen"
    assert page.locator("#lyList li").count() == 1
    page.locator("#lyControls [data-k=opacity]").fill("0.5")
    assert page.evaluate("window.BioNucleiStudio.display[0].opacity") == 0.5
    page.click("#lyList .ly-eye")
    assert page.evaluate("window.BioNucleiStudio.display[0].visible") is False
    assert not page.is_checked("#channelList input[type=checkbox]"), "the Channels panel follows"
    page.click("#lyList .ly-eye")
    page.click("#morphRun")
    page.wait_for_selector("#lyList li[data-id=labels].is-selected", timeout=30000)
    assert page.inner_text("#lyList li[data-id=labels] small") == "135"
    page.click("#lyList li[data-id=labels] .ly-eye")
    assert not page.is_checked("#morphShowOutlines")
    page.keyboard.press("l")
    assert not page.is_visible("#layersDock")
    page.reload(wait_until="networkidle")
    open_sample(page)
    assert not page.is_visible("#layersDock"), "the choice is remembered"


def test_paint_fill_erase_and_undo_update_the_measurements(page):
    open_sample(page)
    page.click("#lyNew")
    page.wait_for_function(f"{STATE}.tool === 'paint'")
    ring = [(300 + 30 * np.cos(a), 250 + 30 * np.sin(a)) for a in np.linspace(0, 2 * np.pi, 40)]
    drag(page, ring)
    assert page.evaluate(f"{STATE}.count") == 1
    area = "+document.querySelector('#morphTable tbody td:nth-child(2)').textContent"
    before = page.evaluate(area)
    page.keyboard.press("g")
    page.mouse.click(*at(page, 300, 250))
    page.wait_for_timeout(100)
    filled = page.evaluate(area)
    assert filled > before and abs(filled - np.pi * 35 ** 2) / (np.pi * 35 ** 2) < 0.08, (before, filled)
    page.mouse.click(*at(page, 5, 5))
    assert "outline is open" in page.inner_text("#studioMsg"), "filling the background is refused"
    page.keyboard.press("m")
    drag(page, [(400, 250), (410, 255)])
    assert page.evaluate(f"{STATE}.count") == 2
    page.keyboard.press("Control+z")
    assert page.evaluate(f"{STATE}.count") == 1, "Ctrl+Z takes back a stroke while a label tool is on"
    page.keyboard.press("e")
    page.locator("#lyControls [data-k=brush]").fill("60")
    drag(page, [(270, 250), (330, 250)])
    drag(page, [(270, 220), (330, 220)])
    drag(page, [(270, 280), (330, 280)])
    assert page.evaluate(f"{STATE}.count") == 0
    page.keyboard.press("Escape")
    assert page.evaluate(f"{STATE}.tool") is None


def test_painted_nuclei_are_exported_with_their_edits(page):
    import json

    open_sample(page)
    page.click("#morphRun")
    page.wait_for_selector("#morphTable tbody tr", timeout=30000)
    page.keyboard.press("p")
    free = page.evaluate("(() => { const o = window.BioNucleiStudio.objects, w = o.width; for (let y = 40; y < o.height - 40; y += 5) for (let x = 40; x < w - 40; x += 5) { let ok = true; for (let j = -14; j <= 14 && ok; j += 2) for (let i = -14; i <= 14; i += 2) if (o.labels[(y + j) * w + x + i]) { ok = false; break; } if (ok) return [x, y]; } })()")
    drag(page, [tuple(free), (free[0] + 2, free[1])])
    assert page.evaluate(f"{STATE}.count") == 136
    with page.expect_download() as d:
        page.click("#morphJson")
    data = json.loads(open(d.value.path()).read())
    assert data["objects"] == 136 and data["manual_edits"][-1]["action"] == "paint"
    with page.expect_download() as d:
        page.click("#morphMask")
    assert tifffile.imread(d.value.path()).max() == 136


def test_command_palette_finds_and_runs_commands(page):
    open_sample(page)
    page.keyboard.press("Control+k")
    page.keyboard.type("segment nuc")
    assert "Segment nuclei" in page.inner_text("#paletteList li[aria-selected=true]")
    page.keyboard.press("Enter")
    page.wait_for_selector("#morphTable tbody tr", timeout=30000)
    assert not page.is_visible("#paletteDialog")
    page.keyboard.press("Control+Shift+P")
    page.keyboard.type("zzz")
    assert "No command matches" in page.inner_text("#paletteList")
    page.keyboard.press("Escape")


def test_playback_and_drop_anywhere(page, tmp_path):
    stack = np.zeros((4, 64, 64), np.uint16)
    for i in range(4):
        stack[i, 20:40, 10 + i * 5:30 + i * 5] = 2000
    tifffile.imwrite(tmp_path / "t.tif", stack, imagej=True, metadata={"axes": "TYX"})
    data = (tmp_path / "t.tif").read_bytes()
    page.evaluate("""bytes => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes)], 't.tif', { type: 'image/tiff' }));
        document.querySelector('.st-appbar').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); }""", list(data))
    page.wait_for_selector("#studioWork:not([hidden])", timeout=20000)
    page.wait_for_timeout(200)
    seen = set()
    page.click("#tPlay")
    for _ in range(12):
        seen.add(page.evaluate("window.BioNucleiStudio.t"))
        page.wait_for_timeout(110)
    page.click("#tPlay")
    assert seen == {0, 1, 2, 3}
    stopped = page.evaluate("window.BioNucleiStudio.t")
    page.wait_for_timeout(400)
    assert page.evaluate("window.BioNucleiStudio.t") == stopped
