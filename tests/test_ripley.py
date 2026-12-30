"""Ripley's K and L in Studio (docs/assets/studio/ripley.js), on SYNTHETIC point patterns.

References are independent of the code under test:
- the edge weight against numerical integration of the circle inside the rectangle;
- K against its definition, every pair's weight integrated numerically;
- behaviour: random (CSR) points give L(r) - r near 0 and a global test that rejects about as often as it
  should; clustered (Thomas process) points give L(r) - r > 0; a jittered lattice gives L(r) - r < 0.
astropy's RipleysKEstimator(mode="ripley") was tried as a reference and differs from the definition by up
to 2% at larger radii on the same points, while Studio's K matches it to 1e-5; see docs/IMAGE_STUDIO.md.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")
W, H = 300.0, 200.0


def node(obj, tmp_path):
    f = tmp_path / "in.json"; f.write_text(json.dumps(obj))
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", "tests/js/ripley_cli.mjs", str(f)],
                         cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    return json.loads(out.stdout)


def pts(a):
    return [{"x": float(x), "y": float(y)} for x, y in a]


TH = np.linspace(0, 2 * np.pi, 8000, endpoint=False)
C, S = np.cos(TH), np.sin(TH)


def frac(x, y, r):
    return np.mean((x + r * C >= 0) & (x + r * C <= W) & (y + r * S >= 0) & (y + r * S <= H))


def test_edge_weight_matches_numerical_integration(tmp_path):
    rng = np.random.default_rng(1)
    cases = [[float(rng.uniform(0, W)), float(rng.uniform(0, H)), float(rng.uniform(1, 260)), W, H] for _ in range(300)]
    cases += [[0.0, 0.0, 50.0, W, H], [1.0, 199.0, 150.0, W, H], [150.0, 100.0, 500.0, W, H], [150.0, 100.0, 10.0, W, H]]
    got = np.array(node({"cmd": "frac", "cases": cases}, tmp_path))
    want = np.array([frac(x, y, r) for x, y, r, _, _ in cases])
    assert np.abs(got - want).max() < 5e-4  # the numerical reference uses 8000 angles


def test_K_matches_its_definition(tmp_path):
    rng = np.random.default_rng(2)
    a = rng.uniform([0, 0], [W, H], (60, 2)); radii = [5.0, 15.0, 30.0, 45.0, 60.0]
    got = np.array(node({"cmd": "K", "points": pts(a), "W": W, "H": H, "radii": radii}, tmp_path))
    n = len(a); d = np.hypot(*(a[:, None, :] - a[None, :, :]).transpose(2, 0, 1))
    want = []
    for r in radii:
        tot = sum(1 / frac(*a[i], d[i, j]) for i in range(n) for j in np.nonzero((d[i] <= r) & (d[i] > 0))[0])
        want.append(W * H * tot / (n * (n - 1)))
    np.testing.assert_allclose(got, want, rtol=2e-3)


def thomas(rng, parents, per, sigma):
    c = rng.uniform([0, 0], [W, H], (parents, 2))
    out = np.concatenate([p + rng.normal(0, sigma, (rng.poisson(per), 2)) for p in c])
    return out[(out[:, 0] >= 0) & (out[:, 0] <= W) & (out[:, 1] >= 0) & (out[:, 1] <= H)]


def test_clustered_regular_and_random_patterns(tmp_path):
    rng = np.random.default_rng(3)
    opts = {"rmax": 40, "steps": 20, "sims": 99, "seed": 5}
    clustered = node({"cmd": "analysis", "points": pts(thomas(rng, 15, 12, 6)), "W": W, "H": H, "opts": opts}, tmp_path)
    assert clustered["p_global"] <= 0.01 and len(clustered["clustered_at"]) >= 10 and max(clustered["L_minus_r"]) > 5
    gx, gy = np.meshgrid(np.arange(10, W, 20), np.arange(10, H, 20))
    lattice = np.c_[gx.ravel(), gy.ravel()] + rng.uniform(-1, 1, (gx.size, 2))
    regular = node({"cmd": "analysis", "points": pts(lattice), "W": W, "H": H, "opts": opts}, tmp_path)
    assert regular["p_global"] <= 0.01 and len(regular["regular_at"]) >= 3 and min(regular["L_minus_r"]) < -3
    rand = node({"cmd": "analysis", "points": pts(rng.uniform([0, 0], [W, H], (150, 2))), "W": W, "H": H, "opts": opts}, tmp_path)
    assert rand["p_global"] > 0.05 and abs(np.mean(rand["L_minus_r"])) < 2
    assert len(rand["envelope_low"]) == len(rand["radii"]) == 20


def test_the_global_test_rejects_random_patterns_at_about_its_level(tmp_path):
    # 60 random patterns, 39 simulations each: a correct test gives p <= 0.05 about 5% of the time (here 0 to 7).
    rng = np.random.default_rng(4); hits = 0
    for k in range(60):
        r = node({"cmd": "analysis", "points": pts(rng.uniform([0, 0], [W, H], (80, 2))), "W": W, "H": H,
                  "opts": {"rmax": 40, "steps": 10, "sims": 39, "seed": 100 + k}}, tmp_path)
        hits += r["p_global"] <= 0.05
    assert hits <= 7, hits


def test_refusals(tmp_path):
    out = subprocess.run(["node", "--input-type=module", "-e",
                          "import { ripleyAnalysisAsync as R } from './docs/assets/studio/ripley.js';"
                          "for (const a of [[[{x:1,y:1},{x:2,y:2}], 10, 10], [[{x:1,y:1},{x:2,y:2},{x:3,y:3}], 0, 10], [[{x:1,y:1},{x:2,y:2},{x:3,y:3}], 10, 10, {rmax: -1}]])"
                          " await R(...a).catch(e => console.log(e.message));"],
                         cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    assert "at least 3" in out.stdout and "size is unknown" in out.stdout and "above zero" in out.stdout
