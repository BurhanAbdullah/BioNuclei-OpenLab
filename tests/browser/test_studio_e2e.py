"""End-to-end browser test of Image Studio.

Serves docs/ locally and drives a real Chromium. The test image is SYNTHETIC:
two channels, round nuclei in channel 1 and Gaussian spots in channel 2, with
a known number of spots inside each nucleus. Skips when no browser is available.
"""
from __future__ import annotations

import functools
import http.server
import json
import os
import shutil
import socketserver
import threading
from pathlib import Path

import numpy as np
import pytest

tifffile = pytest.importorskip("tifffile")
sync_api = pytest.importorskip("playwright.sync_api")

DOCS = Path(__file__).resolve().parents[2] / "docs"


def _browser_path() -> str | None:
    for name in (os.environ.get("BIONUCLEI_CHROME"), "google-chrome", "chromium", "chromium-browser"):
        if name and shutil.which(name):
            return shutil.which(name)
    return None


@pytest.fixture(scope="module")
def server():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(DOCS))
    handler.log_message = lambda *a, **k: None
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()


@pytest.fixture(scope="module")
def browser():
    with sync_api.sync_playwright() as p:
        try:
            b = p.chromium.launch(executable_path=_browser_path()) if _browser_path() else p.chromium.launch()
        except Exception as exc:  # pragma: no cover - depends on the machine
            pytest.skip(f"No usable Chromium: {exc}")
        yield _CspBypass(b)
        b.close()


class _CspBypass:
    """Functional tests use Playwright's wait_for_function, which evaluates strings in the
    page. The studio's Content Security Policy rightly forbids that, so these pages bypass
    the policy. test_studio_security.py runs the workflow with the policy enforced."""

    def __init__(self, browser):
        self.raw = browser

    def new_page(self, **kw):
        page = self.raw.new_page(bypass_csp=True, **kw)
        # These tests use several panels at once, so they run with "All tools" shown.
        # test_studio_shell.py covers the default, one tool at a time.
        page.add_init_script("try { localStorage.getItem('bionuclei.studio.tools.v1') || localStorage.setItem('bionuclei.studio.tools.v1', '\"all\"'); } catch {}")
        return page

    def __getattr__(self, name):
        return getattr(self.raw, name)


def synthetic_image(path: Path):
    """Nuclei of radius 22 px and 3 to 7 spots inside each. Returns spots per nucleus."""
    rng = np.random.default_rng(3)
    h, w = 200, 260
    yy, xx = np.mgrid[0:h, 0:w]
    nuc = np.full((h, w), 100.0)
    spots = np.full((h, w), 120.0)
    centres = [(50, 50), (50, 140), (50, 220), (145, 70), (145, 175)]
    truth = []
    for k, (cy, cx) in enumerate(centres):
        nuc[(yy - cy) ** 2 + (xx - cx) ** 2 <= 22 ** 2] = 1500
        n = 3 + k
        placed = []
        while len(placed) < n:
            r, a = rng.uniform(0, 15), rng.uniform(0, 2 * np.pi)
            py, px = cy + r * np.sin(a), cx + r * np.cos(a)
            if all((py - qy) ** 2 + (px - qx) ** 2 > 36 for qy, qx in placed):
                placed.append((py, px))
        for py, px in placed:
            spots += 900 * np.exp(-((yy - py) ** 2 + (xx - px) ** 2) / (2 * 1.3 ** 2))
        truth.append(n)
    nuc = rng.poisson(nuc).astype(np.float64)
    spots = rng.poisson(spots).astype(np.float64) + rng.normal(0, 5, spots.shape)
    data = np.stack([nuc, spots]).clip(0, 65535).astype(np.uint16)[None, None]  # T Z C Y X -> TZCYX
    tifffile.imwrite(path, data, imagej=True, resolution=(1 / 0.1, 1 / 0.1),
                     metadata={"axes": "TZCYX", "unit": "um", "Labels": ["DAPI", "FISH"]})
    return truth


