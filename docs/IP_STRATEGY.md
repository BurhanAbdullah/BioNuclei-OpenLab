# IP strategy

Not legal advice. Every option below needs review by a lawyer before it is acted on. The decision is the maintainers' (`docs/DECISIONS_NEEDED.md`, D7).

## What can and cannot be protected

| Thing | Protectable? | Why |
|---|---|---|
| Studio code that runs in the browser | No, not technically | Every browser downloads it. Minifying it makes it smaller, not secret |
| Published code and checkpoints | Already licensed MIT | Every version published under MIT stays MIT for whoever has a copy. A later licence change cannot take that back |
| Code and models that run only on the server | Yes | Users see results, not the code or weights |
| The names "BioNuclei" and "BioImagingMCP" and the logo | Yes, through trademark | Separate from the code licence. Registration is a cost and a legal step |
| Retained evidence and scientific priority | Yes, through publication and timestamps | A preprint and a Zenodo DOI date the work |
| Results that come from the official server | Yes, through signatures | Signed bundles (`docs/SIGNED_RESULTS.md`) let anyone tell official results from altered ones |

## Options

1. **Fully open (MIT), earn from hosting, support and training.** Simple, friendly to labs and reviewers, no relicensing work. Others may host competing services.
2. **Open core.** Studio, CLI and the 2-D model stay MIT. Premium features (batch processing, teams, larger volumes, audit reports, API quotas) run only on the server behind accounts and licence keys. Works with the current architecture. Needs a clear line between core and premium, kept honestly.
3. **Licence change for future versions** (for example AGPL-3.0, or a source-available licence with a commercial dual licence). Earlier MIT versions stay MIT. Needs a CLA or DCO from every contributor before relicensing their code, and clear ownership between the two founders first.

## Recommendation

Option 2, open core, once ownership is settled. It keeps the scientific core open, which matters for credibility, and puts commercial value where it can be protected: the hosted service, its quotas and signed reports. Add a DCO requirement for contributions now, because it costs nothing and keeps option 3 possible later.

## Before any of this

- Settle ownership and co-ownership between the two founders in writing.
- Check employer and university IP rules for both founders. `CITATION.cff` currently lists an institutional affiliation, which may matter here.
- Get legal review.

## What is implemented now

- Inference and reports run on the server. The Studio's classical methods run in the browser and are MIT.
- Rate limits per address and job quotas per user slow bulk querying (`webapp/security.py`, `webapp/community.py`).
- Signed result bundles (`src/bionuclei/signing.py`).
- Not implemented: licence keys for a paid tier. There is no paid tier, and building a key check before one exists would be premature.
