"""Technical replicates in Batch, in a real browser. SYNTHETIC folder condition/biological/technical/image.

Known answer: in ctl/r1, technical A has three images of 4 nuclei and technical B one image of 8, so the
replicate counts 6 nuclei per image (the mean of 4 and 8), not 5 (the mean over its four images)."""
from __future__ import annotations

import csv
import io

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, saved  # noqa: E402

S = 160


def field(n, rng):
    yy, xx = np.mgrid[:S, :S]; img = np.full((S, S), 100.0)
    for k in range(n):
        cy, cx = 25 + 50 * (k // 3), 25 + 50 * (k % 3)
        img[(yy - cy) ** 2 + (xx - cx) ** 2 <= 12 ** 2] += 2000
    return rng.normal(img, 5).clip(0, 65535).astype(np.uint16)


@pytest.fixture(scope="module")
def folder(tmp_path_factory):
    root = tmp_path_factory.mktemp("tech") / "exp"; rng = np.random.default_rng(5)
    layout = {("ctl", "r1"): {"A": [4, 4, 4], "B": [8]}}
    for cond, n in (("ctl", 4), ("trt", 7)):
        for rep in ("r1", "r2", "r3"):
            for tech, counts in layout.get((cond, rep), {"A": [n], "B": [n]}).items():
                d = root / cond / rep / tech; d.mkdir(parents=True)
                for i, c in enumerate(counts):
                    tifffile.imwrite(d / f"f{i + 1}.tif", field(c, rng))
    return root


def test_technical_replicates_are_averaged_before_biological(server, browser, folder):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/bionuclei-studio.html")
        open_sample(p)
        p.click("#studioSteps a[href='#morphCard']"); p.wait_for_selector("#morphMinArea", state="visible")
        p.fill("#morphMinArea", "100")
        p.click("#studioSteps a[href='#batchCard']")
        p.set_input_files("#baFolder", str(folder))
        p.click("#baRun")
        p.wait_for_function("/14 of 14 files measured in/.test(document.querySelector('#baSay').textContent)", timeout=180_000)
        p.select_option("#baDesign", "folders-tech"); p.click("#baRep"); p.wait_for_selector("#baRepTable")
        assert "Technical replicates" in p.inner_text("#baRepTable thead")
        assert "averaged within each biological replicate" in p.inner_text("#baRepOut")
        reps = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='replicates']"))))
        r1 = next(r for r in reps if r["condition"] == "ctl" and r["replicate"] == "r1")
        assert float(r1["per_image_nuclei"]) == pytest.approx(6) and r1["technical_replicates"] == "2" and r1["images"] == "4"
        tech = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='technical']"))))
        assert len(tech) == 12 and {t["technical"] for t in tech} == {"A", "B"}
        assert len(reps) == 6
        assert not errors, errors
    finally:
        ctx.close()
