"""Four fluorescence channels and bright-field/DIC in a real browser, on Studio 1.x and 2.0.

The images are SYNTHETIC with known pixels. A field saved one file per channel (DAPI, FITC, TRITC,
Cy5, DIC) must open as one image named and ordered by dye, every analysis panel must offer every
channel, and Batch must measure one row per field with all four channels. No image leaves the device.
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

DYES = ["DAPI", "FITC", "TRITC", "Cy5"]
PAGES = ["bionuclei-studio.html", "bionuclei-studio2.html"]


def channels(seed, size=192):
    """Nuclei in DAPI, spots in FITC, a cytoplasm-like ring in TRITC, a few bright cells in Cy5."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:size, :size]
    dapi, fitc, tritc, cy5 = (np.full((size, size), v, float) for v in (100, 120, 90, 60))
    for cy in (48, 144):
        for cx in (48, 144):
            r2 = (yy - cy) ** 2 + (xx - cx) ** 2
            dapi[r2 <= 22**2] += 1200
            tritc[(r2 > 24**2) & (r2 <= 34**2)] += 500
            for dy, dx in ((-8, -6), (5, 9), (9, -9)):
                fitc += 900 * np.exp(-((yy - cy - dy) ** 2 + (xx - cx - dx) ** 2) / (2 * 1.3**2))
            if cx == 144:
                cy5[r2 <= 22**2] += 800
    return {d: rng.normal(p, 8).clip(0, 65535).astype(np.uint16) for d, p in zip(DYES, (dapi, fitc, tritc, cy5))}