def test_studio_full_workflow(server, browser, tmp_path):
    img = tmp_path / "synthetic_two_channel.tif"
    truth = synthetic_image(img)
    page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    external = []
    page.on("request", lambda r: not r.url.startswith(server) and not r.url.startswith("data:") and not r.url.startswith("blob:") and external.append(r.url))

    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_function("document.getElementById('channelList').children.length === 2")
    assert "260" in page.inner_text("#metaList")
    # Fit must fill the viewer: the image is drawn at least 60% of the viewer width or 60% of the height cap.
    shown = page.evaluate("(() => { const c = document.getElementById('studioCanvas').getBoundingClientRect(), w = document.getElementById('canvasWrap').clientWidth; return [c.width, w, innerHeight]; })()")
    assert shown[0] >= 0.6 * shown[1] or shown[0] * 200 / 260 >= 0.6 * 0.7 * shown[2], f"image shown too small: {shown}"


    # Foci on channel 2 with simple threshold nuclei from channel 1.
    page.wait_for_selector("#fociBody:not([hidden])")
    assert page.input_value("#fociChannel") == "1"
    assert page.input_value("#nucChannel") == "0"
    page.select_option("#nucSource", "threshold")
    assert not page.is_visible("#fociChannelWarn"), "warned although spots and nuclei use different channels"
    page.click("#nucMake")
    page.wait_for_function("document.getElementById('nucStatus').textContent.startsWith('5 nuclei')")
    page.fill("#fociDiam", "3.5")
    page.click("#fociRun")
    page.wait_for_selector("#fociResults:not([hidden])")
    rows = page.eval_on_selector_all("#nucTable tbody tr", "rs => rs.map(r => +r.children[2].textContent)")
    assert rows == truth, f"per nucleus counts {rows} expected {truth}"

    # Manual review: add a spot in empty background, then remove it again.
    page.select_option("#fociClick", "edit")
    canvas = page.locator("#studioCanvas")
    box = canvas.bounding_box()
    spot = {"x": box["width"] * 0.5, "y": box["height"] * 0.95}  # empty background below the nuclei
    canvas.click(position=spot)
    page.wait_for_function("[...document.querySelectorAll('#fociSummary dd')][1].textContent === '1'")
    canvas.click(position=spot)
    page.wait_for_function("[...document.querySelectorAll('#fociSummary dd')][2].textContent === '1'")
    page.select_option("#fociClick", "none")

    with page.expect_download() as d:
        page.click("#fociCsv")
    csv = Path(d.value.path()).read_text().splitlines()
    assert {"id", "source", "x", "y", "z", "x_um", "nucleus_id", "radial_position", "area_px"} <= set(csv[0].split(","))
    assert len(csv) - 1 == sum(truth)
    with page.expect_download() as d:
        page.click("#fociJson")
    res = json.loads(Path(d.value.path()).read_text())
    assert res["parameters"]["method"] == "log"
    assert [e["action"] for e in res["manual_edits"]] == ["add", "remove"]
    assert "Otsu" in res["nuclei_source"]
    with page.expect_download() as d:
        page.click("#nucCsv")
    assert len(Path(d.value.path()).read_text().splitlines()) == 6
    with page.expect_download() as d:
        page.click("#fociPng")
    assert Path(d.value.path()).read_bytes()[:4] == b"\x89PNG"

    # Preprocessing: crop, then undo. Detection becomes stale after a change.
    page.fill("#cropX", "10"); page.fill("#cropY", "10"); page.fill("#cropW", "120"); page.fill("#cropH", "100")
    page.click("#cropApply")
    page.wait_for_function("document.getElementById('studioCanvas').width === 120")
    assert page.is_visible("#fociStale")
    page.click("#undoBtn")
    page.wait_for_function("document.getElementById('studioCanvas').width === 260")

    # Background subtraction on channel 2, recorded in history.
    page.click("#bgApply")
    page.wait_for_function("document.querySelectorAll('#historyList li').length >= 1 && !/No operations/.test(document.getElementById('historyList').textContent)", timeout=60000)

    # Export the processed stack and its provenance.
    with page.expect_download() as d:
        page.click("#expTiff")
    out = tifffile.imread(d.value.path())
    assert out.shape[-2:] == (200, 260)
    with page.expect_download() as d:
        page.click("#expProv")
    prov = json.loads(Path(d.value.path()).read_text())
    assert prov["history"][-1]["operation"].startswith("background")

    assert not errors, errors
    assert not external, f"requests left this machine: {external}"
    page.close()


def test_studio_sample_and_mobile_layout(server, browser):
    page = browser.new_page(viewport={"width": 390, "height": 844})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html")
    page.click("#studioSample")
    page.wait_for_function("document.getElementById('channelList').children.length >= 1", timeout=30000)
    width = page.evaluate("document.getElementById('studioCanvas').getBoundingClientRect().width")
    assert width >= 300, f"sample shown {width}px wide on a phone"

    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 1, f"page scrolls sideways by {overflow}px on a phone"
    # The spot panel loads after the image appears; give it time on a busy machine, then check as before.
    page.wait_for_selector("#fociChannelWarn", state="visible", timeout=10000)
    assert page.is_visible("#fociChannelWarn"), "no warning for a one-channel nuclear image"
    page.click("#fociRun")
    page.wait_for_selector("#fociResults:not([hidden])")
    assert "chromatin texture" in page.inner_text("#studioMsg")
    assert not errors, errors
    page.close()


def hyperstack(path: Path):
    """SYNTHETIC 2 channels x 5 Z x 2 T, 64 x 48 px, pixel size 0.2 µm. Value encodes t, z and c."""
    data = np.zeros((2, 5, 2, 48, 64), dtype=np.uint16)  # T Z C Y X
    for t in range(2):
        for z in range(5):
            for c in range(2):
                data[t, z, c] = 1000 * t + 100 * z + 10 * c + np.arange(64)[None, :]
    tifffile.imwrite(path, data, imagej=True, resolution=(5, 5), metadata={"axes": "TZCYX", "unit": "um", "spacing": 0.5})
    return data


