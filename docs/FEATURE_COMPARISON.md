# Feature comparison: Image Studio and other image-analysis software

Written 24 December 2026. This compares BioNuclei Image Studio (Studio 1.x at `bionuclei-studio.html` and Studio 2.0 at `bionuclei-studio2.html`) with ten other tools, feature by feature. It is a map of what exists, not a ranking. It does not say that any tool is better overall.

## How to read this

- **Studio** entries come only from this repository: `docs/IMAGE_STUDIO.md`, `STATUS.md`, `CHANGELOG.md`, `docs/LIMITATIONS.md`, `docs/REQUEST_CHECKLIST.md`, the tool bar in `docs/bionuclei-studio2.html` and the code in `docs/assets/studio/` and `docs/assets/studio2/`.
- Studio statuses are copied from the repository and never raised. Where `STATUS.md` says Tested but the repository rules (`CLAUDE.md`) or `docs/LIMITATIONS.md` say Experimental (foci, chromatin, morphology), this file uses **Experimental**. "Tested" mostly means the arithmetic matches SciPy or scikit-image. It does not mean the result is valid on real cells.
- **Y** = yes, **P** = partly, **N** = no (for Studio, checked in the code and docs).
- For other tools, every Y or P carries a source tag such as [F2]. Sources are listed at the end. **–** means *not found in the sources read for this file*. It is not proof that the tool lacks the feature. Many of these tools do much more than their product pages say, and a plugin may add it.
- Prices are given only as the vendor states them. "Not public" means no price is on the page read.
- Column short names: **nap** napari, **syG** syGlass, **Fiji** Fiji/ImageJ, **CP** CellProfiler, **Ima** Imaris, **ZEN** ZEISS arivis Pro and ZEN, **NIS** Nikon NIS-Elements, **QP** QuPath, **Icy** Icy, **C/S** Cellpose and StarDist (with their own GUIs and plugins).

## 1. Processing

| Feature | Studio | nap | syG | Fiji | CP | Ima | ZEN | NIS | QP | Icy | C/S |
|---|---|---|---|---|---|---|---|---|---|---|---|
| TIFF, ImageJ hyperstack, OME-TIFF read | Y, Tested | – | – | Y, Bio-Formats [F1] | – | – | Y [Z1] | – | Y, Bio-Formats [Q3] | – | P, TIFF stacks [P2] |
| Nikon ND2 read | P: modern v3, lossless; JPEG 2000, lossy, tiled refused. Checked on one real file | – | – | Y, Bio-Formats [F1] | – | – | Y [Z1] | – | Y, Bio-Formats [Q3] | – | – |
| Zeiss CZI read | P: uncompressed and zstd, tiles assembled, one scene; JPEG/JPEG XR refused | – | – | Y, Bio-Formats [F1] | – | Y, native [I1] | Y, native [Z1] | – | Y, Bio-Formats [Q3] | – | – |
| Leica LIF, Olympus OIB/OIR, Imaris IMS | P: LIF version 2, Tested on 4 real LAS X files; OIB/OIR and IMS no (save as OME-TIFF in Fiji) | – | – | Y, Bio-Formats [F1] | – | – | Y, LIF and IMS [Z1] | – | Y, Bio-Formats [Q3] | – | – |
| OME-Zarr | P: read 0.4 and 0.5 (not sharded), Tested; no write | P, Zarr arrays [N1] | – | – | – | – | – | – | Y, read and write since 0.6 [Q3] | – | – |
| Very large data (beyond memory, pyramids) | N: 512 MiB per file, 400 Mpx in all, BigTIFF refused | P, large 2-D split into tiles [N4] | Y, "very large data sets" [S1] | Y, BigStitcher to terabytes [F4] | – | – | Y [Z1] | – | Y, whole-slide images [Q1] | – | – |
| Channel files of one field merged by dye name | Y (no status stated; 8 browser tests, 58,456 random checks) | – | – | – | – | – | – | – | – | – | – |
| Crop XY, Z, time; keep channels; Z projection | Y, Tested | – | – | – | – | – | – | – | – | – | – |
| Background subtraction (rolling ball, opening, Gaussian) | Y, Tested against scikit-image and SciPy | – | – | – | – | – | – | – | – | – | – |
| Bright-field and DIC flat-field, invert, local contrast | Y, Tested (arithmetic only) | – | – | – | – | – | – | P, Convert.ai predicts a nuclear-like channel from DIC [K3] | – | – | – |
| Learned denoising | N | – | – | – | – | – | Y, Noise2Void, N2V2 [Z2] | Y, Denoise.ai, Enhance.ai [K3] | – | – | – |
| Deconvolution | N | – | – | Y, BigStitcher [F4] | – | Y, ClearView-GPU, sold separately [I1] | – | Y, 2-D and 3-D [K2]; Clarify.ai [K3] | – | – | – |
| Stitching tiles | P: CZI tiles placed by stored positions, no registration | – | – | Y, BigStitcher [F4] | – | Y, Imaris Stitcher, sold separately [I1] | – | Y, tiled and stitched images [K2] | – | – | – |
| Channel alignment, drift correction | P: whole-image shift only, Tested. No rotation, no drift correction over time | – | – | Y, multiview registration [F4] | – | Y, translational and rotational drift [I3] | – | – | – | – | – |
| Undo, redo, provenance with checksums | Y, Tested | – | – | – | – | P, Viewer shows applied workflows [I1] | – | – | – | – | – |

