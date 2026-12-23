#!/usr/bin/env python3
"""Download BBBC050 (CC BY 3.0), check MD5 against configs/3d/datasets.json and unpack.

Usage: python scripts/3d/download_bbbc050.py --out data/3d/bbbc050
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def md5(path: Path) -> str:
    h = hashlib.md5()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def fetch(url: str, dest: Path, expected_md5: str) -> None:
    if dest.exists() and md5(dest) == expected_md5:
        print(f"ok (cached) {dest.name}")
        return
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(url, timeout=120) as r, tmp.open("wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    got = md5(tmp)
    if got != expected_md5:
        tmp.unlink()
        raise SystemExit(f"MD5 mismatch for {dest.name}: expected {expected_md5}, got {got}")
    tmp.rename(dest)
    print(f"ok {dest.name} {expected_md5}")


def safe_extract(archive: Path, out: Path) -> None:
    with zipfile.ZipFile(archive) as z:
        for member in z.namelist():
            target = (out / member).resolve()
            if not str(target).startswith(str(out.resolve())):
                raise SystemExit(f"Refusing to extract {member} outside {out}")
        z.extractall(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=ROOT / "data" / "3d" / "bbbc050")
    args = ap.parse_args()
    cfg = json.loads((ROOT / "configs" / "3d" / "datasets.json").read_text())["BBBC050"]
    args.out.mkdir(parents=True, exist_ok=True)
    for name, f in cfg["files"].items():
        dest = args.out / name
        fetch(f["url"], dest, f["md5"])
        safe_extract(dest, args.out)
    split = json.loads((ROOT / "configs" / "3d" / "bbbc050_split.json").read_text())
    missing = []
    for part, folder in (("train", "train"), ("validation", "train"), ("test", "test")):
        for name in split[part]:
            for sub in ("Images/{0}/Images", "GroundTruth/{0}/GroundTruth_QCANet"):
                p = args.out / sub.format(folder) / f"{name}.tif"
                if not p.exists():
                    missing.append(str(p))
    if missing:
        raise SystemExit(f"{len(missing)} files named in the split are missing, e.g. {missing[0]}")
    print(f"BBBC050 ready in {args.out}: {sum(len(split[k]) for k in ('train', 'validation', 'test'))} volumes")


if __name__ == "__main__":
    main()
