"""TrackGNN-small: edge classification on a candidate graph between two frames, then Hungarian decoding.

Settings: configs/tracking/e12.json ("model"). CPU only.
"""
from __future__ import annotations

import numpy as np
import torch
from scipy.optimize import linear_sum_assignment
from scipy.spatial import cKDTree
from torch import nn

from .e12 import BIG, Frame

K, R_CAND, R_DENS = 8, 15.0, 10.0
N_NODE, N_EDGE = 3, 7


def _node_features(f: Frame) -> np.ndarray:
    if len(f.ids) == 0:
        return np.zeros((0, N_NODE), np.float32)
    tree = cKDTree(f.pos)
    dens = np.array([len(x) - 1 for x in tree.query_ball_point(f.pos, R_DENS)], float)
    centre = np.linalg.norm(f.pos - f.pos.mean(axis=0), axis=1)
    return np.stack([f.radius / 5.0, dens / 10.0, centre / 30.0], axis=1).astype(np.float32)


def candidates(a: Frame, b: Frame):
    """Edges (i in a, j in b): each a's K nearest b within R_CAND, plus each b's nearest a."""
    if len(a.ids) == 0 or len(b.ids) == 0:
        return np.zeros((0, 2), int), np.zeros((0, N_EDGE), np.float32)
    tb, ta = cKDTree(b.pos), cKDTree(a.pos)
    pairs = set()
    d, j = tb.query(a.pos, k=min(K, len(b.ids)), distance_upper_bound=R_CAND)
    d, j = np.atleast_2d(d), np.atleast_2d(j)
    if d.shape[0] != len(a.ids):
        d, j = d.T, j.T
    for i in range(len(a.ids)):
        for dd, jj in zip(d[i], j[i]):
            if np.isfinite(dd):
                pairs.add((i, int(jj)))
    d2, i2 = ta.query(b.pos, k=1, distance_upper_bound=R_CAND)
    for jj, (dd, ii) in enumerate(zip(np.atleast_1d(d2), np.atleast_1d(i2))):
        if np.isfinite(dd):
            pairs.add((int(ii), jj))
    e = np.array(sorted(pairs), int).reshape(-1, 2)
    if len(e) == 0:
        return e, np.zeros((0, N_EDGE), np.float32)
    delta = b.pos[e[:, 1]] - a.pos[e[:, 0]]
    dist = np.linalg.norm(delta, axis=1)
    ratio = b.radius[e[:, 1]] / np.maximum(a.radius[e[:, 0]], 1e-6)
    rank_a = np.zeros(len(e))
    rank_b = np.zeros(len(e))
    for col, rank in ((0, rank_a), (1, rank_b)):
        for v in np.unique(e[:, col]):
            m = np.where(e[:, col] == v)[0]
            rank[m[np.argsort(dist[m])]] = np.arange(len(m))
    feats = np.column_stack([delta / 5.0, dist / 5.0, ratio, rank_a / K, rank_b / K]).astype(np.float32)
    return e, feats


def mlp(i: int, o: int, h: int = 32) -> nn.Module:
    return nn.Sequential(nn.Linear(i, h), nn.ReLU(), nn.Linear(h, o))


class TrackGNN(nn.Module):
    def __init__(self, hidden: int = 32, rounds: int = 3):
        super().__init__()
        self.na, self.nb, self.ne = mlp(N_NODE, hidden), mlp(N_NODE, hidden), mlp(N_EDGE, hidden)
        self.edge = nn.ModuleList(mlp(3 * hidden, hidden) for _ in range(rounds))
        self.upa = nn.ModuleList(mlp(2 * hidden, hidden) for _ in range(rounds))
        self.upb = nn.ModuleList(mlp(2 * hidden, hidden) for _ in range(rounds))
        self.out = nn.Linear(hidden, 1)

    def forward(self, xa, xb, e, xe):
        ha, hb, he = self.na(xa), self.nb(xb), self.ne(xe)
        ia, ib = e[:, 0], e[:, 1]
        for fe, fa, fb in zip(self.edge, self.upa, self.upb):
            he = he + fe(torch.cat([he, ha[ia], hb[ib]], 1))
            ma = torch.zeros_like(ha).index_add_(0, ia, he)
            mb = torch.zeros_like(hb).index_add_(0, ib, he)
            ca = torch.zeros(len(ha), 1).index_add_(0, ia, torch.ones(len(ia), 1)).clamp(min=1)
            cb = torch.zeros(len(hb), 1).index_add_(0, ib, torch.ones(len(ib), 1)).clamp(min=1)
            ha = ha + fa(torch.cat([ha, ma / ca], 1))
            hb = hb + fb(torch.cat([hb, mb / cb], 1))
        return self.out(he).squeeze(1)


def pair_tensors(a: Frame, b: Frame, truth: set | None = None):
    e, xe = candidates(a, b)
    y = None
    if truth is not None:
        ta = a.ids[e[:, 0]] if len(e) else np.zeros(0, int)
        tb = b.ids[e[:, 1]] if len(e) else np.zeros(0, int)
        y = torch.tensor([(int(p), int(c)) in truth for p, c in zip(ta, tb)], dtype=torch.float32)
    return (torch.from_numpy(_node_features(a)), torch.from_numpy(_node_features(b)),
            torch.from_numpy(e).long(), torch.from_numpy(xe), y, e)


def decode(a: Frame, b: Frame, e: np.ndarray, p: np.ndarray, tau: float, first: float = 0.5) -> set:
    if len(e) == 0:
        return set()
    cost = np.full((len(a.ids), len(b.ids)), BIG)
    cost[e[:, 0], e[:, 1]] = -np.log(np.clip(p, 1e-9, 1.0))
    prob = np.zeros_like(cost)
    prob[e[:, 0], e[:, 1]] = p
    r, c = linear_sum_assignment(cost)
    keep = [(i, j) for i, j in zip(r, c) if cost[i, j] < BIG and prob[i, j] > first]
    out = {(int(a.ids[i]), int(b.ids[j])) for i, j in keep}
    used_a, used_b = sorted({i for i, _ in keep}), {j for _, j in keep}
    free_b = [j for j in range(len(b.ids)) if j not in used_b]
    if used_a and free_b:
        sub = cost[np.ix_(used_a, free_b)]
        r2, c2 = linear_sum_assignment(sub)
        out |= {(int(a.ids[used_a[i]]), int(b.ids[free_b[j]])) for i, j in zip(r2, c2)
                if sub[i, j] < BIG and prob[used_a[i], free_b[j]] > tau}
    return out


def predict(model: TrackGNN, frames: list[Frame], tau: float) -> list[set]:
    model.eval()
    out = []
    with torch.no_grad():
        for t in range(len(frames) - 1):
            xa, xb, e, xe, _, enp = pair_tensors(frames[t], frames[t + 1])
            p = torch.sigmoid(model(xa, xb, e, xe)).numpy() if len(enp) else np.zeros(0)
            out.append(decode(frames[t], frames[t + 1], enp, p, tau))
    return out
