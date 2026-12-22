"""The workstation shell, Phenotype and Spatial in Image Studio, with the default settings."""
from __future__ import annotations

import csv
import json

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
from scipy.spatial import cKDTree  # noqa: E402

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


@pytest.fixture
def page(server, browser):  # noqa: F811
    context = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    p = context.new_page()
    p.errors, p.outside = [], []
    p.on("pageerror", lambda e: p.errors.append(str(e)))
    p.on("request", lambda r: r.url.startswith((server, "data:", "blob:")) or p.outside.append(r.url))
    p.goto(f"{server}/bionuclei-studio.html")
    yield p
    assert not p.errors, p.errors
    assert not p.outside, p.outside
    context.close()


def open_sample(page):
    page.click("#studioSample")
    page.wait_for_selector("#presetBar:not([hidden])")


def segment(page):
    page.click("#studioSteps a[href='#morphCard']")
    page.click("#morphRun")
    page.wait_for_selector("#phBody:not([hidden])", state="attached", timeout=60000)


def shown(page):
    return page.evaluate("[...document.querySelectorAll('#studioMain .ws-card')].filter(c => c.id !== 'viewerCard' && c.getClientRects().length).map(c => c.id)")


def saved(page, button):
    with page.expect_download() as d:
        page.click(button)
    return open(d.value.path(), encoding="utf-8").read()


def test_one_tool_shows_at_a_time_and_every_tool_can_be_reached(page):
    open_sample(page)
    assert shown(page) == ["morphCard"]
    for href in page.evaluate("[...document.querySelectorAll('#studioSteps a')].filter(a => a.getClientRects().length).map(a => a.getAttribute('href'))"):
        page.click(f"#studioSteps a[href='{href}']")
        assert shown(page) == [href[1:]], href
        assert page.evaluate("document.querySelectorAll('#studioSteps li.is-current').length") == 1
        # The number in the toolbar is the number on the panel.
        label = page.evaluate("h => document.querySelector(h + ' .ws-label')?.textContent || ''", href)
        if label.startswith("Step"):
            at = page.evaluate("h => [...document.querySelectorAll('#studioSteps a')].filter(a => a.getClientRects().length).findIndex(a => a.getAttribute('href') === h) + 1", href)
            assert label.startswith(f"Step {at} "), (href, label, at)
    page.click("#barExport")
    assert shown(page) == ["exportCard"]
    page.click("#toolsMode")
    assert len(shown(page)) > 8
    page.reload()
    open_sample(page)
    assert len(shown(page)) > 8, "the choice is remembered"
    page.click("#toolsMode")
    assert len(shown(page)) == 1


def test_a_command_or_tour_step_opens_the_panel_it_needs(page):
    open_sample(page)
    page.keyboard.press("Control+k")
    page.keyboard.type("Go to Spatial")
    page.keyboard.press("Enter")
    assert shown(page) == ["spatialCard"]


def test_presets_fill_in_settings_and_do_not_run_anything(page):
    open_sample(page)
    page.click("#presetBar >> text=Large nuclei")
    assert page.input_value("#morphMinArea") == "400" and page.input_value("#morphSeed") == "18"
    assert page.evaluate("window.BioNucleiStudio.labelLayer.state.exists") is False
    page.click("#presetBar >> text=Fine spots")
    assert shown(page) == ["fociCard"] and page.input_value("#fociDiam") == "3"
    page.fill("#fociDiam", "6")
    page.click("#presetAdd")
    page.fill("#presetName", '<img src=x onerror="document.title=1">')
    page.keyboard.press("Enter")
    page.reload()
    open_sample(page)
    assert page.locator("#presetBar img").count() == 0 and page.title() != "1"
    page.click("#presetBar [data-m='0']")
    assert page.input_value("#fociDiam") == "6"
    stored = page.evaluate("localStorage.getItem('bionuclei.studio.presets.v1')")
    assert "BBBC" not in stored, "no file names are kept"
    page.click("#presetBar [data-x='0']")
    assert page.locator("#presetBar [data-m]").count() == 0


