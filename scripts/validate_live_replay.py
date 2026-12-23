"""Live mode on a real movie: frames of Cell Tracking Challenge Fluo-N2DL-HeLa (sequence 02) are written into
a folder one at a time, every INTERVAL seconds, while Studio follows the folder in Chrome. Checks that Studio
keeps up, that live tracks equal tracks of the finished movie, and scores them against the human markers.

  python scripts/validate_live_replay.py path/to/trackastra path/to/Cell-tracking-challenge
"""
from __future__ import annotations

import argparse
import base64
import functools
import http.server
import io
import json
import socketserver
import sys
import threading
import time
from pathlib import Path

import numpy as np
import tifffile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "tests" / "browser"))
import validate_real_data as real  # noqa: E402
from test_studio_live import FOLDER  # noqa: E402

INTERVAL = 2.0


def main() -> None:
    from playwright.sync_api import sync_playwright

    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("trackastra", type=Path)
    ap.add_argument("ctc", type=Path)
    a = ap.parse_args()
    movie = tifffile.imread(a.trackastra / "trackastra" / "data" / "resources" / "Fluo_Hela_02_img.tif")
    gt = real.truth_markers(a.ctc / "WKT files" / "Fluo-N2DL-HeLa-WKT.zip")
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT / "docs"))
    handler.log_message = lambda *x, **k: None
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/google-chrome") if Path("/usr/bin/google-chrome").exists() else p.chromium.launch()
        context = browser.new_context(viewport={"width": 1440, "height": 900}, service_workers="block", bypass_csp=True)  # the test needs page.evaluate; the page itself is unchanged
        context.add_init_script(FOLDER)
        page = context.new_page()
        page.goto(f"http://127.0.0.1:{httpd.server_address[1]}/bionuclei-studio2.html")
        page.wait_for_selector("#trkLiveEvery", state="attached")
        page.evaluate("document.getElementById('trkLiveEvery').value = '1'")
        page.click("#studioLive")
        start, behind = time.time(), []
        for t, plane in enumerate(movie):
            buf = io.BytesIO()
            tifffile.imwrite(buf, plane, metadata={"axes": "YX"})
            page.evaluate("([n, b]) => window.__put(n, b)", [f"t{t:03d}.tif", base64.b64encode(buf.getvalue()).decode()])
            time.sleep(max(0, start + (t + 1) * INTERVAL - time.time()))
            behind.append(t + 1 - page.evaluate("BioNucleiStudio.trackTool.live.frames"))
        page.wait_for_function(f"BioNucleiStudio.trackTool.live.frames === {len(movie)}", timeout=60000)
        done = time.time() - start
        live = page.evaluate("BioNucleiStudio.trackTool.result.tracks.map(t => [t.id, t.points.map(p => [p.t, p.x, p.y])])")
        latency = page.evaluate("BioNucleiStudio.trackTool.live.latency")
        page.click("#trkLiveStop")
        page.evaluate("BioNucleiStudio.trackTool.run()")
        page.wait_for_function("BioNucleiStudio.trackTool.result && !BioNucleiStudio.trackTool.result.live", timeout=120000)
        offline = page.evaluate("BioNucleiStudio.trackTool.result.tracks.map(t => [t.id, t.points.map(p => [p.t, p.x, p.y])])")
        browser.close()
    httpd.shutdown()
    rounded = lambda tr: sorted([[int(q[0]), round(q[1], 2), round(q[2], 2)] for q in pts] for _, pts in tr)  # noqa: E731
    out = {
        "data": "Cell Tracking Challenge Fluo-N2DL-HeLa, sequence 02, frames 1 to 20 (700 x 1100), via trackastra. Not copied here.",
        "replay": {"frames": len(movie), "seconds_between_frames": INTERVAL, "studio_looks_every_s": 1, "browser": "Chrome, headless, 2 CPU cores, no GPU"},
        "per_frame_ms": {"median": round(float(np.median(latency))), "max": round(float(np.max(latency)))},
        "frames_behind_when_the_next_frame_arrived": {"median": int(np.median(behind)), "max": int(max(behind))},
        "seconds_from_first_frame_to_last_tracked": round(done, 1),
        "live_equals_tracking_the_finished_movie": rounded(live) == rounded(offline),
        "score_against_human_markers": real.score([(i, pts) for i, pts in live], gt),
    }
    (ROOT / "results" / "browser" / "live_replay.json").write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
