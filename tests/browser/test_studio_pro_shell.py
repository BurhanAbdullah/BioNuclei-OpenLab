"""Studio workstation layer: app bar chips, grouped rail, viewer tools, collapsible panels,
scale bar and keyboard shortcuts. Images here are the public sample or synthetic."""
from __future__ import annotations

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


def open_sample(page, server, width=1440, height=900):
    page.set_viewport_size({"width": width, "height": height})
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)


def test_model_chip_reports_only_a_real_check_and_lab_scripts_stay_off(server, browser):
    page = browser.new_page(service_workers="block")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    open_sample(page, server)
    chip = page.locator("#chipModel")
    assert chip.get_attribute("data-state") == "unchecked"
    assert chip.inner_text() == "Trained model: not checked"
    assert "Local processing" in page.inner_text("#chipLocal")
    # The Lab analyzer layers are not loaded on the Studio page.
    srcs = page.eval_on_selector_all("script[src]", "s => s.map(x => x.getAttribute('src'))")
    assert not [s for s in srcs if "bionuclei-progress" in s or "bionuclei-ui-guard" in s], srcs
    # Planned tools are marked and have no link.
    planned = page.locator("#studioSteps li.is-planned")
    assert planned.count() == 1, "Tracking shipped as Experimental, so only the assistant is marked, as being in 2.0"
    assert page.get_attribute("#studioSteps li[data-step=tracking] a", "href") == "#trackCard" and page.locator("#trackCard .st-exp").count() == 1
    assert page.locator("#studioSteps li.is-planned a").count() == 0
    assert not errors, errors


def test_viewer_tools_and_keyboard_shortcuts(server, browser):
    page = browser.new_page(service_workers="block")
    open_sample(page, server)
    page.click("#zoomActual")
    assert page.inner_text("#zoomLevel") == "100%"
    page.click("#fitView")
    fit = page.inner_text("#zoomLevel")
    page.keyboard.press("1")
    assert page.inner_text("#zoomLevel") == "100%"
    page.keyboard.press("f")
    assert page.inner_text("#zoomLevel") == fit
    page.keyboard.press("o")
    assert page.get_attribute("#overlayToggle", "aria-pressed") == "false"
    assert "st-no-overlays" in page.get_attribute("#canvasWrap", "class")
    page.keyboard.press("o")
    assert page.get_attribute("#overlayToggle", "aria-pressed") == "true"
    page.keyboard.press("c")
    assert page.get_attribute("#cropMode", "aria-pressed") == "true"
    page.keyboard.press("c")
    page.keyboard.press("?")
    assert page.is_visible("#keysDialog")
    page.click("#keysClose")
    assert not page.is_visible("#keysDialog")
    # Typing in a field does not trigger shortcuts.
    page.fill("#cropW", "")
    page.type("#cropW", "1")
    assert page.inner_text("#zoomLevel") == fit


def test_panels_collapse_and_the_rail_remembers(server, browser):
    page = browser.new_page(service_workers="block")
    open_sample(page, server)
    toggle = page.locator("#procCard > .st-collapse")
    assert toggle.get_attribute("aria-expanded") == "true"
    toggle.click()
    assert "is-collapsed" in page.get_attribute("#procCard", "class")
    assert not page.is_visible("#cropApply")
    # Reaching a collapsed panel from the rail opens it.
    page.click("#studioSteps a[href='#procCard']")
    assert page.is_visible("#cropApply")
    # Rail collapse is remembered across reloads (layout preference only).
    page.click("#railToggle")
    assert "st-rail-collapsed" in page.get_attribute("body", "class")
    page.reload(wait_until="networkidle")
    assert "st-rail-collapsed" in page.get_attribute("body", "class")
    stored = page.evaluate("localStorage.getItem('bionuclei.studio.layout.v1')")
    assert "railCollapsed" in stored and "data" not in stored.lower()
    page.click("#railToggle")


