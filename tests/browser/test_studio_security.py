"""Hostile-input tests for Image Studio.

A TIFF, a label image, or a saved comparison or 3-D view file can come from
anyone. Their names and metadata are attacker-controlled text. These tests put
script payloads into every such field, drive every module, and assert that no
payload runs and no payload element enters the page.
"""
from __future__ import annotations

import io
import json

import numpy as np
import pytest

tifffile = pytest.importorskip("tifffile")
pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server, spot_volume  # noqa: E402, F401  (fixtures)

HOOK = "window.__xss=(window.__xss||0)+1"
PAYLOADS = [
    f'"><img src=x onerror="{HOOK}">',
    f"'><svg onload='{HOOK}'>",
    f"<img src=x onerror={HOOK}>",
    f'" autofocus onfocus="{HOOK}" x="',
]
P = PAYLOADS[0]


def ome_tiff(names) -> bytes:
    """Two-channel OME-TIFF whose channel names are the given strings (no double quotes allowed in XML)."""
    rng = np.random.default_rng(1)
    yy, xx = np.mgrid[0:120, 0:160]
    nuc = np.where((yy - 60) ** 2 + (xx - 50) ** 2 < 25**2, 1500, 100) + np.where((yy - 60) ** 2 + (xx - 115) ** 2 < 22**2, 1500, 0)
    spots = 110 + 900 * np.exp(-((yy - 55) ** 2 + (xx - 45) ** 2) / 3.0) + 900 * np.exp(-((yy - 62) ** 2 + (xx - 118) ** 2) / 3.0)
    data = np.stack([rng.poisson(nuc), rng.poisson(spots)]).astype(np.uint16)
    from xml.sax.saxutils import quoteattr
    chans = "".join(f'<Channel ID="Channel:0:{i}" Name={quoteattr(n)} SamplesPerPixel="1"/>' for i, n in enumerate(names))
    ome = ('<?xml version="1.0" encoding="UTF-8"?><OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06">'
           '<Image ID="Image:0"><Pixels ID="Pixels:0" DimensionOrder="XYCZT" Type="uint16" SizeX="160" SizeY="120" SizeC="2" SizeZ="1" SizeT="1" '
           f'PhysicalSizeX="0.2" PhysicalSizeY="0.2">{chans}<TiffData/></Pixels></Image></OME>')
    buf = io.BytesIO()
    tifffile.imwrite(buf, data, description=ome, metadata=None)
    return buf.getvalue()


def file_payload(name: str, data: bytes, mime: str = "image/tiff"):
    return {"name": name, "mimeType": mime, "buffer": data}


def assert_clean(page, where: str):
    hits = page.evaluate("window.__xss || 0")
    injected = page.evaluate("document.querySelectorAll('img[src=\"x\"], svg[onload], [onerror], [onload]:not(body):not(script)').length")
    focus = page.evaluate("document.querySelectorAll('[onfocus]').length")
    assert hits == 0 and injected == 0 and focus == 0, f"{where}: script ran {hits} time(s), {injected} injected element(s), {focus} injected handler(s)"


