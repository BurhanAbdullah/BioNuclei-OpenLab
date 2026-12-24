# Commercial readiness audit (M0)

Audit date: 6 December 2026. Audited commit: `a06fa44` on main, plus the open security branch `fix/security-hardening` (PR #204). This is an honest inventory, not a sales document.

## What exists and works

| Area | What exists | Evidence |
|---|---|---|
| 2-D nuclear segmentation | Boundary U-Net, decoder, tiled CPU inference, CLI `predict` and `evaluate` | E1 to E7 retained CI artifacts, `docs/PROGRESS.md`, `docs/RELEASE_CHECKLIST.md` |
| Released checkpoint | `checkpoint-bbbc039-v1` GitHub release with SHA-256 check at load | `.github/workflows/tiled-checkpoint-validation.yml` |
| Hosted analysis | FastAPI community service on Render: guest sessions, upload, queued job, results, deletion | `webapp/community.py`, `tests/test_community*.py` |
| Image Studio | In-browser import (TIFF, ImageJ, OME-TIFF), preprocessing, foci, morphology, chromatin, 3-D view and recording. Images stay in the browser unless the user opts in to server segmentation | `STATUS.md`, 69 Node tests, 43 reference tests, browser tests |
| Encrypted storage module | AES-GCM store with per-file nonce and path-bound associated data for retained research copies and backups | `src/bionuclei/storage.py`, `docs/STORAGE_AND_BACKUP.md` |
| BioImagingMCP | MCP wrapper around stable functions | `biomcp/`, `docs/BIOMCP_DEPLOYMENT.md` |
| Tests | 299 passed and 1 skipped at the top of the merged stack, no GPU needed | `STATUS.md` |

## Validated on synthetic data only

These features work and are tested, but no real annotated data has been used to check them. They must stay labelled Experimental.

- Foci and puncta counting, 2-D and 3-D (`docs/validation/foci_synthetic.json`).
- Classical morphology segmentation and shape measurements in the Studio.
- Chromatin domains, texture and radial measures.
- The Studio's classical 3-D segmentation.

## Missing for a product that labs can adopt

| Gap | Milestone |
|---|---|
| Threat model, security headers beyond the Studio page, upload limits for pixels, voxels and pages, encryption of transient job files | M1 |
| Rate limits per IP, cost cap and alert for the hosted service | M1 |
| SECURITY.md, privacy policy, terms of use, research-use-only notice | M1 (drafts, need legal review) |
| Supply-chain checks in CI: pip-audit, npm audit, CodeQL, secret scanning, pinned actions, SBOM | M1 |
| Signed result bundles that users can verify | M1b |
| PyPI package, `bionuclei doctor`, `bionuclei demo`, a CPU Docker image, OS and Python test matrix | M2 |
| A sample image that ships with the package or downloads from a permanent location | M2 |
| Heavy Studio operations in Web Workers, cancel buttons | M2 |
| Real-data validation of foci, chromatin and morphology | M3, blocked on external data |
| Fair comparison against Cellpose, StarDist and InstanSeg on the frozen splits | M3 |
| Model card and data sheet | M3 |
| Any learned 3-D model | M4 |
| napari plugin, OME-Zarr, CTC export | M5 |
| Changelog, governance, contribution guide, code of conduct | M6 |

## Security findings

| Finding | Severity | Status |
|---|---|---|
| Studio channel names from OME metadata were inserted into the page without escaping, so a crafted TIFF could run script in the page (XSS) | High | Fixed in PR #204 with a test that proves the payload does not run |
| Studio page had no Content Security Policy | Medium | Fixed in PR #204 (CSP without inline script) |
| A small compressed TIFF could decode to gigabytes on the server (decompression bomb) | High | Fixed in PR #204: the header is checked before decoding |
| The server ran every job at once with no queue cap, so a few users could exhaust memory | Medium | Fixed in PR #204: two jobs run at a time, eight queued in total, two per user, HTTP 429 beyond that |
| Transient job results are stored unencrypted on the Render disk until they expire | Medium | Fixed: per-job AES-256-GCM encryption at rest (M1, December 2026) |
| The jobs database keeps the uploaded file name, which can contain personal or patient identifiers | Low to medium | Fixed: the name is encrypted with the job key |
| No per-IP rate limit on guest session creation | Medium | Open, M1 |
| GitHub Actions are pinned to version tags, not commit SHAs | Low | Open, M1 |
| `files.zip` in the repository root | None | Checked: it holds 8 site files (two logo PNGs, two logo SVGs, a favicon, an Apple touch icon, an `index.html` and `site.css`), 136 KB in total. No secrets. Added in commit `7fa2a23`. It duplicates site assets and can be removed in a normal commit. No history rewrite is needed |
| Secret-like files in history | None found | `git log --all` lists only `scripts/make_storage_secrets.py`, which generates secrets and contains none. A full gitleaks scan runs in M1 |
| Known vulnerable Python dependencies | None | `pip-audit` on 6 December 2026: no known vulnerabilities |

## Honest position

BioNuclei is a working research tool with a careful 2-D evidence chain and a useful in-browser Studio. It is not yet a product a lab can adopt without help: install needs a checkpoint download by hand, there is no sample data, the hosted service has no legal pages, and most Studio measurements are validated on synthetic data only. None of this needs a GPU to fix.