def test_preprocessing_controls(server, browser, tmp_path):
    img = tmp_path / "hyper.tif"
    data = hyperstack(img)
    page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_function("document.getElementById('channelList').children.length === 2")
    assert page.is_visible("#cropZTRow")

    # Display controls: brightness and contrast move min and max, opacity is separate, data is untouched.
    card = page.locator(".st-ch").first
    before = card.locator("[data-k=min]").input_value(), card.locator("[data-k=max]").input_value()
    card.locator("[data-bc=c]").fill("80")
    card.locator("[data-bc=c]").dispatch_event("input")
    after = card.locator("[data-k=min]").input_value(), card.locator("[data-k=max]").input_value()
    assert float(after[1]) - float(after[0]) < float(before[1]) - float(before[0]), "contrast did not narrow the window"
    card.locator("[data-k=opacity]").fill("0.5")
    card.locator("[data-k=opacity]").dispatch_event("input")
    card.locator("[data-reset]").click()
    assert card.locator("[data-k=opacity]").input_value() == "1"

    # Crop Z 2 to 4 and time 2 only.
    page.fill("#cropZ0", "2"); page.fill("#cropZ1", "4"); page.fill("#cropT0", "2"); page.fill("#cropT1", "2")
    page.click("#cropZTApply")
    page.wait_for_function("/crop zt/.test(document.getElementById('historyList').textContent)")
    with page.expect_download() as d:
        page.click("#expTiff")
    out = tifffile.imread(d.value.path())
    np.testing.assert_array_equal(out, data[1, 1:4])  # Z C Y X, values unchanged by display edits

    # Undo, redo and compare.
    page.click("#undoBtn")
    page.wait_for_function("/No operations/.test(document.getElementById('historyList').textContent)")
    assert page.is_enabled("#redoBtn")
    page.click("#redoBtn")
    page.wait_for_function("/crop zt/.test(document.getElementById('historyList').textContent)")
    page.click("#compareBtn")
    assert "previous version" in page.inner_text("#viewTitle")
    page.click("#compareBtn")
    assert page.inner_text("#viewTitle") == "Image"

    # Local mean background on channel 2 only.
    page.select_option("#bgMethod", "gaussian")
    assert page.inner_text("#bgSizeLabel") == "Sigma (px)"
    page.fill("#bgSize", "8"); page.dispatch_event("#bgSize", "change")
    page.locator("#bgChannels input").first.uncheck()
    page.click("#bgApply")
    page.wait_for_function("/background subtraction/.test(document.getElementById('historyList').textContent)")

    # One TIFF per channel, each with calibration.
    files = []
    collect = lambda dl: files.append(dl)  # noqa: E731  playwright needs a plain function here
    page.on("download", collect)
    page.click("#expSplit")
    page.wait_for_function("/Exported 2 channel/.test(document.getElementById('studioMsg').textContent)")
    page.wait_for_timeout(300)
    page.remove_listener("download", collect)
    assert len(files) == 2, f"{len(files)} channel files"
    for f in files:
        t = tifffile.TiffFile(f.path())
        assert t.series[0].shape == (3, 48, 64), t.series[0].shape
        assert t.pages[0].tags["XResolution"].value == (5, 1) or abs(t.pages[0].tags["XResolution"].value[0] / t.pages[0].tags["XResolution"].value[1] - 5) < 1e-6
    assert {Path(f.suggested_filename).name.split("_C")[1][0] for f in files} == {"1", "2"}

    # Figure PNG at 4x with a scale bar from the 0.2 µm pixel size.
    page.select_option("#figScale", "4")
    with page.expect_download() as d:
        page.click("#expFig")
    png = Path(d.value.path()).read_bytes()
    w, h = int.from_bytes(png[16:20], "big"), int.from_bytes(png[20:24], "big")
    assert (w, h) == (256, 192)
    assert "µm" in page.inner_text("#figNote")

    assert not errors, errors
    page.close()


def spot_volume(path: Path):
    """SYNTHETIC 2 channels x 9 Z, 96 x 80 px. Channel 1 has two round nuclei, channel 2 has
    Gaussian spots at known x, y, z: 3 in the left nucleus, 2 in the right one."""
    rng = np.random.default_rng(7)
    z, y, x = np.mgrid[0:9, 0:80, 0:96]
    nuc = np.full((9, 80, 96), 100.0)
    for cy, cx in [(40, 26), (40, 70)]:
        nuc[:, (y[0] - cy) ** 2 + (x[0] - cx) ** 2 <= 18**2] = 1500
    spots = [(2, 34, 20), (4, 46, 30), (6, 38, 24), (3, 40, 66), (5, 44, 74)]
    sig = np.full((9, 80, 96), 110.0)
    for sz_, sy_, sx_ in spots:
        sig += 900 * np.exp(-((x - sx_) ** 2 + (y - sy_) ** 2) / (2 * 1.2**2) - (z - sz_) ** 2 / (2 * 1.3**2))
    data = np.stack([rng.poisson(nuc), rng.poisson(sig)], axis=1).astype(np.uint16)  # Z C Y X
    tifffile.imwrite(path, data[None], imagej=True, resolution=(10, 10), metadata={"axes": "TZCYX", "unit": "um", "spacing": 0.3})
    return spots


