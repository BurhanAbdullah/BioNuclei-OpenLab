#!/usr/bin/env python3
"""Compare Image Studio with independent references on thousands of random inputs.

    python scripts/validate_studio_random.py                     # full run, writes the record
    python scripts/validate_studio_random.py --scale 0.02        # quick run
    python scripts/validate_studio_random.py --only tiff,stats

Exact checks: the Studio's JavaScript against SciPy, scikit-image, NumPy, tifffile and Python's csv.
Every case must agree. Damaged files and random sentences must never crash the code.
Accuracy on synthetic images (segmentation, foci) is measured and recorded, not judged: it says how the
tools do on images we drew, nothing about real ones. Seeds are fixed, so a failing case can be repeated.
"""
from __future__ import annotations

import argparse
import base64
import csv
import io
import json
import platform
import subprocess
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import scipy
import skimage
import tifffile
from scipy import ndimage as ndi
from scipy import stats as sps
from scipy.optimize import least_squares
from scipy.spatial import cKDTree
from sklearn.ensemble import RandomForestClassifier
from scipy.special import erf
from skimage.feature import graycomatrix, graycoprops
from skimage import measure as skcoloc
from skimage.segmentation import expand_labels
from skimage.measure import perimeter, regionprops

ROOT = Path(__file__).resolve().parents[1]
RECORD = ROOT / "docs" / "validation" / "studio_random.json"
CODES = {"float64": "f8", "float32": "f4", "int32": "i4", "uint8": "u1", "uint16": "u2"}


def b64(a: np.ndarray) -> list[str]:
    return [CODES[a.dtype.name], base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()]


def arr(v, shape=None) -> np.ndarray:
    a = np.frombuffer(base64.b64decode(v[1]), dtype={v_: k for k, v_ in CODES.items()}[v[0]])
    return a if shape is None else a.reshape(shape)


