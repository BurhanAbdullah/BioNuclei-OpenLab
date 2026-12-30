# E11: a small network that runs inside the page

Status: **Experimental**. Tested on 50 real images that it had not seen. This is not the released BioNuclei model, which is larger, and its frozen results are unchanged.

## Question

Can a network small enough to run in a browser tab outline nuclei better than Studio's classical method on real images?

## Method

- **Data**: the fluorescence subset of BBBC038 (Data Science Bowl 2018) that StarDist publishes as `dsb2018.zip`, release 0.1.0. CC0. 447 training and 50 test images with expert outlines.
- **Split**: every 10th training image was kept for validation (45). The 50 test images were scored once, after every choice was made.
- **Model**: a U-Net with 12, 24 and 48 channels and 66,723 weights. It predicts background, inside and border. The insides are seeds that grow over each nucleus.
- **Training**: 30 epochs on 2 CPU cores, 12.6 minutes, 2.2 GB of memory. No graphics card. The epoch (21) and two cut-offs were chosen on the validation images.
- **In the page**: 133 kB, plain JavaScript in a worker, no library, no upload. Its output differs from PyTorch by at most 0.0033 in probability.

The choices are in `configs/browser/e11.json`, the training log in `results/browser/e11_training.json` and every test image in `results/browser/e11_test.json`.

## Result on the 50 test images (2,460 nuclei)

| | Small network | Classical, default settings |
|---|---|---|
| F1 at IoU 0.5, all nuclei together | 0.867 | 0.726 |
| Mean AP at IoU 0.5 | 0.826 | 0.623 |
| Median Dice | 0.941 | 0.891 |
| Nuclei found | 2,222 | 2,029 |

The network had the higher F1 on 46 images, the lower on 1 and the same on 3.

## Teach by painting, on real images

On the 45 validation images, with strokes on about 0.6% of the pixels taken from the expert outlines by a program, the median Dice was 0.923, against 0.901 for the classical method. On the worst tenth of images it was 0.850 against 0.698. Record: `results/browser/teach_real.json`.

## Limits

- The images come from a limited set of laboratories and microscopes, and training and test images can come from the same experiment. Images from elsewhere may score lower.
- It knows 8-bit fluorescence images with nuclei of about 10 to 60 pixels. Larger nuclei are shrunk first when you choose so.
- It misses, merges or splits nuclei, mostly in crowded fields. Check the outlines.
- These numbers cannot be compared with the released model's results, which use another protocol.

## Repeat it

```
python scripts/train_browser_model.py train  --data dsb2018 --checkpoint e11.pt
python scripts/train_browser_model.py export --checkpoint e11.pt
python scripts/train_browser_model.py test   --data dsb2018 --checkpoint e11.pt
python scripts/validate_teach_real.py --data dsb2018
```

Cite: Caicedo et al. 2019, Nature Methods, doi 10.1038/s41592-019-0612-7, and image set BBBC038v1 from the Broad Bioimage Benchmark Collection.
