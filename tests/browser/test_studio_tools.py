"""Single molecules, regions, image quality and batch in Image Studio, in a real browser."""
from __future__ import annotations

import csv
import json

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample, page, saved, segment, shown  # noqa: E402, F401


def tool(page, card):  # noqa: F811
    page.click(f"#studioSteps a[href='#{card}']")


def rows(page, button):  # noqa: F811
    return list(csv.DictReader(saved(page, button).splitlines()))


def test_single_molecules_on_a_simulated_movie_recover_the_known_answers(page):  # noqa: F811
    open_sample(page)
    tool(page, "moleculeCard")
    page.click("#molDemo")
    page.wait_for_selector("#molBody:not([hidden])")
    assert page.input_value("#molPx") == "0.1" and page.input_value("#molDt") == "20"
    page.click("#molPreview")
    page.wait_for_function("/\\d+ found in frame 1/.test(document.getElementById('molPreviewMsg').textContent)")
    page.click("#molRun")
    page.wait_for_selector("#molResults:not([hidden])", timeout=90000)
    record = json.loads(saved(page, "[data-mol='json']"))
    s = record["summary"]
    assert record["status"] == "Experimental" and record["image"]["synthetic"] is True and record["units"]["diffusion"] == "µm²/s"
    assert s["populations"] == 2
    assert s["slow_diffusion_coefficient"] == pytest.approx(0.05, rel=0.3) and s["fast_diffusion_coefficient"] == pytest.approx(1.0, rel=0.2)
    points = rows(page, "[data-mol='points']")
    assert len(points) == s["localisations"] and float(points[0]["x_um"]) == pytest.approx(float(points[0]["x_px"]) * 0.1, abs=1e-4)
    assert len(rows(page, "[data-mol='tracks']")) == s["tracks"] and len(rows(page, "[data-mol='msd']")) == 10
    drawn = "(() => { const c = document.getElementById('overlayCanvas'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v); })()"
    assert page.evaluate(drawn)
    page.uncheck("#molShow")
    page.wait_for_timeout(100)
    assert not page.evaluate(drawn)
    # Another image: nothing from the movie is shown or saved as if it belonged to it.
    tool(page, "openCard")
    page.click("#studioSample")
    page.wait_for_function("document.getElementById('barImage').textContent.startsWith('BBBC')")
    tool(page, "moleculeCard")
    page.click("[data-mol='tracks']")
    assert "another image" in page.inner_text("#studioMsg")


def test_regions_measure_the_pixels_under_the_shape(page, server):  # noqa: F811
    from pathlib import Path

    img = tifffile.imread(Path(__file__).resolve().parents[2] / "docs/assets/showcase/sample_bbbc039.tif").astype(float)
    open_sample(page)
    tool(page, "regionCard")
    page.click("#regionMount summary")
    for sel, v in (("#rgX0", 100), ("#rgY0", 50), ("#rgX1", 199), ("#rgY1", 99)):
        page.fill(sel, str(v))
    page.click("#rgAdd")
    page.click("[data-draw='line']")
    b = page.locator("#studioCanvas").bounding_box()
    page.mouse.move(b["x"] + 40, b["y"] + 40)
    page.mouse.down()
    page.mouse.move(b["x"] + 240, b["y"] + 120, steps=5)
    page.mouse.up()
    page.keyboard.press("Escape")
    assert page.locator("#rgPlot polyline").count() == 1
    box, line = rows(page, "#rgCsv")
    v = img[50:100, 100:200]
    assert int(box["pixels"]) == 5000 and float(box["mean"]) == pytest.approx(v.mean(), abs=1e-5) and float(box["sd"]) == pytest.approx(v.std(ddof=1), abs=1e-5)
    assert line["shape"] == "line" and len(rows(page, "#rgProfile")) == round(float(line["length_px"])) + 1
    shapes = saved(page, "#rgJson")
    page.click("#rgClear")
    assert not page.is_visible("#rgTable")
    page.set_input_files("#rgLoad", {"name": "r.json", "mimeType": "application/json", "buffer": shapes.encode()})
    page.wait_for_selector("#rgTable tr[data-id='2']")
    page.set_input_files("#rgLoad", {"name": "bad.json", "mimeType": "application/json", "buffer": b'{"kind":"regions","regions":[{"type":"<img src=x onerror=alert(1)>"}, null]}'})
    page.wait_for_function("document.getElementById('studioMsg').textContent.startsWith('0 of 2')")


