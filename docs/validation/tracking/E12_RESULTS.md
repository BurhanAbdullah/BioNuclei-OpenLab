# E12 results: the learned linker did not beat classical linking

Run on 22 December 2026 on GitHub's CPU runners (run 51052083098). Protocol: `E12_PROTOCOL.md`. Settings: `configs/tracking/e12.json`, frozen before any lineage value was read. Retained: `results/tracking/E12/summary.json` and `train_log.json`, transcribed unchanged from the run's log. Per-frame counts and the weights are in the run's `e12-results` artifact.

## Result: negative

Test embryo s3, frames 0 to 269: 51,337 nuclei and 51,335 true links, scored once.

| Arm | B1 nearest (tuned) | B2 velocity (tuned) | TrackGNN-small |
|---|---|---|---|
| Link F1, clean | **0.9985** | 0.9973 | 0.9983 |
| Division F1, clean | **0.890** | 0.812 | 0.875 |
| Link F1, 5% of nuclei dropped | **0.914** | 0.684 | 0.901 |
| Link F1, 0.5 µm jitter | **0.990** | 0.469 | 0.979 |

Against the better baseline (B1 in every arm), using the frozen block bootstrap, model minus baseline:

- Clean: −0.0002 (95% interval −0.0002 to 0.0000). Not better.
- Dropped nuclei: −0.013 (−0.022 to +0.003). Not better.
- Jitter: −0.011 (−0.015 to −0.002). **Worse.**

By the rule set in advance, TrackGNN-small is **not better**, and nothing is shipped.

## Why

- **No headroom.** With hand-curated positions and a frame every 75 s, tuned Hungarian assignment already gets 99.85% of links right. Validation F1 was flat at about 0.998 from the first epoch, and the chosen epoch was epoch 1.
- **The learned model degrades more under noise** than plain distance matching, in both robustness arms.
- **Constant-velocity prediction (B2) collapses under jitter** (F1 0.469). Noisy velocity estimates push nuclei toward their neighbours, and one wrong link corrupts the next velocity. This is a known failure, now measured.

## What it means

On this data, linking is not where tracking fails. The errors that matter come from detection: missed, merged or split nuclei. A learned tracker has to be tested on detections made from the images, not on curated positions. That is the next experiment (E12b). Calling any tracker better than classical linking would need a win there.

## Compute

4 min 21 s in total, including tuning 128 baseline settings; training took 138 s. 2 threads, peak 542 MB, 35,009 weights, CPU only.
