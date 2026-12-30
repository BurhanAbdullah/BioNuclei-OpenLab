# Decisions needed from the maintainer

Each item lists options and a recommendation. Nothing here has been decided or done on the maintainer's behalf. Work that does not depend on these items continues.

## D1. Remove `files.zip` from the repository root

It holds 8 site files (logos, favicon, an old `index.html` and `site.css`), no secrets. Options: (a) delete it in a normal commit, (b) keep it. Recommendation: (a). History does not need cleaning.

## D2. Install guide default for PyTorch

The default `pip install` on Linux pulls CUDA PyTorch (5.5 GB environment). The CPU wheel gives the same result in a 1.1 GB environment. Options: (a) make the CPU index the documented default, (b) keep the default and mention CPU as an option. Recommendation: (a), because the project is CPU-only by design.

## D3. Account hygiene checklist (only you can do these)

- [ ] Two-factor authentication on GitHub, Render and the email account behind them.
- [ ] Branch protection on `main`: require pull requests, require the `tests` and `Security checks` workflows to pass, block force pushes and deletion.
- [ ] Required reviews: at least one approving review once a second maintainer has write access.
- [ ] Signed commits: optional. Recommended once both maintainers have signing keys.
- [ ] Admin rights: list who has admin on the GitHub repository and the Render account. Keep it to the two founders.
- [ ] Turn on the Dependency graph (Settings, Code security). The new Dependency review check needs it.
- [ ] In Supabase, confirm row-level security is on for every table. The site's publishable key is public by design, so row-level security is what protects the data.
- [ ] Turn on GitHub private vulnerability reporting (SECURITY.md relies on it), secret scanning and push protection (Settings, Code security).
- [ ] Delete the stale branches `ci/baseline-memory-check`, `ci/bisect-a`, `ci/bisect-b`, `ci/bisect-c` (diagnostic only, their PRs are closed).

## D4. Monthly cost cap and alert on Render

The server cannot set its own spending limit. Options: (a) keep the fixed-price plan and turn on Render's billing notifications, (b) move to a usage-based plan with a hard cap. Recommendation: (a). Decide the alert threshold.

## D5. Legal review of the privacy policy and terms of use

Drafts are in `docs/legal/`. They state facts about the service and are marked as drafts. They need a lawyer before publication. Also needed: who is the data controller, which law applies, and a contact address.

## D6. Independent security test

Recommended before any paid or heavily advertised launch. Published guides give USD 5,000 to 30,000 for one web application. This costs money, so it is your call.

## D7. IP model, ownership and trademark

Options and a recommendation are in `docs/IP_STRATEGY.md` (recommendation: open core, after ownership is settled in writing and employer IP rules are checked, plus a DCO for contributions now). Trademark registration for "BioNuclei" is optional and costs money.

## D8. Affiliation in CITATION.cff

The brief describes BioNuclei as independent of any institution, but `CITATION.cff` lists "SRM University Delhi-NCR" as the author's affiliation. Options: (a) keep it, (b) remove it, (c) keep it and add a note that the project is independent. This touches IP (D7), so decide them together. Nothing was changed.

## D9. Signing key for result bundles

Generate it with `scripts/make_signing_key.py`, set `BIONUCLEI_SIGNING_KEY` on Render, commit the public key (`docs/SIGNED_RESULTS.md`). Until then bundles stay unsigned.

## D10. First PyPI release

The package is ready to publish as `bionuclei` (the name is free on PyPI and TestPyPI as of 9 December 2026). Publishing is public and permanent for that version number. Steps are in `docs/RELEASING.md`: add the trusted publisher on PyPI, create the `pypi` environment on GitHub, then push tag `v0.1.0`. Recommendation: do it, with yourself as required reviewer on the `pypi` environment. Nothing is published until you do.

## D11. GPU analysis mode

The December 2026 directive asks for local and remote GPU analysis (Cellpose, StarDist, CellSAM, micro-SAM, large 3-D, fine-tuning). Rule 6 says CPU only and asks for your approval before anything that costs money. Options: (a) stay CPU only, and add Cellpose and StarDist as optional CPU extras for local installs (`pip install bionuclei[cellpose]`), with no hosted GPU, (b) also document a "bring your own GPU" local mode that users run on their own machines, at no cost to the project, (c) rent a hosted GPU service, which costs money every month and changes the privacy terms. Recommendation: (a) now, (b) later if users ask. (c) needs a budget, a privacy review and an update to rule 6.

## D12. Language model for the analysis assistant