def test_quality_warns_about_a_saturated_image(page, tmp_path):  # noqa: F811
    a = np.clip(np.random.default_rng(0).normal(2000, 900, (200, 220)), 0, 4095).astype(np.uint16)
    tifffile.imwrite(tmp_path / "sat.tif", a)
    page.set_input_files("#studioFile", str(tmp_path / "sat.tif"))
    page.wait_for_selector("#presetBar:not([hidden])")
    tool(page, "inspCard")
    page.click("#qcRun")
    assert "highest value the camera can record" in page.inner_text("#qcOut")
    row = rows(page, "#qcCsv")[0]
    assert float(row["saturated_percent"]) == pytest.approx(100 * (a == 4095).mean(), abs=1e-5)


def test_batch_measures_files_compares_groups_and_reports_a_bad_file(page, tmp_path):  # noqa: F811
    rng, yy, xx = np.random.default_rng(1), *np.mgrid[:200, :200]
    files = []
    for group, radius in (("control", 9), ("treated", 13)):
        for k in range(3):
            img = np.full((200, 200), 200.0)
            for cy in (40, 100, 160):
                for cx in (40, 100, 160):
                    img[(yy - cy) ** 2 + (xx - cx) ** 2 <= radius**2] = 1500
            files.append(tmp_path / f"{group}_{k}.tif")
            tifffile.imwrite(files[-1], rng.normal(img, 20).clip(0).astype(np.uint16))
    files.append(tmp_path / "=broken.tif")
    files[-1].write_bytes(b"II*\0 not an image")
    open_sample(page)
    tool(page, "batchCard")
    page.set_input_files("#baFiles", [str(f) for f in files])
    page.click("#baRun")
    page.wait_for_selector("#baOut:not([hidden])", timeout=60000)
    assert "6 of 7 files measured" in page.inner_text("#baSay") and "=broken.tif" in page.inner_text("#baErrors")
    out = rows(page, "[data-ba='files']")
    assert [int(r["nuclei"]) for r in out] == [9] * 6
    assert all(float(r["median_area_px"]) == pytest.approx(np.pi * (9 if "control" in r["file"] else 13) ** 2, rel=0.12) for r in out)
    assert len(rows(page, "[data-ba='nuclei']")) == 54
    page.fill("#baA", "control")
    page.fill("#baB", "treated")
    page.click("#baCompare")
    said = page.inner_text("#baCmp")
    assert "control (3)" in said and "treated (3)" in said and "not corrected" in said
    record = json.loads(saved(page, "[data-ba='json']"))
    assert record["measured"] == 6 and len(record["errors"]) == 1 and record["settings"]["segmentation"]["minArea"] == 80


def test_assistant_tracks_single_molecules_after_approval(server, browser):  # noqa: F811
    p = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
    p.goto(f"{server}/bionuclei-studio2.html")
    p.wait_for_selector("#asText")
    assert p.locator("a.st-version.is-current em").inner_text() == "Available"
    p.click("#studioSample")
    p.wait_for_selector("#presetBar:not([hidden])")
    p.click("#molDemo")
    p.wait_for_selector("#molBody:not([hidden])")
    p.check("input[name=asMode][value=assisted]")
    p.fill("#asText", "Track single molecules and give the diffusion coefficient")
    p.click("#asPlanBtn")
    assert "Track single molecules" in p.inner_text("#asPlan") and not p.is_visible("#molResults")
    p.click("#asRun")
    p.wait_for_selector("#asSummary:visible", timeout=90000)
    said = p.inner_text("#asSummary")
    assert "Diffusion coefficient" in said and "simulated movie" in said and "Experimental" in said
    p.close()


def scene(seed=0, n=14, size=256):
    """Synthetic round nuclei. Returns the clean image and the truth."""
    rng, yy, xx = np.random.default_rng(seed), *np.mgrid[:size, :size]
    truth, centres = np.zeros((size, size), bool), []
    while len(centres) < n:
        y, x = rng.uniform(20, size - 20, 2)
        if all(np.hypot(y - a, x - b) > 34 for a, b in centres):
            centres.append((y, x))
            truth |= (yy - y) ** 2 + (xx - x) ** 2 <= 11**2
    return truth, centres


