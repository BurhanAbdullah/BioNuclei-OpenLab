"""E14: E9 against Cellpose 3 'nuclei' in 3-D on BBBC050, exactly as frozen in configs/3d/e14.json.

    python scripts/run_e14.py data/3d/BBBC050

Tunes Cellpose's diameter on the validation embryos, scores the test embryos once, pairs each test volume
with the retained E9 row, and writes results/3d/E14/. Prints the summary as JSON at the end.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from bionuclei.three_d import data  # noqa: E402
from bionuclei.three_d.metrics import instance_scores, summarise  # noqa: E402

def peak_mb():
    try:
        import resource  # Unix only
    except ImportError:
        return None
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024)


CFG = json.loads((ROOT / "configs" / "3d" / "e14.json").read_text(encoding="utf-8"))


def paired_bootstrap(diffs: list[float], groups: list[str], iterations: int = 2000, seed: int = 42) -> dict:
    names = sorted(set(groups))
    index = {g: [i for i, x in enumerate(groups) if x == g] for g in names}
    d = np.asarray(diffs, float)
    rng = np.random.default_rng(seed)
    draws = []
    for _ in range(iterations):
        pick = rng.integers(0, len(names), size=len(names))
        draws.append(d[[i for k in pick for i in index[names[k]]]].mean())
    lo, hi = float(np.quantile(draws, 0.025)), float(np.quantile(draws, 0.975))
    verdict = "E9 better" if lo > 0 else ("Cellpose better" if hi < 0 else "no clear difference")
    return {"mean_difference": float(d.mean()), "lower_95": lo, "upper_95": hi, "verdict": verdict, "n_volumes": len(d), "n_groups": len(names)}


def pooled(rows):
    tp, fp, fn = (sum(int(r[k]) for r in rows) for k in ("tp", "fp", "fn"))
    return 2 * tp / (2 * tp + fp + fn) if (tp + fp + fn) else 1.0


def late(rows):
    return [r for r in rows if int(str(r["volume"]).split("_t")[1]) >= 401]


def main(argv, segment=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", type=Path)
    ap.add_argument("--out", type=Path, default=ROOT / "results" / "3d" / "E14")
    a = ap.parse_args(argv)
    t0 = time.time()
    version = "test-double"
    if segment is None:
        import cellpose
        import torch
        from cellpose import models

        torch.set_num_threads(CFG["threads"])
        version = getattr(cellpose, "__version__", None) or __import__("importlib.metadata").metadata.version("cellpose")
        model = models.Cellpose(model_type="nuclei", gpu=False)

        def segment(v, diameter, anisotropy):
            masks = model.eval(v.astype(np.float32), channels=[0, 0], do_3D=True, z_axis=0, anisotropy=anisotropy, diameter=diameter)[0]
            return np.asarray(masks)

    an = CFG["comparator"]["anisotropy"]
    val = [(n, data.load(i), data.load(g)) for n, i, g in data.pairs(a.folder, "validation")]
    tuning = {}
    for d in CFG["comparator"]["diameter_px_grid"]:
        f = [instance_scores(g, segment(v, d, an["validation"]))["f1"] for _, v, g in val]
        tuning[d] = float(np.mean(f))
        print("diameter", d, "validation mean F1", round(tuning[d], 4), flush=True)
    best_d = max(tuning, key=lambda k: (tuning[k], -k))
    rows = []
    for name, img, gt in data.pairs(a.folder, "test"):
        v, g = data.load(img), data.load(gt)
        t1 = time.time()
        s = instance_scores(g, segment(v, best_d, an["test"]))
        rows.append({"part": "test", "volume": name, "embryo": f"test:{name.split('_')[0]}", "method": "cellpose3_nuclei",
                     "seconds": round(time.time() - t1, 2), **s})
        print(rows[-1], flush=True)
    e9 = {r["volume"]: r for r in csv.DictReader(open(ROOT / "results" / "3d" / "E9" / "per_volume.csv", encoding="utf-8")) if r["part"] == "test"}
    missing = [r["volume"] for r in rows if r["volume"] not in e9]
    if missing:
        sys.exit(f"E9 has no retained row for {missing}")
    diffs = [float(e9[r["volume"]]["f1"]) - float(r["f1"]) for r in rows]
    summary = {
        "experiment": "E14", "config": "configs/3d/e14.json", "cellpose_version": version,
        "diameter_tuning_validation_mean_f1": tuning, "diameter_px": best_d,
        "cellpose_test": summarise(rows, [r["embryo"] for r in rows]),
        "pooled_f1": {"cellpose": pooled(rows), "e9": pooled(list(e9.values()))},
        "late_pooled_f1": {"cellpose": pooled(late(rows)), "e9": pooled(late(list(e9.values())))},
        "paired_e9_minus_cellpose": paired_bootstrap(diffs, [r["embryo"] for r in rows]),
        "compute": {"wall_minutes": round((time.time() - t0) / 60, 1), "peak_memory_mb": peak_mb(),
                    "threads": CFG["threads"]},
    }
    a.out.mkdir(parents=True, exist_ok=True)
    with open(a.out / "per_volume.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    (a.out / "summary.json").write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8")
    print("SUMMARY_JSON_BEGIN")
    print(json.dumps(summary, indent=1))
    print("SUMMARY_JSON_END")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
