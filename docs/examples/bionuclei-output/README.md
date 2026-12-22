# BioNuclei output example

The five files of one real run: the released model (`checkpoint-bbbc039-v1`, SHA-256 `7209a699…`) on the public BBBC039 sample image, [`sample_bbbc039.tif`](../../assets/showcase/sample_bbbc039.tif), run on a CPU on 17 December 2026. It found 131 nuclei. Experts outlined 142 in the same image.

| File | What it holds |
|---|---|
| `results.json` | Summary of the run |
| `measurements.csv` | One row per nucleus |
| `provenance.json` | Model, settings, software and time. The paths are those of the computer that ran it |
| `segmentation_mask.tif` | Each nucleus has its own number |
| `overlay.tif` | Outlines on the image |

The two TIFF files were compressed without loss to make the download smaller. Their pixel values are unchanged.

One image is an example, not a benchmark. The benchmark is on the [results page](https://burhanabdullah.github.io/BioNuclei-OpenLab/results.html).

## Run it yourself

```bash
bionuclei predict \
  --input sample_bbbc039.tif \
  --checkpoint bionuclei_bbbc039.pt \
  --output results/
```

Image: BBBC039 v1, Broad Bioimage Benchmark Collection, CC0 1.0.