The directive asks for a natural-language assistant that plans and runs analyses. The planning can be done with fixed rules in the browser (no data leaves the page), or with a hosted language model (the request text, never the image, is sent to a provider, with consent). Options: (a) rule-based planner only, (b) hosted model with per-use consent and a stated provider, (c) both, with (a) as the default. Recommendation: (c), but build (a) first. Choosing a provider involves cost and a data-processing agreement, so it is yours to decide.

Update (16 Dec 2026): (a) is built in the local runtime, plus an optional local model through Ollama on the user's own computer (no cost to the project, nothing leaves the computer). A hosted provider, option (b), is still open.

## D13. Capacity for very large simultaneous use (asked: 100,000 people at once)

What scales today at no cost:
- Image Studio runs in each visitor's browser. More users add no server load.
- The website is static files. Pages are cached by GitHub's CDN. GitHub Pages has a soft limit of 100 GB of traffic per month. 100,000 first visits at about 1.5 MB each is about 150 GB.

What does not scale: the Lab server. It runs on one Render starter instance with 2 analyses at a time (`BIONUCLEI_MAX_CONCURRENT_JOBS=2`). Extra jobs queue, and past the queue limit the server answers HTTP 429 with Retry-After. It degrades safely but serves a few analyses per minute, not thousands.

Options:
1. Keep the Lab as a limited demo and send heavy use to Studio and the local package (`bionuclei predict`). Cost: none. Recommended now.
2. Move the static site to a host without a bandwidth cap (for example Cloudflare Pages free tier). Cost: none, needs a maintainer account and a DNS or URL decision.
3. Scale the Lab horizontally: several CPU instances behind a shared job queue and shared storage, with autoscaling. Cost: recurring hosting fees that grow with use. Needs a budget before any work.

Recommendation: 1 and 2 now. Decide 3 only with a budget and real usage numbers.

Decision (maintainer, 2026-12-14): no budget. Option 1 applies: the Lab stays a limited demo, and the site points heavy use to Image Studio and the local package. Option 2 is still open and needs the maintainer's account.

Update (15 Dec 2026): installable app and load test.
- BioNuclei installs as an app from the browser (Chrome, Edge, Android, iPhone, Mac Safari). Image Studio then runs offline on each device. Each install downloads about 2 MB once, so app users add no server load.
- A local copy of the Lab server with production limits answered 1000 simultaneous users and 1000 simultaneous uploads with no failures (see `COMPUTE_BUDGET.md`). It runs 2 analyses at a time and queues 8. Everyone else gets a clear "busy, try again in a minute".
- For a million app installs, GitHub Pages traffic becomes the limit: about 2 TB in total over time, against a soft cap of 100 GB a month. Option 2 above (a host without a bandwidth cap) covers this at no cost.
- App store listings (Apple App Store, Google Play) cost money (Apple 99 USD a year, Google 25 USD once) and were not set up.

## D14. Keeping code and methods secret

Request (15 Dec 2026): make the app and site reverse-engineering proof, so that only the repository owner knows how it works.

Facts:
- The repository is public. Anyone can read the code, tests, documents and history.
- Code that runs in a visitor's browser (Image Studio, the site) is always downloadable and readable. Minifying or obfuscating it only slows a reader down.
- Code that runs only on the server (the Lab model, decoding, reports, keys) is not visible to visitors. Only its answers are.
- Making the repository private does not delete copies made while it was public.

