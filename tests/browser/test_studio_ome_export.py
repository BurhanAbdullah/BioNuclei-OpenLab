"""Studio's Export panel saves OME-TIFF from the browser; tifffile (an independent reader) checks the file."""
from __future__ import annotations

import pytest

pytest.importorskip("playwright.sync_api")
import numpy as np  # noqa: E402
import tifffile  # noqa: E402

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample  # noqa: E402


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_export_ome_tiff_from_the_sample(server, browser, path, tmp_path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_sample(p)
        p.click("#studioSteps a[href='#exportCard']")
        with p.expect_download() as d:
            p.click("#expOme")
        assert d.value.suggested_filename.endswith(".ome.tif")
        out = tmp_path / "x.ome.tif"; d.value.save_as(out)
        info = p.evaluate("(() => { const s = window.BioNucleiStudio.stack; return { w: s.width, h: s.height, c: s.sizeC, sum: s.planes[0].reduce((a, b) => a + b, 0), name: s.channels[0].name }; })()")
        with tifffile.TiffFile(out) as f:
            assert f.is_ome
            arr = f.series[0].asarray()
            assert f'Name="{info["name"]}"' in f.ome_metadata
        assert arr.shape[-2:] == (info["h"], info["w"]) and int(np.asarray(arr, dtype=np.int64).reshape(-1, info["h"], info["w"])[0].sum()) == info["sum"]
        assert not errors, errors
    finally:
        ctx.close()