def test_scale_bar_follows_calibration_and_zoom(server, browser, tmp_path):
    img = tmp_path / "calibrated.tif"
    rng = np.random.default_rng(0)
    tifffile.imwrite(img, rng.integers(100, 4000, (256, 320), dtype=np.uint16), imagej=True,
                     resolution=(2.0, 2.0), metadata={"unit": "micron"})  # 0.5 um per pixel
    page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900})
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    page.set_input_files("#studioFile", str(img))
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    page.wait_for_selector("#scaleBar:not([hidden])", timeout=10000)
    page.click("#zoomActual")
    label = page.inner_text("#scaleBar span")
    width = page.eval_on_selector("#scaleBar i", "e => e.getBoundingClientRect().width")
    um = float(label.split()[0])
    assert label.endswith("µm")
    assert width == pytest.approx(um / 0.5, abs=1.5), "at 1:1 one image pixel is one screen pixel"
    # The sample image has no calibration, so no bar.
    page.click("#studioSample")
    page.wait_for_function("document.getElementById('barImage').textContent.includes('BBBC039')")
    assert not page.is_visible("#scaleBar")


def test_wide_layout_gives_the_viewer_most_of_the_screen(server, browser):
    page = browser.new_page(service_workers="block")
    open_sample(page, server, 1920, 1080)
    viewer = page.locator("#viewerCard").bounding_box()
    assert viewer["width"] > 1100 and viewer["height"] > 900
    tools = page.locator("#channelsCard").bounding_box()
    assert tools["x"] > viewer["x"] + viewer["width"]


def test_results_table_sorts_filters_and_follows_image_selection(server, browser, tmp_path):
    page = browser.new_page(service_workers="block", accept_downloads=True)
    open_sample(page, server)
    page.click("#morphRun")
    page.wait_for_selector("#morphTableWrap:not([hidden])", timeout=60000)
    total = int(page.inner_text("#morphCount").split()[0])
    headers = page.eval_on_selector_all("#morphTable thead th", "t => t.map(x => x.innerText.trim())")
    assert headers[:2] == ["Object", "Area px"]
    assert "Area µm²" not in headers, "the sample has no pixel size, so no physical columns"

    # Sort by area, largest first.
    page.click("#morphTable button[data-sort='area_px']")
    page.click("#morphTable button[data-sort='area_px']")
    assert page.get_attribute("#morphTable th:nth-child(2)", "aria-sort") == "descending"
    areas = [float(x) for x in page.eval_on_selector_all("#morphTable tbody tr td:nth-child(2)", "t => t.slice(0, 20).map(x => x.innerText.replace(/,/g, ''))")]
    assert areas == sorted(areas, reverse=True)

    # Filter by a condition, then by ids, then a mistake.
    page.fill("#morphFilter", "area > 800")
    kept = page.eval_on_selector_all("#morphTable tbody tr td:nth-child(2)", "t => t.map(x => +x.innerText.replace(/,/g, ''))")
    assert kept and all(a > 800 for a in kept)
    assert page.inner_text("#morphCount") == f"{len(kept)} of {total} objects"
    with page.expect_download() as d:
        page.click("#morphCsvShown")
    lines = open(d.value.path()).read().strip().splitlines()
    assert lines[0].startswith("object_id,area_px") and len(lines) == len(kept) + 1
    page.fill("#morphFilter", "3, 7")
    assert sorted(page.eval_on_selector_all("#morphTable tbody tr", "t => t.map(x => +x.dataset.id)")) == [3, 7]
    page.fill("#morphFilter", "area is big")
    assert page.is_visible("#morphFilterErr") and "Could not read" in page.inner_text("#morphFilterErr")
    page.fill("#morphFilter", "")

    # Columns can be shown and hidden.
    page.click(".st-colpick summary")
    page.check("#morphCols input[data-col='orientation_deg']")
    assert "Orientation °" in page.eval_on_selector_all("#morphTable thead th", "t => t.map(x => x.innerText.trim())")

    # Picking an object on the image selects its row and brings it into view.
    page.check("#morphCols input[data-col='centroid_x']")
    page.check("#morphCols input[data-col='centroid_y']")
    page.click(".st-colpick summary")
    cols = page.eval_on_selector_all("#morphTable thead th button", "t => t.map(x => x.dataset.sort)")
    row = page.eval_on_selector("#morphTable tbody tr:last-child", "t => [...t.children].map(c => c.innerText.replace(/,/g, ''))")
    oid, cx, cy = int(row[0]), float(row[cols.index("centroid_x")]), float(row[cols.index("centroid_y")])
    page.click("#morphSelect")
    box = page.locator("#studioCanvas").bounding_box()
    size = page.evaluate("[document.getElementById('studioCanvas').width, document.getElementById('studioCanvas').height]")
    page.mouse.click(box["x"] + (cx + 0.5) / size[0] * box["width"], box["y"] + (cy + 0.5) / size[1] * box["height"])
    page.wait_for_selector(f"#morphTable tr[data-id='{oid}'].is-selected", timeout=5000)
    visible = page.eval_on_selector("#morphTable tr.is-selected", "tr => { const w = tr.closest('.st-table-wrap').getBoundingClientRect(), r = tr.getBoundingClientRect(); return r.top >= w.top - 1 && r.bottom <= w.bottom + 1; }")
    assert visible, "the selected row scrolls into view"
    assert page.inner_text("#morphSelInfo").startswith(f"Object {oid}:")