def test_phenotype_gates_count_colour_and_export(page):
    open_sample(page)
    segment(page)
    rows = page.evaluate("window.BioNucleiStudio.nucleiTool.result.rows.map(r => ({ id: r.object_id, a: r.area_px, m: r[Object.keys(r).find(k => /^mean_/.test(k))] }))")
    area, mean = np.array([r["a"] for r in rows]), np.array([r["m"] for r in rows])
    page.click("#studioSteps a[href='#phenoCard']")
    page.fill("#phGX", "700")
    page.fill("#phGY", "600")
    page.keyboard.press("Tab")
    hi_a, hi_m = area >= 700, mean >= 600
    want = [int((hi_a & hi_m).sum()), int((~hi_a & hi_m).sum()), int((~hi_a & ~hi_m).sum()), int((hi_a & ~hi_m).sum())]
    table = lambda: [int(t) for t in page.locator("#phClasses tbody td:nth-child(2)").all_inner_texts()]  # noqa: E731
    assert table() == want and sum(want) == len(rows)

    # Drag a gate with the mouse, then move it with the keyboard.
    b = page.locator("[data-gate='x'] line.hit").bounding_box()
    x, y = b["x"] + b["width"] / 2, b["y"] + 4
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 40, y, steps=3)
    page.mouse.up()
    dragged = float(page.input_value("#phGX"))
    assert dragged > 750
    page.keyboard.press("ArrowLeft")
    assert float(page.input_value("#phGX")) < dragged
    assert table()[0] + table()[3] == int((area >= float(page.input_value("#phGX"))).sum())

    # Classes are painted on the image, under the outlines.
    page.check("#phPaint")
    page.wait_for_timeout(150)
    centre = page.evaluate("""() => { const s = window.BioNucleiStudio, L = s.objects.labels, w = s.stack.width, g = document.getElementById('overlayCanvas').getContext('2d');
        const r = s.nucleiTool.result.rows.find(r => r.area_px > 400 && L[Math.round(r.centroid_y) * w + Math.round(r.centroid_x)] === r.object_id);
        return [...g.getImageData(Math.round(r.centroid_x), Math.round(r.centroid_y), 1, 1).data, s.phenotype.classOf(r.object_id).colour]; }""")
    colour = [int(v) for v in centre[4][4:-1].split(",")]
    assert centre[3] > 60 and np.allclose(centre[:3], colour, atol=4)

    # A point selects its nucleus, and the Object tab shows its numbers.
    page.locator("#phPlot circle").nth(10).dispatch_event("pointerdown")
    page.wait_for_selector("#dkObject:not([hidden])")
    assert page.inner_text("#dkObject h3") == f"Nucleus {rows[10]['id']}"
    assert page.evaluate("window.BioNucleiStudio.labelLayer.state.selected") == rows[10]["id"]
    page.click("#dkObject [data-go='1']")
    page.wait_for_function("id => document.querySelector('#dkObject h3').textContent === 'Nucleus ' + id", arg=rows[11]["id"])

    page.fill("#phClasses input >> nth=0", "=SUM(A1)")
    out = list(csv.DictReader(saved(page, "#phCsv").splitlines()))
    gate = float(page.input_value("#phGX"))
    assert len(out) == len(rows)
    for r, a, m in zip(out, area, mean):
        assert (r["class"] == "'=SUM(A1)") == bool(a >= gate and m >= 600), "a name that starts with = cannot run as a formula"
    gates = json.loads(saved(page, "#phJson"))
    assert gates["status"] == "Experimental" and gates["x"] == {"column": "area_px", "gate": gate}
    assert sum(c["nuclei"] for c in gates["classes"]) == len(rows)


