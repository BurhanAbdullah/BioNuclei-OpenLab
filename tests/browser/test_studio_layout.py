"""Layout customisation in Studio, in a real browser: panel side and width, density, tool bar, which tools
show, kept after a reload, and saved to or loaded from a file. Layout never changes an analysis."""
from __future__ import annotations

import json

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample  # noqa: E402


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_layout_changes_the_workstation_and_is_kept(server, browser, tmp_path, path):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True, service_workers="block")
    page = ctx.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        page.goto(f"{server}/{path}")
        open_sample(page)
        page.click("#studioSteps a[href='#morphCard']")
        before = page.evaluate("document.getElementById('viewerCard').getBoundingClientRect().x")
        page.click("#barLayout")
        page.wait_for_selector("#layoutDialog[open]")
        page.check("input[name=lySide][value=left]")
        viewer_x = page.evaluate("document.getElementById('viewerCard').getBoundingClientRect().x")
        tool_x = page.evaluate("document.getElementById('morphCard').getBoundingClientRect().x")
        assert tool_x < viewer_x and viewer_x > before, (before, viewer_x, tool_x)
        page.fill("#lyWidth", "520")
        page.dispatch_event("#lyWidth", "input")
        assert abs(page.evaluate("document.getElementById('morphCard').getBoundingClientRect().width") - 520) < 30
        page.check("input[name=lyDensity][value=compact]")
        page.check("input[name=lyRail][value=icons]")
        page.uncheck("#lyTools input[value=foci]")
        page.uncheck("#lyTools input[value=chromatin]")
        assert page.is_disabled("#lyTools input[value=open]")  # the way in cannot be hidden
        assert page.is_hidden("#studioSteps li[data-step=foci]") and page.is_hidden("#studioSteps li[data-step=chromatin]")
        assert page.evaluate("document.body.classList.contains('ly-compact') && document.body.classList.contains('ly-rail-icons')")
        with page.expect_download() as dl:
            page.click("#lySaveFile")
        saved = tmp_path / "layout.json"; dl.value.save_as(saved)
        record = json.loads(saved.read_text())
        assert record == {"bionuclei_layout": 1, "side": "left", "width": 520, "density": "compact", "rail": "icons", "hidden": ["foci", "chromatin"]}
        page.click("#layoutDialog button[value=close]")
        # Kept after a reload, and the tools still work.
        page.reload(); open_sample(page)
        assert page.evaluate("document.body.classList.contains('ly-panel-left')") and page.is_hidden("#studioSteps li[data-step=foci]")
        page.click("#studioSteps a[href='#morphCard']"); page.click("#morphRun")
        page.wait_for_function("(window.BioNucleiStudio.objects?.count || 0) > 100", timeout=60000)
        # Reset, then load the file back; a file that is not a layout changes nothing.
        page.click("#barLayout"); page.click("#lyReset")
        assert not page.evaluate("document.body.classList.contains('ly-panel-left')") and page.is_visible("#studioSteps li[data-step=foci]")
        bad = tmp_path / "bad.json"; bad.write_text(json.dumps({"side": "left"}))
        page.set_input_files("#lyLoadFile", str(bad))
        page.wait_for_function("/not a BioNuclei layout/.test(document.getElementById('lyMsg').textContent)")
        assert not page.evaluate("document.body.classList.contains('ly-panel-left')")
        page.set_input_files("#lyLoadFile", str(saved))
        page.wait_for_function("document.body.classList.contains('ly-panel-left')")
        assert page.is_hidden("#studioSteps li[data-step=chromatin]")
        assert not errors, errors
    finally:
        ctx.close()


def test_layout_values_from_a_file_are_cleaned(server, browser):  # noqa: F811
    page = browser.new_page(service_workers="block")
    page.goto(f"{server}/bionuclei-studio2.html")
    page.wait_for_function("!!window.BioNucleiStudio")
    got = page.evaluate("""async () => { const { cleanLayout } = await import('./assets/studio/layout.js');
      return cleanLayout({ side: 'top', width: 99999, density: 'x', rail: 'icons', hidden: ['open', 'foci', '<img src=x>', 'foci'] }); }""")
    assert got == {"side": "right", "width": 440, "density": "comfortable", "rail": "icons", "hidden": ["foci"]}
    page.close()
