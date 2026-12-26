# Optional model: DSB2018 fine-tune

Not the default. Use: `bionuclei predict ... --checkpoint bionuclei_dsb2018_ft.pt`

- Start: E4 intensity-randomised checkpoint. 2,500 steps, batch 8.
- Data: `dsb2018.zip` from the StarDist 0.1.0 release. 400 training images; 47 held out from `train` to choose the decoder; 50 `test` images scored.
- Decoder (stored in the checkpoint): 8-fold test-time averaging, boundary weight 0.5, seed_h 0.05.
- Test: Dice 0.932, AJI 0.798, F1@0.5 0.899. StarDist 2D_versatile_fluo: 0.915, 0.805, 0.910.
- Limits: one run, one dataset; about 8x slower; lower Dice than the released model on BBBC039.
- `scripts/dsb2018/` holds the scripts as run, with local paths that need editing.

## BBBC039 official test split (50 images)

- Released: Dice 0.970, AJI 0.873.
- Fine-tune, single pass (no test-time averaging): Dice 0.956, AJI 0.871.
- Full 8-fold averaging was only run on 4 images, so it is not reported.
- Data came from a GitHub copy (andrewdark1/BBBC039); the released model reproduced its published scores on it.

The released model stays the default.
