# Security baseline

First pass of the December 2026 security directive: reconnaissance with evidence. Each finding names the file, the evidence, how it is verified and its status. Nothing is listed as fixed without a passing test. Nothing is listed as a vulnerability without evidence.

This file builds on `docs/THREAT_MODEL.md`, `SECURITY.md` and the M1 security work: per-job AES-GCM encryption at rest, Ed25519 result signing, rate limits, security headers and upload limits.

Date: 13 December 2026. Commit inspected: `d5f1ac4` (main), plus the fix in this branch.

## How the review was done

- Read the code paths that take outside input: the analysis servers (`webapp/`), the MCP server (`src/bionuclei/mcp_server.py`), file readers, model loading and the GitHub workflows.
- Ran bandit 1.9 on `src/`, `webapp/` and `biomcp/`. It reported no high-severity issues. Every medium finding was read by hand (below).
- Ran detect-secrets over the whole repository, excluding binaries.
- Checked every workflow for a `permissions:` block and for actions pinned to a commit.
- pip-audit has run on every CI build since M1 (`.github/workflows/security.yml`).

## Findings

| ID | Component | Severity | Status |
|---|---|---|---|
| SEC-001 | MCP server over HTTP | High when the HTTP mode is used | Fixed in this branch, verified by tests |
| SEC-002 | MCP tools and agents | Medium | Partly mitigated by SEC-001, rest open |
| SEC-003 | Cross-origin policy of the analysis APIs | Information | Accepted by design |
| SEC-004 | XML in OME-TIFF metadata | Low | Accepted |
| SEC-005 | `files.zip` in the repository root | Information | Open, decision D1 |
| SEC-006 | Secrets in the repository | None found | Verified |
| SEC-007 | GitHub Actions permissions and pinning | None found | Verified |
| SEC-008 | Model checkpoint loading | None found | Verified |
| SEC-009 | Protection of algorithms and code (IP) | Policy | Needs your decision D7 |
| SEC-010 | Microscope control | Not applicable yet | No hardware-control code exists |
| SEC-011 | Website script injection (all pages) | Implemented | Every page carries a Content-Security-Policy: scripts only from this site, no `eval`, no plugins, base and form targets locked, network calls only to the Lab API and Supabase. No inline scripts or inline handlers except one redirect script pinned by its SHA-256 hash. `tests/test_page_security.py` |
| SEC-012 | Installable app (service worker) | Implemented | Caches only this site's own GET responses with status 200. Never touches uploads, the Lab API, sign-in or other origins. Pages are stored without query strings. Cache name changes with every precached file, old caches are deleted. `tests/test_app_manifest.py`, `tests/browser/test_app_offline.py` |
| SEC-013 | Upload floods (memory exhaustion) | Implemented | `UploadGateMiddleware` refuses an upload with 429 and Retry-After before reading its body when the queue is full, and caps uploads received at once (`BIONUCLEI_MAX_INFLIGHT_UPLOADS`, default 4). Under 1000 simultaneous uploads peak memory fell from 2417 MB to 1049 MB. `tests/test_upload_gate.py`, `scripts/load_test_lab.py` |
| SEC-014 | Dependency vulnerabilities | Checked 15 Dec 2026 | `pip-audit` on the server's dependencies (core plus `web` extra): no known vulnerabilities. PyTorch comes from its own CPU index and was not covered. |
| SEC-015 | Customer accounts and their data | Implemented, sign-in service down on 15 Dec 2026 | Sign-up and sign-in run on Supabase Auth over HTTPS. Supabase stores only a bcrypt hash of each password, never the password. BioNuclei never receives passwords. The browser does not keep the session after the page closes. On the Lab server each job stores the account id, never the email. Uploads are deleted after processing. Result files and upload names are encrypted with AES-256-GCM under a per-job key, which is itself wrapped with AES-256-GCM. On 15 Dec 2026 the Supabase project answered HTTP 526 (likely paused). Sign-in and sign-up fail until the owner restores it. Guest mode works. |
| SEC-016 | Request for RSA-1024 | Not adopted | RSA-1024 gives about 80-bit security, and NIST disallowed it after 2013 (SP 800-131A). The data at rest already uses AES-256-GCM (256-bit keys). Any future public-key use should be RSA-3072, X25519 or Ed25519. |
| SEC-017 | Hiding code from reverse engineering | Needs your decision D14 | The repository is public and every script the browser runs can be read by any visitor. Obfuscation slows reading but does not protect. Real secrecy means keeping logic and data on the server and making the repository private. See `DECISIONS_NEEDED.md` D14. |
| SEC-018 | Local runtime bridge for Studio 2.0 | Done, Experimental | `bionuclei-runtime` listens on 127.0.0.1 only, checks Host (DNS rebinding) and Origin, answers Private Network Access preflights only for listed sites, needs a pairing code then a 12-hour origin-bound token, takes image and job ids instead of paths, needs approval for compute tools, encrypts images and results with AES-256-GCM, keeps an audit log without image data, and stops cancelled steps by restarting the BioMCP process. See `LOCAL_RUNTIME.md`. Tests: `test_runtime_security.py`, `test_runtime_bridge.py`. |
| SEC-019 | Clickjacking (pages framed by another site) | Implemented 29 Dec 2026 | GitHub Pages cannot send `frame-ancestors`, and browsers ignore it in a `<meta>` policy. Every page now loads `assets/frame-guard.js` first, which hides the page inside another site's frame. Verified by `tests/browser/test_frame_guard.py` and `tests/test_frame_guard_pages.py`. |
| SEC-020 | Job access through the HTTP API | Verified 29 Dec 2026 | Another guest, no token, fake bearer tokens, hostile job ids (traversal, SQL text, 5,000 characters) and hostile file names all fail on every job route, with 4xx answers and no crash. `tests/test_api_access_control.py`, 58 tests. |

