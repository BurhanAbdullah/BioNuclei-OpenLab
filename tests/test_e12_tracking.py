"""E12 code checks on a synthetic lineage in the real tracks.txt format. These test the code, not the science."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

torch = pytest.importorskip("torch")

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from bionuclei.tracking import gnn as G  # noqa: E402
from bionuclei.tracking.e12 import (  # noqa: E402
    block_bootstrap_diff, f1, load_tracks, pair_counts, perturb, run_classical,
)


def write_lineage(path: Path, seed: int, frames: int = 24, start: int = 6, step_px: float = 6.0, divide_p: float = 0.04):
    rng = np.random.default_rng(seed)
    nid = 0
    alive = []
    for _ in range(start):
        alive.append([nid, -1, rng.uniform(40, 160), rng.uniform(100, 400), rng.uniform(100, 400), 25.0])
        nid += 1
    rows = []
    for t in range(frames):
        nxt = []
        for cid, pid, z, y, x, r in alive:
            rows.append((t, z, y, x, cid, pid, r))
            kids = 2 if rng.random() < divide_p else 1
            for k in range(kids):
                off = rng.normal(0, step_px, 3) + (np.array([0, 12, 0]) * (1 if k else -1) if kids == 2 else 0)
                nz, ny, nx = np.clip([z + off[0], y + off[1], x + off[2]], [5, 5, 5], [200, 507, 507])
                nxt.append([nid, cid, nz, ny, nx, r])
                nid += 1
        alive = nxt
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("t\tz\ty\tx\tcell_id\tparent_id\ttrack_id\tradius\tname\tdiv_state\n")
        for t, z, y, x, cid, pid, r in rows:
            fh.write(f"{t}\t{z:.1f}\t{y:.1f}\t{x:.1f}\t{cid}\t{pid}\t0\t{r}\tc\t0\n")


@pytest.fixture()
def lineage(tmp_path):
    p = tmp_path / "tracks.txt"
    write_lineage(p, 1)
    return load_tracks(p)


def test_loader_units_links_and_frame_limit(tmp_path):
    p = tmp_path / "tracks.txt"
    write_lineage(p, 2, frames=300, divide_p=0.0)
    lin = load_tracks(p)
    assert lin.info["frames"] == 270, "only frames 0 to 269"
    assert lin.frames[0].pos.max() < 512 * 0.15 + 1
    assert all(len(s) >= len(lin.frames[t].ids) for t, s in enumerate(lin.links))  # every nucleus has a child here
    bad = tmp_path / "bad.txt"
    bad.write_text("t\tz\ty\tx\tcell_id\tparent_id\ttrack_id\tradius\tname\tdiv_state\n0\t400\t10\t10\t1\t-1\t1\t10\tA\t0\n")
    with pytest.raises(ValueError, match="pixel scale"):
        load_tracks(bad)


def test_metrics_by_hand():
    g = [{(1, 10), (2, 20), (2, 21)}]
    p = [{(1, 10), (2, 20), (3, 30)}]
    c = pair_counts(p, g)
    assert c.tolist() == [[2, 1, 1, 0, 0, 1]]
    assert f1(c) == pytest.approx(2 * 2 / (2 * 2 + 1 + 1))
    assert f1(pair_counts(g, g), div=True) == 1.0


def test_classical_is_near_perfect_when_motion_is_small(lineage):
    c = pair_counts(run_classical(lineage, 4.0, 4.0, velocity=False), lineage.links)
    assert f1(c) > 0.95


def test_bootstrap_is_deterministic_and_zero_for_identical():
    rng = np.random.default_rng(0)
    c = rng.integers(0, 20, size=(60, 6)).astype(float)
    assert block_bootstrap_diff(c, c) == (0.0, 0.0, 0.0)
    c2 = c.copy()
    c2[:, 1] += 3
    assert block_bootstrap_diff(c, c2) == block_bootstrap_diff(c, c2)
    assert block_bootstrap_diff(c, c2)[1] > 0


def test_perturb_drops_links_to_dropped_nuclei(lineage):
    pl = perturb(lineage, drop=0.3)
    kept = {int(i) for f in pl.frames for i in f.ids}
    assert all(p in kept and c in kept for s in pl.links for p, c in s)
    assert sum(len(f.ids) for f in pl.frames) < sum(len(f.ids) for f in lineage.frames)


def test_candidates_cover_true_links_and_decode_respects_capacity(lineage):
    found = total = 0
    for t in range(len(lineage.frames) - 1):
        a, b = lineage.frames[t], lineage.frames[t + 1]
        e, xe = G.candidates(a, b)
        assert xe.shape == (len(e), G.N_EDGE) and np.isfinite(xe).all()
        have = {(int(a.ids[i]), int(b.ids[j])) for i, j in e}
        found += len(lineage.links[t] & have)
        total += len(lineage.links[t])
        links = G.decode(a, b, e, np.ones(len(e)), tau=0.5)
        parents = [p for p, _ in links]
        children = [c for _, c in links]
        assert max(parents.count(p) for p in parents) <= 2 and len(children) == len(set(children))
    assert found / total > 0.98


def test_end_to_end_on_three_synthetic_embryos(tmp_path):
    root = tmp_path / "e12"
    for k, s in enumerate(("s1", "s2", "s3")):
        write_lineage(root / f"mskcc_confocal_{s}" / "tracks" / "tracks.txt", 10 + k, frames=16)
    out = tmp_path / "out"
    r = subprocess.run([sys.executable, str(ROOT / "scripts" / "run_e12.py"), str(root), "--out", str(out), "--smoke"],
                       capture_output=True, text=True, timeout=600)
    assert r.returncode == 0, r.stderr[-2000:]
    s = json.loads((out / "summary.json").read_text())
    for arm in ("clean", "drop_5pct", "jitter_0p5um"):
        for m in ("B1_nearest", "B2_velocity", "TrackGNN_small"):
            assert 0 <= s["test"][arm][m]["link_f1"] <= 1
        lo, hi = s["test"][arm]["comparison"]["ci95"]
        assert lo <= s["test"][arm]["comparison"]["f1_difference"] <= hi
    assert (out / "per_pair_test.csv").is_file() and (out / "trackgnn_small.pt").is_file()
    assert s["smoke_test_only"] is True
    assert s["compute"]["threads"] == 2 and s["model"]["parameters"] < 100_000
