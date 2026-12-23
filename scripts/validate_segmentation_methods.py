"""Every Studio segmentation method on real nuclei: the 50 test images of the StarDist-prepared fluorescence
subset of BBBC038 (CC0), against their hand-drawn masks.

    python scripts/validate_segmentation_methods.py /path/to/dsb2018 --out results/browser/segmentation_methods.json

Runs the Studio's own JavaScript through tests/js/segment_cli.mjs. Every method uses Studio's default settings
(smoothing 1 px, minimum area 50 px, seed distance 6 px); nothing is tuned on these images, so the table
shows what a user gets without adjusting anything. Object F1 at IoU 0.5 (one-to-one matching, as in E8 to
E14), and AJI. Intervals: 2,000 bootstrap resamples of images, seed 42.
"""
from __future__ import annotations

import argparse
import json
import platform
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import tifffile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from bionuclei.metrics import aji_score  # noqa: E402
from bionuclei.three_d.metrics import instance_scores  # noqa: E402

def aji_fast(pred: np.ndarray, target: np.ndarray) -> float:
    """The same rule as bionuclei.metrics.aji_score (greedy by true id, highest IoU among unused predictions,
    ties to the lower prediction id), computed from one pixel contingency table instead of mask loops."""
    p, t = pred.ravel().astype(np.int64), target.ravel().astype(np.int64)
    pid, pinv = np.unique(p, return_inverse=True)
    tid, tinv = np.unique(t, return_inverse=True)
    if (tid > 0).sum() == 0 and (pid > 0).sum() == 0:
        return 1.0
    if (tid > 0).sum() == 0 or (pid > 0).sum() == 0:
        return 0.0
    table = np.zeros((len(tid), len(pid)), np.int64)
    np.add.at(table, (tinv, pinv), 1)
    ta, pa = table.sum(1), table.sum(0)
    ti, pi = np.where(tid > 0)[0], np.where(pid > 0)[0]
    used = np.zeros(len(pid), bool)
    inter = union = 0.0
    for i in ti:
        best, bj = 0.0, -1
        for j in pi[table[i, pi] > 0]:
            if used[j]:
                continue
            iou = table[i, j] / (ta[i] + pa[j] - table[i, j])
            if iou > best:
                best, bj = iou, j
        if bj < 0:
            union += ta[i]
            continue
        used[bj] = True
        inter += table[i, bj]
        union += ta[i] + pa[bj] - table[i, bj]
    union += pa[pi[~used[pi]]].sum()
    return float(inter / union) if union else 1.0


THRESHOLDS = ["otsu", "li", "triangle", "yen", "mean", "isodata", "minimum", "local", "local:mean", "local:sauvola", "local:niblack"]
SPLITS = ["none", "distance", "intensity", "gradient"]
LOCAL = {"method": "gaussian", "blockSize": 51}  # defaults from results/browser/segmentation_local_defaults.json


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument("root", type=Path)
    ap.add_argument("--out", type=Path, default=ROOT / "results" / "browser" / "segmentation_methods.json")
    a = ap.parse_args(argv)
    files = sorted((a.root / "test" / "images").glob("*.tif"))
    if len(files) != 50:
        sys.exit(f"Expected the 50 test images, found {len(files)}")
    data = [(f.name, tifffile.imread(f).astype(np.float64), tifffile.imread(a.root / "test" / "masks" / f.name).astype(np.int32)) for f in files]
    node = subprocess.Popen(["node", "--import", "./tests/js/register.mjs", "tests/js/segment_cli.mjs"], cwd=ROOT,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
    rng = np.random.default_rng(42)
    boot = rng.integers(0, len(data), size=(2000, len(data)))
    t0 = time.time()
    # The fast AJI must agree with the project's own on real cases before it is used.
    for name, img, gt in data[:5]:
        noisy = gt.copy()
        noisy[::7] = 0
        assert abs(aji_fast(noisy, gt) - aji_score(noisy, gt)) < 1e-12, name
    rows = []
    for th in THRESHOLDS:
        for sp in SPLITS:
            f1s, ajis, tp = [], [], np.zeros(3)
            failed = 0
            local = {"method": th.split(":")[1], "blockSize": 51} if ":" in th else LOCAL
            for name, img, gt in data:
                h, w = img.shape
                q = {"op": "segment", "plane": img.ravel().tolist(), "w": w, "h": h, "opts": {"threshold": "local" if th.startswith("local") else th, "split": sp, "local": local}}
                node.stdin.write(json.dumps(q) + "\n")
                node.stdin.flush()
                r = json.loads(node.stdout.readline())
                if "error" in r:
                    failed += 1
                    pred = np.zeros_like(gt)
                else:
                    pred = np.array(r["labels"], np.int32).reshape(h, w)
                s = instance_scores(gt, pred)
                f1s.append(s["f1"])
                ajis.append(aji_fast(pred, gt))
                tp += [s["tp"], s["fp"], s["fn"]]
            f1s, ajis = np.array(f1s), np.array(ajis)
            bf = f1s[boot].mean(axis=1)
            rows.append({"threshold": th, "split": sp, "mean_f1": float(f1s.mean()),
                         "f1_ci95": [float(np.quantile(bf, 0.025)), float(np.quantile(bf, 0.975))],
                         "pooled_f1": float(2 * tp[0] / (2 * tp[0] + tp[1] + tp[2])), "mean_aji": float(ajis.mean()),
                         "images_failed": failed, "tp_fp_fn": [int(x) for x in tp], "per_image_f1": [round(float(x), 4) for x in f1s]})
            print(f"{th:9s} {sp:9s} F1 {f1s.mean():.3f} [{rows[-1]['f1_ci95'][0]:.3f}, {rows[-1]['f1_ci95'][1]:.3f}] AJI {ajis.mean():.3f} failed {failed}", flush=True)
    node.stdin.close()
    node.wait(timeout=30)
    import scipy
    import skimage
    record = {
        "what": "Studio segmentation methods on real nuclei, default settings, nothing tuned on these images",
        "data": "BBBC038 fluorescence subset prepared by StarDist, test split, 50 images with hand-drawn masks. CC0 1.0. Caicedo et al. 2019, doi 10.1038/s41592-019-0612-7",
        "settings": {"smooth_px": 1, "min_area_px": 50, "min_seed_distance_px": 6, "local": "block 51 px; offset and k from results/browser/segmentation_local_defaults.json (chosen on training images)"},
        "metric": "object F1 at IoU 0.5, one-to-one (bionuclei.three_d.metrics.instance_scores); AJI (the rule of bionuclei.metrics.aji_score, computed from a contingency table and checked against it)",
        "interval": "2,000 bootstrap resamples of images, seed 42",
        "rows": rows,
        "seconds": round(time.time() - t0, 1),
        "versions": {"python": platform.python_version(), "numpy": np.__version__, "scipy": scipy.__version__, "scikit-image": skimage.__version__,
                     "node": subprocess.check_output(["node", "--version"], text=True).strip()},
    }
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(record, indent=1) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
