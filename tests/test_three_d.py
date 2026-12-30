"""3-D data, metrics and classical-baseline tests (E8). All volumes here are synthetic."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

from bionuclei.three_d.classical import otsu_256, segment3d
from bionuclei.three_d.metrics import instance_scores, summarise

ROOT = Path(__file__).resolve().parents[1]


def balls(shape=(20, 48, 56), centres=((6, 12, 14), (12, 30, 36), (14, 14, 40)), r=5, bg=100.0, fg=1500.0, seed=0):
    z, y, x = np.indices(shape)
    vol = np.full(shape, bg)
    lab = np.zeros(shape, np.int32)
    for i, (cz, cy, cx) in enumerate(centres, 1):
        m = (z - cz) ** 2 + (y - cy) ** 2 + (x - cx) ** 2 <= r * r
        vol[m] = fg
        lab[m] = i
    vol += np.random.default_rng(seed).normal(0, 20, shape)
    return vol, lab


def test_split_has_no_embryo_in_two_parts():
    split = json.loads((ROOT / "configs/3d/bbbc050_split.json").read_text())
    embryos = {part: {v.split("_")[0] for v in split[part]} for part in ("train", "validation", "test")}
    assert not embryos["train"] & embryos["validation"]
    assert not (embryos["train"] | embryos["validation"]) & embryos["test"]
    assert embryos["validation"] == {"Emb06", "Emb11"}
    assert (len(split["train"]), len(split["validation"]), len(split["test"])) == (99, 22, 44)


def test_dataset_records_name_licences_and_checksums():
    cfg = json.loads((ROOT / "configs/3d/datasets.json").read_text())
    assert cfg["BBBC050"]["licence"].startswith("CC BY 3.0")
    assert cfg["NIS3D"]["licence"].startswith("CC BY 4.0")
    for ds in cfg.values():
        for f in ds["files"].values():
            assert len(f["md5"]) == 32


def test_perfect_prediction_scores_one():
    _, lab = balls()
    s = instance_scores(lab, lab)
    assert (s["tp"], s["fp"], s["fn"], s["f1"], s["mean_matched_iou"], s["count_rel_error"]) == (3, 0, 0, 1.0, 1.0, 0.0)


def test_missed_and_extra_objects_are_counted():
    _, lab = balls()
    pred = lab.copy()
    pred[pred == 3] = 0
    pred[0:3, 0:3, 0:3] = 7
    s = instance_scores(lab, pred)
    assert (s["tp"], s["fp"], s["fn"]) == (2, 1, 1)
    assert s["f1"] == pytest.approx(4 / 6)


def test_iou_must_exceed_half():
    gt = np.zeros((1, 1, 4), np.int32)
    gt[0, 0, :2] = 1
    pred = np.zeros_like(gt)
    pred[0, 0, 1:4] = 1  # IoU 1/4
    assert instance_scores(gt, pred)["tp"] == 0


def test_undefined_regions_follow_the_nis3d_rule():
    _, lab = balls()
    ignore = lab == 3  # object 3 lies in an undefined region
    pred = lab.copy()
    pred[0:3, 0:3, 0:3] = 9
    ignore[0:3, 0:3, 0:2] = True  # 18 of 27 voxels of prediction 9 are undefined
    s = instance_scores(lab, pred, ignore=ignore)
    assert (s["n_gt"], s["tp"], s["fp"], s["fn"]) == (2, 2, 0, 0)


def test_summary_bootstraps_over_groups():
    labels = [balls(seed=i)[1] for i in range(4)]
    rows = [instance_scores(lab, lab) for lab in labels]
    out = summarise(rows, ["a", "a", "b", "b"], iterations=50)
    assert out["n_groups"] == 2 and out["pooled_f1"] == 1.0
    assert out["f1"]["lower_95"] == out["f1"]["upper_95"] == 1.0
    single = summarise(rows[:1], ["a"])
    assert "lower_95" not in single["f1"]


def test_otsu_matches_a_two_level_image():
    v = np.r_[np.full(100, 10.0), np.full(100, 200.0)]
    assert 10 < otsu_256(v) <= 200


def test_classical_finds_separate_balls():
    vol, lab = balls()
    pred, params = segment3d(vol, smooth=1, min_volume=50)
    s = instance_scores(lab, pred)
    assert s["tp"] == 3 and s["fp"] == 0
    assert params["connectivity"] == 26


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is required for the parity check")
def test_classical_port_matches_studio_javascript(tmp_path):
    vol, _ = balls(shape=(12, 30, 34), centres=((4, 8, 9), (7, 20, 24)), r=4, seed=3)
    vol = vol.astype(np.float32)
    (tmp_path / "vol.json").write_text(json.dumps({"shape": vol.shape, "data": vol.ravel().tolist()}))
    script = tmp_path / "run.mjs"
    script.write_text(
        "import { segment3d } from '" + (ROOT / "docs/assets/studio/morphology.js").as_uri() + "';\n"
        "import { readFileSync } from 'node:fs';\n"
        f"const v = JSON.parse(readFileSync('{(tmp_path / 'vol.json').as_posix()}', 'utf8'));\n"
        "const [d, h, w] = v.shape; const planes = [];\n"
        "for (let z = 0; z < d; z++) planes.push(Float32Array.from(v.data.slice(z * h * w, (z + 1) * h * w)));\n"
        "const out = segment3d(planes, w, h, { smooth: 1, minVolume: 30 });\n"
        "console.log(JSON.stringify({ count: out.count, labels: out.labels.map(p => Array.from(p)) }));\n"
    )
    done = subprocess.run(["node", "--import", "./tests/js/register.mjs", str(script)], cwd=ROOT,
                          capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr
    js = json.loads(done.stdout)
    py, _ = segment3d(vol, smooth=1, min_volume=30)
    assert js["count"] == int(py.max()) == 2
    assert np.array_equal(np.asarray(js["labels"]).reshape(vol.shape), py)
