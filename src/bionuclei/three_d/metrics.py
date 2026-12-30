"""Instance metrics for 3-D label volumes (protocol: docs/validation/3d/E8_PROTOCOL.md).

A prediction matches a ground-truth object when their IoU is above 0.5. Above
0.5 a match is unique, so no assignment step is needed. Regions marked as
"undefined" (NIS3D confidence 1) are handled as the NIS3D authors specify:
ground-truth objects there are not counted, and a prediction with more than
half of its voxels inside them counts as neither a true nor a false positive.
"""
from __future__ import annotations

from collections.abc import Sequence

import numpy as np

IOU_THRESHOLD = 0.5


def _overlaps(gt: np.ndarray, pred: np.ndarray):
    g, p = gt.ravel().astype(np.int64), pred.ravel().astype(np.int64)
    both = (g > 0) & (p > 0)
    pairs, inter = np.unique(np.stack([g[both], p[both]]), axis=1, return_counts=True)
    g_size = np.bincount(g, minlength=int(g.max()) + 1)
    p_size = np.bincount(p, minlength=int(p.max()) + 1)
    return pairs, inter, g_size, p_size


def instance_scores(gt: np.ndarray, pred: np.ndarray, ignore: np.ndarray | None = None) -> dict:
    """Score one volume. ``ignore`` marks undefined voxels (True = undefined)."""
    if gt.shape != pred.shape:
        raise ValueError(f"Shape mismatch: gt {gt.shape} vs pred {pred.shape}")
    gt = np.asarray(gt)
    pred = np.asarray(pred)
    gt_ids = set(np.unique(gt[gt > 0]).tolist())
    pred_ids = set(np.unique(pred[pred > 0]).tolist())
    if ignore is not None:
        ignore = np.asarray(ignore, dtype=bool)
        undefined_gt = set(np.unique(gt[(gt > 0) & ignore]).tolist())
        gt_ids -= undefined_gt
        p = pred.ravel().astype(np.int64)
        in_ignore = np.bincount(p[ignore.ravel()], minlength=int(p.max()) + 1)
        p_size = np.bincount(p, minlength=int(p.max()) + 1)
        pred_ids = {i for i in pred_ids if in_ignore[i] * 2 <= p_size[i]}
    pairs, inter, g_size, p_size = _overlaps(gt, pred)
    matched_ious = []
    matched_gt, matched_pred = set(), set()
    for (gi, pi), n in zip(pairs.T.tolist(), inter.tolist()):
        if gi not in gt_ids or pi not in pred_ids:
            continue
        iou = n / (g_size[gi] + p_size[pi] - n)
        if iou > IOU_THRESHOLD:
            matched_ious.append(iou)
            matched_gt.add(gi)
            matched_pred.add(pi)
    tp = len(matched_ious)
    fp = len(pred_ids) - len(matched_pred)
    fn = len(gt_ids) - len(matched_gt)
    n_gt, n_pred = len(gt_ids), len(pred_ids)
    fg_g, fg_p = gt > 0, pred > 0
    if ignore is not None:
        fg_g, fg_p = fg_g & ~ignore, fg_p & ~ignore
    denom = fg_g.sum() + fg_p.sum()
    return {
        "n_gt": n_gt,
        "n_pred": n_pred,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": tp / n_pred if n_pred else (1.0 if n_gt == 0 else 0.0),
        "recall": tp / n_gt if n_gt else 1.0,
        "f1": 2 * tp / (2 * tp + fp + fn) if (tp + fp + fn) else 1.0,
        "mean_matched_iou": float(np.mean(matched_ious)) if matched_ious else 0.0,
        "count_abs_error": abs(n_pred - n_gt),
        "count_rel_error": abs(n_pred - n_gt) / n_gt if n_gt else float(n_pred > 0),
        "foreground_dice": float(2 * (fg_g & fg_p).sum() / denom) if denom else 1.0,
    }


SUMMARY_METRICS = ("f1", "precision", "recall", "mean_matched_iou", "count_rel_error", "foreground_dice")


def summarise(rows: Sequence[dict], groups: Sequence[str], iterations: int = 2000, seed: int = 42) -> dict:
    """Mean of per-volume scores, pooled F1, and 95% intervals from a bootstrap over groups.

    Volumes from one embryo or sample are correlated, so the bootstrap resamples
    whole groups, not single volumes. With fewer than two groups no interval is given.
    """
    if len(rows) != len(groups) or not rows:
        raise ValueError("rows and groups must be non-empty and of equal length")
    names = sorted(set(groups))
    index = {g: [i for i, x in enumerate(groups) if x == g] for g in names}
    rng = np.random.default_rng(seed)
    out: dict = {"n_volumes": len(rows), "n_groups": len(names), "iterations": iterations, "seed": seed,
                 "resampling_unit": "group (embryo or sample)"}
    tp, fp, fn = (sum(r[k] for r in rows) for k in ("tp", "fp", "fn"))
    out["pooled_f1"] = 2 * tp / (2 * tp + fp + fn) if (tp + fp + fn) else 1.0
    out["total_gt"] = sum(r["n_gt"] for r in rows)
    out["total_pred"] = sum(r["n_pred"] for r in rows)
    for metric in SUMMARY_METRICS:
        values = np.asarray([float(r[metric]) for r in rows])
        entry = {"mean": float(values.mean())}
        if len(names) >= 2:
            draws = []
            for _ in range(iterations):
                pick = rng.integers(0, len(names), size=len(names))
                idx = [i for k in pick for i in index[names[k]]]
                draws.append(values[idx].mean())
            entry["lower_95"] = float(np.quantile(draws, 0.025))
            entry["upper_95"] = float(np.quantile(draws, 0.975))
        out[metric] = entry
    return out
