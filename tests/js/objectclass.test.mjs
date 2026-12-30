// Classify nuclei by example (docs/assets/studio/objectclass.js). SYNTHETIC measurements with a known
// rule: the forest must learn it from a few marked nuclei, ignore position, and refuse too few examples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { learnClasses, featureColumns } from '../../docs/assets/studio/objectclass.js';
import { rng } from './foci_synthetic.mjs';

function nuclei(n, seed) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const big = i % 2 === 0; // class 0: large and dim; class 1: small and bright
    return { object_id: i + 1, centroid_x: r() * 500, centroid_y: r() * 500, area_px: big ? 900 + 200 * r() : 300 + 150 * r(), mean_DAPI: big ? 400 + 100 * r() : 1200 + 300 * r(), circularity: 0.7 + 0.25 * r(), truth: big ? 0 : 1 };
  });
}

test('learns a rule from six examples and sorts the rest', () => {
  const rows = nuclei(200, 3), ex = new Map([[1, 0], [3, 0], [5, 0], [2, 1], [4, 1], [6, 1]]);
  const out = learnClasses(rows.map(({ truth, ...r }) => r), ex, 4); // the learner never sees the truth
  const right = rows.filter((r, i) => out.classes[i] === r.truth).length;
  assert.ok(right / rows.length > 0.97, `${right} of ${rows.length} right`);
  assert.deepEqual(out.examples, [3, 3, 0, 0]);
  assert.equal(out.counts.reduce((a, b) => a + b, 0), 200);
  assert.ok(['area_px', 'mean_DAPI'].includes(out.importance[0].column));
});

test('position and identity are never used', () => {
  assert.deepEqual(featureColumns(nuclei(5, 1)).sort(), ['area_px', 'circularity', 'mean_DAPI', 'truth'].sort());
  // Position alone separates these examples; the forest must not learn it.
  const rows = nuclei(60, 9).map(r => ({ ...r, centroid_x: r.truth ? 1000 + r.centroid_x : r.centroid_x }));
  const out = learnClasses(rows.map(({ truth, ...r }) => r), new Map([[1, 0], [3, 0], [5, 0], [2, 1], [4, 1], [6, 1]]), 4);
  assert.ok(!out.columns.includes('centroid_x') && !out.columns.includes('object_id'));
});

test('marked nuclei keep their class, results are repeatable, and too few examples are refused', () => {
  const rows = nuclei(80, 5).map(({ truth, ...r }) => r), ex = new Map([[1, 0], [3, 0], [5, 0], [2, 1], [4, 1], [7, 1]]);
  const a = learnClasses(rows, ex, 4), b = learnClasses(rows, ex, 4);
  assert.deepEqual(Array.from(a.classes), Array.from(b.classes));
  assert.equal(a.classes[6], 1); // object 7 is large, but it was marked as class 2 (index 1)
  assert.throws(() => learnClasses(rows, new Map([[1, 0], [3, 0], [5, 0]]), 4), /at least two classes/);
  assert.throws(() => learnClasses(rows, new Map([[1, 0], [3, 0], [5, 0], [2, 1]]), 4), /at least 3 nuclei of each class/);
});

test('a missing measurement does not stop a nucleus being sorted', () => {
  const rows = nuclei(40, 7).map(({ truth, ...r }) => r); rows[10].mean_DAPI = NaN;
  const out = learnClasses(rows, new Map([[1, 0], [3, 0], [5, 0], [2, 1], [4, 1], [6, 1]]), 4);
  assert.ok(out.classes[10] === 0 || out.classes[10] === 1);
});
