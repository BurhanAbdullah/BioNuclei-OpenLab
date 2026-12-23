"""Installed app start: welcome screen with sign in, create account, guest and offline Studio."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

DOCS = Path(__file__).resolve().parents[2] / "docs"
API = "https://bionuclei-community-analyzer.onrender.com"


def start_url() -> str:
    return json.loads((DOCS / "manifest.webmanifest").read_text(encoding="utf-8"))["start_url"].lstrip("./")


def test_app_opens_on_welcome_screen_with_every_choice(server, browser):
    page = browser.new_page(viewport={"width": 420, "height": 860})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/{start_url()}")
    for name in ("Sign in", "Create account", "Continue as guest", "Image Studio"):
        assert page.get_by_role("link", name=name).first.is_visible(), name
    assert page.evaluate("document.querySelector('.app-start-logo').naturalWidth") > 0
    icons = json.loads((DOCS / "manifest.webmanifest").read_text(encoding="utf-8"))["icons"]
    for icon in icons:
        r = page.request.get(f"{server}/{icon['src']}")
        assert r.status == 200 and len(r.body()) > 100, icon["src"]
    assert not errors, errors
    page.close()


@pytest.mark.parametrize("choice,tab,field", [("Sign in", "signin", "loginEmail"), ("Create account", "signup", "signupEmail")])
def test_sign_in_and_create_account_open_the_matching_form(server, browser, choice, tab, field):
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.goto(f"{server}/{start_url()}")
    page.get_by_role("link", name=choice).click()
    page.wait_for_selector(f'[data-access-tab="{tab}"][aria-selected="true"]')
    assert page.is_visible(f"#{field}")
    page.wait_for_function(f"document.activeElement && document.activeElement.id === '{field}'", timeout=10000)
    page.close()


def test_continue_as_guest_starts_a_guest_session(server, browser):
    # page.route misses requests that pass through the site service worker, and the
    # request then reaches the real server (CI, Dec 2026). Block it so the mock holds.
    page = browser.new_page(viewport={"width": 1280, "height": 900}, service_workers="block")
    calls = []

    def fake(route):
        calls.append(route.request.method + " " + route.request.url.split(API, 1)[1])
        if route.request.url.endswith("/guest-session"):
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"guest_token": "g" * 43, "mode": "guest", "persisted": False}))
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"status": "ok", "checkpoint_available": True}))
    page.route(f"{API}/**", fake)
    page.goto(f"{server}/{start_url()}")
    page.get_by_role("link", name="Continue as guest").click()
    page.wait_for_selector("#workspace:not([hidden])", timeout=15000)
    assert page.is_hidden("#access")
    assert "POST /guest-session" in calls
    page.close()


def test_welcome_screen_and_studio_work_offline(server, browser):
    page = browser.new_page(viewport={"width": 420, "height": 860})
    page.goto(f"{server}/{start_url()}")
    page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    page.reload()
    page.wait_for_function("!!navigator.serviceWorker.controller", timeout=20000)
    page.context.set_offline(True)
    try:
        page.goto(f"{server}/{start_url()}")
        assert page.is_visible("[data-offline-note]")
        assert page.get_attribute("a[href^='bionuclei-app.html?access=signin']", "aria-disabled") == "true"
        page.click("a.app-start-studio")
        page.wait_for_url("**/bionuclei-studio.html")
        page.wait_for_load_state("load")
        page.wait_for_timeout(800)
        page.click("#studioSample")
        page.wait_for_function("document.getElementById('channelList').children.length >= 1", timeout=30000)
    finally:
        page.context.set_offline(False)
        page.close()
