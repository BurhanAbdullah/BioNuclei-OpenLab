#!/usr/bin/env python3
"""Teach by painting on real images: strokes are taken from the expert outlines, the rest of each image is scored.

    python scripts/validate_teach_real.py --data /path/to/dsb2018

Uses the 45 validation images of E11, never its test images. Real people paint differently, so this is a guide.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from train_browser_model import load  # noqa: E402
from validate_studio_random import Studio, arr, b64  # noqa: E402


def dice(p, t):
    return float(2 * (p & t).sum() / max(1, p.sum() + t.sum()))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, required=True)
    items, s, rows = load(ap.parse_args().data / "train")[::10], Studio(), []
    for k, (name, a, m) in enumerate(items):
        rng, truth, (h, w) = np.random.default_rng([3, k]), m > 0, a.shape
        yy, xx = np.mgrid[:h, :w]
        inside, outside, marks = ndi.binary_erosion(truth, iterations=2), ~ndi.binary_dilation(truth, iterations=2), np.zeros((h, w), np.uint8)
        near = outside & ndi.binary_dilation(truth, iterations=8)
        for c, where, n in ((1, inside if inside.any() else truth, 8), (2, near if near.any() else outside, 6), (2, outside, 4)):
            spots = np.flatnonzero(where)
            for i in rng.choice(spots, min(n, len(spots)), replace=False):
                y, x = divmod(int(i), w)
                marks[(np.hypot(yy - y, xx - x) <= 3) & (where if c == 2 else inside | (where & truth))] = c
        if min((marks == 1).sum(), (marks == 2).sum()) < 5:
            continue
        q = {"plane": b64(a.astype(np.float64)), "w": w, "h": h}
        p, rest = arr(s("classifier", **q, marks=b64(marks), classes=2)["probability"][0], (h, w)) > 0.5, marks == 0
        o = arr(s("segment", **q, options={"smooth": 1, "minArea": 80, "split": True, "minDistance": 8})["labels"], (h, w)) > 0
        rows.append({"image": name, "painted_percent": round(100 * float((marks > 0).mean()), 2), "taught": dice(p[rest], truth[rest]), "classical": dice(o[rest], truth[rest])})
    med = {k: round(float(np.median([r[k] for r in rows])), 3) for k in ("painted_percent", "taught", "classical")}
    low = {k: round(float(np.quantile([r[k] for r in rows], 0.1)), 3) for k in ("taught", "classical")}
    out = {"data": "BBBC038 fluorescence subset (CC0), the 45 validation images of E11", "score": "Dice of nucleus pixels, painted pixels left out", "images": len(rows), "median": med, "lowest_tenth": low, "taught_is_higher_on": sum(r["taught"] > r["classical"] for r in rows), "limits": ["Strokes are drawn from expert outlines by a program, not by a person."], "rows": rows}
    (ROOT / "results/browser/teach_real.json").write_text(json.dumps(out, indent=1) + "\n")
    print({k: v for k, v in out.items() if k != "rows"})


if __name__ == "__main__":
    main()
