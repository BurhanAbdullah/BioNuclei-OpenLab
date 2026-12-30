# E12: a small learned linker against classical linking, on curated real lineages

Status: **protocol frozen** on 22 December 2026, before any lineage value was read. Settings: `configs/tracking/e12.json`. Nothing here is a result yet.

## Question

Given the nuclei found in two consecutive frames, does a small graph neural network that runs on a CPU link them better than classical assignment, on an embryo it never saw?

## Data

Santella, Kovacevic, Bao and Hirsch, *3D+time nuclei tracking dataset of confocal fluorescence microscopy time series of C. elegans embryos*, Zenodo, doi:10.5281/zenodo.6460303, licence CC BY 4.0. Three embryos, tracked with StarryNite and then curated by hand. Cite Santella, Du and Bao (2014), BMC Bioinformatics 15:217, and Hirsch et al. (MICCAI 2022).

Only frames 0 to 269 of `tracks/tracks.txt` are used, as in Hirsch et al. 2022, because the embryos twitch later and the tracks get less reliable. Only the lineage files are used, never the images: `scripts/fetch_e12_tracks.py` reads them out of the 26 GB archive with HTTP range requests. Embryo s1 trains, s2 chooses settings, s3 is the test, scored once. The split follows the file names and was fixed before any value was seen.

## What this tests, and what it does not

- It tests **linking** only. The nucleus positions come from the curated lineages, so detection errors are absent. The robustness arm (5% of nuclei dropped, 0.5 µm jitter) is a first check on imperfect detections, not a substitute for them.
- One organism, one lab, one microscope, one test embryo. A win here says nothing about other cells or imaging.
- It is 3-D. Studio's tracker works on 2-D movies, so a win does not by itself justify changing Studio. That needs a separate 2-D evaluation (E13).

## Comparisons

- **B1, nearest:** Hungarian assignment on distance, with a gate, and a second pass for division daughters. This is the same idea Studio uses.
- **B2, velocity:** B1 after moving each nucleus by its own previous step.
- Both baselines get their gates tuned on the validation embryo, with the same budget as the model.

## Decision rule

The model is called better only if the lower end of the 95% interval of (model link F1 minus the better baseline's link F1) is above zero. The interval comes from a moving block bootstrap over frame pairs (block of 20, 2,000 resamples, seed 20261222). If it is not above zero, the result is reported as negative and nothing is shipped.

## Related work (so no claim of being first is made)

Learned linking is not new. Graph neural networks have been used for cell tracking (Ben-Haim and Riklin-Raviv, ECCV 2022), as have transformers (Trackastra, Gallusser and Weigert 2024), DeepCell's Caliban, and linajea on whole embryos (Malin-Mayor et al. 2023). Hirsch et al. 2022 used this very dataset. What E12 can add is narrow: a model small enough to run on a CPU, in a browser, tested against tuned classical baselines with a pre-registered rule, with negative results published.

## Compute

CPU only, on GitHub's runners. Wall time, peak memory and threads go to `docs/COMPUTE_BUDGET.md` when the run finishes.
