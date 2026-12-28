"""Studio writes OME-TIFF (docs/assets/studio/export.js, writeOmeTiff).

The files are SYNTHETIC stacks whose pixel values encode channel, Z and time, so a plane-order mistake fails.
Each file is checked by readers Studio did not write: tifffile (BSD-3) for pixels and axes, and the OME 2016-06
schema bundled with ome-types (MIT, test-only) for the metadata. Studio must also read its own file back.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
import tifffile

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")


def node(*args):
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", *map(str, args)],
                         cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    return json.loads(out.stdout.strip().splitlines()[-1])


def write(tmp_path, name="x.ome.tif", **spec):
    path = tmp_path / name
    res = node("tests/js/ome_write_cli.mjs", path, json.dumps(spec))
    return path, res


def expected(spec):
    w, h = spec["width"], spec["height"]
    C, Z, T, dt = spec.get("sizeC", 1), spec.get("sizeZ", 1), spec.get("sizeT", 1), spec["dtype"]
    i = np.arange(w * h).reshape(h, w)
    out = np.zeros((T, Z, C, h, w), dtype={"uint8": np.uint8, "uint16": np.uint16, "float32": np.float32}[dt])
    for t in range(T):
        for z in range(Z):
            for c in range(C):
                out[t, z, c] = (c + 10 * z + 100 * t + i / 1000) if dt == "float32" else (c + 3 * z + 7 * t + i) % (256 if dt == "uint8" else 65536)
    return out


CASES = [
    dict(width=33, height=17, sizeC=4, dtype="uint16", names=["DAPI", "FITC", "TRITC", "Cy5"], calibration={"x": 0.1625, "y": 0.1625, "z": None, "unit": "µm"}),
    dict(width=20, height=12, sizeC=2, sizeZ=5, sizeT=3, dtype="uint16", names=["H2B-GFP", "a < b & \"c\""], calibration={"x": 0.325, "y": 0.4, "z": 1.5, "unit": "µm", "t": 30}),
    dict(width=9, height=7, sizeZ=4, dtype="uint8", calibration={"x": 65, "y": 65, "z": 200, "unit": "nm"}),
    dict(width=8, height=8, sizeT=6, dtype="float32"),
    dict(width=1, height=1, dtype="uint8"),
]


@pytest.mark.parametrize("spec", CASES, ids=["4ch", "czt-names-escaped", "z-nm", "t-float", "1px"])
def test_pixels_axes_and_metadata_survive_independent_readers(tmp_path, spec):
    path, res = write(tmp_path, **spec)
    assert res == {"ok": True}, res
    with tifffile.TiffFile(path) as f:
        assert f.is_ome
        arr = f.series[0].asarray()
        ome = f.ome_metadata
    want = expected(spec)
    np.testing.assert_array_equal(arr.reshape(want.shape), want)  # tifffile drops length-1 axes; the order is what matters
    ome_types = pytest.importorskip("ome_types")
    ome_types.validate_xml(ome)
    px = ome_types.from_xml(ome).images[0].pixels
    assert px.dimension_order.value == "XYCZT"
    assert (px.size_x, px.size_y, px.size_c, px.size_z, px.size_t) == (spec["width"], spec["height"], spec.get("sizeC", 1), spec.get("sizeZ", 1), spec.get("sizeT", 1))
    assert px.tiff_data_blocks[0].plane_count == want.shape[0] * want.shape[1] * want.shape[2]
    names = spec.get("names")
    assert [c.name for c in px.channels] == (names or [f"Channel {c + 1}" for c in range(spec.get("sizeC", 1))])  # Studio's default names
    cal = spec.get("calibration")
    if cal:
        assert px.physical_size_x == pytest.approx(cal["x"]) and px.physical_size_y == pytest.approx(cal["y"])
        assert px.physical_size_x_unit.value == cal["unit"]
        if cal.get("z") and spec.get("sizeZ", 1) > 1:
            assert px.physical_size_z == pytest.approx(cal["z"])
        else:
            assert px.physical_size_z is None
        if cal.get("t"):
            assert px.time_increment == pytest.approx(cal["t"]) and px.time_increment_unit.value == "s"
    else:
        assert px.physical_size_x is None and px.time_increment is None


def test_studio_reads_its_own_ome_tiff_back(tmp_path):
    spec = CASES[1]
    path, _ = write(tmp_path, **spec)
    got = node("tests/js/studio_cli.mjs", "read", path)
    assert got["ok"], got
    assert (got["width"], got["height"], got["sizeC"], got["sizeZ"], got["sizeT"], got["dtype"]) == (20, 12, 2, 5, 3, "uint16")
    assert got["channels"] == spec["names"]
    cal = got["calibration"]
    assert cal["x"] == pytest.approx(0.325) and cal["y"] == pytest.approx(0.4) and cal["z"] == pytest.approx(1.5) and cal["t"] == pytest.approx(30)


def test_imagej_tiff_export_is_unchanged_by_the_new_writer(tmp_path):
    # The default export stays an ImageJ hyperstack, not OME.
    path, res = write(tmp_path, "ij.tif", imagej=True, **CASES[1])
    assert res == {"ok": True}
    with tifffile.TiffFile(path) as f:
        assert f.is_imagej and not f.is_ome
        assert f.imagej_metadata["channels"] == 2 and f.imagej_metadata["slices"] == 5 and f.imagej_metadata["frames"] == 3
