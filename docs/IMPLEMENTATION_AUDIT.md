# Implementation audit

Starting point for the Image Studio work (preprocessing, foci and puncta, morphology, chromatin, 3D).

| Item | Value |
|---|---|
| Starting commit | `c0583a6f429ab64e5d8a7f32f9e487f8648b7e75` (main, 2026-11-30) |
| Baseline Python tests | `pytest -q`: 243 passed, 1 skipped (Python 3, CPU) |
| Baseline JavaScript tests | None existed |
| Audit date | 2026-12-01 |

## What exists

**Frontend.** Static HTML, CSS and plain JavaScript in `docs/`, with no build step and no framework. GitHub Pages serves `docs/` through `.github/workflows/static.yml`. Local CSS and JS links carry content fingerprints (`scripts/stamp_assets.py`, checked by `tests/test_asset_fingerprints.py`).

**Lab.** `docs/bionuclei-app.html` with `assets/workstation.js`, `assets/bionuclei-analyzer.js`, `assets/bionuclei-progress.js`, `assets/experiment.js` and `assets/file-sniff.js`. Users start a guest or account session, upload one TIFF or ND2 image (or an experiment tray of up to 20), and the server runs the analysis. The browser decodes TIFF only for previews, using UTIF.js loaded from a CDN.

**Analysis server.** FastAPI (`webapp/community_app.py`, `webapp/community.py`) on Render Free (512 MiB, CPU). Uploads are content-sniffed (`src/bionuclei/file_types.py`), reduced to one 2-D plane by `src/bionuclei/input_recognition.py` (tifffile axes, ImageJ and OME metadata, brightfield and blank rejection), segmented by a Boundary U-Net (`src/bionuclei/inference.py`) with the seeded decoder (`src/bionuclei/decode.py`), measured with scikit-image `regionprops`, reviewed by eight evidence-bound specialists (`src/bionuclei/expert_agents.py`) and reported as HTML, JSON and PDF (`src/bionuclei/report.py`). Inference runs one job at a time behind a lock.

**Accounts and storage.** Guest tokens and optional Supabase accounts (`webapp/auth.py`). Uploads are deleted after processing and results expire after one hour. Local mode (`scripts/run_local.py`) keeps encrypted results on the user's own machine.

**Model evidence.** Released checkpoint `checkpoint-bbbc039-v1`. BBBC039 held-out test: Dice 0.970, AJI 0.873 (`decoder_comparison.yml`). Research workflows E3 to E7 and BioImagingMCP live in `.github/workflows` (35 workflows).

## Gap analysis against the brief

| Brief section | Present today | Gap |
|---|---|---|
| 2. Import and data model | Server reads TIFF, OME-TIFF, ImageJ hyperstacks and ND2 and records axes, pixel size and channel names. Browser reads only the first TIFF page for previews. | No browser image model with X, Y, Z, C, T, calibration, checksum and history. PNG and JPEG are refused on purpose (8-bit display images). OME-Zarr not supported. |
| 3. Preprocessing | None. The server picks one plane. | Channel split and merge, display intensity, crop, composite, background subtraction, projections and processing history are all missing. |
| 4. Foci and puncta | None. | Whole module missing. |
| 5. Morphology | Nuclear segmentation (Boundary U-Net), area, perimeter, circularity, eccentricity, solidity, intensity, centroid, bounding box. | Cell (whole-cell) segmentation, 3D morphology, tracking, manual correction, model selection interface. |
| 6. Chromatin domains | None. | Whole module missing. |
| 7. 3D viewer | None. | Whole module missing. |
| 8. Animation and recording | None. | Whole module missing. |
| 10. Exports | ZIP with masks, overlay, CSV, JSON, HTML and PDF reports, provenance. | Export of preprocessed images, channels, composites and projections. |
| 12. Tests | pytest for the Python package and server, Playwright scripts used ad hoc outside the repository. | No JavaScript unit tests and no browser tests in CI. |

## Constraints that shape the design

1. The analysis server has 512 MiB and one CPU. Heavy per-pixel preprocessing on it would compete with segmentation jobs.
2. GitHub Pages serves static files under the `/BioNuclei-OpenLab/` subpath (it was `/BioNuclei-DomainRobust/` before the December 2026 rename), so every asset path must be relative.
3. The brief asks that images stay on the user's device unless they opt in. Browser-side processing meets that by default.
4. There is no JavaScript build system. Adding one is not justified, so new code uses native ES modules that browsers and Node 22 both load directly.
