"""Record a real screen walkthrough of BioNuclei Image Studio 2.0.

Playwright drives the real page (docs/bionuclei-studio2.html served from docs/ on 127.0.0.1) in
Chromium and records the tab with record_video_dir. Nothing is animated or mocked: every step
clicks the real controls and waits for the real result before moving on. A caption bar is added
to the page with page.evaluate (the site files are not changed). Every synthetic image is written
here with numpy and tifffile and labelled SYNTHETIC in its caption.

Outputs (docs/assets/video/):
  studio-walkthrough.mp4            H.264, yuv420p, faststart
  studio-walkthrough.vtt            one cue per step, times measured during the run
  studio-walkthrough-chapters.json  [{title, start}]

Usage:  PYTHONPATH=src python scripts/record_walkthrough.py [--keep-webm]
CPU only. Needs Playwright, a Chromium (BIONUCLEI_CHROME or /usr/bin/google-chrome), numpy,
tifffile and ffmpeg.
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import numpy as np
import tifffile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
OUT = DOCS / "assets" / "video"
NAME = "studio-walkthrough"
LIMIT = 10_000_000  # the same cap as tests/test_site_chrome.py
W, H = 1600, 900
DYES = ["DAPI", "FITC", "TRITC", "Cy5"]


# ---------------------------------------------------------------- synthetic images (all SYNTHETIC)

def four_channels(seed, size=256):
    """Nuclei in DAPI, spots in FITC, a cytoplasm-like ring in TRITC, a few bright cells in Cy5."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:size, :size]
    dapi, fitc, tritc, cy5 = (np.full((size, size), v, float) for v in (100, 120, 90, 60))
    for cy in (64, 192):
        for cx in (64, 192):
            r2 = (yy - cy) ** 2 + (xx - cx) ** 2
            dapi[r2 <= 28**2] += 1200
            tritc[(r2 > 31**2) & (r2 <= 44**2)] += 500
            for dy, dx in ((-10, -8), (6, 11), (11, -11)):
                fitc += 900 * np.exp(-((yy - cy - dy) ** 2 + (xx - cx - dx) ** 2) / (2 * 1.4**2))
            if cx == 192:
                cy5[r2 <= 28**2] += 800
    return {d: rng.normal(p, 8).clip(0, 65535).astype(np.uint16) for d, p in zip(DYES, (dapi, fitc, tritc, cy5))}


