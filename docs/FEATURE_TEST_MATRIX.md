# Feature test matrix (A to Z)

Every user-facing feature and the tests that cover it. "Local" runs in `pytest` on every pull request. "Live" runs against the published site and server after a merge. Last full run: 15 December 2026.

## A. Website

| Feature | Local tests | Live check |
|---|---|---|
| All pages load, one menu and footer, every link resolves | `test_site_chrome.py`, `scripts/check_website.py` | every page and linked file compared byte for byte with the repo |
| Asset fingerprints current | `test_asset_fingerprints.py` | same byte comparison |
| Accessibility (WCAG rules in axe) | axe on every page at 1440 and 390 px | axe on every live page |
| Mobile layout, no sideways scroll | overflow check at 1920, 1440, 1024, 768, 390 px | overflow check at 1280 and 390 px |
| Page security policy, no inline code | `test_page_security.py` | console scan for policy errors on every page |
| Required wording, results numbers, limitations | `test_bionuclei_web_surface.py`, `test_bionuclei_product_surface.py`, `test_microscope_integration_hub.py` | |
| Theme (wine and white) | `browser/test_theme.py`, `test_bionuclei_web_surface.py` | |
| Homepage slider and its one-time sweep | homepage screenshots | sweep values read in a live browser |
| Gallery, how-it-works recordings | `test_site_chrome.py` | byte comparison |

## B. Installable app

| Feature | Local tests | Live check |
|---|---|---|
| Manifest, icons, maskable icon, screenshots | `test_app_manifest.py` | manifest and icons served |
| Service worker current and safe | `test_app_manifest.py` | |
| Installs and precaches the Studio shell | `browser/test_app_offline.py` | installed in a live browser |
| Image Studio works with the network off | `browser/test_app_offline.py` | offline run in a live browser |
| Offline screen for pages not yet visited | `browser/test_app_offline.py` | |
| Query strings never stored | `browser/test_app_offline.py` | |

## C. Image Studio (runs in the browser)

| Feature | Local tests |
|---|---|
| Open TIFF and OME-TIFF, sample image, metadata, channels | `browser/test_studio_e2e.py`, `test_studio_reference.py`, Node tests in `tests/js` |
| Display, look-up tables, preprocessing | `browser/test_studio_e2e.py` |
| Nuclei (threshold), foci 2-D and 3-D, manual review | `browser/test_studio_e2e.py`, `tests/js/foci*.mjs` |
| Morphology, chromatin, group comparison | `browser/test_studio_e2e.py`, `tests/js/morphology.test.mjs`, `tests/js/chromatin.test.mjs` |
| Organelles: mitochondria, lysosomes, ER and Golgi, cytoskeleton | `browser/test_studio_organelles.py`, `test_organelle_reference.py`, `tests/js/*.test.mjs` |
| 3-D view, GPU projection equals CPU, animation and recording | `browser/test_studio_e2e.py` |
| Workstation layout, undo, status bar | `browser/test_studio_workstation.py` |
| Sessions, tour, Web Workers | `browser/test_studio_session.py`, `browser/test_studio_tour.py`, `browser/test_studio_workers.py` |
| Spatial calibration | `test_spatial_calibration.py` |
| No outside requests, trained-model use only after consent | `browser/test_studio_security.py`, `browser/test_studio_e2e.py` |

## D. Lab (runs on the server)

| Feature | Local tests | Live check |
|---|---|---|
| Guest session, upload, file type checks | `test_community_service.py`, `test_file_types.py`, `test_input_recognition.py` | live end-to-end workflow |
| Analysis, progress, results, downloads, delete | `test_community_service.py`, `test_community_progress.py`, `test_report.py` | live end-to-end workflow |
| Upload never stored in the browser | `test_bionuclei_web_surface.py` | |
| Limits, busy queue, upload gate | `test_community_limits.py`, `test_upload_gate.py`, `scripts/load_test_lab.py` | |
| CORS, encryption at rest, signed results | `test_community_cors.py`, `test_results_encryption.py`, `test_signing.py`, `test_secure_storage.py` | security headers read from the live server |
| Cleanup after failure, retention | `test_community_failure_cleanup.py` | |
| ND2 and TIFF decoding | `test_decode.py`, `test_inference.py` | |

## E. Server security

| Feature | Local tests | Live check |
|---|---|---|
| Security headers, rate limits, body size, upload gate | `test_security_hardening.py`, `test_upload_gate.py` | headers read from `/health` |
| Dependency vulnerabilities | `pip-audit` (SEC-014) | |

## F. Model and science

| Feature | Local tests |
|---|---|
| Inference, decoding, metrics, evaluation paths, splits | `test_inference.py`, `test_metrics.py`, `test_bbbc039_*`, `test_e6_*`, `test_s_biad634_pairing.py` |
| Released checkpoint loads safely | `test_weights_only_research_loaders.py`, `test_model.py` |

## G. BioImagingMCP

| Feature | Local tests |
|---|---|
| Server tools, path confinement, token on non-local hosts | `test_mcp_server.py`, `test_mcp_security.py` |
| CLI and registry | `test_biomcp_cli.py`, `test_biomcp_registry.py` |

## H. Local package

| Feature | Local tests |
|---|---|
| First run, `bionuclei predict`, local mode with its own API | `test_firstrun.py`, `test_run_local.py` |

## Capacity

| Scenario | Result | Source |
|---|---|---|
| 1000 users open the Lab at once | 3000 of 3000 requests answered | `COMPUTE_BUDGET.md` |
| 1000 simultaneous uploads | 8 accepted and completed, 992 told to retry, no failures | `COMPUTE_BUDGET.md` |
| App installs | Studio runs on each device, about 2 MB downloaded once per install | `DECISIONS_NEEDED.md` D13 |
