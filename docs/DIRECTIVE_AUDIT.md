# Audit of the December 2026 master directive

The maintainer pasted a "Master development directive" on 13 December 2026: a full redesign of the site and Studio, plus new scientific features. This file maps every part of it to what the repository has today, and to the rules in `CLAUDE.md`, which take priority. It is the plan of record for that work.

Status words:

- **Done**: in the live site, with tests.
- **Experimental**: in the live site, validated on synthetic data only.
- **Partly**: some of it exists. The gap is named.
- **Missing**: not started.
- **Blocked**: cannot be done under the repository rules, or needs something only the maintainer can provide. The reason is given.

The directive refers to an uploaded file, "New Additions.docx". It was not attached to the session, so this audit does not use it. Please attach it if it adds requirements beyond the directive text.

## Rules that change what the directive asks for

| Directive asks | Repository rule | What we do instead |
|---|---|---|
| "Advanced GPU analysis", local and remote GPU modes, GPU model fine-tuning | Rule 6: CPU only. No feature, test, CI job, hosting plan or release step may require a GPU. Stop and ask before anything that costs money | The capability indicator shows "Browser", "BioNuclei server (CPU)" and "Not available in this configuration". GPU modes are listed as not available. A paid GPU backend is decision D11 |
| Cellpose, StarDist, CellSAM, micro-SAM | Rules 6 and 7: CPU only, licence checked first, optional dependencies preferred | Cellpose and StarDist run on CPU and could be optional server or local extras (M3). CellSAM and micro-SAM are impractical on CPU at interactive speed. All four stay "Not available" until installed and tested. Licences go in `LICENSES_AND_THIRD_PARTY.md` before any use |
| Fine-tuning models | Rule 6: never claim a training run that did not finish here | Not offered |
| Real microscopy images on every page | Rule 7: licence checked and recorded before use. Rule 4: nothing invented | Every image is downloaded, its licence verified on the source page and recorded in `docs/assets/library/ATTRIBUTION.md`. No AI-generated "microscopy" |
| AI research assistant that runs analyses | Rules 1, 4 and 5: no invented results, no image data sent anywhere without consent | A planner that maps a request to existing Studio steps, shows the plan and runs only after approval. It runs only real modules. Choosing a language model, and whether text may leave the browser, is decision D12 |
| Upload to a GPU service | Rule 5 and the existing consent flow | Uploads keep the existing per-run consent, stated destination, retention and delete control. Nothing new is uploaded silently |
| "See deeper. Measure precisely. Discover more." hero | Rule 1: no overstated claims | Allowed. The copy describes what the software does. No "best" or "state of the art" |

## Part II and III: imagery and site redesign

| Item | Status | Notes |
|---|---|---|
| Real microscopy image library with provenance | Partly | Only BBBC039 (CC0) is on the site today: `assets/showcase/` with `showcase.json`. BBBC, IDR and Zenodo are reachable from the build environment, so more can be added once each licence is checked |
| Galleries: original, overlay, boundaries, channels, before/after | Partly | The Results page shows BBBC039 raw, truth and prediction. No interactive comparison yet |
| Design system across all pages | Partly | `site.css` and `theme.css` are shared, with light and dark themes on the Studio, app and Lab pages. No written token set |
| Homepage redesign | Missing | Current homepage is functional, not the requested hero |
| Page-by-page redesign of about 35 pages | Missing | Phased, see the plan below |
| Research page separates published, internal, preliminary and proposed | Partly | It separates evidence levels. To be checked against the four labels |
| Results page shows only verified results | Done | Frozen E1 to E7 numbers, read-only under rule 2 |
| Datasets page with provenance and licence | Done | One page per dataset |
| Roadmap with implemented, experimental, planned, proposed | Partly | Needs the four labels made explicit |
| People: Burhan Abdullah, Project Lead | Done | |
| People: Dr Farhan Anjum, Subject Expert, GitHub link, separate from leadership | Done | Live on `team.html` in its own section. No credentials or affiliations added |
| Community registry and contributor discovery kept | Done | Unchanged |

## Part IV: Studio layout

| Item | Status | Notes |
|---|---|---|
| Top bar: name, image, save, undo/redo, status, export, settings | Partly | Undo, redo, save session, theme and status exist, spread over the page |
| Left tool panel | Partly | A workflow rail with 9 steps. It marks progress but does not switch tools |
| Central viewer: zoom, pan, channels, overlays, selection | Done | Zoom, pan, per-channel display, Z and T, segmentation, foci, chromatin and organelle overlays, click to inspect |
| Right inspector | Partly | Object inspector inside the morphology and foci cards, not a fixed panel |
| Bottom panel: metadata, history, logs, progress | Partly | Metadata and history exist as cards. Progress is a status line with Cancel |
| Collapsible panels, tabs, resizable panels | Missing | |

## Part V: scientific features

