"""E9 plumbing on spheres drawn by code. These check the code, not any result on microscopy."""
from __future__ import annotations

import numpy as np
import pytest

torch = pytest.importorskip("torch")
pytest.importorskip("skimage")

from bionuclei.three_d import model as m  # noqa: E402
from bionuclei.three_d.metrics import instance_scores  # noqa: E402


def spheres(shape=(24, 64, 64), n=6, seed=1):
    rng = np.random.default_rng(seed)
    z, y, x = np.indices(shape)
    labels = np.zeros(shape, np.int32)
    centres = [(12, 16, 16), (12, 16, 46), (12, 46, 16), (12, 46, 46), (6, 31, 31), (18, 31, 31)][:n]
    for i, (cz, cy, cx) in enumerate(centres, 1):
        labels[((z - cz) * 1.8) ** 2 + (y - cy) ** 2 + (x - cx) ** 2 < 9**2] = i
    image = labels.astype(np.float32) * 0 + (labels > 0) * 200 + rng.normal(100, 5, shape)
    return image, labels


def test_shapes_and_multiple():
    net = m.BoundaryUNet3D()
    assert tuple(net.multiple()) == (4, 8, 8)
    out = net(torch.zeros(1, 1, 24, 96, 96))
    assert out.shape == (1, 3, 24, 96, 96)
    assert sum(p.numel() for p in net.parameters()) < 1_000_000, "small enough to train on a CPU"


def test_boundary_target_marks_the_rim_and_where_nuclei_touch():
    lab = np.zeros((5, 9, 9), np.int32)
    lab[1:4, 2:7, 2:5] = 1
    lab[1:4, 2:7, 5:7] = 2
    t = m.boundary_target(lab)
    assert t[2, 4, 3] == m.INSIDE and t[0, 0, 0] == m.BACKGROUND
    assert t[2, 4, 4] == m.BOUNDARY and t[2, 4, 5] == m.BOUNDARY, "touching nuclei are separated by boundary"
    assert t[2, 2, 3] == m.BOUNDARY


def test_decode_recovers_every_nucleus_from_ideal_probabilities():
    _, lab = spheres()
    t = m.boundary_target(lab)
    prob = np.stack([(t == k).astype(np.float32) for k in range(3)])
    scores = instance_scores(lab, m.decode(prob))
    assert scores["f1"] == 1.0, scores


def test_tiled_prediction_has_the_input_shape_and_sums_to_one():
    image, _ = spheres(shape=(26, 70, 75))
    prob = m.predict_probabilities(m.BoundaryUNet3D(), image, tile=(16, 48, 48), overlap=(4, 16, 16))
    assert prob.shape == (3, 26, 70, 75)
    assert np.allclose(prob.sum(0), 1, atol=1e-4)


def test_data_finder_keeps_test_embryos_apart_from_training_ones(tmp_path):
    import tifffile

    from bionuclei.three_d import data

    vol = np.zeros((3, 4, 4), np.uint16)
    for part in ("train", "test"):
        for kind in ("Images", "GroundTruth/GroundTruth_QCANet"):
            folder = tmp_path / kind / part / "Emb01"
            folder.mkdir(parents=True)
            tifffile.imwrite(folder / "Emb01_t001.tif", vol + (1 if part == "test" else 0))
    test = data._index(tmp_path, False)
    assert (True, 1, 1) in test and (False, 1, 1) in test
    assert data.load(test[(True, 1, 1)]).max() == 1, "the test file is the one in the test folder"


def test_training_and_scoring_scripts_run_end_to_end_on_a_fake_dataset(tmp_path, monkeypatch):
    """Two training steps on spheres laid out like BBBC050. Checks the scripts run; it is not a result."""
    import importlib
    import json
    import sys

    import tifffile

    from bionuclei.three_d import data

    for part in ("train", "validation", "test"):
        for name in data.SPLIT[part]:
            emb = name.split("_")[0]
            folder = "test" if part == "test" else "train"
            image, labels = spheres(shape=(8, 32, 32), n=2, seed=len(name))
            for kind, arr in (("Images", image.astype(np.uint16)), ("GroundTruth/GroundTruth_QCANet", labels.astype(np.uint16))):
                d = tmp_path / kind / folder / emb
                d.mkdir(parents=True, exist_ok=True)
                tifffile.imwrite(d / f"{name}.tif", arr)
    sys.path.insert(0, str(data.ROOT / "scripts"))
    train = importlib.import_module("train_e9")
    monkeypatch.setattr(train, "OUT", tmp_path / "E9")
    monkeypatch.setitem(train.C["training"], "steps", 2)
    monkeypatch.setitem(train.C["training"], "patch_zyx", [8, 32, 32])
    monkeypatch.setitem(train.C["selection"], "every_steps", 1)
    monkeypatch.setattr(sys, "argv", ["train_e9.py", str(tmp_path)])
    train.main()
    run = json.loads((tmp_path / "E9" / "run.json").read_text())
    assert run["chosen_step"] in (1, 2) and len(run["checkpoint_sha256"]) == 64
    score = importlib.import_module("run_3d")
    monkeypatch.setattr(score, "ROOT", tmp_path)
    monkeypatch.setattr(sys, "argv", ["run_3d.py", str(tmp_path), "--method", "classical", "--parts", "test"])
    score.main()
    summary = json.loads((tmp_path / "results" / "3d" / "E8" / "summary.json").read_text())
    assert summary["test"]["n_volumes"] == 44 and summary["test"]["n_groups"] == 4
