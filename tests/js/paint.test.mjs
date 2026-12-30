import test from 'node:test';
import assert from 'node:assert/strict';
import { paintLine, fillAt, regionAt } from '../../docs/assets/studio/paint.js';

const w = 60, h = 50;
const count = (L, v) => L.reduce((n, l) => n + (l === v), 0);

test('the brush paints a disc and does not change neighbours', () => {
  const L = new Int32Array(w * h);
  paintLine(L, w, h, 20, 20, 20, 20, 10, 1);
  assert.ok(Math.abs(count(L, 1) - Math.PI * 25) < 8, `${count(L, 1)}`);
  const before = count(L, 1);
  paintLine(L, w, h, 10, 20, 40, 20, 6, 2);
  assert.equal(count(L, 1), before, 'painting label 2 over label 1 leaves label 1');
  assert.ok(count(L, 2) > 50);
  paintLine(L, w, h, 20, 20, 20, 20, 60, 0);
  assert.equal(count(L, 1), 0, 'erasing removes any label');
});

test('a fast stroke has no gaps and stays inside the image', () => {
  const L = new Int32Array(w * h);
  paintLine(L, w, h, -5, 25, 70, 25, 3, 1);
  for (let x = 0; x < w; x++) assert.equal(L[25 * w + x], 1);
});

test('fill closes an outline and refuses an open one', () => {
  const L = new Int32Array(w * h), N = 40;
  for (let k = 0; k < N; k++) {
    const a = k / N * 2 * Math.PI, b = (k + 1) / N * 2 * Math.PI;
    paintLine(L, w, h, 30 + 14 * Math.cos(a), 25 + 14 * Math.sin(a), 30 + 14 * Math.cos(b), 25 + 14 * Math.sin(b), 3, 1);
  }
  const open = Int32Array.from(L);
  assert.equal(fillAt(L, w, h, 30, 25, 1).reason, null);
  assert.equal(L[25 * w + 30], 1);
  assert.equal(regionAt(L, w, h, 30, 25).from, 1);
  paintLine(open, w, h, 44, 25, 44, 25, 8, 0);
  assert.equal(fillAt(open, w, h, 30, 25, 1).reason, 'open');
});
