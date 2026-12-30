"""Tests for calibrated physical microscopy measurements."""
from __future__ import annotations

import numpy as np
import pytest
import tifffile

from bionuclei.spatial_calibration import (
    SpatialCalibration,
    _from_imagej,
    _from_ome,
    _from_tiff_resolution,
    read_spatial_calibration,
)
from bionuclei.inference import _measure, _physical_perimeter


def test_ome_calibration_converts_nm_and_keeps_anisotropic_axes():
    calibration = _from_ome(
        '<OME><Image><Pixels PhysicalSizeX="100" PhysicalSizeXUnit="nm" '
        'PhysicalSizeY="0.2" PhysicalSizeYUnit="µm"/></Image></OME>'
    )
    assert calibration is not None
    assert calibration.x_um == pytest.approx(0.1)
    assert calibration.y_um == pytest.approx(0.2)
    assert calibration.to_dict()["physical_unit"] == "µm"
    assert calibration.to_dict()["original_unit"] == "X:nm;Y:µm"


def test_ome_defaults_missing_y_size_to_x_and_malformed_xml_is_ignored():
    calibration = _from_ome('<OME><Pixels PhysicalSizeX="0.25"/></OME>')
    assert calibration is not None
    assert calibration.x_um == calibration.y_um == pytest.approx(0.25)
    assert _from_ome("<not-xml") is None


def test_imagej_calibration_reads_physical_pixel_dimensions():
    calibration = _from_imagej(
        {"unit": "micron", "pixel_width": 0.108, "pixel_height": 0.112}
    )
    assert calibration is not None
    assert calibration.x_um == pytest.approx(0.108)
    assert calibration.y_um == pytest.approx(0.112)
    assert _from_imagej({"unit": "pixel", "pixel_width": 1, "pixel_height": 1}) is None


class _Tag:
    def __init__(self, value):
        self.value = value


class _Page:
    tags = {
        "XResolution": _Tag((100, 1)),
        "YResolution": _Tag((200, 1)),
        "ResolutionUnit": _Tag(3),
    }


def test_tiff_resolution_tags_convert_pixels_per_cm_to_um_per_pixel():
    calibration = _from_tiff_resolution(_Page())
    assert calibration is not None
    assert calibration.x_um == pytest.approx(100)
    assert calibration.y_um == pytest.approx(50)


def test_tiff_without_calibration_does_not_invent_physical_units(tmp_path):
    import tifffile

    path = tmp_path / "uncalibrated.tif"
    tifffile.imwrite(path, np.zeros((8, 8), dtype=np.uint16))
    assert read_spatial_calibration(path) is None


def test_spatial_calibration_rejects_nonpositive_or_nonfinite_values():
    with pytest.raises(ValueError):
        SpatialCalibration(0, 0.1, "test", "µm")
    with pytest.raises(ValueError):
        SpatialCalibration(float("nan"), 0.1, "test", "µm")


def test_measure_preserves_pixel_values_and_adds_anisotropic_physical_values():
    labels = np.zeros((8, 8), dtype=np.int32)
    labels[2:4, 1:5] = 1
    calibration = SpatialCalibration(0.1, 0.2, "test", "µm")
    rows = _measure(labels, calibration)
    assert len(rows) == 1
    row = rows[0]
    assert row["area_pixels"] == 8
    assert row["area_um2"] == pytest.approx(0.16)
    assert row["centroid_row_um"] == pytest.approx(0.5)
    assert row["centroid_col_um"] == pytest.approx(0.25)
    assert row["bbox_min_row_um"] == pytest.approx(0.4)
    assert row["bbox_min_col_um"] == pytest.approx(0.1)
    assert row["bbox_max_row_um"] == pytest.approx(0.8)
    assert row["bbox_max_col_um"] == pytest.approx(0.5)
    assert row["major_axis_length_um"] > row["minor_axis_length_um"]
    assert row["equivalent_diameter_um"] == pytest.approx((4 * 0.16 / np.pi) ** 0.5)
    assert row["perimeter_um"] == pytest.approx(1.6)


def test_physical_perimeter_respects_anisotropic_axis_orientation():
    # A 2-row x 4-column rectangle has width 0.4 µm and height 0.4 µm.
    # Its pixel-grid perimeter is therefore 1.6 µm.
    rectangle = np.ones((2, 4), dtype=bool)
    assert _physical_perimeter(rectangle, x_um=0.1, y_um=0.2) == pytest.approx(1.6)

    # Transposing the pixel footprint changes its physical dimensions because
    # the X and Y pixel pitches differ; the perimeter must reflect that.
    transposed = rectangle.T
    assert _physical_perimeter(transposed, x_um=0.1, y_um=0.2) == pytest.approx(2.0)

    single_pixel = np.ones((1, 1), dtype=bool)
    assert _physical_perimeter(single_pixel, x_um=0.1, y_um=0.2) == pytest.approx(0.6)


def test_measure_without_calibration_reports_pixels_only():
    labels = np.zeros((5, 5), dtype=np.int32)
    labels[1:3, 1:3] = 1
    row = _measure(labels)[0]
    assert row["area_pixels"] == 4
    assert not any(key.endswith("_um") or key.endswith("_um2") for key in row)


@pytest.mark.parametrize(
    "xml",
    [
        '<OME><Pixels PhysicalSizeX="0.1" PhysicalSizeY="0"/></OME>',
        '<OME><Pixels PhysicalSizeX="0.1" PhysicalSizeY="NaN"/></OME>',
        '<OME><Pixels PhysicalSizeX="0.1" PhysicalSizeY="not-a-number"/></OME>',
    ],
)
def test_ome_explicit_invalid_y_size_is_not_assumed_isotropic(xml):
    assert _from_ome(xml) is None


