"""Studio reads OME-Zarr folders in the browser (docs/assets/studio/zarr.js and codecs.js).

The datasets in tests/data/zarr were written by the official ome-zarr, zarr and numcodecs libraries
(scripts/make_zarr_fixtures.py); their pixels are random and SYNTHETIC, with the exact full-resolution
pixels saved next to each as .npy. Studio's reader and decoders (Blosc, LZ4, zstd, gzip, zlib) were written
for Studio, so agreeing with those files checks them against independent writers. A few layouts the writers
cannot make (big-endian, missing chunks, plates, bioformats2raw series) are built by hand below.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "tests" / "data" / "zarr"
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")

# name -> (axes order, expected calibration or None, channel names or None)
CASES = {
    "v04_cyx_blosc_zstd": ("cyx", {"x": 0.325, "y": 0.325}, ["DAPI", "FITC", "Cy5"]),
    "v04_tczyx_lz4_bitshuffle": ("tczyx", {"x": 0.2, "y": 0.2, "z": 1.5, "t": 30.0}, ["H2B", "Tubulin"]),
    "v04_zyx_u8_gzip": ("zyx", {"x": 0.065, "y": 0.065, "z": 0.5}, None),
    "v04_yx_f32_zlib": ("yx", None, None),
    "v04_cyx_lz4hc_noshuffle": ("cyx", None, None),
    "v04_cyx_blosc_zlib_int16": ("cyx", None, None),
    "v04_tyx_raw": ("tyx", None, None),
    "v04_yx_zstd": ("yx", None, None),
    "v04_yx_blosclz": ("yx", None, None),  # random pixels: Blosc stored them uncompressed
    "v05_czyx_zstd": ("czyx", {"x": 0.5, "y": 0.5, "z": 2.0}, ["DAPI", "Cy5"]),
    "v05_cyx_blosc_lz4": ("cyx", None, ["A", "B"]),
    "v05_yx_gzip_f32": ("yx", None, None),
    "v05_tyx_raw": ("tyx", None, None),
}


def run(path, *extra):
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", "tests/js/zarr_cli.mjs", str(path), *map(str, extra)],
                         cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    return json.loads(out.stdout.strip().splitlines()[-1])


def plane_hashes(a, axes, out_dtype):
    """Planes in Studio's order (t, then z, then c) as Studio stores them."""
    full = "tzcyx"
    for n in full:
        if n not in axes:
            a = a[np.newaxis]; axes = n + axes
    a = np.transpose(a, [axes.index(n) for n in full]).astype(out_dtype)
    return [hashlib.sha256(np.ascontiguousarray(a[t, z, c]).tobytes()).hexdigest()
            for t in range(a.shape[0]) for z in range(a.shape[1]) for c in range(a.shape[2])]


@pytest.mark.parametrize("name", sorted(CASES))
def test_pixels_names_and_calibration_match_the_official_writers(name):
    axes, cal, names = CASES[name]
    a = np.load(DATA / f"{name}.npy")
    got = run(DATA / f"{name}.zarr")
    assert "error" not in got, got
    out = a.dtype.name if a.dtype.name in ("uint8", "uint16", "float32") else "float32"
    assert got["dtype"] == out
    assert got["hashes"] == plane_hashes(a, axes, out), "pixels differ"
    assert got["level"] == 0
    assert got["names"] == (names or [f"Channel {c + 1}" for c in range(got["c"])])
    if cal:
        for k, v in cal.items():
            assert got["cal"][k] == pytest.approx(v), k
        assert got["cal"]["unit"] == "µm"
    if out != a.dtype.name:
        assert any("shown as 32-bit float" in n for n in got["notes"])
    assert len(got["sha256"]) == 64


@pytest.mark.parametrize("name,expect", [
    ("v05_sharded", "sharding"),
    ("v04_blosclz_compressed", "blosclz"),
])
def test_unsupported_codecs_are_refused_with_a_reason(name, expect):
    got = run(DATA / f"{name}.zarr")
    assert "error" in got and expect in got["error"], got


def copy(name, tmp_path, as_name=None):
    dst = tmp_path / (as_name or f"{name}.zarr")
    shutil.copytree(DATA / f"{name}.zarr", dst)
    return dst


