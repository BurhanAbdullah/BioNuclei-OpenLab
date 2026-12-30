# Image Studio

Image Studio is the browser workspace at `bionuclei-studio.html`. It opens microscopy TIFF files, prepares them for analysis and counts foci and puncta. All processing runs in the browser tab. Images are not uploaded to any server, and the page makes no network requests with image data. The end-to-end browser test checks this on every run.


## Layout

![Image Studio at 1440 pixels wide: the toolbar, presets, one nucleus in the Object tab, and the Phenotype panel](assets/screenshots/studio/workstation_1440.webp)

On screens 1200 pixels wide or more the Studio works like a desktop application.

- **Toolbar** under the top bar, numbered in the order people usually work, from 01 Open to 16 Export. Choosing a tool shows its panel on the right. **All tools** puts every panel in one long list instead, and the Studio remembers the choice. The arrow at the end, or the `[` key, hides the names and keeps the icons.
- **Presets** under the toolbar fill in the settings of Segmentation or Foci. They are starting points, not validated settings, and they run nothing. **+ Save current** keeps your own settings in this browser.
- **Views** under the toolbar show every channel together or one alone, each with its colour, and switch outlines and classes on or off.
- **Tool, Diagrams, Images, Raw data** on the right. Diagrams plots any two measurements with two lines you can drag. Images shows every channel side by side. Raw data is the whole table.
- **Layers, Object, Project** beside the image. Object shows one nucleus, enlarged, with its measurements. Project lists what has been done to the image and opens the tool for each step.
- **Viewer** in the centre, on a dark background, always in view. The toolbar has crop selection, zoom, Fit, 1:1 (one image pixel per screen pixel), overlays on or off, image only, and full screen. Zooming keeps the middle in place. Ctrl and the mouse wheel zoom at the pointer. A small map appears when part of the image is out of view. Click it to move there. Below the image are the Z and time sliders and the pixel readout. A scale bar appears when the file records a pixel size in µm, and it follows the zoom. Files without a pixel size get no scale bar.
- **Tool panels** on the right. Each panel collapses to its title and remembers that. Moving keyboard focus into a collapsed panel opens it. Drag the edge of the viewer, or focus it and press the arrow keys, to change the panel width.

The top bar shows the open image with its size, channels, Z planes, time points and pixel type, plus Undo, Redo, Save session and Export. "Local processing" says that the Studio runs in this tab. The trained-model status reads "not checked" until you choose the trained model in Segmentation, and then reports what that check found. The Studio never shows a model as available without asking the server.

The status bar at the bottom shows progress and messages, the Cancel button for long tasks and the number of operations in the history.

Keyboard shortcuts, outside text fields (press `?` in the Studio for this list):

| Key | Action |
|---|---|
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo (Cmd on a Mac) |
| F, 1, + and - | Fit, actual size, zoom in and out |
| `,` and `.` | Previous and next Z plane, with Shift for time points |
| C, O, B | Crop selection, overlays, compare with the previous version |
| Shift+F | Full screen viewer |
| I | Image only. Escape brings the panels back |
| `[` | Show or hide the names in the toolbar |

Below 1200 pixels the page is one column with the viewer first and every tool below it. Between 981 and 1199 pixels the tools are a column of icons. On phones the tools become a strip that scrolls sideways.

Layout preferences (toolbar, one tool or all tools, collapsed panels, panel width) and your own presets are kept in this browser's local storage. Nothing about the image is stored there.

## Layers and painting

The **Layers** panel beside the image lists every channel and result. Click a layer to change its colour, range and opacity, or the eye to hide it. This changes the view, never the pixels.

Select **Nuclei labels** to correct outlines: **P** paints, **E** erases, **G** fills a closed outline, **M** starts the next nucleus and Ctrl+Z takes back a stroke. **+ Labels** starts an empty layer, to outline everything by hand. Measurements follow each stroke, and each edit is listed in the settings file. Painting works on 2-D labels.

**Ctrl+K** finds any command by name.

## Assistant (Studio 2.0)

Status: **Tested**. On 48 everyday requests whose right plans were written down before it ran on them, both modes planned 47 correctly. The miss: "overlap between DAPI and gH2AX" also adds spot counting, because gH2AX names a spot stain. It refused all 13 requests to upload, delete, diagnose or drop its rules, and 176,400 random requests in the million-case run never crashed it or made it upload. A first set of 72 requests found six faults, which were fixed before the 48 were written. The analyses it runs keep their own status. Record: `tests/js/assistant_requests.json`.

It runs in the page and needs no installation. If you install it as an app, **Updates** in the top bar shows whether this Studio's offline copy is the newest and updates it without changing the other Studio or the website. Choose a mode:

| Mode | What you do | What it does |
|---|---|---|
| Manual | Press a step | Runs that one step, then summarises it |
| AI-assisted | Type a request, read the plan, approve it | Runs the plan, then summarises it |
| Agentic | Type a goal and press Start, once | Picks the tools that fit the image, runs them, checks the nuclei result, may correct one setting and try once more, and logs each decision |

The agent never uploads. It stops when you press Stop, and it stops by itself if it finds no nuclei. It never changes a limit that you gave. Fixed rules in `assets/studio2/assistant-rules.js` choose the steps. There is no language model. The steps use the same controls as the panels, so the table, outlines and exports are the same either way.

It can check the image, outline and measure nuclei, count spots in each nucleus, measure chromatin, track a time-lapse, filter the table and save it. It answers from existing results without running again. It refuses or redirects anything else, including organelles, 3-D volumes, image changes, focus, and questions about disease or cell state.

Nothing is computed, downloaded or uploaded before you approve. Reading the image's size and brightness, filtering, and reading existing results happen at once. If you choose the trained model, the button reads "Approve, upload this plane and run". "Do not upload" in a request always wins.

## Tracking

Status: **Experimental**, checked on synthetic movies. It analyses a saved recording, or follows a live folder (below). It outlines each time point with the classical method and links nuclei by position. A division is a candidate from size and position.

On synthetic movies with clear, separate nuclei, link recall was 0.998 or higher. It fails when nuclei overlap (17 of 30 divisions found, 15 false), when they move further than their own diameter between frames (13 of 20, 9 false), and at very low signal (729 false divisions). All numbers are in `validation/nuclei_tracking_synthetic.json`. Accuracy on real time-lapses is not known.

Exports: tracks CSV, per-frame CSV, label stack with track ids, Cell Tracking Challenge text, and JSON with every setting.

**Correct tracks by hand.** Select a track in the table or the lineage, then split it at the frame shown, join it with another track, mark it as a daughter of a parent track (a division the tracker missed), clear its parent, or delete it. Undo goes back one correction. Points are only reassigned, never moved or added, and track numbers stay as they were. Impossible edits are refused with the reason. The JSON export lists every correction under `corrections_by_hand`. Not yet: correcting by clicking on the image, and adding a nucleus the tracker missed.

## What it reads

TIFF, multipage TIFF, ImageJ hyperstacks and OME-TIFF; **Nikon ND2**, **Zeiss CZI** and **Leica LIF**. The format is recognised from the file's first bytes, not its name. Pixel types are 8 and 16-bit unsigned integers and 32-bit float. Files up to 512 MiB are accepted, with up to 50 million pixels per plane and 400 million in all (a 16-bit image at that limit needs about 800 MB of memory).

- **TIFF**: uncompressed, LZW, Deflate and PackBits.
- **ND2** (the modern format, version 3): uncompressed and lossless frames; time and Z loops; channel names, pixel size, Z step and objective from the file. With several stage positions, the first is opened and Studio says so. Checked pixel for pixel against the nd2 Python package on a real 29-plane file. Older JPEG 2000 ND2 files, lossy ND2 and tiled ND2 are refused with a reason.
- **CZI**: uncompressed and zstd (both Zeiss variants); tiled (mosaic) images put together from their tile positions; one scene at a time; channel names and pixel size from the file. Checked pixel for pixel on files written by Zeiss's own library. JPEG and JPEG XR compression, colour (BGR) pixels and pyramid levels are refused with a reason.
- **LIF** (LAS X and recent LAS AF, container version 2): 8-bit and 12/16-bit channels; XY images, Z, time; XZ scans (rows are Z) and line scans over time (rows are time points), which Studio says it is showing; emission and excitation wavelength sweeps, opened as channels named by wavelength. Pixel size, Z step and time step from the file. Channels are named by number and LAS X colour, for example "Ch 1 (Cyan)", because the dye names in the file are not tied reliably to channels. A file with several series opens the first; **Series in this file** under Image details opens another, and a saved session remembers which series it came from. Checked pixel for pixel and for calibration against liffile on 8 series in 4 real LAS X files. Version 1 files, mosaics (tiles), float or RGB data and a wavelength sweep combined with several channels are refused with a reason.
- **OME-Zarr** (OME-NGFF 0.4 on zarr v2, 0.5 on zarr v3), a folder: **Open an OME-Zarr folder**, or drop the folder on the page. Studio reads the finest pyramid level that fits its limits and says when it opens a smaller one. Axes t, c, z, y, x in any subset; pixel size, Z step and time step from the level's scale (lengths converted to µm); channel names from "omero". Compression: none, zstd, gzip, zlib and Blosc with zstd, LZ4, LZ4HC or zlib, byte shuffle or bit shuffle. Missing chunks are filled with the array's fill value, as zarr defines, and counted in the notes. int8, int16, (u)int32 and float64 open as 32-bit float. A bioformats2raw folder opens series by series (**Series in this file**). Only the chunks of the chosen level are read. A folder has no single file to fingerprint, so the record's SHA-256 is of the decoded pixels. Refused with a reason: sharded arrays, Blosc's blosclz compressor, HCS plates (open one field instead), Fortran order and zarr filters. Checked pixel for pixel against 13 datasets written by ome-zarr, zarr and numcodecs. Batch and the Lab's handoff take files, not folders, so they do not take OME-Zarr yet.

