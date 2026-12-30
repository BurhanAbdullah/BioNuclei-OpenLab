"""Studio's segmentation methods against scikit-image and SciPy, on random images.

Each case runs the Studio's own JavaScript (docs/assets/studio/segment-methods.js) through
tests/js/segment_cli.mjs and compares it with the reference implementation the module follows.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

skimage = pytest.importorskip("skimage")
from scipy import ndimage as ndi  # noqa: E402
from scipy.spatial import cKDTree  # noqa: E402
from skimage import filters, segmentation  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")


class Node:
    def __init__(self):
        self.p = subprocess.Popen(["node", "--import", "./tests/js/register.mjs", "tests/js/segment_cli.mjs"], cwd=ROOT,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")

    def ask(self, **q):
        self.p.stdin.write(json.dumps(q) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def close(self):
        self.p.stdin.close()
        self.p.wait(timeout=30)


@pytest.fixture(scope="module")
def node():
    n = Node()
    yield n
    n.close()


def images(seed: int, count: int):
    """Bimodal mixtures, skewed backgrounds with bright blobs, and plain noise, as float64."""
    rng = np.random.default_rng(seed)
    for k in range(count):
        h, w = rng.integers(24, 72, size=2)
        kind = k % 3
        if kind == 0:
            img = np.where(rng.random((h, w)) < rng.uniform(0.1, 0.5), rng.normal(800, 60, (h, w)), rng.normal(200, 30, (h, w)))
        elif kind == 1:
            img = rng.gamma(2.0, 50.0, (h, w))
            for _ in range(rng.integers(2, 8)):
                cy, cx, r = rng.integers(0, h), rng.integers(0, w), rng.integers(3, 9)
                yy, xx = np.ogrid[:h, :w]
                img[(yy - cy) ** 2 + (xx - cx) ** 2 <= r * r] += rng.uniform(300, 900)
        else:
            img = rng.normal(500, 100, (h, w))
        yield img.astype(np.float64)


GLOBAL = {"otsu": filters.threshold_otsu, "li": filters.threshold_li, "triangle": filters.threshold_triangle,
          "yen": filters.threshold_yen, "mean": filters.threshold_mean, "isodata": filters.threshold_isodata,
          "minimum": filters.threshold_minimum}


@pytest.mark.parametrize("method", sorted(GLOBAL))
def test_global_thresholds_match_scikit_image(node, method):
    agree = raised = 0
    for img in images(20261223 + len(method), 60):
        try:
            ref = float(GLOBAL[method](img))
        except RuntimeError:
            got = node.ask(op="global", method=method, plane=img.ravel().tolist(), w=img.shape[1], h=img.shape[0])
            assert "error" in got, "skimage could not threshold this image, so Studio must say so too"
            raised += 1
            continue
        got = node.ask(op="global", method=method, plane=img.ravel().tolist(), w=img.shape[1], h=img.shape[0])
        assert "error" not in got, got
        tol = 1e-9 * max(1.0, abs(ref))
        assert abs(got["value"] - ref) <= tol, (method, got["value"], ref)
        agree += 1
    assert agree >= 20, (method, agree, raised)


@pytest.mark.parametrize("method,block", [("gaussian", 15), ("gaussian", 31), ("mean", 11), ("mean", 25)])
def test_local_thresholds_match_scikit_image(node, method, block):
    for img in images(7, 9):
        h, w = img.shape
        ref = filters.threshold_local(img, block_size=block, method=method, offset=3.0)
        got = np.array(node.ask(op="local", plane=img.ravel().tolist(), w=w, h=h, opts={"method": method, "blockSize": block, "offset": 3.0})["values"]).reshape(h, w)
        assert np.allclose(got, ref, rtol=1e-9, atol=1e-7), np.abs(got - ref).max()


@pytest.mark.parametrize("method,k", [("sauvola", 0.2), ("sauvola", 0.5), ("niblack", 0.2), ("niblack", -0.3)])
def test_sauvola_and_niblack_match_scikit_image(node, method, k):
    for img in images(11, 9):
        h, w = img.shape
        r = 128.0
        ref = filters.threshold_sauvola(img, window_size=15, k=k, r=r) if method == "sauvola" else filters.threshold_niblack(img, window_size=15, k=k)
        got = np.array(node.ask(op="local", plane=img.ravel().tolist(), w=w, h=h, opts={"method": method, "blockSize": 15, "k": k, "r": r})["values"]).reshape(h, w)
        assert np.allclose(got, ref, rtol=1e-7, atol=1e-6), np.abs(got - ref).max()


def test_sobel_matches_scikit_image(node):
    for img in images(3, 6):
        h, w = img.shape
        got = np.array(node.ask(op="sobel", plane=img.ravel().tolist(), w=w, h=h)["values"]).reshape(h, w)
        assert np.allclose(got, filters.sobel(img), rtol=1e-9, atol=1e-9)


def random_labels(rng, h, w, n):
    lab = np.zeros((h, w), np.int32)
    for i in range(1, n + 1):
        cy, cx, r = rng.integers(0, h), rng.integers(0, w), rng.integers(1, 6)
        yy, xx = np.ogrid[:h, :w]
        lab[((yy - cy) ** 2 + (xx - cx) ** 2 <= r * r) & (lab == 0)] = i
    return lab


@pytest.mark.parametrize("distance", [3, 8, 10_000])
def test_nearest_territories_match_expand_labels(node, distance):
    rng = np.random.default_rng(distance)
    same = total = 0
    for _ in range(12):
        h, w = rng.integers(20, 80, size=2)
        lab = random_labels(rng, h, w, int(rng.integers(2, 12)))
        if lab.max() == 0:
            continue
        ref = segmentation.expand_labels(lab, distance=distance)
        got = np.array(node.ask(op="territories", plane=lab.ravel().tolist(), w=int(w), h=int(h),
                                opts={"method": "nearest", "maxDistance": distance})["labels"]).reshape(h, w)
        # Pixels exactly halfway between two nuclei may go either way; everywhere else must agree.
        d = [ndi.distance_transform_edt(lab != v) for v in range(1, lab.max() + 1) if (lab == v).any()]
        tie = np.zeros((h, w), bool)
        if len(d) > 1:
            s = np.sort(np.stack(d), axis=0)
            tie = np.isclose(s[0], s[1])
        same += int((got == ref)[~tie].sum())
        total += int((~tie).sum())
        assert (got[lab > 0] == lab[lab > 0]).all(), "a nucleus keeps its own pixels"
    assert same == total, (same, total)


def test_voronoi_territories_match_nearest_centre(node):
    rng = np.random.default_rng(5)
    for _ in range(10):
        h, w = rng.integers(20, 80, size=2)
        lab = random_labels(rng, h, w, int(rng.integers(2, 10)))
        ids = [v for v in range(1, lab.max() + 1) if (lab == v).any()]
        if len(ids) < 2:
            continue
        centres = np.array([[round(np.argwhere(lab == v)[:, 0].mean()), round(np.argwhere(lab == v)[:, 1].mean())] for v in ids])
        yy, xx = np.mgrid[:h, :w]
        dist, idx = cKDTree(centres).query(np.c_[yy.ravel(), xx.ravel()], k=2)
        clear = (np.abs(dist[:, 1] - dist[:, 0]) > 1e-9).reshape(h, w)
        ref = np.array(ids)[idx[:, 0]].reshape(h, w)
        got = np.array(node.ask(op="territories", plane=lab.ravel().tolist(), w=int(w), h=int(h), opts={"method": "voronoi"})["labels"]).reshape(h, w)
        assert (got[clear] == ref[clear]).all()


def test_every_combination_runs_and_counts_well_separated_nuclei(node):
    """Twelve separate discs: every threshold with every split finds all twelve."""
    h, w = 96, 128
    img = np.full((h, w), 100.0)
    rng = np.random.default_rng(1)
    yy, xx = np.ogrid[:h, :w]
    for cy in (16, 48, 80):
        for cx in (16, 48, 80, 112):
            img[(yy - cy) ** 2 + (xx - cx) ** 2 <= 81] = 900.0
    img += rng.normal(0, 10, img.shape)
    for th in ("otsu", "li", "triangle", "yen", "mean", "isodata", "minimum", "local"):
        for split in ("none", "distance", "intensity", "gradient"):
            opts = {"threshold": th, "split": split, "minArea": 30, "local": {"method": "gaussian", "blockSize": 61, "offset": -50}}
            got = node.ask(op="segment", plane=img.ravel().tolist(), w=w, h=h, opts=opts)
            assert "error" not in got, (th, split, got)
            assert got["count"] == 12, (th, split, got["count"])


def test_touching_pair_is_split_by_the_splitting_methods(node):
    h, w = 64, 96
    img = np.full((h, w), 100.0)
    yy, xx = np.ogrid[:h, :w]
    img[((yy - 32) ** 2 + (xx - 36) ** 2 <= 196) | ((yy - 32) ** 2 + (xx - 60) ** 2 <= 196)] = 900.0
    img = ndi.gaussian_filter(img, 1.5)
    counts = {s: node.ask(op="segment", plane=img.ravel().tolist(), w=w, h=h, opts={"split": s, "minDistance": 8})["count"] for s in ("none", "distance", "intensity", "gradient")}
    assert counts["none"] == 1
    assert counts["distance"] == 2 and counts["gradient"] == 2
    assert counts["intensity"] >= 1  # with flat-topped nuclei the brightest points may not separate them; documented


def test_real_data_record_is_quoted_as_it_is():
    rec = json.loads((ROOT / "results" / "browser" / "segmentation_methods.json").read_text(encoding="utf-8"))
    doc = " ".join((ROOT / "docs" / "IMAGE_STUDIO.md").read_text(encoding="utf-8").split())
    rows = {(r["threshold"], r["split"]): r for r in rec["rows"]}
    assert len(rows) == 44 and all(len(r["per_image_f1"]) == 50 for r in rows.values()), "11 thresholds x 4 splits"
    for key in (("li", "distance"), ("isodata", "distance"), ("otsu", "distance"), ("otsu", "intensity"), ("local", "none"), ("local:mean", "none"), ("local:sauvola", "none"), ("local:niblack", "none")):
        r = rows[key]
        assert f"{r['mean_f1']:.3f} ({r['f1_ci95'][0]:.3f} to {r['f1_ci95'][1]:.3f})" in doc, key
    best = max(r["mean_f1"] for r in rows.values())
    assert best < 0.85 and "The top methods tie" in doc, "no method is called better than the others"


def test_extreme_foreground_is_warned_about(node):
    h, w = 64, 64
    img = np.full((h, w), 100.0)
    img[30:34, 30:34] = 5000.0  # one bright speck: Yen-like thresholds leave almost nothing
    img[5:25, 5:25] = 600.0
    few = node.ask(op="segment", plane=img.ravel().tolist(), w=w, h=h, opts={"threshold": 4000, "minArea": 1})
    assert any("only" in m and "foreground" in m for m in few["warnings"]), few["warnings"]
    rng = np.random.default_rng(3)
    flat = rng.normal(500, 5, (h, w))
    many = node.ask(op="segment", plane=flat.ravel().tolist(), w=w, h=h, opts={"threshold": 400, "minArea": 1, "split": "none"})
    assert any("background is probably" in m for m in many["warnings"]), many.get("warnings")
    assert "Try Li or Triangle" in few["warnings"][0] or "Try Otsu or Li" in few["warnings"][0]
    plain = np.full((h, w), 100.0)
    plain[5:25, 5:25] = 600.0
    ok = node.ask(op="segment", plane=plain.ravel().tolist(), w=w, h=h, opts={"threshold": "otsu", "minArea": 1})
    assert ok["warnings"] == [] and ok["count"] == 1
    yen = node.ask(op="segment", plane=img.ravel().tolist(), w=w, h=h, opts={"threshold": "otsu", "minArea": 1})
    assert "Try Li or Triangle" in yen["warnings"][0], "the advice never names the method already in use"


def test_local_defaults_apply_when_nothing_is_given(node):
    rng = np.random.default_rng(4)
    img = rng.normal(200, 10, (96, 96))
    img[30:50, 30:50] += 600
    for method, needle in (("gaussian", "offset 1 x noise"), ("mean", "offset 2 x noise")):
        r = node.ask(op="segment", plane=img.ravel().tolist(), w=96, h=96, opts={"threshold": "local", "local": {"method": method, "blockSize": 51}, "split": "none", "minArea": 30})
        assert needle in r["parameters"]["threshold"], r["parameters"]["threshold"]
        lab = np.array(r["labels"]).reshape(96, 96)
        biggest = np.bincount(lab.ravel())[1:].argmax() + 1
        ys, xs = np.nonzero(lab == biggest)
        assert (ys.min(), ys.max(), xs.min(), xs.max()) == (29, 50, 29, 50) or abs(len(ys) - 400) < 60, "the square is found whole"
        zero = node.ask(op="segment", plane=img.ravel().tolist(), w=96, h=96, opts={"threshold": "local", "local": {"method": method, "blockSize": 51, "offset": 0}, "split": "none", "minArea": 30})
        assert "noise" not in zero["parameters"]["threshold"], "an explicit offset is used as given"
        assert r["count"] < zero["count"], (method, r["count"], zero["count"])
    rec = json.loads((ROOT / "results" / "browser" / "segmentation_local_defaults.json").read_text(encoding="utf-8"))
    assert rec["chosen"] == {"gaussian": {"noiseK": 1}, "mean": {"noiseK": 2}, "sauvola": {"k": 0.05}, "niblack": {"k": -1.0}}
    assert "never the test split" in rec["what"]
