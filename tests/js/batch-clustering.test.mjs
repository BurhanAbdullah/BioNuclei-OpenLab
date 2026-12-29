// Clustering per image in Batch (clusteringOf), and replicate-level comparison through the same statistics
// Batch uses (summarise and compare from replicates.js). SYNTHETIC point patterns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clusteringOf } from '../../docs/assets/studio/batch.js';
import { buildDesign, summarise, compare } from '../../docs/assets/studio/replicates.js';

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const W = 600, H = 400, CAL = { x: 0.5, y: 0.5, unit: 'µm' }; // 300 × 200 µm
function randomRows(r, n) { return Array.from({ length: n }, () => ({ centroid_x: r() * W, centroid_y: r() * H })); }
function clusteredRows(r, parents, per, sd) {
  const out = [];
  for (let p = 0; p < parents; p++) {
    const cx = r() * W, cy = r() * H;
    for (let k = 0; k < per; k++) {
      const u = Math.max(r(), 1e-12), v = r(), g = Math.sqrt(-2 * Math.log(u)); // Box-Muller
      const x = cx + sd * g * Math.cos(2 * Math.PI * v), y = cy + sd * g * Math.sin(2 * Math.PI * v);
      if (x >= 0 && x <= W && y >= 0 && y <= H) out.push({ centroid_x: x, centroid_y: y });
    }
  }
  return out;
}

test('one value per image: positive when clustered, near zero when random', () => {
  const r = rng(1);
  const c = clusteringOf(clusteredRows(r, 12, 12, 12), W, H, CAL, { distance: 40 });
  const z = clusteringOf(randomRows(r, 150), W, H, CAL, { distance: 40 });
  assert.ok(c.value > 3, `clustered ${c.value}`); assert.ok(Math.abs(z.value) < 2, `random ${z.value}`);
  assert.equal(c.warning, null);
});

test('units: no µm value without a pixel size; px works anywhere; large distances warn', () => {
  const rows = randomRows(rng(2), 50);
  const none = clusteringOf(rows, W, H, null, { distance: 40 });
  assert.equal(none.value, null); assert.match(none.warning, /no pixel size/);
  assert.ok(Number.isFinite(clusteringOf(rows, W, H, null, { distance: 40, unit: 'px' }).value));
  assert.match(clusteringOf(rows, W, H, CAL, { distance: 150 }).warning, /more than half/);
  assert.equal(clusteringOf(rows.slice(0, 2), W, H, CAL, { distance: 40 }).value, null);
});

test('replicates: clustered and random conditions differ on replicate values', () => {
  const r = rng(3), files = [], images = [];
  for (const cond of ['clustered', 'random']) for (const rep of ['r1', 'r2', 'r3']) for (const img of ['a', 'b']) {
    const file = `${cond}/${rep}/${img}.tif`, rows = cond === 'clustered' ? clusteredRows(r, 12, 12, 12) : randomRows(r, 150);
    files.push(file); images.push({ file, nuclei: rows.length, clustering_mean_L_minus_r: clusteringOf(rows, W, H, CAL, { distance: 40 }).value });
  }
  const design = buildDesign(files.map(f => ({ name: f, path: f })), { source: 'folders' });
  const sum = summarise(design, [], images, { imageMeasures: ['nuclei', 'clustering_mean_L_minus_r'] });
  assert.ok(sum.valueKeys.includes('per_image_clustering_mean_L_minus_r'));
  const cmp = compare(sum, 'per_image_clustering_mean_L_minus_r', { reference: 'random' });
  const row = cmp.comparisons.find(x => x.condition === 'clustered');
  assert.ok(row.p < 0.01, JSON.stringify(row));
});