def test_foci_3d_inspect_and_reassign(server, browser, tmp_path):
    img = tmp_path / "spots3d.tif"
    truth = spot_volume(img)
    page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_function("document.getElementById('channelList').children.length === 2")
    page.wait_for_selector("#foci3dRow:not([hidden])")
    page.select_option("#nucSource", "threshold")
    page.click("#nucMake")
    page.wait_for_function("/^2 nuclei/.test(document.getElementById('nucStatus').textContent)")
    page.check("#foci3d"); page.fill("#fociDiam", "3.4"); page.fill("#fociDz", "3.6")
    page.click("#fociRun")
    page.wait_for_selector("#fociResults:not([hidden])")
    counts = page.eval_on_selector_all("#nucTable tbody tr", "rs => rs.map(r => +r.children[2].textContent)")
    assert counts == [3, 2], counts
    assert "3-D" in page.inner_text("#fociSummary")

    with page.expect_download() as d:
        page.click("#fociCsv")
    import csv as _csv
    rows = list(_csv.DictReader(open(d.value.path())))
    found = sorted((round(float(r["z"])), round(float(r["y"])), round(float(r["x"]))) for r in rows)
    assert found == sorted(truth), found
    assert all(r["z_um"] and r["volume_um3"] for r in rows)

    # Inspect the spot nearest to (66, 40) on plane 4 and move it to nucleus 1.
    page.evaluate("v => { const s = document.getElementById('zSlider'); s.value = v; s.dispatchEvent(new Event('input')); }", 3)
    page.select_option("#fociClick", "inspect")
    canvas = page.locator("#studioCanvas"); box = canvas.bounding_box()
    canvas.click(position={"x": (66.5 / 96) * box["width"], "y": (40.5 / 80) * box["height"]})
    page.wait_for_selector("#spotInspector:not([hidden])")
    assert page.input_value("#inspNucleus") == "2"
    page.fill("#inspNucleus", "1"); page.click("#inspAssign")
    page.wait_for_function("[...document.querySelectorAll('#nucTable tbody tr')].map(r => r.children[2].textContent).join() === '4,1'")
    page.fill("#inspNucleus", "9"); page.click("#inspAssign")
    assert "no nucleus 9" in page.inner_text("#studioMsg")

    with page.expect_download() as d:
        page.click("#fociJson")
    res = json.loads(Path(d.value.path()).read_text())
    assert res["parameters"]["method"] == "log3d" and res["plane"]["z"] == "all"
    assert [e["action"] for e in res["manual_edits"]] == ["reassign"]
    assert res["manual_edits"][0]["from_nucleus"] == 2 and res["manual_edits"][0]["to_nucleus"] == 1

    # Changing Z does not make a 3-D result stale.
    assert not page.is_visible("#fociStale")
    assert not errors, errors
    page.close()


def nuclei_with_spots(path: Path):
    """SYNTHETIC 2 channels, 240 x 160. Seven round nuclei in channel 1, two pairs touching.
    Channel 2 has 2 spots in every nucleus. Returns the nucleus centres and radii."""
    rng = np.random.default_rng(11)
    yy, xx = np.mgrid[0:160, 0:240]
    nuc = np.full((160, 240), 100.0)
    spots = np.full((160, 240), 110.0)
    discs = [(40, 35, 16), (40, 100, 16), (40, 180, 20), (115, 45, 17), (115, 74, 17), (115, 160, 18), (115, 191, 13)]
    for cy, cx, r in discs:
        nuc[(yy - cy) ** 2 + (xx - cx) ** 2 <= r * r] = 1600
        for dy, dx in [(-r * 0.4, -r * 0.3), (r * 0.3, r * 0.35)]:
            spots += 900 * np.exp(-((yy - cy - dy) ** 2 + (xx - cx - dx) ** 2) / (2 * 1.3**2))
    data = np.stack([rng.poisson(nuc), rng.poisson(spots)]).astype(np.uint16)[None, None]
    tifffile.imwrite(path, data, imagej=True, resolution=(5, 5), metadata={"axes": "TZCYX", "unit": "um"})
    return discs


