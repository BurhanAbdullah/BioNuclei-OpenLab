# E8 protocol: 3-D nuclei baseline and evaluation rules

Frozen on 16 December 2026, before any E8 or E9 result existed. E9 (the small learned 3-D model) is scored with exactly these rules. A change to this file after results exist is a new protocol version, and the old results stay reported.

Status of everything evaluated here: **Experimental**. No 2-D number is reused.

## Data

| Dataset | Licence | Role | Split |
|---|---|---|---|
| BBBC050 (mouse embryos, H2B) | CC BY 3.0 | Training domain | `configs/3d/bbbc050_split.json`: 99 training volumes (9 embryos), 22 validation volumes (Emb06, Emb11, drawn with seed 20261216), 44 test volumes (official test embryos Emb1 to Emb4) |
| NIS3D (zebrafish, fly, mouse embryos) | CC BY 4.0 | Unseen test domain | All samples. Never used for training, tuning or model selection |

Splits are by embryo or sample, never by time point, slice or patch. A test checks that no embryo appears in two parts.

The BBBC050 test embryos come from another microscope (CV1000), another fluorophore (H2B-mCherry) and a 2.0 µm z step. That is a shift in itself, so BBBC050 test results are reported as "held-out embryos, shifted acquisition", not as in-domain.

## Ground truth

- BBBC050: `GroundTruth_QCANet`, one integer per nucleus.
- NIS3D: `GroundTruth.tif` (or `gt.tif`). `ConfidenceScore.tif` value 1 marks undefined regions. Following the NIS3D authors, ground-truth objects in undefined regions are not counted, and a prediction with more than half its voxels there counts as neither a true nor a false positive.

## Grid

BBBC050 volumes are scored as stored. NIS3D volumes are resampled to the BBBC050 training voxel size (z 1.75, y 0.8, x 0.8 µm): linear for the image, nearest for labels and confidence. The voxel size comes from each sample's `Info.txt`. A sample whose voxel size cannot be read is reported as "not evaluated: voxel size unknown". If a resampled volume has more than 400 million voxels, only its central block of 64 × 512 × 512 voxels is scored. Both methods see the same grid and the same block.

## Methods in E8

1. **Classical 3-D**: `src/bionuclei/three_d/classical.py`, a port of the Studio's `segment3d` with the Studio defaults (smoothing sigma 1 px in X and Y, one Otsu threshold over the volume, 26-connected labelling, minimum volume 200 voxels). No tuning on any split. A test checks the port against the JavaScript on the same volume.

StarDist 3-D and Cellpose 3-D are not in E8. Their CPU installation is heavy. They can be added later as E8b under this protocol.

## Metrics, per volume

A prediction matches a ground-truth object when IoU > 0.5 (unique above 0.5).

- Object F1 = 2 TP / (2 TP + FP + FN), with precision and recall
- Mean IoU over matched pairs
- Count relative error = |predicted count − true count| / true count
- Foreground Dice (semantic, ignoring undefined voxels)

Code: `src/bionuclei/three_d/metrics.py`.

## Summary and intervals

For each split and method: the mean of per-volume scores, pooled F1 over all objects, and 95% intervals from 2000 bootstrap draws with seed 42. Volumes of one embryo are correlated, so the bootstrap resamples whole embryos, not volumes. This differs from `scripts/bootstrap_metrics.py` (which resamples images and has fixed metric names) and that script stays unchanged. NIS3D has one volume per sample, so each sample is reported on its own, with no interval.

## Decision rule for E9

E9 is reported as better than the classical baseline on a split only if the lower 95% bound of its mean object F1 is above the classical mean F1. Otherwise the result is reported as "no evidence of improvement", and losses are reported as losses.

## About the "error under 2%" request

No method can be guaranteed under 2% error on every image. These results report measured errors with intervals on named data. Nothing here supports a general error bound.

## Outputs

`results/3d/E8/`: `per_volume.csv` (one row per volume and method), `summary.json`, `score_run.json` (commit, data checksums, wall-clock time, peak memory, threads).
