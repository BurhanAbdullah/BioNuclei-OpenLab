"""Segmentation review queue (docs/assets/studio/review.js), on SYNTHETIC outlines.

One outline is built for each flag: two overlapping discs (merged), a tiny object (fragment), a disc cut by
the image edge (border), a star (irregular) and a blurred disc (weak boundary). Plain discs must not be
flagged. Edge contrast is checked against a numpy computation of its definition.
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
H, W = 200, 320


def scene():
    yy, xx = np.mgrid[:H, :W]; labels = np.zeros((H, W), np.int32); sharp = np.full((H, W), 100.0)
    disc = lambda cy, cx, r: (yy - cy) ** 2 + (xx - cx) ** 2 <= r * r  # noqa: E731
    parts = {
        1: disc(40, 40, 15), 2: disc(40, 110, 15), 3: disc(40, 180, 15), 4: disc(130, 40, 15),        # plain
        5: disc(130, 120, 15) | disc(130, 142, 15),                                                     # merged
        6: disc(40, 250, 3),                                                                             # fragment
        7: disc(100, 2, 15),                                                                             # border
    }
    ang = np.arctan2(yy - 130, xx - 220); rad = np.hypot(yy - 130, xx - 220)
    parts[8] = rad <= 15 * (0.55 + 0.45 * np.cos(5 * ang))                                               # star
    parts[9] = disc(150, 290, 15)                                                                        # weak edge
    for k, m in parts.items():
        labels[m & (labels == 0)] = k; sharp[m] = 1000
    img = sharp.copy()
    blurred = ndimage.gaussian_filter(np.where(parts[9], 1000.0, 100.0), 6)
    zone = np.zeros((H, W), bool); zone[120:H, 255:W] = True
    img[zone] = blurred[zone]
    return labels, img.astype(np.float32)


def run(tmp_path, labels, img):
    (tmp_path / "l.i32").write_bytes(labels.astype("<i4").tobytes()); (tmp_path / "p.f32").write_bytes(img.astype("<f4").tobytes())
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", "tests/js/review_cli.mjs", str(tmp_path / "l.i32"), str(tmp_path / "p.f32"), str(W), str(H)], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    assert out.returncode == 0, out.stderr[-1500:]
    return json.loads(out.stdout)


def test_each_flag_is_found_and_plain_nuclei_are_not(tmp_path):
    labels, img = scene()
    q = run(tmp_path, labels, img)["queue"]
    flags = {i["object_id"]: {f["kind"] for f in i["flags"]} for i in q["items"]}
    assert not ({1, 2, 3, 4} & set(flags)), flags
    assert "merged" in flags[5] and "fragment" in flags[6] and "border" in flags[7] and "irregular" in flags[8] and "weak_edge" in flags[9], flags
    assert q["items"][0]["object_id"] in (5, 6)  # count-changing problems come first
    assert q["counts"]["merged"] == 1 and q["nuclei"] == 9


def test_edge_contrast_matches_its_definition(tmp_path):
    labels, img = scene()
    edge = run(tmp_path, labels, img)["edge"]
    pad = np.pad(labels, 1, mode="edge")
    nb = np.stack([pad[1:-1, :-2], pad[1:-1, 2:], pad[:-2, 1:-1], pad[2:, 1:-1]])
    for k in (1, 9):
        m = labels == k
        inner = m & (nb != k).any(0); core = m & (nb == k).all(0)
        outside = (labels == 0) & (nb == k).any(0)
        out_mean = img[outside].mean()
        want = (img[inner].mean() - out_mean) / (img[core].mean() - out_mean)
        assert edge[str(k)] == pytest.approx(want, rel=1e-4), k
    assert edge["1"] > 0.9 and edge["9"] < 0.35
