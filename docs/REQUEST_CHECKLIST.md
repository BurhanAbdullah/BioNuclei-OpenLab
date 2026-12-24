# Request checklist

Every request the maintainer made from 16 to 24 December 2026, with what exists and where the proof is.
**Done** means implemented, tested and on the live site unless it says otherwise. Statuses follow the
repository rules: Experimental, Tested, Validated. Last checked 24 December 2026.

## Lab requests (23 and 24 December)

| Request | State | Evidence |
|---|---|---|
| Foci counting | Done, Experimental (validated on synthetic data only) | Studio Foci panel; `tests/browser/test_studio_late_panels.py`; live: 6 of 6 planted spots found on FITC inside DAPI nuclei, 24 Dec |
| Chromatin domain counting | Done, Experimental (synthetic data only) | Studio Chromatin panel and Batch step; `tests/js/replicates.test.mjs` (domains 96.6 % exact on 100 synthetic images) |
| Segmentation with all methods (watershed, Voronoi and others) | Done, Tested | 11 thresholds × 4 splits (none, distance watershed, intensity watershed, gradient watershed) and two territory methods (nearest, Voronoi) in `segment-methods.js`; 25 tests against scikit-image and SciPy; scored on real BBBC039 images in `results/browser/segmentation_methods.json` |
| Automation of biological replicates on 100 images, tested | Done, Tested | Batch with condition, replicate, image design; SuperPlots and replicate-level statistics; `tests/browser/test_studio_replicates.py` (100 TIFFs); live: 100 images in 13.4 s on 4 workers |
| Use the device to image 100 images | Done | Batch runs up to 4 workers on the device's cores, in the browser; nothing uploaded |
| Channel option takes all four channels (DAPI, FITC, TRITC, Cy5) | Done in Studio, Tested. Partly in the Lab | Studio opens a field's channel files as one 4-channel image named by dye; every panel lists all four; Batch measures every channel in every nucleus. `tests/browser/test_studio_channels.py` (8 tests, 10 repeated runs, 80 of 80 passed). The Lab (analysis server) still analyses one chosen channel per job: see "Not done" |
| DIC and bright-field adjustment | Done, Tested (arithmetic); outlining from bright-field not validated | Process, Bright-field and DIC: flat-field (Gaussian or surface), invert, local contrast; live: lamp gradient 1.95× → 1.02× |
| Lab: image uploaded but not analysed | Fixed | The Lab only previewed, manual mode opened an empty ImageJ.JS, and files over 25 MB were refused by the server without explanation. Now: a clear size message and "Analyse in Studio on this device". `tests/browser/test_lab_report_fixes.py` |
| Assistant and agent not working; tracking and single-molecule tracking not working | Fixed for the cause found | On a time-lapse all four ran (checked with the page's security policy enforced). On a single image or a Z-saved time-lapse they silently did nothing; they now explain and offer a one-click fix. `tests/browser/test_lab_report_fixes.py` |
| Studio 2.0 tools sorted into Processing, Analysis, Tracking, Visualisation | Done | Tool bar on both Studio pages; `tests/test_studio_tool_groups.py` |
| Layout customisation | Done | Layout button: panel side and width, density, tool bar, tools shown, saved or shared as a file. `tests/browser/test_studio_layout.py` |
| Check for updates, so users always get updates | Done (22 Dec) | App start page and each Studio's top bar; `docs/app-versions.json` is rebuilt on every release; `tests/browser/test_app_updates.py` |
| Check everything thousands of times | Done for the new code | `results/browser/channels_stress.json`: 58,456 random checks against SciPy and NumPy, 0 failed. It found one fault first (a field left with one file was measured as an image of its own), now fixed. Earlier: `results/browser/random_million.json`, 1,001,070 cases |

## Maintenance requests (24 December)

| Request | State | Evidence |
|---|---|---|
| Build-tool updates #302, #303, #304 | Done | Applied in #318 with SHAs checked against release tags; Dependabot PRs closed |
| BioMCP like PowerMCP | Paused by the maintainer | In-repo package renamed to BioImagingMCP in #319 (green, not merged). The separate BioMCP repository is not yet assessed or renamed |
| Review the November server PRs | Not done | Their own tests were run against today's code; grouped by theme, see "Not done" |
| Research and provenance PRs | Not done | They touch frozen evaluation; maintainer's decision |
| D16 (Cell Tracking Challenge permission), D17 (tracking data licence) | Not done: emails not drafted | `docs/DECISIONS_NEEDED.md` |

## Earlier requests (16 to 22 December)

| Request | State | Evidence |
|---|---|---|
| Studio 2.0 | Done | 16 Dec changelog; browser suite on both Studio pages |
| Check for updates on the website and in the Lab | Done | 22 Dec changelog, `docs/app-versions.json` |
| Live microscope plugin | Done as live folder tracking | 22 Dec changelog. It reads a folder the microscope writes to; it does not control a microscope |
| Real data instead of illustrations | Done | 17 and 21 Dec changelog |
| One million tests | Done | `results/browser/random_million.json` |
| 3-D model (E9) and comparison with Cellpose (E14) | Done, Experimental | `docs/validation/3d/E9_RESULTS.md`, `E14_RESULTS.md` |
| Adaptive GNN tracker (E12) | Done, negative result | `docs/validation/tracking/E12_*`: not better than the current tracker, reported as such |
| V2 website | Built, not promoted | `docs/v2`. Waiting for the maintainer's explicit approval, as instructed |
| "State of the art", "10/10", "nobody has done this" | Not claimed | The repository rules forbid these words without a retained benchmark. E9 against Cellpose 3 on one dataset is the only head-to-head result |
| Publishable, ready for wide use | Partly | Results, limits and negative results are recorded; no paper draft, no independent users yet |

## Not done, and what it needs

- **Lab: all channels per nucleus.** The analysis server converts one ND2 or TIFF channel per job and measures that. Measuring all four needs a server change: outline nuclei on the nuclear channel, then measure every channel inside them.
- **November server PRs** (#126 to #188): live health checks (#133, #145, #163), retention on /health (#141, #170), upload memory (#160, #161), and five others. Each needs its code reviewed against today's server.
- **BioMCP**: assess and rename the separate repository; merge #319. Paused.
- **D16, D17 emails**; **Pillow advisory (D15)**: no fixed release yet.
