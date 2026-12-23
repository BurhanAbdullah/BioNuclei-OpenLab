# Quantitative measurement units

BioNuclei keeps image-coordinate measurements and calibrated physical measurements separate. A pixel count is not a physical length or area until the image's spatial calibration is known.

## Canonical units

| Quantity | Column suffix / label | Unit |
|---|---|---|
| Pixel coordinates and bounding-box edges | `_px` | px |
| Pixel area | `area_pixels` | px² |
| Calibrated X/Y pixel pitch | `pixel_size_*_um_per_px` | µm/px |
| Nuclear area | `area_um2` | µm² |
| Centroid and bounding-box coordinates | `*_um` | µm |
| Major/minor axis length | `*_axis_length_um` | µm |
| Equivalent diameter | `equivalent_diameter_um` | µm |
| Perimeter | `perimeter_um` | µm |\n| Eccentricity, solidity, extent, circularity | matching field names | dimensionless |\n| Orientation | `orientation_rad` | rad |

Dimensionless morphology values (for example, eccentricity, solidity and circularity) have no length unit. Fluorescence intensity remains in detector units (a.u.) and is not a spatial measurement.

## Calibration sources and precedence

The inference workflow reads calibration from the input TIFF in this order:

1. OME-XML `PhysicalSizeX` and `PhysicalSizeY`, including their independent units.
2. ImageJ `pixel_width`, `pixel_height` and `unit`.
3. TIFF `XResolution`, `YResolution` and a physical `ResolutionUnit` (inch or centimetre).

Both axes are retained. Anisotropic pixels are not silently treated as square pixels. Source values expressed in nanometres (nm), millimetres (mm), centimetres (cm) or metres (m) are converted to the canonical micrometre (µm) representation. The original source unit is retained in provenance.

If no defensible physical calibration is available, BioNuclei reports pixel measurements only and marks physical measurements unavailable. It does not infer pixel size from image dimensions, objective magnification, or a visual scale bar.

## Measurement conventions

- Image array coordinates are zero-based. Centroids are reported in the coordinate system of the analyzed 2-D plane.
- X corresponds to columns; Y corresponds to rows.
- Area is the number of foreground pixels multiplied by X and Y pixel pitch (`µm²`).
- Perimeter and axis lengths are calculated using per-axis physical spacing.
- Bounding-box coordinates are converted independently using their matching axis calibration.
- The equivalent diameter is the diameter of a circle with the same calibrated area: `sqrt(4 × area / π)`, in µm.
- A 2-D input produces 2-D measurements. No volume (`µm³`) is reported by the current 2-D inference path.

## Output files

`measurements.csv` preserves the pixel-space columns and adds physically calibrated columns only when calibration is present. Every physical field name carries its unit suffix.

`results.json` and `provenance.json` record calibration availability, X/Y pixel pitch, canonical unit, source and original metadata units. The `measurement_units` object maps output fields to explicit units.

## Nanometre reporting

Nanometres (nm) are valid input metadata units and are converted using 1 nm = 0.001 µm. Current output measurements use µm/µm² as canonical units for ordinary cellular morphometry. If a downstream analysis requires nm, convert the calibrated length values by multiplying by 1,000 and label every resulting field `_nm`; convert areas by 1,000,000 and label them `_nm2`. Do not relabel a pixel measurement as nm without calibration.

## Limitations

TIFF metadata can be absent, incomplete or incorrect. Calibration is traceable to metadata but is not independently verified against a microscope stage micrometer. Users should confirm acquisition calibration in the microscope software before interpreting physical dimensions.


## Invalid or incomplete calibration metadata

A missing Y pixel dimension may inherit the X dimension when the source format omits Y. An explicitly present but non-positive, non-finite, or unparsable Y value is rejected rather than silently interpreted as an isotropic pixel. The reader then tries the next supported metadata source. This prevents malformed anisotropic metadata from producing plausible but incorrect physical measurements.



## Shape descriptors

The per-instance output also reports eccentricity, solidity, extent, orientation and circularity. These descriptors are calculated from calibrated physical geometry when X/Y pixel calibration is available; otherwise they are calculated in pixel coordinates. Eccentricity describes ellipse elongation, solidity is object area divided by convex-hull area, extent is object area divided by bounding-box area, and orientation is reported in radians. Circularity is calculated as (4πA/P²), using the same area and pixel-edge perimeter convention as the corresponding coordinate system. These are geometric descriptors, not biological classifications.

The CSV header is defined independently of the number of detected nuclei. An empty segmentation retains the same pixel/physical measurement schema that applies to non-empty predictions, while containing zero data rows.
