// The worker path and the inline path share tasks.js. In Node there is no Worker,
// so runTask must fall back to the same functions and give identical output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStack } from '../../docs/assets/studio/stack.js';
import { subtractBackground } from '../../docs/assets/studio/ops.js';
import { detect } from '../../docs/assets/studio/foci.js';
import { segmentClassical } from '../../docs/assets/studio/morphology.js';
import { runTask, CancelledError, workersAvailable } from '../../docs/assets/studio/offload.js';
import { TASKS } from '../../docs/assets/studio/tasks.js';

function blobs(w = 96, h = 96) {
  const p = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    p[y * w + x] = 100 + x + ((x - 30) ** 2 + (y - 30) ** 2 < 64 ? 2000 : 0) + ((x - 64) ** 2 + (y - 60) ** 2 < 49 ? 1500 : 0);
  }
  return p;
}

test('Node has no Worker, so tasks run inline', () => {
  assert.equal(workersAvailable(), false);
});

test('every task in the table is reachable through runTask', () => {
  assert.deepEqual(Object.keys(TASKS).sort(), ['adjustTransmitted', 'align', 'cellTerritories', 'chromatin', 'classifyPixels', 'detect', 'detect3d', 'localiseFrames', 'segment3d', 'segmentClassical', 'segmentSmall', 'segmentWith', 'subtractBackground']);
});

test('the segmentation-method, territory and chromatin tasks equal the direct calls', async () => {
  const { segmentWith, cellTerritories } = await import('../../docs/assets/studio/segment-methods.js');
  const { analyseChromatin } = await import('../../docs/assets/studio/chromatin.js');
  const plane = blobs(), opts = { threshold: 'li', split: 'gradient', minArea: 20 };
  const a = await runTask('segmentWith', [plane, 96, 96, opts]), b = segmentWith(plane, 96, 96, opts);
  assert.ok(a.count > 0); assert.deepEqual(Array.from(a.labels), Array.from(b.labels));
  const t1 = await runTask('cellTerritories', [a.labels, 96, 96, { method: 'voronoi', maxDistance: 20 }]), t2 = cellTerritories(a.labels, 96, 96, { method: 'voronoi', maxDistance: 20 });
  assert.deepEqual(Array.from(t1.labels), Array.from(t2.labels));
  const c1 = await runTask('chromatin', [plane, a.labels, 96, 96, {}]), c2 = analyseChromatin(plane, a.labels, 96, 96, {});
  assert.deepEqual(c1.nuclei.map(n => n.domain_count), c2.nuclei.map(n => n.domain_count));
});

test('inline background subtraction equals the direct call, pixel for pixel', async () => {
  const stack = makeStack({ width: 96, height: 96, dtype: 'uint16', planes: [blobs()], source: { name: 'synthetic', bytes: 0, sha256: 'x' } });
  const options = { method: 'rolling_ball', size: 10 };
  const viaTask = await runTask('subtractBackground', [stack, options]);
  const direct = await subtractBackground(stack, options);
  assert.deepEqual(Array.from(viaTask.planes[0]), Array.from(direct.planes[0]));
  assert.equal(viaTask.history.at(-1).operation, 'background_subtraction');
});

test('inline detection and segmentation equal the direct calls', async () => {
  const plane = blobs();
  const spots = await runTask('detect', [plane, 96, 96, { method: 'log', diameter: 8, sensitivity: 5 }]);
  assert.deepEqual(spots.spots, detect(plane, 96, 96, { method: 'log', diameter: 8, sensitivity: 5 }).spots);
  const objects = await runTask('segmentClassical', [plane, 96, 96, { minArea: 20 }]);
  assert.equal(objects.count, segmentClassical(plane, 96, 96, { minArea: 20 }).count);
  assert.equal(objects.count, 2);
});

test('an already cancelled request does no work', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runTask('detect', [new Uint16Array(4), 2, 2, {}], { signal: controller.signal }), CancelledError);
});

test('an unknown task is refused', async () => {
  await assert.rejects(runTask('rm -rf', []), /Unknown task/);
});

test('the bright-field adjustment task equals the direct call', async () => {
  const { adjustTransmitted } = await import('../../docs/assets/studio/transmitted.js');
  const { makeStack } = await import('../../docs/assets/studio/stack.js');
  const plane = Uint16Array.from({ length: 48 * 40 }, (_, i) => 3000 + (i % 48) * 10 - ((i * 7919) % 300));
  const stack = makeStack({ width: 48, height: 40, dtype: 'uint16', planes: [plane] });
  const opts = { channels: [0], flatten: 10, invert: true, localContrast: 4 };
  const a = await runTask('adjustTransmitted', [stack, opts]), b = await adjustTransmitted(stack, opts);
  assert.deepEqual(Array.from(a.planes[0]), Array.from(b.planes[0]));
  assert.equal(a.history.at(-1).operation, 'transmitted_adjustment');
});
