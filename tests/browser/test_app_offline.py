"""Installed app: the service worker installs, and Image Studio works with the network off."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

DOCS = Path(__file__).resolve().parents[2] / "docs"
PRECACHE = json.loads(re.search(r"const PRECACHE = (\[.*?\]);", (DOCS / "sw.js").read_text(encoding="utf-8"), re.S).group(1))


def installed_page(browser, server):
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio.html")
    page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    page.reload()
    page.wait_for_function("!!navigator.serviceWorker.controller", timeout=20000)
    return page, errors


def test_service_worker_installs_and_precaches_the_app_shell(server, browser):
    page, errors = installed_page(browser, server)
    keys = page.evaluate("""async () => {
        const names = await caches.keys();
        const out = [];
        for (const n of names) for (const r of await (await caches.open(n)).keys()) out.push(r.url);
        return {names, out};
    }""")
    parts = json.loads((DOCS / "app-versions.json").read_text(encoding="utf-8"))["parts"]
    assert sorted(keys["names"]) == sorted(f"bn-{k}-{v['version']}" for k, v in parts.items()), "one cache per part, named by its version"
    for name, part in ((f"bn-{k}-{v['version']}", v) for k, v in parts.items()):
        held = page.evaluate("async (n) => (await (await caches.open(n)).keys()).map(r => r.url)", name)
        held = {u.split(server + "/", 1)[1] for u in held if u.startswith(server)}
        assert not [u for u in part["files"] if u not in held], name
    cached = {u.split(server + "/", 1)[1] for u in keys["out"] if u.startswith(server)}
    missing = [u for u in PRECACHE if u not in cached]
    assert not missing, missing
    assert all(u.startswith(server) for u in keys["out"]), "only this site's files may be cached"
    assert not errors, errors
    page.close()


def test_studio_runs_offline_after_install(server, browser):
    page, errors = installed_page(browser, server)
    page.context.set_offline(True)
    try:
        page.goto(f"{server}/bionuclei-studio.html?source=app")
        page.click("#studioSample")
        page.wait_for_function("document.getElementById('channelList').children.length >= 1", timeout=30000)
        page.wait_for_selector("#fociBody:not([hidden])")
        page.select_option("#nucSource", "threshold")
        page.click("#nucMake")
        page.wait_for_function("/^\\d+ nuclei/.test(document.getElementById('nucStatus').textContent)", timeout=30000)
        found = int(page.inner_text("#nucStatus").split()[0])
        assert found > 50, f"only {found} nuclei found offline on the sample"
        assert not errors, errors
    finally:
        page.context.set_offline(False)
        page.close()


def test_uncached_page_offline_shows_offline_screen(server, browser):
    page, _ = installed_page(browser, server)
    page.context.set_offline(True)
    try:
        page.goto(f"{server}/datasets.html")
        assert "You are offline" in page.inner_text("h1")
        assert page.is_visible("a[href='bionuclei-studio.html']")
    finally:
        page.context.set_offline(False)
        page.close()


def test_page_query_strings_are_not_stored(server, browser):
    page, _ = installed_page(browser, server)
    page.goto(f"{server}/bionuclei-studio.html?token=secret-value-123")
    keys = page.evaluate("""async () => {
        const out = [];
        for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(r.url);
        return out;
    }""")
    assert not any("secret-value-123" in k for k in keys), keys
    page.close()
