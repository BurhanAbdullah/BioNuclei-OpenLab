"""Foci threshold-sensitivity analysis (docs/assets/studio/foci-sensitivity.js), on SYNTHETIC images.

Spearman's rho is checked against scipy (ties included). Behaviour: bright, well separated foci give a
"stable" verdict; faint foci near the noise give "sensitive" and the cautionary message; the low threshold
never finds fewer spots than the high one; without nuclei it still reports spot counts.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from scipy import stats

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")


def node(cmd, obj, tmp_path):
    f = tmp_path / "in.json"; f.write_text(json.dumps(obj))
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", "tests/js/foci_sensitivity_cli.mjs", cmd, str(f)], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    assert out.returncode == 0, out.stderr[-1500:]
    return json.loads(out.stdout)


def test_spearman_matches_scipy_with_ties(tmp_path):
    rng = np.random.default_rng(1)
    pairs = [(rng.integers(0, 6, 40).tolist(), rng.integers(0, 6, 40).tolist()) for _ in range(20)]
    pairs += [([1, 2, 3, 4, 5], [5, 6, 7, 8, 7]), ([0, 0, 1, 1, 2, 2], [2, 2, 1, 1, 0, 0])]
    got = node("spearman", {"pairs": pairs}, tmp_path)
    for (a, b), g in zip(pairs, got):
        assert g == pytest.approx(stats.spearmanr(a, b).statistic, abs=1e-12)
    assert node("spearman", {"pairs": [([1, 1, 1, 1], [1, 2, 3, 4])]}, tmp_path) == [None]


def image(rng, amplitude, noise, n_nuclei=12, foci=(2, 9)):
    S = 256; yy, xx = np.mgrid[:S, :S]
    img = rng.normal(100, noise, (S, S)); labels = np.zeros((S, S), np.int32)
    centres = [(32 + 64 * (k // 4), 32 + 64 * (k % 4)) for k in range(n_nuclei)]
    for k, (cy, cx) in enumerate(centres, start=1):
        m = (yy - cy) ** 2 + (xx - cx) ** 2 <= 26 ** 2; labels[m] = k
        for _ in range(rng.integers(*foci)):
            fy, fx = cy + rng.uniform(-16, 16), cx + rng.uniform(-16, 16)
            img += amplitude * np.exp(-((yy - fy) ** 2 + (xx - fx) ** 2) / (2 * 1.3 ** 2))
    return img, labels


def sweep(tmp_path, img, labels):
    h, w = img.shape
    return node("sweep", {"plane": img.ravel().tolist(), "w": w, "h": h, "labels": labels.ravel().tolist() if labels is not None else None,
                          "opts": {"method": "log", "diameter": 3.5, "sensitivity": 5}}, tmp_path)


def test_bright_foci_are_stable(tmp_path):
    out = sweep(tmp_path, *image(np.random.default_rng(2), amplitude=900, noise=5))
    assert out["verdict"] == "stable", out["levels"]
    assert out["rank_correlation_low_high"] > 0.9
    assert [lv["sensitivity"] for lv in out["levels"]] == pytest.approx([3.333, 5, 7.5], rel=1e-3)


def test_faint_foci_are_flagged_sensitive(tmp_path):
    out = sweep(tmp_path, *image(np.random.default_rng(3), amplitude=28, noise=8))
    assert out["verdict"] == "sensitive", (out["sensitivity_index"], out["levels"])
    assert "Interpret group differences cautiously" in out["message"]
    low, mid, high = out["levels"]
    assert low["spots"] >= mid["spots"] >= high["spots"]


def test_without_nuclei_it_reports_spot_counts(tmp_path):
    img, _ = image(np.random.default_rng(4), amplitude=500, noise=5)
    out = sweep(tmp_path, img, None)
    assert out["levels"][0]["nuclei"] == 0 and out["levels"][1]["spots"] > 0
    assert out["rank_correlation_low_high"] is None and out["sensitivity_index"] is not None
