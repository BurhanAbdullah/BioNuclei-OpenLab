// Results table helpers. Rows are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFilter, resolveColumn, sortRows, toCsv } from '../../docs/assets/studio/results-table.js';

const cols = [['object_id', 'Object'], ['area_px', 'Area px'], ['area_um2', 'Area µm²'], ['circularity', 'Circularity']];
const rows = [
  { object_id: 1, area_px: 400, area_um2: null, circularity: 0.9 },
  { object_id: 2, area_px: 900, area_um2: null, circularity: 0.6 },
  { object_id: 3, area_px: 650, area_um2: null, circularity: 0.85 },
  { object_id: 4, area_px: 650, area_um2: null, circularity: null },
];

test('columns resolve by key, label or prefix', () => {
  assert.equal(resolveColumn('area_px', cols), 'area_px');
  assert.equal(resolveColumn('Area µm²', cols), 'area_um2');
  assert.equal(resolveColumn('circ', cols), 'circularity');
  assert.equal(resolveColumn('volume', cols), null);
});

test('filters by ids and by conditions', () => {
  assert.deepEqual(rows.filter(parseFilter('2, 4', cols).test).map(r => r.object_id), [2, 4]);
  assert.deepEqual(rows.filter(parseFilter('area > 500 and circularity < 0.88', cols).test).map(r => r.object_id), [2, 3]);
  assert.deepEqual(rows.filter(parseFilter('Area px >= 650', cols).test).map(r => r.object_id), [2, 3, 4]);
  assert.deepEqual(rows.filter(parseFilter('', cols).test).length, 4);
  const bad = parseFilter('area is big', cols);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Could not read/);
  assert.match(parseFilter('volume > 3', cols).error, /No column/);
});

test('sorting is stable and puts missing values last', () => {
  assert.deepEqual(sortRows(rows, 'area_px', 'desc').map(r => r.object_id), [2, 3, 4, 1]);
  assert.deepEqual(sortRows(rows, 'area_px', 'asc').map(r => r.object_id), [1, 3, 4, 2]);
  assert.deepEqual(sortRows(rows, 'circularity', 'desc').map(r => r.object_id), [1, 3, 2, 4]);
  assert.deepEqual(sortRows(rows, 'circularity', 'asc').map(r => r.object_id), [2, 3, 1, 4]);
  assert.equal(rows[0].object_id, 1, 'input untouched');
});

test('CSV quotes only when needed and leaves missing values empty', () => {
  const csv = toCsv([{ object_id: 1, area_px: 2, area_um2: null, circularity: 'a,b' }], cols);
  assert.equal(csv, 'object_id,area_px,area_um2,circularity\n1,2,,"a,b"\n');
});