def dic(seed, size=256):
    """Bright-field-like: bright lamp with a left-to-right gradient, dark nuclei."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:size, :size]
    img = 2000 + 8.0 * xx
    for cy in (64, 192):
        for cx in (64, 192):
            img[(yy - cy) ** 2 + (xx - cx) ** 2 <= 28**2] -= 700
    return rng.normal(img, 10).clip(0, 65535).astype(np.uint16)


def movie_as_z(path, frames=6, size=128):
    """Nuclei that move a little each frame, saved with Z as the axis (no time metadata)."""
    yy, xx = np.mgrid[:size, :size]
    stack = np.zeros((frames, size, size), np.uint16) + 100
    for t in range(frames):
        for cy, cx in ((30, 30), (90, 36), (52, 92)):
            stack[t][((yy - cy - 2 * t) ** 2 + (xx - cx - 2 * t) ** 2) < 11**2] = 1500
    tifffile.imwrite(path, stack, imagej=True, metadata={"axes": "ZYX"})


def spot_volume(path):
    """2 channels x 9 Z, 96 x 80 px: two round nuclei and five Gaussian spots."""
    rng = np.random.default_rng(7)
    z, y, x = np.mgrid[0:9, 0:80, 0:96]
    nuc = np.full((9, 80, 96), 100.0)
    for cy, cx in [(40, 26), (40, 70)]:
        nuc[:, (y[0] - cy) ** 2 + (x[0] - cx) ** 2 <= 18**2] = 1500
    sig = np.full((9, 80, 96), 110.0)
    for sz_, sy_, sx_ in [(2, 34, 20), (4, 46, 30), (6, 38, 24), (3, 40, 66), (5, 44, 74)]:
        sig += 900 * np.exp(-((x - sx_) ** 2 + (y - sy_) ** 2) / (2 * 1.2**2) - (z - sz_) ** 2 / (2 * 1.3**2))
    data = np.stack([rng.poisson(nuc), rng.poisson(sig)], axis=1).astype(np.uint16)
    tifffile.imwrite(path, data[None], imagej=True, resolution=(10, 10), metadata={"axes": "TZCYX", "unit": "um", "spacing": 0.3})


REPLICATES = {"control": {"foci": 2, "offsets": [0, 1, -1]}, "treated": {"foci": 5, "offsets": [0, 1, -1]}}


def replicate_field(rng, foci, size=512, grid=4):
    yy, xx = np.mgrid[:size, :size]
    dapi = np.full((size, size), 100.0)
    spots = np.full((size, size), 100.0)
    chrom = np.full((size, size), 80.0)
    step = size // grid
    for gy in range(grid):
        for gx in range(grid):
            cy, cx = step * gy + step / 2 + rng.uniform(-6, 6), step * gx + step / 2 + rng.uniform(-6, 6)
            inside = (yy - cy) ** 2 + (xx - cx) ** 2 <= 30**2
            dapi[inside] += 1100
            chrom[inside] += 220
            pts = []
            while len(pts) < foci:
                ang, d = rng.uniform(0, 2 * np.pi), np.sqrt(rng.uniform()) * 24
                p = (cy + d * np.sin(ang), cx + d * np.cos(ang))
                if all(np.hypot(p[0] - q[0], p[1] - q[1]) >= 7 for q in pts):
                    pts.append(p)
            for py, px in pts:
                y0, y1, x0, x1 = int(py) - 8, int(py) + 9, int(px) - 8, int(px) + 9
                spots[y0:y1, x0:x1] += 700 * np.exp(-((yy[y0:y1, x0:x1] - py) ** 2 + (xx[y0:y1, x0:x1] - px) ** 2) / (2 * 1.2**2))
    planes = [rng.normal(p, 6 + 0.6 * np.sqrt(p)).clip(0, 65535).astype(np.uint16) for p in (dapi, spots, chrom)]
    return np.stack(planes)


def make_data(tmp: Path) -> dict:
    d = {}
    ch = four_channels(1)
    tmp.mkdir(parents=True, exist_ok=True)
    four = tmp / "four"; four.mkdir()
    d["four"] = []
    for name in ("Cy5", "TRITC", "DAPI", "FITC"):  # chosen out of order on purpose
        p = four / f"synthetic_field01_{name}.tif"
        tifffile.imwrite(p, ch[name], imagej=True, metadata={"axes": "YX"})
        d["four"].append(str(p))
    unnamed = tmp / "synthetic_unnamed_4ch.tif"
    ch2 = four_channels(2)
    tifffile.imwrite(unnamed, np.stack([ch2[k] for k in DYES]), imagej=True, metadata={"axes": "CYX"})
    d["unnamed"] = str(unnamed)
    pair = tmp / "pair"; pair.mkdir()
    ch3 = four_channels(3)
    d["dic"] = []
    for name, plane in (("DAPI", ch3["DAPI"]), ("DIC", dic(3))):
        p = pair / f"synthetic_s1_{name}.tif"
        tifffile.imwrite(p, plane, imagej=True, metadata={"axes": "YX"})
        d["dic"].append(str(p))
    d["zmovie"] = str(tmp / "synthetic_movie_saved_as_z.tif"); movie_as_z(d["zmovie"])
    d["volume"] = str(tmp / "synthetic_spots_3d.tif"); spot_volume(d["volume"])
    root = tmp / "synthetic_experiment"
    rng = np.random.default_rng(20261224)
    for cond, t in REPLICATES.items():
        for rep, off in enumerate(t["offsets"]):
            for k in range(2):  # two wells per biological replicate: technical replicates
                sub = root / cond / f"rep{rep + 1}" / f"well{'AB'[k]}"
                sub.mkdir(parents=True)
                tifffile.imwrite(sub / "field01.tif", replicate_field(rng, t["foci"] + off), imagej=True, metadata={"axes": "CYX"})
    d["experiment"] = str(root)
    d["czi"] = str(ROOT / "tests" / "data" / "czi" / "plain.czi")
    d["zarr"] = str(ROOT / "tests" / "data" / "zarr" / "v04_tczyx_lz4_bitshuffle.zarr")
    return d


# ---------------------------------------------------------------- server and caption

def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(DOCS))
    handler.log_message = lambda *a, **k: None
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}"


CAPTION_JS = """([group, text]) => {
  let bar = document.getElementById('__walkthroughCaption');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = '__walkthroughCaption';
    bar.setAttribute('aria-hidden', 'true');
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;' +
      'background:rgba(10,14,22,0.88);color:#fff;font:600 21px/1.35 system-ui,-apple-system,Segoe UI,sans-serif;' +
      'padding:12px 28px 14px;display:flex;gap:18px;align-items:baseline;border-top:3px solid #3d7bff;';
    bar.innerHTML = '<span data-k="g" style="color:#8fb4ff;white-space:nowrap"></span><span data-k="t" style="font-weight:500"></span>';
    document.body.appendChild(bar);
  }
  bar.querySelector('[data-k=g]').textContent = group;
  bar.querySelector('[data-k=t]').textContent = text;
}"""

FLASH_JS = """(el) => { el.scrollIntoView({ block: 'center', inline: 'nearest' });
  const o = el.style.outline, f = el.style.outlineOffset;
  el.style.outline = '3px solid #ffb400'; el.style.outlineOffset = '2px';
  setTimeout(() => { el.style.outline = o; el.style.outlineOffset = f; }, 900); }"""


class Recorder:
    def __init__(self, page, total):
        self.page, self.total = page, total
        self.t0 = time.monotonic()
        self.cues, self.done, self.dropped = [], [], []
        self.errors = []
        self.n = 0
        self.current = None

    def now(self):
        return time.monotonic() - self.t0

    def caption(self, group, text):
        self.page.evaluate(CAPTION_JS, [group, text])

    def step(self, group, text, fn, hold=5.0, chapter=False):
        """Show the caption, run the real action, keep the caption up for at least `hold` seconds."""
        self.n += 1
        start = self.now()
        try:
            self.caption(group, text)
            self.page.wait_for_timeout(900)  # the caption is read before anything moves
            fn()
            self.caption(group, text)  # again, in case the action reloaded the page
            left = hold - (self.now() - start)
            if left > 0:
                self.page.wait_for_timeout(int(left * 1000))
            self.cues.append({"group": group, "text": text, "start": start, "end": self.now(), "chapter": chapter})
            self.done.append(f"{group} · {text}")
            print(f"[{start:7.1f}s] ok   {group} · {text}", flush=True)
        except Exception as exc:  # a step that fails is dropped and reported, never faked
            msg = str(exc).splitlines()[0][:300]
            self.dropped.append({"step": f"{group} · {text}", "why": msg})
            print(f"[{start:7.1f}s] DROP {group} · {text}: {msg}", flush=True)
            # Cut the failed attempt out of the record: its time is marked so the video can be trimmed.
            self.cues.append({"group": group, "text": text, "start": start, "end": self.now(), "dropped": True})


# ---------------------------------------------------------------- the walkthrough

def run(page, data, server, rec: Recorder):
    p = page

    def tool(card):
        p.evaluate(f"document.querySelector(\"#studioSteps a[href='#{card}']\").click()")
        p.wait_for_timeout(400)

    def click(sel, **kw):
        loc = p.locator(sel).first
        loc.wait_for(state="visible", timeout=kw.pop("timeout", 30000))
        try:
            loc.evaluate(FLASH_JS)
        except Exception:
            pass
        p.wait_for_timeout(450)
        loc.click(**kw)

    def pick(sel, value):
        loc = p.locator(sel).first
        loc.evaluate(FLASH_JS)
        p.wait_for_timeout(350)
        loc.select_option(value)

    def check(sel, on=True):
        loc = p.locator(sel).first
        loc.evaluate(FLASH_JS)
        p.wait_for_timeout(350)
        loc.set_checked(on)

    def fill(sel, value):
        loc = p.locator(sel).first
        loc.evaluate(FLASH_JS)
        p.wait_for_timeout(250)
        loc.fill(value)

    def opened():
        p.wait_for_function("!document.getElementById('studioWork').hidden && !!window.BioNucleiStudio.stack", timeout=60000)

    def sample():
        tool("openCard")
        click("#studioSample")
        p.wait_for_selector("#presetBar:not([hidden])", timeout=60000)
        p.wait_for_function("document.getElementById('barImage').textContent.startsWith('BBBC')", timeout=60000)

    def segment():
        tool("morphCard")
        pick("#morphThr", "otsu")
        pick("#morphSplitBy", "distance")
        click("#morphRun")
        p.wait_for_function("!document.querySelector('#morphRun').disabled && (window.BioNucleiStudio.objects?.count || 0) > 100", timeout=90000)

    S = rec.step

    # Start
    S("Start", "BioNuclei Image Studio 2.0 in Chromium, served from this computer. Everything runs in this browser tab", lambda: p.wait_for_timeout(500), hold=6, chapter=True)

    # Open the sample
    S("Processing", "Open the sample image (BBBC039, a public dataset of DAPI-stained U2OS nuclei)", sample, hold=7, chapter=True)

    def inspect():
        tool("inspCard")
        p.wait_for_timeout(1200)
        if p.locator("#qcRun").count():
            click("#qcRun")
            p.wait_for_selector("#qcOut", state="visible", timeout=20000)
    S("Inspect", "Axes, channels and calibration of the open image, then an image-quality check", inspect, hold=8, chapter=True)

    def scorecard():
        tool("inspCard")
        p.wait_for_function("!document.getElementById('qsOut').hidden", timeout=30000)
        p.locator("#qsOut").scroll_into_view_if_needed()
    S("Inspect", "Quality scorecard: for each analysis, Ready, Caution or Not suitable, with the reason (here: no pixel size)", scorecard, hold=9)

    def calibrate():
        click("#calBox summary")
        fill("#calX", "0.325")
        click("#calApply")
        p.wait_for_function("window.BioNucleiStudio.stack.calibration?.x === 0.325", timeout=30000)
        p.locator("#qsOut").scroll_into_view_if_needed()
    S("Inspect", "Enter the pixel size (0.325 um here) under Image details; the scorecard updates, and the step is recorded", calibrate, hold=8)

    # Layout
    def layout_open():
        click("#barLayout")
        p.wait_for_selector("#layoutDialog[open]")
    S("Layout", "The Layout button customises the workstation. It never changes an analysis", layout_open, hold=5, chapter=True)
    S("Layout", "Tool panel on the left", lambda: check("input[name=lySide][value=left]"), hold=4)
    S("Layout", "Compact density", lambda: check("input[name=lyDensity][value=compact]"), hold=4)

    def hide_two():
        check("#lyTools input[value=foci]", False)
        p.wait_for_timeout(600)
        check("#lyTools input[value=chromatin]", False)
        p.wait_for_function("document.querySelector('#studioSteps li[data-step=foci]').getClientRects().length === 0")
    S("Layout", "Hide two tools (Foci and Chromatin) from the tool bar", hide_two, hold=5)

    def ly_reset():
        click("#lyReset")
        p.wait_for_function("!document.body.classList.contains('ly-panel-left')")
        p.wait_for_timeout(800)
        click("#layoutDialog button[value=close]")
    S("Layout", "Reset puts the default layout back, with every tool shown", ly_reset, hold=5)

    # Preprocess
    def bg_preview():
        tool("procCard")
        p.locator("#bgPreview").scroll_into_view_if_needed()
        click("#bgPreview")
        p.wait_for_function("document.getElementById('bgPreview').getAttribute('aria-pressed') === 'true'", timeout=30000)
        p.wait_for_timeout(2500)
        click("#bgPreview")
    S("Preprocess", "Background subtraction, previewed on this plane only. A preview changes nothing", bg_preview, hold=8, chapter=True)

    def dic_open():
        tool("openCard")
        p.set_input_files("#studioFile", data["dic"])
        opened()
        p.wait_for_function("window.BioNucleiStudio.stack.channels.map(c => c.name).join() === 'DAPI,DIC'", timeout=30000)
    S("Preprocess", "Open a SYNTHETIC DAPI + DIC pair, saved one file per channel", dic_open, hold=6)

    def dic_adjust():
        tool("procCard")
        p.locator("#tlChannel").scroll_into_view_if_needed()
        p.wait_for_timeout(600)
        pick("#tlFlatMethod", "surface")
        check("#tlInvert")
        click("#tlPreview")
        p.wait_for_function("document.getElementById('tlPreview').getAttribute('aria-pressed') === 'true'")
        p.wait_for_timeout(2500)
    S("Preprocess", "Bright-field/DIC: the DIC channel is found by name; surface flat-field and invert, previewed", dic_adjust, hold=8)

    def dic_apply():
        click("#tlApply")
        p.wait_for_function("window.BioNucleiStudio.stack.history.at(-1).operation === 'transmitted_adjustment'", timeout=60000)
    S("Preprocess", "Apply: the DIC channel is corrected and the step is kept in the history. DAPI is untouched", dic_apply, hold=6)

    def names():
        tool("openCard")
        p.set_input_files("#studioFile", data["unnamed"])
        opened()
        tool("procCard")
        p.locator("#chFour").scroll_into_view_if_needed()
        p.wait_for_timeout(1500)
        click("#chFour")
        p.wait_for_function("window.BioNucleiStudio.stack.channels[0].name === 'DAPI'", timeout=30000)
    S("Preprocess", "Channel names: a SYNTHETIC four-channel file with no names gets DAPI, FITC, TRITC, Cy5 in one click", names, hold=8)

    # Open several files
    def four():
        tool("openCard")
        p.set_input_files("#studioFile", data["four"])
        opened()
        p.wait_for_function("window.BioNucleiStudio.stack.sizeC === 4 && window.BioNucleiStudio.stack.channels[3].name === 'Cy5'", timeout=30000)
        p.wait_for_function("/4 channels/.test(document.getElementById('studioMsg').textContent)", timeout=10000)
    S("Open", "Four SYNTHETIC channel files chosen at once (out of order) open as one image, in wavelength order", four, hold=8, chapter=True)

    def organelles():
        tool("organelleCard")
        p.wait_for_selector("#orgBody:not([hidden])", timeout=30000)
        for k in ["lysosome", "mito", "cristae", "er", "golgi", "cyto"]:
            if p.locator(f"#on-{k}").count():
                p.locator(f"#on-{k}").set_checked(k == "mito")
        p.wait_for_timeout(800)
        click("#orgRun")
        p.wait_for_selector("#orgResults:not([hidden])", timeout=120000)
        p.wait_for_function("!document.getElementById('orgRun').disabled", timeout=120000)
    S("Organelles", "Mitochondria module run on the SYNTHETIC four-channel field (shapes only, not real organelles)", organelles, hold=8, chapter=True)

    def czi():
        tool("openCard")
        p.set_input_files("#studioFile", data["czi"])
        p.wait_for_function("window.BioNucleiStudio.stack && window.BioNucleiStudio.stack.source.format === 'CZI'", timeout=90000)
    S("Open", "A Zeiss CZI file (a small test file written with Zeiss's pylibCZIrw) opens in the browser", czi, hold=7)

    def zarr():
        tool("openCard")
        p.set_input_files("#studioZarr", data["zarr"])
        p.wait_for_function("window.BioNucleiStudio.stack && window.BioNucleiStudio.stack.source.format === 'OME-Zarr'", timeout=90000)
    S("Open", "An OME-Zarr folder (a test dataset written with ome-zarr): only the chunks of one level are read", zarr, hold=7)

    # Segmentation
    def seg_open():
        sample()
        segment()
    S("Segmentation", "Back to the BBBC039 sample. Classical segmentation: Otsu threshold, split touching nuclei by distance", seg_open, hold=8, chapter=True)

    def seg_intensity():
        pick("#morphThr", "li")
        pick("#morphSplitBy", "intensity")
        click("#morphRun")
        p.wait_for_function("!document.querySelector('#morphRun').disabled && (window.BioNucleiStudio.objects?.count || 0) > 100", timeout=90000)
    S("Segmentation", "Another method: Li threshold, split by intensity (watershed on brightness peaks)", seg_intensity, hold=8)

    def seg_local():
        pick("#morphThr", "local:gaussian")
        pick("#morphSplitBy", "distance")
        click("#morphRun")
        p.wait_for_function("!document.querySelector('#morphRun').disabled && (window.BioNucleiStudio.objects?.count || 0) > 100", timeout=90000)
    S("Segmentation", "A local threshold for uneven background (local Gaussian), split by distance (watershed on shape)", seg_local, hold=8)

    def terr():
        pick("#morphTerr", "voronoi")
        click("#morphTerrRun")
        p.wait_for_function("/cell territories/.test(document.body.innerText)", timeout=60000)
    S("Segmentation", "Cell territories: each nucleus grown into its Voronoi region", terr, hold=8)

    def seg_back():
        pick("#morphThr", "otsu")
        click("#morphRun")
        p.wait_for_function("!document.querySelector('#morphRun').disabled && (window.BioNucleiStudio.objects?.count || 0) > 100", timeout=90000)
        p.locator("#morphTable").scroll_into_view_if_needed()
    S("Segmentation", "Otsu again; the table measures every outlined nucleus. Experimental: validated on public 2-D data only", seg_back, hold=7)

    def review():
        p.wait_for_function("window.BioNucleiStudio.reviewTool.queue?.items.length > 0", timeout=30000)
        click("#rvBox summary")
        click("#rvNext")
        p.wait_for_timeout(1800)
        click("#rvNext")
        p.wait_for_timeout(1500)
        click("#rvOk")
    S("Segmentation", "Review queue: the nuclei most likely to be wrong (possible merges, edges, weak contrast), one at a time", review, hold=9)

    # Foci, chromatin
    def foci():
        tool("fociCard")
        click("#fociRun")
        p.wait_for_selector("#fociResults:not([hidden])", timeout=90000)
    S("Foci", "Spot detection inside each nucleus. Experimental: validated on synthetic data only", foci, hold=8, chapter=True)

    def foci_test():
        click("#fsBox summary")
        click("#fsRun")
        p.wait_for_function("!document.getElementById('fsOut').hidden", timeout=60000)
        p.locator("#fsOut").scroll_into_view_if_needed()
    S("Foci", "Threshold test: the count again at 2/3 and 1.5 times the threshold, to show how much it depends on that choice", foci_test, hold=9)

    def chromatin():
        tool("chromatinCard")
        click("#chRun")
        p.wait_for_selector("#chResults:not([hidden])", timeout=90000)
    S("Chromatin", "Chromatin domains and texture per nucleus. Experimental: validated on synthetic data only", chromatin, hold=8, chapter=True)

    def chromap():
        click("#cmBox summary")
        click("#cmRun")
        p.wait_for_function("!document.getElementById('cmOut').hidden", timeout=60000)
        pick("#cmMap", "band:4")
        p.wait_for_timeout(1500)
    S("Chromatin", "ChromatinMap: texture at several scales, drawn as a map. Texture is not compaction or epigenetic state", chromap, hold=9)

    def pheno():
        tool("phenoCard")
        p.wait_for_selector("#phBody:not([hidden])", timeout=30000)
        p.wait_for_timeout(1500)
        opts = p.evaluate("[...document.querySelectorAll('#phX option')].map(o => o.value)")
        if "circularity" in opts:
            pick("#phX", "circularity")
    S("Phenotype", "Sort nuclei into classes with two thresholds on a scatter plot of their measurements", pheno, hold=8, chapter=True)

    def learn():
        click("#phLearn summary")
        rows = sorted(p.evaluate("() => window.BioNucleiStudio.nucleiTool.result.rows.map(r => ({ id: r.object_id, area: r.area_px }))"), key=lambda r: r["area"])
        for cls, picks in ((0, rows[-3:]), (1, rows[:3])):
            pick("#phLearnClass", str(cls))
            for r in picks:
                p.evaluate(f"window.BioNucleiStudio.nucleiTool.select({r['id']})")
                p.wait_for_timeout(500)
                click("#phLearnAdd")
        click("#phLearnRun")
        p.wait_for_function("/Sorted \\d+ nuclei from 6 examples/.test(document.getElementById('phLearnSay').textContent)", timeout=60000)
    S("Phenotype", "Classify by example: mark three large and three small nuclei, and the rest are sorted like them", learn, hold=9)

    def spatial():
        tool("spatialCard")
        p.wait_for_selector("#spBody:not([hidden])", timeout=30000)
        click("#spRun")
        p.wait_for_selector("#spOut:not([hidden])", timeout=60000)
    S("Spatial", "Distances, neighbours and clustering of the outlined nuclei", spatial, hold=8, chapter=True)

    def ripley():
        click("#rkBox summary")
        pick("#rkSims", "19")
        click("#rkRun")
        p.wait_for_function("!document.getElementById('rkOut').hidden", timeout=60000)
        p.locator("#rkOut").scroll_into_view_if_needed()
    S("Spatial", "Ripley's K and L with an edge correction: clustered or regular compared with random, at each distance", ripley, hold=9)

    # Batch with replicates
    def batch_setup():
        tool("batchCard")
        p.wait_for_selector("#baSpots", state="visible")
        check("#baSpots")
        fill("#baSpot", "2")
        check("#baChrom")
        fill("#baChromCh", "3")
        tool("morphCard")
        fill("#morphMinArea", "300")
        fill("#morphSeed", "12")
        tool("batchCard")
        p.set_input_files("#baFolder", data["experiment"])
        p.wait_for_function("/12 image files chosen/.test(document.getElementById('baCount').textContent)")
    S("Batch", "Batch: choose a folder of 12 SYNTHETIC files (2 conditions x 3 biological replicates x 2 wells)", batch_setup, hold=8, chapter=True)

    def batch_run():
        click("#baRun")
        p.wait_for_function("/12 of 12 files measured in/.test(document.querySelector('#baSay').textContent)", timeout=300000)
    S("Batch", "Measure all 12 files on this computer with the same settings. Nothing is uploaded", batch_run, hold=6)

    def batch_reps():
        pick("#baDesign", "folders-tech")
        click("#baRep")
        p.wait_for_selector("#baRepTable", timeout=30000)
        p.locator(".ba-superplot").first.scroll_into_view_if_needed()
    S("Batch", "Wells are technical replicates, averaged first; the biological replicate, not the nucleus, is the unit for the test", batch_reps, hold=10)

    # Tracking
    def trk():
        tool("trackCard")
        click("#trkDemo")
        p.wait_for_selector("#trkRun:visible", timeout=30000)
        p.wait_for_timeout(800)
        click("#trkRun")
        p.wait_for_selector("#trkResults:not([hidden])", timeout=120000)
    S("Tracking", "Track nuclei and divisions through a SYNTHETIC time-lapse (the built-in demo, not microscopy data)", trk, hold=9, chapter=True)

    def trk_edit():
        tid = p.evaluate("() => { const r = window.BioNucleiStudio.trackTool.result; const kids = new Set(r.tracks.map(t => t.parent)); return r.tracks.filter(t => !kids.has(t.id) && t.points.length > 10).sort((a, b) => b.points.length - a.points.length)[0].id; }")
        click("#trkEdit summary")
        click(f"#trkTable tr[data-id='{tid}']")
        t = p.evaluate("id => { const t = window.BioNucleiStudio.trackTool.result.tracks.find(x => x.id === id); return { first: t.points[0].t, last: t.points.at(-1).t }; }", tid)
        mid = (t["first"] + t["last"]) // 2
        p.evaluate(f"() => {{ const s = document.getElementById('tSlider'); s.value = {mid}; s.dispatchEvent(new Event('input', {{ bubbles: true }})); }}")
        p.wait_for_function(f"window.BioNucleiStudio.t === {mid}")
        click("#trkSplit")
        p.wait_for_timeout(1500)
        click("#trkEditUndo")
    S("Tracking", "Correct tracks by hand: split a track at the frame shown (then undo). Every correction is recorded", trk_edit, hold=9)

    def trk_z():
        tool("openCard")
        p.set_input_files("#studioFile", data["zmovie"])
        opened()
        tool("trackCard")
        p.wait_for_selector("#trkNoneZBtn", state="visible", timeout=30000)
        p.wait_for_timeout(1500)
        click("#trkNoneZBtn")
        p.wait_for_function("window.BioNucleiStudio.stack.sizeT === 6", timeout=30000)
        p.wait_for_selector("#trkBody", state="visible")
        click("#trkRun")
        p.wait_for_selector("#trkResults:not([hidden])", timeout=120000)
    S("Tracking", "A SYNTHETIC movie saved as a Z-stack: one button uses its 6 Z planes as time points, then track", trk_z, hold=9)

    # Molecules
    def mol():
        # The demo button shows only while the open image is not a movie, so start from the sample image.
        tool("openCard")
        click("#studioSample")
        p.wait_for_function("window.BioNucleiStudio.stack && window.BioNucleiStudio.stack.sizeT === 1", timeout=30000)
        tool("moleculeCard")
        p.wait_for_selector("#molDemo", state="visible", timeout=30000)
        click("#molDemo")
        p.wait_for_selector("#molBody:not([hidden])", timeout=30000)
        click("#molPreview")
        p.wait_for_function("/\\d+ found in frame 1/.test(document.getElementById('molPreviewMsg').textContent)", timeout=30000)
    S("Molecules", "Single molecules: a SIMULATED movie; preview the detections in frame 1", mol, hold=7, chapter=True)

    def mol_run():
        click("#molRun")
        p.wait_for_selector("#molResults:not([hidden])", timeout=120000)
    S("Molecules", "Track every molecule and fit diffusion coefficients. Experimental", mol_run, hold=8)

    # Assistant
    def as_open():
        sample()
        tool("assistantCard")
        check("input[name=asMode][value=manual]")
        p.wait_for_selector("#asManual", state="visible")
        click("#asManual [data-step=inspect]")
        p.wait_for_function("() => { const s = document.getElementById('asSummary'); return !s.hidden && s.innerText.includes('696'); }", timeout=60000)
        click("#asManual [data-step=nuclei]")
        p.wait_for_function("() => { const s = document.getElementById('asSummary'); return !s.hidden && s.innerText.includes('nuclei outlined'); }", timeout=90000)
    S("Assistant", "Assistant, manual mode: press one step at a time (inspect, then outline the nuclei)", as_open, hold=8, chapter=True)

    def as_assisted():
        check("input[name=asMode][value=assisted]")
        p.evaluate("document.querySelector('#asSummary').hidden = true")
        fill("#asText", "Count spots in each nucleus")
        click("#asPlanBtn")
        p.wait_for_selector("#asPlan:visible", timeout=20000)
        p.wait_for_selector("#asRun:visible", timeout=20000)
        p.wait_for_timeout(2500)
        click("#asRun")
        p.wait_for_selector("#asPlanBtn:not([disabled])", timeout=90000)
        p.wait_for_selector("#asSummary:visible", timeout=10000)
    S("Assistant", "Assisted mode: ask in words, read the plan, approve it, read the summary", as_assisted, hold=9)

    def as_agentic():
        check("input[name=asMode][value=agentic]")
        p.evaluate("document.querySelector('#asSummary').hidden = true")
        fill("#asText", "Analyse this image")
        click("#asPlanBtn")
        p.wait_for_selector("#asPlanBtn:not([disabled])", timeout=120000)
        p.wait_for_selector("#asSummary:visible", timeout=10000)
    S("Assistant", "Agentic mode: one approval (Start) for the whole request; it decides the steps and says why", as_agentic, hold=10)

    def as_track():
        p.evaluate("document.querySelector('#asSummary').hidden = true")
        fill("#asText", "Track the nuclei over time")
        click("#asPlanBtn")
        p.wait_for_selector("#asOffer button", state="visible", timeout=20000)
        p.wait_for_timeout(3500)
    S("Assistant", "'Track the nuclei over time' on a single image: it explains why it cannot, and offers a fix", as_track, hold=8)

    def as_fix():
        click("#asOffer button:has-text('synthetic time-lapse')")
        p.wait_for_function("window.BioNucleiStudio.stack.sizeT > 1", timeout=30000)
        if p.is_visible("#asRun"):
            click("#asRun")
        p.wait_for_selector("#asSummary:not([hidden])", timeout=120000)
    S("Assistant", "The offered fix: open the SYNTHETIC time-lapse, then the tracks are summarised", as_fix, hold=8)

    # 3-D view
    def v3():
        tool("openCard")
        p.set_input_files("#studioFile", data["volume"])
        opened()
        tool("view3dCard")
        p.wait_for_selector("#v3Body:not([hidden])", timeout=30000)
        click("#v3Build")
        p.wait_for_function("/3-D view ready/.test(document.getElementById('studioMsg').textContent)", timeout=90000)
    S("3-D", "3-D view of a SYNTHETIC Z-stack (9 planes, 2 channels): a real volume rendering, not a rotated 2-D image", v3, hold=7, chapter=True)

    def v3_modes():
        pick("#v3Mode", "dvr")
        p.wait_for_timeout(2500)
        pick("#v3Mode", "mip")
        p.wait_for_timeout(1000)
        if p.locator("#anRotate").count():
            click("#anRotate")
            p.wait_for_timeout(3500)
            click("#anStop")
    S("3-D", "Rendering modes and a rotation animation", v3_modes, hold=8)

    # Channels display
    def channels():
        sample()
        tool("channelsCard")
        p.wait_for_function("document.getElementById('channelList').children.length >= 1", timeout=30000)
        p.locator("#channelList").scroll_into_view_if_needed()
    S("Channels", "Channels: colour, range, brightness and contrast per channel, for display only", channels, hold=7, chapter=True)

    # Export
    def export():
        tool("exportCard")
        p.wait_for_selector("#expFig", state="visible", timeout=30000)
        with p.expect_download(timeout=30000):
            click("#expFig")
    S("Export", "Export: images, tables, a figure PNG with a scale bar, and the provenance of every step", export, hold=7, chapter=True)

    def export_ome():
        with p.expect_download(timeout=60000):
            click("#expOme")
    S("Export", "Save as OME-TIFF with the pixel size, steps and channel names, for Fiji, QuPath or OMERO", export_ome, hold=7)

    # Updates
    def updates():
        click("#barUpdates")
        p.wait_for_selector("#appUpdates[open]", timeout=20000)
        p.wait_for_timeout(3500)
        p.evaluate("document.getElementById('appUpdates').close()")
    S("Updates", "Check for updates: each part of the app has its own version and can be updated alone", updates, hold=7, chapter=True)

    # Save session
    def save():
        with p.expect_download(timeout=30000):
            click("#barSave")
    S("Session", "Save the session: the image's fingerprint, every step and every setting, to reopen later", save, hold=6, chapter=True)

    S("End", "End of the walkthrough. Every step above ran for real in this browser tab, on this computer's CPU", lambda: p.wait_for_timeout(300), hold=6)


# ---------------------------------------------------------------- output

def ts(s):
    s = max(0.0, s)
    h, m = int(s // 3600), int(s % 3600 // 60)
    return f"{h:02d}:{m:02d}:{s % 60:06.3f}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep-webm", action="store_true")
    args = ap.parse_args()
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg is needed")
    chrome = os.environ.get("BIONUCLEI_CHROME") or "/usr/bin/google-chrome"
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix="bn-walkthrough-"))
    data = make_data(tmp / "data")
    vids = tmp / "video"
    httpd, server = serve()
    wall0 = time.monotonic()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=chrome if Path(chrome).exists() else None)
        ctx = browser.new_context(viewport={"width": W, "height": H}, record_video_dir=str(vids), record_video_size={"width": W, "height": H},
                                  bypass_csp=True, service_workers="block", accept_downloads=True)
        page = ctx.new_page()
        rec = Recorder(page, total=48)
        page.on("pageerror", lambda e: rec.errors.append(f"pageerror at {rec.now():.1f}s: {e}"))
        page.on("console", lambda m: m.type == "error" and rec.errors.append(f"console error at {rec.now():.1f}s: {m.text}"))
        page.goto(f"{server}/bionuclei-studio2.html")
        page.wait_for_function("!!window.BioNucleiStudio", timeout=60000)
        run(page, data, server, rec)
        rec.total = rec.n
        video = page.video
        ctx.close()
        webm = Path(video.path())
        browser.close()
    httpd.shutdown()
    wall = time.monotonic() - wall0

    dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(webm)]).strip())
    # Playwright's recording starts with the page; the caption times are from just after that. If
    # the webm came out shorter or longer than the run, scale the times to match.
    scale = dur / rec.now() if rec.now() > 0 else 1.0
    if abs(scale - 1) < 0.01:
        scale = 1.0
    cues = [dict(c, start=c["start"] * scale, end=c["end"] * scale) for c in rec.cues]

    # Dropped steps are cut out of the video so no failed attempt is shown.
    keep, t = [], 0.0
    for c in cues:
        if c.get("dropped"):
            keep.append((t, c["start"])); t = c["end"]
    keep.append((t, dur))
    mp4 = OUT / f"{NAME}.mp4"
    def encode(scale_to=None, crf=28):
        if len(keep) > 1:
            sel = "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in keep)
            vf = f"select='{sel}',setpts=N/FRAME_RATE/TB"
        else:
            vf = "null"
        if scale_to:
            vf += f",scale={scale_to}"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(webm), "-vf", vf, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", str(crf),
                        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(mp4)], check=True)
    # The site keeps the walkthrough under 10 MB (agreed with the maintainer): raise CRF a step at a time, then scale down.
    for crf in (28, 30, 32):
        encode(crf=crf)
        if mp4.stat().st_size <= LIMIT:
            break
    else:
        encode("1280:720", crf=30)

    # Shift kept cue times to the trimmed timeline.
    def shifted(x):
        acc = 0.0
        for a, b in keep:
            if x >= b:
                acc += b - a
            elif x >= a:
                return acc + (x - a)
            else:
                return acc
        return acc
    good = [dict(c, start=shifted(c["start"]), end=shifted(c["end"])) for c in cues if not c.get("dropped")]
    lines = ["WEBVTT", "", "NOTE Real screen recording of BioNuclei Image Studio 2.0, made by scripts/record_walkthrough.py. "
             "Times were measured during the run. Images marked SYNTHETIC were generated for the recording.", ""]
    for i, c in enumerate(good, 1):
        lines += [str(i), f"{ts(c['start'])} --> {ts(c['end'])}", f"{c['group']} · {c['text']}", ""]
    (OUT / f"{NAME}.vtt").write_text("\n".join(lines), encoding="utf-8")
    chapters = [{"title": c["group"] if c["group"] not in ("Start", "End") else c["text"].split(".")[0], "start": round(c["start"], 2)} for c in good if c.get("chapter")]
    (OUT / f"{NAME}-chapters.json").write_text(json.dumps(chapters, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    final = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp4)]).strip())
    report = {"wall_clock_s": round(wall, 1), "webm_s": round(dur, 1), "mp4_s": round(final, 1), "mp4_bytes": mp4.stat().st_size,
              "steps_shown": len(good), "dropped": rec.dropped, "page_errors": rec.errors, "cpu_threads": os.cpu_count()}
    print(json.dumps(report, indent=2))
    if args.keep_webm:
        shutil.copy(webm, tmp / "raw.webm"); print("webm kept at", tmp / "raw.webm")


if __name__ == "__main__":
    main()
