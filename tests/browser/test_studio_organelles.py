"""Browser test of the Organelles step of Image Studio (multi-channel, 2-D, 3-D, time).

All images are SYNTHETIC and written here with fixed seeds: a 2-D time-lapse of moving
puncta (lysosomes), a 3-D Z-stack of mitochondria-like shapes, a fibre pattern, and a
two-channel time-lapse with lysosomes in one channel and mitochondria in the other. The
page must analyse them in the tab, offer the exports, and send no request with image
data anywhere.
"""
from __future__ import annotations

import csv
import io
import json

import numpy as np
import pytest
import tifffile

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

H, W = 96, 128
MOVERS = [(20, 15, 1.5, 0), (50, 15, 1.5, 0.3), (80, 100, -1.5, 0), (25, 100, 0, 0), (60, 64, 0, 0), (80, 40, 0, 0)]


def lysosome_frames(T=20, seed=1):
    """Six puncta: three move 1.5 px per frame in straight lines, three jitter in place."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:H, 0:W]
    frames = []
    for t in range(T):
        img = np.full((H, W), 100.0)
        for (y0, x0, vx, vy) in MOVERS:
            x, y = x0 + vx * t, y0 + vy * t
            if vx == 0 and vy == 0:
                x += rng.normal(0, 0.3)
                y += rng.normal(0, 0.3)
            img += 700 * np.exp(-((yy - y) ** 2 + (xx - x) ** 2) / (2 * 1.3**2))
        frames.append(rng.poisson(img))
    return np.array(frames, dtype=np.uint16)


def lysosome_movie(path, T=20):
    tifffile.imwrite(path, lysosome_frames(T)[:, None, None], imagej=True, resolution=(10, 10), metadata={"axes": "TZCYX", "unit": "um"})


def mito_plane():
    """Mitochondria channel: one long rod passing under the jittering lysosome at (25, 100)."""
    img = np.full((H, W), 60.0)
    img[24:27, 70:126] = 900
    img[70:73, 5:30] = 900
    return img


def two_channel_movie(path, T=8):
    lyso = lysosome_frames(T)
    mito = np.random.default_rng(5).poisson(np.broadcast_to(mito_plane(), (T, H, W))).astype(np.uint16)
    data = np.stack([lyso, mito], axis=1)  # T C Y X
    # OME-TIFF carries the channel names the Studio reads
    tifffile.imwrite(path, data, ome=True, metadata={"axes": "TCYX", "PhysicalSizeX": 0.1, "PhysicalSizeY": 0.1, "PhysicalSizeXUnit": "µm", "PhysicalSizeYUnit": "µm", "Channel": {"Name": ["LAMP1", "TOM20"]}})


def mito_stack(path):
    """A Z-stack with one rod, one ring (donut) and one punctum in the middle planes."""
    d, h, w = 9, 80, 120
    z, y, x = np.mgrid[0:d, 0:h, 0:w]
    vol = np.full((d, h, w), 60.0)
    rod = (np.abs(y - 20) <= 1.6) & (x >= 10) & (x <= 50) & (np.abs(z - 4) <= 1.6)
    ring = (np.abs(np.hypot(x - 85, y - 40) - 10) <= 1.6) & (np.abs(z - 4) <= 1.6)
    ball = np.hypot(np.hypot(x - 25, y - 60), z - 4) <= 2.2
    vol[rod | ring | ball] = 900
    vol = np.random.default_rng(2).poisson(vol)
    tifffile.imwrite(path, vol.astype(np.uint16)[None, :, None], imagej=True, resolution=(10, 10), metadata={"axes": "TZCYX", "unit": "um", "spacing": 0.1})


def fibres(path):
    yy, xx = np.mgrid[0:128, 0:128]
    img = np.full((128, 128), 80.0)
    for k in range(-7, 8):
        # lines at 30 degrees counter-clockwise from x, with y pointing up
        dist = np.abs((xx - 64) * np.sin(np.radians(30)) + (yy - 64) * np.cos(np.radians(30)) - 8 * k)
        img += 700 * np.exp(-dist**2 / (2 * 0.9**2)) * (np.hypot(xx - 64, yy - 64) < 58)
    tifffile.imwrite(path, np.random.default_rng(3).poisson(img).astype(np.uint16), imagej=True, resolution=(10, 10), metadata={"unit": "um"})


def open_page(server, browser, img):
    page = browser.new_page(viewport={"width": 1280, "height": 1000}, accept_downloads=True)
    errors, external = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("request", lambda r: r.url.startswith(server) or r.url.startswith(("data:", "blob:")) or external.append(r.url))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_selector("#orgBody:not([hidden])", timeout=15000)
    return page, errors, external


def only(page, *mods):
    for k in ["lysosome", "mito", "cristae", "er", "golgi", "cyto"]:
        page.set_checked(f"#on-{k}", k in mods)


def summary(page) -> dict:
    return dict(zip(page.locator("#orgSummary dt").all_inner_texts(), page.locator("#orgSummary dd").all_inner_texts()))


def run_and_wait(page):
    page.click("#orgRun")
    page.wait_for_selector("#orgResults:not([hidden])", timeout=120000)
    page.wait_for_function("!document.getElementById('orgRun').disabled", timeout=120000)


def download(page, selector):
    with page.expect_download() as dl:
        page.click(selector)
    return open(dl.value.path()).read()


def test_lysosome_tracking_2d_time_series(server, browser, tmp_path):
    img = tmp_path / "lyso.tif"
    lysosome_movie(img)
    page, errors, external = open_page(server, browser, img)
    only(page, "lysosome")
    assert page.is_checked("#orgAllT")
    page.fill("#orgDt", "2")
    page.click("[data-mod=lysosome] summary")
    page.fill("#lysosome-mint", "10")
    run_and_wait(page)
    s = summary(page)
    assert s["tracks"] == "6", s
    assert s["Dimensions"].startswith("2-D + time")
    rows = list(csv.DictReader(io.StringIO(download(page, "[data-csv=tracks]"))))
    speeds = sorted(float(r["mean_speed"]) for r in rows)
    # three movers at 1.5 px per 2 s = 0.75 px/s = 0.075 um/s with 0.1 um pixels
    assert all(abs(v - 0.075) / 0.075 < 0.15 for v in speeds[-3:]), speeds
    assert all(v < 0.04 for v in speeds[:3]), speeds
    assert sum(r["motion_class"] == "directed" for r in rows) == 3
    meta = json.loads(download(page, "#orgJson"))
    assert meta["status"] == "Experimental" and meta["analysis"]["frame_interval_s"] == 2
    assert not errors, errors
    assert not external, external
    page.close()


def test_two_channels_are_switched_on_by_name_and_compared(server, browser, tmp_path):
    img = tmp_path / "two.ome.tif"
    two_channel_movie(img)
    page, errors, external = open_page(server, browser, img)
    # LAMP1 and TOM20 switch on lysosomes and mitochondria with the right channels
    assert page.is_checked("#on-lysosome") and page.is_checked("#on-mito")
    assert not page.is_checked("#on-er") and not page.is_checked("#on-cyto")
    assert page.input_value("#ch-lysosome") == "0" and page.input_value("#ch-mito") == "1"
    page.click("[data-mod=lysosome] summary")
    page.fill("#lysosome-mint", "5")
    page.set_checked("#orgProx", True)
    page.fill("#orgProxD", "0.3")
    run_and_wait(page)
    tabs = page.locator("#orgTabs [data-tab]").all_inner_texts()
    assert tabs == ["Lysosomes", "Mitochondria", "Proximity"], tabs
    page.click("[data-tab=mito]")
    s = summary(page)
    assert s["Channel"].startswith("2.") and s["count rod"] == "2", s
    page.click("[data-tab=proximity]")
    rows = list(csv.DictReader(io.StringIO(download(page, "[data-csv=proximity]"))))
    lm = [r for r in rows if r["from"] == "Lysosomes" and r["to"] == "Mitochondria"]
    assert len(lm) == 8
    # one of six lysosomes sits on a rod in every frame
    assert all(abs(float(r["fraction_within"]) - 1 / 6) < 0.01 for r in lm), [r["fraction_within"] for r in lm]
    meta = json.loads(download(page, "#orgJson"))
    assert set(meta["modules"]) == {"lysosome", "mito"} and meta["modules"]["mito"]["channel_name"] == "TOM20"
    assert not errors, errors
    assert not external, external
    page.close()


def test_mitochondria_in_3d(server, browser, tmp_path):
    img = tmp_path / "mito.tif"
    mito_stack(img)
    page, errors, external = open_page(server, browser, img)
    only(page, "mito")
    page.set_checked("#org3d", True)
    run_and_wait(page)
    s = summary(page)
    assert s["Dimensions"] == "3-D", s
    assert (s["count rod"], s["count donut"], s["count punctate"]) == ("1", "1", "1"), s
    page.set_checked("#show-mito", False)
    assert not errors, errors
    assert not external, external
    page.close()


def test_cytoskeleton_orientation_2d(server, browser, tmp_path):
    img = tmp_path / "fibres.tif"
    fibres(img)
    page, errors, external = open_page(server, browser, img)
    assert not page.is_checked("#on-cyto")  # unnamed channel: nothing is switched on by itself
    assert page.is_disabled("#orgRun")
    only(page, "cyto")
    page.click("[data-mod=cyto] summary")
    page.select_option("#cyto-region", "all")
    run_and_wait(page)
    s = summary(page)
    assert abs(float(s["main direction deg"]) - 30) < 4, s
    assert float(s["order parameter"]) > 0.85, s
    assert not errors, errors
    assert not external, external
    page.close()


def test_batch_of_25_files_with_one_bad_file(server, browser, tmp_path):
    """The batch switch runs the switched-on modules on many files in one go. A file that is
    not a TIFF is listed under Problems and does not stop the batch."""
    first = tmp_path / "plate_00.ome.tif"
    two_channel_movie(first, T=6)
    files = [first]
    for i in range(1, 25):
        f = tmp_path / f"plate_{i:02d}.ome.tif"
        two_channel_movie(f, T=6)
        files.append(f)
    bad = tmp_path / "notes.tif"
    bad.write_text("not an image")
    page, errors, external = open_page(server, browser, first)
    assert page.is_checked("#on-lysosome") and page.is_checked("#on-mito")
    page.click("[data-mod=lysosome] summary")
    page.fill("#lysosome-mint", "5")
    page.set_checked("#orgProx", True)
    page.set_checked("#orgBatch", True)
    assert page.is_disabled("#orgRun")  # no files yet
    page.set_input_files("#orgBatchFiles", [str(f) for f in files] + [str(bad)])
    assert "26 files" in page.inner_text("#orgRun")
    page.click("#orgRun")
    page.wait_for_function("document.querySelector('#orgSummary dd') && document.querySelector('#orgSummary dd').textContent.includes('of 26')", timeout=300000)
    s = summary(page)
    assert s["Batch"] == "25 of 26 files analysed", s
    tabs = page.locator("#orgTabs [data-tab]").all_inner_texts()
    assert tabs == ["Lysosomes", "Mitochondria", "Proximity", "Problems (1)"], tabs
    rows = list(csv.DictReader(io.StringIO(download(page, "[data-csv=per_file]"))))
    assert len(rows) == 25 and {r["tracks"] for r in rows} == {"6"}, rows[:2]
    page.click("[data-tab=mito]")
    rows = list(csv.DictReader(io.StringIO(download(page, "[data-csv=per_file]"))))
    assert len(rows) == 25 and {r["count_rod"] for r in rows} == {"2"} and {r["channel_name"] for r in rows} == {"TOM20"}
    page.click("[data-tab=problems]")
    problems = list(csv.DictReader(io.StringIO(download(page, "[data-csv=problems]"))))
    assert [p["file"] for p in problems] == ["notes.tif"]
    meta = json.loads(download(page, "#orgJson"))
    assert meta["files"] == 26 and meta["analysed"] == 25
    assert not [e for e in errors if "notes.tif" not in e], errors
    assert not external, external
    page.close()


def five_channel_3d_movie(path, T=3):
    """3-D time-lapse, 9 planes, five named channels with scripted changes:
    LAMP1 four moving lysosomes; TOM20 a rod that splits at t=2 and a steady rod; Sec61 a
    tubule grid; GM130 a compact Golgi that scatters into pieces; phalloidin parallel fibres."""
    d, h, w = 9, 96, 128
    z, y, x = np.mgrid[0:d, 0:h, 0:w].astype(float)
    zc = 4
    rng = np.random.default_rng(9)
    movies = {k: [] for k in ["LAMP1", "TOM20", "Sec61", "GM130", "phalloidin"]}
    for t in range(T):
        lam = np.full((d, h, w), 80.0)
        for k, (y0, x0) in enumerate([(15, 15), (40, 20), (70, 30), (80, 100)]):
            cx = x0 + 3 * t
            lam += 800 * np.exp(-(((x - cx) ** 2 + (y - y0) ** 2) / (2 * 1.3**2) + (z - zc) ** 2 / (2 * 1.3**2)))
        movies["LAMP1"].append(lam)
        tom = np.full((d, h, w), 60.0)
        tube = lambda yy, x0, x1: (np.abs(y - yy) <= 1.6) & (x >= x0) & (x <= x1) & (np.abs(z - zc) <= 1.6)
        rod = tube(30, 20, 70) if t < 2 else (tube(30, 20, 41) | tube(30, 49, 70))
        tom[rod | tube(70, 60, 110)] = 900
        movies["TOM20"].append(tom)
        er = np.full((d, h, w), 50.0)
        grid = ((np.abs((x - 4) % 20 - 10) <= 1.2) | (np.abs((y - 4) % 20 - 10) <= 1.2)) & (np.abs(z - zc) <= 1.2)
        er[grid] = 800
        movies["Sec61"].append(er)
        go = np.full((d, h, w), 50.0)
        if t == 0:
            r = np.hypot(x - 64, y - 48)
            go[(r >= 6) & (r <= 11) & (np.abs(z - zc) <= 2)] = 900
        else:
            spread = 10 if t == 1 else 30
            for _ in range(12):
                a, rr = rng.uniform(0, 2 * np.pi), spread * np.sqrt(rng.uniform())
                go[np.hypot(np.hypot(x - 64 - rr * np.cos(a), y - 48 - rr * np.sin(a)), z - zc) <= 2] = 900
        movies["GM130"].append(go)
        ph = np.full((d, h, w), 60.0)
        ph[(np.abs((y - 2) % 8 - 4) <= 0.8) & (np.abs(z - zc) <= 1) & (x > 8) & (x < 120)] = 800
        movies["phalloidin"].append(ph)
    data = np.stack([np.stack(movies[k]) for k in movies], axis=2)  # T Z C Y X
    data = rng.poisson(data).astype(np.uint16)
    tifffile.imwrite(path, data, ome=True, metadata={"axes": "TZCYX", "PhysicalSizeX": 0.1, "PhysicalSizeY": 0.1, "PhysicalSizeZ": 0.1, "Channel": {"Name": list(movies)}})


def em_cristae_movie(path):
    """2-D EM-like time series: one mitochondrion with 7 dark cristae, then 4."""
    h, w = 80, 140
    yy, xx = np.mgrid[0:h, 0:w].astype(float)
    frames = []
    for n, spacing in [(7, 7), (4, 12)]:
        img = np.full((h, w), 500.0)
        e = ((xx - 70) / 55) ** 2 + ((yy - 40) / 22) ** 2
        img[e <= 1] = 800
        img[(e > 0.86) & (e <= 1)] = 250
        for k in range(n):
            u = -((n - 1) / 2) * spacing + k * spacing
            img[(np.abs(xx - 70 - u) <= 0.9) & (np.abs(yy - 40) < 22 * np.sqrt(np.clip(1 - (u / 55) ** 2, 0, None)) - 3)] = 250
        frames.append(ndimage_blur(img) + np.random.default_rng(len(frames)).normal(0, 10, img.shape))
    tifffile.imwrite(path, np.clip(frames, 0, 65535).astype(np.uint16)[:, None, None], imagej=True, metadata={"axes": "TZCYX"})


def ndimage_blur(img):
    from scipy import ndimage
    return ndimage.gaussian_filter(img, 0.7)


def test_every_module_in_3d_over_time_with_all_switches(server, browser, tmp_path):
    img = tmp_path / "five.ome.tif"
    five_channel_3d_movie(img)
    page, errors, external = open_page(server, browser, img)
    for k, c in [("lysosome", "0"), ("mito", "1"), ("er", "2"), ("golgi", "3"), ("cyto", "4")]:
        assert page.is_checked(f"#on-{k}") and page.input_value(f"#ch-{k}") == c, k
    assert not page.is_checked("#on-cristae")
    page.set_checked("#org3d", True)
    assert page.is_checked("#orgAllT")
    page.fill("#orgDt", "30")
    page.click("[data-mod=lysosome] summary")
    page.fill("#lysosome-mint", "3")
    page.set_checked("#orgProx", True)
    run_and_wait(page)
    tabs = page.locator("#orgTabs [data-tab]").all_inner_texts()
    assert tabs == ["Lysosomes", "Mitochondria", "ER", "Golgi", "Actin and microtubules", "Proximity"], tabs
    got = {}
    for k in ["lysosome", "mito", "er", "golgi", "cyto"]:
        page.click(f"[data-tab={k}]")
        s = summary(page)
        assert s["Dimensions"] == "3-D + time (3 points)", (k, s)
        trends = {r["measurement"]: r for r in csv.DictReader(io.StringIO(download(page, "[data-csv=trends]")))}
        assert all(r["slope_unit"] == "per minute" for r in trends.values()), k
        got[k] = (s, trends)
    assert got["lysosome"][0]["tracks"] == "4"
    assert int(got["mito"][0]["fission events"]) >= 1
    # every summary value is on screen, including the shape-change counts at the end
    assert "followed one to one" in got["mito"][0] and "class changes" in got["mito"][0], got["mito"][0]
    assert int(got["er"][0]["junctions"]) > 0
    assert float(got["golgi"][1]["elements"]["slope"]) > 0 and float(got["golgi"][1]["rms_radius"]["slope"]) > 0
    assert float(got["cyto"][0]["order parameter"]) > 0.8
    page.click("[data-tab=mito]")
    shape = list(csv.DictReader(io.StringIO(download(page, "[data-csv=shape_changes]"))))
    assert len(shape) >= 2  # the steady rod and the second rod are followed one to one
    events = list(csv.DictReader(io.StringIO(download(page, "[data-csv=events]"))))
    assert [e["type"] for e in events if e["to_frame"] == "2"].count("fission") == 1
    page.click("[data-tab=proximity]")
    prox = list(csv.DictReader(io.StringIO(download(page, "[data-csv=proximity]"))))
    assert {(r["from"], r["to"]) for r in prox} >= {("Lysosomes", "Mitochondria"), ("Mitochondria", "ER"), ("Golgi", "ER")}
    assert not errors, errors
    assert not external, external
    page.close()


def test_cristae_changes_over_time_2d(server, browser, tmp_path):
    img = tmp_path / "em.tif"
    em_cristae_movie(img)
    page, errors, external = open_page(server, browser, img)
    only(page, "cristae")
    page.click("[data-mod=cristae] summary")
    page.fill("#cristae-edge", "3")
    run_and_wait(page)
    s = summary(page)
    assert s["mitochondria followed"] == "1" and s["with fewer cristae"] == "1", s
    ch = list(csv.DictReader(io.StringIO(download(page, "[data-csv=cristae_changes]"))))
    assert len(ch) == 1 and ch[0]["cristae_from"] == "7" and ch[0]["cristae_to"] == "4" and ch[0]["cristae_count_change"] == "-3", ch
    assert not errors, errors
    assert not external, external
    page.close()


def test_frame_interval_from_the_file_fills_the_form(server, browser, tmp_path):
    rng = np.random.default_rng(4)
    arr = (100 + rng.normal(0, 3, (5, 32, 32))).astype(np.uint16)
    with_dt = tmp_path / "with_interval.tif"
    tifffile.imwrite(with_dt, arr, imagej=True, resolution=(10, 10), metadata={"axes": "TYX", "finterval": 2.5, "unit": "um"})
    page, errors, external = open_page(server, browser, with_dt)
    assert page.input_value("#orgDt") == "2.5"
    assert "2.5 s" in page.inner_text("#metaList")
    page.close()
    without = tmp_path / "no_interval.tif"
    tifffile.imwrite(without, arr, photometric="minisblack")
    page, errors2, _ = open_page(server, browser, without)
    assert page.input_value("#orgDt") == "", "no interval is invented when the file has none"
    assert not errors and not errors2, errors + errors2
    assert not external, external
    page.close()