class Studio:
    def __init__(self):
        self.p = subprocess.Popen(["node", "--import", "./tests/js/register.mjs", "tests/js/random_worker.mjs"], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
        self.ops = json.loads(self.p.stdout.readline())["ops"]
        self.ms = 0.0

    def __call__(self, op: str, **kw):
        self.p.stdin.write(json.dumps({"op": op, **kw}) + "\n")
        self.p.stdin.flush()
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError("the Studio process stopped")
        out = json.loads(line)
        self.ms = out["ms"]
        if "error" in out:
            raise RuntimeError(out["error"])
        return out["result"]


def near(name, got, want, rtol=1e-6, atol=1e-6):
    if not np.allclose(np.asarray(got, float), np.asarray(want, float), rtol=rtol, atol=atol, equal_nan=True):
        raise AssertionError(f"{name}: got {np.ravel(got)[:4]}, expected {np.ravel(want)[:4]}")


def same(name, got, want):
    if got != want:
        raise AssertionError(f"{name}: got {str(got)[:120]}, expected {str(want)[:120]}")


def blobs(rng, h, w):
    f = ndi.gaussian_filter(rng.random((h, w)), rng.uniform(0.8, 4))
    return f > np.quantile(f, rng.uniform(0.2, 0.9))


def size(rng, lo=3, hi=90):
    return int(rng.integers(lo, hi)), int(rng.integers(lo, hi))


# ---------- exact checks ----------
def shape(s, rng):
    h, w = size(rng, 8, 80)
    lab, n = ndi.label(blobs(rng, h, w), np.ones((3, 3)))
    plane = rng.integers(0, 60000, (h, w)).astype(np.float64)
    rows = s("measure", labels=b64(lab.astype(np.int32)), count=n, w=w, h=h, plane=b64(plane))
    props = regionprops(lab, plane)
    same("objects", len(rows), len(props))
    for r, p in zip(rows, props):
        same("area", r["area_px"], int(p.area))
        near("centroid", [r["centroid_y"], r["centroid_x"]], p.centroid, atol=6e-4)
        near("perimeter", r["perimeter_px"], perimeter(p.image, 4), atol=6e-5)
        near("intensity", [r["mean_c"], r["max_c"], r["integrated_c"], r["std_c"]], [p.intensity_mean, p.intensity_max, plane[lab == p.label].sum(), plane[lab == p.label].std()], rtol=1e-7, atol=2e-2)
        same("box", [r["bbox_y0"], r["bbox_x0"], r["bbox_y1"] + 1, r["bbox_x1"] + 1], list(map(int, p.bbox)))
        # scikit-image adds 1/12 for the size of a pixel, the Studio does not, so compare with the plain moments.
        yy, xx = np.nonzero(lab == p.label)
        ev = np.sort(np.linalg.eigvalsh(np.cov(np.vstack([xx, yy]), bias=True)))[::-1] if len(xx) > 1 else np.zeros(2)
        near("axes", [r["major_axis_length_px"], r["minor_axis_length_px"]], 4 * np.sqrt(np.clip(ev, 0, None)), atol=1e-3)
        if p.area > 2 and min(p.image.shape) > 1:
            near("convex area", r["convex_area_px"], p.area_convex, atol=0.5)


def components(s, rng):
    h, w = size(rng)
    m = rng.random((h, w)) < rng.uniform(0.05, 0.95)
    r = s("label", mask=b64(m.astype(np.uint8)), w=w, h=h)
    want, n = ndi.label(m, np.ones((3, 3)))
    same("count", r["count"], n)
    same("labels", bool((arr(r["labels"], (h, w)) == want).all()), True)


def filters(s, rng):
    h, w = size(rng, 5, 70)
    p = rng.normal(500, 200, (h, w))
    sigma, lap = float(rng.uniform(0.5, 6)), bool(rng.random() < 0.5)
    got = arr(s("gaussian", plane=b64(p), w=w, h=h, sigma=sigma, laplace=lap), (h, w))
    near("filter", got, (ndi.gaussian_laplace if lap else ndi.gaussian_filter)(p, sigma), rtol=1e-6, atol=1e-6)


def distance(s, rng):
    h, w = size(rng)
    m = blobs(rng, h, w)
    m[rng.integers(h), rng.integers(w)] = False
    near("distance", arr(s("distance", mask=b64(m.astype(np.uint8)), w=w, h=h), (h, w)), ndi.distance_transform_edt(m), atol=1e-9)


def opening(s, rng):
    h, w = size(rng, 8, 70)
    p, k = rng.integers(0, 65535, (h, w)).astype(np.float32), int(2 * rng.integers(1, 10) + 1)
    near("opening", arr(s("opening", plane=b64(p), w=w, h=h, size=k), (h, w)), ndi.grey_opening(p, size=(k, k)), atol=0)


def texture(s, rng):
    h, w = size(rng, 4, 40)
    q = rng.integers(0, 32, (h, w)).astype(np.uint8)
    r = s("glcm", q=b64(q), mask=b64(np.ones((h, w), np.uint8)), w=w, h=h, levels=32)
    g = graycomatrix(q, [1], [0, np.pi / 4, np.pi / 2, 3 * np.pi / 4], 32, symmetric=True, normed=True)
    for k in ("contrast", "dissimilarity", "homogeneity", "energy", "correlation", "ASM"):
        near(k, r[k], graycoprops(g, k).mean(), atol=1e-9)


def groups(s, rng):
    a, b = (np.round(rng.normal(rng.uniform(-1, 1), rng.uniform(0.2, 3), rng.integers(3, 60)), int(rng.integers(0, 6))) for _ in "ab")
    if a.std() == 0 or b.std() == 0:
        a, b = a + np.arange(len(a)), b + np.arange(len(b))
    r = s("stats", a=a.tolist(), b=b.tolist())
    t, u = sps.ttest_ind(a, b, equal_var=False), sps.mannwhitneyu(a, b, alternative="two-sided", method="asymptotic", use_continuity=True)
    near("welch", [r["welch"]["t"], r["welch"]["p"]], [t.statistic, t.pvalue], rtol=1e-6, atol=1e-12)
    near("mann-whitney", [r["mwu"]["U"], r["mwu"]["p"]], [u.statistic, u.pvalue], rtol=1e-5, atol=1e-9)
    n = len(a) + len(b)
    sp = np.sqrt(((len(a) - 1) * a.var(ddof=1) + (len(b) - 1) * b.var(ddof=1)) / (n - 2))
    near("hedges", r["g"], (a.mean() - b.mean()) / sp * (1 - 3 / (4 * n - 9)), rtol=1e-9)


def random_tiff(rng):
    h, w = size(rng, 2, 60)
    pages = int(rng.integers(1, 7))
    dt = [np.uint8, np.uint16, np.float32][rng.integers(3)]
    a = (rng.random((pages, h, w)) * (255 if dt is np.uint8 else 65535)).astype(dt)
    comp = [None, "lzw", "zlib", "packbits"][rng.integers(4)]
    kw = {"byteorder": "<>"[rng.integers(2)], "compression": comp, "photometric": "minisblack", "rowsperstrip": int(rng.integers(1, h + 1)), "metadata": None}
    if comp in ("lzw", "zlib") and dt is not np.float32 and rng.random() < 0.5:
        kw["predictor"] = True
    buf = io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        tifffile.imwrite(buf, a, **kw)
    return a, buf.getvalue(), kw


def tiff(s, rng):
    a, raw, kw = random_tiff(rng)
    r = s("tiff", file=base64.b64encode(raw).decode(), write=True)
    same(f"type {kw}", r["dtype"], a.dtype.name)
    got = np.stack([arr(p, a.shape[1:]) for p in r["planes"]])
    same(f"pixels {a.shape} {a.dtype} {kw}", bool(got.shape == a.shape and (got == a).all()), True)
    back = tifffile.imread(io.BytesIO(base64.b64decode(r["again"])))
    same("written file", bool((back.reshape(a.shape) == a).all()), True)


def damaged(s, rng):
    _, raw, _ = random_tiff(rng)
    raw = bytearray(raw)
    kind = rng.integers(4)
    if kind == 0:
        raw = raw[: int(rng.integers(0, len(raw)))]
    elif kind == 1:
        for _ in range(int(rng.integers(1, 30))):
            raw[rng.integers(len(raw))] = rng.integers(256)
    elif kind == 2:  # the header and tag tables, where a wrong number does most harm
        at = int.from_bytes(raw[4:8], "little" if raw[:2] == b"II" else "big") % len(raw)
        for _ in range(int(rng.integers(1, 12))):
            raw[(at + int(rng.integers(0, 180))) % len(raw)] = rng.integers(256)
    else:
        raw = bytearray(b"II*\0" + rng.bytes(int(rng.integers(0, 400))))
    r = s("damaged", file=base64.b64encode(bytes(raw)).decode())
    if r["ok"]:
        same("opened planes match their size", set(r["sizes"]), {r["width"] * r["height"]})
    else:
        same(f"refused with a reason, not a crash ({r['message']} {r.get('stack', '')[:200]})", r["typed"], True)
    if s.ms > 5000:
        raise AssertionError(f"took {s.ms:.0f} ms")


ALPHABET = list('abcXYZ019 ,;"\'\n\r\t=+-@|') + ["é", "µ", "核", "<b>"]


def table(s, rng):
    cols = [f"c{i}" for i in range(rng.integers(1, 6))]
    rows = [{c: ("".join(rng.choice(ALPHABET, rng.integers(0, 12))) if rng.random() < 0.6 else round(float(rng.normal(0, 1e4)), 4)) for c in cols} for _ in range(rng.integers(1, 8))]
    got = list(csv.reader(io.StringIO(s("csv", rows=rows, columns=cols), newline="")))
    same("header", got[0], cols)
    if len(cols) == 1:  # a lone empty cell is a blank line, which csv readers skip
        got = [got[0]] + [g or [""] for g in got[1:]]
    same("rows", len(got) - 1, len(rows))
    for g, r in zip(got[1:], rows):
        for c, v in zip(g, r.values()):
            if isinstance(v, str):
                same("cell", c, v)
            else:
                near("number", float(c), v, atol=1e-6)


WORDS = ("count segment outline measure nuclei nucleus cells spots foci chromatin track over time in channel 1 2 3 9 larger than 800 px um2 smaller not and or with the "
         "trained model small network page offline align drift colocalisation cluster spacing neighbours locally upload never save table results summary saturated quality image delete everything analyse this again min area 40 edge diameter 3.5 sensitivity "
         "cancer diagnose mitochondria 3-D crop <script>alert(1)</script> '; DROP TABLE -- ‮ 核 \x00 ??? 1e999 -5").split(" ")


def sentences(s, rng):
    text = " ".join(rng.choice(WORDS, rng.integers(0, 14)))
    channels = [["DAPI"], ["DAPI", "53BP1"], ["Channel 1", "Channel 2", "Channel 3"], [""]][rng.integers(4)]
    ctx = {"channels": channels, "sizeT": int(rng.integers(1, 4)), "pixelSize": [None, 0.3][rng.integers(2)], "model": [None, "classical", "small-net"][rng.integers(3)], "nuclei": [None, {"count": 12}][rng.integers(2)], "results": bool(rng.integers(2))}
    r = s("assistant", text=text, ctx=ctx)
    same("same words, same plan", r["plan"], r["again"])
    if not r["plan"]["steps"] and not r["plan"]["notes"]:
        raise AssertionError(f"no plan and no explanation for {text!r}")
    for st in r["plan"]["steps"] + r["agent"]["steps"]:
        c = st["args"].get("channel")
        if c is not None and not 0 <= c < len(channels):
            raise AssertionError(f"channel {c} of {len(channels)} for {text!r}")
    same(f"agentic mode never uploads: {text!r}", any(st["args"].get("model") == "bionuclei-unet" for st in r["agent"]["steps"]), False)
    if "trained" not in text and "model" not in text:
        same(f"no upload unless asked: {text!r}", any(st["args"].get("model") == "bionuclei-unet" for st in r["plan"]["steps"]), False)


def spatial(s, rng):
    xy, rad = rng.uniform(0, 500, (int(rng.integers(2, 300)), 2)), float(rng.uniform(5, 120))
    r, t = s("spatial", points=[{"x": x, "y": y} for x, y in xy.tolist()], area=250000, radius=rad), cKDTree(xy)
    near("nearest", r["nearest"], t.query(xy, k=2)[0][:, 1], atol=1e-9)
    same("pairs", {tuple(p) for p in r["pairs"]}, t.query_pairs(rad))


def gates(s, rng):
    a, b = rng.normal(0, 1, (2, int(rng.integers(1, 200)))).round(int(rng.integers(0, 4)))
    gx, gy = float(rng.choice(a)), float(rng.choice(b))
    r = s("classify", rows=[{"a": x, "b": y} for x, y in zip(a.tolist(), b.tolist())], gates={"x": "a", "y": "b", "gateX": gx, "gateY": gy})
    same("counts", r["counts"], [int(v.sum()) for v in ((a >= gx) & (b >= gy), (a < gx) & (b >= gy), (a < gx) & (b < gy), (a >= gx) & (b < gy))])


def region(s, rng):
    h, w = size(rng, 12, 70)
    plane = rng.integers(0, 65535, (h, w)).astype(np.float64)
    yy, xx = np.mgrid[:h, :w]
    kind = ["rect", "ellipse", "freehand"][rng.integers(3)]
    if kind == "freehand":
        pts = rng.uniform([0, 0], [w - 1, h - 1], (int(rng.integers(3, 12)), 2))
        q, inside = {"type": kind, "points": pts.tolist()}, np.zeros((h, w), bool)
        for (ax, ay), (bx, by) in zip(pts, np.roll(pts, -1, 0)):  # even-odd rule at every pixel centre
            with np.errstate(divide="ignore", invalid="ignore"):
                inside ^= ((ay <= yy) != (by <= yy)) & (xx < ax + (yy - ay) / (by - ay) * (bx - ax))
    else:
        x0, x1, y0, y1 = *rng.integers(0, w, 2), *rng.integers(0, h, 2)
        q = {"type": kind, "x0": int(x0), "x1": int(x1), "y0": int(y0), "y1": int(y1)}
        x0, x1, y0, y1 = min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1)
        inside = (xx >= x0) & (xx <= x1) & (yy >= y0) & (yy <= y1)
        if kind == "ellipse":
            inside &= ((xx - (x0 + x1) / 2) / ((x1 - x0 + 1) / 2)) ** 2 + ((yy - (y0 + y1) / 2) / ((y1 - y0 + 1) / 2)) ** 2 <= 1
    r = s("region", plane=b64(plane), w=w, h=h, region=q)
    same(f"pixels {kind}", r["pixels"], np.flatnonzero(inside).tolist())
    v = plane[inside]
    if len(v):
        near("statistics", [r["stats"][k] for k in ("mean", "sd", "min", "median", "max", "sum")], [v.mean(), v.std(ddof=1) if len(v) > 1 else 0, v.min(), np.median(v), v.max(), v.sum()], rtol=1e-9)
    (ax, bx), (ay, by) = rng.uniform(0, w - 1, 2), rng.uniform(0, h - 1, 2)
    p = s("profile", plane=b64(plane), w=w, h=h, line={"x0": ax, "y0": ay, "x1": bx, "y1": by}, width=1)
    want = ndi.map_coordinates(plane, [np.linspace(ay, by, len(p)), np.linspace(ax, bx, len(p))], order=1)
    near("profile", [a["value"] for a in p], want, rtol=1e-8)


