"""E14 code checks with a stand-in segmenter. They test the pairing, tuning and decision code, not Cellpose."""
from __future__ import annotations

import importlib
import json
import sys

import numpy as np
import tifffile

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parents[1] / "src"))
from bionuclei.three_d import data  # noqa: E402
from test_three_d_model import spheres  # noqa: E402

sys.path.insert(0, str(data.ROOT / "scripts"))
e14 = importlib.import_module("run_e14")


def test_paired_bootstrap_verdicts():
    g = ["a"] * 5 + ["b"] * 5 + ["c"] * 5
    assert e14.paired_bootstrap([0.2] * 15, g)["verdict"] == "E9 better"
    assert e14.paired_bootstrap([-0.2] * 15, g)["verdict"] == "Cellpose better"
    mixed = [0.3] * 5 + [-0.3] * 5 + [0.0] * 5
    assert e14.paired_bootstrap(mixed, g)["verdict"] == "no clear difference"


def test_end_to_end_with_a_stand_in(tmp_path, monkeypatch):
    for part in ("train", "validation", "test"):
        for name in data.SPLIT[part]:
            emb = name.split("_")[0]
            folder = "test" if part == "test" else "train"
            image, labels = spheres(shape=(8, 32, 32), n=2, seed=len(name))
            for kind, arr in (("Images", image.astype(np.uint16)), ("GroundTruth/GroundTruth_QCANet", labels.astype(np.uint16))):
                d = tmp_path / kind / folder / emb
                d.mkdir(parents=True, exist_ok=True)
                tifffile.imwrite(d / f"{name}.tif", arr)
    calls = []

    def stand_in(v, diameter, anisotropy):
        calls.append((diameter, anisotropy))
        return spheres(shape=v.shape, n=2, seed=0)[1] if diameter != 16 else np.zeros(v.shape, np.uint16)

    out = tmp_path / "E14"
    e14.main([str(tmp_path), "--out", str(out)], segment=stand_in)
    s = json.loads((out / "summary.json").read_text())
    assert s["diameter_px"] in e14.CFG["comparator"]["diameter_px_grid"]
    assert {a for _, a in calls} == {2.1875, 2.5}, "validation and test use their own voxel shapes"
    assert s["cellpose_test"]["n_volumes"] == 44 and s["paired_e9_minus_cellpose"]["n_groups"] == 4
    assert s["paired_e9_minus_cellpose"]["verdict"] in ("E9 better", "Cellpose better", "no clear difference")
