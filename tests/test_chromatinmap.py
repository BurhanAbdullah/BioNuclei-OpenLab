"""ChromatinMap (docs/assets/studio/chromatinmap.js): multi-scale chromatin profiling, on SYNTHETIC nuclei.

References are independent of the code under test: skimage graycomatrix for GLCM at distances 2, 4 and 8,
scipy.ndimage for the normalised-convolution Gaussian maps and the nucleus inner radius. Behaviour: a uniform nucleus has
no band-pass texture at any scale (the outline is not counted), fine and coarse textures peak at different
scales, and a nucleus too small for a scale reports nothing there rather than a number.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")


def node(*args):
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", *map(str, args)], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    assert out.returncode == 0, out.stderr[-2000:]
    return json.loads(out.stdout.strip().splitlines()[-1])


def run_map(tmp_path, img, labels, scales):
    h, w = img.shape
    (tmp_path / "p.f32").write_bytes(img.astype("<f4").tobytes()); (tmp_path / "l.i32").write_bytes(labels.astype("<i4").tobytes())
    out = node("tests/js/chromatinmap_cli.mjs", tmp_path / "p.f32", tmp_path / "l.i32", w, h, ",".join(map(str, scales)))
    maps = {s: (np.frombuffer((tmp_path / f"p.f32.dog{s}").read_bytes(), "<f4").reshape(h, w), np.frombuffer((tmp_path / f"p.f32.cv{s}").read_bytes(), "<f4").reshape(h, w)) for s in scales}
    return out, maps


def disk(h, w, cy, cx, r):
    yy, xx = np.mgrid[:h, :w]
    return (yy - cy) ** 2 + (xx - cx) ** 2 <= r * r


@pytest.mark.parametrize("d", [2, 4, 8])
def test_glcm_at_larger_distances_matches_skimage(tmp_path, d):
    from skimage.feature import graycomatrix, graycoprops
    rng = np.random.default_rng(d)
    img = ndimage.gaussian_filter(rng.random((48, 61)), 2) * 1000
    q = np.clip(np.floor((img - img.min()) / (np.ptp(img) + 1e-12) * 32), 0, 31).astype(np.uint8)
    (tmp_path / "q.u8").write_bytes(q.tobytes())
    ours = node("tests/js/studio_cli.mjs", "glcm", tmp_path / "q.u8", 61, 48, 32, d)
    P = graycomatrix(q, [d], [0, np.pi / 4, np.pi / 2, 3 * np.pi / 4], levels=32, symmetric=True, normed=True)
    for prop in ["contrast", "dissimilarity", "homogeneity", "energy", "correlation", "ASM"]:
        assert ours[prop] == pytest.approx(graycoprops(P, prop).mean(), rel=1e-6), prop


def two_nuclei(rng):
    h, w = 90, 140
    img = np.full((h, w), 50.0); labels = np.zeros((h, w), np.int32)
    for k, (cy, cx) in enumerate([(45, 35), (45, 100)], start=1):
        m = disk(h, w, cy, cx, 28); labels[m] = k
        img[m] = 500 + 200 * ndimage.gaussian_filter(rng.random((h, w)), 1.0 if k == 1 else 4.0)[m] / 0.1
    return img, labels


def test_maps_and_per_nucleus_values_match_scipy(tmp_path):
    rng = np.random.default_rng(7)
    img, labels = two_nuclei(rng)
    scales = [1, 2, 4, 8]
    out, maps = run_map(tmp_path, img, labels, scales)
    M = (labels > 0).astype(np.float64)
    f = img.astype(np.float32).astype(np.float64) * M
    g = lambda a, s: ndimage.gaussian_filter(a, s, mode="reflect", truncate=4.0)  # noqa: E731
    G = lambda a, s: np.where(M > 0, g(a, s) / np.maximum(g(M, s), 1e-12), 0)  # normalised convolution inside the nuclei  # noqa: E731
    for s in scales:
        dog = G(f, s / 2) - G(f, s)
        m, m2 = G(f, s), G(f * f, s)
        cv = np.where(M > 0, np.sqrt(np.maximum(m2 - m * m, 0)) / np.where(m > 0, m, 1), 0)
        np.testing.assert_allclose(maps[s][0], dog, atol=2e-3 * np.abs(f).max())
        np.testing.assert_allclose(maps[s][1], cv, atol=1e-3)
        for row in out["nuclei"]:
            mask = labels == row["object_id"]
            want = np.std(dog[mask]) / f[mask].mean()
            assert row[f"band_energy_s{s}"] == pytest.approx(want, rel=2e-3), (s, row["object_id"])
            assert row[f"local_cv_s{s}"] == pytest.approx(cv[mask].mean(), rel=1e-3)
            inner = ndimage.distance_transform_edt(np.pad(mask, 1)).max()
            assert row["inner_radius_px"] == pytest.approx(inner)


def test_a_uniform_nucleus_has_no_texture_at_any_scale(tmp_path):
    h, w = 80, 80
    img = np.full((h, w), 40.0); labels = np.zeros((h, w), np.int32)
    m = disk(h, w, 40, 40, 30); img[m] = 800; labels[m] = 1
    out, _ = run_map(tmp_path, img, labels, [1, 2, 4, 8])
    row = out["nuclei"][0]
    for s in [1, 2, 4, 8]:
        assert row[f"band_energy_s{s}"] < 1e-4, (s, row[f"band_energy_s{s}"])  # the bright edge is not counted


def test_fine_and_coarse_textures_peak_at_different_scales(tmp_path):
    rng = np.random.default_rng(11)
    img, labels = two_nuclei(rng)
    out, _ = run_map(tmp_path, img, labels, [1, 2, 4, 8])
    fine, coarse = sorted(out["nuclei"], key=lambda r: r["object_id"])
    assert fine["dominant_scale_px"] <= 2 and coarse["dominant_scale_px"] >= 4, (fine["dominant_scale_px"], coarse["dominant_scale_px"])
    # Compare the shape of each spectrum (share of the nucleus's own total), not raw energies: the two
    # synthetic textures have different overall contrast.
    share = lambda r, s: r[f"band_energy_s{s}"] / sum(r[f"band_energy_s{k}"] for k in (1, 2, 4, 8))  # noqa: E731
    assert share(fine, 1) > share(coarse, 1) and share(coarse, 8) > share(fine, 8)
    assert len(out["summary"]) == 4 and out["summary"][0]["band_energy"]["n"] == 2


def test_a_nucleus_too_small_for_a_scale_reports_nothing_there(tmp_path):
    h, w = 40, 40
    rng = np.random.default_rng(3)
    img = 100 + 50 * rng.random((h, w)); labels = np.zeros((h, w), np.int32)
    m = disk(h, w, 20, 20, 5); labels[m] = 1
    out, _ = run_map(tmp_path, img, labels, [1, 8])
    row = out["nuclei"][0]
    assert row["inner_radius_px"] < 8
    assert row["band_energy_s1"] is not None and row["band_energy_s8"] is None and row["local_cv_s8"] is None
