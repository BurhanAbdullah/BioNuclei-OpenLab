# E14 results: E9 against Cellpose 3 'nuclei' in 3-D, on BBBC050

Run on 22 December 2026 on GitHub's CPU runners (run 51056275264, under its first name, E10), Cellpose 3.1.1.3. Protocol: `E14_PROTOCOL.md`, frozen before any Cellpose run. Retained: `results/3d/E14/`, transcribed unchanged from the run's log.

## Result

The diameter was chosen on validation: 24 px (validation mean F1 0.261; the grid ran from 8 to 30 px). The test was scored once, 44 volumes in 4 embryos.

| Test | Cellpose 3 nuclei | E9 |
|---|---|---|
| Mean object F1 per volume (95% interval) | 0.307 (0.247 to 0.349) | 0.929 (0.891 to 0.959) |
| Pooled F1 | 0.408 | 0.810 |
| Pooled F1, early (t001 to t151) | 0.020 | 1.000 |
| Pooled F1, middle (t201 to t351) | 0.414 | 0.935 |
| Pooled F1, late (t401 to t501) | 0.521 | 0.744 |

**Paired difference** (E9 minus Cellpose, per volume): +0.622, 95% interval +0.541 to +0.713, resampled by embryo. By the frozen rule, **E9 is better than Cellpose 3 'nuclei' used out of the box on BBBC050.**

## Read this before quoting it

- **It is not a contest between architectures.** E9 was trained on BBBC050's training embryos. Cellpose was not trained on this data. The comparison answers what a user gets from each tool on this kind of data. Whether Cellpose fine-tuned on the same embryos would close the gap is not tested; that is the next arm.
- **One fixed diameter hurts Cellpose most at the early stages.** There it found 173 objects where 31 nuclei exist, splitting the large 2- to 8-cell nuclei. A per-volume diameter would help it, but the protocol fixed one diameter in advance, and it stays fixed.
- **The late, crowded volumes are the fairest stage** (similar nucleus sizes). There the gap is smaller: 0.744 against 0.521.
- One dataset and four test embryos. Status stays **Experimental**.

## Compute

4 h 3 min in total, on 4 threads, peak 2,163 MB. 132 validation runs (6 diameters × 22 volumes) and 44 test runs; median 7.6 s per test volume.
