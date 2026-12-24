# Status

Baseline before Image Studio: commit `c0583a6`, 243 Python tests passed, 1 skipped, no JavaScript tests.

Image Studio is live at https://burhanabdullah.github.io/BioNuclei-OpenLab/bionuclei-studio.html. Every merge below was checked by comparing each live studio file byte for byte with the merge commit, and by all CI checks on main passing.

| PR | Adds | Merge commit |
|---|---|---|
| #197 | Import, preprocessing, foci and puncta (first version) | `eb1911a` |
| #198 | Preprocessing completion | `ffaa99b` |
| #199 | Foci and puncta completion | `2745070` |
| #200 | Morphology | `2faeb8e` |
| #201 | Chromatin | `e72581c` |
| #202 | 3-D view, animation and recording | `a06fa44` |

Checked on the live site in the owner's Chrome after the last merge, with synthetic images of known content: classical segmentation found 7 of 7 nuclei, foci counted 2 per nucleus as built, the trained model on the server found 7 of 7 nuclei in 12 s through the public site (one plane uploaded after consent, job deleted, consent cleared), chromatin found 2 domains per nucleus as built, and the 3-D view rendered a 96 x 80 x 9 stack with MP4, WebM and GIF recording available. No console errors. Render reports commit `a06fa44` and a healthy model checkpoint.

Test totals on main: `pytest` 299 passed, 1 skipped (`tests/test_mcp_server.py`: the MCP SDK is an optional dependency). That includes 69 Node tests run through `tests/test_studio_js.py`, 43 reference tests against scipy, scikit-image, tifffile and Pillow, and 11 browser tests in Chrome. No existing test was removed or loosened.

## Features

