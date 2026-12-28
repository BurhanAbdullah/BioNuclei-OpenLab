"""Channels by dye, and bright-field/DIC adjustment, in Studio's own JavaScript.

Channel names come from file names (DAPI, FITC, TRITC, Cy5, DIC, ...). The adjustments are checked
against SciPy and NumPy on random images. Runs docs/assets/studio/channels.js and transmitted.js
through tests/js/channels_cli.mjs.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")


class Node:
    def __init__(self):
        self.p = subprocess.Popen(["node", "--import", "./tests/js/register.mjs", "tests/js/channels_cli.mjs"], cwd=ROOT,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")

    def ask(self, **q):
        self.p.stdin.write(json.dumps(q) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def close(self):
        self.p.stdin.close()
        self.p.wait(timeout=30)


@pytest.fixture(scope="module")
def node():
    n = Node()
    yield n
    n.close()


# ---- dye from file name ---------------------------------------------------------------

@pytest.mark.parametrize("name, dye, band, stem", [
    ("field01_DAPI.tif", "DAPI", "blue", "field01"),
    ("control/rep1/field01_w1DAPI.TIF", "DAPI", "blue", "control/rep1/field01"),
    ("img-FITC-01.tif", "FITC", "green", "img_01"),
    ("well_B3_s2_TRITC.ome.tif", "TRITC", "red", "well_B3_s2"),
    ("well_B3_s2_Cy5.tiff", "Cy5", "farred", "well_B3_s2"),
    ("f7_c2GFP.tif", "GFP", "green", "f7"),
    ("f7 AF647.tif", "AF647", "farred", "f7"),
    ("f7_mCherry.tif", "mCherry", "red", "f7"),
    ("x_488nm.tif", "488 nm", "green", "x"),
    ("sample bright field.tif", "Bright-field", "transmitted", "sample"),
    ("sample_DIC.tif", "DIC", "transmitted", "sample"),
    ("s1_phase_contrast.tif", "Phase contrast", "transmitted", "s1"),
])
def test_dye_is_found_in_the_file_name(node, name, dye, band, stem):
    [r] = node.ask(op="detect", names=[name])["result"]
    assert r["dye"]["name"] == dye and r["dye"]["band"] == band and r["stem"] == stem


@pytest.mark.parametrize("name", ["field01.tif", "DAPI_FITC_merge.tif", "dicty_cells.tif", "phase2_day3.tif",
                                  "transfected_01.tif", "BFP2x.tif", "fitch.tif"])
def test_no_dye_or_two_dyes_gives_nothing(node, name):
    assert node.ask(op="detect", names=[name])["result"] == [None]


def test_fields_are_grouped_and_ordered_by_wavelength(node):
    names = [f"rep1/field{f:02d}_{d}.tif" for f in (1, 2, 3) for d in ("Cy5", "DAPI", "TRITC", "FITC")] + ["rep1/notes.tif"]
    g = node.ask(op="group", names=names)
    assert [f["key"] for f in g["fields"]] == ["rep1/field01", "rep1/field02", "rep1/field03"]
    for f in g["fields"]:
        assert [m["dye"]["name"] for m in f["members"]] == ["DAPI", "FITC", "TRITC", "Cy5"]
        assert [m["dye"]["color"] for m in f["members"]] == ["#0000ff", "#00ff00", "#ff0000", "#ff00ff"]
    assert g["singles"] == [12] and g["problems"] == []


def test_same_file_name_in_two_folders_stays_two_fields(node):
    names = ["control/rep1/f1_DAPI.tif", "control/rep1/f1_FITC.tif", "treated/rep1/f1_DAPI.tif", "treated/rep1/f1_FITC.tif"]
    assert [f["key"] for f in node.ask(op="group", names=names)["fields"]] == ["control/rep1/f1", "treated/rep1/f1"]


def test_two_files_of_one_dye_are_not_merged(node):
    g = node.ask(op="group", names=["a_DAPI.tif", "a_w1DAPI.tif", "a_FITC.tif"])
    assert g["fields"] == [] and g["singles"] == [0, 1, 2] and "two files are named DAPI" in g["problems"][0]


@pytest.mark.parametrize("chans", [["DAPI", "FITC"], ["DAPI", "DIC"], ["DAPI", "FITC", "TRITC", "Cy5"]])
@pytest.mark.parametrize("lost", [0, 1])
def test_a_field_left_with_one_file_is_incomplete_not_an_image(node, chans, lost):
    # Found by the random stress test: with two-channel sets, losing one file left a lone file that was
    # treated as an image of its own, so its one channel (FITC, say) would be outlined as nuclei.
    names = [f"rep1/field{f:02d}_{c}.tif" for f in (1, 2, 3) for c in chans]
    keep = [n for n in names if n.startswith("rep1/field02_")][lost]
    names = [n for n in names if not n.startswith("rep1/field02_") or n == keep]  # field02 keeps one file
    g = node.ask(op="group", names=names)
    assert [f["key"] for f in g["fields"]] == ["rep1/field01", "rep1/field03"]
    assert g["singles"] == [] and [i["key"] for i in g["incomplete"]] == ["rep1/field02"]
    assert g["incomplete"][0]["index"] == names.index(keep)
    assert g["problems"] == [f"rep1/field02 has only {chans[lost]}, but most fields have {', '.join(chans)}."]


def test_lone_dye_files_with_no_fields_stay_ordinary_images(node):
    # A folder where each file already holds all its channels, named by its main stain.
    g = node.ask(op="group", names=["a_DAPI.tif", "b_DAPI.tif", "c_DAPI.tif"])
    assert g["fields"] == [] and g["incomplete"] == [] and g["singles"] == [0, 1, 2] and g["problems"] == []


def test_a_field_missing_a_channel_is_reported(node):
    names = [f"f{f}_{d}.tif" for f in (1, 2, 3) for d in ("DAPI", "FITC", "Cy5")][:-1]
    g = node.ask(op="group", names=names)
    assert len(g["fields"]) == 3
    assert g["problems"] == ["f3 has DAPI, FITC, but most fields have DAPI, FITC, Cy5."]


# ---- merge and names ----------------------------------------------------------------

def test_a_field_merges_into_one_image_named_by_dye(node):
    rng = np.random.default_rng(3)
    files = [rng.integers(0, 4096, 12).tolist() for _ in range(4)]
    names = ["f_TRITC.tif", "f_DAPI.tif", "f_Cy5.tif", "f_FITC.tif"]
    r = node.ask(op="merge", names=names, files=files, w=4, h=3)
    assert r["sizeC"] == 4 and r["dtype"] == "uint16"
    assert [c["name"] for c in r["channels"]] == ["DAPI", "FITC", "TRITC", "Cy5"]
    assert r["planes"] == [files[1], files[3], files[0], files[2]]  # pixels unchanged, in wavelength order
    assert r["history"][-1]["operation"] == "merge_channels"
    assert r["history"][-1]["parameters"]["channel_names"] == ["DAPI", "FITC", "TRITC", "Cy5"]
    assert "f_DAPI.tif, f_FITC.tif, f_TRITC.tif, f_Cy5.tif" in r["notes"][-1]


def test_rename_keeps_pixels_and_is_recorded(node):
    planes = [[1, 2, 3, 4], [5, 6, 7, 8]]
    r = node.ask(op="rename", w=2, h=2, sizeC=2, planes=planes, changes=[{"name": "DAPI", "color": "#0000ff"}, {"name": "H3K9me3"}])
    assert [c["name"] for c in r["channels"]] == ["DAPI", "H3K9me3"] and r["planes"] == planes
    assert r["channels"][0]["color"] == "#0000ff" and r["history"][-1]["operation"] == "rename_channels"
    assert "same name" in node.ask(op="rename", w=2, h=2, sizeC=2, planes=planes, changes=[{"name": "a"}, {"name": "A"}])["error"]
    assert "needs a name" in node.ask(op="rename", w=2, h=2, sizeC=2, planes=planes, changes=[{"name": " "}, {"name": "b"}])["error"]
    assert "each of the 2" in node.ask(op="rename", w=2, h=2, sizeC=2, planes=planes, changes=[{"name": "a"}])["error"]


def test_standard_four_names(node):
    four = node.ask(op="four", w=1, h=1, sizeC=4, planes=[[0]] * 4)["names"]
    assert [c["name"] for c in four] == ["DAPI", "FITC", "TRITC", "Cy5"]
    assert "exactly four" in node.ask(op="four", w=1, h=1, sizeC=3, planes=[[0]] * 3)["error"]


# ---- bright-field and DIC adjustment against SciPy -------------------------------------

def bright_field(seed, h=37, w=53):
    """Bright background with a gradient (uneven lamp), dark round objects and noise."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w]
    img = 3000 + 12 * xx + 7 * yy
    for _ in range(5):
        cy, cx, r = rng.integers(4, h - 4), rng.integers(4, w - 4), rng.integers(3, 6)
        img = img - 1200 * ((yy - cy) ** 2 + (xx - cx) ** 2 < r * r)
    return (img + rng.normal(0, 40, (h, w))).clip(0, 65535).round()