def test_align_channels_and_drift_undo_and_session(page, tmp_path):  # noqa: F811
    from scipy import ndimage as ndi

    rng = np.random.default_rng(0)
    truth, _ = scene()
    base = ndi.gaussian_filter(truth * 1500.0, 1.5) + 200
    two = np.stack([base, np.roll(base, (4, -7), (0, 1)) * 0.6 + 100])
    two = (two + rng.normal(0, 15, two.shape)).clip(0).astype(np.uint16)
    tifffile.imwrite(tmp_path / "two.tif", two, imagej=True, metadata={"axes": "CYX"})
    page.set_input_files("#studioFile", str(tmp_path / "two.tif"))
    page.wait_for_selector("#presetBar:not([hidden])")
    tool(page, "procCard")
    page.click("#alApply")
    page.wait_for_function("document.getElementById('alSay').textContent.includes('Channel 2')", timeout=30000)
    shifts = page.evaluate("window.BioNucleiStudio.stack.history.at(-1).parameters.shifts_px")
    assert shifts[0] == {"dx": 0, "dy": 0} and shifts[1]["fit"] > 0.3 and shifts[1]["dx"] == pytest.approx(7, abs=0.25) and shifts[1]["dy"] == pytest.approx(-4, abs=0.25)
    with page.expect_download() as d:
        page.click("#barSave")
    page.click("#barUndo")
    page.wait_for_function("window.BioNucleiStudio.stack.history.length === 0")
    assert page.evaluate("window.BioNucleiStudio.stack.dtype") == "uint16"
    page.set_input_files("#sessionFile", d.value.path()) if page.locator("#sessionFile").count() else None
    # A drifting movie.
    movie = np.stack([np.roll(base, (t, 2 * t), (0, 1)) for t in range(6)])
    tifffile.imwrite(tmp_path / "drift.tif", (movie + rng.normal(0, 15, movie.shape)).clip(0).astype(np.uint16), imagej=True, metadata={"axes": "TYX"})
    page.set_input_files("#studioFile", str(tmp_path / "drift.tif"))
    page.wait_for_function("window.BioNucleiStudio.stack.sizeT === 6")
    assert page.input_value("#alWhat") == "time"
    page.click("#alApply")
    page.wait_for_function("document.getElementById('alSay').textContent.includes('over 6 time points')", timeout=30000)
    got = page.evaluate("window.BioNucleiStudio.stack.history.at(-1).parameters.shifts_px.map(s => [s.dx, s.dy])")
    assert np.allclose(got, [[-2 * t, -t] for t in range(6)], atol=0.3)


def test_colocalisation_matches_numpy_and_needs_two_channels(page, tmp_path):  # noqa: F811
    open_sample(page)
    tool(page, "channelsCard")
    assert not page.is_visible("#clBox")
    from scipy import ndimage as ndi

    rng = np.random.default_rng(3)
    common = ndi.gaussian_filter(rng.random((128, 128)), 2)
    common = (common - common.min()) / np.ptp(common)
    a, b = ((2000 * common + rng.normal(0, 60, common.shape) + 300).clip(0).astype(np.uint16) for _ in "ab")
    tifffile.imwrite(tmp_path / "ab.tif", np.stack([a, b]), imagej=True, metadata={"axes": "CYX"})
    page.set_input_files("#studioFile", str(tmp_path / "ab.tif"))
    page.wait_for_function("window.BioNucleiStudio.stack.sizeC === 2")
    page.click("#clBox summary")
    page.click("#clRun")
    row = rows(page, "#clCsv")[0]
    assert float(row["pearson"]) == pytest.approx(np.corrcoef(a.ravel(), b.ravel())[0, 1], abs=1e-6)
    assert row["thresholds"] == "Costes" and float(row["m1"]) > 0.8 and int(row["shuffled_at_or_above"]) == 0 and abs(float(row["shuffled_mean"])) < 0.2
    assert "is not binding" in page.inner_text("#clOut")


