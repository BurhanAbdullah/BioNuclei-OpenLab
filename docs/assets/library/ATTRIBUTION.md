# Image library: sources and licences

Every microscopy image on the site is listed here with its source, licence and any change made for display. No image on the site is generated or simulated unless its caption says so. Machine-readable list: `library.json`.

## BBBC039 (homepage viewer, Results page)

- Files: `../showcase/showcase_raw.webp`, `showcase_truth.webp`, `showcase_prediction.webp`, `sample_bbbc039.tif`.
- Source: Broad Bioimage Benchmark Collection, BBBC039, https://bbbc.broadinstitute.org/BBBC039. U2OS cells, Hoechst stain.
- Licence: CC0 1.0 (public domain).
- The prediction outlines are BioNuclei output on the held-out test image IXMtest_K05_s9, chosen because its score is closest to the test-split median. See `../showcase/showcase.json`.

## BBBC038 (Datasets, Results and BBBC038 pages)

- Files: `bbbc038-*.webp`, six images from the stage 1 test set.
- Source: Broad Bioimage Benchmark Collection, BBBC038v1, https://bbbc.broadinstitute.org/BBBC038. Caicedo et al., Nature Methods 16, 1247 to 1253 (2019).
- Licence: CC0 1.0. The page states: "To the extent possible under law, the various contributors of the imagesets have waived all copyright and related or neighboring rights to BBBC038v1."
- Display changes: a square centre crop resized to 480 px. Greyscale fluorescence images also get a percentile contrast stretch (0.5 to 99.8) so dim images are visible. The originals are unchanged in the dataset. Each source file's SHA-256 is in `library.json`.
- Descriptions say only what is visible. BBBC038 records stains per project group, not per image, so no stain is named for any single image.

## Banners and product tiles (`../banners/`)

Sources (all distributed with scikit-image 0.26 as `skimage.data` samples; licences as stated in the scikit-image API docs, https://scikit-image.org/docs/stable/api/skimage.data.html):

- `kidney`: mouse kidney tissue, 3-D confocal stack, 16 planes, three channels. "This image was acquired by Genevieve Buckley at Monasoh Micro Imaging in 2018. License: CC0".
- `lily`: lily of the valley root section, four fluorescence channels. Same author and licence (CC0).
- `human_mitosis`: human cell nuclei in mitosis. "Copyright David Root. Licensed under CC-0".
- `cells3d` was checked and not used: no licence is stated.

Files and display changes (pixel data in the sources is unchanged):

- `hero-tissue.webp` (homepage header): kidney maximum projection, lily composite and kidney depth-coded projection, side by side.
- `header-lily.webp` (page headers): lily composite.
- `strip.webp` (homepage image band): kidney, lily, mitosis, kidney depth code and the BBBC039 test image.
- `tile-studio.webp`: kidney projection. `tile-lab.webp`: mitosis. `tile-analyses.webp`: lily. `tile-results.webp`: BioNuclei outlines on the BBBC039 test image (`showcase_prediction.webp`).
- Processing: per-channel percentile stretch (0.5 to 99.8), gamma 0.85 to 0.95, one display colour per channel added together; maximum projection over z for the kidney; the depth code colours each z plane with the turbo colour map and keeps the brightest; the mitosis image uses the inferno colour map; BBBC039 uses a blue look-up table. Resized and cropped to fit.
- `gallery-*.webp` (Gallery page): kidney projection, kidney depth code, lily composite, mitosis, BioNuclei outlines on BBBC039, and BBBC038 `472b1c5ff9` in its original colours.
- These images are product visuals. They are not BioNuclei results, except `tile-results.webp`.

## Checked and not used

- BBBC021 (MCF7, DAPI, actin, tubulin): the page states the images are copyright AstraZeneca and names no open licence. Not used.
