"""Python port of the Studio's classical 3-D segmentation (``morphology.js`` ``segment3d``).

Per-plane Gaussian smoothing in X and Y (scipy ``reflect`` boundary, truncate 4),
one Otsu threshold over the whole volume with 256 bins, 26-connected labelling,
and a minimum object volume. Labels are renumbered in raster order, as in the
Studio. This is not machine learning. A parity test checks it against the
JavaScript on the same volume.
"""
from __future__ import annotations

import numpy as np
from scipy import ndimage as ndi

STUDIO_DEFAULTS = {"smooth": 1.0, "min_volume": 200}


def otsu_256(values: np.ndarray) -> float:
    """Otsu threshold exactly as ``labels.js`` ``otsu``: 256 bins over [min, max]."""
    v = np.asarray(values, dtype=np.float64).ravel()
    v = v[np.isfinite(v)]
    lo, hi = float(v.min()), float(v.max())
    if not hi > lo:
        return lo
    span = hi - lo
    idx = np.minimum(255, np.floor((v - lo) / span * 256).astype(np.int64))
    counts = np.bincount(idx, minlength=256).astype(np.float64)
    bins = np.arange(256, dtype=np.float64)
    w_b = np.cumsum(counts)
    sum_b = np.cumsum(bins * counts)
    total, total_sum = w_b[-1], sum_b[-1]
    best, at = -1.0, 0
    for i in range(256):
        if not w_b[i]:
            continue
        w_f = total - w_b[i]
        if not w_f:
            break
        between = w_b[i] * w_f * (sum_b[i] / w_b[i] - (total_sum - sum_b[i]) / w_f) ** 2
        if between > best:
            best, at = between, i
    return lo + (at + 1) * span / 256


def smooth_planes(volume: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur of each Z plane in X and Y, as the Studio does."""
    vol = np.asarray(volume, dtype=np.float64)
    if sigma <= 0:
        return vol.copy()
    radius = max(1, int(round(4 * sigma)))
    return ndi.gaussian_filter(vol, sigma=(0, sigma, sigma), mode="reflect", truncate=radius / sigma)


def segment3d(volume: np.ndarray, smooth: float = STUDIO_DEFAULTS["smooth"],
              min_volume: int = STUDIO_DEFAULTS["min_volume"]) -> tuple[np.ndarray, dict]:
    """Return (labels, parameters) for a (Z, Y, X) volume."""
    if volume.ndim != 3:
        raise ValueError(f"Expected a (Z, Y, X) volume, got shape {volume.shape}")
    sm = smooth_planes(volume, smooth)
    threshold = otsu_256(sm)
    labels, count = ndi.label(sm > threshold, structure=np.ones((3, 3, 3), dtype=bool))
    sizes = np.bincount(labels.ravel(), minlength=count + 1)
    keep = sizes >= min_volume
    keep[0] = False
    mapping = np.zeros(count + 1, dtype=np.int32)
    mapping[keep] = np.arange(1, int(keep.sum()) + 1, dtype=np.int32)
    params = {
        "method": "classical 3-D (port of Studio segment3d)",
        "model": "none (not machine learning)",
        "smoothing_sigma_px": smooth,
        "threshold": threshold,
        "connectivity": 26,
        "min_volume_voxels": min_volume,
    }
    return mapping[labels], params
