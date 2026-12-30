# E9 results: a small 3-D model against classical 3-D segmentation, on BBBC050

Run on 22 December 2026 on GitHub's CPU runners (run 51028114801, commit `26e7c9b`). Protocol: `E8_PROTOCOL.md`. Settings: `configs/3d/e9.json`, frozen before any volume was seen. Retained files: `results/3d/E8/` and `results/3d/E9/`, transcribed unchanged from the run's log. The checkpoint is in the run's `e9-results` artifact, SHA-256 `a74110434465228a74fdb3e68a979a62c82ab9b3907701199799a2080f7ca727`.

## Result

The test embryos were scored once. Object F1 matches nuclei at IoU 0.5. Intervals come from 2,000 bootstrap resamples by embryo.

| Test: 4 embryos, 44 volumes, 437 nuclei | Classical 3-D (E8) | E9 model |
|---|---|---|
| Mean object F1 per volume (95% interval) | 0.533 (0.385 to 0.682) | **0.929 (0.891 to 0.959)** |
| Pooled F1, every nucleus counted once | 0.402 | **0.810** |
| Precision, mean per volume | 0.596 | 0.951 |
| Recall, mean per volume | 0.509 | 0.913 |
| Matched IoU, mean | 0.537 | 0.810 |
| Count error, mean relative | 18.8% | 4.9% |

**Decision rule** (set before training): E9 counts as better only if the lower 95% bound of its mean F1 is above the classical mean F1. Here 0.891 is above 0.533, so **E9 is better than the classical baseline on BBBC050**. On the validation embryos it was also better, at 0.943 against 0.562.

## Where it fails

The per-volume mean flatters both methods, because early volumes hold only 2 to 4 nuclei. Pooled by stage (true positives, false positives, false negatives from `per_volume.csv`):

| Stage | Classical F1 | E9 F1 |
|---|---|---|
| Early, t001 to t151 | 0.689 | 1.000 |
| Middle, t201 to t351 | 0.497 | 0.935 |
| Late and crowded, t401 to t501 | 0.318 | **0.744** |

In the late volumes E9 misses about a third of nuclei: 99 of 304 missed and 42 false detections. Crowded, touching nuclei remain the open problem.

## What this does and does not show

- It holds for one dataset: early mouse embryos, two microscopes, H2B labels, up to 53 nuclei per volume. It says nothing about tissue, organoids or other organisms.
- There are four test embryos, so the intervals are rough.
- It is not compared with Cellpose 3-D, StarDist 3-D or PlantSeg. Calling it better than those would need that comparison (planned as E10). This result supports only "better than our classical 3-D baseline on BBBC050".
- Status in the product stays **Experimental**: one dataset is not enough for Tested.

## Compute

114.5 minutes of training on 4 threads, peak memory 1,956 MB, 350,315 weights, CPU only. Scoring took under a minute.