@pytest.mark.parametrize("seed", range(6))
@pytest.mark.parametrize("sigma", [5, 12.5])
def test_flat_field_matches_scipy(node, seed, sigma):
    img = bright_field(seed)
    bg = ndi.gaussian_filter(img, sigma, mode="reflect", truncate=4.0)
    expected = img / np.maximum(bg, 1e-6) * bg.mean()
    got = np.array(node.ask(op="flat", plane=img.ravel().tolist(), w=img.shape[1], h=img.shape[0], sigma=sigma)["values"])
    np.testing.assert_allclose(got, expected.ravel().astype(np.float32), rtol=2e-6)


def test_gaussian_flat_field_removes_a_gradient_away_from_the_edges(node):
    # A lamp three times brighter on the right. Away from the edges (more than 2 sigma) the
    # Gaussian estimate follows a ramp exactly, so the corrected image is flat there.
    yy, xx = np.mgrid[0:64, 0:256]
    lamp = 1000.0 + 8 * xx
    got = np.array(node.ask(op="flat", plane=lamp.ravel().tolist(), w=256, h=64, sigma=20)["values"]).reshape(64, 256)
    assert lamp[:, 196:216].mean() / lamp[:, 40:60].mean() > 1.8
    assert abs(got[:, 196:216].mean() / got[:, 40:60].mean() - 1) < 1e-3