def quality(s, rng):
    h, w = size(rng, 16, 80)
    dt = [np.uint8, np.uint16][rng.integers(2)]
    top = 255 if dt is np.uint8 else 4095
    p = np.clip(rng.normal(top * rng.uniform(0.1, 0.9), top * rng.uniform(0.01, 0.4), (h, w)), 0, top).astype(dt)
    r, f = s("quality", plane=b64(p), w=w, h=h, dtype=p.dtype.name), p.astype(float)
    full = int((p == top).sum())
    near("saturated", r["saturated_percent"], 100 * full / p.size if full else 0, atol=1e-9)
    near("zero", r["zero_percent"], 100 * (p == 0).mean(), atol=1e-9)
    near("background", r["background"], np.percentile(f, 5), atol=1e-9)
    resp = ndi.convolve(f, np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]]))[1:-1, 1:-1]
    near("noise", r["noise"], np.sqrt(np.pi / 2) * np.abs(resp).sum() / (6 * (w - 2) * (h - 2)), rtol=1e-9)


def spot_fit(s, rng):
    sg, n = float(rng.uniform(0.9, 2.2)), 25
    x, y, a = 12 + rng.uniform(-0.5, 0.5), 12 + rng.uniform(-0.5, 0.5), float(rng.uniform(150, 2000))
    yy, xx = np.mgrid[:n, :n]
    p = a * np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sg**2)) + 100 + rng.normal(0, a / rng.uniform(15, 60), (n, n))
    r = s("fit", plane=b64(p), w=n, h=n, x=12, y=12, sigma=sg)
    k = max(2, int(np.ceil(3 * sg)))
    c = slice(12 - k, 13 + k)
    fit = least_squares(lambda q: (q[0] * np.exp(-((xx[c, c] - q[1]) ** 2 + (yy[c, c] - q[2]) ** 2) / (2 * q[3] ** 2)) + q[4] - p[c, c]).ravel(), [a, 12, 12, sg, 100], xtol=1e-12, ftol=1e-12, gtol=1e-12)
    near("position and width", [r["x"], r["y"], r["sigma"]], fit.x[1:4], atol=2e-5)
    near("amplitude", [r["amplitude"], r["background"]], [fit.x[0], fit.x[4]], rtol=1e-4)
    cov = np.linalg.inv(fit.jac.T @ fit.jac) * (2 * fit.cost / (fit.fun.size - 5))
    near("precision", r["precision"], np.sqrt((cov[1, 1] + cov[2, 2]) / 2), rtol=1e-3)


