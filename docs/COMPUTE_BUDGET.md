# Compute budget

Every compute-heavy step, measured on CPU. A number appears here only after it was measured. Reference laptop for planning: 8 cores, 16 GB RAM, no GPU.

## Measurements

| Step | Input | Wall clock | Peak memory | Threads | Machine | Date |
|---|---|---|---|---|---|---|
| Install, default `pip install -e .` | clean venv, Python 3.13 | 134 s | | | Linux, 2 cores, 7 GB, datacenter network | 6 Dec 2026 |
| Install, CPU PyTorch index then `pip install -e .` | clean venv | 21 s | | | same | 6 Dec 2026 |
| Segmentation methods on real nuclei, 32 methods x 50 images | BBBC038 StarDist subset, test | 4.5 min | under 1 GB | 1 (Node) | this sandbox, 2 CPU cores | 23 Dec 2026 |
| Batch by replicate in Chrome, 100 TIFFs of 512 x 512 x 3 | synthetic, known truth | 115 s | browser default | 1 worker | this sandbox, 2 CPU cores | 23 Dec 2026 |
| E9 3-D model training, 6,000 steps | BBBC050 train embryos | 114.5 min | 1,956 MB | 4 | GitHub ubuntu-latest runner, CPU | 22 Dec 2026 |
| E14 Cellpose 3 nuclei, 3-D, 6 diameters on validation plus test | BBBC050, 66 volumes | 4 h 3 min | 2,163 MB | 4 | GitHub ubuntu-latest runner, CPU | 22 Dec 2026 |
| E12 tracking: tune baselines, train TrackGNN-small 40 epochs, score | 3 C. elegans lineages, 270 frames each | 4 min 21 s | 542 MB | 2 | GitHub ubuntu-latest runner, CPU | 22 Dec 2026 |
| `bionuclei predict`, 2-D | 256 x 256 uint16 synthetic, 22 nuclei found | 6 to 7 s including start-up | | default PyTorch threads | same | 6 Dec 2026 |
| Local runtime, `predict_image` through the bridge and MCP | the user's 512 x 512 uint16 DAPI image, 56 nuclei found | 3 s per call after the server is up; restart after cancel reloads PyTorch | | default PyTorch threads | Linux, 2 cores, 7 GB | 16 Dec 2026 |
| Server worker, tiled 2-D inference and reports | 512 x 512 uint16 fixture | passes | under 470 MiB cgroup peak on main | 1 CPU | GitHub Actions, Docker, `--cpus=1` | CI on every change |
| Studio operations | 512² to 2048² | see `STATUS.md` performance table | | 1 (Node) | test machine | Studio stack |
| Studio organelles, 2-D, per module | 512 × 512 synthetic network | 0.3 to 0.9 s | 100 to 183 MiB (whole Node process) | 1 (Node 22) | Linux, 2-core Xeon | 10 Dec 2026 |
| Studio organelles, 3-D, per module | 256 × 256 × 30 synthetic network | mitochondria 4.6 s, Golgi 3.2 s, cristae 6.7 s, actin and microtubules 12.9 s, ER 18.8 s | 292 to 612 MiB | 1 (Node 22) | same | 10 Dec 2026 |
| Studio lysosome tracking | 2-D 256 × 256 × 50 frames, 60 tracks; 3-D 128 × 128 × 20 × 20 frames, 18 tracks | 2.3 s; 7.8 s | 172 MiB; 263 MiB | 1 (Node 22) | same | 10 Dec 2026 |
| Lab server load test, 1000 users open the Lab at once | 3000 requests (health, algorithm list, guest session), one address per user | all 3000 answered 200 in 9.6 s, p95 3.8 s | 1049 MB server peak, includes PyTorch and 2 running analyses | 1 uvicorn process, load generator on the same 2 cores | Linux, 2-core Xeon, 7 GB, `scripts/load_test_lab.py` | 15 Dec 2026 |
| Lab server load test, 1000 simultaneous uploads | BBBC039 sample (0.7 MB) each, production limits | 8 accepted and completed in 37 s, 992 refused with 429 and Retry-After within 8.3 s, health p95 138 ms, 0 failures | 1049 MB (2417 MB before the upload gate) | same | same | 15 Dec 2026 |
| Lab server load test, 200 simultaneous large uploads | 3200 × 3200 uint16 (19 MB) each | 4 accepted, 196 refused at once, health p95 9 ms; each accepted analysis about 2 to 4 min | 1367 MB with 2 analyses running | same | same | 15 Dec 2026 |
| Lab server load test after Studio 2.0, 1000 simultaneous uploads | BBBC039 sample each, production limits | 8 accepted and completed in 28.5 s, the rest refused with 429 and Retry-After, health p95 123 ms, 0 failures | 1056 MB | 1 uvicorn process, load generator on the same 2 cores | Linux, 2 cores, 8 GB, `scripts/load_test_lab.py` | 17 Dec 2026 |
| Single molecules on a real recording | 300 frames of 640 x 424, 166,718 spots | 106.5 s | not measured | 1 Node process | Linux, 2 cores, 8 GB, `scripts/validate_molecules_real.py` | 17 Dec 2026 |
| Real-data checks: tracking and spots | 20 frames of 700 x 1100, and 20 crops of 608 x 608 at 20 settings | 204 s in all | not measured | 1 Node process at a time | Linux, 2 cores, 8 GB, `scripts/validate_real_data.py` | 21 Dec 2026 |
| Studio nucleus tracking, in the page | Synthetic time-lapse, 320 × 240, 24 frames, 14 to 18 nuclei | 3.8 s | not measured | 1 worker (Chrome) | Linux, 2-core test machine | 16 Dec 2026 |
| BioImagingMCP workflow, segmentation step | BBBC039 sample, 696 × 520, trained model | 3.6 s | not measured | CPU, default threads | same | 16 Dec 2026 |

## Steps to reproduce the install measurement

```bash
python -m venv venv && . venv/bin/activate
python -m pip install --upgrade pip
# optional, CPU-only PyTorch, about 1 GB instead of 5.5 GB on Linux:
python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
python -m pip install -e .
bionuclei predict --input sample.tif --checkpoint bionuclei_bbbc039.pt --output out/
```

## Studio spatial statistics

Node on 2 CPU cores, 1 thread, 2048 x 2048 field, 60 px neighbour distance, 500 shuffles of four classes: 500 nuclei 0.02 s, 5,000 nuclei 0.23 s, 20,000 nuclei 5.2 s (525,963 pairs). The page waits while it runs.

## E11, the small network in the page

Training: 402 images, 30 epochs, 2 CPU cores, 2 threads, 12.6 minutes (about 22 s an epoch), peak memory 2.2 GB. Running it in Node on 1 thread: median 1.0 s for a test image (256 x 256 to 520 x 696).

## Not yet measured

- Seconds per 2-D image at 1024² and 2048² on the reference laptop.
- Any 3-D model step (M4). The Studio's classical 3-D organelle steps are measured above.
- Training minutes per epoch of the larger released model.
