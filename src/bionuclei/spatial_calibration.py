"""Physical pixel calibration for quantitative microscopy measurements.

All physical outputs are normalized to micrometres (µm). Input metadata may
express pixel pitch in nanometres (nm), millimetres (mm), centimetres (cm), or
inches; those values are converted before measurements are calculated.
"""
from __future__ import annotations

import math
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import tifffile


_UNIT_TO_UM = {
    "µm": 1.0,
    "μm": 1.0,
    "um": 1.0,
    "micron": 1.0,
    "microns": 1.0,
    "micrometer": 1.0,
    "micrometers": 1.0,
    "micrometre": 1.0,
    "micrometres": 1.0,
    "nm": 1e-3,
    "nanometer": 1e-3,
    "nanometers": 1e-3,
    "nanometre": 1e-3,
    "nanometres": 1e-3,
    "mm": 1e3,
    "cm": 1e4,
    "m": 1e6,
}


def _unit_factor_um(unit: str | None) -> float | None:
    """Return micrometres per unit, or None for non-physical/unknown units."""
    if not unit:
        return None
    normalized = unit.strip().replace("\\u00b5", "µ").replace("\\u03bc", "µ").lower()
    return _UNIT_TO_UM.get(normalized)


def _positive_float(value: Any) -> float | None:
    """Parse a finite positive metadata value."""
    try:
        result = float(value)
    except (TypeError, ValueError, ZeroDivisionError):
        return None
    return result if math.isfinite(result) and result > 0 else None


def _rational(value: Any) -> float | None:
    """Convert a TIFF rational value to a finite positive float."""
    try:
        if isinstance(value, tuple) and len(value) == 2:
            numerator, denominator = value
            if denominator == 0:
                return None
            return _positive_float(numerator / denominator)
        return _positive_float(value)
    except (TypeError, ValueError, ZeroDivisionError):
        return None


@dataclass(frozen=True)
class SpatialCalibration:
    """Per-axis pixel pitch normalized to micrometres per pixel."""

    x_um: float
    y_um: float
    source: str
    original_unit: str

    def __post_init__(self) -> None:
        if _positive_float(self.x_um) is None or _positive_float(self.y_um) is None:
            raise ValueError("Pixel dimensions must be finite positive values in µm/px.")

    def to_dict(self) -> dict[str, Any]:
        """Return JSON-safe calibration and unit metadata."""
        return {
            "available": True,
            "pixel_size_x_um_per_px": self.x_um,
            "pixel_size_y_um_per_px": self.y_um,
            "physical_unit": "µm",
            "source": self.source,
            "original_unit": self.original_unit,
        }


def _from_ome(xml: str) -> SpatialCalibration | None:
    """Read independent X/Y physical pixel sizes from OME-XML."""
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return None
    for element in root.iter():
        if element.tag.rsplit("}", 1)[-1] != "Pixels":
            continue
        x = _positive_float(element.attrib.get("PhysicalSizeX"))
        y_raw = element.attrib.get("PhysicalSizeY")
        # OME permits an omitted Y size; only that case may inherit X. An
        # explicitly present but invalid Y value must not be treated as square.
        y = x if y_raw is None else _positive_float(y_raw)
        unit_x = element.attrib.get("PhysicalSizeXUnit", "µm")
        unit_y = element.attrib.get("PhysicalSizeYUnit", unit_x)
        factor_x, factor_y = _unit_factor_um(unit_x), _unit_factor_um(unit_y)
        if x is not None and y is not None and factor_x and factor_y:
            return SpatialCalibration(x * factor_x, y * factor_y, "OME-XML", f"X:{unit_x};Y:{unit_y}")
    return None


def _from_imagej(metadata: dict[str, Any], page: Any = None) -> SpatialCalibration | None:
    """Read the ImageJ pixel size and its declared physical unit.

    ImageJ itself stores the pixel size as TIFF X/YResolution (pixels per unit,
    ResolutionUnit NONE) and the unit in its metadata. Explicit pixel_width and
    pixel_height keys, written by some other tools, take precedence.
    """
    unit = str(metadata.get("unit", "")).strip()
    factor = _unit_factor_um(unit)
    if metadata.get("pixel_width") is None and page is not None:
        try:
            x_tag, y_tag = page.tags.get("XResolution"), page.tags.get("YResolution")
            x_res = _rational(x_tag.value) if x_tag else None
            y_res = _rational(y_tag.value) if y_tag else None
        except (AttributeError, TypeError, ValueError):
            x_res = y_res = None
        if x_res and y_res and factor:
            return SpatialCalibration(factor / x_res, factor / y_res, "ImageJ", unit)
        return None
    x = _positive_float(metadata.get("pixel_width"))
    y_raw = metadata.get("pixel_height")
    # As with OME metadata, an omitted Y dimension may inherit X, but an
    # explicitly invalid value is not evidence of isotropic sampling.
    y = x if y_raw is None else _positive_float(y_raw)
    if x is not None and y is not None and factor:
        return SpatialCalibration(x * factor, y * factor, "ImageJ", unit)
    return None


# Resolutions that image editors and export tools write by default for printing. They say
# nothing about the microscope, so they are not a pixel size. Image Studio ignores the same
# list (docs/assets/studio/tiff.js).
PRINT_DPI = frozenset({72, 96, 150, 300, 600})


def _from_tiff_resolution(page: Any) -> SpatialCalibration | None:
    """Use TIFF X/YResolution only when ResolutionUnit defines a physical scale."""
    try:
        tags = page.tags
        x_tag, y_tag = tags.get("XResolution"), tags.get("YResolution")
        unit_tag = tags.get("ResolutionUnit")
        if not x_tag or not y_tag or not unit_tag:
            return None
        resolution_unit = int(unit_tag.value)
        # TIFF ResolutionUnit: 2 = inch, 3 = centimetre. 1 means no unit.
        unit_um = {2: 25400.0, 3: 10000.0}.get(resolution_unit)
        x_res, y_res = _rational(x_tag.value), _rational(y_tag.value)
        if resolution_unit == 2 and x_res and round(x_res) in PRINT_DPI:
            return None
        if unit_um and x_res and y_res:
            return SpatialCalibration(unit_um / x_res, unit_um / y_res, "TIFF resolution tags",
                                      "inch" if resolution_unit == 2 else "cm")
    except (AttributeError, TypeError, ValueError):
        return None
    return None


def read_spatial_calibration(path: str | Path) -> SpatialCalibration | None:
    """Read physical pixel calibration without inventing a scale when absent.

    Precedence: OME-XML, ImageJ metadata, then calibrated TIFF resolution tags.
    """
    try:
        with tifffile.TiffFile(path) as tif:
            if tif.is_ome and tif.ome_metadata:
                calibration = _from_ome(tif.ome_metadata)
                if calibration:
                    return calibration
            if tif.is_imagej and tif.imagej_metadata:
                calibration = _from_imagej(tif.imagej_metadata, tif.pages[0] if tif.pages else None)
                if calibration:
                    return calibration
            if tif.pages:
                return _from_tiff_resolution(tif.pages[0])
    except (OSError, ValueError, tifffile.TiffFileError):
        return None
    return None