def covariance(s, rng):
    k, dt, expo, tracks, sq, cr = float(rng.uniform(0.05, 0.2)), float(rng.uniform(0.005, 0.1)), float(rng.uniform(0, 1)), [], [], []
    for _ in range(int(rng.integers(1, 12))):
        p = np.cumsum(rng.normal(0, 1, (int(rng.integers(3, 40)), 2)), 0) + rng.normal(0, 0.3, 2)
        d = np.diff(p, axis=0) * k
        sq.append((d**2).ravel())
        cr.append((d[:-1] * d[1:]).ravel())
        tracks.append({"points": [{"t": i, "x": a, "y": b} for i, (a, b) in enumerate(p.tolist())]})
    a, b = np.concatenate(sq).mean(), np.concatenate(cr).mean()
    r = s("covariance", tracks=tracks, k=k, dt=dt, exposure=expo)
    near("D", r["D"], a / (2 * dt) + b / dt, rtol=1e-9)
    v = expo / 6 * a + (expo / 3 - 1) * b
    near("error", r["error"], np.sqrt(max(v, 0)), atol=1e-9)


def populations(s, rng):
    """One population must not be split in two, and two clearly different ones must be found with the right means."""
    n, two = int(rng.integers(1500, 4000)), bool(rng.integers(2))
    slow, fast = 1.0, float(rng.uniform(8, 40))
    share = float(rng.uniform(0.25, 0.75)) if two else 0.0
    m = int(share * n)
    r = s("populations", r2=np.concatenate([rng.exponential(slow, m), rng.exponential(fast, n - m)]).tolist())
    same("populations", r["populations"], 2 if two else 1)
    if two:
        near("slow mean", r["two"]["slow_mean"], slow, rtol=0.35)
        near("fast mean", r["two"]["fast_mean"], fast, rtol=0.2)
        near("slow share", r["two"]["slow_share"], m / n, rtol=0, atol=0.1)