## 2. Analysis

| Feature | Studio | nap | syG | Fiji | CP | Ima | ZEN | NIS | QP | Icy | C/S |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Classical thresholds with watershed split | Y, Tested: 7 global, 4 local thresholds; distance, intensity or gradient watershed; scored on 50 real BBBC038 images | – | – | P, MorphoLibJ via TrackMate [F2] | Y, IdentifyPrimaryObjects [C2] | – | – | P, General Analysis [K2] | – | – | – |
| Cell territories (Voronoi, nearest edge) | Y, Tested (geometry, not cell outlines) | – | – | – | – | – | – | – | – | – | – |
| Ring around each nucleus (cytoplasm stand-in) | Y, Tested | – | – | – | – | – | – | – | – | – | – |
| Pixel classifier you train by painting | Y, Experimental (random forest, 19 features) | – | – | Y, Weka, ilastik [F2] | – | Y, Machine Learning Filter [I2] | Y, Intellesis [Z2] | Y, Segment.ai [K3] | Y, pixel classification [Q2] | – | – |
| Pretrained deep-learning nuclei model, on device | P: small U-Net in the page, Experimental, F1 0.867 on 50 real images | – | – | Y, StarDist, Cellpose, Cellpose-SAM in TrackMate [F3] | Y, RunCellpose, RunStarDist plugins [C3] | – | Y, Cellpose and ONNX models [Z1] | P, Segment.ai (trained by user) [K3] | Y, StarDist, InstanSeg [Q2] | – | Y, cpsam, StarDist pretrained [P1][P3] |
| Trained BioNuclei U-Net | P: on the server, one plane uploaded after consent. Tested | – | – | – | – | – | – | – | – | – | – |
| Cellpose or StarDist inside Studio | N (listed as not installed) | – | – | – | – | – | – | – | – | – | – |
| Train or fine-tune a deep model | N | – | – | – | – | – | Y, local or cloud [Z1] | Y, Segment.ai [K3] | – | – | Y, human-in-the-loop [P1]; StarDist training [P3] |
| 3-D segmentation | P: classical only, Experimental. The E9 3-D model is Python, not in Studio | – | Y, manual and automated [S3] | – | P, volumetric guide [C2] | Y, Surfaces [I1] | Y, 3-D ONNX models [Z1] | – | – | – | Y, 3-D [P1][P3] |
| Manual outline editing | Y, Tested (paint, erase, fill, merge, split, delete) | Y, annotate and edit [N1] | Y, corrections in VR [S1] | Y, TrackMate segmentation editor [F2] | – | – | – | – | – | – | Y, draw and edit masks [P1] |
| Foci and spots per nucleus | Y, Experimental: LoG, DoG, threshold, adaptive, blob, 3-D LoG; add, remove, reassign | – | P, cell counts [S4] | Y, LoG, DoG, Hessian, Spotiflow [F3] | – | Y, spot detection [I1] | – | – | – | Y, spot detection [Y1] | – |
| Chromatin domains, texture, radial shells | Y, Experimental: three domain rules, GLCM, 5 shells, Clark-Evans | – | – | – | P, MeasureTexture, MeasureObjectIntensityDistribution [C2] | – | – | – | – | – | – |
| Colocalisation (Pearson, Manders, Costes, ICQ) | Y, Tested (arithmetic) | – | – | – | Y, MeasureColocalization [C2] | Y [I1] | – | – | – | – | – |
| Shape and intensity per object | Y, equal to scikit-image regionprops; Experimental per repo rules | – | Y, measurements [S3] | P, area and circularity in TrackMate [F2] | Y, measurement modules [C2] | Y, statistics [I3] | – | – | Y, measurements [Q2] | – | – |
| Object classification | Y: two gates, or a random forest trained on marked nuclei, Experimental | – | – | – | Y, CellProfiler Analyst [C1] | – | Y, Intellesis Classification [Z2] | – | Y, cell classification [Q2] | – | – |
| Spatial statistics | P: nearest distance, neighbours, Clark-Evans, class mixing; Ripley's K and L with edge correction, envelope and global test; per-image clustering compared across replicates in Batch. Experimental | – | – | – | – | – | – | – | – | – | – |
| Organelles (mitochondria, ER, Golgi, cytoskeleton, lysosomes, cristae) | Y, Experimental, synthetic checks only | – | – | – | – | P, filaments and spines [I2] | P, neuron and spine tracing [Z1] | – | – | – | – |
| Multiplexed panels | P: up to 4 channels measured per nucleus | – | – | – | – | – | – | – | Y [Q2] | – | – |
| Batch of many images | Y, Experimental pipeline; up to 4 workers on the device; 100 images in 13.4 s on a 24-core computer | – | – | – | Y, "even millions" [C1] | Y, batch Workflows [I2] | Y, one click, multiwell batch [Z1] | P, JOBS for acquisition [K2] | – | Y, Protocols [Y1] | – |
| Biological replicates, replicate-level tests, SuperPlots | Y, Tested (software): Welch, paired t, ANOVA, Holm, Hedges' g | – | – | – | – | P, Vantage plots compare groups [I2] | – | – | – | – | – |