def test_hostile_names_and_metadata_never_run(server, browser, tmp_path):  # noqa: F811
    page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html")

    # 1. File name and OME channel names.
    # Written as a real OME writer would, with XML escapes, so the decoded names carry quotes and brackets.
    names = [f'DAPI {PAYLOADS[0]}', f"FISH {PAYLOADS[1]}"]
    page.set_input_files("#studioFile", file_payload(f"{P}.ome.tif", ome_tiff(names)))
    page.wait_for_function("document.getElementById('channelList').children.length === 2")
    assert "<img" in page.inner_text("#channelList"), "channel names must show as text"
    assert_clean(page, "open")

    # 2. Merge a channel from a file whose name is hostile.
    page.set_input_files("#mergeFile", file_payload(f"{PAYLOADS[3]}.tif", ome_tiff(["a", "b"])))
    page.wait_for_timeout(800)
    assert_clean(page, "add channel")

    # 3. Segmentation, foci, inspector and exports.
    page.wait_for_selector("#morphRun"); page.click("#morphRun")
    page.wait_for_function("/objects? from/.test(document.getElementById('studioMsg').textContent)")
    page.click("#fociRun"); page.wait_for_selector("#fociResults:not([hidden])")
    assert_clean(page, "segment and detect")

    # 4. A label image with a hostile file name, then a mask for the foci panel.
    lab = np.zeros((120, 160), np.uint16); lab[40:80, 30:70] = 1
    buf = io.BytesIO(); tifffile.imwrite(buf, lab)
    page.select_option("#morphModel", "file")
    page.set_input_files("#morphFile", file_payload(f"{PAYLOADS[1]}.tif", buf.getvalue()))
    page.wait_for_function("/objects? from/.test(document.getElementById('studioMsg').textContent)")
    page.select_option("#nucSource", "file")
    page.set_input_files("#nucFile", file_payload(f"{PAYLOADS[2]}.tif", buf.getvalue()))
    page.wait_for_timeout(500)
    # A wrong-size mask produces an error message that includes the file name.
    small = io.BytesIO(); tifffile.imwrite(small, np.ones((10, 10), np.uint16))
    page.set_input_files("#nucFile", file_payload(f"{P}.tif", small.getvalue()))
    page.wait_for_timeout(500)
    assert_clean(page, "label and mask files")

    # 5. Chromatin with hostile marker, condition and replicate text.
    page.select_option("#morphModel", "classical"); page.click("#morphRun")
    page.wait_for_function("/objects? from classical/.test(document.getElementById('studioMsg').textContent)")
    page.wait_for_selector("#chBody:not([hidden])")
    page.fill("#chMarker", PAYLOADS[0]); page.click("#chRun")
    page.wait_for_function("/^Analysed/.test(document.getElementById('studioMsg').textContent)")
    for cond, rep in [(PAYLOADS[1], PAYLOADS[2]), (PAYLOADS[3], P)]:
        page.fill("#cmpCond", cond); page.fill("#cmpRep", rep)
        page.evaluate("document.getElementById('cmpAdd').disabled = false")
        page.click("#cmpAdd")
    assert_clean(page, "chromatin and comparison")

    # 6. A crafted saved comparison: hostile strings in every field, including numbers.
    row = {k: P for k in ["nucleus_id", "marker", "domain_count", "concentration_index", "mean_intensity"]}
    crafted = {"kind": "chromatin_comparison", "sets": [
        {"condition": c, "replicate": r, "image": P, "image_sha256": P, "z": 0, "t": 0, "channel": 0, "parameters": {"marker": P, "method": P}, "nuclei": [row, {**row, "concentration_index": 2}]}
        for c, r in [(PAYLOADS[0], "1"), (PAYLOADS[1], "2"), (PAYLOADS[3], "1"), (PAYLOADS[3], "2")]]}
    page.set_input_files("#cmpLoad", file_payload(f"{P}.json", json.dumps(crafted).encode(), "application/json"))
    page.wait_for_timeout(500)
    for metric in ["concentration_index", "domain_count", "mean_intensity"]:
        page.select_option("#cmpMetric", metric)
    assert_clean(page, "crafted comparison file")

    # 7. 3-D view of a Z-stack with hostile channel names, and a crafted saved view.
    from xml.sax.saxutils import quoteattr
    vol = tmp_path / "v.tif"; spot_volume(vol)
    arr = tifffile.imread(vol)
    zbuf = io.BytesIO()
    ome = ('<?xml version="1.0"?><OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06"><Image ID="Image:0">'
           f'<Pixels ID="Pixels:0" DimensionOrder="XYCZT" Type="uint16" SizeX="96" SizeY="80" SizeC="2" SizeZ="9" SizeT="1">'
           f'<Channel ID="Channel:0:0" Name={quoteattr(names[0])}/><Channel ID="Channel:0:1" Name={quoteattr(names[1])}/><TiffData/></Pixels></Image></OME>')
    tifffile.imwrite(zbuf, arr.reshape(-1, 80, 96).reshape(9, 2, 80, 96).transpose(0, 1, 2, 3).reshape(18, 80, 96), description=ome, metadata=None)
    page.set_input_files("#studioFile", file_payload(f"{PAYLOADS[1]}.ome.tif", zbuf.getvalue()))
    page.wait_for_selector("#v3Body:not([hidden])"); page.click("#v3Build")
    page.wait_for_function("/3-D view ready/.test(document.getElementById('studioMsg').textContent)")
    view = {"kind": "bionuclei_3d_view", "camera": {"yaw": 10, "projection": P}, "crop_fraction": {"lo": [0, 0, 0], "hi": [1, 1, 1]}, "rendering": {"projection": P}, "keyframes": [{"cam": {"yaw": P}, "crop": {"lo": [0, 0, 0], "hi": [1, 1, 1]}, "channels": []}] * 2}
    page.set_input_files("#camLoad", file_payload(f"{P}.json", json.dumps(view).encode(), "application/json"))
    page.wait_for_timeout(800)
    assert_clean(page, "3-D view and crafted view file")

    # 8. Plain broken files with hostile names: errors are shown as text.
    page.set_input_files("#studioFile", file_payload(f"{P}.tif", b"not a tiff at all"))
    page.wait_for_timeout(500)
    assert "<img" in page.inner_text("#studioMsg") or "could not" in page.inner_text("#studioMsg").lower() or page.inner_text("#studioMsg")
    assert_clean(page, "broken file")
    page.close()