def ring(s, rng):
    h, w = size(rng, 20, 80)
    lab, n = ndi.label(ndi.gaussian_filter(rng.random((h, w)), 3) > 0.53)
    if not n:
        return
    plane, width, gap = rng.integers(0, 5000, (h, w)).astype(np.float64), int(rng.integers(1, 9)), int(rng.integers(0, 4))
    r = s("ring", labels=b64(lab.astype(np.int32)), plane=b64(plane), w=w, h=h, count=n, width=width, gap=gap)
    grown, want = arr(r["grown"], (h, w)), expand_labels(lab, width + gap)
    same("grown area", bool(((grown > 0) == (want > 0)).all()), True)
    # Where two nuclei are equally near, either answer is right. Everywhere else the labels must agree.
    d = np.stack([ndi.distance_transform_edt(lab != k + 1) for k in range(n)])
    tie = (np.isclose(d, d.min(0)).sum(0) > 1) if n > 1 else np.zeros((h, w), bool)
    same("grown labels", bool((grown == want)[~tie].all()), True)
    got = arr(r["ring"], (h, w))
    same("ring", bool(((got > 0) == ((want > 0) & (expand_labels(lab, gap) == 0 if gap else lab == 0))).all()), True)
    for k, row in enumerate(r["rows"]):
        v = plane[got == k + 1]
        same("ring area", row["ring_area_px"], len(v))
        if len(v):
            near("ring mean", row["ring_mean_c"], v.mean(), rtol=1e-9)


