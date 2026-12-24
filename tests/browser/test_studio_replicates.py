"""Replicate automation in a real browser: a folder of 100 real-size TIFF files (2 conditions x 5 biological
replicates x 10 fields, 512 x 512, three channels) measured on this device, then summarised by replicate.

The images are SYNTHETIC with known truth (nuclei, foci and chromatin domains per nucleus), so counts can be
checked exactly. The page may contact no server but the local one, so no image leaves the device.
"""
from __future__ import annotations

import csv
import io
import json

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402

N_GRID = 4  # 4 x 4 nuclei per field
TRUTH = {"control": {"foci": 2, "domains": 3, "offsets": [0, 1, 0, -1, 0]}, "treated": {"foci": 5, "domains": 5, "offsets": [0, 1, -1, 0, 1]}}


def field(rng, foci, domains, size=512):
    yy, xx = np.mgrid[:size, :size]
    dapi = np.full((size, size), 100.0)
    spots = np.full((size, size), 100.0)
    chrom = np.full((size, size), 80.0)
    step = size // N_GRID
    for gy in range(N_GRID):
        for gx in range(N_GRID):
            cy, cx = step * gy + step / 2 + rng.uniform(-6, 6), step * gx + step / 2 + rng.uniform(-6, 6)
            inside = (yy - cy) ** 2 + (xx - cx) ** 2 <= 30**2  # nuclei 60 px across, 128 px apart
            dapi[inside] += 1100
            chrom[inside] += 220
            for n, (s, a, sep, rad), img in ((foci, (1.2, 700, 7, 24), spots), (domains, (1.8, 600, 10, 22), chrom)):
                pts = []
                while len(pts) < n:
                    ang, d = rng.uniform(0, 2 * np.pi), np.sqrt(rng.uniform()) * rad
                    p = (cy + d * np.sin(ang), cx + d * np.cos(ang))
                    if all(np.hypot(p[0] - q[0], p[1] - q[1]) >= sep for q in pts):
                        pts.append(p)
                for py, px in pts:
                    y0, y1, x0, x1 = int(py) - 8, int(py) + 9, int(px) - 8, int(px) + 9
                    img[y0:y1, x0:x1] += a * np.exp(-((yy[y0:y1, x0:x1] - py) ** 2 + (xx[y0:y1, x0:x1] - px) ** 2) / (2 * s * s))
    planes = [rng.normal(p, 6 + 0.6 * np.sqrt(p)).clip(0, 65535).astype(np.uint16) for p in (dapi, spots, chrom)]
    return np.stack(planes)


@pytest.fixture(scope="module")
def folder(tmp_path_factory):
    root = tmp_path_factory.mktemp("experiment") / "experiment"
    rng = np.random.default_rng(20261223)
    for cond, t in TRUTH.items():
        for rep in range(5):
            d = root / cond / f"rep{rep + 1}"
            d.mkdir(parents=True)
            for k in range(10):
                tifffile.imwrite(d / f"field{k + 1:02d}.tif", field(rng, t["foci"] + t["offsets"][rep], t["domains"]), imagej=True, metadata={"axes": "CYX"})
    return root


def studio(server, browser, path):  # noqa: F811
    context = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = context.new_page()
    p.errors, p.outside = [], []
    p.on("pageerror", lambda e: p.errors.append(str(e)))
    p.on("request", lambda r: r.url.startswith((server, "data:", "blob:")) or p.outside.append(r.url))
    p.goto(f"{server}/{path}")
    return context, p


def setup_pipeline(p):
    open_sample(p)
    p.click("#studioSteps a[href='#morphCard']")
    p.wait_for_selector("#morphMinArea", state="visible")
    p.fill("#morphMinArea", "300")
    p.fill("#morphSeed", "12")
    p.click("#studioSteps a[href='#batchCard']")
    p.wait_for_selector("#baSpots", state="visible")
    p.check("#baSpots")
    p.fill("#baSpot", "2")
    p.check("#baChrom")
    p.fill("#baChromCh", "3")


