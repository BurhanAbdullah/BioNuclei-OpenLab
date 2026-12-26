# Optional model: DSB2018 fine-tune

Not the default. Use: `bionuclei predict ... --checkpoint bionuclei_dsb2018_ft.pt`

- Start: E4 intensity-randomised checkpoint. 2,500 steps, batch 8.
- Data: `dsb2018.zip` from the StarDist 0.1.0 release. 400 training images; 47 held out from `train` to choose the decoder; 50 `test` images scored.
- Decoder (stored in the checkpoint): 8-fold test-time averaging, boundary weight 0.5, seed_h 0.05.
- Test: Dice 0.932, AJI 0.798, F1@0.5 0.899. StarDist 2D_versatile_fluo: 0.915, 0.805, 0.910.
- Limits: one run, one dataset; about 8x slower; not checked on BBBC039, so it may be worse than the released model there.
- `scripts/dsb2018/` holds the scripts as run, with local paths that need editing.
