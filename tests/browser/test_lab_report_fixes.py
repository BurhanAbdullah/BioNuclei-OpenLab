"""Fixes from the lab's report of 24 December 2026, in a real browser.

- The Lab page said nothing useful for files larger than the server accepts, and only previewed: it
  now offers to analyse the file in Studio on this device, handing the file over in memory.
- The assistant said nothing when asked to track a single image; it now says why and offers a fix.
- A time-lapse saved as a Z-stack could not be tracked without a detour; one button now fixes it.
Images are SYNTHETIC. No image leaves the device.
"""
from __future__ import annotations

import json
import time

import numpy as np
import pytest

pytest.importorskip("playwright.sync_api")
tifffile = pytest.importorskip("tifffile")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

HEALTH = {"status": "ok", "max_upload_bytes": 25 * 1024 * 1024}


def poll(page, fn, timeout=60):
    """Wait without evaluating strings, so the page's Content Security Policy stays enforced."""
    end = time.time() + timeout
    while time.time() < end:
        v = page.evaluate(fn)
        if v:
            return v
        time.sleep(0.2)
    raise AssertionError(f"timed out waiting for {fn}")


def movie_as_z(path, frames=6, size=96):
    """Nuclei that move a little each frame, saved with Z as the axis (no time metadata)."""
    yy, xx = np.mgrid[:size, :size]
    stack = np.zeros((frames, size, size), np.uint16) + 100
    for t in range(frames):
        for cy, cx in ((25, 25), (70, 30), (40, 70)):
            stack[t][((yy - cy - t) ** 2 + (xx - cx - t) ** 2) < 9 ** 2] = 1500
    tifffile.imwrite(path, stack, imagej=True, metadata={"axes": "ZYX"})
    return str(path)


@pytest.fixture()
def context(browser):  # noqa: F811
    ctx = browser.raw.new_context(viewport={"width": 1440, "height": 900}, service_workers="block")  # CSP enforced
    ctx.route("https://bionuclei-community-analyzer.onrender.com/**", lambda r: r.fulfill(json=HEALTH))
    yield ctx
    ctx.close()


def test_lab_offers_studio_for_a_file_too_large_for_the_server_and_hands_it_over(context, server, tmp_path):  # noqa: F811
    big = tmp_path / "big_field.tif"
    tifffile.imwrite(big, np.random.default_rng(0).integers(0, 4000, (3, 2300, 2300), dtype=np.uint16), imagej=True, metadata={"axes": "CYX"})
    assert big.stat().st_size > 25 * 1024 * 1024
    page = context.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-lab.html")
    page.set_input_files("#file", str(big))
    page.wait_for_selector("#labStudio", state="visible")
    say = page.inner_text("#labHandoffMsg")
    assert "accepts files up to 25 MB" in say and "Analyse it in Studio on this device instead" in say
    assert "primary" not in page.get_attribute("#aiLink", "class")
    with context.expect_page() as studio_tab:
        page.click("#labStudio")
    studio = studio_tab.value
    studio.on("pageerror", lambda e: errors.append(str(e)))
    poll(studio, "() => !!(window.BioNucleiStudio && window.BioNucleiStudio.stack)", 90)
    s = studio.evaluate("() => { const s = window.BioNucleiStudio.stack; return { name: s.source.name, c: s.sizeC, w: s.width }; }")
    assert s == {"name": "big_field.tif", "c": 3, "w": 2300}
    assert "?from=lab" in studio.url and not errors, errors


def test_lab_small_tiff_keeps_automated_mode_first_and_manual_mode_offers_studio(context, server, tmp_path):  # noqa: F811
    small = tmp_path / "small.tif"
    tifffile.imwrite(small, np.full((64, 64), 9, np.uint16))
    page = context.new_page()
    page.goto(f"{server}/bionuclei-lab.html")
    page.set_input_files("#file", str(small))
    page.wait_for_selector("#labStudio", state="visible")
    assert "primary" in page.get_attribute("#aiLink", "class") and "no upload" in page.inner_text("#labHandoffMsg")
    with context.expect_page() as studio_tab:
        page.click("text=Inspect in Studio instead")
    poll(studio_tab.value, "() => !!(window.BioNucleiStudio && window.BioNucleiStudio.stack)", 60)