def dic(seed, size=192):
    """Bright-field-like: bright lamp with a left-to-right gradient, dark nuclei."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:size, :size]
    img = 2000 + 10.0 * xx
    for cy in (48, 144):
        for cx in (48, 144):
            img[(yy - cy) ** 2 + (xx - cx) ** 2 <= 22**2] -= 700
    return rng.normal(img, 10).clip(0, 65535).astype(np.uint16)


def write(path, plane):
    tifffile.imwrite(path, plane, imagej=True, metadata={"axes": "YX"})
    return str(path)


@pytest.fixture(scope="module")
def field_files(tmp_path_factory):
    d = tmp_path_factory.mktemp("field")
    ch = channels(1)
    # Chosen out of order on purpose: Studio must put them in wavelength order.
    return {name: write(d / f"field01_{name}.tif", ch[name]) for name in ("Cy5", "TRITC", "DAPI", "FITC")}, ch


def studio(server, browser, path):  # noqa: F811
    context = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = context.new_page()
    p.errors, p.outside = [], []
    p.on("pageerror", lambda e: p.errors.append(str(e)))
    p.on("request", lambda r: r.url.startswith((server, "data:", "blob:")) or p.outside.append(r.url))
    p.goto(f"{server}/{path}")
    p.wait_for_function("!!window.BioNucleiStudio")
    return context, p


def opened(p):
    p.wait_for_function("!document.getElementById('studioWork').hidden && !!window.BioNucleiStudio.stack", timeout=60000)


def stack(p):
    return p.evaluate("""() => { const s = window.BioNucleiStudio.stack;
      return { sizeC: s.sizeC, dtype: s.dtype, names: s.channels.map(c => c.name), colors: s.channels.map(c => c.color),
               sums: s.planes.map(pl => pl.reduce((a, v) => a + v, 0)), source: s.source.name, files: (s.source.files || []).length,
               ops: s.history.map(h => h.operation) }; }""")


def options(p, sel):
    return p.evaluate(f"[...document.querySelectorAll('{sel} option')].map(o => o.textContent)")


@pytest.mark.parametrize("path", PAGES)
def test_four_channel_files_open_as_one_image_in_wavelength_order(server, browser, field_files, path):  # noqa: F811
    files, ch = field_files
    context, p = studio(server, browser, path)
    try:
        p.set_input_files("#studioFile", list(files.values()))
        opened(p)
        s = stack(p)
        assert s["sizeC"] == 4 and s["names"] == DYES and s["dtype"] == "uint16"
        assert s["colors"] == ["#0000ff", "#00ff00", "#ff0000", "#ff00ff"]
        assert s["sums"] == [int(ch[d].sum(dtype=np.int64)) for d in DYES]  # every channel's pixels, unchanged
        assert s["source"] == "field01" and s["files"] == 4
        assert "4 channels (DAPI, FITC, TRITC, Cy5) from 4 files" in p.inner_text("#studioMsg")
        # Every analysis panel offers all four channels by name.
        p.click("#studioSteps a[href='#fociCard']")
        p.wait_for_selector("#fociChannel option >> nth=3", state="attached")
        numbered = [f"{i + 1}. {d}" for i, d in enumerate(DYES)]
        for sel in ("#fociChannel", "#nucChannel"):
            assert options(p, sel) == numbered, (sel, options(p, sel))
        assert p.input_value("#nucChannel") == "0" and p.input_value("#fociChannel") == "1"  # DAPI found by name; spots on FITC
        p.click("#studioSteps a[href='#chromatinCard']")
        p.wait_for_selector("#chChannel option >> nth=3", state="attached")
        assert [o.split(". ", 1)[-1] for o in options(p, "#chChannel")] == DYES
        assert options(p, "#tlChannel") == numbered
        assert not p.errors, p.errors
        assert not p.outside, p.outside
    finally:
        context.close()


@pytest.mark.parametrize("path", PAGES)
def test_unnamed_four_channel_file_gets_dye_names_and_session_reopens(server, browser, tmp_path, path):  # noqa: F811
    ch = channels(2)
    hyper = tmp_path / "plate_A1.tif"
    tifffile.imwrite(hyper, np.stack([ch[d] for d in DYES]), imagej=True, metadata={"axes": "CYX"})
    context, p = studio(server, browser, path)
    try:
        p.set_input_files("#studioFile", str(hyper))
        opened(p)
        assert stack(p)["names"] == [f"Channel {i}" for i in range(1, 5)]
        p.click("#studioSteps a[href='#procCard']")
        p.click("#chFour")
        p.wait_for_function("window.BioNucleiStudio.stack.channels[0].name === 'DAPI'")
        s = stack(p)
        assert s["names"] == DYES and s["ops"][-1] == "rename_channels"
        assert s["sums"] == [int(ch[d].sum(dtype=np.int64)) for d in DYES]
        # Typed names, kept in the history and replayed from a saved session.
        p.fill("#chNames input[data-c='1']", "H3K9me3")
        p.click("#chNamesApply")
        p.wait_for_function("window.BioNucleiStudio.stack.channels[1].name === 'H3K9me3'")
        session = tmp_path / "s.json"
        with p.expect_download() as dl:
            p.click("#sessionSave")
        dl.value.save_as(session)
        p.click("#resetBtn")
        p.wait_for_function("window.BioNucleiStudio.stack.channels[0].name === 'Channel 1'")
        p.click("#sessionOpen")
        p.set_input_files("#sessionFile", str(session))
        p.wait_for_function("window.BioNucleiStudio.stack.channels[1].name === 'H3K9me3'", timeout=30000)
        assert stack(p)["names"] == ["DAPI", "H3K9me3", "TRITC", "Cy5"]
        assert not p.errors, p.errors
    finally:
        context.close()


@pytest.mark.parametrize("path", PAGES)
def test_dic_channel_is_found_adjusted_and_the_session_replays(server, browser, tmp_path, path):  # noqa: F811
    ch, tl = channels(3), dic(3)
    files = [write(tmp_path / "s1_DAPI.tif", ch["DAPI"]), write(tmp_path / "s1_DIC.tif", tl)]
    context, p = studio(server, browser, path)
    try:
        p.set_input_files("#studioFile", files)
        opened(p)
        assert stack(p)["names"] == ["DAPI", "DIC"]
        p.click("#studioSteps a[href='#procCard']")
        assert p.input_value("#tlChannel") == "1"  # the DIC channel is chosen by itself
        p.select_option("#tlFlatMethod", "surface")
        assert p.is_hidden("#tlFlatSizeLabel") and "No edge effect" in p.inner_text("#tlNote")
        p.check("#tlInvert")
        p.click("#tlPreview")
        assert p.get_attribute("#tlPreview", "aria-pressed") == "true"
        assert stack(p)["ops"][-1] == "merge_channels"  # a preview changes nothing
        p.click("#tlApply")
        p.wait_for_function("window.BioNucleiStudio.stack.history.at(-1).operation === 'transmitted_adjustment'", timeout=60000)
        s = stack(p)
        assert s["dtype"] == "float32" and s["sums"][0] == int(ch["DAPI"].sum(dtype=np.int64))  # DAPI untouched
        got = np.array(p.evaluate("Array.from(window.BioNucleiStudio.stack.planes[1])"), np.float64).reshape(tl.shape)
        # Surface flat-field then invert: the lamp gradient is gone, nuclei are now the bright objects.
        assert abs(got[:, 150:].mean() / got[:, :40].mean() - 1) < 0.1
        assert got[48, 48] > np.median(got)
        assert p.get_attribute("#tlPreview", "aria-pressed") == "false"
        session = tmp_path / "s.json"
        with p.expect_download() as dl:
            p.click("#sessionSave")
        dl.value.save_as(session)
        record = json.loads(session.read_text())
        assert [h["operation"] for h in record["history"]] == ["transmitted_adjustment"]  # the merge is the start, not a step
        p.click("#resetBtn")
        p.click("#sessionOpen")
        p.set_input_files("#sessionFile", str(session))
        p.wait_for_function("window.BioNucleiStudio.stack.dtype === 'float32'", timeout=60000)
        assert "pixels match" in p.inner_text("#studioMsg")
        assert not p.errors, p.errors
    finally:
        context.close()


@pytest.mark.parametrize("path", PAGES)
def test_batch_measures_one_row_per_field_from_channel_files(server, browser, tmp_path, path):  # noqa: F811
    root = tmp_path / "exp"
    for rep in (1, 2):
        d = root / "control" / f"rep{rep}"
        d.mkdir(parents=True)
        for k in (1, 2, 3):
            ch = channels(10 * rep + k)
            for name in DYES:
                write(d / f"field{k:02d}_{name}.tif", ch[name])
    (root / "control" / "rep2" / "field03_Cy5.tif").unlink()  # one field is missing a channel
    context, p = studio(server, browser, path)
    try:
        open_sample(p)  # the Batch tool appears once an image is open; its settings come from the panels
        p.click("#studioSteps a[href='#batchCard']")
        p.wait_for_selector("#baSpots", state="visible")
        p.set_input_files("#baFolder", str(root))
        say = p.inner_text("#baCount")
        assert "23 image files chosen" in say and "6 fields saved one file per channel (DAPI, FITC, TRITC, Cy5)" in say
        p.check("#baSpots")
        p.fill("#baSpot", "2")
        p.click("#baRun")
        p.wait_for_function("/files measured in/.test(document.querySelector('#baSay').textContent)", timeout=180_000)
        files = list(csv.DictReader(io.StringIO(saved(p, "[data-ba='files']"))))
        assert sorted(r["file"] for r in files) == ["exp/control/rep1/field01", "exp/control/rep1/field02", "exp/control/rep1/field03",
                                                     "exp/control/rep2/field01", "exp/control/rep2/field02"]
        assert all(int(r["channels"]) == 4 and int(r["nuclei"]) == 4 for r in files)
        for d in DYES:
            assert all(r[f"median_mean_{d}"] for r in files), d  # every channel measured in every nucleus
        assert all(abs(float(r["mean_spots_per_nucleus"]) - 3) < 0.01 for r in files)
        record = json.loads(saved(p, "[data-ba='json']"))
        assert record["channel_files"] == {"fields": 6, "channels": DYES}
        assert [e["file"] for e in record["errors"]] == ["exp/control/rep2/field03"]
        assert "most fields have DAPI, FITC, TRITC, Cy5" in record["errors"][0]["error"]
        assert not p.errors, p.errors
        assert not p.outside, p.outside
    finally:
        context.close()
