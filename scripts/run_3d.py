"""Score 3-D methods on BBBC050 under docs/validation/3d/E8_PROTOCOL.md.

  python scripts/run_3d.py data/3d/BBBC050 --method classical            # E8
  python scripts/run_3d.py data/3d/BBBC050 --method e9 --parts test      # E9, once, after training
Writes results/3d/<E8|E9>/per_volume.csv, summary.json and run.json.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from bionuclei.three_d import data  # noqa: E402
from bionuclei.three_d.classical import segment3d  # noqa: E402
from bionuclei.three_d.metrics import instance_scores, summarise  # noqa: E402


def _peak_mb():
    """Peak memory in MB; None on Windows, which has no resource module."""
    try:
        import resource
    except ImportError:
        return None
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder", type=Path)
    ap.add_argument("--method", choices=["classical", "e9"], required=True)
    ap.add_argument("--parts", nargs="+", default=["validation", "test"])
    a = ap.parse_args()
    out = ROOT / "results" / "3d" / ("E8" if a.method == "classical" else "E9")
    out.mkdir(parents=True, exist_ok=True)
    if a.method == "e9":
        import torch

        from bionuclei.three_d import model as m

        net = m.BoundaryUNet3D()
        net.load_state_dict(torch.load(out / "e9.pt", map_location="cpu", weights_only=True))
        torch.set_num_threads(4)
        method = lambda v: m.segment(net, v)  # noqa: E731
    else:
        method = lambda v: segment3d(v)[0]  # noqa: E731
    rows, start, sums = [], time.time(), hashlib.sha256()
    for part in a.parts:
        for name, img, gt in data.pairs(a.folder, part):
            v, g = data.load(img), data.load(gt)
            sums.update(v.tobytes())
            t0 = time.time()
            s = instance_scores(g, method(v))
            rows.append({"part": part, "volume": name, "embryo": f"{part}:{name.split('_')[0]}", "method": a.method, "seconds": round(time.time() - t0, 2), **s})
            print(rows[-1], flush=True)
    with open(out / "per_volume.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    summary = {part: summarise([r for r in rows if r["part"] == part], groups=[r["embryo"] for r in rows if r["part"] == part]) for part in a.parts}
    (out / "summary.json").write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8")
    commit = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, cwd=ROOT).stdout.strip()
    run = {"commit": commit, "method": a.method, "parts": a.parts, "volumes_sha256": sums.hexdigest(), "wall_clock_minutes": round((time.time() - start) / 60, 1),
           "peak_memory_mb": _peak_mb(), "threads": 2}
    (out / "score_run.json").write_text(json.dumps(run, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