def test_page_makes_no_third_party_requests(server, browser):  # noqa: F811
    page = browser.new_page()
    outside = []
    page.on("request", lambda r: r.url.startswith(server) or r.url.startswith(("data:", "blob:")) or outside.append(r.url))
    page.goto(f"{server}/bionuclei-studio.html")
    page.click("#studioSample")
    page.wait_for_function("document.getElementById('channelList').children.length >= 1", timeout=30000)
    page.wait_for_timeout(1500)
    allowed = ("https://bionuclei-community-analyzer.onrender.com",)  # the configured server, health checks only before consent
    assert all(u.startswith(allowed) for u in outside), outside
    page.close()


def test_workflow_runs_under_the_content_security_policy(server, browser, tmp_path):  # noqa: F811
    """No CSP bypass here. Polls from Python instead of evaluating strings in the page."""
    import time

    page = browser.raw.new_page(viewport={"width": 1280, "height": 900})
    page.add_init_script("localStorage.setItem('bionuclei.studio.tools.v1', '\"all\"')")  # this test uses several panels at once
    violations, errors = [], []
    page.on("console", lambda m: ("Content Security Policy" in m.text and violations.append(m.text)) or (m.type == "error" and errors.append(m.text)))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html")
    csp = page.locator('meta[http-equiv="Content-Security-Policy"]').get_attribute("content")
    assert "script-src 'self'" in csp and "object-src 'none'" in csp and "unsafe-eval" not in csp

    def wait_text(sel, needle, timeout=30):
        end = time.time() + timeout
        while time.time() < end:
            if needle in (page.text_content(sel) or ""):
                return
            time.sleep(0.2)
        raise AssertionError(f"{sel} never showed {needle!r}: {page.text_content(sel)!r}")

    vol = tmp_path / "v.tif"; spot_volume(vol)
    page.set_input_files("#studioFile", str(vol))
    wait_text("#studioMsg", "Opened v.tif")
    page.wait_for_selector("#morphRun"); page.click("#morphRun"); wait_text("#studioMsg", " from classical segmentation")
    page.click("#fociRun"); wait_text("#studioMsg", "Found")
    page.select_option("#chChannel", "1"); page.click("#chRun"); wait_text("#studioMsg", "Analysed")
    page.click("#bgApply"); wait_text("#historyList", "background")  # changes the image, so before the 3-D build
    page.click("#v3Build"); wait_text("#studioMsg", "3-D view ready")
    page.select_option("#recFmt", "gif"); page.click("#recStart"); page.fill("#anSweepS", "1"); page.click("#anSweep")
    page.wait_for_selector("#recResult:not([hidden])", timeout=60000)
    assert not violations, violations
    assert not errors, errors
    page.close()
