"""Random inputs against independent references, and the faults that this found (16 December 2026).

The full run is scripts/validate_studio_random.py. Its record is docs/validation/studio_random.json."""
from __future__ import annotations

import base64
import importlib.util
import io
import json
import shutil
import struct
from pathlib import Path

import numpy as np
import pytest
import tifffile
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")
spec = importlib.util.spec_from_file_location("validate_studio_random", ROOT / "scripts" / "validate_studio_random.py")
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)


@pytest.fixture(scope="module")
def studio():
    s = v.Studio()
    yield s
    s.p.kill()
    s.p.wait()


@pytest.mark.parametrize("name", list(v.EXACT))
def test_random_cases_agree_with_the_reference(studio, name):
    if name in ("tiff", "damaged"):
        pytest.importorskip("imagecodecs")
    if {"spatial": "spatial", "gates": "classify"}.get(name, "measure") not in studio.ops:
        pytest.skip("not in this version")
    for k in range(60):
        v.EXACT[name][0](studio, np.random.default_rng([7, k]))


def image():
    return (ndi.gaussian_filter(np.random.default_rng(0).random((150, 160)), 3) * 60000).astype(np.uint16)


def written(a, **kw):
    b = io.BytesIO()
    tifffile.imwrite(b, a, metadata=None, **kw)
    return b.getvalue()


def opened(studio, raw):
    return studio("damaged", file=base64.b64encode(bytes(raw)).decode())


def test_lzw_files_that_fill_the_code_table_read_right(studio):
    """tifffile writes these. They opened with wrong pixels after about 4 kB of each strip, without a message."""
    pytest.importorskip("imagecodecs")
    for a in (image(), np.random.default_rng(1).integers(0, 65535, (90, 200)).astype(np.uint16), image().astype(np.float32)):
        r = studio("tiff", file=base64.b64encode(written(a, compression="lzw")).decode())
        assert (v.arr(r["planes"][0], a.shape) == a).all()


@pytest.mark.parametrize("compression", ["zstd", "lzma", "jpeg2000"])
def test_unsupported_compression_is_refused_not_opened_blank(studio, compression):
    pytest.importorskip("imagecodecs")
    r = opened(studio, written(image(), compression=compression))
    assert not r["ok"] and r["typed"] and "compression" in r["message"]


def test_older_deflate_number_is_read(studio):
    pytest.importorskip("imagecodecs")
    a, raw = image(), bytearray(written(image(), compression="zlib"))
    at = raw.find(struct.pack("<HHI", 259, 3, 1))
    raw[at + 8 : at + 10] = struct.pack("<H", 32946)
    assert (v.arr(studio("tiff", file=base64.b64encode(raw).decode())["planes"][0], a.shape) == a).all()