def test_one_hundred_images_on_this_device_by_replicate(server, browser, folder):  # noqa: F811
    context, p = studio(server, browser, "bionuclei-studio2.html")
    try:
        setup_pipeline(p)
        p.set_input_files("#baFolder", str(folder))
        assert "100 image files chosen" in p.inner_text("#baCount")
        par = int(p.input_value("#baPar"))
        p.click("#baRun")
        p.wait_for_function("/100 of 100 files measured in/.test(document.querySelector('#baSay').textContent)", timeout=600_000)
        seconds = float(p.inner_text("#baSay").split(" in ")[1].split(" s")[0])
        files = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='files']"))))
        assert len(files) == 100
        assert sum(int(r["nuclei"]) == N_GRID * N_GRID for r in files) >= 98
        nuclei = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='nuclei']"))))
        inner = [r for r in nuclei if r["touches_border"] in ("false", "False", "0", "")]
        # The file column holds the file name; the folder gives condition and replicate.
        record = json.loads(saved(p, "[data-ba='json']"))
        assert record["measured"] == 100 and not record["errors"]
        p.select_option("#baDesign", "folders")
        p.click("#baRep")
        p.wait_for_selector("#baRepTable")
        reps = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='replicates']"))))
        assert len(reps) == 10 and all(int(r["images"]) == 10 for r in reps)
        for r in reps:
            want = TRUTH[r["condition"]]["foci"] + TRUTH[r["condition"]]["offsets"][int(r["replicate"][3:]) - 1]
            assert abs(float(r["spot_count"]) - want) < 0.15, r
            assert abs(float(r["chromatin_domain_count"]) - TRUTH[r["condition"]]["domains"]) < 0.3, r
        stats = json.loads(saved(p, "[data-ba='stats']"))
        c = stats["comparison"]
        assert stats["unit"] == "biological replicate" and [x["n"] for x in c["conditions"]] == [5, 5]
        assert c["comparisons"][0]["p"] < 0.001
        assert "<svg" in p.inner_html(".ba-superplot")
        assert len(inner) > 1000
        print(f"100 images, 512 x 512 x 3, {par} at once: {seconds} s")
        assert not p.errors, p.errors
        assert not p.outside, p.outside
    finally:
        context.close()


def test_studio_1_runs_the_same_pipeline_and_a_chosen_segmentation_method(server, browser, folder):  # noqa: F811
    context, p = studio(server, browser, "bionuclei-studio.html")
    try:
        setup_pipeline(p)
        p.click("#studioSteps a[href='#morphCard']")
        p.select_option("#morphThr", "li")
        p.select_option("#morphSplitBy", "gradient")
        p.click("#studioSteps a[href='#batchCard']")
        files = sorted((folder / "treated" / "rep2").glob("*.tif"))[:4] + sorted((folder / "control" / "rep1").glob("*.tif"))[:4]
        p.set_input_files("#baFiles", [str(f) for f in files])
        p.click("#baRun")
        p.wait_for_function("/8 of 8 files measured in/.test(document.querySelector('#baSay').textContent)", timeout=180_000)
        record = json.loads(saved(p, "[data-ba='json']"))
        assert record["settings"]["method"] == "methods"
        assert record["settings"]["methods"]["threshold"] == "li" and record["settings"]["methods"]["split"] == "gradient"
        out = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='files']"))))
        assert all(int(r["nuclei"]) == N_GRID * N_GRID for r in out)
        assert not p.errors, p.errors
        assert not p.outside, p.outside
    finally:
        context.close()


def test_segmentation_panel_methods_and_cell_territories(server, browser):  # noqa: F811
    context, p = studio(server, browser, "bionuclei-studio2.html")
    try:
        open_sample(p)
        p.click("#studioSteps a[href='#morphCard']")
        counts = {}
        for thr in ("otsu", "li", "triangle", "yen", "isodata", "local:gaussian"):
            p.select_option("#morphThr", thr)
            assert p.is_hidden("#morphLocalRow") == (not thr.startswith("local:"))
            p.click("#morphRun")
            p.wait_for_function("!document.querySelector('#morphRun').disabled && !document.querySelector('#morphTerrRun').disabled", timeout=60_000)
            counts[thr] = p.evaluate("document.querySelector('#studioMsg, .st-msg, [role=status]')?.textContent || ''")
        p.select_option("#morphTerr", "voronoi")
        p.click("#morphTerrRun")
        p.wait_for_function("/cell territories/.test(document.body.innerText)", timeout=60_000)
        assert not p.errors, p.errors
        assert not p.outside, p.outside
    finally:
        context.close()