def alignment(s, rng):
    n = 2 ** int(rng.integers(1, 9))
    z = rng.normal(0, 1, (2, n))
    got = s("fft", re=b64(z[0]), im=b64(z[1]), inverse=False)
    want = np.fft.fft(z[0] + 1j * z[1])
    near("Fourier transform", [arr(got[0]), arr(got[1])], [want.real, want.imag], atol=1e-9)
    h, w = size(rng, 60, 130)
    big = ndi.gaussian_filter(rng.random((h + 60, w + 60)), 2)
    big = (big - big.min()) / np.ptp(big) * 1000
    dx, dy = rng.uniform(-9, 9, 2) if rng.random() < 0.7 else rng.integers(-9, 10, 2).astype(float)
    # The same scene seen twice through cubic splines, with the second view moved and fresh noise on both.
    yy, xx = np.mgrid[:h, :w] + 30.0
    a = ndi.map_coordinates(big, [yy, xx], order=3) + rng.normal(0, 15, (h, w))
    b = ndi.map_coordinates(big, [yy - dy, xx - dx], order=3) + rng.normal(0, 15, (h, w))
    r = s("shift", a=b64(a), b=b64(b), w=w, h=h, options={"maxShift": 20})
    near("shift, to a fifth of a pixel", [r["dx"], r["dy"]], [-dx, -dy], atol=0.2)
    moved = arr(s("move", plane=b64(a), w=w, h=h, dx=dx, dy=dy), (h, w))
    near("moved plane", moved, ndi.shift(a, (dy, dx), order=1, cval=0), atol=2e-2)


def overlap(s, rng):
    n = int(rng.integers(200, 4000))
    base = rng.gamma(1.5, 300, n)
    a, b = base + rng.normal(0, 100, n) + 500, rng.uniform(-0.5, 1) * base + rng.gamma(2, 200, n) + 800
    mask = (rng.random(n) < 0.7).astype(np.uint8)
    ta, tb = float(np.quantile(a, 0.6)), float(np.quantile(b, 0.6))
    r = s("coloc", a=b64(a), b=b64(b), mask=None, thresholdA=ta, thresholdB=tb)
    near("pearson", r["pearson"], sps.pearsonr(a, b).statistic, atol=1e-9)
    near("overlap", r["overlap"], (a * b).sum() / np.sqrt((a**2).sum() * (b**2).sum()), atol=1e-9)
    near("icq", r["icq"], ((a - a.mean()) * (b - b.mean()) > 0).mean() - 0.5, atol=1e-12)
    near("manders", [r["m1"], r["m2"]], [a[(a > ta) & (b > tb)].sum() / a[a > ta].sum(), b[(a > ta) & (b > tb)].sum() / b[b > tb].sum()], atol=1e-9)
    near("scikit-image manders", r["m1"], skcoloc.manders_coloc_coeff(np.where(a > ta, a, 0), b > tb), atol=1e-9)
    c = s("coloc", a=b64(a), b=b64(b), mask=None)
    if c["threshold_a"] is not None:  # Costes: at the threshold the correlation below has just reached zero
        lo = (a <= c["threshold_a"]) | (b <= c["threshold_b"])
        if c["threshold_a"] > a.min() + 1e-6 * np.ptp(a) and lo.sum() > 50:
            near("Costes: no correlation below the thresholds", np.corrcoef(a[lo], b[lo])[0, 1], 0, atol=0.05)
    del mask


# ---------- accuracy on synthetic images, recorded and not judged ----------
def field(rng, touching):
    h = w = 256
    yy, xx = np.mgrid[:h, :w]
    truth, img, n = np.zeros((h, w), np.int32), np.zeros((h, w)), 0
    for _ in range(int(rng.integers(5, 40))):
        cy, cx, a, b, th = rng.uniform(16, 240), rng.uniform(16, 240), rng.uniform(8, 14), rng.uniform(7, 11), rng.uniform(0, np.pi)
        u, v = (xx - cx) * np.cos(th) + (yy - cy) * np.sin(th), -(xx - cx) * np.sin(th) + (yy - cy) * np.cos(th)
        m = (u / a) ** 2 + (v / b) ** 2 <= 1
        if (truth[m] > 0).any() or (not touching and (truth[ndi.binary_dilation(m, iterations=3)] > 0).any()):
            continue
        n += 1
        truth[m] = n
        img[m] = rng.uniform(400, 1400)
    img = ndi.gaussian_filter(img, 1.2) + 200
    return np.clip(rng.poisson(img) + rng.normal(0, rng.uniform(5, 60), img.shape), 0, 65535).astype(np.float64), truth, n


def f1(pred, truth):
    if not pred.max() or not truth.max():
        return 0.0
    hit = np.histogram2d(truth.ravel(), pred.ravel(), bins=[np.arange(truth.max() + 2), np.arange(pred.max() + 2)])[0]
    inter = hit[1:, 1:]
    iou = inter / (hit.sum(1)[1:, None] + hit.sum(0)[None, 1:] - inter)
    return 2 * int((iou > 0.5).sum()) / (truth.max() + pred.max())


def segmentation(s, rng, touching):
    img, truth, n = field(rng, touching)
    r = s("segment", plane=b64(img), w=256, h=256)
    lab = arr(r["labels"], (256, 256))
    same("labels run 1 to count", sorted(set(np.unique(lab).tolist()) - {0}), list(range(1, r["count"] + 1)))
    return {"f1_iou50": f1(lab, truth), "count_error": abs(r["count"] - n) / n}


