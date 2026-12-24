# BioNuclei

**Open software to find, measure and check nuclei in fluorescence microscopy images.** It runs in your browser or on your own computer.

[Website](https://burhanabdullah.github.io/BioNuclei-OpenLab/) · [Open Studio](https://burhanabdullah.github.io/BioNuclei-OpenLab/bionuclei-studio.html) · [Assistant guide](https://burhanabdullah.github.io/BioNuclei-OpenLab/studio2-guide.html) · [Validation](docs/VALIDATION.md) · [Limitations](docs/LIMITATIONS.md)

![Image Studio with outlined nuclei and the Layers panel](docs/assets/screenshots/studio/layers-panel.webp)

| Tool | What it does | Where it runs | Status |
|---|---|---|---|
| **Studio 1.x** | Open TIFF stacks, outline or paint nuclei, measure, export | Your browser | Tested. Foci, chromatin, organelles and tracking are Experimental |
| **Studio 2.0** | The same, plus an assistant: ask in words, approve the plan, read a summary | Your browser | Tested. It uses the same analysis tools, with the same statuses |
| **Local runtime** | Runs the trained model and six BioImagingMCP tools for Studio 2.0 | Your computer | Experimental |
| **Lab** | Trained model, measurements and a report for one image | Our server, after you agree | Tested |
| **Command line** | `bionuclei predict` and `evaluate` | Your computer | Tested |

Foci, chromatin, organelles and tracking are checked on synthetic images only. Nothing here is for clinical diagnosis.

### How well the trained model does

| Test | Images | Dice | AJI |
|---|---|---|---|
| BBBC039, held-out images like the training set | 50 | 0.970 | 0.873 |
| BBBC038, independent and more varied | 670 | 0.753 | 0.550 |

It does clearly worse on images unlike its training set. Check the outlines on your own images, and score it against your own labels with `bionuclei evaluate`.

### Studio 2.0 with the trained model on your computer

```bash
python -m pip install "bionuclei[runtime] @ git+https://github.com/BurhanAbdullah/BioNuclei-OpenLab"
bionuclei-runtime fetch-model
bionuclei-runtime                 # prints a pairing code to type in Studio 2.0
```

The assistant itself needs no installation. See [`docs/LOCAL_RUNTIME.md`](docs/LOCAL_RUNTIME.md) and [`docs/IMAGE_STUDIO.md`](docs/IMAGE_STUDIO.md).

> **Scientific status:** active research. The repository began as BioNuclei-DomainRobust, a study of whether nuclear segmentation stays reliable when the images change. Experiments E1 to E7 are kept with their evidence. The benchmark is **not declared complete**: the final reporting and audit steps are still open.

## Quick start

### Users

Start with [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md). The package provides a `bionuclei` CLI for local prediction and evaluation.

```bash
python -m venv .venv
. .venv/bin/activate            # Windows: .venv\Scripts\activate
python -m pip install --upgrade pip setuptools   # the copies bundled with Python can have known CVEs
# CPU-only PyTorch: about 1 GB instead of 5.5 GB on Linux (same 22 nuclei found on our test image)
python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
python -m pip install -e .
bionuclei doctor                # checks Python, packages, CPU, memory, disk and the model
bionuclei demo                  # segments a synthetic sample image end to end
```

No GPU is needed. On a 2-core Linux machine, installing with the CPU wheel and running a first prediction took 28 seconds (measured 6 December 2026, `docs/COMPUTE_BUDGET.md`), not counting the one-time model download.

Prediction downloads the released checkpoint on first use and checks its SHA-256 (`src/bionuclei/model_registry.json`). Pass `--checkpoint` to use your own copy:

```bash
bionuclei predict --input my_fluorescence_image.tif --output results/
```

### Docker (CPU only)

```bash
docker build -f docker/Dockerfile.cpu -t bionuclei:cpu .
docker run --rm bionuclei:cpu doctor
docker run --rm -v "$PWD:/data" bionuclei:cpu predict --input /data/image.tif --output /data/results
```

The image contains CPU PyTorch only and the hash-checked released checkpoint, so it runs offline and as a non-root user.

Evaluation requires ground truth:

```bash
bionuclei evaluate \
  --input my_fluorescence_image.tif \
  --ground-truth ground_truth.png \
  --checkpoint model.pt \
  --output evaluation/
```

See [Quantitative measurement units](docs/QUANTITATIVE_UNITS.md) for the calibration hierarchy, µm/nm conventions, anisotropic-pixel handling, output column units and limitations.

The current local prediction bundle contains:

```text
results/
├── segmentation_mask.tif
├── overlay.tif
├── measurements.csv
├── results.json
└── provenance.json
```

`segmentation_mask.tif` contains integer-labelled predicted instances. `measurements.csv` contains per-instance area, centroid and bounding-box measurements. `results.json` contains the structured prediction summary. `provenance.json` records execution metadata. The local evaluation command currently reports Dice, IoU and Boundary-F1; the research benchmark pipeline remains authoritative for the complete protocol and AJI analysis.

The trained checkpoint is published as the release [`checkpoint-bbbc039-v1`](https://github.com/BurhanAbdullah/BioNuclei-OpenLab/releases/tag/checkpoint-bbbc039-v1). There is no Release 1.0 of the package yet.

### Researchers

Start with:

1. [`docs/EXPERIMENT_MATRIX.md`](docs/EXPERIMENT_MATRIX.md) — experiment definitions and gates.
2. [`docs/RESEARCH_PROTOCOL.md`](docs/RESEARCH_PROTOCOL.md) — scientific protocol.
3. [`docs/DATASETS.md`](docs/DATASETS.md) — dataset roles and provenance.
4. [`docs/VALIDATION.md`](docs/VALIDATION.md) — validation rules.
5. [`docs/PROGRESS.md`](docs/PROGRESS.md) — verified progress and evidence.
6. [`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md) — final release gate.

## What is being studied?

The central question is:

> **Can nuclear instance segmentation remain useful when the imaging domain changes?**

Fluorescence datasets can differ in acquisition conditions, biological context, staining, intensity distribution, morphology and imaging characteristics. A model that performs well in its development domain may therefore fail when transferred elsewhere.

BioNuclei treats this as a controlled scientific problem rather than as a single benchmark number.

## Scientific workflow

```text
BBBC039 source domain
        |
        v
Source-domain baseline
        |
        v
Frozen zero-shot transfer
        |
        v
S-BIAD634 target domain
        |
        v
Domain-shift / failure diagnosis
        |
        v
Evidence-driven robustness method
        |
        v
Ablations + strong baselines
        |
        v
Few-shot adaptation
        |
        v
Independent external validation
        |
        v
Uncertainty / failure analysis
        |
        v
Clean-environment reproduction
```

The order is intentional. The robustness intervention should be justified by measured failure mechanisms rather than selected only because an architecture appears promising.

## How the model works

The current scientific substrate is a compact **Boundary U-Net**. It predicts three semantic classes:

- background
- nuclear interior
- boundary

Semantic predictions are converted into individual nuclear instances by explicit post-processing. Measurements are generated by scientific Python code, not by a language model.

```text
Fluorescence image
       |
       v
Normalization
       |
       v
Boundary U-Net
       |
       v
Background / interior / boundary prediction
       |
       v
Instance separation
       |
       +-----------------------+
       |                       |
       v                       v
Instance mask          Per-instance measurements
       |                       |
       +-----------+-----------+
                   v
          Structured outputs
                   |
                   v
       Provenance / validation
```

## Experiment phases

| Phase | Purpose | Verified status |
|---|---|---|
| **E1** | Source-domain BBBC039 baseline | Verified baseline artifact retained |
| **E2** | Zero-shot target transfer | Verified |
| **E3** | Domain-shift diagnosis | Verified execution/profile; biological group claims remain restricted |
| **E4** | Robustness intervention | Verified |
| **E5** | Ablations and strong baselines | Verified aggregate integrity gate |
| **E6** | Few-shot adaptation | **Verified aggregate** from finalizer run `34312833206`; standardized fractions from source run `34208190019` |
| **E7** | Independent validation | **Verified PASS**, run `34312920549` on independent BBBC038 |
| **Uncertainty/failure** | Image-level uncertainty and failure analysis | **Verified PASS**, run `34312853905`, artifact `10088988731` |
| **Clean environment** | Clean-environment reproduction | **Verified PASS**, run `34312877852` |
| **Permanent package** | Versioned checkpoint/release asset | Checkpoint released as `checkpoint-bbbc039-v1`. **Open** for the package |
| **Final audit/reporting** | Complete scientific/reproducibility closure | **Open** |

A phase is not considered scientifically complete merely because its code executes successfully. The evidence, protocol and reporting gates must also pass.

## Datasets

| Dataset | Role |
|---|---|
| **BBBC039** | Source-domain training and controlled evaluation |
| **S-BIAD634** | Cross-domain target evaluation |
| **S-BSST265** | Broader cross-domain robustness direction |
| **BBBC038** | Reserved independent external validation |
| **ORION-CRC / HTAN** | Longer-term multimodal biological validation direction |

Raw third-party datasets are not redistributed by this repository. Users must obtain them from their authoritative sources and follow applicable access and license terms. Dataset manifests, hashes and roles are documented in [`docs/DATASETS.md`](docs/DATASETS.md).

## Evidence and reproducibility

Every important scientific result should be reconstructable from:

- repository commit
- experiment configuration
- dataset identity and manifest
- random seed
- model checkpoint
- evaluation command
- machine-readable outputs
- statistical analysis and confidence intervals where appropriate
- provenance metadata

The project maintains failed-run records and anomalies instead of silently replacing them.

A green CI workflow demonstrates that the software workflow executed. It does **not** by itself establish scientific superiority.

## Current verified release gate

As of **2026-09-09**, the latest repository commit is `2dba10e614bc5efc9bc4de66994c7c920d6667cb`. The verified E6 finalizer run `34312833206` produced the machine-readable aggregate artifact `e6-external-few-shot-final-34312833206` (artifact `10088980217`, digest `sha256:fad1b13ae05cfcb4cfa7f958a61b027ff84751d1ff980a6d6c5d1794106f7c34`). Its aggregate is explicitly pinned to the four standardized E6 fraction artifacts from source run `34208190019` and records immutable dataset/config/checkpoint provenance, seed 42, 20 epochs, activation checkpointing and fail-closed leakage checks.

E7 independent BBBC038 validation passed in run `34312920549`. The E6/E7 uncertainty and failure analysis passed in run `34312853905`, retaining 10,000 bootstrap resamples and image-level failure evidence in artifact `10088988731` (digest `sha256:0cbef10c50d7c254a38bf2c865d20dcac4c420010171af70a44e0e266c85d6a7`). Clean-environment reproduction passed in run `34312877852`.

**Open gates:** package release; complete final experiment-manifest/reporting closure; final literature/novelty audit; full traceability of every reported table/figure/number; and final scientific/reproducibility audit. No Release 1.0 or biological-superiority claim is made until those gates pass.

See [`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md) and [`docs/PROGRESS.md`](docs/PROGRESS.md) for the authoritative gate records.

## Installation and development

Clone and install:

```bash
git clone https://github.com/BurhanAbdullah/BioNuclei-OpenLab.git
cd BioNuclei-OpenLab
python -m pip install -e .
```

Run tests:

```bash
python -m pytest
```

The website is static and lives in `docs/`. After changing anything in `docs/assets/`, run `python scripts/stamp_assets.py`.

CPU inference is the default. If the installed PyTorch environment supports CUDA:

```bash
bionuclei predict \
  --input image.tif \
  --checkpoint model.pt \
  --output results/ \
  --device cuda
```

The CLI currently expects a 2-D fluorescence image and a compatible checkpoint. See [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) for the complete end-user path.

## Repository structure

```text
BioNuclei-OpenLab/
├── src/bionuclei/        Reusable scientific package and CLI
├── configs/              Experiment configurations
├── scripts/              Reproducibility, training and evaluation entry points
├── tests/                Unit and integration tests
├── docs/                 Research, validation and user documentation
├── data/                 Local dataset mount points; raw data are gitignored
└── outputs/              Local experiment outputs and curated evidence
```

## Scientific integrity rules

### Scientific software remains authoritative

The segmentation, measurement and evaluation operations are executable scientific code. Generated language must not substitute for quantitative measurement.

### Evidence precedes claims

A successful run is not automatically a scientific result. Results must survive validation, comparison, statistical review and reproducibility checks.

### Provenance is part of the result

A number without its dataset, configuration, code version and artifact provenance is incomplete evidence.

### Test data remain isolated

The final evaluation protocol must prevent target/test leakage and test-set tuning.

### Anomalies remain visible

Unexpected results, failed experiments and implementation problems are documented and investigated rather than hidden.

## BioImagingMCP relationship

[BioImagingMCP](https://github.com/BurhanAbdullah/BioImagingMCP) connects scientific programs to assistants and scripts through the Model Context Protocol. BioNuclei ships its own MCP server, `bionuclei-mcp`, with six tools: `inspect_image`, `predict_image`, `evaluate_image`, `compute_instance_metrics`, `load_result_summary` and `read_provenance`.

```text
Studio 2.0  ->  bionuclei-runtime  ->  bionuclei-mcp  ->  BioNuclei engine
(browser)       (your computer)        (MCP server)       (model, measurements)
```

Steps that compute need your approval, and the runtime refuses them without it. [`docs/validation/biomcp_workflow_e2e.json`](docs/validation/biomcp_workflow_e2e.json) records a full run on one public image. Repeat it with `python scripts/run_biomcp_workflow.py`. The assistant chooses steps. Scientific code does the measuring.

Status of each part:

| Component | Intended role | Status |
|---|---|---|
| **BioNuclei** | Robust bioimaging research and validation | Active research |
| **BioImagingMCP** | Agent-to-tool interoperability | Experimental, in its own repository |
| **BioFM** | Domain-aware bioimaging foundation models | Future research direction |
| **BioWF** | Reproducible workflow composition/execution | Future research direction |
| **BioSkills** | Reusable validated scientific procedures | Future research direction |

## Documentation map

### Users

- [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md)
- [`docs/DATASETS.md`](docs/DATASETS.md)

### Researchers

- [`docs/EXPERIMENT_MATRIX.md`](docs/EXPERIMENT_MATRIX.md)
- [`docs/RESEARCH_PROTOCOL.md`](docs/RESEARCH_PROTOCOL.md)
- [`docs/VALIDATION.md`](docs/VALIDATION.md)
- [`docs/PROGRESS.md`](docs/PROGRESS.md)
- [`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md)
- [`docs/NOVELTY_AUDIT_2026-08-15.md`](docs/NOVELTY_AUDIT_2026-08-15.md)

### BioImagingMCP direction

- [`docs/BIOMCP_MANIFESTO.md`](docs/BIOMCP_MANIFESTO.md)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/ROADMAP.md`](docs/ROADMAP.md)
- [`docs/biomcp/README.md`](docs/biomcp/README.md)

### Website

- [`docs/index.html`](docs/index.html)
- [`docs/bionuclei.html`](docs/bionuclei.html)
- [`docs/research.html`](docs/research.html)
- [`docs/biomcp.html`](docs/biomcp.html)

## License

Code in this repository is released under the MIT License. Third-party datasets retain their original licenses and access conditions.

## Repository

[GitHub](https://github.com/BurhanAbdullah/BioNuclei-OpenLab)
