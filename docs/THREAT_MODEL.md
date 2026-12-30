# Threat model

Scope: the static site and Image Studio on GitHub Pages, the analysis API on Render (`webapp/`), the Python package and CLI, the released checkpoint, and the GitHub repository with its CI. Written 6 December 2026. Each threat lists its control and where the control is tested. "Open" means no control exists yet.

## Assets

User images and results, the released checkpoint and its integrity, the server's CPU, memory, disk and monthly bill, the repository and its CI secrets (`BIONUCLEI_DATA_KEY`, backup token hash, Render deploy hooks), and the project's scientific credibility.

## Malicious uploads

| Threat | Control | Test |
|---|---|---|
| Huge file | 25 MiB upload limit (live value). `Content-Length` checked before reading, 413. The bytes that actually arrive are also counted, so a body without `Content-Length` (chunked) is stopped at the limit, 413, before the form is parsed | `tests/test_security_hardening.py`, `tests/test_upload_stream_guard.py` |
| Very slow upload holding a slot (slowloris) | Each body must arrive within 120 s (`BIONUCLEI_UPLOAD_DEADLINE_SECONDS`), or 408; at most 4 bodies are received at once | `tests/test_upload_stream_guard.py`, `tests/test_upload_gate.py` |
| Decompression bomb: small compressed TIFF that decodes to gigabytes | Decoded size of every series read from the header, refused above 512 MiB before any pixel is decoded | `tests/test_community_limits.py` |
| TIFF with thousands of pages or one gigantic plane | Page limit (2000) and plane limit (100 million pixels) from the header | `tests/test_security_hardening.py` |
| Malformed TIFF, ND2 or OME header | Content sniffing (`src/bionuclei/file_types.py`), extension must match content, parser errors turned into a plain 400 message | 44 truncated and corrupted TIFFs in `tests/test_security_hardening.py` |
| Path traversal through the file name | The upload is always written as `input.<suffix>` inside a job directory named by a random UUID. The file name is only stored as text | `tests/test_security_hardening.py` |
| Path traversal in archive names | The server builds result archives itself from fixed names. It never extracts user archives | Not applicable |
| Huge 3-D volumes | Same page, plane and decoded-size limits. The hosted service does not run 3-D models | Same tests |
| Hostile metadata reaching the browser (XSS) | Every metadata string escaped before it reaches the page. CSP on the Studio forbids inline script | `tests/browser/test_studio_security.py` |

## Abuse of the free hosted service

| Threat | Control | Test |
|---|---|---|
| Bots creating guest sessions to dodge per-user quotas | Per-address rate limit on `/guest-session` (burst 5, 10 per minute) | `tests/test_security_hardening.py` |
| Upload floods, CPU and memory exhaustion | Per-address rate limit on uploads (burst 4, 6 per minute), at most 2 analyses run at once, 8 waiting in total, 2 per user, 429 with `Retry-After` beyond that | `tests/test_community_limits.py`, `tests/test_security_hardening.py` |
| Spoofed client address | `X-Forwarded-For` ignored unless `BIONUCLEI_TRUST_PROXY=1`, and then only the entry the proxy appended is used | `tests/test_security_hardening.py` |
| Scraping results of other users | Job IDs are random UUIDs and every job read checks the owner's token | `tests/test_community_service.py` |
| Cost attacks that raise the monthly bill | Render plan has a fixed price. Disk fills are bounded by result expiry (1 hour). A hard monthly cost cap and an alert are Open: they are account settings only the maintainer can make (see `docs/DECISIONS_NEEDED.md`) | Open |
| Many instances bypass in-memory rate limits | Open. Limits are per instance. Acceptable while one instance runs | Open |

## Model extraction through the API

The API returns label masks and measurements, not logits or weights. The checkpoint itself is public (MIT) on the GitHub release, so extraction gains an attacker nothing that the release does not already give. The rate limits above slow bulk querying. If a future premium model is served only from the server, add per-account daily quotas and anomaly alerts (M1b).

## Supply chain

| Threat | Control |
|---|---|
| Compromised GitHub Action tag | Every action pinned to a commit SHA, Dependabot proposes updates |
| Over-privileged CI token | Every workflow declares `permissions`, read-only by default |
| Vulnerable Python dependency | `pip-audit` in CI on every PR and weekly, dependency review blocks high-severity additions |
| Code-level flaws | CodeQL for Python and JavaScript, security-extended queries |
| Tampered checkpoint | SHA-256 checked at server start and in the CI gate |
| Vendored browser libraries (UTIF.js, pako) | Served from the site, no CDN. Versions recorded in `docs/FEATURE_ARCHITECTURE.md` |
| Unsigned releases | Open: signed release artifacts and provenance attestations are planned with the first tagged package release (M2) |

## Secrets leakage

Secrets live only in Render's environment and the maintainer's password manager. `scripts/make_storage_secrets.py` prints them without writing to disk. gitleaks scans the full history in CI. GitHub secret scanning and push protection are repository settings for the maintainer. The backup token is stored only as a SHA-256 hash and compared in constant time (`webapp/auth.py`).

## Privacy of user images

| Fact | Where it is enforced |
|---|---|
| The Studio processes images in the browser. Nothing is sent unless the user presses the server segmentation button | `tests/browser/test_studio_security.py` checks for no third-party requests |
| The server deletes the original upload when processing ends, and results expire after 1 hour | `webapp/community.py`, `tests/test_community_failure_cleanup.py` |
| Research retention is switched off. The API refuses `research_consent=true` | `webapp/community_app.py` |
| Images are never used for training | No training code runs on the server |
| Result files on the server disk | Encrypted with AES-256-GCM under a random key per job, bound to the job ID and file name. The job key is stored only wrapped by the master key (`BIONUCLEI_DATA_KEY`, or a key held only in process memory). Deleting or expiring a job deletes its key. The zip is built in memory. Files are plaintext only while the analysis runs, typically minutes (`webapp/job_crypto.py`, `tests/test_results_encryption.py`, and the CI gate checks every stored file is ciphertext) |
| The uploaded file name | Stored encrypted with the job key, so the database alone does not reveal it |

## Residual risks accepted for now

In-memory rate limits reset on restart. A determined attacker with many addresses can still queue work up to the global cap, which keeps the server alive but slow. Browser code is public by nature and can be copied. That is expected for MIT software.