def foci(s, rng):
    h = w = 200
    img, truth = np.full((h, w), 100.0), []
    for _ in range(int(rng.integers(5, 60))):
        x, y = rng.uniform(6, 194, 2)
        if all(np.hypot(x - t["x"], y - t["y"]) > 5 for t in truth):
            truth.append({"x": x, "y": y})
    yy, xx = np.mgrid[:h, :w]
    noise = float(rng.uniform(3, 20))
    for t in truth:
        img += rng.uniform(3, 25) * noise * np.exp(-((xx - t["x"]) ** 2 + (yy - t["y"]) ** 2) / (2 * 1.3**2))
    r = s("foci", plane=b64(img + rng.normal(0, noise, (h, w))), w=w, h=h, options={"method": "log", "diameter": 3.5, "sensitivity": 5}, truth=truth, dist=2)
    return {"f1": r["f1"], "recall": r["recall"], "precision": r["precision"]}


def classifier(s, rng):
    """Textured or dim objects on uneven ground. The same painted pixels and features go to scikit-learn."""
    h = w = 160
    yy, xx = np.mgrid[:h, :w]
    f = ndi.gaussian_filter(rng.random((h, w)), 9)
    truth = f > np.quantile(f, 0.62)
    kind = int(rng.integers(3))
    img = 400 + rng.uniform(0, 1.5) * yy + rng.normal(0, 30, (h, w))
    if kind == 0:  # brighter
        img += 70 * truth
    elif kind == 1:  # same brightness, coarser grain
        img += np.where(truth, ndi.gaussian_filter(rng.normal(0, 1, (h, w)), 2) * 350, 0)
    else:  # darker, with bright grains
        img += np.where(truth, -50 + 260 * (rng.random((h, w)) < 0.08), 0)
    marks, near_edge = np.zeros((h, w), np.uint8), ndi.binary_dilation(truth) & ~ndi.binary_erosion(truth)
    for c, where in ((1, truth & ~near_edge), (2, ~truth & ~near_edge)):
        for k in rng.choice(np.flatnonzero(where), 12, replace=False):
            y, x = divmod(int(k), w)
            spot = (np.hypot(yy - y, xx - x) < 4) & where
            marks[spot] = c
    r = s("classifier", plane=b64(img), marks=b64(marks), classes=2, w=w, h=h, features=True)
    p, rest = arr(r["probability"][0], (h, w)), marks == 0
    X = np.column_stack([arr(c) for c in r["columns"]])
    ref = RandomForestClassifier(40, max_depth=14, min_samples_leaf=2, class_weight="balanced", random_state=0, n_jobs=1).fit(X[marks.ravel() > 0], marks[marks > 0])
    mine, theirs = (p > 0.5)[rest] == truth[rest], (ref.predict(X) == 1).reshape(h, w)[rest] == truth[rest]
    return {"accuracy": mine.mean(), "scikit_learn_accuracy": theirs.mean(), "difference": mine.mean() - theirs.mean()}


def molecules(s, rng, D, exposure=0.0):
    """A movie drawn here, not by the Studio: pixels integrate the spot, photons are Poisson, and the spot moves while the shutter is open."""
    w = h = 128
    px, dt, sg, frames, sub = 0.1, 0.02, 1.3, 120, 8 if exposure else 1
    n = 8
    pos = rng.uniform(12, 116, (n, 2))
    step, edge = np.sqrt(2 * D * dt / sub) / px, np.arange(w + 1) - 0.5
    planes, truth = [], []
    for _ in range(frames):
        img, mean = np.full((h, w), 20.0), np.zeros((n, 2))
        for _ in range(sub):
            pos = pos + rng.normal(0, step, pos.shape)
            pos = np.where(pos < 8, 16 - pos, np.where(pos > 119, 238 - pos, pos))
            mean += pos / sub
            for x, y in pos:
                cx, cy = (np.diff(erf((edge - v) / (sg * np.sqrt(2)))) / 2 for v in (x, y))
                img += 900 / sub * np.outer(cy, cx)
        planes.append((rng.poisson(img) + 100 + rng.normal(0, 2, img.shape)).clip(0, 65535).astype(np.uint16))
        truth.append(mean.copy())
    r = s("molecules", planes=[b64(p) for p in planes], w=w, h=h, find={"diameter": 3, "sensitivity": 5}, link={"maxJump": 10, "maxGap": 1}, k=px, dt=dt, exposure=exposure, minTrack=5, maxJump=10)
    hit, seen, off = 0, sum(len(f) for f in r["frames"]), []
    for f, t in zip(r["frames"], truth):
        if f:
            d, _ = cKDTree(np.array(f)[:, :2]).query(t)
            hit += int((d < 1.5).sum())
            off += (d[d < 1.5] * px / np.sqrt(2)).tolist()
    return {"D_over_truth": r["summary"]["diffusion_coefficient"] / D, "recall": hit / (n * frames), "precision": min(1.0, hit / max(1, seen)), "median_error_um": float(np.median(off))}


