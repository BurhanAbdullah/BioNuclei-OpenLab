import test from 'node:test';
import assert from 'node:assert/strict';
import { readyFrames, naturalOrder, isTiff } from '../../docs/assets/studio/live.js';

test('frames are read in name order, frame_2 before frame_10', () => {
  assert.deepEqual(['t10.tif', 't2.tif', 't1.tif'].sort(naturalOrder), ['t1.tif', 't2.tif', 't10.tif']);
  assert.ok(isTiff('a.TIF') && isTiff('b.tiff') && !isTiff('notes.txt') && !isTiff('.hidden.tif'));
});

test('a file is read only after its size stays the same between two looks, and never out of order', () => {
  const seen = new Set(), sizes = new Map();
  assert.deepEqual(readyFrames([{ name: 'f1.tif', size: 100 }], seen, sizes), [], 'first look: not yet known to be complete');
  assert.deepEqual(readyFrames([{ name: 'f1.tif', size: 100 }, { name: 'f2.tif', size: 40 }], seen, sizes), ['f1.tif'], 'f1 stable, f2 new');
  seen.add('f1.tif');
  assert.deepEqual(readyFrames([{ name: 'f1.tif', size: 100 }, { name: 'f2.tif', size: 80 }, { name: 'f3.tif', size: 100 }], seen, sizes), [], 'f2 still growing, so f3 waits too');
  assert.deepEqual(readyFrames([{ name: 'f2.tif', size: 80 }, { name: 'f3.tif', size: 100 }], seen, sizes), ['f2.tif', 'f3.tif']);
  assert.deepEqual(readyFrames([{ name: 'f4.tif', size: 0 }], new Set(), new Map([['f4.tif', 0]])), [], 'an empty file is never ready');
  assert.deepEqual(readyFrames([{ name: 'log.txt', size: 5 }], new Set(), new Map([['log.txt', 5]])), [], 'only TIFFs');
});
