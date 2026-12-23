"""The Install app button: shown in every browser, opens the browser's own window where there is one."""
from __future__ import annotations

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

PAGES = ["index.html", "bionuclei-studio.html", "bionuclei-studio2.html", "bionuclei-lab.html", "bionuclei-app.html", "bionuclei-use.html", "app.html", "results.html"]


@pytest.mark.parametrize("name", PAGES)
@pytest.mark.parametrize("width", [1440, 1280, 390])
def test_button_shows_and_explains_without_a_browser_offer(server, browser, name, width):  # noqa: F811
    page = browser.raw.new_page(viewport={"width": width, "height": 850}, service_workers="block")
    problems = []
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("console", lambda m: "Content Security Policy" in m.text and problems.append(m.text))
    page.goto(f"{server}/{name}")
    shown = page.locator("[data-install-app]:visible")
    if width == 390 and name in ("bionuclei-lab.html", "bionuclei-app.html"):
        assert shown.count() == 0  # no room in that bar on a phone; the home page has it
    else:
        shown.first.click()
        dialog = page.locator("dialog.app-install")
        assert dialog.is_visible() and dialog.locator("li").count() >= 2
        assert dialog.locator("a").get_attribute("href") == "bionuclei-use.html#install"
        dialog.locator("button").click()
        assert not dialog.is_visible()
    assert page.evaluate("document.documentElement.scrollWidth - innerWidth") <= 1
    assert not problems, problems
    page.close()


def test_the_browser_offer_is_used_once_and_the_button_goes_after_installing(server, browser):  # noqa: F811
    page = browser.new_page(service_workers="block")
    page.goto(f"{server}/index.html")
    page.evaluate("""() => { window.prompts = 0; const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => { window.prompts++; }; dispatchEvent(e); window.stopped = e.defaultPrevented; }""")
    button = page.locator("[data-install-app]:visible").first
    button.click()
    assert page.evaluate("[prompts, stopped, document.querySelectorAll('dialog.app-install[open]').length]") == [1, True, 0]
    button.click()  # the offer is spent, so the steps are shown instead of a dead button
    assert page.evaluate("prompts") == 1 and page.locator("dialog.app-install").is_visible()
    page.keyboard.press("Escape")
    page.evaluate("dispatchEvent(new Event('appinstalled'))")
    assert page.locator("[data-install-app]:visible").count() == 0


def test_the_button_is_absent_inside_the_installed_app(server, browser):  # noqa: F811
    page = browser.new_page(service_workers="block")
    page.add_init_script("const m = window.matchMedia; window.matchMedia = q => /display-mode: standalone/.test(q) ? { matches: true, addEventListener() {}, addListener() {} } : m.call(window, q)")
    page.goto(f"{server}/bionuclei-studio.html")
    assert page.locator("[data-install-app]:visible").count() == 0


@pytest.mark.parametrize("agent, touch, first", [
    ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", 5, "iPhone or iPad"),
    ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 5, "iPhone or iPad"),
    ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 0, "Safari on a Mac"),
    ("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0", 0, "Firefox"),
    ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0", 10, "Edge"),
    ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36", 0, "Chrome"),
    ("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36", 5, "Android"),
])
def test_steps_match_the_browser(server, browser, agent, touch, first):  # noqa: F811
    page = browser.new_page(service_workers="block")
    page.goto(f"{server}/results.html")
    assert page.evaluate("([a, t]) => BioNucleiInstall.steps(a, t)[0]", [agent, touch]) == first