def test_morphology_workflow(server, browser, tmp_path):
    img = tmp_path / "nuclei.tif"
    discs = nuclei_with_spots(img)
    page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    errors, external = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("request", lambda r: r.url.startswith(server) or r.url.startswith(("data:", "blob:")) or external.append(r.url))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_function("document.getElementById('channelList').children.length === 2")
    page.wait_for_selector("#morphBody:not([hidden])")
    assert page.input_value("#morphModel") == "classical"
    # The DOM property, not is_disabled: Playwright 1.63 stopped reporting <option> elements as disabled.
    assert page.eval_on_selector("#morphModel option[value=cellpose]", "o => o.disabled")

    # Without splitting the two touching pairs merge, with splitting all 7 are found.
    page.uncheck("#morphSplit"); page.click("#morphRun")
    page.wait_for_function("/^5 object/.test(document.getElementById('studioMsg').textContent)")
    page.check("#morphSplit"); page.click("#morphRun")
    page.wait_for_function("/^7 object/.test(document.getElementById('studioMsg').textContent)")
    assert "not machine learning" in page.inner_text("#morphSummary")
    rows = page.eval_on_selector_all("#morphTable tbody tr", "rs => rs.map(r => [...r.children].map(c => c.textContent))")
    areas = sorted(int(r[1]) for r in rows)
    expected = sorted(int(np.pi * r * r) for _, _, r in discs)
    assert all(abs(a - e) / e < 0.12 for a, e in zip(areas, expected)), (areas, expected)

    # The objects become the nuclei for foci counting: 2 spots per nucleus.
    # The Foci panel mounts on its own schedule; wait for it to exist before reading it.
    page.wait_for_function("document.getElementById('nucSource')?.value === 'morph'")
    page.click("#fociRun")
    page.wait_for_selector("#fociResults:not([hidden])")
    counts = page.eval_on_selector_all("#nucTable tbody tr", "rs => rs.map(r => +r.children[2].textContent)")
    assert counts == [2] * 7, counts

    # Select an object from the table, split refuses a round object, delete removes it.
    page.click("#morphTable tbody tr:nth-child(1)")
    page.click("#morphSplitOne")
    assert "Nothing to split" in page.inner_text("#studioMsg")
    page.click("#morphDelete")
    page.wait_for_function("document.querySelectorAll('#morphTable tbody tr').length === 6")
    # Merge two objects by clicking on the image, then split them apart again.
    page.click("#morphSelect")
    canvas = page.locator("#studioCanvas"); box = canvas.bounding_box()
    at = lambda cx, cy: {"x": (cx + 0.5) / 240 * box["width"], "y": (cy + 0.5) / 160 * box["height"]}  # noqa: E731
    canvas.click(position=at(45, 115))
    page.click("#morphMerge")
    canvas.click(position=at(74, 115))
    page.wait_for_function("document.querySelectorAll('#morphTable tbody tr').length === 5")
    canvas.click(position=at(60, 115))
    page.click("#morphSplitOne")
    page.wait_for_function("document.querySelectorAll('#morphTable tbody tr').length === 6")
    page.click("#morphSelect")
    counts = page.eval_on_selector_all("#nucTable tbody tr", "rs => rs.map(r => +r.children[2].textContent)")
    assert counts == [2] * 6, f"foci counts did not follow the edited objects: {counts}"

    with page.expect_download() as d:
        page.click("#morphCsv")
    import csv as _csv
    rows = list(_csv.DictReader(open(d.value.path())))
    assert len(rows) == 6
    assert {"area_um2", "perimeter_um", "circularity", "solidity", "aspect_ratio", "touching_neighbours", "nearest_neighbour_distance_um"} <= set(rows[0])
    assert sum(1 for k in rows[0] if k.startswith("mean_")) == 2, "one mean intensity column per channel"
    assert all(abs(float(r["area_um2"]) - int(r["area_px"]) * 0.04) < 1e-6 for r in rows), "0.2 µm pixels"

    with page.expect_download() as d:
        page.click("#morphMask")
    lab = tifffile.imread(d.value.path())
    assert lab.shape == (160, 240) and len(np.unique(lab)) - 1 == 6
    with page.expect_download() as d:
        page.click("#morphJson")
    res = json.loads(Path(d.value.path()).read_text())
    assert [e["action"] for e in res["manual_edits"]] == ["delete", "merge", "split"]
    assert res["parameters"]["model"].startswith("none")

    # Load the exported label image back in as a segmentation.
    page.select_option("#morphModel", "file")
    page.set_input_files("#morphFile", _save_labels(lab, tmp_path))
    page.wait_for_function("/^6 object/.test(document.getElementById('studioMsg').textContent)")

    assert not errors, errors
    assert not external, f"requests left the page origin: {external}"
    page.close()


def _save_labels(lab, tmp_path):
    p = tmp_path / "labels.tif"
    tifffile.imwrite(p, lab)
    return str(p)


def test_trained_model_client_sends_one_plane_only_after_consent(server, browser, tmp_path):
    """The BioNuclei server is simulated here so the client's behaviour can be checked
    exactly. The real server is exercised by the live end-to-end workflow."""
    img = tmp_path / "nuclei.tif"
    nuclei_with_spots(img)
    api = "https://bionuclei-community-analyzer.onrender.com"
    calls = []
    labels = np.zeros((160, 240), np.int32); labels[20:60, 20:60] = 1; labels[90:140, 140:200] = 2
    mask_path = tmp_path / "mask.tif"; tifffile.imwrite(mask_path, labels)
    polls = {"n": 0}

    def handle(route):
        req = route.request; path = req.url[len(api):]
        calls.append((req.method, path.split("?")[0], len(req.post_data_buffer or b"")))
        cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,DELETE"}
        if req.method == "OPTIONS":
            return route.fulfill(status=204, headers=cors)
        if path == "/health":
            return route.fulfill(json={"status": "ok", "checkpoint_available": True, "max_upload_bytes": 26214400, "input_retention": "transient", "result_retention_hours": 1, "render_git_commit": "test"}, headers=cors)
        if path == "/guest-session":
            return route.fulfill(json={"guest_token": "t" * 43}, headers=cors)
        if path == "/analyze":
            assert req.headers.get("x-bionuclei-guest-token") == "t" * 43
            return route.fulfill(json={"job_id": "job1", "status": "queued"}, headers=cors)
        if path == "/jobs/job1" and req.method == "GET":
            polls["n"] += 1
            done = polls["n"] >= 2
            return route.fulfill(json={"job_id": "job1", "status": "completed" if done else "running", "input_sha256": "abc", "result": {"n_instances": 2, "decoder": "seeded"}}, headers=cors)
        if path == "/jobs/job1/files/segmentation_mask.tif":
            return route.fulfill(body=mask_path.read_bytes(), headers={**cors, "Content-Type": "image/tiff"})
        if path == "/jobs/job1/files/provenance.json":
            return route.fulfill(json={"model": {"checkpoint": "/tmp/bionuclei-model/bionuclei.pt", "device": "cpu"}}, headers=cors)
        if path == "/jobs/job1" and req.method == "DELETE":
            return route.fulfill(json={"deleted": True}, headers=cors)
        return route.fulfill(status=404, headers=cors)

    # page.route misses requests that pass through the site service worker, and the
    # request then reaches the real server (CI, Dec 2026). Block it so the mock holds.
    page = browser.new_page(viewport={"width": 1280, "height": 900}, service_workers="block")
    page.route(f"{api}/**", handle)
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_function("document.getElementById('channelList').children.length === 2")
    page.select_option("#morphModel", "bionuclei-unet")
    page.wait_for_function("/model is loaded/.test(document.getElementById('morphServerStatus').textContent)")
    assert [c[1] for c in calls] == ["/health"], "only the health check may run before consent"
    page.click("#morphRun")
    assert "Tick the box" in page.inner_text("#studioMsg")
    assert [c[1] for c in calls] == ["/health"], "nothing may be uploaded without consent"
    page.check("#morphConsent"); page.click("#morphRun")
    page.wait_for_function("/^2 object/.test(document.getElementById('studioMsg').textContent)", timeout=30000)
    posts = [c for c in calls if c[1] == "/analyze"]
    assert len(posts) == 1 and posts[0][2] < 160 * 240 * 2 + 20000, f"upload was {posts[0][2]} bytes, more than one plane"
    page.wait_for_timeout(300)
    assert ("DELETE", "/jobs/job1", 0) in calls, "the job was not deleted"
    assert not any("/progress" in c[1] for c in calls), "the Lab progress layer must not run on the studio page"
    assert page.evaluate("window.fetch.toString().includes('[native code]')"), "window.fetch was replaced"
    assert "trained BioNuclei model" in page.inner_text("#morphSummary")
    assert not page.is_checked("#morphConsent"), "consent must be given again for the next run"
    page.close()