def test_gaussian_flat_field_is_partial_at_the_edges(node):
    # The documented limit: within about 2 sigma of the border the correction is partial.
    yy, xx = np.mgrid[0:64, 0:64]
    lamp = 1000.0 + 30 * xx
    got = np.array(node.ask(op="flat", plane=lamp.ravel().tolist(), w=64, h=64, sigma=20)["values"]).reshape(64, 64)
    assert got[:, 54:].mean() / got[:, :10].mean() > 1.2


@pytest.mark.parametrize("seed", range(5))
def test_surface_matches_numpy_least_squares(node, seed):
    img = bright_field(seed)
    h, w = img.shape
    yy, xx = np.mgrid[0:h, 0:w]
    u, v = xx * 2 / (w - 1) - 1, yy * 2 / (h - 1) - 1
    A = np.stack([np.ones_like(u), u, v, u * u, u * v, v * v], -1).reshape(-1, 6)
    coef, *_ = np.linalg.lstsq(A, img.ravel(), rcond=None)
    got = np.array(node.ask(op="surface", plane=img.ravel().tolist(), w=w, h=h)["values"])
    np.testing.assert_allclose(got, A @ coef, rtol=1e-9, atol=1e-6)


def test_surface_flat_field_is_flat_up_to_the_edges(node):
    yy, xx = np.mgrid[0:64, 0:64]
    lamp = 1000.0 + 30 * xx + 0.2 * (yy - 32) ** 2
    got = np.array(node.ask(op="flat", plane=lamp.ravel().tolist(), w=64, h=64, sigma=0, method="surface")["values"])
    np.testing.assert_allclose(got, np.full(64 * 64, lamp.mean()), rtol=1e-6)


@pytest.mark.parametrize("seed", range(4))
def test_invert_matches_numpy(node, seed):
    img = bright_field(seed)
    got = np.array(node.ask(op="invert", plane=img.ravel().tolist())["values"])
    np.testing.assert_array_equal(got, (img.min() + img.max() - img).ravel().astype(np.float32))


@pytest.mark.parametrize("seed", range(6))
@pytest.mark.parametrize("sigma", [3, 8])
def test_local_contrast_matches_scipy(node, seed, sigma):
    img = bright_field(seed)
    mu = ndi.gaussian_filter(img, sigma, mode="reflect", truncate=4.0)
    m2 = ndi.gaussian_filter(img * img, sigma, mode="reflect", truncate=4.0)
    expected = (img - mu) / np.sqrt(np.maximum(m2 - mu * mu, 0) + 1e-6)
    got = np.array(node.ask(op="local", plane=img.ravel().tolist(), w=img.shape[1], h=img.shape[0], sigma=sigma)["values"])
    np.testing.assert_allclose(got, expected.ravel().astype(np.float32), rtol=1e-4, atol=1e-4)


def test_steps_run_in_order_flat_invert_contrast(node):
    img = bright_field(9)
    h, w = img.shape
    bg = ndi.gaussian_filter(img, 10, mode="reflect", truncate=4.0)
    flat = img / bg * bg.mean()
    inv = flat.min() + flat.max() - flat
    got = np.array(node.ask(op="plane", plane=img.ravel().tolist(), w=w, h=h, opts={"flatten": 10, "invert": True})["values"])
    np.testing.assert_allclose(got, inv.ravel().astype(np.float32), rtol=1e-5)


def test_adjusting_a_stack_changes_only_the_chosen_channel(node):
    rng = np.random.default_rng(1)
    dapi, dic = rng.integers(0, 4000, 120).tolist(), bright_field(2, 10, 12).ravel().tolist()
    r = node.ask(op="adjust", w=12, h=10, sizeC=2, planes=[dapi, dic], opts={"channels": [1], "invert": True})
    assert r["dtype"] == "float32" and r["planes"][0] == dapi
    np.testing.assert_array_equal(r["planes"][1], (min(dic) + max(dic) - np.array(dic)).astype(np.float32))
    e = r["history"][-1]
    assert e["operation"] == "transmitted_adjustment" and e["parameters"]["channels"] == [1] and e["parameters"]["invert"] is True


def test_adjustment_limits_are_enforced(node):
    q = dict(op="adjust", w=2, h=2, planes=[[1, 2, 3, 4]])
    assert "at least one" in node.ask(**q, opts={})["error"]
    assert "between 5 and 200" in node.ask(**q, opts={"flatten": 2})["error"]
    assert "between 2 and 100" in node.ask(**q, opts={"localContrast": 500})["error"]
    assert "Choose the bright-field" in node.ask(**q, opts={"channels": [3], "invert": True})["error"]
