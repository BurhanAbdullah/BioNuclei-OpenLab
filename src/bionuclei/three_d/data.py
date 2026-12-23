"""Find BBBC050 volumes and their ground truth by name, wherever the archives put them."""
from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
SPLIT = json.loads((ROOT / "configs" / "3d" / "bbbc050_split.json").read_text(encoding="utf-8"))


def _key(name: str, test: bool) -> tuple[bool, int, int]:
    m = re.fullmatch(r"Emb(\d+)_t(\d+)", name)
    return (test, int(m.group(1)), int(m.group(2)))


def _index(folder: Path, truth: bool) -> dict[tuple[bool, int, int], Path]:
    """Training and test embryos can share numbers in the archives, so a volume is told apart by a 'test' folder."""
    out = {}
    for p in folder.rglob("*.tif*"):
        parts = [x.lower() for x in p.relative_to(folder).parts]
        if truth != any("groundtruth" in x for x in parts):
            continue
        if truth and not any("qcanet" in x for x in parts):
            continue
        m = re.search(r"emb(\d+)[_-]?t(\d+)", p.stem, re.I)
        if m:
            key = (any(x == "test" or x.startswith("test") for x in parts[:-1]), int(m.group(1)), int(m.group(2)))
            if key in out:
                raise ValueError(f"Two files claim {key}: {out[key]} and {p}")
            out[key] = p
    return out


def pairs(folder: Path, part: str) -> list[tuple[str, Path, Path]]:
    """(name, image, labels) for every volume of a split part ('train', 'validation' or 'test')."""
    images, truth = _index(folder, False), _index(folder, True)
    if not any(k[0] for k in images):
        raise FileNotFoundError(f"No 'test' folder found under {folder}; the test embryos cannot be told apart from training ones.")
    keys = [(n, _key(n, part == "test")) for n in SPLIT[part]]
    missing = [n for n, k in keys if k not in images or k not in truth]
    if missing:
        raise FileNotFoundError(f"{len(missing)} volumes of {part} not found in {folder}, for example {missing[:3]}")
    return [(n, images[k], truth[k]) for n, k in keys]


def load(path: Path) -> np.ndarray:
    import tifffile

    a = tifffile.imread(path)
    a = np.squeeze(a)
    if a.ndim != 3:
        raise ValueError(f"{path.name}: expected a (Z, Y, X) volume, got {a.shape}")
    return a
