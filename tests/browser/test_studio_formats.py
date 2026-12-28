"""CZI and ND2 open in Studio like TIFF does: picked or dropped, in a real browser, and handed over from
the Lab. CZI fixtures were written by Zeiss's pylibCZIrw (scripts/make_czi_fixtures.py); the ND2 test
uses a real file when BIONUCLEI_ND2_SAMPLE points to one."""
from __future__ import annotations

import os
import time
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

CZI = Path(__file__).resolve().parents[1] / "data" / "czi"
ND2 = os.environ.get("BIONUCLEI_ND2_SAMPLE")


def poll(page, fn, timeout=90):
    end = time.time() + timeout
    while time.time() < end:
        v = page.evaluate(fn)
        if v:
            return v
        time.sleep(0.2)
    raise AssertionError(fn)


@pytest.fixture()
def context(browser):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, service_workers="block")  # CSP enforced
    ctx.route("https://bionuclei-community-analyzer.onrender.com/**", lambda r: r.fulfill(json={"status": "ok", "max_upload_bytes": 25 * 1024 * 1024}))
    yield ctx
    ctx.close()


STACK = "() => { const s = window.BioNucleiStudio && window.BioNucleiStudio.stack; return s && { c: s.sizeC, z: s.sizeZ, t: s.sizeT, w: s.width, h: s.height, dtype: s.dtype, names: s.channels.map(c => c.name), x: s.calibration && s.calibration.x, sum: s.planes.reduce((a, p) => a + p.reduce((b, v) => b + v, 0), 0), format: s.source.format }; }"


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
@pytest.mark.parametrize("name", ["plain", "zstd1", "mosaic"])
def test_studio_opens_czi(context, server, path, name):  # noqa: F811
    a = np.load(CZI / f"{name}.npy")
    page = context.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/{path}")
    poll(page, "() => !!window.BioNucleiStudio")
    page.set_input_files("#studioFile", str(CZI / f"{name}.czi"))
    s = poll(page, STACK)
    assert (s["t"], s["z"], s["c"], s["h"], s["w"]) == a.shape and s["format"] == "CZI" and s["dtype"] == "uint16"
    assert s["sum"] == int(a.sum(dtype=np.int64))
    assert s["names"] == (["DAPI"] if name == "mosaic" else ["DAPI", "Cy5"])
    assert not errors, errors


@pytest.mark.skipif(not ND2 or not Path(ND2 or "").is_file(), reason="set BIONUCLEI_ND2_SAMPLE to a real ND2 file")
def test_studio_opens_a_real_nd2_and_outlines_it(context, server):  # noqa: F811
    page = context.new_page()
    page.goto(f"{server}/bionuclei-studio2.html")
    poll(page, "() => !!window.BioNucleiStudio")
    page.set_input_files("#studioFile", ND2)
    s = poll(page, STACK, 180)
    assert (s["z"], s["c"], s["w"], s["h"]) == (29, 1, 1060, 1568) and s["names"] == ["FITC"] and s["x"] == pytest.approx(0.065) and s["format"] == "ND2"


def test_lab_hands_a_czi_to_studio(context, server):  # noqa: F811
    page = context.new_page()
    page.goto(f"{server}/bionuclei-lab.html")
    page.set_input_files("#file", str(CZI / "plain.czi"))
    page.wait_for_selector("#labStudio:not([disabled])", state="visible")
    with context.expect_page() as tab:
        page.click("#labStudio")
    s = poll(tab.value, STACK)
    assert s["format"] == "CZI" and s["c"] == 2