def test_studio_ignores_a_file_message_from_another_site(context, server):  # noqa: F811
    page = context.new_page()
    page.goto(f"{server}/bionuclei-studio2.html?from=lab")
    poll(page, "() => !!window.BioNucleiStudio")
    page.evaluate("""() => { const f = new File([new Uint8Array(8)], 'x.tif');
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'bionuclei-file', files: [f] }, origin: 'https://example.org' })); }""")
    time.sleep(1)
    assert page.evaluate("() => !window.BioNucleiStudio.stack")


@pytest.mark.parametrize("path", ["bionuclei-studio2.html"])
@pytest.mark.parametrize("mode", ["agentic", "assisted"])
def test_assistant_explains_tracking_a_single_image_and_its_button_runs_the_demo(context, server, path, mode):  # noqa: F811
    page = context.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/{path}")
    poll(page, "() => !!window.BioNucleiStudio")
    page.click("#studioSample")
    poll(page, "() => !!window.BioNucleiStudio.stack")
    page.click("#studioSteps a[href='#assistantCard']")
    page.check(f"input[name=asMode][value={mode}]")
    page.fill("#asText", "Track the nuclei over time")
    page.click("#asPlanBtn")
    page.wait_for_selector("#asOffer button", state="visible")
    assert "Tracking needs a time-lapse" in page.inner_text("#asProgress")
    assert page.is_hidden("#asActions")
    page.click("#asOffer button:has-text('synthetic time-lapse')")
    poll(page, "() => window.BioNucleiStudio.stack.sizeT > 1")
    if mode == "assisted":
        page.wait_for_selector("#asRun", state="visible")
        page.click("#asRun")
    page.wait_for_selector("#asSummary:not([hidden])", timeout=120000)
    assert "tracks" in page.inner_text("#asSummary") and "synthetic" in page.inner_text("#asSummary")
    assert "plan was cleared" not in page.inner_text("#asProgress") and not errors, errors


@pytest.mark.parametrize("card, none, run_check", [
    ("trackCard", "#trkNoneZBtn", "#trkBody"),
    ("moleculeCard", "#molNoneZBtn", "#molBody"),
])
def test_a_time_lapse_saved_as_z_becomes_trackable_in_one_click(context, server, tmp_path, card, none, run_check):  # noqa: F811
    page = context.new_page()
    page.goto(f"{server}/bionuclei-studio2.html")
    poll(page, "() => !!window.BioNucleiStudio")
    page.set_input_files("#studioFile", movie_as_z(tmp_path / "movie.tif"))
    poll(page, "() => !!window.BioNucleiStudio.stack")
    page.click(f"#studioSteps a[href='#{card}']")
    page.wait_for_selector(none, state="visible")
    assert page.inner_text(none) == "Use the 6 Z planes as time points"
    page.click(none)
    poll(page, "() => window.BioNucleiStudio.stack.sizeT === 6")
    s = page.evaluate("() => { const s = window.BioNucleiStudio.stack; return { z: s.sizeZ, t: s.sizeT, op: s.history.at(-1).operation }; }")
    assert s == {"z": 1, "t": 6, "op": "planes_as_time"}
    page.wait_for_selector(run_check, state="visible")
    assert page.is_hidden(none)


def test_assistant_offers_z_as_time_then_tracks(context, server, tmp_path):  # noqa: F811
    page = context.new_page()
    page.goto(f"{server}/bionuclei-studio2.html")
    poll(page, "() => !!window.BioNucleiStudio")
    page.set_input_files("#studioFile", movie_as_z(tmp_path / "movie.tif"))
    poll(page, "() => !!window.BioNucleiStudio.stack")
    page.click("#studioSteps a[href='#assistantCard']")
    page.check("input[name=asMode][value=agentic]")
    page.fill("#asText", "Track the nuclei over time")
    page.click("#asPlanBtn")
    page.wait_for_selector("#asOffer button", state="visible")
    page.click("#asOffer button:has-text('Z planes as time points')")
    page.wait_for_selector("#asSummary:not([hidden])", timeout=120000)
    summary = page.inner_text("#asSummary")
    assert "3 tracks over 6 frames" in summary, summary
    assert json.dumps(page.evaluate("() => window.BioNucleiStudio.stack.history.map(h => h.operation)")).count("planes_as_time") == 1
