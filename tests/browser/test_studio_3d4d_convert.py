"""3-D panel: images that are not yet a Z-stack can be converted to 3-D or 4-D in one step."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest
import tifffile

pytest.importorskip("playwright.sync_api")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


def open_stack(browser, server, path):
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html")
    page.set_input_files("#studioFile", str(path))
    page.wait_for_selector("body.has-image", timeout=30000)
    page.wait_for_selector("#v3Need:not([hidden])", timeout=15000)
    return page, errors


def write_imagej(path, data, axes):
    tifffile.imwrite(path, data.astype(np.uint16), imagej=True, metadata={"axes": axes})


def test_time_points_become_a_z_stack(server, browser, tmp_path):
    img = tmp_path / "t_only.tif"
    write_imagej(img, np.random.default_rng(1).integers(0, 4000, (6, 40, 48)), "TYX")
    page, errors = open_stack(browser, server, img)
    page.click("[data-v3conv=t2z]")
    page.wait_for_selector("#v3Body:not([hidden])", timeout=15000)
    assert page.is_hidden("#v3Need")
    page.click("#v3Build")
    page.wait_for_selector("#v3Main:not([hidden])", timeout=30000)
    assert not errors, errors
    page.close()


def test_mixed_pages_split_into_z_and_time_for_4d(server, browser, tmp_path):
    img = tmp_path / "pages.tif"
    write_imagej(img, np.random.default_rng(2).integers(0, 4000, (12, 32, 32)), "TYX")
    page, errors = open_stack(browser, server, img)
    page.fill("#v3Zper", "4")
    page.click("[data-v3conv=zt]")
    page.wait_for_selector("#v3Body:not([hidden])", timeout=15000)
    page.click("#v3Build")
    page.wait_for_selector("#v3Main:not([hidden])", timeout=30000)
    assert page.is_visible("#anTime"), "4-D: the time series must be playable"
    assert page.get_attribute("#v3T", "max") == "2"
    assert not errors, errors
    page.close()


def test_uneven_split_is_refused_with_a_message(server, browser, tmp_path):
    img = tmp_path / "pages7.tif"
    write_imagej(img, np.random.default_rng(3).integers(0, 4000, (12, 32, 32)), "TYX")
    page, _ = open_stack(browser, server, img)
    page.fill("#v3Zper", "5")
    page.click("[data-v3conv=zt]")
    page.wait_for_function("document.querySelector('.v3-convmsg').textContent.includes('do not split evenly')")
    assert page.is_visible("#v3Need")
    page.close()


def test_single_plane_explains_there_is_no_depth(server, browser):
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.goto(f"{server}/bionuclei-studio.html")
    page.click("#studioSample")
    page.wait_for_selector("#v3Need:not([hidden])", timeout=30000)
    assert "no depth" in page.inner_text("#v3Need")
    assert page.locator("[data-v3conv]").count() == 0
    page.close()
