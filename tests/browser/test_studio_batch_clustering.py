"""Clustering (Ripley's L) per image in Batch, compared across biological replicates, in a real browser.

SYNTHETIC folder: 2 conditions x 3 replicates x 2 fields, 384 x 384, one channel, no pixel size (so the
distance is in px). "clumped" fields hold nuclei in tight groups; "grid" fields hold them on an even grid.
Known answer: clumped replicates have mean L(r) - r above 0, grid replicates below 0, and they differ.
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

S = 384


def field(rng, centres):
    yy, xx = np.mgrid[:S, :S]; img = np.full((S, S), 100.0)
    for cy, cx in centres:
        img[(yy - cy) ** 2 + (xx - cx) ** 2 <= 7 ** 2] += 1200  # nuclei 14 px across
    return rng.normal(img, 8).clip(0, 65535).astype(np.uint16)


def clumped(rng):
    out = []
    for _ in range(6):
        gy, gx = rng.uniform(40, S - 40, 2)
        for dy, dx in [(0, 0), (0, 18), (18, 0), (18, 18), (-18, 9), (9, -18)]:
            out.append((gy + dy, gx + dx))
    return out


def grid(rng):
    return [(y + rng.uniform(-3, 3), x + rng.uniform(-3, 3)) for y in range(32, S, 64) for x in range(32, S, 64)]


@pytest.fixture(scope="module")
def folder(tmp_path_factory):
    root = tmp_path_factory.mktemp("clus") / "experiment"
    rng = np.random.default_rng(29)
    for cond, make in (("clumped", clumped), ("grid", grid)):
        for rep in range(3):
            d = root / cond / f"rep{rep + 1}"; d.mkdir(parents=True)
            for k in range(2):
                tifffile.imwrite(d / f"f{k + 1}.tif", field(rng, make(rng)))
    return root


def test_clustering_per_image_and_by_replicate(server, browser, folder):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/bionuclei-studio.html")
        open_sample(p)
        p.click("#studioSteps a[href='#morphCard']"); p.wait_for_selector("#morphMinArea", state="visible")
        p.fill("#morphMinArea", "40"); p.fill("#morphSeed", "4")
        p.click("#studioSteps a[href='#batchCard']"); p.wait_for_selector("#baClus", state="visible")
        p.check("#baClus"); p.fill("#baClusR", "60"); p.select_option("#baClusU", "px")
        p.set_input_files("#baFolder", str(folder))
        p.click("#baRun")
        p.wait_for_function("/12 of 12 files measured in/.test(document.querySelector('#baSay').textContent)", timeout=180_000)
        files = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='files']"))))
        assert len(files) == 12 and all(r["clustering_unit"] == "px" and r["clustering_distance"] == "60" for r in files)
        vals = [float(r["clustering_mean_L_minus_r"]) for r in files]
        assert sum(v > 0 for v in vals) == 6 and sum(v < 0 for v in vals) == 6, vals
        p.select_option("#baDesign", "folders"); p.click("#baRep"); p.wait_for_selector("#baRepTable")
        assert "per_image_clustering_mean_L_minus_r" in [o.get_attribute("value") for o in p.locator("#baMeasure option").all()]
        p.select_option("#baMeasure", "per_image_clustering_mean_L_minus_r")
        p.wait_for_function("document.querySelector('#baMeasure').value === 'per_image_clustering_mean_L_minus_r'")
        reps = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='replicates']"))))
        mean = {c: [float(r["per_image_clustering_mean_L_minus_r"]) for r in reps if r["condition"] == c] for c in ("clumped", "grid")}
        assert all(v > 0 for v in mean["clumped"]) and all(v < 0 for v in mean["grid"]), mean
        stats = json.loads(saved(p, "[data-ba='stats']"))
        assert stats["comparison"]["measure"] == "per_image_clustering_mean_L_minus_r"
        assert stats["comparison"]["comparisons"][0]["p"] < 0.01
        pipeline = json.loads(saved(p, "#baSave"))
        assert pipeline["pipeline"]["clustering"] == {"distance": 60, "unit": "px"}
        assert not errors, errors
    finally:
        ctx.close()
