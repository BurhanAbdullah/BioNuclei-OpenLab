// Writes docs/validation/nuclei_tracking_synthetic.json. SYNTHETIC data only.
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { SCENARIOS, score } from './track_synthetic.mjs';
const seeds = [1, 2, 3, 4, 5];
const out = { kind: 'synthetic', status: 'Experimental', note: 'Synthetic time-lapses of ellipses with noise, drawn by code, with known tracks and divisions. These numbers describe behaviour on synthetic images only. They are not a validation on real microscopy data. Scenarios named Hard are included because the method partly or wholly fails on them.', method: 'classical segmentation (Gaussian, Otsu, watershed), centroid linking by minimum-cost assignment, division candidates from size and position', match_radius_px: 8, generated: new Date().toISOString(), node: process.version, cpu: os.cpus()[0]?.model, threads: 1, seeds, scenarios: SCENARIOS.map(s => score(s, seeds)) };
writeFileSync(new URL('../../docs/validation/nuclei_tracking_synthetic.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
