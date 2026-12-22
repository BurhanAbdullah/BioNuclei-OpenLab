# E10: E9 against Cellpose 3 'nuclei' in 3-D, on BBBC050

Status: **protocol frozen** on 22 December 2026, before any Cellpose run on BBBC050. Settings: `configs/3d/e10.json`.

- **Question:** on the same test embryos and with the same metric (object F1 at IoU 0.5, per volume), is E9 better than a widely used pretrained nucleus model?
- **Comparator:** Cellpose 3, `nuclei` model, pretrained and not fine-tuned. It runs in 3-D mode with each part's real voxel shape (z is 2.19 times coarser than xy on validation, 2.5 times on test). The diameter is chosen on the validation embryos from 8, 12, 16, 20, 24 and 30 pixels.
- **E9** is not run again: its retained test rows in `results/3d/E9/per_volume.csv` are paired with Cellpose's rows by volume.
- **Decision:** a 95% interval of the mean paired difference (E9 minus Cellpose), from 2,000 bootstrap resamples of whole test embryos. E9 is better if the interval is above 0, Cellpose is better if it is below 0, and otherwise there is no clear difference. Pooled F1, and pooled F1 on the late volumes, are reported for both without a decision.
- **Not compared, and why:** Cellpose-SAM, whose ViT-L backbone is very slow on CPU, is left for a later arm. StarDist publishes no general 3-D nucleus model, so a fair StarDist arm would need training on BBBC050 first.
- **Limits:** one dataset and four test embryos. Cellpose is used out of the box, while E9 was trained on this dataset's training embryos. That is the realistic choice a user faces, not a contest between architectures. A fine-tuned Cellpose arm would answer the architecture question.
