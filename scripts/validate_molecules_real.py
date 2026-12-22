"""Single-molecule module on a real recording: 1 µm beads in water (trackpy-examples, BSD-3-Clause or CC BY 3.0).

The beads have a known size, so the Stokes-Einstein equation gives the diffusion coefficient to expect.
trackpy, an independent program, tracks the same recording as a second reference. CPU only.

  git clone https://github.com/soft-matter/trackpy-examples
  python scripts/validate_molecules_real.py path/to/trackpy-examples
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
from imageio.v3 import imread

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import validate_studio_random as v  # noqa: E402

# Scale, frame rate, search range and memory are those of the recording's own walkthrough notebook.
# WINDOW is trackpy's search window. Studio asks for the width of the spot itself, which is measured on the first frame.
PIXEL, RATE, WINDOW, JUMP, GAP = 100 / 285, 24, 11, 5, 3
BOLTZMANN, BEAD = 1.380649e-23, 1.0e-6
WATER = {20: 1.0016e-3, 22: 0.9544e-3, 25: 0.8900e-3}  # viscosity in Pa s, IAPWS


def expected(celsius: int) -> float:
    return BOLTZMANN * (273.15 + celsius) / (3 * math.pi * WATER[celsius] * BEAD) * 1e12


def spot_width(s: v.Studio, plane: np.ndarray, w: int, h: int) -> float:
    """Median full width of the spots on one frame, from Studio's own fits, starting at 4 px. No diffusion value is used."""
    width = 4.0
    for _ in range(5):
        fits = s("spot_widths", plane=v.b64(plane), w=w, h=h, find={"diameter": width, "sensitivity": 5})
        width = float(np.median(fits)) * 2.3548
    return round(width, 1)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("folder", type=Path)
    ap.add_argument("--frames", type=int, default=300)
    a = ap.parse_args()
    files = sorted((a.folder / "sample_data" / "bulk_water").glob("*.png"))[: a.frames]
    green = [imread(f)[..., 1] for f in files]
    planes = [(255 - g).astype(np.float32) for g in green]  # the beads are dark, the module looks for bright spots
    h, w = planes[0].shape
    s, t0 = v.Studio(), time.time()
    diameter = spot_width(s, planes[0], w, h)
    r = s("molecules", planes=[v.b64(p) for p in planes], w=w, h=h, find={"diameter": diameter, "sensitivity": 5}, link={"maxJump": JUMP, "maxGap": GAP}, k=PIXEL, dt=1 / RATE, exposure=0, minTrack=5, maxJump=JUMP)
    ours = r["summary"]
    seconds = time.time() - t0

    import trackpy as tp

    tp.quiet()
    found = tp.batch(np.stack(green), WINDOW, minmass=20, invert=True, processes=1)
    tracks = tp.filter_stubs(tp.link(found, JUMP, memory=GAP), 25)
    tracks = tracks[(tracks["mass"] > 50) & (tracks["size"] < 2.6) & (tracks["ecc"] < 0.3)]  # the notebook's own filter
    moving = tp.subtract_drift(tracks.copy()).reset_index(drop=True)
    d = {}
    for name, table in (("trackpy", tracks.reset_index(drop=True)), ("trackpy, drift removed", moving)):
        msd = tp.emsd(table, PIXEL, RATE, max_lagtime=10)
        d[name] = float(np.polyfit(msd.index.values, msd.values, 1)[0] / 4)
    out = {
        "recording": {"name": "bulk_water, trackpy-examples", "url": "https://github.com/soft-matter/trackpy-examples", "licence": "BSD-3-Clause or CC BY 3.0", "frames": len(files), "size": [h, w], "sha256_of_frames": hashlib.sha256(b"".join(f.read_bytes() for f in files)).hexdigest()},
        "settings": {"pixel_um": PIXEL, "frames_per_second": RATE, "spot_width_px": diameter, "spot_width_source": "median fitted width on the first frame", "trackpy_window_px": WINDOW, "furthest_jump_px": JUMP, "dark_frames": GAP, "source": "the recording's own walkthrough notebook, except the spot width"},
        "expected_um2_per_s": {f"{c} C": round(expected(c), 4) for c in WATER},
        "studio": ours, "studio_warnings": r["warnings"], "studio_spots_per_frame": float(np.mean([len(f) for f in r["frames"]])),
        "trackpy_spots_per_frame": len(found) / len(files), "trackpy_um2_per_s": d, "trackpy_version": tp.__version__, "studio_seconds": round(seconds, 1),
    }
    target = ROOT / "results" / "browser" / "molecules_real.json"
    target.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
