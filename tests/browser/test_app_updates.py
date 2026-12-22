"""Check for updates: each part of the app (website shell, Studio 1.x, Studio 2.0) has its own version and
offline copy, and one part can be updated without touching the others."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)
from test_app_offline import installed_page  # noqa: E402

DOCS = Path(__file__).resolve().parents[2] / "docs"
PARTS = json.loads((DOCS / "app-versions.json").read_text(encoding="utf-8"))["parts"]
OLD = "000000000000"


def caches_now(page):
    return sorted(page.evaluate("caches.keys()"))


def make_studio2_old(page):
    """Pretend this device holds an older Studio 2.0: rename its cache to an old version."""
    page.evaluate("""async ([cur, old]) => {
        const from = await caches.open(cur), to = await caches.open(old);
        for (const r of await from.keys()) await to.put(r, await from.match(r));
        await caches.delete(cur);
    }""", [f"bn-studio2-{PARTS['studio2']['version']}", f"bn-studio2-{OLD}"])


def test_every_part_up_to_date_after_install(server, browser):
    page, errors = installed_page(browser, server)
    page.click("#barUpdates")
    page.wait_for_selector("#appUpdates li[data-part='site']")
    states = page.eval_on_selector_all("#appUpdates li", "ls => ls.map(l => [l.dataset.part, l.dataset.state])")
    assert states == [["studio", "current"], ["studio2", "current"], ["site", "current"]], states
    assert "(this page)" in page.inner_text("#appUpdates li[data-part='studio']")
    assert "up to date" in page.inner_text("#appUpdates p[role=status]")
    assert not errors, errors
    page.close()


def test_updating_one_studio_leaves_the_others_alone(server, browser):
    page, errors = installed_page(browser, server)
    make_studio2_old(page)
    before = caches_now(page)
    site_name = f"bn-site-{PARTS['site']['version']}"
    site_before = set(page.evaluate("async (n) => (await (await caches.open(n)).keys()).map(r => r.url)", site_name))
    page.goto(f"{server}/bionuclei-studio2.html")
    page.click("#barUpdates")
    row = "#appUpdates li[data-part='studio2']"
    page.wait_for_selector(f"{row}[data-state='update']")
    assert "(this page)" in page.inner_text(row)
    assert page.eval_on_selector(f"#appUpdates li[data-part='studio']", "l => l.dataset.state") == "current"
    assert page.is_hidden("[data-update-all]"), "Update all appears only when two or more parts need it"
    page.click(f"{row} [data-update-part]")
    page.wait_for_selector(f"{row}[data-state='current']", timeout=30000)
    after = caches_now(page)
    assert f"bn-studio2-{OLD}" in before and f"bn-studio2-{OLD}" not in after
    assert f"bn-studio2-{PARTS['studio2']['version']}" in after
    # Studio 1.x and the website shell are the same caches as before, untouched.
    for k in ("studio", "site"):
        assert f"bn-{k}-{PARTS[k]['version']}" in before and f"bn-{k}-{PARTS[k]['version']}" in after
    site_after = set(page.evaluate("async (n) => (await (await caches.open(n)).keys()).map(r => r.url)", site_name))
    assert site_before <= site_after, "updating Studio 2.0 must not remove anything from the website shell's copy"
    held = page.evaluate("async (n) => (await (await caches.open(n)).keys()).map(r => r.url)", f"bn-studio2-{PARTS['studio2']['version']}")
    held = {u.split(server + "/", 1)[1] for u in held}
    assert not [u for u in PARTS["studio2"]["files"] if u not in held]
    assert "Reload" in page.inner_text("#appUpdates p[role=status]")
    assert not errors, errors
    page.close()


def test_update_all_and_a_failed_update_keeps_the_old_copy(server, browser):
    page, errors = installed_page(browser, server)
    make_studio2_old(page)
    page.evaluate("""async ([cur, old]) => {
        const from = await caches.open(cur), to = await caches.open(old);
        for (const r of await from.keys()) await to.put(r, await from.match(r));
        await caches.delete(cur);
    }""", [f"bn-studio-{PARTS['studio']['version']}", f"bn-studio-{OLD}"])
    # First try with the site unreachable for Studio files: the update must fail and keep the old copy.
    page.context.route("**/assets/studio2/**", lambda route: route.abort())
    page.goto(f"{server}/app.html")
    page.click("#appCheckUpdates")
    page.wait_for_selector("#appUpdates li[data-part='studio2'][data-state='update']")
    assert "(this page)" in page.inner_text("#appUpdates li[data-part='site']")
    page.click("#appUpdates li[data-part='studio2'] [data-update-part]")
    page.wait_for_function("document.querySelector(\"#appUpdates li[data-part='studio2'] [data-update-part]\").textContent === 'Try again'", timeout=30000)
    assert "previous copy is still in use" in page.inner_text("#appUpdates li[data-part='studio2']")
    names = caches_now(page)
    assert f"bn-studio2-{OLD}" in names and f"bn-studio2-{PARTS['studio2']['version']}" not in names
    page.context.unroute("**/assets/studio2/**")
    page.click("#appUpdates [data-update-all]")
    page.wait_for_function("[...document.querySelectorAll('#appUpdates li')].every(l => l.dataset.state === 'current')", timeout=60000)
    assert caches_now(page) == sorted(f"bn-{k}-{v['version']}" for k, v in PARTS.items())
    assert not errors, errors
    page.close()


def test_offline_check_says_so_and_keeps_working(server, browser):
    page, _ = installed_page(browser, server)
    page.context.set_offline(True)
    try:
        page.click("#barUpdates")
        page.wait_for_function("/Could not reach the site/.test(document.querySelector('#appUpdates p[role=status]').textContent)", timeout=15000)
        assert page.locator("#appUpdates li").count() == 0
    finally:
        page.context.set_offline(False)
        page.close()


def test_versions_file_is_never_served_from_the_cache():
    sw = (DOCS / "sw.js").read_text(encoding="utf-8")
    assert "app-versions.json')) return false" in sw
    assert "request.cache === 'reload'" in sw, "an update must download, not copy the old offline files"
    js = (DOCS / "assets" / "updates.js").read_text(encoding="utf-8")
    assert "fetch('app-versions.json', { cache: 'no-store', credentials: 'omit' })" in js
    assert js.count("fetch(") == 1, "the update check asks only for the versions file"
    for bad in ("sendBeacon", "XMLHttpRequest", "localStorage", "document.cookie", "http://", "https://"):
        assert bad not in js, bad


def test_narrow_screens_reach_updates_from_the_command_palette(server, browser):
    page = browser.new_page(viewport={"width": 1000, "height": 800})
    page.goto(f"{server}/bionuclei-studio2.html")
    assert page.is_hidden("#barUpdates")
    page.keyboard.press("Control+k")
    page.keyboard.type("Check for updates")
    page.keyboard.press("Enter")
    page.wait_for_selector("#appUpdates[open] li[data-part='studio2']", timeout=15000)
    assert "(this page)" in page.inner_text("#appUpdates li[data-part='studio2']")
    page.close()