## 3. Tracking

| Feature | Studio | nap | syG | Fiji | CP | Ima | ZEN | NIS | QP | Icy | C/S |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Nucleus or cell tracking, 2-D | Y, Experimental, synthetic movies only | P, Tracks layer (display) [N2] | – | Y, TrackMate [F2] | Y, TrackObjects [C2] | Y [I3] | Y [Z1] | Y [K2] | – | Y [Y1] | – |
| Tracking in 3-D | P: lysosomes in 3-D (Experimental); nuclei on one plane only | – | – | Y [F2] | – | Y, 3-D and 4-D [I3] | Y [Z1] | Y [K2] | – | Y, Tracking 3D [Y1] | – |
| Divisions and lineage | P: division candidates from size and position, Experimental | – | – | Y, TrackScheme [F2] | – | Y, lineage algorithm [I3] | Y, division [Z1] | – | – | – | – |
| Edit tracks by hand | Y, Experimental: split, join, mark or clear a division, delete, undo; recorded in the export (28 Dec 2026) | – | – | Y, since v8 [F2] | – | Y, connect and disconnect [I3] | Y, proofread in VR [Z1] | – | – | – | – |
| Single-particle tracking, MSD, diffusion | Y, Experimental: one real bead recording (0.39 µm²/s vs trackpy 0.41, Stokes-Einstein 0.43 to 0.49); 2-D only | – | – | Y, diffusion characteristics [F2] | – | P, speed and acceleration [I3] | – | – | – | P, multiple hypothesis tracking [Y1] | – |
| Lysosome motion (speed, MSD, alpha, motion class) | Y, Experimental | – | – | – | – | – | – | – | – | – | – |
| Learned detectors for tracking | P: small network for nuclei only | – | – | Y, Cellpose, StarDist, YOLO [F3] | – | – | – | – | – | – | – |
| Live acquisition | P: follows a folder of saved TIFFs, Experimental; never controls a microscope | – | – | – | – | – | P, Guided Acquisition [Z2] | Y, automated acquisition, JOBS [K1][K2] | – | – | – |
| Cell Tracking Challenge export | Y (with Experimental tracking) | – | – | – | – | – | – | – | – | – | – |

