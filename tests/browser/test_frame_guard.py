"""Clickjacking guard (docs/assets/frame-guard.js): a page framed by another site hides itself; a frame from
this same site still shows. The other site is a second local server on another port, so another origin."""
from __future__ import annotations

import functools
import http.server
import threading

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


@pytest.fixture
def attacker(tmp_path):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(tmp_path))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield tmp_path, f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()


@pytest.mark.parametrize("page", ["index.html", "bionuclei-lab.html", "bionuclei-studio.html", "v2/ai.html"])
def test_another_site_cannot_frame_our_pages(server, browser, attacker, page):  # noqa: F811
    root, origin = attacker
    # A sandboxed frame without top navigation: the guard cannot escape it, so it must at least hide the page.
    (root / "evil.html").write_text(f'<!doctype html><iframe id="f" sandbox="allow-scripts allow-same-origin allow-forms" src="{server}/{page}" width="800" height="600"></iframe>')
    ctx = browser.raw.new_context(service_workers="block")  # the real page policy stays on
    p = ctx.new_page()
    try:
        p.goto(f"{origin}/evil.html")
        frame = p.frame_locator("#f")
        frame.locator("html").wait_for(state="attached")
        p.wait_for_timeout(500)
        f = next(fr for fr in p.frames if fr.url.startswith(server))
        assert f.evaluate("getComputedStyle(document.documentElement).display") == "none", page
    finally:
        ctx.close()


def test_an_ordinary_cross_site_frame_is_hidden_too(server, browser, attacker):  # noqa: F811
    # Chrome blocks a cross-site frame from navigating the top window without a click, so the guard's
    # take-over step does not happen there; the page stays hidden, which is what protects the visitor.
    root, origin = attacker
    (root / "evil.html").write_text(f'<!doctype html><iframe id="f" src="{server}/index.html"></iframe>')
    ctx = browser.raw.new_context(service_workers="block"); p = ctx.new_page()
    try:
        p.goto(f"{origin}/evil.html"); p.wait_for_timeout(800)
        assert p.url == f"{origin}/evil.html"
        f = next(fr for fr in p.frames if fr.url.startswith(server))
        assert f.evaluate("getComputedStyle(document.documentElement).display") == "none"
    finally:
        ctx.close()


def test_frames_from_this_site_and_normal_visits_still_show(server, browser):  # noqa: F811
    ctx = browser.raw.new_context(service_workers="block"); p = ctx.new_page()
    try:
        p.goto(f"{server}/index.html")
        assert p.evaluate("getComputedStyle(document.documentElement).display") != "none"
        p.goto(f"{server}/home.html"); p.wait_for_url(f"{server}/index.html")
        p.evaluate(f"""() => new Promise(ok => {{ const f = document.createElement('iframe'); f.src = '{server}/research.html'; f.onload = () => ok(); document.body.append(f); }})""")
        f = next(fr for fr in p.frames if fr.url.endswith("/research.html"))
        assert f.evaluate("getComputedStyle(document.documentElement).display") != "none"
    finally:
        ctx.close()