def chromatin_image(path: Path, n_domains: int, seed: int):
    """SYNTHETIC 2 channels, 260 x 120: DAPI-like nuclei in channel 1 and a marker with
    n_domains bright domains per nucleus in channel 2. 4 nuclei."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:120, 0:260]
    dna = np.full((120, 260), 100.0); mark = np.full((120, 260), 120.0)
    for cx in (40, 100, 160, 220):
        inside = (yy - 60) ** 2 + (xx - cx) ** 2 <= 24**2
        dna[inside] = 1500; mark[inside] = 600
        for k in range(n_domains):
            a = 2 * np.pi * k / n_domains + rng.uniform(0, 0.3); r = 13 + rng.uniform(-2, 2)
            mark[(yy - 60 - r * np.sin(a)) ** 2 + (xx - cx - r * np.cos(a)) ** 2 <= 3.2**2] += 1400
    data = np.stack([rng.poisson(dna), rng.poisson(mark)]).astype(np.uint16)[None, None]
    tifffile.imwrite(path, data, imagej=True, resolution=(5, 5), metadata={"axes": "TZCYX", "unit": "um", "Labels": ["DAPI", "H3K9me3"]})


def test_chromatin_and_group_comparison(server, browser, tmp_path):
    page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(f"{server}/bionuclei-studio.html")
    plan = [("Control", "1", 3, 1), ("Control", "2", 3, 2), ("Treated", "1", 7, 3), ("Treated", "2", 7, 4)]
    for cond, rep, nd, seed in plan:
        img = tmp_path / f"{cond}_{rep}.tif"
        chromatin_image(img, nd, seed)
        page.set_input_files("#studioFile", str(img))
        page.wait_for_function(f"/{img.name}/.test(document.getElementById('studioMsg').textContent)")
        if cond == "Control" and rep == "1":
            try:
                page.wait_for_selector("#chEmpty", state="visible", timeout=5000)  # the module loads after the page
            except Exception:
                state = page.evaluate("({e: document.getElementById('chEmpty')?.hidden, b: document.getElementById('chBody')?.hidden, work: document.getElementById('studioWork')?.hidden, card: getComputedStyle(document.getElementById('chromatinCard')).display, objs: !!window.BioNucleiStudio.objects, stack: !!window.BioNucleiStudio.stack})")
                raise AssertionError(f"chromatin must ask for nuclei first: {state}")
        page.click("#morphRun")
        page.wait_for_function("/^4 object/.test(document.getElementById('studioMsg').textContent)")
        page.wait_for_selector("#chBody:not([hidden])")
        page.select_option("#chChannel", "1"); page.fill("#chMarker", "H3K9me3")
        page.click("#chRun")
        page.wait_for_function("/^Analysed 4 nuclei/.test(document.getElementById('studioMsg').textContent)")
        counts = page.evaluate("document.getElementById('chSummary').textContent")
        assert f"Domains per nucleus{nd} (IQR {nd} to {nd})" in counts, counts
        page.fill("#cmpCond", cond); page.fill("#cmpRep", rep); page.click("#cmpAdd")
    assert page.eval_on_selector_all("#cmpSets tbody tr", "r => r.length") == 4
    page.select_option("#cmpMetric", "domain_count")
    assert (page.input_value("#cmpA"), page.input_value("#cmpB")) == ("Control", "Treated"), "two groups should be preselected"
    assert "0.0" not in page.inner_text("#cmpPlot")
    tests = page.inner_text("#cmpTests")
    assert "Replicate level (2 vs 2 biological replicates)" in tests, tests
    assert "descriptive only" in tests
    assert page.locator("#cmpPlot svg").count() == 1

    with page.expect_download() as d:
        page.click("#cmpSave")
    saved = Path(d.value.path()); data = json.loads(saved.read_text())
    assert data["kind"] == "chromatin_comparison" and len(data["sets"]) == 4
    with page.expect_download() as d:
        page.click("#cmpCsv")
    import csv as _csv
    rows = list(_csv.DictReader(open(d.value.path())))
    assert len(rows) == 16 and {"condition", "biological_replicate", "concentration_index", "glcm_contrast", "peripheral_enrichment", "marker_to_dna_ratio"} <= set(rows[0])
    with page.expect_download() as d:
        page.click("#cmpSummaryCsv")
    summary = Path(d.value.path()).read_text()
    assert "welch_p_replicates" in summary

    # Remove a Treated replicate: the test between conditions is withheld.
    page.click("#cmpSets tbody tr:nth-child(4) [data-rm]")
    assert "needs at least 2 biological replicates" in page.inner_text("#cmpTests")
    # Reload the saved comparison in a fresh page.
    page2 = browser.new_page(viewport={"width": 1280, "height": 900})
    page2.goto(f"{server}/bionuclei-studio.html")
    page2.set_input_files("#cmpLoad", str(saved))
    page2.wait_for_function("document.querySelectorAll('#cmpSets tbody tr').length === 4")
    assert "Replicate level" in page2.inner_text("#cmpTests")
    page2.close()

    with page.expect_download() as d:
        page.click("#chNucCsv")
    assert len(Path(d.value.path()).read_text().strip().splitlines()) == 5
    assert not errors, errors
    page.close()


GPU_CHECK = """async ([yaw]) => {
  const V = await import('/assets/studio/volume.js'), R = await import('/assets/studio/viewer3d.js'), S = await import('/assets/studio/stack.js');
  const W = 64, H = 48, D = 20; let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const planes = []; for (let z = 0; z < D; z++) { const p = new Uint16Array(W * H); for (let i = 0; i < p.length; i++) p[i] = rnd() < 0.03 ? Math.floor(rnd() * 4000) : Math.floor(rnd() * 300); planes.push(p); }
  const stack = S.makeStack({ width: W, height: H, sizeZ: D, dtype: 'uint16', planes, calibration: { x: 1, y: 1, z: 1, unit: 'µm' } });
  const tex = V.channelTexture(stack, 0, 0, { min: 0, max: 4095 }), box = V.boxExtent(stack);
  const side = yaw === 90, cw = side ? D : W, ch = H;
  const canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
  const r = new R.VolumeRenderer(canvas); r.setVolume([tex]); r.setFilter(false);
  const fov = 35, distance = (box.norm[1] / 2) / Math.tan(fov * Math.PI / 360);
  r.render({ camera: { ...V.defaultCamera(), yaw, projection: 'orthographic', distance, fov }, boxNorm: box.norm, mode: 'mip', steps: (side ? W : D) * 8, channels: [{ visible: true, color: [1, 0, 0], gain: 1, opacity: 1 }] });
  const px = r.readPixels();
  // Reference maximum along the viewing axis. Seen from +X, screen right is -Z.
  let differing = 0;
  for (let y = 0; y < H; y++) for (let sx = 0; sx < cw; sx++) {
    let ref = 0;
    if (side) { const z = D - 1 - sx; for (let x = 0; x < W; x++) ref = Math.max(ref, tex.data[z * W * H + y * W + x]); }
    else for (let z = 0; z < D; z++) ref = Math.max(ref, tex.data[z * W * H + y * W + sx]);
    if (px.data[((H - 1 - y) * cw + sx) * 4] !== ref) differing++;
  }
  return { pixels: cw * ch, differing };
}"""


@pytest.mark.parametrize("yaw", [0, 90])
def test_gpu_mip_equals_cpu_projection(server, browser, yaw):
    page = browser.new_page()
    page.goto(f"{server}/bionuclei-studio.html")
    out = page.evaluate(GPU_CHECK, [yaw])
    assert out["differing"] == 0, out
    page.close()


def test_view3d_animation_and_recording(server, browser, tmp_path):
    from PIL import Image

    img = tmp_path / "spots3d.tif"
    spot_volume(img)
    page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    throttle = float(os.environ.get("BIONUCLEI_CPU_THROTTLE", "0"))
    if throttle > 1:  # reproduce slow CI machines locally
        page.context.new_cdp_session(page).send("Emulation.setCPUThrottlingRate", {"rate": throttle})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_function("document.getElementById('channelList').children.length === 2")
    page.wait_for_selector("#v3Body:not([hidden])")
    page.click("#v3Build")
    page.wait_for_function("/3-D view ready/.test(document.getElementById('studioMsg').textContent)")
    assert "96 × 80 × 9 voxels, 2 channels" in page.inner_text("#v3Info") and "full resolution" in page.inner_text("#v3Info")

    def lit():
        return page.evaluate("""() => { window.BioNucleiStudio.view3d.redraw(); const c = document.getElementById('v3View'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++; return n; }""")
    base = lit(); assert base > 1000, base
    for mode in ["dvr", "iso"]:
        page.select_option("#v3Mode", mode)
        assert lit() > 500, mode
    page.select_option("#v3Mode", "mip")
    assert "Maximum intensity projection (ray cast) through 9 Z planes" in page.inner_text("#v3Label")

    # Cropping X to its left fifth removes most of the signal.
    page.eval_on_selector('#v3Crop input[data-a="0"][data-e="hi"]', "el => { el.value = 20; el.dispatchEvent(new Event('input')); }")
    assert lit() < base * 0.6
    page.click("#v3CropReset")

    # Orthogonal slices keep the data shape.
    assert page.evaluate("[document.getElementById('v3XZ').width, document.getElementById('v3XZ').height, document.getElementById('v3YZ').width]") == [96, 9, 80]

    # Orthographic projection shows a calibrated scale bar.
    page.select_option("#v3Proj", "orthographic")
    assert "sizes are true at every depth" in page.inner_text("#v3Label")

    # Screenshot at 2x.
    with page.expect_download() as d:
        page.click("#shotPng")
    shot = Image.open(d.value.path())
    vw = page.evaluate("document.getElementById('v3View').width")
    assert shot.size[0] == 2 * vw

    # Rotation animation changes the camera.
    page.click("#anRotate"); page.wait_for_timeout(500)
    yaw = page.evaluate("window.BioNucleiStudio.view3d.state.cam.yaw")
    page.click("#anStop")
    assert abs(yaw) > 3, yaw

    # Keyframes: zoom in and fade channel 2 out.
    page.click("#anKey")
    page.evaluate("() => { const s = window.BioNucleiStudio.view3d.state; s.cam.distance = 1.2; s.cam.yaw += 90; }")
    page.eval_on_selector('.v3-ch[data-i="1"] input[data-k="visible"]', "el => { el.checked = false; el.dispatchEvent(new Event('input')); }")
    page.click("#anKey")
    page.fill("#anKeyS", "0.5"); page.click("#anPlayKeys")
    # Software rendering on CI takes seconds per frame, so allow far more than the 0.5 s of animation.
    page.wait_for_function("window.BioNucleiStudio.view3d.state.anim === null", timeout=60000)
    st = page.evaluate("(() => { const s = window.BioNucleiStudio.view3d.state; return [s.cam.distance, s.channels[1].visible]; })()")
    assert abs(st[0] - 1.2) < 1e-6 and st[1] is False

    # Camera save and load.
    with page.expect_download() as d:
        page.click("#camSave")
    saved = json.loads(Path(d.value.path()).read_text())
    assert saved["rendering"]["genuine_volume"] is True and saved["rendering"]["voxel_size"][2] == pytest.approx(0.3)
    assert len(saved["keyframes"]) == 2
    page.click("#v3Reset")
    page.set_input_files("#camLoad", d.value.path())
    page.wait_for_function("window.BioNucleiStudio.view3d.state.cam.distance === 1.2")

    # Record a Z sweep to video in each supported format, and to GIF.
    formats = page.eval_on_selector_all("#recFmt option", "o => o.map(x => x.value)")
    assert "gif" in formats and any(f.startswith("video/webm") for f in formats)
    for fmt in [f for f in formats if f.startswith("video/mp4") or f == "video/webm;codecs=vp9"] + ["gif"]:
        page.select_option("#recFmt", fmt)
        page.click("#recStart"); page.fill("#anSweepS", "2"); page.click("#anSweep")
        page.wait_for_selector("#recResult:not([hidden])", timeout=90000)
        with page.expect_download() as d:
            page.click("#recSave")
        data = Path(d.value.path()).read_bytes()
        if fmt.startswith("video/webm"):
            assert data[:4] == bytes([0x1A, 0x45, 0xDF, 0xA3]), "not a WebM file"
        elif fmt.startswith("video/mp4"):
            assert data[4:8] == b"ftyp", "not an MP4 file"
        else:
            g = Image.open(d.value.path()); assert g.format == "GIF" and g.n_frames >= 10, g.n_frames
        with page.expect_download() as d:
            page.click("#recMeta")
        meta = json.loads(Path(d.value.path()).read_text())
        assert meta["recording"]["format"] == fmt and meta["recording"]["bytes"] == len(data)
        assert [a["kind"] for a in meta["recording"]["animations"]] == ["sweep"]
        assert "not a rotated 2-D projection" in meta["rendering"]["note"]

    assert not errors, errors
    page.close()


def test_view3d_explains_2d_images(server, browser, tmp_path):
    img = tmp_path / "flat.tif"
    tifffile.imwrite(img, np.zeros((40, 50), np.uint16))
    page = browser.new_page()
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_selector("#v3Need:not([hidden])")
    assert "needs a Z-stack" in page.inner_text("#v3Need")
    assert page.is_hidden("#v3Body")
    page.close()


def test_modules_that_load_late_see_the_open_image(server, browser, tmp_path):
    """Hold back the module scripts, open an image, then let them load. Every panel must
    show the image rather than asking for one (a slow connection does exactly this)."""
    img = tmp_path / "late.tif"
    spot_volume(img)
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    held, released = [], {"now": False}
    page.route("**/assets/studio/*-ui.js*", lambda route: route.continue_() if released["now"] else held.append(route))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_function("document.getElementById('channelList').children.length === 2")
    # The foci module loads after the morphology module, so 3 requests are held at this point.
    for _ in range(50):
        if len(held) >= 3:
            break
        page.wait_for_timeout(100)
    assert len(held) >= 3, f"{len(held)} module requests held"
    released["now"] = True
    for route in held:
        route.continue_()
    page.wait_for_selector("#v3Body:not([hidden])", timeout=15000)
    page.wait_for_selector("#morphBody:not([hidden])", timeout=15000)
    page.wait_for_selector("#fociBody:not([hidden])", timeout=15000)
    page.wait_for_selector("#chEmpty", state="attached")
    assert "Segment nuclei" in page.inner_text("#chEmpty")
    page.close()
