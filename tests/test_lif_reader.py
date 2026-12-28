"""Studio reads Leica LIF in the browser (docs/assets/studio/lif.js).

Pixels and calibration are compared with liffile (BSD-3, test-only) on real LAS X files when
BIONUCLEI_LIF_SAMPLES names a folder holding them. The files are the test artifacts of
github.com/nimne/readlif at commit 9bfd7e5e (GPL-3.0 project); they are not stored or redistributed here.
Studio's reader was written from the file structure, not from readlif's code.

Without those files, small SYNTHETIC LIF files built below check the wiring and that damaged and unsupported
files are refused with a reason. They are built from the same understanding of the format as the reader, so
they cannot show that the reader is right; only the real files can.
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

REAL = {
    "LeicaLASX_wavelength-sweep_example.lif": "53900e932752b2001ebb9492b05af31d580d3a19d9a40742b46b47fdc2c8410c",
    "new_lasx.lif": "addb6c6d82841d9980293be5cb0d4e025f30e4df3395398306b6436853889e78",
    "xyzt-example.lif": "5d0fbf0663109dc958169ba78ffa9c250a53571bf29267cef82a480247aeed6c",
    "xz-example.lif": "1b69f2a44d82992d675cb7b7666c32593ea688166bc887e1f1158583cad2cb1b",
}


def run(path, *extra):
    out = subprocess.run(["node", "--import", "./tests/js/register.mjs", "tests/js/lif_cli.mjs", str(path), *map(str, extra)],
                         cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300)
    return json.loads(out.stdout.strip().splitlines()[-1])


def real_files():
    folder = os.environ.get("BIONUCLEI_LIF_SAMPLES")
    if not folder:
        return []
    found = {p.name: p for p in Path(folder).rglob("*.lif")}
    return [found[n] for n in sorted(REAL) if n in found]


@pytest.mark.parametrize("path", real_files() or [pytest.param(None, marks=pytest.mark.skip(reason="set BIONUCLEI_LIF_SAMPLES to the readlif test artifacts"))])
def test_every_series_matches_liffile(path):
    liffile = pytest.importorskip("liffile")
    assert hashlib.sha256(path.read_bytes()).hexdigest() == REAL[path.name], "not the recorded sample file"
    with liffile.LifFile(path) as lif:
        images = list(lif.images)
        assert run(path, "list")["names"] == [im.path for im in images]
        for i, im in enumerate(images):
            got = run(path, i)
            assert "error" not in got, got
            dims, a = list(im.dims), im.asarray()
            rows = dims[-2]
            chan = next((d for d in dims if d in "CλΛ"), None)
            zs = next((d for d in dims[:-2] if d in "YZ"), None)
            order = [d for d in ("T", zs, chan) if d and d in dims]
            b = np.transpose(a, [dims.index(d) for d in order] + [dims.index(rows), dims.index("X")])
            b = b.reshape(got["t"], got["z"], got["c"], got["h"], got["w"])
            want = [hashlib.sha256(np.ascontiguousarray(b[t, z, c]).tobytes()).hexdigest()
                    for t in range(got["t"]) for z in range(got["z"]) for c in range(got["c"])]
            assert got["hashes"] == want, f"{im.path}: pixels differ"
            assert got["dtype"] == str(a.dtype)
            spacing = {k: float(v[1] - v[0]) for k, v in im.coords.items() if len(v) > 1 and np.issubdtype(np.asarray(v).dtype, np.number)}
            cal = got["cal"]
            assert cal["x"] == pytest.approx(spacing["X"] * 1e6, rel=1e-6)
            if rows in ("Y", "Z"):
                assert cal["y"] == pytest.approx(spacing[rows] * 1e6, rel=1e-6)
            if zs and got["z"] > 1:
                assert cal["z"] == pytest.approx(spacing[zs] * 1e6, rel=1e-6)
            if "T" in spacing:
                assert cal["t"] == pytest.approx(spacing["T"], rel=1e-6)


# ---------- SYNTHETIC files: wiring and refusals ----------

def lif(path, images, version=2, truncate=0, bad_block=False):
    """images: list of (name, dims[(DimID, n, BytesInc, Length, unit)], channels[(Resolution, BytesInc, LUT)], data bytes)."""
    elements, blocks = [], []
    for k, (name, dims, chans, data) in enumerate(images):
        ch = "".join(f'<ChannelDescription DataType="0" Resolution="{r}" LUTName="{lut}" BytesInc="{inc}" BitInc="0"/>' for r, inc, lut in chans)
        dm = "".join(f'<DimensionDescription DimID="{d}" NumberOfElements="{n}" Origin="0" Length="{ln}" Unit="{u}" BitInc="0" BytesInc="{inc}"/>' for d, n, inc, ln, u in dims)
        elements.append(f'<Element Name="{name}"><Data><Image><ImageDescription><Channels>{ch}</Channels><Dimensions>{dm}</Dimensions></ImageDescription></Image></Data>'
                        f'<Memory Size="{len(data)}" MemoryBlockID="MemBlock_{k + 2}"/><Children/></Element>')
        blocks.append((f"MemBlock_{k + 2}", data))
    xml = f'<LMSDataContainerHeader Version="{version}"><Element Name="project"><Data/><Memory Size="0" MemoryBlockID="MemBlock_1"/><Children>{"".join(elements)}</Children></Element></LMSDataContainerHeader>'
    x = xml.encode("utf-16-le")
    out = bytearray(struct.pack("<ii", 0x70, len(x) + 5) + b"\x2a" + struct.pack("<i", len(xml)) + x)
    for mid, data in [("MemBlock_1", b"")] + blocks:
        i = mid.encode("utf-16-le")
        out += struct.pack("<ii", 0x70, 0) + b"\x2a" + struct.pack("<q", len(data)) + b"\x2a" + struct.pack("<i", len(mid)) + i + data
    if bad_block:
        out[len(out) - len(blocks[-1][1]) - 22 - 2 * len(blocks[-1][0])] = 0x71
    Path(path).write_bytes(bytes(out[: len(out) - truncate]))
    return path


def two_channel_xyz():
    rng = np.random.default_rng(4)
    a = rng.integers(0, 4096, size=(3, 2, 5, 7), dtype=np.uint16)  # Z, C, Y, X stored with X fastest
    dims = [(1, 7, 2, 6e-6, "m"), (2, 5, 14, 4e-6, "m"), (3, 3, 140, 2e-6, "m")]
    chans = [(12, 0, "Blue"), (12, 70, "Green")]
    return a, dims, chans, a.tobytes()


def test_synthetic_two_series_open_and_name(tmp_path):
    a, dims, chans, data = two_channel_xyz()
    f = lif(tmp_path / "s.lif", [("first & <one>", dims, chans, data), ("second", dims, chans, data)])
    assert run(f, "list")["names"] == ["first & <one>", "second"]
    got = run(f, 1)
    assert (got["w"], got["h"], got["c"], got["z"], got["t"], got["dtype"]) == (7, 5, 2, 3, 1, "uint16")
    assert got["names"] == ["Ch 1 (Blue)", "Ch 2 (Green)"] and got["series"] == "second"
    want = [hashlib.sha256(np.ascontiguousarray(a[z, c]).tobytes()).hexdigest() for z in range(3) for c in range(2)]
    assert got["hashes"] == want
    assert got["cal"]["x"] == pytest.approx(1.0) and got["cal"]["y"] == pytest.approx(1.0) and got["cal"]["z"] == pytest.approx(1.0)
    assert any("12-bit" in n for n in got["notes"]) and any("2 series" in n for n in got["notes"])


@pytest.mark.parametrize("case,expect", [
    ("version1", "container version 1"),
    ("tiles", "Mosaic Merge"),
    ("truncated", "runs past the end"),
    ("damaged", "damaged"),
    ("short", "shorter than its description"),
    ("missing", "not in this file"),
])
def test_synthetic_bad_files_are_refused_with_a_reason(tmp_path, case, expect):
    a, dims, chans, data = two_channel_xyz()
    kw, series = {}, 0
    if case == "version1":
        kw["version"] = 1
    elif case == "tiles":
        dims = dims + [(10, 2, 420, 0, "")]
        data = data * 2
    elif case == "truncated":
        kw["truncate"] = 10
    elif case == "damaged":
        kw["bad_block"] = True
    elif case == "short":
        data = data[:-2]
    elif case == "missing":
        series = 5
    f = lif(tmp_path / f"{case}.lif", [("x", dims, chans, data)], **kw)
    got = run(f, series)
    assert "error" in got and expect in got["error"] + got.get("advice", ""), got