## 4. Visualisation

| Feature | Studio | nap | syG | Fiji | CP | Ima | ZEN | NIS | QP | Icy | C/S |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Multichannel 2-D viewer, n-D sliders | Y, Tested | Y [N1] | Y, 2-D to 4-D slicing [S4] | – | – | – | – | – | Y [Q1] | – | – |
| 3-D volume rendering | Y, Tested: WebGL 2 MIP, volume, isosurface, slices; above 64 Mi voxels per channel downsampled | Y [N1] | Y [S1] | Y, 3D Viewer [F1] | – | Y [I1] | Y, GPU 3-D engine [Z1] | P, volume view [K2] | – | Y, VTK [Y1] | – |
| Surface meshes | N | Y, Surface layer [N2] | – | – | – | Y, Surfaces [I1] | Y [Z1] | – | – | – | – |
| Virtual reality | N | – | Y [S1][S2] | – | – | P, VR viewer for showcase data [I4] | Y, VR toolkit [Z1] | – | – | – | – |
| Layers with colour, range, opacity | Y, Tested | Y, 7 layer types [N2] | – | – | – | – | – | – | – | – | – |
| Movies: rotation, keyframes, MP4, WebM, GIF | Y, Tested | – | P, video notes [S5] | – | – | Y, key frame animations [I2] | – | – | – | – | – |
| Figure PNG with calibrated scale bar | Y, Tested | – | – | P, SVG and PDF plots [F2] | – | – | – | – | – | – | – |
| Layout customisation | Y (browser-tested, no status stated): panel side and width, density, tools shown, save and share as a file | – | – | – | – | – | – | – | – | – | – |
| Built-in tutorials | Y, guided tour, Tested | – | – | – | – | Y, Training Hub [I1] | – | – | – | – | – |

## 5. Automation and AI

| Feature | Studio | nap | syG | Fiji | CP | Ima | ZEN | NIS | QP | Icy | C/S |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Assistant that plans steps from a request | Y in 2.0 only, Tested: fixed English word rules, no language model; 47 of 48 written requests planned right. N in 1.x | – | – | – | – | – | – | – | – | – | – |
| Agent that runs steps and corrects one setting | Y in 2.0, Tested (fixed rules, logs each decision) | P, LLM control via MCP [N5][N6] | – | – | – | – | – | – | – | – | – |
| Language model | P: optional local Ollama model through the local runtime, Experimental; it widens wording, not tools | Y, any MCP client such as Claude [N5][N6] | – | – | – | – | – | – | – | – | – |
| MCP server | P: BioImagingMCP through the local runtime, Experimental, 6 tools; cannot count foci, chromatin or track | Y, napari-mcp, bioimage-agent [N5][N6] | – | – | – | – | – | – | – | – | – |
| Scripting or macros | N: no script language. Session replay and the fixed Batch pipeline only | Y, Python [N1] | Y, Python API [S2] | Y, 11 languages incl. ImageJ Macro, Python [F1] | P, pipelines of modules [C1] | – | – | – | Y, scripting [Q1] | Y, JavaScript and Python [Y1] | Y, Python [P2] |
| Plugins | N | Y, npe2 [N4] | – | Y, update sites [F1] | Y [C3] | – | – | – | Y, extensions [Q2] | Y [Y1] | Y, plugins for napari, Fiji, QuPath, Icy [P3] |
| Visual workflow builder | P: Batch pipeline in fixed order | – | – | – | Y, module pipelines [C1] | Y, Workflows [I2] | Y, pipelines without code [Z1] | Y, JOBS [K2] | – | Y, Protocols [Y1] | – |
| Voice commands | N | – | Y [S2] | – | – | – | – | – | – | – | – |