| Item | Status | Notes |
|---|---|---|
| Model adapter architecture with availability shown | Done | `models.js`: classical (browser), BioNuclei U-Net (server, CPU, opt-in upload), Cellpose and StarDist listed as not installed |
| Point and box prompts | Missing | Needs a promptable model (SAM family). Not practical on CPU at interactive speed |
| Manual correction, touching nuclei split | Done | Delete, merge, split, watershed |
| Batch processing | Partly | Lab batch on the server. Studio batch for the Organelles step. Not yet for the other steps |
| Model comparison on the same image | Missing | Classical vs U-Net comparison is possible to build now |
| Restoration: background, illumination | Done | Rolling ball, local mean and others (`ops.js`) |
| Denoising, deconvolution, axial restoration, registration, bleach correction | Missing | Classical versions (median and Gaussian denoise, Richardson-Lucy with a stated PSF, phase-correlation registration, exponential bleach fit) can run on CPU in the browser. Each needs a measurement-stability check before use in analysis |
| Foci: 2-D and 3-D, subpixel, per-nucleus counts | Experimental | Five detectors, 3-D LoG, assignment to nuclei |
| Foci: per-cell counts | Missing | Needs cell segmentation |
| Chromatin: domains, texture, radial, groups with replicates | Experimental | |
| Mitochondria: network, length, branching, fragmentation, classes (including donut), fission and fusion events, shape changes | Experimental | PRs #241 to #244, 2-D and 3-D and over time. Real-data protocol in `ORGANELLE_VALIDATION_PROTOCOL.md` |
| Lysosomes: count, size, morphology, speed, MSD, paths | Experimental | PRs #241 to #244. Hungarian linking with gap closing. Frame interval read from the file from PR #262 |
| Lysosome clustering and cell-level spatial analysis | Partly | Per-cell assignment from nuclei exists for Golgi. Lysosome clustering per cell is still missing |
| ER, Golgi, actin and microtubules | Experimental | PRs #241 to #244 |
| Proximity between organelles, labelled as proximity, not contact | Experimental | Every pair of switched-on modules. The page says closeness is not proof of a contact site |
| Cristae | Experimental | Works on EM (dark) or super-resolution (bright) images. Confocal and widefield images cannot resolve cristae, and the page says so |
| Z browsing, volume rendering, orthogonal views, time browsing | Done | 3-D viewer with slices, MIP, volume, isosurface, recording |
| Nucleus and cell tracking | Missing | Organelle tracking exists. Nucleus tracking by overlap of segmented nuclei is the next step |
| Tracking metrics: completeness, identity switches | Missing | Needs ground-truth tracks. Synthetic first, then a real annotated movie (for example a Cell Tracking Challenge dataset, licence to check) |
| Phenotyping: PCA, clustering, heatmaps, replicate-aware comparison | Missing | PCA and k-means run fine in the browser. UMAP needs a library (licence to check) |

## Parts VI to IX: assistant, QC, execution modes, charts

| Item | Status | Notes |
|---|---|---|
| Natural-language assistant | Missing | See the rules table. Decision D12 |
| Segmentation confidence and uncertainty | Partly | The U-Net path reports what the server returns. No calibrated uncertainty. M3 covers it |
| Saturation, SNR, focus, out-of-distribution warnings | Missing | Saturation and SNR are simple and can go in the Inspect step first. Focus by Laplacian variance. Out-of-distribution needs a reference set |
| QC report export | Missing | |
| Browser mode, local processing, no automatic upload | Done | |
| Consent, destination, retention, delete for uploads | Done | Existing server flow, AES-GCM encryption at rest |
| ONNX Runtime Web, WebGPU inference | Missing | A CPU (WASM) ONNX export of the U-Net could run in the browser. It must match the server output before release |
| Charts with units and n, PNG, SVG, CSV, JSON | Partly | CSV and JSON everywhere. Small SVG plots in the organelles step. No shared chart component or PNG and SVG export |

## Parts X to XII: experience, performance, security, validation

| Item | Status | Notes |
|---|---|---|
| Drag and drop, keyboard, reduced motion, tour, dark theme | Done | |
| Web Workers with Cancel | Done | |
| Large TIFF handling, tiling | Partly | Server tiles. Studio holds whole planes in memory |
| Security controls listed in Part XI | Done | Threat model, headers, CSP, upload limits, signature checks, rate limits, encryption at rest (M1). Kept as they are |
| Validation records per algorithm | Partly | `IMAGE_STUDIO.md` per module, `STATUS.md` table. Real annotated data is still the main gap |
| Cross-browser tests | Blocked | Playwright cannot install Firefox or WebKit in this build environment |

## Plan, as focused pull requests

1. Organelles: already merged in #241 to #244 (PR #260 was closed as a duplicate). Frame interval from file metadata: PR #262.
2. This audit, with decisions D11 and D12.
3. Studio workstation layout: top bar, tool rail that switches steps, fixed inspector, bottom panel with metadata, history and log. Collapsible. No feature removed.
4. Design tokens and homepage hero. Then the product pages, a few per PR.
5. Image library: real images from BBBC and IDR with licences verified and recorded, optimised to WebP, lazy-loaded, with a comparison slider.
6. Lysosome clustering per cell.
7. Image QC in the Inspect step: saturation, SNR, focus, with an exportable report.
8. Restoration: denoise, registration and bleach correction, each with a stability check.
9. Phenotyping: PCA, clustering, heatmap, replicate-aware comparison.
10. Nucleus tracking by overlap, with synthetic ground truth.
11. Assistant planner, after decision D12.