def test_teach_by_painting_outlines_what_a_threshold_cannot(page, tmp_path):  # noqa: F811
    """Nuclei with the same mean brightness as the background but a coarser texture."""
    from scipy import ndimage as ndi

    rng = np.random.default_rng(5)
    truth, centres = scene(5)
    img = 800 + rng.normal(0, 40, truth.shape) + np.where(truth, ndi.gaussian_filter(rng.normal(0, 1, truth.shape), 1.6) * 900, 0)
    tifffile.imwrite(tmp_path / "texture.tif", img.clip(0).astype(np.uint16))
    page.set_input_files("#studioFile", str(tmp_path / "texture.tif"))
    page.wait_for_selector("#presetBar:not([hidden])")
    tool(page, "morphCard")
    page.click("#teBox summary")
    page.click("#teLearn")
    assert "Paint some nuclei" in page.inner_text("#studioMsg")

    def stroke(y, x, dx):
        b = page.locator("#studioCanvas").bounding_box()
        k = b["width"] / 256
        page.mouse.move(b["x"] + (x - dx) * k, b["y"] + y * k)
        page.mouse.down()
        page.mouse.move(b["x"] + (x + dx) * k, b["y"] + y * k, steps=4)
        page.mouse.up()

    page.click("[data-te='1']")
    for y, x in centres[:6]:
        stroke(y, x, 6)
    page.click("[data-te='2']")
    away = ndi.distance_transform_edt(~truth)  # just outside the nuclei, as the panel asks
    for y, x in centres[:8]:
        for dy in (-17, 17):
            if 4 < y + dy < 251 and away[int(y + dy), max(0, int(x) - 6) : int(x) + 7].min() > 3:
                stroke(y + dy, x, 6)
    y, x = np.unravel_index(away.argmax(), away.shape)
    stroke(y, x, 6)
    page.click("#teLearn")
    page.wait_for_function("/\\d+ outlined/.test(document.getElementById('teSay').textContent)", timeout=60000)
    labels = np.array(page.evaluate("Array.from(window.BioNucleiStudio.objects.labels)")).reshape(truth.shape) > 0
    dice = 2 * (labels & truth).sum() / (labels.sum() + truth.sum())
    assert dice > 0.85, dice
    p = page.evaluate("window.BioNucleiStudio.nucleiTool.result.parameters")
    assert p["method"] == "pixel classifier" and p["painted_nucleus_pixels"] > 100
    with page.expect_download() as d:
        page.click("#teProb")
    prob = tifffile.imread(d.value.path())
    assert prob.shape == truth.shape and prob.min() >= 0 and prob.max() <= 1.0001


def test_kymograph_of_a_moving_spot_is_a_straight_streak(page, tmp_path):  # noqa: F811
    yy, xx = np.mgrid[:60, :120]
    movie = np.stack([100 + 2000 * np.exp(-((xx - 10 - 5 * t) ** 2 + (yy - 30) ** 2) / 8) for t in range(20)]).astype(np.uint16)
    tifffile.imwrite(tmp_path / "move.tif", movie, imagej=True, metadata={"axes": "TYX"})
    page.set_input_files("#studioFile", str(tmp_path / "move.tif"))
    page.wait_for_selector("#presetBar:not([hidden])")
    page.evaluate("window.BioNucleiStudio.regionTool.add({ type: 'line', x0: 0, y0: 30, x1: 119, y1: 30 })")
    tool(page, "regionCard")
    with page.expect_download() as d:
        page.click("#rgKymo")
    k = tifffile.imread(d.value.path())
    assert k.shape == (20, 120) and [int(v) for v in k.argmax(1)] == [10 + 5 * t for t in range(20)]
    assert page.locator(".rg-kymo").count() == 1


def test_small_network_outlines_in_the_page_and_the_ring_is_measured(page, server):  # noqa: F811
    open_sample(page)
    tool(page, "morphCard")
    page.select_option("#morphModel", "small-net")
    assert "Nothing is uploaded" in page.inner_text("#morphNote")
    page.click("#morphRun")
    page.wait_for_function("window.BioNucleiStudio.nucleiTool.result?.parameters.experiment === 'E11'", timeout=90000)
    count = page.evaluate("window.BioNucleiStudio.nucleiTool.result.count")
    assert 120 <= count <= 160, count  # experts outlined 142 in this image
    page.click("#ringBox summary")
    page.check("#ringOn")
    row = page.evaluate("window.BioNucleiStudio.nucleiTool.result.rows[10]")
    assert row["ring_area_px"] > 20 and row["nucleus_over_ring_Channel_1"] > 1.5
    assert all(page.evaluate("window.BioNucleiStudio.nucleiTool.result.rows.map(r => 'ring_area_px' in r)"))


