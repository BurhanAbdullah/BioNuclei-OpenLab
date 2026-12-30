"""A tool panel that loads late (a slow device) must still see nuclei outlined before it loaded.

Found on GitHub's runners: the Foci panel sometimes mounted after Segmentation had finished, and never
switched its nucleus source to the outlined objects.
"""
from __future__ import annotations

import pytest

pytest.importorskip("playwright.sync_api")
from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_studio_shell import open_sample  # noqa: E402


@pytest.mark.parametrize("path", ["bionuclei-studio.html", "bionuclei-studio2.html"])
def test_foci_panel_loaded_late_still_uses_outlined_nuclei(server, browser, path):  # noqa: F811
    context = browser.raw.new_context(viewport={"width": 1440, "height": 900}, service_workers="block", bypass_csp=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    def slow(route):
        # Serve the real module with a pause before it runs, so the panel mounts after Segmentation finishes.
        body = route.fetch().text()
        route.fulfill(status=200, content_type="text/javascript", body="await new Promise(r => setTimeout(r, 6000));\n" + body)

    page.route("**/assets/studio/foci-ui.js*", slow)
    try:
        page.goto(f"{server}/{path}")
        open_sample(page)
        page.click("#studioSteps a[href='#morphCard']")
        page.click("#morphRun")
        page.wait_for_function("/object/.test(document.getElementById('studioMsg').textContent)", timeout=30_000)
        assert page.evaluate("!document.getElementById('nucSource')"), "the Foci panel must still be loading at this point"
        page.wait_for_function("document.getElementById('nucSource')?.value === 'morph'", timeout=30_000)
        assert "Objects from Segmentation (" in page.inner_text("#nucSource option[value=morph]")
        assert not errors, errors
    finally:
        context.close()
