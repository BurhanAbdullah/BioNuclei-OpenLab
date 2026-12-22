"""E12: a small learned linker (TrackGNN-small) against classical linking, on curated lineages.

Settings are frozen in configs/tracking/e12.json and the protocol in docs/validation/tracking/E12_PROTOCOL.md.
CPU only. NumPy, SciPy and PyTorch.
"""
from __future__ import annotations

import csv
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from scipy.optimize import linear_sum_assignment

UM = 0.15          # isotropic pixel size of tracks.txt, in micrometres
Z_LIMIT = 41 * 5   # 41 slices of 0.75 um = 205 isotropic pixels
BIG = 1e9


@dataclass
class Frame:
    ids: np.ndarray       # cell ids
    pos: np.ndarray       # (n, 3) z, y, x in um
    radius: np.ndarray    # (n,) um


@dataclass
class Lineage:
    frames: list[Frame]
    links: list[set]      # links[t] = {(parent_id, child_id)} from frame t to t+1
    skipped_gaps: int = 0
    info: dict = field(default_factory=dict)


def load_tracks(path: Path, last_frame: int = 269) -> Lineage:
    rows = []
    with open(path, encoding="utf-8") as fh:
        for r in csv.DictReader(fh, delimiter="\t"):
            t = int(float(r["t"]))
            if t <= last_frame:
                rows.append((t, float(r["z"]), float(r["y"]), float(r["x"]), int(r["cell_id"]), int(r["parent_id"]), float(r["radius"])))
    if not rows:
        raise ValueError(f"{path}: no rows")
    arr = np.array(rows, dtype=float)
    if arr[:, 1].max() > Z_LIMIT + 10:
        raise ValueError(f"{path}: z reaches {arr[:, 1].max()}, beyond {Z_LIMIT}; the pixel scale is not what the protocol assumes")
    n_t = int(arr[:, 0].max()) + 1
    when = {int(r[4]): int(r[0]) for r in rows}
    frames, links, gaps = [], [set() for _ in range(n_t - 1)], 0
    for t in range(n_t):
        sel = arr[arr[:, 0] == t]
        frames.append(Frame(sel[:, 4].astype(int), sel[:, 1:4] * UM, sel[:, 6] * UM))
    for t, _z, _y, _x, cid, pid, _r in rows:
        if pid < 0 or pid not in when:
            continue
        if when[pid] == t - 1:
            links[t - 1].add((pid, cid))
        else:
            gaps += 1
    return Lineage(frames, links, gaps, {"frames": n_t, "nuclei": len(rows), "z_max_px": float(arr[:, 1].max())})


# ---------- classical baselines ----------

def _assign(cost: np.ndarray, gate: float):
    """Hungarian on a cost matrix (rows: parents, cols: children); pairs above the gate are dropped."""
    if cost.size == 0:
        return []
    c = np.where(cost <= gate, cost, BIG)
    r, k = linear_sum_assignment(c)
    return [(i, j) for i, j in zip(r, k) if c[i, j] < BIG]


def link_classical(a: Frame, b: Frame, d_max: float, d_div: float, shift: np.ndarray | None = None) -> set:
    pa = a.pos + (shift if shift is not None else 0.0)
    if len(a.ids) == 0 or len(b.ids) == 0:
        return set()
    d = np.linalg.norm(pa[:, None, :] - b.pos[None, :, :], axis=2)
    first = _assign(d, d_max)
    out = {(int(a.ids[i]), int(b.ids[j])) for i, j in first}
    used_a, used_b = {i for i, _ in first}, {j for _, j in first}
    free_b = [j for j in range(len(b.ids)) if j not in used_b]
    cand_a = sorted(used_a)  # a daughter's sister already took the parent's first link
    if free_b and cand_a:
        second = _assign(d[np.ix_(cand_a, free_b)], d_div)
        out |= {(int(a.ids[cand_a[i]]), int(b.ids[free_b[j]])) for i, j in second}
    return out


def run_classical(lin: Lineage, d_max: float, d_div: float, velocity: bool) -> list[set]:
    pred, prev_step = [], {}
    for t in range(len(lin.frames) - 1):
        a, b = lin.frames[t], lin.frames[t + 1]
        shift = np.array([prev_step.get(int(i), np.zeros(3)) for i in a.ids]) if velocity else None
        links = link_classical(a, b, d_max, d_div, shift)
        pred.append(links)
        if velocity:
            pa = dict(zip(a.ids.tolist(), a.pos))
            pb = dict(zip(b.ids.tolist(), b.pos))
            kids: dict[int, list] = {}
            for p, c in links:
                kids.setdefault(p, []).append(c)
            prev_step = {c: pb[c] - pa[p] for p, cs in kids.items() if len(cs) == 1 for c in cs}
    return pred


# ---------- metrics ----------

def pair_counts(pred: list[set], truth: list[set]) -> np.ndarray:
    """Per frame pair: link tp, fp, fn, division tp, fp, fn."""
    out = []
    for p, g in zip(pred, truth):
        tp = len(p & g)
        def divs(s):
            kids: dict[int, set] = {}
            for a, c in s:
                kids.setdefault(a, set()).add(c)
            return {(a, frozenset(cs)) for a, cs in kids.items() if len(cs) == 2}
        dp, dg = divs(p), divs(g)
        dtp = len(dp & dg)
        out.append((tp, len(p) - tp, len(g) - tp, dtp, len(dp) - dtp, len(dg) - dtp))
    return np.array(out, dtype=float).reshape(-1, 6)


def f1(c: np.ndarray, div: bool = False) -> float:
    s = c.sum(axis=0) if c.ndim == 2 else c
    tp, fp, fn = s[3:6] if div else s[0:3]
    return float(2 * tp / (2 * tp + fp + fn)) if (2 * tp + fp + fn) else 1.0


def block_bootstrap_diff(ca: np.ndarray, cb: np.ndarray, block: int = 20, n: int = 2000, seed: int = 20261222):
    """95% interval of F1(a) - F1(b) by moving block bootstrap over frame pairs."""
    rng = np.random.default_rng(seed)
    m = len(ca)
    starts = np.arange(max(1, m - block + 1))
    k = int(np.ceil(m / block))
    diffs = np.empty(n)
    for i in range(n):
        idx = np.concatenate([np.arange(s, min(s + block, m)) for s in rng.choice(starts, size=k)])[:m]
        diffs[i] = f1(ca[idx]) - f1(cb[idx])
    lo, hi = np.percentile(diffs, [2.5, 97.5])
    return float(f1(ca) - f1(cb)), float(lo), float(hi)


def perturb(lin: Lineage, drop: float = 0.0, jitter: float = 0.0, seed: int = 20261222) -> Lineage:
    rng = np.random.default_rng(seed)
    frames, gone = [], set()
    for fr in lin.frames:
        keep = rng.random(len(fr.ids)) >= drop
        gone |= set(fr.ids[~keep].tolist())
        pos = fr.pos[keep] + (rng.normal(0, jitter, size=(int(keep.sum()), 3)) if jitter else 0.0)
        frames.append(Frame(fr.ids[keep], pos, fr.radius[keep]))
    links = [{(p, c) for p, c in s if p not in gone and c not in gone} for s in lin.links]
    return Lineage(frames, links, lin.skipped_gaps, dict(lin.info, drop=drop, jitter=jitter))
