# 3-D plan (M0 audit)

Audit date: 6 December 2026, main at `a06fa44`. Updated 22 December 2026. No learned 3-D model has been trained yet. Nothing in this file is a result.

## Where E8 and E9 stand (22 December 2026)

| Piece | State |
|---|---|
| E8 protocol and BBBC050 split | Frozen on 16 December, before any result |
| E9 settings (`configs/3d/e9.json`) | Frozen on 22 December, before any BBBC050 volume was seen |
| Download with MD5 checks (`scripts/fetch_3d_data.py`) | Run on GitHub's runners on 22 December, MD5 matched |
| Model, targets, decoder, tiled prediction (`src/bionuclei/three_d/model.py`) | Written and tested on spheres drawn by code. 350,315 weights, small enough for a CPU |
| Training (`scripts/train_e9.py`) and scoring (`scripts/run_3d.py`) | Written. A dry run on a fake dataset in the BBBC050 layout passes; that checks the code, not the model |
| E8 baseline numbers | Done: test mean F1 0.533 (0.385 to 0.682), `results/3d/E8/` |
| E9 training and numbers | Done: test mean F1 0.929 (0.891 to 0.959), better than E8 by the frozen rule. Weak on crowded late volumes (F1 0.744). `docs/validation/3d/E9_RESULTS.md`, `results/3d/E9/` |


## What exists in 3-D today

| Capability | Where | How it works | Evidence | Status |
|---|---|---|---|---|
| Volume import (Z stacks, OME and ImageJ hyperstacks) | `docs/assets/studio/tiff.js`, `stack.js` | Reads every plane into typed arrays in the browser | Node tests, reference against tifffile | Tested |
| Classical 3-D segmentation | `morphology.js` `segment3d` | Gaussian smoothing, Otsu threshold over the volume, 26-connected labelling, minimum volume filter. Not machine learning | Node tests on synthetic volumes | Experimental (synthetic only) |
| 3-D object measurements: volume, surface, shape | `morphology.js` | Voxel counts, exposed-face surface, calibrated by Z spacing | Reference against scikit-image regionprops and scipy | Tested (the arithmetic, not biology) |
| 3-D foci detection | `foci3d.js` `detect3d` | 3-D Laplacian of Gaussian with anisotropic sigma | Node tests, reference 3-D filter against scipy | Experimental (synthetic only) |
| 3-D viewer | `viewer3d.js`, `volume.js`, `view3d-ui.js` | WebGL ray-cast MIP, volume rendering, isosurface, slices, crop, CPU fallback for checks | GPU MIP equals CPU projection on every pixel | Tested |
| Animation and recording | `view3d-ui.js`, `gif.js` | Rotation, Z sweep, keyframes, MP4, WebM, GIF | Decoded with ffprobe and a GIF decoder | Tested |
| Python 3-D inference | None | The CLI and server work on 2-D planes only | | Not started |

## What is missing

1. A public 3-D dataset with frozen, volume-level splits and download scripts with checksums (BBBC050 as source domain, NIS3D as target domain).
2. A frozen E8 protocol and baseline numbers: the Studio's classical method, StarDist 3-D and Cellpose 3-D on CPU.
3. A learned 3-D model that trains on a laptop CPU (E9), most likely a 2.5-D variant of the existing Boundary U-Net.
4. Domain-robustness experiments in 3-D (E10).
5. `bionuclei predict3d` with the same output bundle as 2-D, and loading its labels into the Studio viewer.

## Order of work and the CPU constraint

| Phase | Needs training | CPU cost estimate | Done when |
|---|---|---|---|
| 4.1 Data scripts and frozen splits | No | Download time only. NIS3D is one 3.3 GB zip on Zenodo. Corrected on 16 Dec 2026 from "about 12 GB". BBBC050 is 136 MB | Split files and a leakage test are committed |
| 4.2 Baselines (E8) | No | Inference only. To be measured, not assumed | E8 protocol frozen before any run, table retained |
| 4.3 Small model (E9) | Yes | Must fit overnight on 8 cores and 16 GB. If not, the plan says so and 4.2 is the 3-D offering | A finished run with logs and a checkpoint hash |
| 4.4 Robustness (E10) | Fine-tuning only | Decoder or last layers only | Pre-registered protocol, retained results |
| 4.5 `predict3d` | No | Tiled, bounded memory | Output bundle test and a deletion test |

Rules for every phase: splits by embryo or volume, never by slice or patch. No 2-D number is reused for 3-D. Every 3-D feature stays Experimental until E8 to E10 are retained.