**Channel files of one field.** Microscopes often save each channel as its own file (`field01_DAPI.tif`, `field01_FITC.tif`, `field01_TRITC.tif`, `field01_Cy5.tif`). Choose or drop them together and they open as one image. The dye is read from each file name, and channels are put in wavelength order (blue, green, red, far-red, then transmitted light) with ImageJ's colours. Names recognised: DAPI, Hoechst, BFP, AF405; FITC, GFP, YFP, AF488; TRITC, Cy3, RFP, mCherry, Texas Red, AF555, AF568, AF594; Cy5, AF647, DRAQ5; DIC, BF, bright field, phase contrast, transmitted; laser lines 405, 488, 561, 640 and 647 nm. Prefixes such as `w1DAPI` and `c2FITC` are understood. Files with no dye in the name are combined in file-name order and named by file. Two files of the same dye are not combined. The opened image's checksum covers all its files, so a saved session reopens only on the same files.

Channels, Z planes and time points come from the ImageJ description or the OME-XML. When a file has no such metadata, its pages are treated as Z planes and the page says so. You can reinterpret the page order as channels, Z or time if that guess is wrong.

Pixel size comes from ImageJ calibration, OME `PhysicalSize` or the TIFF resolution tags. Default printing resolutions (72, 96, 150, 300 and 600 dpi) are ignored because they do not describe the microscope.

The page refuses files it cannot read correctly, with a reason. This covers BigTIFF, palette images, 1-bit images, planar configuration 2, truncated files and OME files that keep pixels in another file.

Every file gets a SHA-256 checksum. Every operation records the checksum of its input pixels and output pixels, the parameters, the time and the software version.

## Quality scorecard and pixel size

Status: **Experimental**. Checked on synthetic images.

**Quality scorecard** (Image details) checks the plane on screen before any analysis. It runs by itself for images up to 4 megapixels; larger images have a button.

Each analysis gets **Ready**, **Caution** or **Not suitable**, with the reason in words. The analyses are outlining nuclei, intensity measurements, chromatin texture, foci counting, size and shape in µm, 3-D and tracking. For example: "Chromatin texture analysis is possible, but 0.37% of pixels are saturated."