def test_a_missing_chunk_is_filled_and_reported(tmp_path):
    d = copy("v04_yx_zstd", tmp_path)
    (d / "s0" / "0" / "1").unlink()
    got = run(d)
    a = np.load(DATA / "v04_yx_zstd.npy"); a[0:8, 8:16] = 0
    assert got["hashes"] == plane_hashes(a, "yx", "uint16")
    assert any("1 chunk is absent" in n for n in got["notes"])


def test_big_endian_uncompressed_and_dot_separator(tmp_path):
    rng = np.random.default_rng(3); a = rng.integers(0, 65535, (2, 9, 11), dtype=np.uint16)
    d = tmp_path / "be.zarr"; (d / "0").mkdir(parents=True)
    (d / ".zgroup").write_text('{"zarr_format": 2}')
    (d / ".zattrs").write_text(json.dumps({"multiscales": [{"version": "0.4", "axes": [{"name": "c", "type": "channel"}, {"name": "y", "type": "space"}, {"name": "x", "type": "space"}],
                                                          "datasets": [{"path": "0", "coordinateTransformations": [{"type": "scale", "scale": [1, 1, 1]}]}]}]}))
    (d / "0" / ".zarray").write_text(json.dumps({"zarr_format": 2, "shape": [2, 9, 11], "chunks": [1, 5, 6], "dtype": ">u2", "compressor": None, "fill_value": 0, "order": "C", "filters": None}))
    for c in range(2):
        for i in range(2):
            for j in range(2):
                chunk = np.zeros((1, 5, 6), dtype=">u2"); part = a[c:c + 1, i * 5:i * 5 + 5, j * 6:j * 6 + 6]
                chunk[:, :part.shape[1], :part.shape[2]] = part
                (d / "0" / f"{c}.{i}.{j}").write_bytes(chunk.tobytes())
    got = run(d)
    assert got["hashes"] == plane_hashes(a, "cyx", "uint16")


def test_bioformats2raw_series(tmp_path):
    d = tmp_path / "b2r.zarr"; d.mkdir()
    (d / ".zgroup").write_text('{"zarr_format": 2}')
    (d / ".zattrs").write_text('{"bioformats2raw.layout": 3}')
    shutil.copytree(DATA / "v04_yx_zstd.zarr", d / "0")
    shutil.copytree(DATA / "v04_cyx_blosc_zstd.zarr", d / "1")
    assert len(run(d, "list")["names"]) == 2
    got = run(d, 1)
    assert got["hashes"] == plane_hashes(np.load(DATA / "v04_cyx_blosc_zstd.npy"), "cyx", "uint16")
    assert any("2 series" in n for n in got["notes"])
    assert "not in this dataset" in run(d, 5)["error"]


def test_plates_and_folders_without_zarr_are_refused(tmp_path):
    d = tmp_path / "plate.zarr"; d.mkdir()
    (d / ".zgroup").write_text('{"zarr_format": 2}')
    (d / ".zattrs").write_text('{"plate": {"rows": [{"name": "A"}], "columns": [{"name": "1"}], "wells": [{"path": "A/1"}]}}')
    assert "HCS plate" in run(d)["error"]
    e = tmp_path / "empty"; e.mkdir(); (e / "notes.txt").write_text("x")
    assert "no zarr metadata" in run(e)["error"]


def test_a_level_that_does_not_fit_falls_back_to_a_smaller_one(tmp_path):
    # Pretend level 0 is huge by rewriting its shape; the reader must open level 1 and say so.
    d = copy("v04_cyx_blosc_zstd", tmp_path)
    za = json.loads((d / "s0" / ".zarray").read_text()); za["shape"] = [3, 30000, 30000]
    (d / "s0" / ".zarray").write_text(json.dumps(za))
    got = run(d)
    assert got["level"] == 1 and (got["w"], got["h"]) == (30, 22)  # ome-zarr rounds 61 x 45 down
    level1 = json.loads((d / ".zattrs").read_text())["multiscales"][0]["datasets"][1]["coordinateTransformations"][0]["scale"]
    assert got["cal"]["x"] == pytest.approx(level1[-1]) and level1[-1] > 0.325  # the level's own pixel size, as recorded
    assert any("pyramid level 1" in n for n in got["notes"])