def test_spatial_numbers_match_scipy_on_the_sample(page):
    open_sample(page)
    segment(page)
    xy = np.array(page.evaluate("window.BioNucleiStudio.nucleiTool.result.rows.map(r => [r.centroid_x, r.centroid_y])"))
    page.click("#studioSteps a[href='#spatialCard']")
    page.fill("#spR", "50")
    page.click("#spRun")
    tree = cKDTree(xy)
    near = tree.query(xy, k=2)[0][:, 1]
    out = list(csv.DictReader(saved(page, "#spCsv").splitlines()))
    assert np.allclose([float(r["nearest_distance_px"]) for r in out], near, atol=1e-5)
    assert [int(r["neighbours"]) for r in out] == [len(v) - 1 for v in tree.query_ball_point(xy, 50)]
    summary = json.loads(saved(page, "#spJson"))
    assert summary["links"] == len(tree.query_pairs(50)) and summary["status"] == "Experimental"
    assert summary["clark_evans"] == pytest.approx(near.mean() * 2 * np.sqrt(len(xy) / (696 * 520)), rel=1e-6)
    assert sum(m["observed"] for m in summary["mixing"]) == summary["links"]
    # A changed gate makes the old summary unsavable, so it cannot be mistaken for the new one.
    page.click("#studioSteps a[href='#phenoCard']")
    page.fill("#phGX", "500")
    page.click("#studioSteps a[href='#spatialCard']")
    page.click("#spJson")
    assert "Press Measure again" in page.inner_text("#studioMsg")


def test_nuclei_of_another_image_are_not_gated_or_measured(page, tmp_path):
    tifffile = pytest.importorskip("tifffile")
    open_sample(page)
    segment(page)
    page.click("#studioSteps a[href='#spatialCard']")
    page.click("#spRun")
    page.check("#spLines")
    other = tmp_path / "other.tif"
    tifffile.imwrite(other, np.full((520, 696), 200, np.uint16))
    page.set_input_files("#studioFile", str(other))
    page.wait_for_function("document.getElementById('barImage').textContent.startsWith('other.tif')")
    page.wait_for_selector("#spNone:not([hidden])")
    assert "another image" in page.inner_text("#spNone") and not page.is_visible("#spRun")
    page.click("#studioSteps a[href='#phenoCard']")
    assert "another image" in page.inner_text("#phNone") and not page.is_visible("#phPlot")
    painted = page.evaluate("(() => { const c = document.getElementById('overlayCanvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return d.some(v => v); })()")
    assert not painted, "nothing from the first image is drawn on the second"


def test_project_tab_minimap_and_image_only(page):
    open_sample(page)
    segment(page)
    page.click("#dkProjectTab")
    assert "outlined" in page.inner_text("#dkProject") and "Not run" in page.inner_text("#dkProject")
    page.click("#dkProject [data-card='fociCard']")
    assert shown(page) == ["fociCard"]
    assert not page.is_visible("#miniMap")
    page.click("#zoomIn")
    page.click("#zoomIn")
    page.wait_for_selector("#miniMap:not([hidden])")
    middle = page.evaluate("(() => { const w = document.getElementById('canvasWrap'); return [(w.scrollLeft + w.clientWidth / 2) / w.scrollWidth, (w.scrollTop + w.clientHeight / 2) / w.scrollHeight]; })()")
    assert middle == pytest.approx([0.5, 0.5], abs=0.05), "zooming keeps the middle in place"
    b = page.locator("#miniMap").bounding_box()
    page.mouse.click(b["x"] + b["width"] - 3, b["y"] + b["height"] - 3)
    assert page.evaluate("(() => { const w = document.getElementById('canvasWrap'); return w.scrollLeft + w.clientWidth >= w.scrollWidth - 2; })()")
    before = page.locator("#canvasWrap").bounding_box()["width"]
    page.keyboard.press("i")
    page.wait_for_timeout(100)
    assert page.locator("#canvasWrap").bounding_box()["width"] > before + 300 and not page.is_visible("#studioSteps") and shown(page) == []
    page.keyboard.press("Escape")
    assert page.is_visible("#studioSteps") and shown(page) == ["fociCard"]


@pytest.mark.parametrize("width", [390, 1000])
def test_small_screens_keep_the_long_page(server, browser, width):  # noqa: F811
    context = browser.raw.new_context(viewport={"width": width, "height": 850}, bypass_csp=True)
    page = context.new_page()
    page.goto(f"{server}/bionuclei-studio.html")
    page.click("#studioSample")
    page.wait_for_function("document.body.classList.contains('has-image')")
    assert len(shown(page)) > 8
    assert page.evaluate("document.documentElement.scrollWidth - innerWidth") <= 1
    context.close()