def test_a_pipeline_is_saved_loaded_and_run_on_two_channels(page, tmp_path):  # noqa: F811
    rng = np.random.default_rng(2)
    truth, _ = scene(2, n=10)
    from scipy import ndimage as ndi

    nuc = ndi.gaussian_filter(truth * 1500.0, 1.2) + 200
    ring = ndi.binary_dilation(truth, iterations=8) & ~truth
    cyt = ndi.gaussian_filter(np.where(ring, 900.0, np.where(truth, 300.0, 100.0)), 1)
    files = []
    for k in range(2):
        files.append(tmp_path / f"pair_{k}.tif")
        tifffile.imwrite(files[-1], (np.stack([nuc, cyt]) + rng.normal(0, 12, (2, 256, 256))).clip(0).astype(np.uint16), imagej=True, metadata={"axes": "CYX"})
    open_sample(page)
    tool(page, "batchCard")
    page.check("#baAlign")
    page.check("#baRing")
    page.select_option("#baMethod", "small-net")
    pipe = json.loads(saved(page, "#baSave"))
    assert pipe["kind"] == "pipeline" and pipe["pipeline"]["ring"] == {"width": 5, "gap": 1} and "name" not in json.dumps(pipe)
    page.reload()
    open_sample(page)
    tool(page, "batchCard")
    pipe["pipeline"]["ring"]["width"] = 6
    page.set_input_files("#baLoad", {"name": "p.json", "mimeType": "application/json", "buffer": json.dumps(pipe).encode()})
    page.wait_for_function("document.getElementById('studioMsg').textContent.startsWith('Pipeline loaded')")
    assert page.is_checked("#baAlign") and page.is_checked("#baRing") and page.input_value("#baMethod") == "small-net" and "6 px wide" in page.inner_text("#baRingSay")
    page.set_input_files("#baLoad", {"name": "p.json", "mimeType": "application/json", "buffer": b'{"kind":"other"}'})
    page.wait_for_function("document.getElementById('studioMsg').textContent.includes('not a pipeline')")
    page.set_input_files("#baFiles", [str(f) for f in files])
    page.click("#baRun")
    page.wait_for_selector("#baOut:not([hidden])", timeout=90000)
    out = rows(page, "[data-ba='files']")
    assert [int(r["nuclei"]) for r in out] == [10, 10]
    key = next(k for k in out[0] if k.startswith("median_nucleus_over_ring") and k.endswith("2"))
    # The second channel is in the cytoplasm, so nucleus over ring is below 1. It looks nothing like the
    # nuclei, so the alignment step must leave it where it is instead of moving it by a false match.
    assert all(float(r[key]) < 0.6 for r in out), [r[key] for r in out]


def test_agentic_mode_does_more_jobs_and_aligns_on_request(server, browser, tmp_path):  # noqa: F811
    truth, _ = scene(4, n=12)
    from scipy import ndimage as ndi

    base = ndi.gaussian_filter(truth * 1500.0, 1.2) + 200
    tifffile.imwrite(tmp_path / "pair.tif", (np.stack([base, np.roll(base, 6, 1)]) + np.random.default_rng(0).normal(0, 12, (2, 256, 256))).clip(0).astype(np.uint16), imagej=True, metadata={"axes": "CYX"})
    p = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto(f"{server}/bionuclei-studio2.html")
    p.wait_for_selector("#asText")
    p.set_input_files("#studioFile", str(tmp_path / "pair.tif"))
    p.wait_for_selector("#presetBar:not([hidden])")

    def ask(text, mode="agentic"):
        p.check(f"input[name=asMode][value={mode}]")
        p.evaluate("document.querySelector('#asSummary').hidden = true")
        p.fill("#asText", text)
        p.click("#asPlanBtn")
        if mode == "assisted":
            p.click("#asRun")
        p.wait_for_selector("#asSummary:visible", timeout=90000)
        return p.inner_text("#asSummary")

    said = ask("Align the channels and measure the colocalisation", "assisted")
    assert "Largest shift 6" in said and "Pearson 0.9" in said
    p.select_option("#asModel", "small-net")
    said = ask("Analyse this image")
    assert "12 nuclei outlined, by the small network" in said and "Clark-Evans" in said and "Pearson" in said
    assert not errors, errors
    p.close()
