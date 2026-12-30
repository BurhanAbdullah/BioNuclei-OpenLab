#!/usr/bin/env python3
"""Download NIS3D (CC BY 4.0) from Zenodo, check MD5, unpack and record each sample's Info.txt.

NIS3D is a test domain only. Writes <out>/samples.json with each sample folder,
its Info.txt text and the voxel size if Info.txt states one (else null).

Usage: python scripts/3d/download_nis3d.py --out data/3d/nis3d
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from download_bbbc050 import fetch, safe_extract  # noqa: E402

VOXEL = re.compile(r"(\d*\.?\d+)\s*(?:um|µm|micron[s]?)?\s*[x×*]\s*(\d*\.?\d+)\s*(?:um|µm|micron[s]?)?\s*[x×*]\s*(\d*\.?\d+)", re.I)


def parse_voxel(text: str):
    """Return the first 'a x b x c' triple in Info.txt as stated (x, y, z order unknown until read)."""
    m = VOXEL.search(text)
    return [float(v) for v in m.groups()] if m else None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=ROOT / "data" / "3d" / "nis3d")
    args = ap.parse_args()
    cfg = json.loads((ROOT / "configs" / "3d" / "datasets.json").read_text())["NIS3D"]
    args.out.mkdir(parents=True, exist_ok=True)
    f = cfg["files"]["NIS3D.zip"]
    dest = args.out / "NIS3D.zip"
    fetch(f["url"], dest, f["md5"])
    safe_extract(dest, args.out)
    samples = []
    for data in sorted(args.out.rglob("*.tif")):
        if data.name.lower() != "data.tif":
            continue
        folder = data.parent
        gt = next((p for p in folder.iterdir() if p.name.lower() in ("groundtruth.tif", "gt.tif")), None)
        conf = next((p for p in folder.iterdir() if p.name.lower() == "confidencescore.tif"), None)
        info = next((p for p in folder.iterdir() if p.name.lower() == "info.txt"), None)
        text = info.read_text(errors="replace") if info else ""
        samples.append({
            "sample": folder.name,
            "data": str(data.relative_to(args.out)),
            "ground_truth": str(gt.relative_to(args.out)) if gt else None,
            "confidence": str(conf.relative_to(args.out)) if conf else None,
            "info_txt": text.strip(),
            "voxel_triple_as_stated": parse_voxel(text),
        })
    if not samples:
        raise SystemExit("No Data.tif found after unpacking NIS3D")
    (args.out / "samples.json").write_text(json.dumps(samples, indent=1))
    print(f"NIS3D ready: {len(samples)} samples")
    for s in samples:
        print(f"  {s['sample']}: gt={'yes' if s['ground_truth'] else 'NO'} voxel={s['voxel_triple_as_stated']}")


if __name__ == "__main__":
    main()