def test_corrupt_headers_are_refused_quickly(studio):
    raw = bytearray(written(image()))
    first = struct.unpack("<I", raw[4:8])[0]
    count = struct.unpack("<H", raw[first : first + 2])[0]
    end = first + 2 + 12 * count

    def tag(number):
        return next(first + 2 + 12 * i for i in range(count) if struct.unpack("<H", raw[first + 2 + 12 * i :][:2])[0] == number)

    loop, huge, long = bytearray(raw), bytearray(raw), bytearray(raw)
    loop[end : end + 4] = struct.pack("<I", first)  # the page list points back to its first page
    huge[tag(256) + 8 : tag(256) + 12] = struct.pack("<I", 2**31)  # two thousand million pixels wide
    long[tag(273) + 4 : tag(273) + 8] = struct.pack("<I", 2**32 - 1)  # a tag with four thousand million values
    for broken in (loop, huge, long, raw[: len(raw) // 2]):
        r = opened(studio, broken)
        assert not r["ok"] and r["typed"], r
        assert studio.ms < 1000


def test_damaged_lzw_data_ends(studio):
    """Without an end code the decoder never stopped, and the tab froze."""
    pytest.importorskip("imagecodecs")
    raw = bytearray(written(image(), compression="lzw"))
    with tifffile.TiffFile(io.BytesIO(bytes(raw))) as f:
        at, n = f.pages[0].dataoffsets[0], f.pages[0].databytecounts[0]
    raw[at + n // 2 : at + n] = bytes(n - n // 2)
    opened(studio, raw)
    assert studio.ms < 1000


def test_the_record_is_complete_and_every_case_agrees():
    record = json.loads((ROOT / "docs" / "validation" / "studio_random.json").read_text(encoding="utf-8"))
    assert record["cases"] == record["agree"] >= 20000
    assert all(e["cases"] == e["agree"] and not e["failures"] for e in record["exact"].values())
    assert record["limits"]


def walk(frames=60, n=30, drift=0.0, seed=4):
    """Tracks of spots that diffuse, with or without a steady drift, drawn as Gaussian spots."""
    rng = np.random.default_rng(seed)
    size, y, x = 200, *np.mgrid[:200, :200]
    at = np.stack(np.meshgrid(np.linspace(25, 150, 6), np.linspace(25, 175, 5)), -1).reshape(-1, 2)[:n]
    planes = []
    for _ in range(frames):
        plane = rng.normal(100, 3, (size, size))
        for px, py in at:
            plane += 200 * np.exp(-((x - px) ** 2 + (y - py) ** 2) / (2 * 1.3**2))
        planes.append(v.b64(plane.astype(np.float32)))
        at = at + rng.normal(0, 0.4, at.shape) + [drift, 0]
    return dict(planes=planes, w=size, h=size, find={"diameter": 3, "sensitivity": 5}, link={"maxJump": 5, "maxGap": 1}, k=1, dt=1, exposure=0, minTrack=5, maxJump=5)


def test_molecules_warn_when_steps_repeat_and_only_then(studio):
    """Found on a real recording: compressed video or drift gives a wrong second population, without a word."""
    free, moved = studio("molecules", **walk()), studio("molecules", **walk(drift=0.35))
    assert not any("repeat" in w for w in free["warnings"]), free["summary"]
    assert any("repeat" in w for w in moved["warnings"]), moved["summary"]


def test_the_real_recording_record_is_kept_with_its_known_faults():
    record = json.loads((ROOT / "results" / "browser" / "molecules_real.json").read_text(encoding="utf-8"))
    ours, reference = record["studio"]["diffusion_coefficient"], record["trackpy_um2_per_s"]["trackpy, drift removed"]
    assert abs(ours / reference - 1) < 0.1
    assert any("repeat" in w for w in record["studio_warnings"])
    limits = " ".join((ROOT / "docs" / "LIMITATIONS.md").read_text(encoding="utf-8").split())
    assert f"Studio gives {ours:.2f}" in limits and "two populations where there is one kind of bead" in limits


def test_real_data_record_and_the_text_that_quotes_it():
    """Spots on real public data: the record and the limits page say the same thing. The tracking check on
    Cell Tracking Challenge data stays withdrawn until its owners allow publishing it (D16): no number of it is
    kept or shown anywhere."""
    import glob

    record = json.loads((ROOT / "results" / "browser" / "real_data.json").read_text(encoding="utf-8"))
    assert "tracking" not in record and "D16" in record["tracking_withdrawn"]
    assert not (ROOT / "results" / "browser" / "live_replay.json").exists()
    shown = [ROOT / "docs" / "LIMITATIONS.md", ROOT / "docs" / "IMAGE_STUDIO.md", ROOT / "STATUS.md", *map(Path, glob.glob(str(ROOT / "docs" / "**" / "*.html"), recursive=True)), *map(Path, glob.glob(str(ROOT / "docs" / "assets" / "studio" / "*.js")))]
    for f in shown:
        text = f.read_text(encoding="utf-8")
        assert "1,136" not in text and "Fluo-N2DL-HeLa" not in text and "real HeLa movie" not in text, f
    spots = record["foci"]["diameter_24_px"]
    assert spots["default_sensitivity_5"]["0 Gy"] > 10, "the default overcounts on these images, and the text says so"
    assert spots["default_warned_images"] == 20
    low, mid, high = (spots["range_with_chosen"][k] for k in ("0 Gy", "2 Gy", "6 Gy"))
    assert low[1] < mid[0] and mid[1] < high[0]
    limits = " ".join((ROOT / "docs" / "LIMITATIONS.md").read_text(encoding="utf-8").split())
    assert f"the means were {spots['with_chosen']['0 Gy']}, {spots['with_chosen']['2 Gy']} and {spots['with_chosen']['6 Gy']}" in limits


def test_spot_detection_warns_on_photon_limited_images_only(studio):
    rng = np.random.default_rng(7)
    dim = rng.poisson(2.0, (128, 128)).astype(np.float64)
    bright = rng.normal(500, 10, (128, 128))
    for plane, warned in ((dim, True), (bright, False)):
        r = studio("foci_warn", plane=v.b64(plane), w=128, h=128)
        assert bool(r) is warned


@pytest.mark.parametrize("case", [7441, 8804, 10183, 68913, 72164, 76841, 19082])
def test_damaged_tiffs_found_in_the_million_case_run_no_longer_hang(studio, case):
    """A damaged rows-per-strip tag made the decoder loop for minutes, and a page claiming 182 samples per
    pixel was unpacked (660 MB) before being refused. Each case must now finish within the usual time limit."""
    family = list(v.EXACT).index("damaged")
    try:
        v.EXACT["damaged"][0](studio, np.random.default_rng([20261216, family, case]))
    except KeyError as error:  # the case writes its file with LZW or PackBits, which tifffile needs imagecodecs for
        if "imagecodecs" not in str(error):
            raise
        pytest.skip("this case needs the optional imagecodecs package to write its file")