### SEC-001. The HTTP MCP server was open to the network and could read or write any file

- **Evidence.** `bionuclei-mcp-http` (`pyproject.toml`) started `main_http()`, which listened on `0.0.0.0` by default with no authentication. Its tools resolved any path given to them:
  - `read_provenance` and `load_result_summary` returned the content of any JSON object file the server could read. Cloud credential files are often JSON objects.
  - `predict_image` and `evaluate_image` wrote output into any directory.
  - `inspect_image` returned the full server path.
  - `docs/BIOMCP_DEPLOYMENT.md` told readers to run it with `BIOMCP_MCP_HOST=0.0.0.0`.
- **Exploitability.** Anyone who can reach the port can send MCP tool calls. No public deployment of this server exists (`render.yaml` deploys only the two FastAPI services), so the risk applied to anyone who followed the deployment doc.
- **Impact.** Disclosure of JSON secrets on the host, and files written anywhere the process could write.
- **Fix.**
  - Every path argument must resolve inside `BIOMCP_ALLOWED_ROOTS`, or the start folder when that is unset. Resolution happens before the check, so `..`, `~` and symbolic links cannot escape.
  - The two JSON readers open only `provenance.json` and `results.json`.
  - `inspect_image` returns the file name only.
  - The HTTP server defaults to `127.0.0.1`. It refuses to start on any other address without `BIOMCP_MCP_TOKEN`, a secret of at least 32 characters. When a token is set, every request must send it as a bearer token, compared in constant time.
- **Verification.** `tests/test_mcp_security.py`, 17 tests:
  - escape by `..`, by a symbolic link and by an absolute path;
  - refusal to read a credentials file;
  - refusal to read other JSON names;
  - refusal to write outside the allowed folders;
  - no full path in the output;
  - localhost by default, refusal without a token, refusal of a short token;
  - 401 for a missing or wrong token, with the tool server never seeing the request.
  
  All 17 pass with the fix. 16 fail on `main` without it.

### SEC-002. Agents can still be steered by what they read