Options:
1. Stay open source and keep secrets out of the repository (today's setup). Cost: none.
2. Make the repository private and move the site to a host that serves private repositories for free (for example Cloudflare Pages). The Render server keeps deploying from the private repository. Visitors still receive the browser code. Cost: none, needs the owner's accounts and a URL decision (the GitHub Pages address would stop working).
3. Option 2 plus moving valuable logic out of the browser into the server, accepting slower or online-only features. Cost: engineering time, and more server load against the no-budget limit (D13).
4. Keep GitHub Pages with a private repository. Needs a paid GitHub plan. Cost: money, so not done without approval.

Recommendation: decide D7 (IP strategy) first. If methods must stay secret, take option 2 and choose per feature what moves to the server.

## D15. Pillow advisory CVE-2026-137940 (22 December 2026)

Every Pillow release, 13.0.0 included, is listed with no fixed version. The fault is in `ImageMath` integer divide and modulo, which can crash a program given a crafted TIFF. BioNuclei never calls `ImageMath` (searched in `src`, `webapp`, `scripts` and `tests`), so it is not reachable through BioNuclei. The "Known vulnerabilities in Python dependencies" check fails until Pillow publishes a fix.

- **Option A, recommended:** leave the check failing and upgrade as soon as a fixed Pillow is released. Nothing to change.
- **Option B:** add `--ignore-vuln CVE-2026-137940` to `.github/workflows/security.yml` with a comment and a review date, so the check is green again. This hides the advisory until someone removes the line.
- **Option C, taken 30 December 2026** (the maintainer asked for every check to be green): `scripts/audit_gate.py` lets the build pass on this one advisory **only while no fixed release exists**. Once pip-audit lists a fix version the check fails again by itself, so the upgrade cannot be forgotten, and every other advisory still fails. The exception and its reason are in `docs/security/audit-exceptions.json`; `tests/test_audit_gate.py` checks the gate's logic and that no project code uses `ImageMath`. Rechecked 30 December: PyPI's newest Pillow is 13.0.0, still affected.

## D16. Cell Tracking Challenge data: permission (22 December 2026)

The Cell Tracking Challenge's conditions of use (celltrackingchallenge.net/datasets) require explicit permission from the organisers for public scientific use outside the challenge, and permission from the organisers and each data provider for commercial use. Cloning the datasets or their annotations is forbidden. On 21 and 22 December, 20 frames of Fluo-N2DL-HeLa (via trackastra) and its markers (via most-ieeta/Cell-tracking-challenge) were used to check Studio's tracking, and the numbers were published. That was done before these conditions were checked. Nothing of the data was copied into this repository.

- **Done now, reversible:** the numbers are withdrawn from the site, the docs and the records. The scripts stay. The test that quoted them now checks that they stay withdrawn.
- **Option A, recommended:** email the organisers (address on celltrackingchallenge.net), describe BioNuclei and its MIT licence, and ask permission to (1) publish the tracking check and (2) train a tracker (planned E12) on the 2-D training datasets and release its weights. Restore the numbers only with a written yes.
- **Option B:** do not use challenge data. Build E12 only on data with an open licence that covers training and release.
- The same question applies to FociRad and to most-ieeta/Cell-tracking-challenge, which state no licence: their use is for measurement only and nothing is copied, but a yes from their authors would make that certain.


## D17. Training data for the tracking model (E12): what licence is acceptable (22 December 2026)

E12 trains only on data whose licence allows training and releasing the model: the C. elegans lineages on Zenodo (doi:10.5281/zenodo.6460303, CC BY 4.0, credit required). That is three embryos from one lab. More data would make a stronger, more general tracker, but the larger sets have tighter terms:

- **DynamicNuclearNet** (Van Valen lab, about 600,000 nuclei, 16,500 tracks, five cell lines, 2-D). Licensed for non-commercial academic use only, under a modified Apache licence, and downloads need a DeepCell API key. A model trained on it could not be offered for commercial use, so it could not ship in MIT-licensed BioNuclei without a separate licence.
- **Cell Tracking Challenge** sets. Public use outside the challenge needs the organisers' written permission (D16).

Options:
- **A, recommended:** train only on openly licensed data now (CC BY, CC0 and similar) and say so. Ask the Van Valen lab whether a model trained on DynamicNuclearNet may be released under MIT. Ask the Cell Tracking Challenge organisers as in D16.
- **B:** train a separate research-only model on DynamicNuclearNet, never shipped in BioNuclei and labelled non-commercial. This adds a second licence to explain.
- **C:** use openly licensed data only, permanently.

## D18. A pretrained nucleus model in Studio: StarDist weights (29 December 2026)

Fiji, QuPath, CellProfiler and arivis ship a general pretrained nucleus model; Studio does not (gap 2 in `docs/FEATURE_COMPARISON.md`). The usual choice is StarDist's `2D_versatile_fluo`.

What I could check:
- StarDist's code is BSD-3-Clause.
- The README says `2D_versatile_fluo` and `2D_paper_dsb2018` were trained on a subset of the DSB 2018 challenge data. That is BBBC038, which is CC0 and already used here for E7.
- The README states no separate licence for the trained weights, which are published in the repository's GitHub releases.
- The BioImage Model Zoo copy (Zenodo record 6326367) declares its own licence in `rdf.yaml`, but the fetch service refused that page twice on 29 December 2026, so I have not read it.
- `2D_versatile_he` is trained on MoNuSeg and TNBC data, whose terms differ; it is not proposed here.

Two scientific points, whatever is decided:
- BBBC038 is its training data, so E7 cannot be used to score it fairly.
- BBBC039 images may overlap the DSB 2018 sources. The overlap must be checked before any comparison with the frozen BioNuclei model is published.

Options:
- **A, recommended:** read the Model Zoo licence. If it is permissive, or the StarDist authors confirm in writing that the weights may be redistributed under BSD-3, ship `2D_versatile_fluo` as an optional download that Studio fetches only when asked. Run it on the CPU in a Web Worker, label it Experimental, and score it only on data outside DSB 2018 (for example S-BIAD634).
- **B:** don't redistribute. Studio downloads the weights from StarDist's own release when the user asks, and shows the source and terms first.
- **C:** no third-party model. Train a small model here on openly licensed data only.

Until this is decided, no StarDist weights are added to the repository or the site.

## D19. An on-device language model for the offline agent (29 December 2026)

Asked for: an agent that works without the internet, is efficient, and is trained and validated before it ships.

What exists now: Studio 2.0's assistant and agentic mode run entirely in the page. They need no network and upload nothing. They plan Studio steps from a request, run them after one approval, check the nuclei result, correct a setting once if needed, and log every decision. They understand requests by rules, not by a language model.

What a downloaded model could add: understanding requests worded in ways the rules do not cover. The model would only choose among Studio's existing tools and settings; Studio's tools still do every calculation.

What it cannot be: as capable as a large cloud model. A model small enough to run on a laptop CPU in a browser is far weaker at reasoning and at following long instructions. The site must not say otherwise.

Facts checked on 29 December 2026:
- **SmolLM2-360M-Instruct:** Apache-2.0. ONNX weights for Transformers.js; the 8-bit file is about 386 MB.
- **Qwen2.5-0.5B-Instruct:** Apache-2.0, 494M parameters.
- **On CPU in the browser** (WebAssembly): reports give roughly 1–10 tokens per second on a modern laptop. A WebGPU path is faster, but the repo rules forbid requiring a GPU, so the CPU path must work on its own.
- **Transformers.js:** can cache its files and run offline after the first download.

Before anything ships (rule 1, evidence before claims):
1. Write a benchmark of at least 300 requests, each paired with the plan it should produce, split into development and held-out test sets. Include requests the agent must refuse, such as clinical claims or uploads without consent.
2. Score today's rule-based agent on the held-out set. That is the baseline.
3. Score each candidate model on the same set, used only to choose among tools (constrained output: a plan in Studio's own schema, checked before anything runs). Record accuracy, wrong actions, refusals, download size, peak memory and seconds per request on a CPU, in `docs/COMPUTE_BUDGET.md`.
4. Ship a model only if it beats the baseline on the held-out set without more wrong actions. If fine-tuning is needed, it must finish on the CPU here, or from logs the maintainer supplies (rule 6).

Asked on 29 December 2026: why not our own small model, installed with the app, instead of Ollama or any outside tool? Studio does not need Ollama; that is only for BioImagingMCP's local agent. Training a general language model from scratch is not realistic here: even 135M–500M parameter models were trained on trillions of tokens on GPU clusters, and the repo is CPU-only. What can be ours is a small task model: a classifier from a request to Studio's steps and their settings (channel, sizes, sensitivity, filters). It would be a few MB, trained here on the CPU from the request benchmark, shipped inside the app and cached for offline use. It cannot chat, but it can choose only real steps.

Options:
- **A, recommended:** extend the request benchmark first. Today it has 48 held-out requests (the rules get 47 right) and 16 for the tools added on 29 December. Then train our own small task model on the CPU and score it against the rules on the held-out set. Ship it inside the app only if it does better, with the rules kept as the fallback.
- **A2:** after A, trial SmolLM2-360M-Instruct or Qwen2.5-0.5B-Instruct as an optional download (off by default) for free-form wording. Ship only what the held-out test supports.
- **B:** keep the rule-based agent only, and widen its rules using the benchmark.
- **C:** a larger model (1–3B) for users with a GPU. This conflicts with the CPU-only rule unless the CPU path stays complete.

Until this is decided, no model is added to the site.

## D20. Block inference when the server's model is not the released checkpoint (30 December 2026)

`/health` on both servers now reports the running model file's SHA-256 and `checkpoint_matches_release` (the released `checkpoint-bbbc039-v1`). This replaces the inference-blocking part of old PR #188, which could not be merged (it was on the history from before the rename). It only reports: the model file on Render is placed outside this repository, and its digest could not be read from here, so blocking now could stop the live analyzer.

- **Option A, recommended:** after the next deploy, open `/health` on the live server. If `checkpoint_matches_release` is `true`, switch on blocking in a small follow-up PR (inference refused with a clear error when the digest differs), with a test.
- **Option B:** keep it report-only, and let the live end-to-end test fail when the flag is `false`.