@pytest.mark.parametrize("bad_y", [0, -0.1, float("nan"), "not-a-number"])
def test_imagej_explicit_invalid_y_size_is_not_assumed_isotropic(bad_y):
    assert _from_imagej({"unit": "µm", "pixel_width": 0.1, "pixel_height": bad_y}) is None


def test_missing_y_dimension_may_still_inherit_x():
    ome = _from_ome('<OME><Pixels PhysicalSizeX="0.125"/></OME>')
    imagej = _from_imagej({"unit": "µm", "pixel_width": 0.125})
    assert ome is not None and ome.y_um == pytest.approx(ome.x_um)
    assert imagej is not None and imagej.y_um == pytest.approx(imagej.x_um)



def test_shape_descriptors_use_anisotropic_physical_geometry():
    labels = np.zeros((12, 16), dtype=np.int32)
    labels[3:5, 2:10] = 1
    calibration = SpatialCalibration(0.1, 0.2, "test", "µm")

    calibrated = _measure(labels, calibration)[0]
    pixel_only = _measure(labels)[0]

    expected_eccentricity = np.sqrt(1.0 - (3.0 * 0.2**2) / (63.0 * 0.1**2))
    assert calibrated["eccentricity"] == pytest.approx(expected_eccentricity, abs=0.02)
    assert calibrated["eccentricity"] != pytest.approx(pixel_only["eccentricity"])
    assert 0.0 < calibrated["solidity"] <= 1.0
    assert 0.0 < calibrated["extent"] <= 1.0
    assert -np.pi / 2 <= calibrated["orientation_rad"] <= np.pi / 2
    assert 0.0 < calibrated["circularity"] <= 1.0


def test_shape_descriptors_are_available_without_physical_calibration():
    labels = np.zeros((8, 8), dtype=np.int32)
    labels[2:6, 2:6] = 1
    row = _measure(labels)[0]

    assert row["eccentricity"] == pytest.approx(0.0)
    assert row["solidity"] == pytest.approx(1.0)
    assert row["extent"] == pytest.approx(1.0)
    assert row["circularity"] == pytest.approx(np.pi / 4.0)
    assert "orientation_rad" in row
    assert "area_um2" not in row


def test_imagej_file_calibration_from_resolution_tags(tmp_path):
    """ImageJ writes pixel size as XResolution (pixels per unit) with ResolutionUnit
    NONE and the unit in its metadata. Seen on a real user upload (0.44 µm/px)."""
    path = tmp_path / "imagej.tif"
    tifffile.imwrite(path, np.zeros((8, 8), np.uint16), imagej=True,
                     resolution=(2.271904, 2.271904), metadata={"unit": "micron"})
    calibration = read_spatial_calibration(path)
    assert calibration is not None
    assert calibration.x_um == pytest.approx(1 / 2.271904)
    assert calibration.y_um == pytest.approx(1 / 2.271904)
    assert calibration.source == "ImageJ"


def test_imagej_pixel_unit_with_resolution_tags_stays_uncalibrated(tmp_path):
    path = tmp_path / "imagej_px.tif"
    tifffile.imwrite(path, np.zeros((8, 8), np.uint16), imagej=True,
                     resolution=(2.0, 2.0), metadata={"unit": "pixel"})
    assert read_spatial_calibration(path) is None


def test_extracted_plane_keeps_imagej_calibration(tmp_path):
    """The Lab analyses the plane that recognize_tiff writes, so the pixel size
    must survive that rewrite. A real ImageJ upload lost it (live, Dec 2026)."""
    from bionuclei.input_recognition import recognize_tiff

    source, plane = tmp_path / "imagej.tif", tmp_path / "plane.tif"
    rng = np.random.default_rng(0)
    tifffile.imwrite(source, rng.integers(0, 4000, (64, 64), dtype=np.uint16), imagej=True,
                     resolution=(2.271904, 2.271904), metadata={"unit": "micron"})
    recognize_tiff(source, plane)
    calibration = read_spatial_calibration(plane)
    assert calibration is not None
    assert calibration.x_um == pytest.approx(1 / 2.271904, rel=1e-6)
    assert calibration.y_um == pytest.approx(1 / 2.271904, rel=1e-6)


def test_extracted_plane_stays_uncalibrated_without_calibration(tmp_path):
    from bionuclei.input_recognition import recognize_tiff

    source, plane = tmp_path / "plain.tif", tmp_path / "plane.tif"
    tifffile.imwrite(source, np.random.default_rng(1).integers(0, 4000, (64, 64), dtype=np.uint16))
    recognize_tiff(source, plane)
    assert read_spatial_calibration(plane) is None


@pytest.mark.parametrize("dpi", [72, 96, 150, 300, 600])
def test_default_print_resolutions_are_not_a_pixel_size(tmp_path, dpi):
    # The public BBBC039 sample says 72 dpi, which would be 352.8 µm per pixel.
    path = tmp_path / "print.tif"
    tifffile.imwrite(path, np.zeros((8, 8), dtype=np.uint16), resolution=(dpi, dpi), resolutionunit="INCH", metadata=None)
    assert read_spatial_calibration(path) is None


def test_a_real_per_inch_resolution_is_still_read(tmp_path):
    path = tmp_path / "scope.tif"
    tifffile.imwrite(path, np.zeros((8, 8), dtype=np.uint16), resolution=(25400 / 0.2, 25400 / 0.2), resolutionunit="INCH", metadata=None)
    assert read_spatial_calibration(path).x_um == pytest.approx(0.2, rel=1e-3)