## 6. Platform

| Feature | Studio | nap | syG | Fiji | CP | Ima | ZEN | NIS | QP | Icy | C/S |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Install | None: a web page. Can be installed as an app with offline copies and Check for updates (Chrome only tested) | pip, conda or installers [N3] | Steam [S1] | Download with JDK [F1] | – | – | 30-day trial [Z1] | – | Installers [Q1] | Java [Y1] | pip [P2] |
| Runs in a web browser | Y | – | – | P, ImageJ.JS is a web version [F5] | – | – | – | – | – | – | – |
| Works offline | Y once cached | Y, local install [N3] | – | Y, local install [F1] | – | – | – | – | Y, local install [Q1] | Y, local install [Y1] | Y, local install [P2] |
| Images stay on the device | Y, browser test checks every run; the trained-model option uploads one plane only after consent | Y, local [N3] | – | Y, local [F1] | – | – | P, cloud training offered [Z1] | – | Y, local [Q1] | Y, local [Y1] | Y, local [P2] |
| Needs a GPU | No for analysis. 3-D view uses WebGL; works with software rendering, slowly | P, uses GPU tiles [N4] | Y, GTX 980 minimum [S1] | – | – | P, GPU deconvolution [I1] | Y, GPU 3-D engine [Z1] | – | P, optional GPU support [Q2] | – | P, GPU much faster for training [P1][P3] |
| Operating systems | Any with Chrome or Edge; live folder needs desktop Chrome or Edge; Firefox and Safari not tested | Windows, macOS, Linux [N3] | Windows [S1] | Windows, macOS, Linux [F1] | – | – | – | – | Windows, macOS, Linux [Q1] | Windows, macOS, Linux [Y1] | – |
| Cost as stated | No charge; MIT licence (`LICENSE`) | BSD 3-Clause [N3] | Free to play on Steam [S1]; other tiers not public | Open source, GPL [F1] | Free, open source [C1] | Not public, "Request Pricing"; free Viewer [I1] | Not public [Z1] | LE free; others not public [K1][K3] | GPL [Q1] | Open source [Y1] | StarDist BSD-3 [P3]; Cellpose licence stated inconsistently, models trained on CC-BY-NC data [P2] |
| Clinical use | No, research only | – | – | – | – | – | – | – | No [Q1] | – | – |

## 7. Interoperability

| Feature | Studio | nap | syG | Fiji | CP | Ima | ZEN | NIS | QP | Icy | C/S |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Write OME-TIFF | Y, Tested: uncompressed, one resolution, up to 4 GiB; also ImageJ TIFF | – | – | – | – | – | – | – | – | – | – |
| Read or write OME-Zarr | P: read, Tested [this repo] | P [N1] | – | – | – | – | – | – | Y [Q3] | – | – |
| Label images to and from Fiji, napari, Cellpose | Y: reads label TIFF or masks from Cellpose, StarDist, ImageJ; writes 16-bit label TIFF | Y, Labels layer [N2] | – | Y, label image detector [F3] | – | – | – | – | – | – | Y [P1] |
| Native plugin for napari or Fiji | N | – | – | – | – | – | – | – | – | – | Y [P3] |
| Tracking exchange | CTC text, CSV, JSON | – | – | GEFF, XML, MATLAB, Python [F2] | – | – | – | – | – | – | – |
| Tables | CSV and JSON with every setting | – | – | – | Spreadsheet, database [C1][C2] | – | – | Excel, MATLAB [K2] | Measurement export [Q2] | – | – |

## Gaps for Studio

Ranked by value to a cell-biology lab doing nuclei, foci, chromatin, tracking and replicate statistics. Each line says what building it would take in a CPU-only browser app.

