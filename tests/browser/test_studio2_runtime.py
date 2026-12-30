"""Studio 2.0 in a real browser against a real local runtime (with a stand-in BioMCP server).

Checks: the page makes no request to this computer until asked; without a runtime it says
so; with one it pairs, lists BioMCP tools, shows the plan, runs only after approval, and
loads the objects into the same measurement table as manual segmentation.
"""
from __future__ import annotations

import socket
import sys
import threading
import time
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")
pytest.importorskip("mcp")
pytest.importorskip("cryptography")
uvicorn = pytest.importorskip("uvicorn")

from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)

from bionuclei.runtime.app import RuntimeConfig, create_app  # noqa: E402

PORT = 47615  # the page's security policy allows only this port
FAKE = [sys.executable, str(Path(__file__).resolve().parents[1] / "runtime_fake_mcp.py")]


def port_free() -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", PORT)) != 0


@pytest.fixture
def runtime(server, tmp_path):
    if not port_free():
        pytest.skip(f"port {PORT} is in use on this machine")
    codes = []
    ckpt = tmp_path / "model.pt"
    ckpt.write_bytes(b"weights")
    origin = "/".join(server.split("/")[:3])
    cfg = RuntimeConfig(workspace=tmp_path / "ws", port=PORT, origins={origin}, checkpoint=ckpt,
                        mcp_command=FAKE, on_code=lambda code, reason: codes.append(code))
    srv = uvicorn.Server(uvicorn.Config(create_app(cfg), host="127.0.0.1", port=PORT, log_level="warning"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    for _ in range(100):
        if not port_free():
            break
        time.sleep(0.1)
    yield codes
    srv.should_exit = True
    thread.join(10)


def test_studio2_page_stays_quiet_and_reports_a_missing_runtime(server, browser):
    if not port_free():
        pytest.skip(f"port {PORT} is in use on this machine")
    page = browser.new_page(service_workers="block")
    local = []
    page.on("request", lambda r: local.append(r.url) if ":47615" in r.url else None)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio2.html", wait_until="networkidle")
    assert page.text_content(".ws-brand").strip().endswith("Studio 2.0")
    assert page.get_attribute(".st-version.is-current", "href") == "bionuclei-studio2.html"
    assert page.get_attribute("#rtState", "data-state") == "unchecked"
    assert local == [], "no request to this computer before the user asks"
    page.click("#rtCheck")
    page.wait_for_function("document.getElementById('rtState').dataset.state === 'down'", timeout=15000)
    assert "not reachable" in page.inner_text("#rtState")
    assert page.get_attribute("#rtInstall", "open") is not None
    assert page.is_enabled("input[name=rtMode][value=agentic]")
    for mode in ("manual", "assisted", "agentic"):
        page.check(f"input[name=rtMode][value={mode}]")
        assert page.is_visible("#rtNeed") and not page.is_visible("#rtAssist") and not page.is_visible("#rtFlow"), f"{mode}: nothing can run without a runtime"
    assert not errors, errors


def test_studio2_pairs_and_runs_an_approved_workflow(server, browser, runtime):
    page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio2.html", wait_until="networkidle")
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    page.click("#rtCheck")
    page.wait_for_selector("#rtPairForm:not([hidden])", timeout=15000)
    page.fill("#rtCode", "WRONG-CODE-123")
    page.click("#rtPair")
    page.wait_for_function("document.getElementById('rtState').textContent.includes('not right')", timeout=10000)
    page.fill("#rtCode", runtime[-1].lower())
    page.click("#rtPair")
    page.wait_for_function("document.getElementById('rtState').dataset.state === 'ok'", timeout=20000)
    tools = page.eval_on_selector_all("#rtTools code", "c => c.map(x => x.textContent)")
    assert "inspect_image" in tools and "predict_image" in tools
    assert page.get_attribute("#rtTools li:has(code:text-is('predict_image')) .rt-perm", "data-perm") == "compute"

    page.click("#rtReview")
    assert page.is_visible("#rtApproveBox")
    assert "696 × 520" in page.inner_text("#rtApproveText") and "not uploaded anywhere" in page.inner_text("#rtApproveText")
    page.click("#rtDecline")
    assert not page.is_visible("#rtApproveBox"), "nothing runs without approval"
    page.click("#rtReview")
    page.click("#rtApprove")
    page.wait_for_function("/objects from the trained model/.test(document.getElementById('rtProgress').textContent)", timeout=60000)
    n = int(page.inner_text("#rtProgress").split()[0])
    assert n > 10
    summary = page.eval_on_selector("#morphSummary", "dl => Object.fromEntries([...dl.querySelectorAll('dt')].map(d => [d.textContent, d.nextElementSibling.textContent]))")
    assert summary["Objects"] == str(n) and "local runtime" in summary["Source"], summary
    assert page.locator("#morphTable tbody tr").count() == min(n, 200), "the runtime's objects are measured by the Studio engine"
    model_n = page.eval_on_selector("#rtResult dl", "dl => [...dl.querySelectorAll('dt')].find(d => d.textContent.startsWith('Objects reported')).nextElementSibling.textContent")
    assert int(model_n) == n
    assert page.locator("#rtResult [data-out='segmentation_mask.tif']").count() == 1
    assert "approved_by_user" in page.text_content("#rtResult .rt-prov")
    assert page.eval_on_selector_all("#rtPlan li", "l => l.map(x => x.dataset.state)") == ["done", "done", "done"]
    with page.expect_download() as d:
        page.click("#rtResult [data-out='results.json']")
    assert f'"n_instances": {n}' in open(d.value.path()).read()
    page.click("#rtUnpair")
    page.wait_for_selector("#rtPairForm:not([hidden])", timeout=10000)
    assert page.evaluate("sessionStorage.getItem('bionuclei.runtime.token')") is None
    assert not errors, errors


def test_both_studio_versions_are_one_click_apart(server, browser):
    page = browser.new_page(service_workers="block")
    page.goto(f"{server}/bionuclei-studio.html", wait_until="networkidle")
    assert page.get_attribute(".st-verswitch a[aria-current=page]", "href") == "bionuclei-studio.html"
    assert page.get_attribute(".st-version.is-current", "href") == "bionuclei-studio.html"
    page.click(".st-verswitch a[href='bionuclei-studio2.html']")
    page.wait_for_url("**/bionuclei-studio2.html")
    assert page.get_attribute(".st-verswitch a[aria-current=page]", "href") == "bionuclei-studio2.html"
    assert page.is_visible("#runtimeCard")
    page.click(".st-verswitch a[href='bionuclei-studio.html']")
    page.wait_for_url("**/bionuclei-studio.html")
    assert page.locator("#runtimeCard").count() == 0, "Studio 1.x has no runtime panel and never reaches this computer"


def test_studio2_assistant_plans_runs_after_approval_and_summarises(server, browser, runtime):
    page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{server}/bionuclei-studio2.html", wait_until="networkidle")
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    page.click("#rtCheck")
    page.wait_for_selector("#rtPairForm:not([hidden])", timeout=15000)
    page.fill("#rtCode", runtime[-1])
    page.click("#rtPair")
    page.wait_for_function("document.getElementById('rtState').dataset.state === 'ok'", timeout=20000)
    assert not page.is_visible("#rtAssist"), "manual mode is the default"
    page.check("input[name=rtMode][value=assisted]")
    assert page.is_visible("#rtAssist") and not page.is_visible("#rtFlow")
    assert page.inner_text("#rtPlanner") == "built-in rules"
    page.fill("#rtAskText", "Count the nuclei and measure them")
    page.click("#rtAskBtn")
    page.wait_for_selector("#rtAssistSteps li", timeout=20000)
    steps = page.eval_on_selector_all("#rtAssistSteps li small", "l => l.map(x => x.textContent)")
    assert "inspect_image" in steps[0] and "predict_image" in steps[1]
    assert "needs approval" in page.inner_text("#rtAssistSteps li:nth-child(2)")
    assert page.locator("#morphTable tbody tr").count() == 0, "a plan runs nothing"
    page.click("#rtAssistDecline")
    assert "Nothing ran" in page.inner_text("#rtAssistProgress")
    page.click("#rtAskBtn")
    page.wait_for_selector("#rtAssistRun:visible", timeout=20000)
    page.click("#rtAssistRun")
    page.wait_for_selector("#rtAssistSummary:not([hidden])", timeout=60000)
    n = page.eval_on_selector("#morphSummary", "dl => [...dl.querySelectorAll('dt')].find(d => d.textContent === 'Objects').nextElementSibling.textContent")
    assert f"{n} nuclei found by the trained model" in page.inner_text("#rtAssistSummary"), "the summary quotes the run's own count"
    assert "from results.json n_instances" in page.inner_text("#rtAssistSummary")
    assert page.eval_on_selector_all("#rtAssistSteps li", "l => l.map(x => x.dataset.state)") == ["done", "done"]
    page.fill("#rtAskText", "hello")
    page.click("#rtAskBtn")
    page.wait_for_function("document.getElementById('rtAssistPlan').textContent.includes('I can inspect')", timeout=20000)
    assert not page.is_visible("#rtAssistRun")
    assert not errors, errors


def connect_assistant(page, server, runtime):
    page.goto(f"{server}/bionuclei-studio2.html", wait_until="networkidle")
    page.check("input[name=rtMode][value=assisted]")
    assert page.is_visible("#rtNeed") and not page.is_visible("#rtAssist"), "says what to do before the runtime is connected"
    page.click("#studioSample")
    page.wait_for_selector("#studioWork:not([hidden])", timeout=60000)
    page.click("#rtCheck")
    page.wait_for_selector("#rtPairForm:not([hidden])", timeout=15000)
    page.fill("#rtCode", runtime[-1])
    page.click("#rtPair")
    page.wait_for_selector("#rtAssist:not([hidden])", timeout=20000)
    assert not page.is_visible("#rtNeed")


def test_assistant_drops_a_plan_when_the_image_changes_and_closes_on_disconnect(server, browser, runtime, tmp_path):
    import tifffile

    page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    connect_assistant(page, server, runtime)
    page.click(".rt-example:text-is('How many nuclei are in this image?')")
    page.click("#rtAskBtn")
    page.wait_for_selector("#rtAssistRun:visible", timeout=20000)
    # Same size, different pixels: the old plan must not draw on it.
    sample = Path(__file__).resolve().parents[2] / "docs/assets/showcase/sample_bbbc039.tif"
    tifffile.imwrite(tmp_path / "other.tif", tifffile.imread(sample)[::-1])
    page.set_input_files("#studioFile", str(tmp_path / "other.tif"))
    page.wait_for_function("document.getElementById('rtAssistProgress').textContent.includes('plan was cleared')", timeout=20000)
    assert not page.is_visible("#rtAssistRun")
    tifffile.imwrite(tmp_path / "small.tif", tifffile.imread(sample)[:50, :50])
    page.set_input_files("#rtAskTruth", str(tmp_path / "small.tif"))
    page.click("#rtAskBtn")
    page.wait_for_function("document.getElementById('rtAssistProgress').textContent.includes('They must match')", timeout=20000)
    page.click("#rtUnpair")
    page.wait_for_selector("#rtPairForm:not([hidden])", timeout=10000)
    assert not page.is_visible("#rtAssist") and page.is_visible("#rtNeed")
    assert not errors, errors


def test_agentic_mode_runs_one_request_after_start_and_stays_on_this_computer(server, browser, runtime):
    page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900})
    errors, elsewhere = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: elsewhere.append(r.url) if not r.url.startswith((server, "http://127.0.0.1:47615", "blob:", "data:")) else None)
    connect_assistant(page, server, runtime)
    page.check("input[name=rtMode][value=agentic]")
    assert page.inner_text("#rtAskBtn") == "Start" and "approves every step" in page.inner_text("#rtAgentNote")
    page.click(".rt-example:text-is('How many nuclei are in this image?'):below(#rtAskText)")
    page.wait_for_timeout(300)
    assert not page.is_visible("#rtAssistSteps"), "an example only fills in the text"
    page.fill("#rtAskText", "Count the nuclei and measure them")
    page.click("#rtAskBtn")
    page.wait_for_selector("#rtAssistSummary:not([hidden])", timeout=60000)
    assert page.eval_on_selector_all("#rtAssistSteps li", "l => l.map(x => x.dataset.state)") == ["done", "done"]
    assert "nuclei found by the trained model" in page.inner_text("#rtAssistSummary")
    assert not errors and not elsewhere, (errors, elsewhere)
