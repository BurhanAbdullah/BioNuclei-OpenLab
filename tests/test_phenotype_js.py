"""Gating and spatial statistics in Studio, checked against NumPy and SciPy on synthetic points."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")


def run(**request):
    done = subprocess.run(["node", str(ROOT / "tests" / "js" / "phenotype_run.mjs")], input=json.dumps(request), capture_output=True, text=True, check=True)
    return json.loads(done.stdout)


def stats(xy, **kw):
    return run(op="spatial", points=[{"x": float(x), "y": float(y)} for x, y in xy], **kw)


@pytest.mark.parametrize("n", [2, 50, 800])
def test_distances_and_neighbours_match_scipy(n):
    xy = np.random.default_rng(n).uniform(0, 1000, (n, 2))
    got = stats(xy, area=1e6, radius=60)
    tree = cKDTree(xy)
    near = tree.query(xy, k=2)[0][:, 1]
    assert np.allclose(got["nearest"], near)
    assert got["neighbours"] == [len(v) - 1 for v in tree.query_ball_point(xy, 60)]
    assert {tuple(p) for p in got["pairs"]} == set(tree.query_pairs(60))
    assert got["clark_evans"] == pytest.approx(near.mean() * 2 * np.sqrt(n / 1e6))


def test_clark_evans_separates_clustered_random_and_even():
    rng = np.random.default_rng(0)
    centres = rng.uniform(100, 900, (12, 2))
    clustered = centres[rng.integers(0, 12, 600)] + rng.normal(0, 12, (600, 2))
    even = np.stack(np.meshgrid(np.arange(20, 1000, 40), np.arange(20, 1000, 40)), -1).reshape(-1, 2)
    r = [stats(p, area=1e6, radius=40)["clark_evans"] for p in (clustered, rng.uniform(0, 1000, (600, 2)), even)]
    assert r[0] < 0.6 and 0.9 < r[1] < 1.1 and r[2] == pytest.approx(2.0, abs=0.01), "an even grid scores 2"


def test_mixing_finds_classes_that_sit_together_and_none_when_shuffled():
    rng = np.random.default_rng(4)
    xy = rng.uniform(0, 1000, (600, 2))
    sides = (xy[:, 0] > 500).astype(int)
    apart = {(m["a"], m["b"]): m["ratio"] for m in stats(xy, area=1e6, radius=60, classes=sides.tolist())["mixing"]}
    assert apart[0, 0] > 1.7 and apart[1, 1] > 1.7 and apart[0, 1] < 0.3
    mixed = {(m["a"], m["b"]): m["ratio"] for m in stats(xy, area=1e6, radius=60, classes=rng.permutation(sides).tolist())["mixing"]}
    assert all(0.8 < v < 1.2 for v in mixed.values())
    n0 = int((sides == 0).sum())
    pairs = cKDTree(xy).query_pairs(60)
    expected = len(pairs) * n0 * (n0 - 1) / (600 * 599)
    got = next(m for m in stats(xy, area=1e6, radius=60, classes=sides.tolist())["mixing"] if (m["a"], m["b"]) == (0, 0))
    assert got["expected"] == pytest.approx(expected, rel=0.03), "shuffling agrees with the exact expectation"


def test_one_point_and_none_do_not_break():
    assert stats(np.array([[1.0, 2.0]]), area=100, radius=5)["nearest"] == [None]
    assert stats(np.empty((0, 2)), area=100, radius=5)["clark_evans"] is None


def test_gates_split_every_nucleus_once():
    rng = np.random.default_rng(2)
    a, b = rng.normal(500, 80, 400), rng.normal(0.8, 0.05, 400)
    rows = [{"a": x, "b": y} for x, y in zip(a.tolist(), b.tolist())] + [{"a": None, "b": 0.9}]
    got = run(op="classify", rows=rows, gates={"x": "a", "y": "b", "gateX": 500, "gateY": 0.8})
    hi_a, hi_b = a >= 500, b >= 0.8
    assert got["counts"] == [int((hi_a & hi_b).sum()), int((~hi_a & hi_b).sum()), int((~hi_a & ~hi_b).sum()), int((hi_a & ~hi_b).sum())]
    assert got["used"] == 400 and got["missing"] == 1 and sum(got["percent"]) == pytest.approx(100)
    edge = run(op="classify", rows=[{"a": 500, "b": 0.8}], gates={"x": "a", "y": "b", "gateX": 500, "gateY": 0.8})
    assert edge["classes"] == [0], "a value on the gate counts as high"


def test_histogram_matches_numpy():
    v = np.random.default_rng(1).normal(0, 1, 500)
    assert run(op="histogram", values=v.tolist(), bins=20)["counts"] == np.histogram(v, 20)[0].tolist()