1. **Real annotated data for foci, chromatin and tracking.** Every one of these is Experimental because no hand-annotated real set exists here. Not a code task: needs data with an open licence and annotations (see D16, D17 in `docs/DECISIONS_NEEDED.md`).
2. **A general pretrained nuclei model on the device (StarDist-type).** Fiji, QuPath, CellProfiler and arivis offer one. StarDist's code is BSD-3; a 2-D model exported to ONNX could run in a Web Worker on CPU. *Feasible in browser*, after a licence check of each model's weights and a fair comparison on held-out data. Cellpose-SAM is large and its models are trained on CC-BY-NC data: *needs local runtime* and a licence decision.
3. ~~**Track editing and a lineage view.**~~ Built on 28 December 2026: split, join, mark or clear a division, delete and undo in the Tracking panel, with every correction in the exported record. Studio already had a lineage view. Not yet: editing by clicking on the image, or adding a point the tracker missed.
4. **Drift correction and rigid or affine registration over time.** Studio has a whole-image shift only. Phase correlation already exists in the code. *Feasible in browser*.
5. **Nuclei tracking and segmentation in 3-D with a learned model.** E9 exists in Python only. *Needs local runtime* now; a small ONNX export could be *feasible in browser* on CPU for small stacks, after its own benchmark (never reuse 2-D numbers).
6. **OME-TIFF write, LIF read (28 December 2026) and OME-Zarr read (29 December 2026) built.** **More formats: LIF, OIB/OIR, BigTIFF, OME-Zarr read and write, OME-TIFF write.** *Feasible in browser* for LIF, BigTIFF, OME-TIFF write and OME-Zarr. JPEG 2000 ND2 and JPEG XR CZI need a WebAssembly decoder with a compatible licence.
7. **Images larger than 512 MiB.** Chunked, lazy reading (OME-Zarr, tiled TIFF) would let Studio view and analyse by tile. *Feasible in browser* for viewing and tiled 2-D analysis; multi-terabyte light-sheet data is *not feasible* in a browser tab.
8. **Built 28 December 2026 (Classify by example, Phenotype panel).** **Object classifier trained on examples.** Studio has a random forest for pixels; reuse it on per-nucleus measurements, as in CellProfiler Analyst and QuPath. *Feasible in browser*.
9. **Scripting API and plugins.** A documented JavaScript API and a sandboxed plugin format, as Fiji, napari, Icy and QuPath have. *Feasible in browser*, but needs a security review because the page's CSP forbids inline script and plugins would run code.
10. **Language-model assistant.** Studio's assistant uses fixed rules. A local model through the runtime is wired but Experimental and cannot reach foci, chromatin or tracking. Widening the runtime's tools is *needs local runtime*. A hosted model would cost money (maintainer's decision). An in-browser model on CPU is slow and large.
11. **Deconvolution.** Richardson-Lucy with a measured or theoretical PSF. *Feasible in browser* on CPU for small 3-D stacks, slow for large ones.
12. **Stitching with registration.** For 2-D tiles from any format. *Feasible in browser*.
13. **Learned denoising (Noise2Void type).** Inference of a small model is *feasible in browser*; training is *needs local runtime*.
14. **Built 29 December 2026: Ripley's K and L with edge correction, and replicate-level comparison of per-image clustering in Batch.** **Spatial statistics with edge correction and replicate-level tests.** Ripley's K or L with edge correction, compared across replicates. *Feasible in browser*.
15. **Surface meshes and 3-D measurements by clicking.** Marching cubes and mesh export. *Feasible in browser*.
16. **Firefox and Safari testing.** *Needs a test machine* where Playwright can install them.
17. **Virtual reality.** WebXR could show the existing volume renderer in a headset. *Feasible in browser* but needs a headset to test, and adds little for 2-D nuclei and foci work.
18. **The Lab server measures one channel per job.** Measuring all channels per nucleus *needs a server change*; larger uploads need paid hosting (maintainer's decision).

## Sources

All pages read on 24 December 2026 unless the fetch tool reported a stored copy from earlier in December 2026 or from October 2026.

- [N1] napari home: https://napari.org/stable/
- [N2] napari layer types: https://napari.org/stable/howtos/layers/index.html
- [N3] napari installation (0.10.1, Python 3.11 to 3.14, BSD 3-Clause installers): https://napari.org/stable/getting_started/installation.html
- [N4] napari 0.7.0 release notes (mirror of the napari docs): https://melissawm.github.io/napari.github.io/dev/release/index.html
- [N5] napari-mcp (Royer lab): https://royerlab.github.io/napari-mcp
- [N6] BioImage-Agent, napari over MCP (LLNL): https://github.com/llnl/bioimage-agent
- [S1] syGlass on Steam: https://store.steampowered.com/app/1560420
- [S2] syGlass home: https://www.syglass.io/
- [S3] University of Edinburgh light microscopy core, syGlass: https://biology.ed.ac.uk/drp/light-microscopy-core/imaging-software/syglass
- [S4] University of Utah cores, syGlass: https://cores.utah.edu/?p=9378
- [S5] NIH SEED, IstoVisio (syGlass): https://seed.nih.gov/portfolio/stories/IstoVisio
- [F1] Fiji: https://imagej.net/software/fiji/
- [F2] TrackMate: https://imagej.net/plugins/trackmate/
- [F3] TrackMate detectors: https://imagej.net/plugins/trackmate/detectors/
- [F4] BigStitcher: https://imagej.net/plugins/bigstitcher/
- [F5] ImageJ.JS: https://ij.imjoy.io/
- [C1] CellProfiler: https://cellprofiler.org/
- [C2] CellProfiler 4.2.8 manual: https://cellprofiler-manual.s3.amazonaws.com/CellProfiler-4.2.8/index.html
- [C3] RunCellpose and RunStarDist in CellProfiler (Broad Institute blog): https://carpenter-singh-lab.broadinstitute.org/blog/leveraging-advanced-segmentation-models-cellprofiler-runcellpose-and-runstardist
- [I1] Imaris 11.1: https://imaris.oxinst.com/newrelease
- [I2] Imaris 11.0 release notes: https://imaris.oxinst.com/support/imaris-release-notes/11-0-0
- [I3] Imaris for Tracking: https://imaris.oxinst.com/archive/imaris-for-tracking
- [I4] Imaris VR viewer: https://imaris.oxinst.jp/campaigns/imaris-vr
- [Z1] ZEISS arivis Pro: https://www.zeiss.com/microscopy/en/products/software/arivis-pro.html
- [Z2] ZEISS ZEN AI Toolkit: https://www.zeiss.com/zen-ai-toolkit
- [K1] Nikon NIS-Elements packages: https://www.microscope.healthcare.nikon.com/products/software/nis-elements
- [K2] NIS-Elements Advanced Research: https://www.microscope.healthcare.nikon.com/products/software/nis-elements/nis-elements-advanced-research
- [K3] NIS.ai: https://www.microscope.healthcare.nikon.com/nis-ai
- [Q1] QuPath home (0.7.1): https://qupath.github.io/
- [Q2] QuPath documentation: https://qupath.readthedocs.io/en/stable/
- [Q3] QuPath supported formats: https://qupath.readthedocs.io/en/stable/docs/intro/formats.html
- [Y1] Icy: https://icy.bioimageanalysis.org/
- [P1] Cellpose GUI documentation (4.2.1): https://cellpose.readthedocs.io/en/latest/gui.html
- [P2] Cellpose repository: https://github.com/mouseland/cellpose
- [P3] StarDist repository: https://github.com/stardist/stardist

## Limits of this comparison

- Product pages describe only part of each product. A "–" is a gap in the sources read, not in the product. Fiji, napari and Icy in particular gain features through plugins that no single page lists.
- Vendor feature claims were not tested here. Studio's own entries are backed by the tests and records named in the repository.
- Nothing here is a benchmark. The only head-to-head accuracy result in this repository is E14 (E9 against Cellpose 3 on one 3-D dataset, `docs/validation/3d/E14_RESULTS.md`).
