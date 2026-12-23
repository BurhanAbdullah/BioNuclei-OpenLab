"""Studio workstation shell: the image stays in view beside the tools on wide screens, the rail
follows the tool in view, the top bar forwards undo and redo, and the status bar shows messages."""
from __future__ import annotations

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


def test_viewer_stays_in_view_and_rail_follows_the_tools(server, browser):
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    assert page.inner_text("#barImage") == "No image open"
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    assert "BBBC039" in page.inner_text("#barImage") and "696 × 520" in page.inner_text("#barImage")

    page.click("#studioSteps a[href='#organelleCard']")
    page.wait_for_timeout(1500)
    box = page.locator("#viewerCard").bounding_box()
    assert 0 <= box["y"] < 200, "the image stays in view while a tool lower down is used"
    org = page.locator("#organelleCard").bounding_box()
    assert org["x"] > box["x"] + box["width"], "tools sit beside the image on wide screens"
    assert page.locator("#studioSteps li[data-step='organelles']").get_attribute("class").find("is-current") >= 0

    page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_timeout(600)
    current = page.eval_on_selector("#studioSteps li.is-current", "li => li.dataset.step")
    assert current in ("view3d", "batch", "export"), current  # the last tools on the page
    assert not errors, errors


def test_top_bar_undo_redo_and_status_bar(server, browser):
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    assert page.is_disabled("#barUndo") and page.is_disabled("#barRedo")
    assert "Opened" in page.inner_text(".st-statusbar")
    page.fill("#cropW", "200")
    page.fill("#cropH", "150")
    page.click("#cropApply")
    page.wait_for_function("!document.getElementById('barUndo').disabled", timeout=30000)
    assert page.inner_text("#barHistory") == "History: 1 operation"
    page.click("#barUndo")
    page.wait_for_function("document.getElementById('barUndo').disabled", timeout=30000)
    assert page.inner_text("#barHistory") == "History: original image"
    assert not page.is_disabled("#barRedo")
    page.keyboard.press("Control+Shift+Z")
    page.wait_for_function("!document.getElementById('barUndo').disabled", timeout=30000)


def test_small_screens_keep_one_column(server, browser):
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    width = page.evaluate("document.documentElement.scrollWidth")
    assert width <= 392, f"no sideways scrolling on a phone, page is {width} px wide"
    assert page.locator(".st-statusbar").bounding_box()["height"] <= 48
