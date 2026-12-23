"""V2 pages in a real browser: no errors, the home viewer really runs, and tracking works end to end."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

V2 = Path(__file__).resolve().parents[2] / "docs" / "v2"


@pytest.mark.parametrize("name", sorted(p.name for p in V2.glob("*.html")))
@pytest.mark.parametrize("width", [375, 1280])
def test_page_loads_without_errors_or_sideways_scroll(server, browser, name, width):
    page = browser.new_page(service_workers="block", viewport={"width": width, "height": 800})
    bad = []
    page.on("pageerror", lambda e: bad.append(str(e)))
    page.on("console", lambda m: bad.append(m.text) if m.type == "error" else None)
    page.on("response", lambda r: bad.append(f"{r.status} {r.url}") if r.status >= 400 else None)
    page.goto(f"{server}/v2/{name}", wait_until="networkidle")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.locator("h1").count() == 1
    if width == 375:
        page.click(".menu")
        assert page.is_visible("#nav a")
    assert not bad, bad


def test_home_viewer_runs_the_studio_engine(server, browser):
    page = browser.new_page(service_workers="block")
    page.goto(f"{server}/v2/index.html", wait_until="networkidle")
    page.click("#tryRun")
    page.wait_for_selector("#tryOpen:visible", timeout=60000)
    assert "135 objects" in page.inner_text("#tryMsg") and "not machine learning" in page.inner_text("#tryMsg")


def test_tracking_demo_is_labelled_and_exports_agree(server, browser):
    page = browser.new_page(service_workers="block", viewport={"width": 1280, "height": 900})
    page.goto(f"{server}/v2/track.html", wait_until="networkidle")
    page.click("#tkDemo")
    assert page.is_visible("#tkSynth")
    page.click("#tkRun")
    page.wait_for_selector("#tkMsg[data-kind=ok]", timeout=120000)
    with page.expect_download() as d:
        page.click("#exJson")
    record = json.loads(Path(d.value.path()).read_text())
    assert record["status"] == "Experimental" and record["image"]["synthetic"] is True and record["limitations"]
    assert record["summary"]["division_candidates"] == 4 and record["summary"]["tracks"] == len(record["tracks"]) == 22
    with page.expect_download() as d:
        page.click("#exLabels")
    labels = tifffile.imread(d.value.path())
    assert labels.shape == (24, 240, 320)
    for t in (0, 23):
        here = {tr["id"] for tr in record["tracks"] if any(p["frame"] == t + 1 for p in tr["points"])}
        assert set(np.unique(labels[t])) - {0} == here, "the label image carries the track ids"
    with page.expect_download() as d:
        page.click("#exCtc")
    ctc = [list(map(int, line.split())) for line in Path(d.value.path()).read_text().splitlines()]
    assert len(ctc) == 22 and sum(1 for row in ctc if row[3]) == 8


def test_tracking_a_calibrated_file_uses_its_units_and_single_images_are_refused(server, browser, tmp_path):
    yy, xx = np.mgrid[:120, :160]
    movie = np.stack([200 + 2000 * (np.hypot(yy - 60, xx - 40 - 4 * t) < 10) for t in range(8)]).astype(np.uint16)
    tifffile.imwrite(tmp_path / "m.tif", movie, imagej=True, resolution=(2, 2), metadata={"axes": "TYX", "unit": "um", "finterval": 30})
    tifffile.imwrite(tmp_path / "one.tif", movie[0])
    page = browser.new_page(service_workers="block", viewport={"width": 1280, "height": 900})
    page.goto(f"{server}/v2/track.html", wait_until="networkidle")
    page.set_input_files("#tkFile", str(tmp_path / "one.tif"))
    page.wait_for_function("document.getElementById('tkMsg').textContent.includes('nothing to track')")
    assert page.is_disabled("#tkRun")
    page.set_input_files("#tkFile", str(tmp_path / "m.tif"))
    page.wait_for_function("!document.getElementById('tkRun').disabled")
    assert float(page.input_value("#tkPixel")) == 0.5 and float(page.input_value("#tkInterval")) == 30
    page.click("#tkRun")
    page.wait_for_selector("#tkMsg[data-kind=ok]", timeout=60000)
    speed = page.evaluate("window.BioNucleiTemporal.sum.rows[0].mean_speed")
    assert abs(speed - 4 * 0.5 / 30) < 0.002, "4 px per frame at 0.5 µm and 30 s"
    assert not page.is_visible("#tkSynth")
