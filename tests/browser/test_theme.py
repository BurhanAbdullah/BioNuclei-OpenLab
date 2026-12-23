"""Light and dark theme on the workspace pages: follows the system, the button switches and remembers."""
from __future__ import annotations

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

PAGES = ["bionuclei-studio.html", "bionuclei-app.html", "bionuclei-lab.html"]


def _state(page):
    return page.evaluate("""() => ({
        theme: document.documentElement.dataset.theme,
        body: getComputedStyle(document.body).backgroundColor,
        text: getComputedStyle(document.querySelector('h1, h2')).color,
        button: document.getElementById('themeToggle')?.textContent,
        pressed: document.getElementById('themeToggle')?.getAttribute('aria-pressed'),
    })""")


@pytest.mark.parametrize("name", PAGES)
def test_theme_follows_system_and_the_button_choice_is_remembered(server, browser, name):
    for scheme, expected, body in (("light", "light", "rgb(255, 255, 255)"), ("dark", "dark", "rgb(18, 18, 22)")):
        ctx = browser.new_context(color_scheme=scheme)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"{server}/{name}", wait_until="networkidle")
        s = _state(page)
        assert s["theme"] == expected and s["body"] == body, s
        assert s["button"] == ("Light theme" if expected == "dark" else "Dark theme")
        page.click("#themeToggle")
        flipped = _state(page)
        assert flipped["theme"] != expected and flipped["body"] != body and flipped["text"] != s["text"]
        assert flipped["pressed"] == ("true" if flipped["theme"] == "dark" else "false")
        page.reload(wait_until="networkidle")
        assert _state(page)["theme"] == flipped["theme"], "the choice is kept across reloads"
        assert not errors, errors
        ctx.close()


def test_lab_progress_heading_and_text_do_not_overlap(server, browser):
    page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900})
    page.goto(f"{server}/bionuclei-app.html", wait_until="load")
    boxes = page.evaluate("""() => {
      const box = document.createElement('div');
      box.innerHTML = '<div class="section-head"><div class="eyebrow">Live analysis</div><h3>A heading that is long enough to wrap</h3><p class="muted">Text under it.</p></div>';
      document.body.append(box);
      return ['h3', 'p'].map(s => { const r = box.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom]; });
    }""")
    assert boxes[0][1] <= boxes[1][0], boxes
