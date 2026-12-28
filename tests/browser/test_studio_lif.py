"""Studio opens a Leica LIF file in the browser and switches between its series.

A SYNTHETIC two-series file is built with the same helper as tests/test_lif_reader.py; when
BIONUCLEI_LIF_SAMPLES names the readlif test artifacts, the real three-series XZ file is opened too.
"""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

_spec = importlib.util.spec_from_file_location("lif_reader_tests", Path(__file__).resolve().parents[1] / "test_lif_reader.py")
lr = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(lr)

DIMS = "(() => { const s = window.BioNucleiStudio.stack; return [s.width, s.height, s.sizeC, s.sizeZ, s.sizeT, s.source.seriesIndex, s.source.format]; })()"


def open_file(p, f):
    p.set_input_files("#studioFile", str(f))
    p.wait_for_function("window.BioNucleiStudio?.stack?.source?.format === 'LIF'", timeout=30000)


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_open_a_lif_file_and_choose_another_series(server, browser, path, tmp_path):  # noqa: F811
    a, dims, chans, data = lr.two_channel_xyz()
    small = np.arange(4 * 6, dtype=np.uint16).reshape(4, 6) * 100
    second = ("small one", [(1, 6, 2, 5e-6, "m"), (2, 4, 12, 3e-6, "m")], [(16, 0, "Gray")], small.tobytes())
    f = lr.lif(tmp_path / "two.lif", [("stack", dims, chans, data), second])
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, bypass_csp=True, service_workers="block")
    p = ctx.new_page(); errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    try:
        p.goto(f"{server}/{path}")
        open_file(p, f)
        assert p.evaluate(DIMS) == [7, 5, 2, 3, 1, 0, "LIF"]
        p.click("#studioSteps a[href='#inspCard']")
        assert p.is_visible("#seriesBox")
        assert p.locator("#seriesPick option").all_inner_texts() == ["1. stack", "2. small one"]
        p.select_option("#seriesPick", "1")
        p.wait_for_function("window.BioNucleiStudio.stack.source.seriesIndex === 1")
        assert p.evaluate(DIMS) == [6, 4, 1, 1, 1, 1, "LIF"]
        assert p.evaluate("Array.from(window.BioNucleiStudio.stack.planes[0].slice(0, 3))") == [0, 100, 200]
        assert p.input_value("#seriesPick") == "1"
        # Opening the sample afterwards hides the picker: it belongs to the LIF file only.
        p.click("#studioSample") if p.is_visible("#studioSample") else p.evaluate("document.getElementById('studioSample').click()")
        p.wait_for_function("window.BioNucleiStudio.stack.source.format !== 'LIF'", timeout=30000)
        assert p.is_hidden("#seriesBox")
        assert not errors, errors
    finally:
        ctx.close()


def test_real_xz_file_series(server, browser):  # noqa: F811
    folder = os.environ.get("BIONUCLEI_LIF_SAMPLES")
    found = sorted(Path(folder).rglob("xz-example.lif")) if folder else []
    if not found:
        pytest.skip("set BIONUCLEI_LIF_SAMPLES to the readlif test artifacts")
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, bypass_csp=True, service_workers="block")
    p = ctx.new_page()
    try:
        p.goto(f"{server}/bionuclei-studio.html")
        open_file(p, found[0])
        assert p.evaluate(DIMS)[:5] == [128, 128, 2, 1, 20]
        p.click("#studioSteps a[href='#inspCard']")
        p.select_option("#seriesPick", "1")
        p.wait_for_function("window.BioNucleiStudio.stack.source.seriesIndex === 1")
        assert p.evaluate(DIMS)[:5] == [128, 128, 2, 23, 1]
        assert "XZ scan" in p.inner_text("#metaNotes")
    finally:
        ctx.close()
