# Licences and third-party components

BioNuclei's own code is MIT (`LICENSE`). This file lists what BioNuclei ships or depends on, and under which licence. Licences were read from each package's own metadata or licence file on 9 December 2026. "Not yet recorded" means it was not checked, not that it is unrestricted.

## Served by the website (copies kept in this repository)

| Component | Version | Licence | File | Used by |
|---|---|---|---|---|
| UTIF.js (Photopea) | 3.1.0, with changes marked "BioNuclei change" in the file | MIT | `docs/assets/vendor/UTIF-3.1.0.js`, licence `UTIF-LICENSE.txt` | Image Studio, Lab previews |
| fzstd | 0.1.1 | MIT | `docs/assets/vendor/fzstd-0.1.1.mjs` (the package's ES module, unchanged; SHA-256 1a901fc5…), licence `fzstd-0.1.1.LICENSE.txt` | zstd-compressed CZI in Image Studio |
| pako (inflate) | 1.0.11 | MIT | `docs/assets/vendor/pako_inflate-1.0.11.min.js`, licence `pako-LICENSE.txt` | Compressed TIFF decoding |
| supabase-js | 2.120.0 | MIT | `docs/assets/vendor/supabase-js-2.120.0.js`, licence `supabase-js-LICENSE.txt`. Taken from the npm package, whose SHA-512 matched the registry | Account sign-in on the analysis page |
| Red Hat Text | variable, latin, from @fontsource-variable/red-hat-text 5.3.1 | SIL Open Font License 1.1 | `docs/assets/fonts/LICENSE-red-hat-text.txt` | Site text |
| Inter | variable, latin | SIL Open Font License 1.1 | `docs/assets/fonts/LICENSE-inter.txt` | Fallback text face |
| Red Hat Display | variable, latin, from @fontsource-variable/red-hat-display 5.3.1 | SIL Open Font License 1.1 | `docs/assets/fonts/LICENSE-red-hat-display.txt` | Headings |
| Source Serif 4 | variable, latin | SIL Open Font License 1.1 | `docs/assets/fonts/LICENSE-source-serif-4.txt` | No longer used for headings; files kept for pages that may reference it |
| JetBrains Mono | variable, latin | SIL Open Font License 1.1 | `docs/assets/fonts/LICENSE-jetbrains-mono.txt` | Code |

The site loads no script, font or style from another domain. The People page shows GitHub avatars from github.com.

The Studio's organelle modules (`organelle-core.js`, `lysosome.js`, `mitochondria.js`, `ergolgi.js`, `cytoskeleton.js`, `organelle-ui.js`) are written for this repository and add no third-party code or dependency. They implement published methods (Frangi vesselness, Zhang and Suen thinning, simple-point thinning after Bertrand and Malandain, the Felzenszwalb and Huttenlocher distance transform, the Hungarian algorithm, the linear assignment tracking framework of Jaqaman et al. 2008, structure tensors). Their tests compare against SciPy, scikit-image and NumPy, which are test dependencies only.

## Python dependencies (installed, not copied)

| Package | Licence (package metadata) |
|---|---|
| numpy | BSD-3-Clause, with 0BSD, MIT, Zlib and CC0 parts |
| scipy | BSD-3-Clause |
| pandas | BSD-3-Clause |
| scikit-image | BSD-3-Clause |
| scikit-learn | BSD-3-Clause |
| tifffile | BSD-3-Clause |
| torch | BSD-3-Clause, with Apache-2.0, MIT, Zlib and other bundled parts |
| torchvision | BSD-3-Clause |
| PyYAML | MIT |
| tqdm | MPL-2.0 and MIT |
| filelock | MIT |
| fastapi (web extra) | MIT |
| uvicorn (web extra) | BSD-3-Clause |
| python-multipart (web extra) | Apache-2.0 |
| cryptography (web extra) | Apache-2.0 or BSD-3-Clause |
| Pillow | MIT-CMU |
| reportlab (web extra) | BSD |
| nd2 (optional) | BSD-3-Clause |
| imagecodecs (optional) | BSD-3-Clause |

## Model

| Item | Licence |
|---|---|
| Released checkpoint `checkpoint-bbbc039-v1` | MIT, as part of this repository's release |

## Datasets

| Dataset | Licence |
|---|---|
| BBBC039 (training and evaluation) | Not yet recorded here. Check the terms on the Broad Bioimage Benchmark Collection page before redistributing any image |
| Other evaluation datasets in `docs/DATASETS.md` | Not yet recorded here |
| BBBC038, fluorescence subset prepared by StarDist (E11, training and test; test split also scores the segmentation methods, `results/browser/segmentation_methods.json`) | CC0 1.0. Cite Caicedo et al. 2019, doi 10.1038/s41592-019-0612-7. Checked 16 Dec 2026 on https://bbbc.broadinstitute.org/BBBC038. Not redistributed here, only the trained weights are |
| Four LAS X files from the tests/artifacts folder of nimne/readlif, commit 9bfd7e5e (LIF reader test only) | GPL-3.0 project. Read by `tests/test_lif_reader.py` and `tests/browser/test_studio_lif.py` when `BIONUCLEI_LIF_SAMPLES` points to them; not stored or redistributed here. SHA-256 recorded in the test. |
| Animal_145_Slice_1_Right.nd2 from mapmanager/MapManagerCore-Data (ND2 reader test only) | GPL-3.0. Read by `tests/test_nd2_real_file.py` when `BIONUCLEI_ND2_SAMPLE` points to it; not stored or redistributed here. SHA-256 cc9ed4dd603022631ba26209b46ad743d50aaa902604f72a3dc732bb1bbb27fb. Checked 23 Dec 2026 |
| BBBC050, 3-D mouse embryo nuclei (E8 onward, training) | CC BY 3.0 Unported, licensor Akira Funahashi, commercial use allowed. Cite Tokuoka et al. 2020, npj Syst Biol Appl 6:32. Checked 16 Dec 2026 on https://bbbc.broadinstitute.org/BBBC050 |
| Cellpose 3, 'nuclei' model (E14 comparison only, never shipped or vendored) | Code and weights BSD-3-Clause (Stringer, Pachitariu et al., HHMI). The Cellpose training data includes non-commercial sets, which does not affect using it as a yardstick. Installed only in the E14 GitHub job. Checked 22 Dec 2026 |
| MSKCC confocal C. elegans nuclei tracks, 3 embryos (E12, tracking) | CC BY 4.0. Santella, Kovacevic, Bao and Hirsch, Zenodo doi:10.5281/zenodo.6460303. Cite Santella, Du and Bao 2014, BMC Bioinformatics 15:217, and Hirsch et al., MICCAI 2022. Only the lineage files are read, by HTTP range; nothing is copied into this repository. Checked 22 Dec 2026 on https://zenodo.org/records/6460303 |
| NIS3D, 3-D embryo nuclei (E8 onward, test only) | CC BY 4.0 (Zenodo record 10.5281/zenodo.11456029). Cite Zheng et al. 2023, NeurIPS Datasets and Benchmarks. Checked 16 Dec 2026 |
| BlastoSPIM (considered, not used) | No licence named on its download page as of 16 Dec 2026, so it is not used |

Datasets are downloaded by scripts and are not stored in this repository.

## Validation data and tools that are not shipped

| Item | Use | Licence |
|---|---|---|
| `bulk_water` recording, trackpy-examples (commit 09fb307) | Check of single-molecule tracking on real beads. Downloaded by the person who runs the script, not copied here | BSD-3-Clause or CC BY 3.0 |
| trackpy 0.7 | Independent reference in the same check, and in the tracking check | BSD-3-Clause |
| Fluo-N2DL-HeLa, first 20 frames of sequence 02, as shipped in trackastra | Check of nucleus tracking. Not copied here | trackastra is BSD-3-Clause. The images are Cell Tracking Challenge data, whose conditions require permission for public use outside the challenge. Numbers withdrawn until permission is given (D16) |
| Fluo-N2DL-HeLa tracking markers as polygons, most-ieeta/Cell-tracking-challenge | Human answers for the same check. Not copied here | No licence stated. Cell Tracking Challenge ground truth: same conditions, see D16 |
| FociRad test crops, github.com/Khaisang/FociRad | Dose-response check of spot counting. Not copied here | No licence stated |

## Optional tools named in the plans (not installed by default)

Cellpose, StarDist, InstanSeg and Trackastra are planned as optional comparisons. Their licences must be checked and added here before any of them is used.

## Used only to test the CZI and ND2 readers (not shipped)

| Package | Licence | Use |
|---|---|---|
| pylibCZIrw (Zeiss) 7.0.0 | LGPL-3.0 | Writes the synthetic CZI files in `tests/data/czi` (`scripts/make_czi_fixtures.py`). Only its output, random pixels, is kept. |
| ome-types 0.7.0, with xmlschema and xsdata | MIT | Test-only (`test` extra; xmlschema is listed there too, because ome-types needs it to validate). `tests/test_ome_tiff_export.py` checks Studio's OME-TIFF metadata against the OME 2016-06 schema bundled with ome-types. The test is skipped when it is not installed. |

| ome-zarr 0.21.0, zarr 3.5.0, numcodecs 0.18.0 | BSD-2-Clause, MIT, MIT | Used only by `scripts/make_zarr_fixtures.py` to write the synthetic OME-Zarr test datasets in `tests/data/zarr`; not shipped and not needed to run the tests. Studio's zarr reader and its Blosc and LZ4 decoders were written for Studio. |
| BioImagingMCP demo videos, posters and captions (`docs/assets/video/bioimagingmcp/`), copied from github.com/BurhanAbdullah/Bioimaging-MCP commit f2bf8ef | MIT (same author) | Shown on `biomcp.html`. Terminal replays of real command output on that project's example files. |
| liffile 2026.12.12 | BSD-3-Clause | Optional reference reader that `tests/test_lif_reader.py` compares Studio's LIF reader with, when installed. Studio's reader was written from the file structure, not from liffile's or readlif's code. |
| nd2 0.12.1 | BSD-3-Clause | Reference reader that `tests/test_browser_formats.py` compares Studio's ND2 reader with. Studio's reader follows its chunk and CLX-lite layout. |

