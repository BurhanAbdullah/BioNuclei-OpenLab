"""Live mode: Studio follows a folder while frames are written into it, as acquisition software does.

The folder is a stand-in for the browser's folder picker, filled by the test one frame at a time,
with one frame first written only half way. The result must equal tracking the finished movie.
"""
from __future__ import annotations

import base64
import io

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

FOLDER = """
window.__acq = new Map();
window.showDirectoryPicker = async () => ({
  kind: 'directory', name: 'acquisition',
  async *entries() { for (const [n, b] of window.__acq) yield [n, { kind: 'file', getFile: async () => new File([b], n) }]; },
  async getFileHandle(n) { const b = window.__acq.get(n); if (!b) throw new Error('gone'); return { getFile: async () => new File([b], n) }; },
});
window.__put = (name, b64) => window.__acq.set(name, Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
"""


def movie(frames=6, size=160, n=9, seed=3):
    """Bright disks that drift, drawn by code. It is not microscopy data."""
    rng = np.random.default_rng(seed)
    at = rng.uniform(25, size - 25, (n, 2))
    y, x = np.mgrid[:size, :size]
    out = []
    for _ in range(frames):
        img = rng.normal(100, 4, (size, size))
        for cy, cx in at:
            img[(y - cy) ** 2 + (x - cx) ** 2 < 8**2] += 400
        out.append(img.astype(np.uint16))
        at = at + rng.normal(0, 2, at.shape)
    return out


def tiff(plane) -> str:
    buf = io.BytesIO()
    tifffile.imwrite(buf, plane, metadata={"axes": "YX"})
    return base64.b64encode(buf.getvalue()).decode()


@pytest.mark.parametrize("url", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_live_folder_tracking_equals_tracking_the_finished_movie(server, browser, url):  # noqa: F811
    context = browser.raw.new_context(viewport={"width": 1440, "height": 900}, bypass_csp=True, service_workers="block")
    context.add_init_script(FOLDER)
    page = context.new_page()
    errors, outside = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: r.url.startswith((server, "data:", "blob:")) or outside.append(r.url))
    page.goto(f"{server}/{url}")
    frames = movie()
    page.evaluate("([n, b]) => window.__put(n, b)", ["frame_1.tif", tiff(frames[0])])
    page.wait_for_selector("#trkLiveEvery", state="attached")
    page.evaluate("document.getElementById('trkLiveEvery').value = '1'")
    page.click("#studioLive")  # on the opening screen, before any image is open
    page.wait_for_function("BioNucleiStudio.trackTool.live.frames === 1", timeout=20000)

    # frame_10 sorts after frame_2. frame_3 first arrives half written: nothing after it may be read yet.
    whole = tiff(frames[2])
    page.evaluate("([n, b]) => window.__put(n, b)", ["frame_2.tif", tiff(frames[1])])
    page.evaluate("([n, b]) => window.__put(n, b)", ["frame_3.tif", whole[: len(whole) // 2]])
    page.wait_for_function("BioNucleiStudio.trackTool.live.frames === 2", timeout=20000)
    page.evaluate("([n, b]) => window.__put(n, b)", ["frame_10.tif", tiff(frames[5])])
    page.wait_for_timeout(2500)
    assert page.evaluate("BioNucleiStudio.trackTool.live.frames") == 2
    page.evaluate("([n, b]) => window.__put(n, b)", ["frame_3.tif", whole])
    for i in (4, 5):
        page.evaluate("([n, b]) => window.__put(n, b)", [f"frame_{i}.tif", tiff(frames[i - 1])])
    page.wait_for_function("BioNucleiStudio.trackTool.live.frames === 6", timeout=30000)
    assert "6 frames" in page.inner_text("#trkLiveStatus")
    live = page.evaluate("BioNucleiStudio.trackTool.result.tracks.map(t => t.points.map(p => [p.t, Math.round(p.x), Math.round(p.y)]))")
    assert page.evaluate("BioNucleiStudio.t") == 5, "the viewer shows the newest frame"

    page.click("#trkLiveStop")
    assert page.is_visible("#trkLiveStart") and "Stopped after 6 frames" in page.inner_text("#trkLiveStatus")
    page.evaluate("BioNucleiStudio.trackTool.run()")
    page.wait_for_function("BioNucleiStudio.trackTool.result && !BioNucleiStudio.trackTool.result.live", timeout=30000)
    offline = page.evaluate("BioNucleiStudio.trackTool.result.tracks.map(t => t.points.map(p => [p.t, Math.round(p.x), Math.round(p.y)]))")
    assert sorted(live) == sorted(offline)
    assert len(live) >= 7 and all(len(t) == 6 for t in live), "every nucleus is followed through all six frames"
    assert not errors, errors
    assert not outside, outside
    context.close()


def test_live_mode_says_plainly_when_the_browser_cannot_follow_a_folder(server, browser):  # noqa: F811
    context = browser.raw.new_context(bypass_csp=True, service_workers="block")
    context.add_init_script("delete window.showDirectoryPicker; delete Window.prototype.showDirectoryPicker;")
    page = context.new_page()
    page.goto(f"{server}/bionuclei-studio2.html")
    page.wait_for_function("document.getElementById('studioLive').disabled")
    assert "Chrome or Edge" in page.inner_text("#studioLiveNote")
    context.close()
