"""Studio's nuclei tracking and spot counting on real, public microscope data. CPU only.

Tracking: the first 20 frames of Cell Tracking Challenge Fluo-N2DL-HeLa, sequence 02 (HeLa H2B-GFP,
Mitocheck), as shipped with trackastra (BSD-3-Clause). The human tracking markers come from the challenge's
ground truth, as polygons in most-ieeta/Cell-tracking-challenge. Studio's tracker runs with its default
settings, once on the challenge's own outlines (to judge linking alone) and once on Studio's own outlines.
trackpy links the same outlines as an independent reference.

Spots: the 20 test crops of FociRad (gamma-H2AX in blood cells after 0, 2 and 6 Gy of X-rays; github.com/
Khaisang/FociRad, no licence stated, so nothing is copied here). The crops have no counts per image, so the
check is the dose response. Sensitivity is set on the 0 Gy controls only, as labs do, then the irradiated
cells are counted with that setting.

  git clone --depth 1 https://github.com/weigertlab/trackastra
  git clone --depth 1 https://github.com/most-ieeta/Cell-tracking-challenge
  git clone --depth 1 https://github.com/Khaisang/FociRad
  python scripts/validate_real_data.py trackastra Cell-tracking-challenge FociRad
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

import numpy as np
import tifffile
from PIL import Image
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
from scipy.stats import spearmanr

ROOT = Path(__file__).resolve().parents[1]
FRAMES, MATCH_PX = 20, 6
GRID = [5, 7.5, 10, 12.5, 15, 17.5, 20, 25, 30, 40]
DIAMETERS = [16, 24]


def node(job: dict, work: Path) -> object:
    f = work / "job.json"
    job["out"] = str(work / "out.json")
    f.write_text(json.dumps(job), encoding="utf-8")
    subprocess.run(["node", str(ROOT / "scripts" / "real_data_worker.mjs"), str(f)], check=True)
    return json.loads(Path(job["out"]).read_text(encoding="utf-8"))


def truth_markers(wkt_zip: Path) -> dict[int, dict[int, np.ndarray]]:
    out: dict[int, dict[int, list]] = {}
    with zipfile.ZipFile(wkt_zip) as z:
        for name in z.namelist():
            m = re.search(r"02_GT/TRA/segmented/cell(\d+)-(\d+)\.wkt$", name)
            if m and int(m.group(1)) < FRAMES:
                pts = np.array([[float(v) for v in p.split()] for p in re.findall(r"[\d.]+ [\d.]+", z.read(name).decode())])
                out.setdefault(int(m.group(1)), {}).setdefault(int(m.group(2)), []).append(pts.mean(0))
    return {t: {i: np.mean(v, 0) for i, v in d.items()} for t, d in out.items()}


def score(tracks: list[tuple[int, list]], gt: dict) -> dict:
    pts: list[list] = [[] for _ in range(FRAMES)]
    for tid, points in tracks:
        for t, x, y in points:
            if int(t) < FRAMES:
                pts[int(t)].append((x, y, tid))
    owner = []
    for t in range(FRAMES):
        a = np.array(pts[t])
        d, i = cKDTree(a[:, :2]).query(np.array(list(gt[t].values())))
        owner.append({g: int(a[k, 2]) for g, dd, k in zip(gt[t], d, i) if dd < MATCH_PX})
    links = found = kept = 0
    for t in range(FRAMES - 1):
        for g in gt[t]:
            if g in gt[t + 1]:
                links += 1
                both = g in owner[t] and g in owner[t + 1]
                found += both
                kept += both and owner[t][g] == owner[t + 1][g]
    wrong = sum(1 for t in range(FRAMES - 1) for g1, o1 in owner[t].items() for g2, o2 in owner[t + 1].items() if o1 == o2 and g1 != g2)
    return {"links_in_truth": links, "links_with_both_nuclei_found": found, "links_kept": kept,
            "share_kept": round(kept / links, 4), "share_kept_where_found": round(kept / found, 4), "wrong_joins": wrong}


def tracking(trackastra: Path, ctc: Path, work: Path) -> dict:
    res = trackastra / "trackastra" / "data" / "resources"
    img, err = tifffile.imread(res / "Fluo_Hela_02_img.tif"), tifffile.imread(res / "Fluo_Hela_02_ERR_SEG.tif")
    assert img.shape[0] == FRAMES
    img.astype("<u2").tofile(work / "img.bin")
    err.astype("<u2").tofile(work / "lab.bin")
    gt = truth_markers(ctc / "WKT files" / "Fluo-N2DL-HeLa-WKT.zip")
    h, w = img.shape[1:]
    out = {"data": {"movie": "Cell Tracking Challenge Fluo-N2DL-HeLa, sequence 02, frames 1 to 20", "from": "trackastra (BSD-3-Clause) and most-ieeta/Cell-tracking-challenge",
                    "sha256": hashlib.sha256(img.tobytes()).hexdigest(), "human_markers": sum(len(v) for v in gt.values()), "match_radius_px": MATCH_PX}}
    for name, labels in (("studio_on_challenge_outlines", "lab.bin"), ("studio_on_its_own_outlines", None)):
        r = node({"kind": "track", "w": w, "h": h, "frames": FRAMES, "image": str(work / "img.bin"), "labels": str(work / labels) if labels else None}, work)
        out[name] = score([(t["id"], t["points"]) for t in r["tracks"]], gt) | {"tracks": len(r["tracks"]), "seconds": r["seconds"]}
    import pandas as pd
    import trackpy as tp

    tp.quiet()
    rows = [(t, x, y) for t, f in enumerate(err) for y, x in ndi.center_of_mass(f > 0, f, np.unique(f)[1:])]
    linked = tp.link(pd.DataFrame(rows, columns=["frame", "x", "y"]), 20, memory=1)
    out["trackpy_on_challenge_outlines"] = score([(p, g[["frame", "x", "y"]].values.tolist()) for p, g in linked.groupby("particle")], gt) | {"trackpy_version": tp.__version__}
    return out


def foci(fociRad: Path, work: Path) -> dict:
    files = sorted((fociRad / "Example of test dataset").glob("*.png"))
    images = []
    for f in files:
        a = np.asarray(Image.open(f))[..., 1].astype("<u2")
        a.tofile(work / f"{f.stem}.bin")
        images.append([str(work / f"{f.stem}.bin"), a.shape[1], a.shape[0]])
    settings = [[d, s] for d in DIAMETERS for s in GRID]
    counts = node({"kind": "foci", "images": images, "settings": settings}, work)
    dose = [int(f.stem.split("Gy")[0]) for f in files]
    out = {"data": {"images": "FociRad test crops, gamma-H2AX, green channel", "from": "github.com/Khaisang/FociRad, no licence stated", "per_dose": {g: dose.count(g) for g in sorted(set(dose))},
                    "sha256": hashlib.sha256(b"".join(f.read_bytes() for f in files)).hexdigest()},
           "rule": "smallest Sensitivity in the grid whose mean count on the 0 Gy controls is at most 1"}
    for d in DIAMETERS:
        col = {s: [c[settings.index([d, s])][0] for c in counts] for s in GRID}
        mean = lambda s, g: round(float(np.mean([c for c, x in zip(col[s], dose) if x == g])), 2)  # noqa: E731
        chosen = next(s for s in GRID if mean(s, 0) <= 1)
        out[f"diameter_{d}_px"] = {
            "default_sensitivity_5": {f"{g} Gy": mean(5, g) for g in (0, 2, 6)},
            "default_warned_images": sum(c[settings.index([d, 5])][1] > 0 for c in counts),
            "chosen_on_controls": chosen,
            "with_chosen": {f"{g} Gy": mean(chosen, g) for g in (0, 2, 6)},
            "range_with_chosen": {f"{g} Gy": [min(c for c, x in zip(col[chosen], dose) if x == g), max(c for c, x in zip(col[chosen], dose) if x == g)] for g in (0, 2, 6)},
            "spearman_dose_vs_count": round(float(spearmanr(dose, col[chosen])[0]), 3),
        }
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("trackastra", type=Path)
    ap.add_argument("ctc", type=Path)
    ap.add_argument("focirad", type=Path)
    a = ap.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        result = {"tracking": tracking(a.trackastra, a.ctc, work), "foci": foci(a.focirad, work)}
    target = ROOT / "results" / "browser" / "real_data.json"
    target.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=1))


if __name__ == "__main__":
    main()
