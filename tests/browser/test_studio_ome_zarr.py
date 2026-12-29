"""Studio opens an OME-Zarr folder chosen in the browser, and switches series in a bioformats2raw folder.
Datasets are the SYNTHETIC fixtures in tests/data/zarr, written by ome-zarr (scripts/make_zarr_fixtures.py)."""
from __future__ import annotations

import shutil
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

DATA = Path(__file__).resolve().parents[1] / "data" / "zarr"
INFO = "(() => { const s = window.BioNucleiStudio.stack; return { dims: [s.width, s.height, s.sizeC, s.sizeZ, s.sizeT], names: s.channels.map(c => c.name), cal: s.calibration, first: Array.from(s.planes[0].slice(0, 4)), format: s.source.format, series: s.source.seriesIndex }; })()"


def page(browser, server, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto(f"{server}/{path}")
    return ctx, p, errors


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_open_an_ome_zarr_folder(server, browser, path):  # noqa: F811
    ctx, p, errors = page(browser, server, path)
    try:
        assert p.is_visible("#studioZarrBtn")
        p.set_input_files("#studioZarr", str(DATA / "v04_tczyx_lz4_bitshuffle.zarr"))
        p.wait_for_function("window.BioNucleiStudio?.stack?.source?.format === 'OME-Zarr'", timeout=30000)
        info = p.evaluate(INFO)
        a = np.load(DATA / "v04_tczyx_lz4_bitshuffle.npy")
        assert info["dims"] == [27, 20, 2, 3, 2] and info["names"] == ["H2B", "Tubulin"]
        assert info["first"] == a[0, 0, 0, 0, :4].tolist()
        assert info["cal"]["x"] == pytest.approx(0.2) and info["cal"]["t"] == pytest.approx(30)
        assert "OME-Zarr 0.4" in p.inner_text("#metaNotes")
        assert not errors, errors
    finally:
        ctx.close()


def test_choose_a_series_in_a_bioformats2raw_folder(server, browser, tmp_path):  # noqa: F811
    d = tmp_path / "b2r.zarr"; d.mkdir()
    (d / ".zgroup").write_text('{"zarr_format": 2}')
    (d / ".zattrs").write_text('{"bioformats2raw.layout": 3}')
    shutil.copytree(DATA / "v04_yx_zstd.zarr", d / "0")
    shutil.copytree(DATA / "v05_czyx_zstd.zarr", d / "1")
    ctx, p, errors = page(browser, server, "bionuclei-studio.html")
    try:
        p.set_input_files("#studioZarr", str(d))
        p.wait_for_function("window.BioNucleiStudio?.stack?.source?.format === 'OME-Zarr'", timeout=30000)
        assert p.evaluate(INFO)["dims"] == [21, 21, 1, 1, 1]
        p.click("#studioSteps a[href='#inspCard']")
        assert p.is_visible("#seriesBox")
        p.select_option("#seriesPick", "1")
        p.wait_for_function("window.BioNucleiStudio.stack.source.seriesIndex === 1")
        info = p.evaluate(INFO)
        assert info["dims"] == [35, 26, 2, 3, 1] and info["names"] == ["DAPI", "Cy5"]
        assert info["first"] == np.load(DATA / "v05_czyx_zstd.npy")[0, 0, 0, :4].tolist()
        assert not errors, errors
    finally:
        ctx.close()


def test_an_unsupported_folder_says_why(server, browser):  # noqa: F811
    ctx, p, errors = page(browser, server, "bionuclei-studio.html")
    try:
        p.set_input_files("#studioZarr", str(DATA / "v05_sharded.zarr"))
        p.wait_for_function("/sharding/.test(document.getElementById('studioMsg').textContent)", timeout=30000)
        assert not errors, errors
    finally:
        ctx.close()