def test_shell_phenotype_and_spatial_run_under_the_content_security_policy(server, browser):  # noqa: F811
    """No CSP bypass here, so a blocked style or script would be reported."""
    page = browser.raw.new_page(viewport={"width": 1440, "height": 900})
    problems = []
    page.on("console", lambda m: m.type == "error" and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html")
    page.click("#studioSample")
    page.click("#presetBar >> text=Small nuclei")
    page.click("#presetBar [data-p='0']")
    page.click("#morphRun")
    page.locator("#phPlot circle").first.wait_for(state="attached")
    page.click("#studioSteps a[href='#phenoCard']")
    page.check("#phPaint")
    page.click("#studioSteps a[href='#spatialCard']")
    page.click("#spRun")
    page.check("#spLines")
    assert page.locator("#spOut table tbody tr").count() >= 3
    assert page.evaluate("getComputedStyle(document.querySelector('.ph-classes i')).backgroundColor") == "rgb(230, 159, 0)"
    assert not problems, problems
    page.close()


def test_views_side_tabs_and_diagrams(page, tmp_path):  # noqa: F811
    tifffile = pytest.importorskip("tifffile")
    rng, yy, xx = np.random.default_rng(0), *np.mgrid[:200, :240]
    a = np.full((200, 240), 200.0)
    for cy in (40, 100, 160):
        for cx in (40, 100, 160, 210):
            a[(yy - cy) ** 2 + (xx - cx) ** 2 <= rng.uniform(9, 15) ** 2] = rng.uniform(900, 2000)
    tifffile.imwrite(tmp_path / "two.tif", rng.normal(np.stack([a, a[::-1] * 0.5]), 15).clip(0).astype(np.uint16), imagej=True, metadata={"axes": "CYX"})
    page.set_input_files("#studioFile", str(tmp_path / "two.tif"))
    page.wait_for_selector("#presetBar:not([hidden])")
    assert page.inner_text("#viewLabel") == "Overlay"
    page.click("#viewBar [data-v='c1']")
    page.wait_for_function("document.getElementById('viewLabel').textContent === 'Channel 2'")
    assert page.evaluate("window.BioNucleiStudio.display.map(d => d.visible)") == [False, True]
    page.click("#side-images")
    assert page.locator("#sidePanel canvas").count() == 3 and shown(page) == []
    page.click("#sidePanel [data-solo='-1']")
    page.wait_for_function("document.getElementById('viewLabel').textContent === 'Overlay'")
    page.click("#side-diagrams")
    assert "Outline the nuclei first" in page.inner_text("#sidePanel")
    segment(page)  # choosing a tool brings the Tool tab back
    assert page.get_attribute("#side-tool", "aria-selected") == "true" and shown(page) == ["morphCard"]
    page.click("#side-diagrams")
    assert page.locator(".bn-card").count() == 2 and page.locator(".bn-card >> nth=0 >> circle").count() == 12
    line = page.locator(".bn-card >> nth=0 >> [data-line='x']")
    value = float(line.get_attribute("aria-valuenow"))
    line.focus()
    page.keyboard.press("ArrowRight")
    assert float(page.get_attribute(".bn-card >> nth=0 >> [data-line='x']", "aria-valuenow")) > value
    shares = [float(t[:-1]) for t in page.locator(".bn-card >> nth=0 >> .ph-pc").all_text_contents()]
    assert sum(shares) == pytest.approx(100, abs=0.3)
    page.locator(".bn-card >> nth=0 >> circle").nth(3).dispatch_event("pointerdown")
    chosen = page.evaluate("window.BioNucleiStudio.labelLayer.state.selected")
    assert chosen
    page.click("#dgAdd")
    assert page.locator(".bn-card").count() == 3
    page.click(".bn-card >> nth=2 >> [data-do='remove']")
    page.click("#side-raw")
    assert page.locator("#sidePanel tbody tr").count() == 12 and page.locator("#sidePanel tr.is-selected").get_attribute("data-id") == str(chosen)
    assert page.evaluate("document.documentElement.scrollWidth - innerWidth") <= 0
    page.click("#viewBar [data-v='lab']")
    page.wait_for_function("window.BioNucleiStudio.labelLayer.state.visible === false")
