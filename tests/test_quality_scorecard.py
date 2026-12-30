"""Image quality scorecard (docs/assets/studio/quality-scorecard.js), on SYNTHETIC images.

Sharpness and crowding are checked against numpy/scipy. Each verdict rule is checked on an image built to
trigger it (saturation, no pixel size, a Z-stack without a Z step, blur, crowding), and a clean image is
"ready" everywhere it applies. Objective and NA are read from OME-XML when present.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")
S = 128
CAL = {"x": 0.325, "y": 0.325, "z": None, "unit": "µm"}


def card(tmp_path, planes, dtype="uint16", **kw):
    f = tmp_path / "in.json"
    f.write_text(json.dumps({"w": planes[0].shape[1], "h": planes[0].shape[0], "dtype": dtype, "planes": [p.ravel().tolist() for p in planes], **kw}))
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", "tests/js/scorecard_cli.mjs", str(f)], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    assert out.returncode == 0, out.stderr[-1500:]
    return json.loads(out.stdout)


def nuclei(rng, blur=0.0, noise=20, peak=3000, n=9):
    yy, xx = np.mgrid[:S, :S]; img = np.full((S, S), 200.0); labels = np.zeros((S, S), np.int32)
    for k in range(n):
        cy, cx = 22 + 42 * (k // 3), 22 + 42 * (k % 3); m = (yy - cy) ** 2 + (xx - cx) ** 2 <= 15 ** 2
        img[m] += peak * (0.7 + 0.3 * rng.random(m.sum())); labels[m] = k + 1
    if blur: img = ndimage.gaussian_filter(img, blur)
    return np.clip(rng.normal(img, noise), 0, 65535).astype(np.uint16), labels


def verdicts(out):
    return {a["label"]: a["verdict"] for a in out["analyses"]}


def test_sharpness_and_crowding_match_numpy(tmp_path):
    rng = np.random.default_rng(1)
    img, labels = nuclei(rng)
    out = card(tmp_path, [img], calibration=CAL, labels=labels.ravel().tolist(), count=9)
    f = img.astype(float)
    lap = (4 * f - np.roll(f, 1, 0) - np.roll(f, -1, 0) - np.roll(f, 1, 1) - np.roll(f, -1, 1))[1:-1, 1:-1]
    k = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]])
    sigma = np.sqrt(np.pi / 2) * np.abs(ndimage.convolve(f, k)[1:-1, 1:-1]).sum() / (6 * (S - 2) * (S - 2))
    assert out["channels"][0]["sharpness"] == pytest.approx(lap.var() / (20 * sigma ** 2), rel=1e-6)
    assert out["crowding"] == {"nuclei": 9, "touching_percent": 0, "coverage_percent": pytest.approx(100 * (labels > 0).mean())}


def test_a_clean_image_is_ready(tmp_path):
    img, labels = nuclei(np.random.default_rng(2))
    v = verdicts(card(tmp_path, [img], calibration=CAL, labels=labels.ravel().tolist(), count=9))
    assert v["Outlining nuclei"] == v["Intensity measurements"] == v["Chromatin texture analysis"] == v["Foci counting"] == v["Size and shape in µm"] == "ready", v
    assert v["3-D analysis"] == v["Tracking"] == "not suitable"


def test_pure_noise_has_sharpness_near_one_and_blur_is_flagged(tmp_path):
    rng = np.random.default_rng(3)
    noise = rng.normal(1000, 30, (S, S)).astype(np.uint16)
    assert card(tmp_path, [noise], calibration=CAL)["channels"][0]["sharpness"] == pytest.approx(1, abs=0.15)
    blurred, labels = nuclei(rng, blur=4, noise=20)
    out = card(tmp_path, [blurred], calibration=CAL)
    a = {x["label"]: x for x in out["analyses"]}
    assert a["Chromatin texture analysis"]["verdict"] == "caution" and "out of focus" in a["Chromatin texture analysis"]["text"]


def test_saturation_explained_per_analysis(tmp_path):
    rng = np.random.default_rng(4)
    img, _ = nuclei(rng)
    mild = img.copy(); mild.ravel()[rng.choice(img.size, 60, replace=False)] = 65535  # 0.37%
    a = {x["label"]: x for x in card(tmp_path, [mild], calibration=CAL)["analyses"]}
    assert a["Chromatin texture analysis"]["text"].startswith("Chromatin texture analysis is possible, but 0.37% of pixels are saturated")
    assert a["Intensity measurements"]["verdict"] == "caution"
    heavy = img.copy(); heavy[:20] = 65535  # 15.6%
    a = {x["label"]: x for x in card(tmp_path, [heavy], calibration=CAL)["analyses"]}
    assert a["Intensity measurements"]["verdict"] == "not suitable" and "shorter exposure" in a["Intensity measurements"]["text"]


def test_metadata_checks(tmp_path):
    img, labels = nuclei(np.random.default_rng(5))
    out = card(tmp_path, [img])
    assert verdicts(out)["Size and shape in µm"] == "not suitable" and any("No pixel size" in c["text"] for c in out["checks"])
    out = card(tmp_path, [img], sizeZ=3, calibration=CAL)
    assert verdicts(out)["3-D analysis"] == "not suitable" and any("no Z step" in c["text"] for c in out["checks"])
    out = card(tmp_path, [img], sizeT=4, calibration=CAL)
    assert verdicts(out)["Tracking"] == "caution"
    out = card(tmp_path, [img], calibration={"x": 50, "y": 50, "z": None, "unit": "µm"})
    assert any("unusual for light microscopy" in c["text"] for c in out["checks"])
    ome = '<?xml version="1.0"?><OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06"><Instrument ID="Instrument:0"><Objective ID="Objective:0" NominalMagnification="60" LensNA="1.4" Immersion="Oil"/><Detector ID="Detector:0" Model="Orca-Flash4.0"/></Instrument></OME>'
    acq = card(tmp_path, [img], calibration=CAL, description=ome)["acquisition"]
    assert acq["objective"] == {"magnification": 60, "numerical_aperture": 1.4, "immersion": "Oil"} and acq["detector"] == "Orca-Flash4.0"


def test_crowding_is_flagged(tmp_path):
    rng = np.random.default_rng(6)
    img, _ = nuclei(rng)
    labels = np.zeros((S, S), np.int32); labels[10:60, 10:40] = 1; labels[10:60, 40:70] = 2; labels[70:100, 10:40] = 3
    out = card(tmp_path, [img], calibration=CAL, labels=labels.ravel().tolist(), count=3)
    assert out["crowding"]["touching_percent"] == pytest.approx(200 / 3)
    a = {x["label"]: x for x in out["analyses"]}
    assert a["Outlining nuclei"]["verdict"] == "caution" and "touch another nucleus" in a["Outlining nuclei"]["text"]
