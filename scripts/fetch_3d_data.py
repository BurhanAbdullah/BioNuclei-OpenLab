"""Download the 3-D datasets named in configs/3d/datasets.json and check every file against its MD5.

  python scripts/fetch_3d_data.py BBBC050 [--to data/3d]
  python scripts/fetch_3d_data.py NIS3D   [--to data/3d]

Nothing is downloaded silently: the script names each file, its size and its licence first.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "configs" / "3d" / "datasets.json").read_text(encoding="utf-8"))


def md5(path: Path) -> str:
    h = hashlib.md5()  # noqa: S324 - matches the checksum the publisher gives, not used for security
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dataset", choices=sorted(CONFIG))
    ap.add_argument("--to", type=Path, default=ROOT / "data" / "3d")
    a = ap.parse_args()
    d = CONFIG[a.dataset]
    out = a.to / a.dataset
    out.mkdir(parents=True, exist_ok=True)
    print(f"{a.dataset}: {d['licence']}\nCite: {d['citation']}")
    for name, f in d["files"].items():
        target = out / name
        if not target.exists() or md5(target) != f["md5"]:
            print(f"Downloading {name} ({f.get('bytes', 0) / 1e6:.0f} MB) from {f['url']}")
            try:
                urllib.request.urlretrieve(f["url"], target)  # noqa: S310 - fixed https URL from the config
            except OSError as e:
                sys.exit(f"Could not download {name}: {e}. If your network blocks this host, download it in a browser and put it at {target}.")
        got = md5(target)
        if got != f["md5"]:
            sys.exit(f"{name}: MD5 is {got}, expected {f['md5']}. The file was not used.")
        print(f"{name}: MD5 matches")
        with zipfile.ZipFile(target) as z:
            for member in z.namelist():
                if member.startswith("/") or ".." in Path(member).parts:
                    sys.exit(f"{name} holds an unsafe path {member!r}. Nothing was extracted.")
            z.extractall(out)
    print(f"Ready in {out}")


if __name__ == "__main__":
    main()