- **Evidence.** An agent connected to BioMCP may read text from images, provenance files or user prompts that contains instructions.
- **Current state.** SEC-001 limits any agent to the allowed folders and to the tools listed above. No tool runs shell commands, changes keys, changes access policy or controls hardware.
- **Open.** The directive also asks for per-agent identities, per-agent tool allowlists, tool-call audit logs and approval for sensitive operations. None of these exist yet. They come next, in `AGENT_SECURITY.md`, with tests.

### SEC-003. The analysis APIs accept requests from any website

- **Evidence.** `webapp/community_app.py` `_configured_origins` and `webapp/app.py` fall back to `*` when `BIONUCLEI_ALLOWED_ORIGINS` is unset.
- **Why this is accepted.** Both APIs use no cookies (`allow_credentials=False`). Access to a job needs the guest token header or a Supabase bearer token, which another website cannot read. The code documents the choice in `_configured_origins`. Production sets the origin explicitly (`render.yaml`).
- **Verification.** `tests/test_community_cors.py`.

### SEC-004. XML in OME-TIFF files is parsed with ElementTree

- **Evidence.** bandit B314 at `src/bionuclei/spatial_calibration.py:97`.
- **Why this is accepted.** The parser is expat 2.9.0. It does not fetch external entities, and it limits entity expansion ("billion laughs"). Upload size is capped at 64 MiB.
- **Re-check.** Re-check if the Python base image changes.

### SEC-005. `files.zip` in the repository root

- **Evidence.** It holds 8 entries: old logos, an old `index.html` and an old `site.css`.
- **Assessment.** It contains no secrets and no code. It is clutter, already tracked as decision D1.

### SEC-006. No secrets in the repository

- **Evidence.** detect-secrets found:
  - the Supabase publishable key, which is meant to be public, is protected by row-level security and is already reviewed in `.gitleaksignore`;
  - SHA-256 digests of the checkpoint and the evidence artefacts;
  - a test token in `tests/test_mcp_security.py`.
- **Verification.** gitleaks runs in CI (`security.yml`).

### SEC-007. Workflows

- **Evidence.** All 39 workflows declare `permissions:`, and every `uses:` is pinned to a 40-character commit SHA.

### SEC-008. Model loading

- **Evidence.** `src/bionuclei/inference.py` calls `torch.load(..., weights_only=True)`, which refuses pickled code objects.
- **Checksum.** The released checkpoint is checked against its SHA-256 (`src/bionuclei/model_registry.json`).

### SEC-009. "Protect algorithms from reverse engineering"

- **Evidence.** The repository is public under the MIT licence. The checkpoint is a public GitHub release asset. The Image Studio algorithms run in the browser as readable JavaScript, which they must do to run without uploading images.
- **Consequence.** Anything already published cannot be made confidential again. Obfuscating browser code would not stop a determined reader. It would also break the "inspect the code" promise the site makes.
- **What can be protected.** New work that is kept out of the public repository from the start. For example, a private package or a server-only module, as `docs/IP_STRATEGY.md` describes.
- **Decision.** This is decision D7 (IP model, ownership and trademark), which is yours to make, with legal advice for patents or trade secrets.

### SEC-010. Microscope control

- **Evidence.** No module in `src/`, `webapp/` or `biomcp/` sends commands to microscope hardware. `microscope-integration` covers exporting files only.
- **Rule for the future.** Any future hardware control must go through a separate gateway with device authentication, command allowlists and parameter bounds, and must require human approval for physical actions. The public website must never reach it.

### SEC-019. Pages could be framed by another site (clickjacking)

