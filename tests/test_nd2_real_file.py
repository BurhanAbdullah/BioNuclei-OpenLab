"""The analysis server's ND2 path on a real Nikon file.

Runs when BIONUCLEI_ND2_SAMPLE points to an ND2 file (it is not stored in this repository). Checked with
Animal_145_Slice_1_Right.nd2 from mapmanager/MapManagerCore-Data (GPL-3.0, read only, not redistributed),
SHA-256 cc9ed4dd603022631ba26209b46ad743d50aaa902604f72a3dc732bb1bbb27fb: a 29-plane confocal Z-stack,
one FITC channel, 1568 x 1060, 16-bit.
"""
from __future__ import annotations

import os
from pathlib import Path

import pytest

SAMPLE = os.getenv("BIONUCLEI_ND2_SAMPLE")
pytestmark = pytest.mark.skipif(not SAMPLE or not Path(SAMPLE).is_file(), reason="set BIONUCLEI_ND2_SAMPLE to a real ND2 file")
nd2 = pytest.importorskip("nd2")
tifffile = pytest.importorskip("tifffile")


def test_every_plane_converts_with_its_metadata(tmp_path):
    from webapp import community

    with nd2.ND2File(SAMPLE) as f:
        sizes = dict(f.sizes)
    planes = sizes.get("Z", 1)
    for z in sorted({0, planes // 2, planes - 1}):
        out = tmp_path / f"z{z}.tif"
        info = community._nd2_to_tiff(Path(SAMPLE), out, z=z)
        img = tifffile.imread(out)
        assert img.ndim == 2 and list(img.shape) == info["selected_plane_shape"] == [sizes["Y"], sizes["X"]]
        assert info["input_format"] == "ND2" and info["selected_indices"].get("Z", 0) == z
        assert img.max() > img.min(), "a real plane has contrast"
    assert any("not a nuclear stain" in n or "nuclear" in n for n in info["notes"]) or info["channel_identification"]


def test_out_of_range_planes_are_refused(tmp_path):
    from webapp import community

    with nd2.ND2File(SAMPLE) as f:
        planes = dict(f.sizes).get("Z", 1)
    with pytest.raises((ValueError, IndexError)):
        community._nd2_to_tiff(Path(SAMPLE), tmp_path / "x.tif", z=planes)
    with pytest.raises((ValueError, IndexError)):
        community._nd2_to_tiff(Path(SAMPLE), tmp_path / "x.tif", channel=5)