| Feature | Code implemented | Unit tests | Integration tests | Browser verified | Scientific validation | Status |
|---|---|---|---|---|---|---|
| TIFF, ImageJ and OME-TIFF import, XYZCT model, calibration, checksum, provenance | Yes (#197) | Node, reference vs tifffile | Yes | Chrome, owner's Chrome, live site | Not applicable | Tested |
| Channel merge, split, per-channel TIFF export | Yes (#197, #198) | Node | Browser export reopened in tifffile | Chrome | Not applicable | Tested |
| Display: min, max, gamma, brightness, contrast, opacity, histogram, reset, kept apart from data | Yes (#197, #198) | Node (round trip) | Browser (pixels unchanged after display edits) | Chrome | Not applicable | Tested |
| Crop: XY rectangle, Z and time ranges (3-D volume crop), calibration kept | Yes (#197, #198) | Node | Browser (exported pixels equal the source slice) | Chrome | Not applicable | Tested |
| Composite and figure PNG with calibrated scale bar | Yes (#197, #198) | Node (scale bar lengths) | Browser (4x size, scale bar) | Chrome | Not applicable | Tested |
| Background: rolling ball, ball erosion, square opening, local mean (Gaussian), preview, compare | Yes (#197, #198) | Node | Reference: equal to scikit-image and scipy | Chrome, owner's Chrome | Not applicable | Tested |
| Z projections: max, min, mean, sum over a Z range, per channel | Yes (#197) | Node | Reference: equal to numpy | Chrome | Not applicable | Tested |
| History, undo, redo, reset, provenance JSON | Yes (#197, #198) | Node | Browser | Chrome | Not applicable | Tested |
| Foci: LoG, DoG, threshold, adaptive, blob, watershed, 2-D | Yes (#197, #199) | Node, 14 synthetic scenarios | Reference filters and watershed vs scipy and scikit-image | Chrome | Synthetic, `docs/validation/foci_synthetic.json`; dose response on 20 real gamma-H2AX crops (`results/browser/real_data.json`) | Tested |
| Foci: 3-D LoG | Yes (#199) | Node (synthetic volume) | Reference 3-D filter vs scipy, browser exact voxels | Chrome | Synthetic only | Tested |
| Foci: per-nucleus counts, radial position, inspector, add, remove, reassign, exports | Yes (#197, #199) | Node | Browser (known counts, every export opened) | Chrome | Synthetic only | Tested |
| Real smFISH counting | No real data yet | | | | Pending: needs a real annotated smFISH TIFF | Blocked |
| Morphology: classical segmentation 2-D and 3-D, labelled not machine learning | Yes (#200) | Node | Browser (touching nuclei split) | Chrome | Synthetic only | Tested |
| Morphology: trained BioNuclei U-Net on the server, opt-in upload | Yes (#200) | Simulated server in browser test | Live server driven by the page code: 7 of 7 nuclei, job deleted | Chrome (server simulated), live server through relay | Synthetic only | Tested |
| Morphology: Cellpose, StarDist | Listed as not installed | | | | | Blocked (needs a Python and GPU backend) |
| Shape measurements, neighbours, 3-D volume | Yes (#200) | Node | Reference: equal to scikit-image regionprops and scipy | Chrome | Not applicable | Tested |
| Manual correction: delete, merge, split | Yes (#200) | Node | Browser (foci counts follow edits) | Chrome | Not applicable | Tested |
| Chromatin: domains, concentration index, texture, radial shells, spacing | Yes (#201) | Node, synthetic nuclei | Reference: GLCM equal to scikit-image | Chrome | Synthetic only | Tested |
| Chromatin: group comparison with replicates, save and load | Yes (#201) | Reference: statistics equal to scipy | Browser (2 x 2 design) | Chrome | Not applicable | Tested |
| 3-D view: ray-cast MIP, volume rendering, isosurface, slices, crop | Yes (#202) | Node | GPU MIP equals CPU projection on every pixel | Chrome (software GPU), owner's Chrome (Intel UHD 770, also exact) | Not applicable | Tested |
| Animation: rotation X, Y, Z, Z sweep, time, keyframes | Yes (#202) | Node (interpolation) | Browser | Chrome | Not applicable | Tested |
| Recording: MP4, WebM, GIF, screenshots, details JSON | Yes (#202) | Reference: GIF decodes exactly | MP4 and WebM decoded with ffprobe | Chrome | Not applicable | Tested |
| Layers panel, label painting, command finder, playback | Yes | Node (`paint.test.mjs`) | Browser | Chrome | Not applicable | Tested |
| Nucleus tracking: segmentation, linking, division candidates, lineage, exports | Yes | Node (`nuclei-track.test.mjs`) | Browser (known tracks, every export opened) | Chrome | Synthetic only, with failure cases (a real-movie check is withdrawn until the data owners allow it), `docs/validation/nuclei_tracking_synthetic.json` | Experimental |
| Live folder: track nuclei while acquisition software saves frames | Yes | Node (`live.test.mjs`) | Browser (half-written file, name order, live equals offline), movies written into a folder | Chrome | Not run beside a microscope | Experimental |
| Assistant in the page: plan, approval, run, summary | Yes | Node (`assistant.test.mjs`) | Browser (counts match the table, no request leaves the page) | Chrome | 47 of 48 requests written in advance planned right; 176,400 random requests never crashed or uploaded (`tests/js/assistant_requests.json`) | Tested |
| BioImagingMCP workflow through the local runtime | Yes | pytest | Real runtime, MCP server and model, `docs/validation/biomcp_workflow_e2e.json` | Chrome | One public image | Experimental |
| Firefox and Safari | | | | Not run: Playwright cannot download Firefox or WebKit in this environment | | Blocked |
| Heavy operations in a background worker | No | | | | | Not started |
| Saving and reopening a whole analysis session | Partly: chromatin comparisons and 3-D views save and load | | | | | In progress |

## Performance (Node 22, one thread, test machine)

| Operation | 512² | 1024² | 2048² |
|---|---|---|---|
| LoG detection | 0.26 s | 0.38 s | 1.6 s |
| Blob detection | 1.5 s | 2.4 s | 8.0 s |
| Adaptive threshold with watershed | 0.8 s | 2.6 s | 10.1 s |
| Rolling ball, radius 25 | 2.8 s | 11.6 s | 46.8 s |
| Local mean background, sigma 50 | 0.8 s | 3.8 s | 13.6 s |
| Classical segmentation | 0.3 s | 1.0 s | 4.9 s |
| Chromatin, z-score rule | 0.2 s | 0.5 s | 1.3 s |

3-D LoG: 3.9 s at 512 × 512 × 30. 3-D rendering: 0.3 to 0.5 ms per frame on an Intel UHD 770, 0.6 to 0.8 s per frame with software rendering.

## Needed from outside this repository

- Real smFISH and immunofluorescence chromatin TIFFs with hand annotations, to validate counting and domain analysis on real data.
- Cellpose or StarDist as optional CPU dependencies (M3), to offer and compare those models. No GPU is required by any plan.
- A machine where Playwright can install Firefox and WebKit, to run the browser tests there.

## Security, trust and first run (December 2026)

Merged on 7 December 2026 and checked live: #204, #210, #213, #214, #203, #209, #212, #211. Tests at main `a9dde84`: 321 Python passed, 1 skipped (optional MCP SDK), 15 browser tests passed, Node tests included.

| Feature | Code | Tests | Browser or live verified | Real-data evidence | Status |
|---|---|---|---|---|---|
| Studio XSS fix (escaped metadata) and CSP without inline script | Yes (#204) | Browser: hostile file, OME and JSON payloads | Live Studio: hostile OME channel name shown as text, no script ran, no console errors, only the site's own host contacted | Not applicable | Tested |
| Decompression-bomb, page and plane limits from the TIFF header | Yes (#204, #210) | 44 corrupted TIFFs, size, page and plane limits | Live: 0.9 MB file that decodes to a 400-megapixel plane refused with a plain message | Not applicable | Tested |
| Job queue caps (2 running, 8 waiting, 2 per user, HTTP 429) | Yes (#204) | Yes | Not load-tested live | Not applicable | Tested |
| Security headers on every API response | Yes (#210) | Yes | Live: HSTS, CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, no-store | Not applicable | Tested |
| Per-address rate limits behind Render's proxy | Yes (#210) | Yes | Live: refusals appear per client address | Not applicable | Tested |
| Signed result bundles, `bionuclei verify` | Yes (#213) | 8 tests | Inactive live until the signing key is set (D9) | Not applicable | Tested |
| `bionuclei doctor`, `demo`, hash-checked model download | Yes (#214) | 8 tests, demo on CPU with the released checkpoint | Live server end to end: 22 nuclei on the synthetic sample, same as local, bundle downloaded, job deleted (404 after) | Synthetic sample only | Tested |
| Supply-chain CI: pip-audit, CodeQL, gitleaks, dependency review, SHA-pinned actions | Yes (#211) | CI | pip-audit, CodeQL, gitleaks green. Dependency review waits for the Dependency graph setting (D3) | Not applicable | Tested |
| CI memory gate built like production (CPU PyTorch, one thread) | Yes (#204) | CI | Peak about 444 MB under the 480 MiB limit | Not applicable | Tested |
| Encryption of job results and upload names at rest (AES-256-GCM, key per job) | Yes (#230) | 6 tests, CI gate checks every stored file is ciphertext | Live at `d28d8a9`: job, results, preview and zip decrypt correctly, upload name restored, delete gives 404 | Not applicable | Tested |
| Heavy Studio operations in a Web Worker with Cancel | Yes (#226) | Node and browser tests, CSP enforced | Live: page answered within 6 ms during a long rolling ball, Cancel left history unchanged | Not applicable | Tested |
| Platform matrix: Linux, macOS, Windows with Python 3.10 to 3.12 | Yes (#225) | 9 CI jobs | Not applicable | Not applicable | Tested |
| CPU Docker image (CLI, checkpoint inside, offline) | Yes (#227) | CI: build, no CUDA packages, doctor, offline demo, Trivy scan | Not published to a registry | Synthetic sample only | Tested |

Main CI after the merges: every workflow green, including Live public agent E2E against Render at `a9dde84`. Two release-audit workflows (ECC parallel release audit, Permanent evidence package) fail with HTTP 404 when they look up an earlier artifact. They have failed on every run since 24 November 2026, before this batch, and are left for a separate fix.

| Whole-session save and reopen, verified pixel for pixel | Yes (#237) | 5 Node tests, browser test | Live browser suite passes | Not applicable | Tested |
| Dark theme on Studio, Lab and analysis pages | Yes (#238) | Browser test on 3 pages | Live: axe-core finds 0 contrast problems in either theme | Not applicable | Tested |
| Guided tour, Experimental labels and result-meaning notes | Yes (#239) | 2 browser tests, unique-id and aria checks on 34 pages | Live: axe-core WCAG A/AA 0 violations with tour and notes open | Not applicable | Tested |
| PyPI-ready package `bionuclei`, release workflow | Yes (#236) | Wheel install and demo in a clean environment | Not published (D10) | Not applicable | Tested |

Milestone progress (10 December 2026): M0, M1, M1b and M2 done, except publishing to PyPI (waits on decision D10) and ONNX or quantised CPU inference (needs a frozen-split accuracy comparison, moved to M3). M3 to M6 not started.

Studio workstation layout (16 December 2026, branch `premium-redesign`, not merged):

| Feature | In the branch | Automated test | Live | Real data | Status |
|---|---|---|---|---|---|
| One tool at a time, presets, Object and Project tabs, small map, image only | Yes | Browser tests | Not live | Not applicable | Tested |
| Phenotype gates | Yes | Checked against NumPy, browser test on the sample | Not live | No annotated classes | Experimental |
| Spatial statistics | Yes | Checked against SciPy, browser test on the sample | Not live | No reference data | Experimental |
| Single-molecule tracking | Yes | SciPy and NumPy on random inputs, movies drawn by separate code, browser test, one real recording of beads against trackpy and Stokes-Einstein | 17 Dec 2026 | Not checked on single molecules in cells | Experimental |
| Regions, line profiles, image quality | Yes | NumPy and SciPy on random inputs, browser tests | Not live | Arithmetic only | Tested |
| Align, colocalisation, kymograph | Yes | Known shifts, SciPy, scikit-image, NumPy, browser tests | Not live | Arithmetic only | Tested |
| Teach by painting | Yes | Compared with scikit-learn on 40 drawn images, browser test | Not live | 45 real images, strokes by a program: median Dice 0.92 | Experimental |
| Small network in the page (E11) | Yes | 50 held-out real images, equal to PyTorch to 0.0033, browser test | Not live | F1 0.87, classical 0.73 | Experimental |
| Ring around nuclei, pipeline | Yes | scikit-image on 600 random cases, browser test | Not live | Arithmetic only | Tested |
| Batch and two-group comparison | Yes | Browser test with six files and one broken file | Not live | Uses Experimental tools | Experimental |
| Batch by biological replicate (design, replicate means, tests on replicates, SuperPlot), several files at once | Yes | 100 synthetic images with known truth in Node; a folder of 100 TIFFs in Chrome | Not live | Statistics checked against SciPy; the tools it runs are Experimental | Tested (software) |
| Segmentation methods: 7 global and 4 local thresholds, 3 ways to split, cell territories | Yes | Matches scikit-image and SciPy on random images; scored on 50 real BBBC038 test images | Not live | `results/browser/segmentation_methods.json` | Tested |
| Assistant in the page (rules) | Yes | 4,000 random requests, unit and browser tests | Live (#296) | Not applicable | Tested |
| TIFF reading | Yes | 1,500 random files against tifffile, 3,000 damaged files | Not live | Not applicable | Tested |