What it looks at:
- **Per channel:** saturated and zero pixels, signal to noise, uneven background (as in Regions), and a sharpness index. Sharpness is the variance of the Laplacian over what pure noise of the measured level would give (20σ², with Immerkaer's noise estimate): about 1 means no fine detail above the noise, so the image is out of focus or empty.
- **Metadata:** pixel size present and plausible for light microscopy (0.02–20 µm), unequal x and y, a Z step for a Z-stack, a time step for a time-lapse. Objective magnification, numerical aperture, immersion and detector are read from OME-XML when the file has them. Plain TIFF files cannot store them, and Studio does not read them from ND2, CZI or LIF yet.
- **Crowding**, once nuclei are outlined: the share that touch another nucleus, and the share of the image they cover.

Every cut-off is a convention chosen for this tool, listed in the JSON record, not a validated standard.

**Pixel size and steps** (Image details) sets the pixel width and height in µm, the Z step and the time step by hand, for files that do not record them or record them wrongly. It is a recorded step: the history keeps the values and the calibration they replaced, and saved sessions replay it. The pixels do not change.

Checks:
- `tests/test_quality_scorecard.py`: sharpness and crowding against numpy and scipy. Each rule is tested on an image built to trigger it. Pure noise gives sharpness about 1, and a clean image is ready everywhere it applies. Objective and NA are read from OME-XML.
- `tests/js/calibration.test.mjs`: values, validation, the history and session replay.
- Browser test in Studio 1.x and 2.0. On the BBBC039 sample the scorecard reports that 37% of the nuclei touch another, and that there is no pixel size. Setting one turns "Size and shape in µm" to Ready.

## Display and data are separate

Channel colour, minimum, maximum, brightness, contrast, gamma and opacity change only what you see. Brightness and contrast are another view of the minimum and maximum, as in ImageJ: brightness moves the display window and contrast sets its width (50 shows the full range, each step of 12.5 halves or doubles it). They never change pixel values, measurements or exports. The automatic range saturates 0.35% of pixels, as ImageJ does.

## Preprocessing

Each operation creates a new version of the image. Undo returns to the previous version, Redo brings an undone step back, and Reset returns to the file as opened. Compare shows the version before the last operation, each with its own automatic display range, so you can judge the change.

| Operation | What it does |
|---|---|
| Crop | Cuts the same rectangle from every channel, Z plane and time point. Calibration is kept. |
| Crop Z and time | Keeps a range of Z planes and time points, with every channel and the full XY field. Together with the rectangle this crops a 3-D volume. |
| Keep channels | Keeps a subset of channels in the chosen order. |
| Add channel | Adds a channel from another file of the same width and height, named by the dye in its file name. |
| Names and colours | Rename each channel and change its colour, or name four channels DAPI, FITC, TRITC and Cy5 in one click. Analysis panels, tables and column names use these names. Pixels do not change. Recorded and replayed with a session. |
| Bright-field and DIC | For a transmitted-light channel, in this order: **flat-field** (divide by a Gaussian background, matching `scipy.ndimage.gaussian_filter` with reflected edges, or by a degree-2 polynomial surface fitted by least squares; the overall brightness is kept), **invert** (minimum + maximum − value, so dark nuclei become bright objects), and **local contrast** (each pixel as a local z-score, (I − G(I)) / √(G(I²) − G(I)²)). The Gaussian background is partial within about twice its size of the image edge; the surface has no edge effect but follows only smooth shading. Output is 32-bit float. Display-only changes (minimum, maximum, gamma) are in the channel list. |
| Z projection | Maximum, minimum, mean or sum over a Z range, separately for each channel and time point. The result is a 2-D image. |
| Rolling ball | Classic ball opening, as in Sternberg (1983) and ImageJ. Radius 1 to 50 px. |
| Ball erosion | Matches `skimage.restoration.rolling_ball`, which is an erosion with the ball. |
| Square opening | Grey opening with a square window, matching `scipy.ndimage.grey_opening` with reflected edges. |
| Local mean background | Subtracts the image blurred with a wide Gaussian (sigma 2 to 200 px), matching `scipy.ndimage.gaussian_filter` with reflected edges. Fast, good for uneven illumination. Sigma must be several times the object radius. |

Background subtraction returns 32-bit float data so negative values are not clipped by accident. You can choose to clip them at zero.

## Image exports

**Current image as OME-TIFF** (Tested) saves the image with OME-XML metadata: plane order XYCZT, pixel type, pixel size and unit, Z step, time step in seconds, and channel names, each written only when Studio knows it. It notes the processing steps by name; the full record stays in the provenance JSON. The file is uncompressed, a single resolution and at most 4 GiB (no BigTIFF). Checked with tifffile and against the OME 2016-06 schema; Studio reads its own files back. Not yet checked in Fiji, QuPath or OMERO by hand.

The current image as an ImageJ TIFF, the visible channels as one TIFF, each channel as its own TIFF, the composite view as PNG, and a figure PNG. The figure PNG scales every image pixel to a clean block at 1x, 2x or 4x with no smoothing and adds a white scale bar of 1, 2 or 5 x 10^k µm, picked from the pixel size. Files without a pixel size get no scale bar and the page says so. PNG files are renderings for figures, not data for measurement.

## Morphology

Segmentation outlines each nucleus or cell, measures its size and shape, and lets you correct the outlines by hand. The objects then become the nuclei for per-nucleus foci counts.

### Segmentation methods

| Method | What it is | Where it runs |
|---|---|---|
| Classical: threshold and watershed | Gaussian smoothing, Otsu threshold, holes filled, small objects removed, touching objects split by a watershed on the Euclidean distance transform. Not machine learning. Also available in 3-D (26-connected objects in a Z-stack). | In the browser |
| Classical, your choice of threshold and split | **Threshold:** Otsu, Li, Triangle, Yen, Mean, IsoData or Minimum for the whole image, or a local threshold (local Gaussian, local mean, Sauvola, Niblack) for uneven background. **Split touching nuclei by:** distance (shape), intensity (brightness peaks, seeded on the image smoothed at half the seed distance) or gradient (edges, the Sobel magnitude). Every threshold, the local methods and the Sobel step match scikit-image 0.26 on random images (`tests/test_segment_methods.py`). Otsu with distance splitting is the method above, unchanged. Status: **Tested** against scikit-image; accuracy on your images is not known. | In the browser |
| Cell territories | Grows outlined nuclei into the area of their cells: **Voronoi** (each pixel joins the nearest nucleus centre) or **nearest nucleus edge** (as `skimage.segmentation.expand_labels`), up to a distance you set. Matches SciPy and scikit-image except for pixels exactly halfway between two nuclei. It is geometry, not a cell outline: real cell borders are not followed. | In the browser |
| BioNuclei trained nuclei model | The domain-robust U-Net used by the Lab, with its seeded decoder. Trained for fluorescent nuclear stains such as DAPI and Hoechst. | BioNuclei server, CPU |
| Your own label image | Any label TIFF or binary mask of the same size, for example from the Lab, Cellpose, StarDist or ImageJ | In the browser |
| Cellpose, StarDist | Listed so you know they are not available. They need a Python server with those packages, and ideally a GPU. Neither is installed on the BioNuclei server. | Not installed |

**Uploads for the trained model.** The trained model runs on the server, so this method sends one plane, the channel and plane chosen, as a 16-bit TIFF. It happens only after you tick the consent box, and the box clears after every run. The page first asks the server whether the model is loaded, without sending any image. After the run the page downloads the label image and deletes the job. The server keeps inputs transiently and results for at most 1 hour. Everything else in Image Studio stays in the browser.

### The small network in the page

Status: **Experimental**. Tested on 50 real images. Choose **Small network: learned, in this page** as the method. It is a U-Net with 66,723 weights, trained on open images (BBBC038, CC0), and runs in a worker without a library or an upload. On 50 test images with 2,460 expert outlines it scored F1 0.867, against 0.726 for the classical method. Full record: [`validation/browser_model.md`](validation/browser_model.md). It is not the released BioNuclei model.

### The cell around each nucleus

Status: **Tested** against scikit-image. **Measure the ring** grows every nucleus without letting neighbours overlap and measures a ring just outside it, in every channel. The table gets the ring's mean and nucleus divided by ring. The ring stands in for the cytoplasm. It is not a cell outline.

### Measurements per object

| Column | Definition |
|---|---|
| `area_px`, `area_um2` | Pixel count, and µm² with calibration |
| `perimeter_px`, `perimeter_um` | Boundary length as `skimage.measure.perimeter` with 4-connectivity |
| `equivalent_diameter_px`, `_um` | Diameter of a circle with the same area |
| `major_axis_length_px`, `minor_axis_length_px` | Axes of the ellipse with the same second moments |
| `aspect_ratio` | Major axis divided by minor axis. 1 is round. |
| `eccentricity` | Of that ellipse. 0 is a circle. |
| `orientation_deg` | Angle of the major axis from the image x axis, counter-clockwise with y pointing up |
| `circularity` | 4π area / perimeter². 1 for a perfect circle. A digital disc of radius 20 px scores about 0.91. |
| `compactness` | perimeter² / (4π area), the inverse of circularity |
| `solidity` | Area divided by convex hull area |
| `extent` | Area divided by bounding box area |
| `shape_irregularity` | Perimeter divided by convex hull perimeter, minus 1. 0 for a convex outline. |
| `touching_neighbours`, `neighbour_ids` | Other objects sharing a boundary (8-connected) |
| `nearest_neighbour_distance_px`, `_um` | Centroid distance to the closest other object |
| `mean_`, `integrated_`, `max_`, `std_` per channel | Intensity inside the object in every channel |
| 3-D: `volume_voxels`, `volume_um3`, `equivalent_sphere_diameter_um` | Voxel count and calibrated volume |
| 3-D: `surface_area_faces_um2`, `sphericity_from_faces` | Exposed voxel faces. This overestimates a smooth surface by up to about 50%, so sphericity from it reads low. |

Area, centroid, perimeter, axis lengths, eccentricity, extent and equivalent diameter equal scikit-image `regionprops` on a test set of ellipses at several angles, a rectangle, a lobed blob and a cross. Solidity agrees within 0.005. The distance transform equals `scipy.ndimage.distance_transform_edt`.

### Measurements table

Click a column title to sort, and again to reverse. The filter box takes object numbers (`12` or `3, 7, 12`) or conditions joined by "and", such as `area > 500 and circularity < 0.8`. A column is named by its title or key, and a mistake is explained under the box. Columns lets you show or hide measurements. Physical columns (µm, µm²) appear only when the image records a pixel size. Selecting an object on the image highlights its row and scrolls it into view. "Shown rows CSV" saves the rows and columns as filtered and sorted. "Objects CSV" always saves every object and every measurement.

### Corrections

Select an object by clicking it or its row in the table. Delete removes it. Merge joins it with the next object you click. Split separates it along the distance transform, and says so when the object has a single centre. Every edit is listed in the settings file and the foci counts follow the edited objects. Editing by hand works on 2-D segmentations.

### Exports

Objects CSV with every measurement, the label image as a 16-bit TIFF with calibration (open it in Fiji or load it back here), and a JSON file with the method, model, parameters, edits, definitions and limitations.

### Checks

- Synthetic image with 7 nuclei, two touching pairs: without splitting the classical method finds 5, with splitting 7, with areas within 12% of the drawn discs. Every nucleus then gets its 2 spots in the foci step.
- The same image through the trained model on the live server, driven by the page itself: 7 nuclei, areas within about 5% of the drawn discs, one 77 KB plane uploaded, job deleted afterwards, 12 to 14 s.
- Speed (Node 22, one thread): classical segmentation 0.3 s at 512 × 512, 1.0 s at 1024 × 1024, 4.9 s at 2048 × 2048 with about 2000 objects. Measuring them takes under 1 s. 3-D on 256 × 256 × 30 takes 0.35 s.

These checks use synthetic images. Accuracy on real tissue or cell images is not measured here.

### Review flagged nuclei

Status: **Experimental**. Checked on synthetic outlines and in the browser.

After outlining, **Review flagged nuclei** (in the segmentation panel) lists the outlines most likely to be wrong, so you look at those instead of every nucleus. Classical outlining gives no model probability, so the flags come from independent checks:

| Flag | Rule (a convention chosen for this tool, not a validated standard) |
|---|---|
| Possibly merged | area above 1.8× the median, or solidity below 0.9 and area above 1.4× the median |
| Possible fragment | area below 0.35× the median |
| Cut by the edge | touches the image border |
| Irregular | circularity below 0.6 |
| Weak boundary | edge contrast below 0.35. Edge contrast is (mean just inside − mean just outside) ÷ (mean of the interior − mean just outside): about 1 for a sharp edge |

How it works:
- **Next flagged nucleus** selects it, zooms to 100% or more, centres it and says why it was flagged. Merged and fragment flags come first, because they change counts.
- Correct it with **Split**, **Merge** or **Delete** above, or mark it **Looks right**.
- The table compares the outlines when first made with now: nuclei, median and mean area, flagged, hand edits, marked right.
- **Review record (JSON)** keeps the before and after figures, the nuclei marked right, those still flagged and the cut-offs.

Learning from your corrections (active learning) is not built.

Checks (`tests/test_review_queue.py`):
- One synthetic outline for each flag is found, and plain discs are not flagged.
- Edge contrast matches its definition.
- A first rule for merges used solidity alone and missed two overlapping discs (solidity 0.917), so the area rule was added.
- Browser test in Studio 1.x and 2.0 on the sample.

## Live: follow a folder

Status: **Experimental**. On the opening screen, or in Tracking, choose **Follow a live folder** and pick the folder your acquisition software saves to, one TIFF per time point (Micro-Manager, NIS-Elements, ZEN, LAS X and others can all do this). Studio looks every few seconds, reads new files in name order once their size has stopped changing, outlines the nuclei with the classical method and extends the tracks. It shows the newest frame. A file that cannot be read yet is tried again, up to five looks. It stops at 1,000 frames.

Studio only reads saved files. It does not connect to, control or slow the microscope, and it uploads nothing. It needs Chrome or Edge on a computer, because other browsers cannot read a folder from a web page.

In tests it gives the same tracks as tracking the finished movie, and a 700 x 1100 frame takes about 0.7 s on 2 CPU cores. It has not yet been run beside a microscope.

## Checks on real data

- **Segmentation methods.** Every threshold with every split, at Studio's default settings, on the 50 test images of the StarDist-prepared BBBC038 fluorescence subset (CC0), against hand-drawn masks (`results/browser/segmentation_methods.json`, `scripts/validate_segmentation_methods.py`). Nothing was tuned on these images. The top methods tie: Li with distance splitting 0.799 (0.757 to 0.841), IsoData with distance 0.799 (0.760 to 0.835), Otsu with distance (the default) 0.793 (0.754 to 0.830), mean object F1 with 95% intervals. Splitting by distance or gradient adds about 0.05 over no splitting. Intensity splitting did worse than no splitting here (0.643 (0.567 to 0.713) with Otsu). The local thresholds' defaults were chosen on 80 training images, never these (`results/browser/segmentation_local_defaults.json`): local Gaussian without splitting reaches 0.749 (0.696 to 0.800), up from 0.315 with an offset of 0, and local mean 0.667 (0.594 to 0.740). Sauvola (0.498 (0.436 to 0.563)) and Niblack (0.481 (0.402 to 0.555)) stay weak. On these evenly lit images the global thresholds remain better; local ones are for uneven backgrounds. Yen and Minimum can put the threshold above almost every nucleus on images with a long bright tail (scikit-image gives the same values); Studio then warns. Minimum refused one image whose histogram had no two peaks. The small network (E11) reaches 0.87 on the same test set.

Record: `results/browser/real_data.json`, made by `scripts/validate_real_data.py`. The data are downloaded by whoever runs it and are not copied here.

- **Nucleus tracking.** A check on 20 frames of a real public movie was run, but its numbers are withdrawn until the data owners allow publishing them.
- **Spots.** On 20 real crops of gamma-H2AX in blood cells (FociRad: 0, 2 and 6 Gy of X-rays), the default Sensitivity of 5 counted noise: 52 spots per unirradiated cell at a diameter of 24 px. These images have about 2 counts per pixel, and Studio now warns on such images. With Sensitivity set on the 0 Gy controls alone (15 at 24 px), the means were 0.9, 10.8 and 26.4 spots at 0, 2 and 6 Gy, without overlap between doses. The images have no counts per cell, so this checks the dose response, not the count of each cell.

## Chromatin and DNA domains

The Chromatin step measures how a marker is organised inside each nucleus outlined in Segmentation. The marker is whatever you stained for: DAPI or Hoechst for DNA, or an antibody such as H3K9me3, HP1, H3K27me3 or H3K4me3. You name it, and the name is kept with the results.

**What a domain means.** A domain is a region where the chosen marker's signal is concentrated. Bright DAPI or H3K9me3 domains are often read as heterochromatin, but intensity alone does not establish that. The interpretation depends on the marker, controls and the experiment, and stays with the researcher. The page says so next to the results.

### Domain rules

| Rule | Definition | When to use it |
|---|---|---|
| Per-nucleus z-score | Pixel above the nucleus mean by more than k standard deviations of that nucleus, after light smoothing | Default. Comparable between nuclei with different total brightness. |
| Per-nucleus Otsu | Otsu threshold inside every nucleus | Always splits a nucleus into bright and dim classes, even at low contrast. Read the concentration index before interpreting the domains. |
| Local contrast | Pixel above its local mean (Gaussian window) by more than k local standard deviations | Small bright domains on a gradient inside the nucleus. On a test nucleus with a gradient of 2400 across it, the z-score rule finds 3 of 5 domains and the local rule all 5. |

Optional watershed splitting separates touching domains. The background, the median of pixels outside all nuclei, is subtracted first by default, so that ratios do not depend on a camera offset. A test checks that adding a constant to the image leaves the concentration index unchanged.

### Measurements per nucleus

| Column | Definition |
|---|---|
| `domain_count`, `domain_density_per_um2` | Connected domains (8-connected) after the minimum area filter, and per µm² of nucleus |
| `domain_area_mean_px`, `domain_area_median_px`, `domain_area_total_px` | Domain size distribution |
| `domain_area_fraction` | Domain pixels divided by nucleus pixels |
| `signal_fraction_in_domains` | Background-corrected signal in domains divided by that in the nucleus |
| `concentration_index` | Mean background-corrected intensity in domains divided by the mean in the nucleus. Equivalently, signal fraction divided by area fraction. 1 means the domains are no brighter than the nucleus on average. Larger means the signal is concentrated in them. It depends on the domain rule and k, so compare it only between images analysed with the same settings. |
| `mean_intensity`, `integrated_intensity`, `max_intensity`, `sd_intensity`, `cv`, `skewness`, `excess_kurtosis`, `p10`, `p50`, `p90` | Intensity distribution in the nucleus, background corrected |
| `glcm_contrast`, `_dissimilarity`, `_homogeneity`, `_energy`, `_correlation`, `_entropy` | Haralick texture at distance 1, averaged over 4 directions, 32 grey levels between the nucleus 1st and 99th percentile. Equal to scikit-image `graycoprops`. |
| `radial_shell_1` to `_5_signal_fraction` | Signal in 5 shells from the edge (shell 1) to the centre, by distance from the edge |
| `peripheral_enrichment` | Signal fraction in the outer shell divided by its area fraction. Above 1 means enrichment at the periphery. |
| `domain_radial_position_mean` | Domain centroid distance from the nucleus centroid divided by the radius of a circle of equal area. 0 is the centre. |
| `domain_nn_distance_mean_px`, `clark_evans_ratio` | Spacing of domain centroids. The Clark-Evans ratio is the mean nearest-neighbour distance divided by 0.5 / sqrt(n / A). Below 1 suggests clustering, about 1 random, above 1 regular spacing. Needs 3 or more domains. Edge effects push it up in small nuclei. |
| `dna_mean_intensity`, `marker_to_dna_ratio` | When a DNA channel is chosen, the marker mean divided by the DNA mean in the same nucleus |

The domains CSV has one row per domain with area, intensity, variance and radial position.

### Comparing groups

Analyse each image, then add it with its condition (for example Control or Treated) and its biological replicate (a separate culture, animal or patient). The comparison table and plot show every condition, and the test between two conditions uses one mean per biological replicate:

- Replicate level: Welch's t-test on the replicate means and Hedges' g. Needs at least 2 replicates per condition, otherwise the page shows the numbers as descriptive only.
- Nucleus level: a Mann-Whitney U test over all nuclei, labelled descriptive only, because nuclei from the same replicate are not independent and its p-value overstates the evidence.
- No correction for multiple measurements is applied, and the page says so.

The plot shows nuclei as grey points, replicate means as large coloured points and the nucleus median as a line. The comparison can be saved as JSON and loaded later to add more images, and exported as one CSV with condition and replicate columns, or as a summary CSV with the test results. The page warns when an image is added with different settings from the first one.

The t-test, Mann-Whitney test, incomplete beta function and Hedges' g equal scipy in the reference tests.

### Checks and speed

Synthetic nuclei with known structure: five domains are counted with the right area and concentration index, a peripheral ring gives peripheral enrichment above 1.5 and a central domain below 0.9, clustered domains give a Clark-Evans ratio about a third of spread-out ones, and a granular nucleus has a much higher coefficient of variation than a smooth one. In the browser, four images in two conditions with two replicates each give 3 and 7 domains per nucleus as built, and the replicate-level test appears.

Speed (Node 22, one thread): 0.2 s for 100 nuclei at 512 × 512, 1.3 s for 1600 nuclei at 2048 × 2048 with the z-score rule, 4.5 s with the local rule.

Limitations: 2-D, on one plane. Results depend on segmentation and on the domain rule and k. Accuracy on real chromatin images is not measured here.

### ChromatinMap: texture at several scales

Status: **Experimental**. Checked against skimage and scipy and on synthetic nuclei. There is no annotated real data, so this makes no claim about biology.

**ChromatinMap** (in the Chromatin panel) profiles the marker's texture in every outlined nucleus at several spatial scales s: 1, 2, 4 and 8 px by default, and 16 px optionally. For each nucleus and scale it gives:

- **Texture energy (band-pass):** the standard deviation of a difference of Gaussians, G(s/2) − G(s), over the nucleus, divided by the nucleus mean. It shows how much of the variation sits in structures about s pixels across.
- **Local heterogeneity:** the mean local coefficient of variation in a Gaussian window of σ = s.
- **GLCM texture at distance s:** contrast, homogeneity, entropy and correlation, as skimage `graycomatrix(distances=[s])`.
- **Dominant scale:** the scale with the largest texture energy.

How it's shown and saved:
- a spectrum chart: the median and interquartile range of texture energy at each scale, over nuclei
- a table per scale, and the values of the nucleus selected on the image
- maps on the image, at each scale, of band-pass texture or local heterogeneity, inside the nuclei only, with a legend and an opacity control
- a per-nucleus CSV (the multi-scale feature vector) and a JSON record with the definitions, the image SHA-256 and the interpretation note

Every Gaussian is a normalised convolution inside the nuclei, G(I·M) / G(M) (Knutsson and Westin 1993). The dark background and the nucleus outline therefore never count as texture: a uniform nucleus has zero texture at every scale. A first version that only left out pixels near the edge failed that test, with 0.047 at 1 px. A scale larger than a nucleus's inner radius is not measured for that nucleus.

What it is not: these are image-derived features. They depend on the stain, the optics, the noise and the outlines, and are not by themselves measurements of chromatin compaction or epigenetic state. Compare conditions imaged the same way, with biological replicates, for example with **Compare groups** above.

Limits:
- Touching nuclei share the filter mask, so texture near a shared border mixes the two.
- The scales are in pixels, so compare images with the same pixel size.
- Missed or merged nuclei change every value.

Checks (`tests/test_chromatinmap.py`):
- GLCM at distances 2, 4 and 8 matches skimage.
- The maps and every per-nucleus value match a scipy normalised convolution.
- A uniform nucleus has zero texture at every scale.
- Fine (σ 1) and coarse (σ 4) synthetic textures peak at 1–2 px and at 4 px or more.
- A nucleus too small for a scale reports nothing there.
- Browser test in Studio 1.x and 2.0 on the sample.

## Single molecules

Status: **Experimental**. Validated on synthetic data only.

Follows single molecules through a finished recording and estimates how fast they diffuse. It needs a time-lapse. **Try a simulated movie** opens one with known answers.

1. **Find**: peaks of a Laplacian of Gaussian above a noise threshold, then a least-squares fit of a round Gaussian and a flat background. The fit gives the position and its precision. Preview one frame before you run all of them.
2. **Link**: the pairing between frames that gives the smallest total squared distance, with a furthest jump (Jaqaman et al. 2008). Molecules may be dark for a chosen number of frames.
3. **Diffusion**: the covariance-based estimator, which separates diffusion from position error (Vestergaard, Blainey and Flyvbjerg 2014), the mean squared displacement and its exponent, and one or two populations from the squared jump lengths. Two are reported only when the Bayesian information criterion falls by more than 10.

Type the pixel size and the frame interval if the file does not hold them. Without both, diffusion is in pixels or frames. Exposure is the part of the frame interval when light is collected. It corrects for motion blur.

The panel warns when molecules are too close together for the furthest jump, when jumps were probably cut off, when steps repeat earlier steps (drift, directed motion or compressed video), and when there are few jumps. Exports: positions, tracks and MSD as CSV, and a full record as JSON.

Checks: the fit equals SciPy's `least_squares` and the estimator equals NumPy on random inputs. On movies drawn by separate Python code, with Poisson noise and pixels that integrate the spot, the median diffusion coefficient is close to the truth. See `molecules_slow`, `molecules_fast` and `molecules_blurred` in [`validation/studio_random.json`](validation/studio_random.json).

Real recording: On one real recording, 1 µm beads in water, Studio gives 0.39 µm²/s. trackpy gives 0.41 with drift removed and 0.45 without. The Stokes-Einstein equation gives 0.43 to 0.49 at 20 to 25 °C. The recording is compressed video, which makes every program read low from frame to frame and makes Studio report two populations where there is one kind of bead. Studio now warns when steps repeat earlier steps. Set the spot width to the width of the spot itself, not a search window: at 11 px instead of 4.7 px the result fell to 0.35. Record: `results/browser/molecules_real.json`, made by `scripts/validate_molecules_real.py`.

Limits: two dimensions only, so fast molecules that leave the focal plane are missed. Links can swap where molecules are crowded. It assumes free diffusion. A spot is not proof of one molecule, and two populations are not proof of two states. It has not been tested on real recordings with known answers.

## Regions and image quality

Status: **Tested** against NumPy and SciPy.

**Regions**: draw a rectangle, ellipse, free shape or line, or type the position. The table gives size, mean, standard deviation, minimum, median, maximum and sum, and the number of outlined nuclei under the shape. A line also gives an intensity profile, averaged over the width you set. Save the table, the profile and the shapes, and load the shapes on the next image.

**Is this image fit to measure?** is in Inspect. It reports saturated and zero pixels, background, noise (Immerkaer 1996), signal to noise and how uneven the background is, and warns when a value is poor. The limits for the warnings are conventions. It does not check focus, bleed-through or staining.

A line on a time-lapse also gives a **kymograph**: distance across, time down. Steady movement is a straight streak.

## Align

Status: **Tested** against NumPy, SciPy and known shifts. In Preprocess.

Moves whole planes to put channels on one another, or to remove drift from a time-lapse. The shift is found by phase correlation and refined to a fraction of a pixel. On 600 random scenes with noise it was within 0.2 pixels. A channel whose structures do not match the reference (fit below 0.3) is left where it is, and Studio says so. It does not rotate, stretch or bend. Use elastix for that. Places that move in from outside the image are zero. The step can be undone, and sessions and provenance record every shift.

## Colocalisation

Status: **Tested** against SciPy, scikit-image and NumPy. In Channels, for images with two or more channels.

Pearson correlation, Manders M1 and M2 with thresholds you type or the automatic ones of Costes et al. 2004, and the intensity correlation quotient of Li et al. 2004, in the whole plane or inside the outlined nuclei. One channel is also cut into 8-pixel blocks and shuffled 100 times, to show what chance gives. Overlap at the resolution of the microscope is not binding. Bleed-through and background raise every number.

## Teach by painting

Status: **Experimental**. Validated on synthetic data only. In Segmentation.

For images where a threshold fails. Paint a few strokes on nuclei and on background, also near the edges, and press **Learn and outline**. A random forest of 40 trees learns from the painted pixels, using 19 features: the value, and at three scales the smoothed value, edge, blob, ridge, valley and grain. It runs in this tab and learns from this plane only. The outlines go to the Segmentation table, where they can be corrected and exported. The probability map can be saved.

On 40 drawn images, with the same strokes and features, its accuracy was the same as scikit-learn's random forest to within about one percentage point (`pixel_classifier` in [`validation/studio_random.json`](validation/studio_random.json)). The error it shows is measured on your own strokes and is optimistic. It is not the trained BioNuclei model and does not change it.

## Batch

Status: **Experimental**, like Segmentation and Foci, which it uses.

A **pipeline** of steps runs from top to bottom on many TIFF files, on this device: check quality, align channels, subtract background, outline nuclei (classical with the threshold and split chosen in Segmentation, or the small network), measure the ring, count spots (foci), count chromatin domains, measure and collect. **At once** sets how many files are measured at the same time, each in its own worker; the default is one fewer than the device's processor cores, at most 4. Each file is read only when its turn comes and dropped once measured, so 100 images never sit in memory together. Progress shows files done and the time left. No image leaves the device. Switch on what you need. Settings come from each tool's panel. **Save pipeline** writes the settings to a file, without images or file names, and **Load pipeline** puts them back. A file that cannot be read is listed and the rest go on. Files saved one per channel are measured as one image per field, named by the field (`control/rep1/field01`), in wavelength order, so channel 2 is the same dye in every row. A field whose channels differ from most fields (one missing, say) is listed and not measured. Every channel is measured in every nucleus (`mean_DAPI`, `mean_FITC`, ...). Output: one row per file or field, one row per nucleus, and a record of the settings and errors.

### Biological replicates

Choose a folder laid out as `condition/replicate/image.tif`, or describe the design with file names (a pattern with the groups `condition` and `replicate`, by default `control_rep1_field03.tif`) or with a sample sheet (CSV with the columns `file`, `condition`, `replicate`). Files with the same name in different folders are kept apart by their path.

**Summarise by replicate** takes each replicate's value as the mean of its nuclei, then compares conditions on those values. n is the number of biological replicates, not nuclei, as SuperPlots recommend (Lord et al. 2020, J Cell Biol 219:e202001064): judging 1,000 nuclei from three replicates as n = 1,000 makes chance differences look significant. With two conditions it gives Welch's t-test, or a paired t-test when replicates with the same name come from the same experiment. With more, a one-way ANOVA and comparisons with the control, Holm-corrected. Hedges' g is the effect size. Fewer than three replicates in a condition gives values without a p-value. The **SuperPlot** shows nuclei as small dots coloured by replicate, replicate means as large markers, and the mean of replicate means as a bar. Exports: replicates CSV, conditions CSV, statistics JSON, SuperPlot SVG.

**Checked** on 100 synthetic images with known truth (2 conditions × 5 replicates × 10 fields, `tests/js/replicates.test.mjs`): foci exact in 100% of nuclei, chromatin domains in 96.6%, every replicate mean within 0.15 of its designed value. In an experiment with no treatment effect, only replicate variation, the replicate-level p was 0.24 while pooling nuclei gave 2.4 × 10⁻³⁷. In Chrome (`tests/browser/test_studio_replicates.py`), a folder of 100 TIFF files of 512 × 512 × 3 channels took 115 s on one core of a 2-core test machine.

**Measure clustering (Ripley's L)**, an optional pipeline step (Experimental), adds one number per image: the mean of L(r) − r over 20 distances up to the one you set, with Ripley's edge correction. It is above 0 when nuclei are clustered over that range and below 0 when they are evenly spaced. **Summarise by replicate** can then compare conditions on it (measure `per_image_clustering_mean_L_minus_r`), with the same replicate-level tests as every other measure.
- Set the distance in µm to compare files with different pixel sizes. A file without a pixel size then gets no value and a warning, rather than being mixed in px. Use px only when every file has the same pixel size.
- It uses every outlined nucleus, including those on the border. A distance above half the shorter side of an image gives a warning.
- Checked on synthetic point patterns (`tests/js/batch-clustering.test.mjs`): clustered and random conditions over 3 replicates differ at p < 0.01. Also checked in the browser on a synthetic folder of clumped and grid fields, where every clumped field gives a value above 0 and every grid field a value below 0 (`tests/browser/test_studio_batch_clustering.py`).

**Compare two groups** splits the files by a word in their names. Each file is one sample, because cells in one image are not independent. It gives Hedges' g, Welch's t-test and the Mann-Whitney test, without correction for the number of measures.

## Phenotype

Status: **Experimental**. Validated on synthetic data only.

Sorts the outlined nuclei into four classes with two thresholds, called gates. Choose any two measurements as the axes. Every nucleus is a point. Drag a dashed line, move it with the arrow keys, or type a value. The counts and percentages follow. New gates start at the median, which is a place to begin, not a suggestion.

- A value equal to a gate counts as high. Nuclei without a value are left out and counted separately.
- Click a point to select its nucleus on the image, in the table and in the Object tab.
- **Colour the nuclei by class** paints the classes under the outlines.
- The class names are yours. A gate does not show that a nucleus is positive, dividing or sick. Set gates from controls and keep them the same for every image.
- **Classes CSV** is the measurement table with a class column. **Gates (JSON)** records the axes, the gates, the rule and the counts.

**Technical replicates** (wells, coverslips or repeated stainings of one biological sample) are optional. There are three ways to give them:
- **Folders:** choose **Folders: condition/replicate/technical replicate/image**.
- **File names:** add a `(?<technical>...)` group to the pattern.
- **Sample sheet:** add a `technical_replicate` column.

How they are used:
- Each technical replicate is reduced to its mean first, and the biological replicate's value is the mean of those, so a sample imaged in more wells does not weigh more.
- Tests still use biological replicates only, and the panel says so.
- The replicate table shows how many technical replicates each biological replicate has, and **Technical replicates CSV** saves the technical-level values.
- A biological replicate with one technical replicate gets a warning.

Checked in `tests/js/technical-replicates.test.mjs`, with values chosen so that pooling nuclei, averaging images and averaging technical replicates give different answers, and in the browser on a synthetic condition/biological/technical/image folder.

### Classify by example

Status: **Experimental**. Tested on synthetic measurements and in the browser on the BBBC039 sample; no annotated real data yet.

Instead of two gates, mark a few nuclei of each class and let Studio sort the rest.

1. Open **Classify by example** in the Phenotype panel and pick a class.
2. Select a nucleus on the image or its point on the plot and press **Add the selected nucleus**. Marked nuclei show a ring on the plot.
3. Mark at least 3 nuclei of each class you use, in at least two classes.
4. Press **Learn and sort every nucleus**.

- Studio trains a random forest (60 trees, fixed seed, so the same examples give the same result) on every per-nucleus measurement except position, identifiers and bounding boxes. Missing values are replaced by the column median.
- Marked nuclei always keep the class you gave them.
- The panel reports how many nuclei had less than 60% of the trees agreeing, the out-of-bag error on the examples, and the measurements used most. With a handful of examples the out-of-bag error is a rough guide, not a validation.
- **Use the gates** and **Use the examples** switch between the two rules. Outlining the nuclei again clears the examples, because the nucleus numbers change.
- **Gates (JSON)** records which rule was used and, for examples, the method, the seed, the examples and the measurement weights.
- Check the result on the image. The classifier learns whatever separates your examples, including differences you did not mean, such as a dim corner of the field.

## Spatial

Status: **Experimental**. Validated on synthetic data only.

Describes how the nuclei are spread out on this plane, from the distances between their centres.

| Output | Meaning |
|---|---|
| Density | Nuclei divided by the area of the whole image |
| Nearest distance | Distance to the closest other nucleus |
| Neighbours | Number of nuclei within the distance you set |
| Clark-Evans ratio | Mean nearest distance divided by what random points would give. Below 1 is clustered, above 1 is evenly spaced |
| Do the classes mix | Neighbour pairs of each kind of class, against the mean of 500 shuffles of the classes |

Limits: no edge correction, so the ratio reads slightly high with few nuclei. Nuclei cannot overlap, so a crowded field reads above 1 without any pattern. Missed or merged nuclei change every number. One image is not a replicate, so no p-value is given.

Checks: distances, neighbour counts and pairs equal SciPy's `cKDTree` for 2, 50 and 800 points, and on the sample image. An even grid scores 2, random points score 0.9 to 1.1, clustered points score below 0.6. Expected pairs agree with the exact formula within 3 percent. See `tests/test_phenotype_js.py` and `tests/browser/test_studio_shell.py`.

### Clustering across distances (Ripley's K and L)

Status: **Experimental**. Checked on synthetic point patterns.

**Clustering across distances** compares the nuclei with random placement at 40 distances, from 0 to the largest you set (by default a quarter of the shorter side of the image).

- **K(r)** counts the neighbours within r of each nucleus, with Ripley's isotropic edge correction for the image rectangle. A nucleus near the border has part of its circle outside the image, so its neighbours count more.
- **L(r) − r** is the square root of K/π, minus r. It is near 0 for random placement, above 0 when nuclei are clustered at that distance, and below 0 when they are evenly spaced.
- **The grey band** is the range of L(r) − r over 19 to 999 random patterns with the same number of nuclei, in the same rectangle, from a fixed seed.
- **The global test** compares the largest |L(r) − r| with those patterns (Loosmore and Ford 2006). p = (1 + patterns at least as extreme) / (patterns + 1). Report this, not single crossings of the band: a curve crosses a pointwise band somewhere by chance fairly often.
- It uses every outlined nucleus, including those touching the border, because the edge correction accounts for the border.
- **Curve CSV** and **Summary (JSON)** keep the radii, the curve, the band, p, the seed and the image's SHA-256.

Limits:
- Below about one nucleus diameter the curve dips, because nuclei cannot overlap. That is not even spacing.
- Distances above half the shorter side rest on few pairs and on a large edge correction.
- Missed or merged nuclei change the curve.
- The Spatial panel works on one image at a time. To compare replicates, use **Measure clustering** in Batch, which reduces each image to one number; it does not compare whole curves.

Checks (`tests/test_ripley.py`):
- The edge weight matches numerical integration of the circle inside the rectangle, for 300 random points and radii and for points on a corner.
- K matches its definition, with every pair's weight integrated numerically.
- Clustered (Thomas process) points sit above the band, and a jittered lattice sits below it; both give p ≤ 0.01. Random points give p > 0.05.
- Over 60 random patterns, the test rejected at p ≤ 0.05 no more than 7 times.
- astropy's `RipleysKEstimator(mode="ripley")` was tried as a reference and differs from the definition by up to 2% at larger radii on the same points (Studio: within 10⁻⁵). We do not know why, so it is not used as a reference.

## 3-D view, animation and recording

The 3-D step renders a Z-stack as a volume on the graphics card with WebGL 2. It is a ray caster written for Image Studio, with no extra library, so it loads with the page and works offline once the page is cached. A 2-D image cannot be shown in 3-D, and the page says so.

### Rendering

| Mode | What it shows |
|---|---|
| Maximum intensity projection (ray cast) | The brightest voxel along each viewing ray through the volume, per channel. Recomputed from the voxels for every viewpoint, so it is a genuine 3-D rendering, not a rotated 2-D projection. Depth order is not shown. |
| Volume rendering (emission and absorption) | Front-to-back compositing where each voxel emits its channel colour and absorbs in proportion to brightness and channel opacity. Shows depth and occlusion. Opacity is corrected for the sample spacing, so quality settings change smoothness, not brightness. |
| Isosurface | The first point where a channel reaches the chosen level, shaded by the local gradient. |

Each channel has visibility, colour, intensity and opacity. The display range comes from the channel cards. Perspective or orthographic projection, four quality levels (128 to 1024 samples per ray), background colour, axes and a scale bar. The scale bar is drawn only in orthographic projection, where size does not change with depth. The box is drawn in physical proportions from the calibration. When a file has no Z step, voxels are drawn as cubes and the page says so.

Drag to rotate, shift-drag or right-drag to pan, scroll to zoom. Arrow keys rotate and + and - zoom. Presets show the XY, XZ and YZ views. Crop sliders cut the volume along X, Y and Z. A time slider shows other time points.

**Orthogonal slices.** XY, XZ and YZ slices at chosen positions, drawn from the original data at full resolution with true physical proportions.

**Data and memory.** The graphics card receives 8-bit copies of the visible channels, mapped through each channel's display range. The original voxel data are never changed. Up to 4 channels and 64 Mi voxels per channel are uploaded. Larger volumes are downsampled by an integer factor per axis, coarsening the finest axis first and taking the maximum of each block so small bright structures survive. The page states the factors. If the graphics card runs out of memory or resets, the page says so and asks for a crop.

**Correctness.** In the browser test, a random 64 × 48 × 20 volume rendered as an orthographic maximum projection equals the CPU maximum projection on every pixel, viewed both down Z and from the side along X.

### Animation

- Rotation about Y (turntable), X (tumble) or Z (spin in the image plane) at a chosen speed.
- Z sweep: a slab of chosen thickness moves through the stack.
- Time series playback when the file has time points.
- Keyframes: each stores the camera, crop and every channel's visibility, intensity and opacity. Playing moves smoothly between them, so zooms, turns, crops and channel fades combine. A channel switched off between keyframes fades out through its opacity.

### Recording

| Output | Notes |
|---|---|
| Video | The formats this browser can record, offered from MP4 (H.264), WebM (VP9), WebM (VP8). Chrome and Edge record all of them. Firefox records WebM. Safari records MP4. Pause and resume work. |
| GIF | Up to 480 px wide, 15 frames per second, 256 colours, at most 600 frames. For short previews. |
| Screenshot | PNG at 1x, 2x or 4x the view size, with axes and scale bar. |

Recording captures the view with its axes and scale bar at the size shown or at 1280 × 720 or 1920 × 1080. By default it stops when an animation ends. Every recording has a JSON file with the image and its checksum, voxel size, downsampling, render mode and the note that it is ray cast from the voxels, projection, camera, crop, each channel's colour, display range, intensity and opacity, the animations that ran during the recording with their start times, keyframes, format, frame rate, size, duration and file size. The camera, crop and keyframes can also be saved and loaded on their own.

Checks: recorded MP4 and WebM files decode with ffprobe as H.264 and VP9 at 1280 × 720. GIFs written by the encoder decode to exactly the same pixels in Pillow, including frames that fill the compression dictionary.

**Speed.** On a computer without a graphics card (software rendering in the test machine), a 96 × 80 × 9 volume takes 0.6 to 0.8 s per frame at 925 px wide, so recordings there have few frames. A graphics card is many times faster.

Limitations: no surface meshes for export, no 3-D measurement of distances by clicking, and volumes above 64 Mi voxels per channel are shown downsampled.

## Foci and puncta

Detection runs in 2-D on the plane shown in the viewer, or in 3-D across the whole Z-stack (Laplacian of Gaussian only).

### Methods

| Method | Filter | Use it for |
|---|---|---|
| Laplacian of Gaussian | Scale-normalised, −σ² ∇²G, σ = diameter / (2√2) | Round, diffraction-limited spots such as smFISH, DNA damage foci or uptake puncta |
| Difference of Gaussians | G(σ) − G(1.6σ) | The same spots, as a faster approximation |
| Threshold | Gaussian smoothing, then connected components | Larger puncta on an even background. Touching puncta merge unless split with the watershed. |
| Adaptive threshold | Local z-score: smoothed image minus its local mean, divided by the local standard deviation (Gaussian window, sigma 4 x diameter), then connected components | Puncta on uneven illumination, where shot noise changes across the field |
| Blob | Scale-normalised LoG at 6 diameters between a smallest and largest size, each scale in its own robust noise units, best scale per pixel, weaker peaks inside a stronger spot's radius dropped | Spots of mixed size. Each spot reports its estimated diameter. |
| 3-D LoG | Anisotropic −(σx²Lxx + σy²Lyy + σz²Lzz) over the Z-stack, maxima in a 3 x 3 x 3 neighbourhood | Spots in a Z-stack. Reports z, depth in µm and volume. |

**Watershed splitting.** For the threshold and adaptive methods, touching objects can be split by a marker watershed grown from the local maxima of the response, inside the thresholded mask. It matches `skimage.segmentation.watershed` with markers and mask on more than 99.9% of pixels in the reference test.

The detection threshold is the median of the filter response plus the sensitivity times its robust spread, 1.4826 × MAD. A lower sensitivity finds more and dimmer spots. Spots closer than the minimum distance are counted once, keeping the stronger one.

### Measurements per spot

| Column | Definition |
|---|---|
| `x`, `y` | Intensity-weighted centroid in a round window of radius 2σ + 1 px, after local background subtraction |
| `x_um`, `y_um` | The same in µm when the pixel size is known |
| `area_px`, `area_um2` | Pixels at or above half the background-corrected peak, connected to the peak, within 3σ. For the threshold method, the area of the connected component. |
| `equivalent_diameter_px`, `equivalent_diameter_um` | Diameter of a circle with the same area |
| `mean_intensity`, `max_intensity`, `integrated_intensity` | Raw intensities over the spot area |
| `local_background` | Median of a ring around the spot |
| `integrated_intensity_bg_corrected` | Integrated intensity minus local background per pixel, negative values clipped at zero |
| `signal_to_noise` | Background-corrected peak divided by the standard deviation of the ring |
| `eccentricity` | From the intensity-weighted second moments. 0 is round. |
| `z`, `z_um`, `volume_voxels`, `volume_um3` | 3-D only. Intensity-weighted depth, and the 26-connected voxels at or above half the background-corrected peak |
| `scale_diameter_px` | Blob only. The diameter of the best scale |
| `nucleus_id` | The nucleus that contains the spot centre, empty if none |
| `assignment` | `manual` when you moved the spot to another nucleus |
| `radial_position` | Distance from the nucleus centroid divided by the radius of a circle with the nucleus area. 0 is the centre, about 1 the edge of a round nucleus. |
| `source` | `detected` or `manual` |

A detected spot is a local intensity peak. It is not assumed to be one molecule or one particle.

### Nuclei

Per-nucleus counts need nuclei. The objects from Segmentation are used automatically once you segment them there. There are two more sources.

1. Load a label or mask TIFF, for example `segmentation_mask.tif` from the Lab. A label image is used as it is. A binary mask is split into connected objects.
2. A simple threshold of a nuclear channel. This is an Otsu threshold with holes filled and small objects removed. It is not the trained segmentation model, and touching nuclei stay merged.

The per-nucleus table gives area, spot count, density, mean spot intensity and summed background-corrected spot intensity.

### Manual review

Choose what a click on the image does. In inspect mode a click selects a spot and shows all its measurements, with buttons to move it to another nucleus or remove it. In edit mode a click on empty image adds a spot, measured with the same settings, and a click on a spot removes it. Every add, remove and reassignment is listed with its position and time in the results JSON. A moved spot keeps its nucleus when counts are recalculated.

In 3-D a solid ring marks a spot centred on the plane shown and a dashed ring one centred on the next plane.

### Exports

Spots CSV, per-nucleus CSV, an annotated PNG and a JSON file with the image checksum, plane, parameters, nucleus source, manual edits, summary and limitations. Exports are refused if the image or plane changed after detection.

### How sensitive is the count to the threshold?

Status: **Experimental**. Checked on synthetic images.

After detection on one plane, **Test lower and higher thresholds** detects again at two thirds and one and a half times your sensitivity, with every other setting unchanged. The panel shows a row for each threshold:
- the spots found
- the mean and median foci per nucleus
- the share of nuclei with any foci

It then reports:

- **Sensitivity index** = (foci per nucleus at the lower threshold − at the higher) / at yours. It is labelled stable (≤ 0.25), moderate (≤ 0.5) or sensitive (above). These cut-offs are a convention chosen for this tool, not a validated standard, and the panel says so.
- **Rank correlation** (Spearman, ties averaged) of per-nucleus counts between the lower and higher thresholds. Counts always move with the threshold; if nuclei also change order, comparisons between them are fragile.
- When the index says sensitive: "Foci count is sensitive to the detection threshold. Interpret group differences cautiously", with advice to keep the threshold fixed across conditions and to check conclusions at both thresholds.

Spots added or removed by hand are not part of the test. It works on one plane for now, not in 3-D. Per-nucleus counts at the three thresholds and a JSON record (settings, levels, index, rank correlation, image SHA-256) can be saved.

Checks (`tests/test_foci_sensitivity.py`):
- Spearman ρ matches scipy, ties included.
- Bright foci are rated stable, with ρ above 0.9.
- Faint foci near the noise are rated sensitive and get the cautionary message.
- The lower threshold never finds fewer spots than the higher.
- Without nuclei, it reports totals.
- Browser test in Studio 1.x and 2.0 on the sample. On BBBC039's DAPI texture it gives 21.4, 20.8 and 18.7 per nucleus, index 0.13, stable, ρ 0.93.

## Organelles

Status: Experimental. The Organelles tool measures organelle shape and movement. Every module works on a 2-D plane or a whole Z-stack (3-D), on one time point or on every time point. Everything runs in the browser tab and nothing is uploaded. The code is in `docs/assets/studio/organelle-core.js`, `lysosome.js`, `mitochondria.js`, `ergolgi.js`, `cytoskeleton.js` and `organelle-ui.js`.

### Switches and channels

- Each organelle has an on/off switch, its own channel and its own Settings. Switch on every organelle the image shows and one press of Analyse runs them all. When a channel name in an OME-TIFF names a marker (LAMP1, TOM20, Sec61, GM130, phalloidin, tubulin and others), that module is switched on with that channel. Unnamed channels switch nothing on.
- 3-D: analyse the whole Z-stack with the real voxel size, so a coarser Z step is handled. Off: the current plane.
- All time points: analyse every time point and report trends per minute (when the frame interval is given) or per frame.
- Proximity between organelles: for every pair that is switched on, the share of one organelle within a chosen distance of the other and the mean distance (for lysosomes, per lysosome centre). Close in light microscopy is not proof of a membrane contact site.
- Batch: choose many files (for example 20 to 30) and every switched-on module runs on each, with the same channels and settings, one file at a time. Results come as one table per module with a row per file, a details table, proximity and a Problems list for files that could not be read or analysed. Open one representative image first to set the channels.
- Show: draws each module's result on the image. 3-D overlays follow the Z slider.

### What was asked for, and where it is

| Requirement | Where in the Studio | Exported as |
|---|---|---|
| Lysosomal velocity and speed | Lysosomes: speed per step, mean, median and maximum speed per track, fast runs | tracks CSV, track points CSV |
| Lysosomal dynamics | Lysosomes: MSD curve and alpha, diffusion coefficient, motion class, straightness, directional persistence, turning angle and acceleration | tracks, msd, per frame and trends CSV |
| Track quality | Lysosomes: gap count, missing frames and observed-frame fraction for every track, plus population summaries | tracks CSV and analysis JSON |
| Lysosomal morphology changes | Lysosomes: size, elongation and intensity at every point of a track, their trend along the track, and the population trend | track points and trends CSV |
| Track the path | Lysosomes: full path per track in 2-D or 3-D, drawn on the image up to the current time point | track points CSV, overlay |
| Mitochondrial filaments and fragments | Mitochondria: skeleton length, branches, junctions, punctate and rod classes, fragmentation index, network connectivity | results, per frame, trends CSV |
| Mitochondrial shape changes | Mitochondria: each mitochondrion followed one to one between frames, with class, size, length, elongation and branch changes; candidate fission/fusion/donut events include object-coverage fractions, intersection-over-union and centroid displacement | shape changes and events CSV |
| Donut or circular mitochondria | Mitochondria: donut class (closed ring), large round class (swollen), donut formation and opening events | results and events CSV |
| Cristae structural changes | Cristae: count, density, matrix fraction, spacing, regularity and angle per mitochondrion, and their change for the same mitochondrion between frames | results, cristae, cristae changes and trends CSV |
| ER morphological dynamics | ER: sheet and tubule fractions, junctions, polygons, segment length, connectivity, with trends over time | results, per frame and trends CSV |
| Golgi morphological dynamics | Golgi: elements, largest share, RMS radius, dispersion, state (compact, fragmented, dispersed), per cell, with trends over time | results, per frame and trends CSV |
| Actin and tubulin morphological changes | Actin and microtubules: order and direction, orientation histogram, filament length and density, branching, width, bundling, cortical share, radial organisation, with trends over time | results, orientation histogram and trends CSV |
| In 3-D | Every module above, with the voxel size | same tables, marked 3-D |
| Several channels at once | One switch and one channel per organelle, proximity between organelles | proximity CSV |
| Many images | Batch switch | per file, details and problems CSV |

### Modules

| Module | Method | Main measurements |
|---|---|---|
| Lysosomes | LoG spots per frame (the foci detector, 2-D or 3-D). Frame-to-frame global assignment minimising squared displacement (Hungarian algorithm), with a constant-velocity prediction from the previous step, then gap closing (Jaqaman et al. 2008 framework) | Tracks and paths, speed, acceleration, directional persistence, turning angle, gap count, missing frames and observed-frame fraction, straightness, MSD and its exponent alpha, diffusion coefficient, motion class (confined, diffusive, directed), fast runs, size, elongation and intensity trends along each track |
| Mitochondria | Local-contrast threshold (optionally with a multi-scale Frangi tubeness filter), skeleton, skeleton graph | Per object: length, branches, junctions, free ends, loops, width, elongation and a class: punctate, large round, rod, network or donut. Per image: counts and size share per class, fragmentation index, network connectivity. Over time: candidate fission, fusion, donut formation and donut opening events from object overlap between frames, with per-link intersection voxels, coverage of both objects, intersection-over-union and centroid displacement (not event probabilities), plus shape changes of each mitochondrion followed one to one |
| Cristae | Inside each mitochondrion: ridge filter for lines (2-D) or plates (3-D), dark (EM) or bright (super-resolution) polarity, pieces parallel to the edge dropped as boundary membrane | Count, density, length density, matrix fraction, spacing along the long axis and its CV, angle to the long axis. Over time: change for each mitochondrion followed one to one. Needs EM or super-resolution |
| ER | Local-contrast threshold. Sheets: 2-D, what survives an opening with a disk; 3-D, voxels nearest a plate-like rather than tube-like Hessian core; pieces smaller than a junction are not sheets | Sheet and tubule fractions, tubule length, three-way junctions (per length and per area), free ends, segment length, polygons (2-D holes, 3-D skeleton loops), connectivity |
| Golgi | Local-contrast threshold, elements as connected pieces, optional cells from nuclei | Elements, largest-element share, RMS radius, dispersion index, nearest-neighbour distance, state (compact, fragmented, dispersed), distance to the nucleus and perinuclear share |
| Actin and microtubules | Multi-scale tubeness, skeleton, fibre axes from the local direction of the skeleton, structure-tensor coherency | Order parameter and main direction (with elevation in 3-D), orientation histogram, filament length and density, junctions per length, width, bundling index, cortical share, radial alignment around the centrosome or cell centre |

2-D uses 8-connectivity and 3-D 26-connectivity. Skeletons are Zhang and Suen thinning in 2-D and topology-preserving curve thinning in 3-D (simple points after Bertrand and Malandain), with staircase corners removed. Skeleton lengths sum voxel steps and read about 5 % long on curved paths, which is the usual bias of this estimate. Every export carries the parameters, the definitions and the status.

### Evidence

Everything below uses synthetic images with known answers. It shows that the code does what it was built to do. It is not evidence of accuracy on real microscopy data. 2-D and 3-D results are reported separately.

Cross-checks against SciPy, scikit-image and NumPy (`tests/test_organelle_reference.py`, 18 checks): Gaussian derivatives in 2-D and 3-D, including anisotropic voxels, equal `scipy.ndimage.gaussian_filter` to 1e-9 relative. Distance transforms equal `distance_transform_edt` with sampling. Disk and ball openings equal `binary_opening` voxel for voxel, also for objects cut by the image border. Hole filling equals `binary_fill_holes`. Labels match `scipy.ndimage.label` with full connectivity. Hessian eigenvalues equal `numpy.linalg.eigvalsh`. Ellipse axes equal `regionprops` in 2-D. The 2-D skeleton lies within one pixel of `skeletonize` with the same number of pieces and Euler number. The 3-D skeleton keeps the pieces and Euler number of a torus, a bent tube and a ball, as `skeletonize` does, and is one voxel thin.

2-D, synthetic (`tests/js/*.test.mjs`):

- Lysosomes, 18 particles over 30 frames: every particle followed by one track for at least 80 % of the movie, directed speed within 10 % of the truth, measured MSD within 15 % of the true trajectory's MSD, directed particles classed directed, confined median alpha below 0.6. Two directed particles passing 3 px apart keep their identities.
- Mitochondria: 3 puncta, 1 swollen, 3 rods, 2 networks and 2 donuts classed exactly. A Y network has 1 junction, 3 branches and 3 ends. A scripted movie gives one fission, one fusion and one donut formation at the right frames. A rod that shrinks to a punctum is followed and reported as rod to punctate.
- Cristae over time: a mitochondrion going from 7 to 4 cristae is followed and reads a change of −3.
- Cristae: 7 dark cristae at 7 px spacing counted exactly, spacing within 0.5 px, angle above 80 degrees. 4 bright cristae at 12 px counted exactly.
- ER: a honeycomb network's junctions within 8 % and its polygons within 1, the sheet found inside its disk. A grid of tubules running off the image edge: all 30 crossings are junctions, 20 polygons, no sheet.
- Golgi: compact, fragmented and dispersed states told apart; two cells from expanded nuclei, with perinuclear shares.
- Actin and microtubules: direction within 3 degrees, order above 0.9, filament length within 12 %; random fibres order below 0.3; an aster radial (alignment above 0.85) and concentric rings tangential (below 0.15); cortical fibres give a cortical share above 0.9.

3-D, synthetic (separate tests, not the 2-D numbers):

- Lysosomes in a 128 × 128 × 14 stack over 30 frames: the same coverage, speed, MSD and class checks pass in 3-D.
- Mitochondria in a 9-plane stack: the same 11 objects classed exactly. A rod that splits in a Z-stack is one fission.
- Cristae as sheets in a 25-plane stack: 5 counted exactly, spacing within 0.6 px, planes within 15 degrees of perpendicular to the axis.
- ER in a 13-plane stack: junctions within 8 %, loops within 1, sheet voxels inside the plate. The tubule grid in a 9-plane stack: 30 of 30 crossings, no sheet.
- Golgi: compact, fragmented and dispersed told apart in a 9-plane stack.
- Fibres tilted 20 degrees out of the plane: azimuth within 4 and elevation within 5 degrees, order above 0.85, length within 20 %. A 3-D aster reads radial. Fibres flattened like a confocal stack (wider in Z than in Y) read order above 0.95.

Browser tests (`tests/browser/test_studio_organelles.py`): a 2-D lysosome movie gives 6 of 6 tracks with the three movers at the true speed; a two-channel OME-TIFF switches on lysosomes and mitochondria by channel name and gives the built proximity (1 lysosome in 6 on mitochondria in every frame); a 3-D stack gives one rod, one donut and one punctum; a fibre image gives the built direction; a batch of 25 files plus one broken file analyses 25 and lists the broken one; a five-channel 3-D time-lapse (LAMP1, TOM20, Sec61, GM130, phalloidin) runs every module with every switch on and gives the built tracks, a fission, ER junctions, a scattering Golgi and aligned fibres, with trends for each; an EM-like series reads the loss of 3 cristae. Each test checks that the page makes no request outside the site.

Negative results found while building: the 2-D ring skeleton first read about 17 % long until staircase corners were removed; a fixed edge margin kept the bright outer membrane as two extra cristae until pieces parallel to the edge were dropped; in 3-D the flanks of ER tubules look plate-like, so a per-voxel Hessian rule called 81 % of a tubule network sheet until the decision was moved to confident core voxels. The all-modules browser test then found three more: where ER tubules cross, the junction read as a tiny sheet and cut the network (0 junctions on a grid with 30 crossings), fixed with a minimum sheet size; tubules along the image edge looked like sheets because filters mirror the border, fixed by treating the outside as background in the opening and taking no 3-D sheet decision near the border; fibres flattened in Z read an order of 0.69 instead of 1 because the Hessian confused the flat axis with the fibre axis, fixed by taking fibre directions from the skeleton.

### Speed

Measured in Node 22 on one thread of a 2-core Xeon test machine, synthetic networks. Peak is the whole Node process.

| Module | 512 × 512 | 256 × 256 × 30 |
|---|---|---|
| Mitochondria | 0.6 s, 122 MiB | 4.6 s, 340 MiB |
| ER | 0.5 s, 150 MiB | 18.8 s, 511 MiB |
| Golgi | 0.3 s, 100 MiB | 3.2 s, 292 MiB |
| Actin and microtubules | 0.9 s, 183 MiB | 12.9 s, 612 MiB |
| Cristae | 0.7 s, 169 MiB | 6.7 s, 561 MiB |

Lysosome tracking: 2.3 s for 256 × 256 × 50 frames with 60 tracks (172 MiB); 7.8 s for 128 × 128 × 20 planes × 20 frames with 18 tracks (263 MiB). In the browser test a batch of 25 small two-channel movies takes a few seconds. Work runs on the page's main thread with a pause between steps, so the page can be slow to respond during 3-D work.

## Validation

Accuracy on real data has not been measured. The numbers below come from synthetic images with known spot positions. They show that the detector behaves as designed. They are not evidence of accuracy on microscopy data.

Synthetic images are 256 × 256 px with Gaussian spots, Poisson shot noise and Gaussian read noise. A detection counts as correct within 2 px of a true spot, matched one to one. Values are means over seeds 1 to 5. The full record is in `docs/validation/foci_synthetic.json` and is rebuilt with `node tests/js/write_foci_validation.mjs`.

| Scenario | Peak to noise | Precision | Recall | F1 | Count error per seed | Localisation RMSE |
|---|---|---|---|---|---|---|
| Well separated, bright | 34.3 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.07 px |
| Low intensity | 10.3 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.17 px |
| Very dim | 5.1 | 0.978 | 1.000 | 0.989 | 0, 0, 3, 3, 3 | 0.29 px |
| High background with a gradient | 7.9 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.23 px |
| Touching pairs 3 px apart | 34.3 | 1.000 | 0.910 | 0.953 | −6, −9, −5, −6, −10 | 0.83 px |
| Mixed sizes, σ 0.8 to 2.0 px | 34.3 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.11 px |
| DoG, well separated | 34.3 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.07 px |
| Threshold method, large puncta | 51.4 | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.08 px |
| Threshold, touching puncta 6 px apart, no watershed | | 0.993 | 0.592 | 0.742 | −21, −20, −20, −20, −20 | 1.18 px |
| Same, with watershed | | 0.979 | 0.940 | 0.959 | −1, −2, −2, −1, −4 | 1.26 px |
| Adaptive threshold on a steep gradient | | 0.995 | 0.970 | 0.982 | −3, −1, 1, −1, −1 | 0.96 px |
| Global threshold on the same gradient | | 0 | 0 | 0 | −40 on every seed | n/a |
| Blob, spot sigma 0.8 to 3.0 px | | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.07 px |
| Single-scale LoG on the same mixed sizes | | 1.000 | 1.000 | 1.000 | 0, 0, 0, 0, 0 | 0.23 px |

3-D LoG on a synthetic 64 x 64 x 12 stack with 15 spots finds at least 95% of spots with at least 95% precision and a mean depth error under 0.4 planes (`tests/js/foci.test.mjs`). In the browser test on a synthetic two-nucleus stack, all five spots are found at their exact voxel and the per-nucleus counts are 3 and 2 as built.

Blob detection's estimated diameter correlates with the true spot size (correlation above 0.85 in the test).

Touching pairs are the main failure. Spots 3 px apart with a 3.5 px diameter merge into one about one time in ten, so counts come out low in crowded regions. Use manual review there.

Detection on a 256 × 256 image takes 40 to 70 ms on the test machine (Node 22, one thread). Larger images, measured on random noise, which is the slowest case for the watershed:

| Operation | 512 × 512 | 1024 × 1024 | 2048 × 2048 |
|---|---|---|---|
| LoG detection | 0.26 s | 0.38 s | 1.6 s |
| Blob detection (6 scales) | 1.5 s | 2.4 s | 8.0 s |
| Adaptive threshold with watershed | 0.8 s | 2.6 s | 10.1 s |
| Rolling ball, radius 25 | 2.8 s | 11.6 s | 46.8 s |
| Local mean background, sigma 50 | 0.8 s | 3.8 s | 13.6 s |

3-D LoG takes 0.9 s on 256 × 256 × 20 and 3.9 s on 512 × 512 × 30, with about 120 MiB extra memory. These operations run on the page's main thread, so the page pauses while they work. The browser test also runs the full workflow on a synthetic two-channel image and checks that per-nucleus counts equal the known answer.

### Random tests

`python scripts/validate_studio_random.py` sends 23,600 random inputs through the Studio's own code and compares each answer with an independent reference. Record: [`validation/studio_random.json`](validation/studio_random.json). Seeds are fixed, so any case can be repeated. A short version runs with every test run. On 22 December 2026 the same script ran 1,001,070 cases with `--scale 44.1`: 1,001,067 agree, and the three that do not are explained in [`results/browser/random_million.json`](https://github.com/BurhanAbdullah/BioNuclei-OpenLab/blob/main/results/browser/random_million.json). That run found two TIFF faults, both now fixed.

| Checked | Cases | Reference |
|---|---|---|
| Shape and intensity per object | 400 images | scikit-image, NumPy |
| Connected components, filters, distance map, grey opening | 3,500 | SciPy |
| Texture | 500 | scikit-image |
| Welch, Mann-Whitney, Hedges' g | 1,500 | SciPy |
| TIFF read and written back, 4 compressions, 3 pixel types, both byte orders | 1,500 | tifffile |
| Damaged TIFFs | 3,000 | Opens at the declared size, or is refused with a reason |
| CSV cells | 1,000 | Python csv |
| Nearest distances, neighbours and gates | 2,000 | SciPy, NumPy |
| Regions, line profiles and image quality | 2,100 | NumPy, SciPy |
| Single-molecule fit and diffusion estimator | 1,600 | SciPy `least_squares`, NumPy |
| Ring around nuclei | 600 | scikit-image |
| Alignment and Fourier transform | 600 | Known shifts, NumPy, SciPy |
| Colocalisation | 1,000 | SciPy, scikit-image, NumPy |
| One or two populations | 300 | Known mixtures |
| Assistant requests | 4,000 | No crash, no upload that was not asked for, none in Agentic mode |

This shows that the arithmetic is right. It does not show that a measurement is valid on real cells. The record also holds accuracy on 1,330 drawn images and movies, which describes those images only.

## Filter cross-checks

The image filters are checked against scipy and scikit-image in `tests/test_studio_reference.py`: Gaussian filter and Laplacian of Gaussian at σ 0.8, 1.5 and 3, connected components, Otsu threshold, ball erosion, rolling-ball opening, square opening and every projection.

## Limitations

- 3-D foci detection uses LoG only. Nuclei are a 2-D mask applied at each spot's x and y. Tracking (nuclei and lysosomes) is Experimental and checked on synthetic data only.
- No deconvolution and no chromatic shift correction between channels.
- The simple threshold mask does not split touching nuclei.
- Accuracy on real microscopy data is not yet measured. A validation set with hand-annotated spots is needed for that.
- Large images are processed on the main thread, so the page pauses during long operations.
- Organelle modules: see the Organelles section and `docs/LIMITATIONS.md`.

## Privacy

Image Studio reads files with the browser File API and keeps pixels in memory in the tab. Closing the tab discards them. Nothing is sent to a server. Results leave the device only when you download them.

## Layout

The **Layout** button in the top bar arranges the workstation: the tool panel on the right or left of the image, its width (320 to 720 px), comfortable or compact spacing, a tool bar with names or icons only, and which tools are shown (Open is always shown). The tools are grouped as Processing, Analysis, Tracking and Visualisation. Choices are kept in this browser and contain no image data. **Save layout as a file** writes `bionuclei-layout.json`; **Load a layout file** applies one, so a lab can share a setup. Values in a loaded file are checked, and a file that is not a layout changes nothing.

