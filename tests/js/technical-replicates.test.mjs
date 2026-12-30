// Technical replicates in the experiment design (replicates.js). SYNTHETIC values chosen so that pooling all
// nuclei, averaging images, and averaging technical replicates give different answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDesign, summarise, compare, fromFolders, fromName, parseSheet } from '../../docs/assets/studio/replicates.js';

const files = [
  // control rep1: technical A has 3 images with value 10, technical B has 1 image with value 30
  'ctl/r1/A/i1.tif', 'ctl/r1/A/i2.tif', 'ctl/r1/A/i3.tif', 'ctl/r1/B/i1.tif',
  'ctl/r2/A/i1.tif', 'ctl/r2/B/i1.tif', 'ctl/r3/A/i1.tif', 'ctl/r3/B/i1.tif',
  'trt/r1/A/i1.tif', 'trt/r1/B/i1.tif', 'trt/r2/A/i1.tif', 'trt/r2/B/i1.tif', 'trt/r3/A/i1.tif', 'trt/r3/B/i1.tif',
].map(p => ({ name: p, path: p }));
const value = f => (f.startsWith('ctl/r1/A') ? 10 : f.startsWith('ctl/r1/B') ? 30 : f.startsWith('ctl') ? 20 : 40);
const images = files.map(f => ({ file: f.name, nuclei: 5, score: value(f.name) }));

test('folders with a technical level: each biological replicate is the mean of its technical means', () => {
  const d = buildDesign(files, { source: 'folders', technical: true });
  assert.equal(d.assigned.length, 14); assert.equal(d.assigned[0].technical, 'A');
  assert.ok(d.warnings.some(w => /averaged within each biological replicate/.test(w)));
  const s = summarise(d, [], images, { imageMeasures: ['score'] });
  const r1 = s.replicates.find(r => r.condition === 'ctl' && r.replicate === 'r1');
  assert.equal(r1.per_image_score, 20); // (10 + 30) / 2, not (10+10+10+30)/4 = 15
  assert.equal(r1.technical_replicates, 2); assert.equal(r1.images, 4);
  assert.equal(s.technical.length, 12);
  assert.equal(s.replicates.length, 6); // tests use 3 + 3 biological replicates
  const c = compare(s, 'per_image_score', { reference: 'ctl' });
  assert.deepEqual(c.conditions.map(x => x.n), [3, 3]); assert.equal(c.unit, 'biological replicate');
  assert.deepEqual(c.conditions.map(x => x.mean), [20, 40]); // ctl r1 counts as 20, not 15
});

test('without a technical level nothing changes', () => {
  const flat = files.map(f => ({ name: f.name.replace(/\/[AB]\//, '/'), path: f.path.replace(/\/[AB]\//, '/') }));
  const d = buildDesign(flat, { source: 'folders' }), s = summarise(d, [], images.map((r, i) => ({ ...r, file: flat[i].name })), { imageMeasures: ['score'] });
  assert.equal(s.technical, undefined); assert.ok(!d.warnings.some(w => /technical/i.test(w)));
  assert.equal(s.replicates.find(r => r.condition === 'ctl' && r.replicate === 'r1').per_image_score, 15); // images averaged, as before
});

test('names and sample sheets can carry the technical replicate', () => {
  assert.deepEqual(fromName('ctl_r1_wellB_f3.tif', '^(?<condition>[^_]+)_(?<replicate>[^_]+)_(?<technical>[^_]+)_'), { condition: 'ctl', replicate: 'r1', technical: 'wellB' });
  assert.deepEqual(fromFolders('x/ctl/r1/img.tif'), { condition: 'ctl', replicate: 'r1' });
  const sheet = parseSheet('file,condition,replicate,technical_replicate\na.tif,ctl,1,A\nb.tif,ctl,1,B\nc.tif,trt,1,A\n');
  const d = buildDesign([{ name: 'a.tif' }, { name: 'b.tif' }, { name: 'c.tif' }], { source: 'sheet', sheet });
  assert.deepEqual(d.assigned.map(a => a.technical), ['A', 'B', 'A']);
});

test('nucleus-level measures are averaged per technical replicate first', () => {
  const d = buildDesign(files, { source: 'folders', technical: true });
  const nuclei = [];
  for (const f of files) for (let k = 0; k < (f.name.startsWith('ctl/r1/A') ? 10 : 1); k++) nuclei.push({ file: f.name, area: value(f.name) });
  const s = summarise(d, nuclei, images, { measures: ['area'] });
  assert.equal(s.replicates.find(r => r.condition === 'ctl' && r.replicate === 'r1').area, 20); // pooled nuclei would give (30*10 + 30) / 31
});
