"""Studio reads Zeiss CZI and Nikon ND2 in the browser (docs/assets/studio/czi.js, nd2.js).

CZI files were written by Zeiss's pylibCZIrw (LGPL, test-only; scripts/make_czi_fixtures.py) and are compared pixel for pixel with
what was written. ND2 is compared with the nd2 package (BSD-3) on a real file when one is supplied
(BIONUCLEI_ND2_SAMPLE). Damaged and unsupported files must be refused with a reason, not misread.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import struct
import subprocess
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")


def run(cli, path, *extra):
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", f"tests/js/{cli}", str(path), *map(str, extra)],
                         cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    return json.loads(out.stdout.strip().splitlines()[-1])


def hashes(a):
    t, z, c = a.shape[:3]
    return [hashlib.sha256(np.ascontiguousarray(a[i, j, k]).tobytes()).hexdigest() for i in range(t) for j in range(z) for k in range(c)]


FIXTURES = ROOT / "tests" / "data" / "czi"  # written by scripts/make_czi_fixtures.py with Zeiss's pylibCZIrw


@pytest.fixture(scope="module")
def czi_files():
    return {n: (FIXTURES / f"{n}.czi", np.load(FIXTURES / f"{n}.npy")) for n in ("plain", "zstd0", "zstd1", "u8", "f32", "mosaic")}


@pytest.mark.parametrize("name", ["plain", "zstd0", "zstd1", "u8", "f32", "mosaic"])
def test_czi_pixels_names_and_scale_match_what_was_written(czi_files, name):
    path, a = czi_files[name]
    r = run("czi_cli.mjs", path)
    assert "error" not in r, r
    assert (r["t"], r["z"], r["c"], r["h"], r["w"]) == a.shape
    assert r["dtype"] == {np.dtype("uint8"): "uint8", np.dtype("uint16"): "uint16", np.dtype("float32"): "float32"}[a.dtype]
    assert r["hashes"] == hashes(a)
    if name == "mosaic":
        assert r["names"] == ["DAPI"] and r["notes"] == ["Put together from 4 tiles."]
    else:
        assert r["names"] == ["DAPI", "Cy5"] and r["cal"] == {"x": 0.15, "y": 0.15, "z": 0.4, "unit": "µm"}


def _patched(src, dst, offset_in_entry, value):
    """Change one field in every directory entry (all planes), as a file written that way would have."""
    b = bytearray(src.read_bytes())
    dirpos = struct.unpack_from("<q", b, 32 + 52)[0]
    count, p = struct.unpack_from("<i", b, dirpos + 32)[0], dirpos + 160
    for _ in range(count):
        struct.pack_into("<i", b, p + offset_in_entry, value)
        p += 32 + 20 * struct.unpack_from("<i", b, p + 28)[0]
    dst.write_bytes(bytes(b))
    return dst


def test_czi_refuses_what_it_cannot_read_and_says_why(czi_files, tmp_path):
    plain = czi_files["plain"][0]
    assert "JPEG XR" in run("czi_cli.mjs", _patched(plain, tmp_path / "jxr.czi", 18, 4))["error"]
    assert "BGR 24-bit" in run("czi_cli.mjs", _patched(plain, tmp_path / "bgr.czi", 2, 3))["error"]
    cut = tmp_path / "cut.czi"; cut.write_bytes(plain.read_bytes()[: plain.stat().st_size // 2])
    assert "no readable directory" in run("czi_cli.mjs", cut)["error"] or "incomplete" in run("czi_cli.mjs", cut)["error"]
    junk = tmp_path / "junk.czi"; junk.write_bytes(b"ZISRAWFILE" + bytes(600))
    assert "error" in run("czi_cli.mjs", junk)


ND2 = os.environ.get("BIONUCLEI_ND2_SAMPLE")


@pytest.mark.skipif(not ND2 or not Path(ND2).is_file(), reason="set BIONUCLEI_ND2_SAMPLE to a real ND2 file")
def test_nd2_every_pixel_matches_the_nd2_package_on_a_real_file():
    nd2 = pytest.importorskip("nd2")
    r = run("nd2_cli.mjs", ND2)
    assert "error" not in r, r
    with nd2.ND2File(ND2) as f:
        a = f.asarray()
        sizes = f.sizes
        names = [c.channel.name for c in f.metadata.channels]
        cal = f.voxel_size()
    a = a.reshape(sizes.get("T", 1), sizes.get("Z", 1), sizes.get("C", 1), sizes["Y"], sizes["X"])
    assert (r["t"], r["z"], r["c"], r["h"], r["w"]) == a.shape and r["names"] == names
    assert r["cal"]["x"] == pytest.approx(cal.x) and (r["cal"]["z"] or 0) == pytest.approx(cal.z if a.shape[1] > 1 else 0)
    assert r["hashes"] == [hashlib.sha256(np.ascontiguousarray(a[t, z, c]).astype(a.dtype.newbyteorder("<")).tobytes()).hexdigest()
                           for t in range(a.shape[0]) for z in range(a.shape[1]) for c in range(a.shape[2])]
    assert r["sha"] == hashlib.sha256(Path(ND2).read_bytes()).hexdigest()


@pytest.mark.skipif(not ND2 or not Path(ND2).is_file(), reason="set BIONUCLEI_ND2_SAMPLE to a real ND2 file")
def test_nd2_truncated_file_is_refused(tmp_path):
    cut = tmp_path / "cut.nd2"
    with open(ND2, "rb") as f:
        cut.write_bytes(f.read(4_000_000))
    assert "no chunk map" in run("nd2_cli.mjs", cut)["error"]


def test_nd2_refuses_jpeg2000_and_non_nd2(tmp_path):
    jp2 = tmp_path / "old.nd2"; jp2.write_bytes(bytes([0, 0, 0, 0x0C, 0x6A, 0x50, 0x20, 0x20]) + bytes(400))
    assert "older ND2 file (JPEG 2000)" in run("nd2_cli.mjs", jp2)["error"]
    other = tmp_path / "x.nd2"; other.write_bytes(bytes(400))
    assert "not an ND2" in run("nd2_cli.mjs", other)["error"]