- **Evidence.** The site is served by GitHub Pages, which sends no `X-Frame-Options` or `frame-ancestors` header. The pages' `<meta>` Content-Security-Policy cannot carry `frame-ancestors`, because browsers ignore it there. Another site could show a page, for example the Lab sign-in or upload, inside an invisible frame and trick a visitor into clicking.
- **Fix.** `docs/assets/frame-guard.js` runs first in every `<head>`, before anything is drawn. Inside a frame from another origin it hides the page and tries to take over the window. Chrome refuses the take-over without a click, so the page simply stays hidden. Frames from this same site still work. `scripts/frame_guard.py` adds it to every page, and the V2 template carries it.
- **Limits.** A script guard is weaker than the header: it does nothing if scripts are disabled. With scripts off, nothing on these pages that could be clicked does anything either. The header would need hosting that can send it (a CDN or another host in front of Pages), which costs money and is the maintainer's decision.
- **Verification.** `tests/browser/test_frame_guard.py` frames four pages from another origin: sandboxed, unsandboxed, the home page, Lab, Studio and a V2 page. It checks each is hidden, and that a normal visit and a frame from this site still show. `tests/test_frame_guard_pages.py` checks every page in `docs/` loads the guard before any other script and has a policy. `home.html`, a redirect page, had no policy and now has one.

### SEC-020. Job access control on the HTTP API, tested from outside

- **Evidence.** Isolation between owners was tested at the storage layer (`tests/test_secure_storage.py`), but not through the HTTP routes that an attacker would use.
- **Verification.** `tests/test_api_access_control.py`, 58 tests against `webapp.community_app`. One guest owns a job. Another guest gets 404 on every job route: read, progress, download, result file, preview, delete and research-copy delete. The job is still there afterwards, and the other guest's list is empty. No token, a short token, a fake bearer session and HTTP Basic credentials are refused on every route, including `/analyze` and `/jobs`. Hostile job ids (encoded traversal, a NUL byte, SQL text, 5,000 characters) give 4xx, never a crash, and the jobs table survives. Hostile file names (`../../etc/passwd`, the database name, the key file) are refused. `/admin/backup` needs its own token. `/jobs/..` is normalised to `/` by the client and returns the public status page, with no job data.
- **Result.** No weakness found. Job ids are only looked up in the database by owner, file names come from a fixed list, and guest identity is the SHA-256 of a 256-bit token.

### Re-check on 29 December 2026

- Pillow (D15): 13.0.0 is still the latest release, with no fix for CVE-2026-137940. `ImageMath` is still never called in `src`, `webapp`, `scripts` or `tests`, so the fault is not reachable through BioNuclei.
- Every page: script policy present, no `unsafe-inline` or `eval`, scripts only from this site, and the only two inline scripts are pinned by SHA-256 hashes that match their contents.
- No secret-like strings or key files are tracked in the repository.
- Hiding the code (SEC-017, D14): unchanged. A public repository and a static site cannot be made proof against reverse engineering, because the browser must receive every script it runs, and obfuscation only slows a reader down. What stays private is what never reaches the browser: keys, the server's stored data and anything kept server-side.

## Bandit medium findings reviewed and dismissed

| Finding | Where | Why it is not a problem |
|---|---|---|
| B608 SQL string building | `webapp/community.py` lines 60, 61, 135, 1067, 1078 | The only interpolated text is a run of `?` placeholders built from a fixed tuple. All values are bound parameters. |
| B104 bind to all interfaces | `webapp/community_app.py:220` | This is the container entry point. Render routes traffic to it. Rate limits and headers apply. |
| B104 bind to all interfaces | `src/bionuclei/mcp_server.py` | Fixed by SEC-001. |
| B310 `urlopen` | `src/bionuclei/firstrun.py:73`, `webapp/auth.py:49` | Fixed `https` URLs from code or configuration, not from users. |
| B108 temporary folder | `webapp/community.py:36` | The default job folder. Production sets `BIONUCLEI_JOB_DIR=/data/...`. Job files are encrypted with per-job keys (M1). |

## Next, in order

1. Agent security (SEC-002): per-agent tool allowlists, tool-call audit log, approval for sensitive tools. With tests.
2. Key management document: what keys exist (per-job data keys, signing key, Supabase), where they live, rotation and recovery.
3. Backup and restore test for the Render disk, as asked in `STORAGE_AND_BACKUP.md`.
4. The remaining documents the directive lists, each separating what is implemented from what is proposed.