def test_segment_stays_usable_after_leaving_a_slow_server_check(server, browser):
    page = browser.new_page(service_workers="block")
    open_sample(page, server)
    held = []
    page.route("**/health", lambda route: held.append(route))
    page.select_option("#morphModel", "bionuclei-unet")
    page.wait_for_timeout(300)
    page.select_option("#morphModel", "classical")
    assert held, "the check was sent"
    held[0].abort()
    page.wait_for_function("document.getElementById('chipModel').dataset.state !== 'checking'", timeout=10000)
    page.wait_for_timeout(200)
    assert page.is_enabled("#morphRun")


@pytest.mark.parametrize("width", [700, 900, 1000, 1150, 1300])
def test_fit_needs_no_scrollbar_and_the_bar_does_not_overlap(server, browser, width):
    page = browser.new_page(service_workers="block")
    open_sample(page, server, width=width, height=800)
    page.wait_for_timeout(300)
    assert page.evaluate("(() => { const w = document.getElementById('canvasWrap'); return [w.scrollHeight - w.clientHeight, w.scrollWidth - w.clientWidth]; })()") == [0, 0]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    brand, switch = (page.locator(s).bounding_box() for s in (".ws-brand span", ".st-verswitch"))
    assert brand["x"] + brand["width"] <= switch["x"]


@pytest.mark.parametrize("width", [1440, 1000, 390])
def test_zoom_keeps_the_shape_of_the_image(server, browser, width):
    """Zooming in once squeezed the image sideways, because the page limits canvas width."""
    page = browser.new_page(viewport={"width": width, "height": 900}, color_scheme="dark")
    page.goto(f"{server}/bionuclei-studio.html")
    page.click("#studioSample")
    page.wait_for_function("document.getElementById('channelList').children.length >= 1")
    stretch = """() => ['studioCanvas', 'overlayCanvas'].map(id => { const c = document.getElementById(id), r = c.getBoundingClientRect();
        return (r.width / c.width) / (r.height / c.height); })"""
    for _ in range(4):
        page.click("#zoomIn")
        assert page.evaluate(stretch) == pytest.approx([1, 1], abs=0.01)
    a, b = page.evaluate("['studioCanvas', 'overlayCanvas'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })")
    assert a == pytest.approx(b, abs=1), "the outlines sit on the image"
    wrap = page.evaluate("(() => { const w = document.getElementById('canvasWrap'); return [w.scrollWidth, w.clientWidth]; })()")
    assert wrap[0] > wrap[1], "a zoomed image can be scrolled sideways"
    # Dark theme: the Export button has readable text.
    assert page.evaluate("(() => { const c = getComputedStyle(document.getElementById('barExport')); return c.color !== c.backgroundColor; })()")
    page.close()