EXACT = {  # name: (function, cases, reference)
    "shape": (shape, 400, "scikit-image and NumPy"), "components": (components, 1000, "SciPy"), "filters": (filters, 1000, "SciPy"), "distance": (distance, 1000, "SciPy"),
    "opening": (opening, 500, "SciPy"), "texture": (texture, 500, "scikit-image"), "groups": (groups, 1500, "SciPy"), "tiff": (tiff, 1500, "tifffile, read and written back"),
    "damaged": (damaged, 3000, "opens with the right size, or refuses with a reason"), "table": (table, 1000, "Python csv"), "sentences": (sentences, 4000, "assistant rules: no crash, no unasked upload"),
    "spatial": (spatial, 1000, "SciPy"), "gates": (gates, 1000, "NumPy"),
    "region": (region, 1500, "NumPy and SciPy"), "quality": (quality, 600, "NumPy and SciPy"), "spot_fit": (spot_fit, 600, "SciPy least_squares"), "covariance": (covariance, 1000, "NumPy"),
    "ring": (ring, 600, "scikit-image expand_labels"), "alignment": (alignment, 600, "NumPy, SciPy, and known shifts"), "overlap": (overlap, 1000, "SciPy, scikit-image and NumPy"),
    "populations": (populations, 300, "known mixtures: never split one, find two"),
}
MEASURED = {"pixel_classifier": (classifier, 40), "nuclei_apart": (lambda s, r: segmentation(s, r, False), 400), "nuclei_touching": (lambda s, r: segmentation(s, r, True), 400), "foci": (foci, 400), "molecules_slow": (lambda s, r: molecules(s, r, 0.05), 30), "molecules_fast": (lambda s, r: molecules(s, r, 1.0), 30), "molecules_blurred": (lambda s, r: molecules(s, r, 0.5, 1.0), 30)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--scale", type=float, default=1.0)
    ap.add_argument("--only", default="")
    ap.add_argument("--seed", type=int, default=20261216)
    ap.add_argument("--out", type=Path, default=None, help=f"default {RECORD.relative_to(ROOT)} for a full run, nothing for a part run")
    args = ap.parse_args(argv)
    only, s = set(filter(None, args.only.split(","))), Studio()
    needs = {"spatial": "spatial", "gates": "classify"}
    exact, measured, bad, t0 = {}, {}, 0, time.time()
    for i, (name, (fn, n, ref)) in enumerate(EXACT.items()):
        if (only and name not in only) or (name in needs and needs[name] not in s.ops):
            continue
        n, fails, t = max(1, round(n * args.scale)), [], time.time()
        for k in range(n):
            try:
                fn(s, np.random.default_rng([args.seed, i, k]))
            except (AssertionError, RuntimeError) as e:
                fails.append({"case": k, "problem": str(e)[:400]})
        bad += len(fails)
        exact[name] = {"cases": n, "agree": n - len(fails), "reference": ref, "seconds": round(time.time() - t, 1), "failures": fails[:10]}
        print(f"{name:12} {n - len(fails):5}/{n:<5} {ref}  {time.time() - t:.1f} s", *[f"\n   case {f['case']}: {f['problem']}" for f in fails[:4]], flush=True)
    for i, (name, (fn, n)) in enumerate(MEASURED.items()):
        if only and name not in only:
            continue
        got = [fn(s, np.random.default_rng([args.seed, 100 + i, k])) for k in range(max(1, round(n * args.scale)))]
        measured[name] = {"images": len(got), **{k: {q: round(float(np.quantile([g[k] for g in got], p)), 4) for q, p in (("p5", 0.05), ("median", 0.5), ("p95", 0.95))} for k in got[0]}}
        print(name, json.dumps(measured[name]), flush=True)
    total = sum(v["cases"] for v in exact.values())
    print(f"{total - bad} of {total} random cases agree, {time.time() - t0:.0f} s")
    out = args.out or (RECORD if args.scale == 1 and not only else None)
    if out:
        out.write_text(json.dumps({
            "what": "Image Studio's own JavaScript on random inputs, against independent references", "seed": args.seed, "cases": total, "agree": total - bad, "exact": exact,
            "measured_on_synthetic_images": measured, "limits": ["Inputs are random or drawn, not real microscopy.", "Agreement with SciPy or scikit-image shows the arithmetic is right, not that a measurement is biologically valid.", "Accuracy figures describe these synthetic images only."],
            "versions": {"python": platform.python_version(), "numpy": np.__version__, "scipy": scipy.__version__, "scikit-image": skimage.__version__, "tifffile": tifffile.__version__, "node": subprocess.check_output(["node", "--version"], text=True).strip()},
            "seconds": round(time.time() - t0)}, indent=2) + "\n", encoding="utf-8")
        print("wrote", out)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
