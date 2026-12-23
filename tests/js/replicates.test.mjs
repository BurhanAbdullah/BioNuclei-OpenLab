// Replicate automation on 100 SYNTHETIC images with known truth: 2 conditions x 5 biological replicates x
// 10 images x 9 nuclei. Every nucleus has an exact, known number of foci and chromatin domains.
// This checks the pipeline end to end; it is not evidence about real biology.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStack } from '../../docs/assets/studio/stack.js';
import { analyseFile } from '../../docs/assets/studio/batch.js';
import { buildDesign, fromFolders, fromName, parseSheet, summarise, compare, superPlot, holm, oneWayAnova, pairedT, fTestP } from '../../docs/assets/studio/replicates.js';
import { welchT } from '../../docs/assets/studio/stats.js';
import { rng } from './foci_synthetic.mjs';

const W = 168, H = 168, R = 15;
function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function blob(p, x0, y0, s, a) { const rr = Math.ceil(4 * s); for (let y = Math.max(0, Math.floor(y0 - rr)); y <= Math.min(H - 1, Math.ceil(y0 + rr)); y++) for (let x = Math.max(0, Math.floor(x0 - rr)); x <= Math.min(W - 1, Math.ceil(x0 + rr)); x++) p[y * W + x] += a * Math.exp(-((x - x0) ** 2 + (y - y0) ** 2) / (2 * s * s)); }
function placeIn(r, cx, cy, k, radius, sep) {
  const pts = []; let guard = 0;
  while (pts.length < k && guard++ < 10000) { const a = r() * 2 * Math.PI, d = Math.sqrt(r()) * radius, x = cx + d * Math.cos(a), y = cy + d * Math.sin(a); if (pts.every(p => Math.hypot(p.x - x, p.y - y) >= sep)) pts.push({ x, y }); }
  return pts;
}

// One image: DAPI, a foci channel and a chromatin marker channel. foci and domains: counts per nucleus.
export function makeImage(seed, foci, domains) {
  const r = rng(seed), dapi = new Float64Array(W * H).fill(100), spots = new Float64Array(W * H).fill(100), chrom = new Float64Array(W * H).fill(80);
  const centres = [];
  for (const gy of [32, 84, 136]) for (const gx of [32, 84, 136]) centres.push({ x: gx + (r() - 0.5) * 6, y: gy + (r() - 0.5) * 6 });
  for (const c of centres) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - c.x) ** 2 + (y - c.y) ** 2 <= R * R) { dapi[y * W + x] += 1100; chrom[y * W + x] += 220; }
    for (const p of placeIn(r, c.x, c.y, foci, R - 4, 6)) blob(spots, p.x, p.y, 1.2, 700);
    for (const p of placeIn(r, c.x, c.y, domains, R - 5, 8)) blob(chrom, p.x, p.y, 1.8, 600);
  }
  const toU16 = (p, sd) => Uint16Array.from(p, v => Math.max(0, Math.min(65535, Math.round(v + Math.sqrt(Math.max(v, 1)) * 0.6 * gauss(r) + sd * gauss(r)))));
  return { planes: [toU16(dapi, 6), toU16(spots, 6), toU16(chrom, 6)], nuclei: centres.length };
}

const SETTINGS = {
  nuclearChannel: 0, projection: 'middle', method: 'methods', align: null, background: null, ring: null,
  methods: { threshold: 'otsu', split: 'distance', minArea: 200, minDistance: 10, smooth: 1 },
  spots: { channel: 1, options: { method: 'log', diameter: 3, sensitivity: 5 } },
  chromatin: { channel: 2, options: { method: 'zscore', k: 1.5, minDomainArea: 4, smooth: 0.7 } },
};

// Biological replicates differ: each has its own offset in foci per nucleus.
const DESIGN = { control: { foci: 2, domains: 3, offsets: [0, 1, 0, -1, 0] }, treated: { foci: 5, domains: 5, offsets: [0, 1, -1, 0, 1] } };

async function runExperiment(design, seedBase) {
  const files = [], nuclei = [], images = [], truth = new Map();
  let seed = seedBase;
  for (const [cond, d] of Object.entries(design)) for (let rep = 0; rep < 5; rep++) for (let img = 0; img < 10; img++) {
    const path = `${cond}/rep${rep + 1}/field${String(img + 1).padStart(2, '0')}.tif`, name = `${cond}_rep${rep + 1}_field${img + 1}.tif`;
    const foci = d.foci + d.offsets[rep], im = makeImage(seed++, foci, d.domains);
    const stack = makeStack({ width: W, height: H, sizeC: 3, dtype: 'uint16', planes: im.planes, source: { name } });
    const out = await analyseFile(stack, SETTINGS);
    files.push({ name, path }); images.push(out.summary); for (const n of out.nuclei) nuclei.push(n);
    truth.set(name, { foci, domains: d.domains, nuclei: im.nuclei, condition: cond, replicate: `rep${rep + 1}` });
  }
  return { files, nuclei, images, truth };
}

let run;
test('100 images: every file is measured, with nuclei, foci and chromatin domains per nucleus', async () => {
  const t0 = Date.now();
  run = await runExperiment(DESIGN, 4100);
  assert.equal(run.images.length, 100);
  const exactNuclei = run.images.filter(s => s.nuclei === 9).length;
  assert.ok(exactNuclei >= 98, `nuclei found exactly in ${exactNuclei} of 100 images`);
  const inner = run.nuclei.filter(n => !n.touches_border);
  const fociRight = inner.filter(n => n.spot_count === run.truth.get(n.file).foci).length / inner.length;
  const domRight = inner.filter(n => n.chromatin_domain_count === run.truth.get(n.file).domains).length / inner.length;
  assert.ok(fociRight >= 0.95, `foci exact in ${(fociRight * 100).toFixed(1)}% of nuclei`);
  assert.ok(domRight >= 0.9, `chromatin domains exact in ${(domRight * 100).toFixed(1)}% of nuclei`);
  console.error(`100 images in ${((Date.now() - t0) / 1000).toFixed(1)} s; foci exact ${(fociRight * 100).toFixed(1)}%, domains exact ${(domRight * 100).toFixed(1)}%`);
});

test('the design is read from folders, from file names and from a sample sheet, the same way', () => {
  assert.deepEqual(fromFolders('exp/control/rep2/field01.tif'), { condition: 'control', replicate: 'rep2' });
  assert.equal(fromFolders('field01.tif'), null);
  assert.deepEqual(fromName('treated_rep3_field07.tif'), { condition: 'treated', replicate: 'rep3' });
  assert.deepEqual(fromName('2026-12-01 HeLa d3 IR.tif', '(?<replicate>d\\d+) (?<condition>\\w+)\\.tif$'), { condition: 'IR', replicate: 'd3' });
  assert.throws(() => fromName('a.tif', '(?<condition'), /not a valid regular expression/);
  const a = buildDesign(run.files, { source: 'folders' }), b = buildDesign(run.files, { source: 'names' });
  const sheet = parseSheet('file,condition,replicate\n' + run.files.map(f => { const t = run.truth.get(f.name); return `${f.name},${t.condition},${t.replicate}`; }).join('\n'));
  const c = buildDesign(run.files, { source: 'sheet', sheet });
  for (const d of [a, b, c]) {
    assert.equal(d.assigned.length, 100); assert.equal(d.unassigned.length, 0); assert.deepEqual(d.warnings, []);
    for (const x of d.assigned) { const t = run.truth.get(x.file); assert.equal(x.condition, t.condition); assert.equal(x.replicate, t.replicate); }
  }
  const few = buildDesign(run.files.filter(f => !/rep[345]/.test(f.path)), { source: 'folders' });
  assert.ok(few.warnings.some(w => /2 biological replicates/.test(w)));
});

test('replicate means recover the designed values, and the test uses n = replicates', () => {
  const design = buildDesign(run.files, { source: 'folders' });
  const s = summarise(design, run.nuclei.filter(n => !n.touches_border), run.images, { measures: ['spot_count', 'chromatin_domain_count', 'area_px'], fociAtLeast: 4 });
  assert.equal(s.replicates.length, 10);
  for (const r of s.replicates) {
    const want = DESIGN[r.condition].foci + DESIGN[r.condition].offsets[+r.replicate.slice(3) - 1];
    assert.ok(Math.abs(r.spot_count - want) < 0.15, `${r.condition} ${r.replicate}: ${r.spot_count} vs ${want}`);
    assert.ok(Math.abs(r.chromatin_domain_count - DESIGN[r.condition].domains) < 0.3, `${r.condition} ${r.replicate} domains ${r.chromatin_domain_count}`);
    assert.equal(r.images, 10);
  }
  const cmp = compare(s, 'spot_count', { reference: 'control' });
  assert.equal(cmp.unit, 'biological replicate');
  assert.deepEqual(cmp.conditions.map(c => c.n), [5, 5]);
  const row = cmp.comparisons[0];
  assert.equal(row.kind, 'Welch t'); assert.ok(row.p < 0.001, `p ${row.p}`); assert.ok(Math.abs(row.mean_difference - 3.2) < 0.2, `difference ${row.mean_difference}`);
  const paired = compare(s, 'spot_count', { reference: 'control', paired: true }).comparisons[0];
  assert.equal(paired.kind, 'paired t'); assert.equal(paired.pairs, 5);
  const svg = superPlot(design, run.nuclei, s, 'spot_count', { label: 'Foci per nucleus' });
  assert.match(svg, /^<svg[^>]+role="img"/); assert.equal((svg.match(/r="6"/g) || []).length, 10, 'one large marker per replicate');
});

test('no treatment effect, only replicate variation: replicate statistics stay calm, per-nucleus statistics do not', async () => {
  // Both conditions have the same design value (3 foci). The replicates differ, so the two condition means differ
  // by chance (3.4 against 3.8). Judged per replicate, that is noise. Pooling ~400 nuclei per condition turns it
  // into a very small p-value: the pseudo-replication that SuperPlots warn about.
  const null_ = { control: { foci: 3, domains: 3, offsets: [0, 1, 0, 1, 0] }, treated: { foci: 3, domains: 3, offsets: [1, 0, 1, 1, 1] } };
  const r2 = await runExperiment(null_, 9100);
  const design = buildDesign(r2.files, { source: 'folders' }), nuc = r2.nuclei.filter(n => !n.touches_border);
  const s = summarise(design, nuc, r2.images, { measures: ['spot_count'] });
  const right = compare(s, 'spot_count', { reference: 'control' }).comparisons[0];
  const where = new Map(design.assigned.map(d => [d.file, d.condition]));
  const naive = welchT(nuc.filter(n => where.get(n.file) === 'treated').map(n => n.spot_count), nuc.filter(n => where.get(n.file) === 'control').map(n => n.spot_count));
  assert.ok(right.p > 0.05, `replicate-level p ${right.p}`);
  assert.ok(naive.p < 1e-6, `per-nucleus p ${naive.p}`);
  console.error(`no-effect experiment: replicate-level p ${right.p.toFixed(3)}, per-nucleus p ${naive.p.toExponential(1)}`);
});

test('files of the same name in different replicate folders stay apart', () => {
  const files = ['control/rep1/field01.tif', 'control/rep2/field01.tif', 'treated/rep1/field01.tif'].map(p => ({ name: p, path: p }));
  const d = buildDesign(files, { source: 'folders' });
  assert.deepEqual(d.assigned.map(x => `${x.condition}/${x.replicate}`), ['control/rep1', 'control/rep2', 'treated/rep1']);
  const sheet = parseSheet('file,condition,replicate\ncontrol/rep1/field01.tif,control,rep1\ncontrol/rep2/field01.tif,control,rep2\ntreated/rep1/field01.tif,treated,rep1');
  assert.deepEqual(buildDesign(files, { source: 'sheet', sheet }).assigned.map(x => x.replicate), ['rep1', 'rep2', 'rep1']);
  assert.equal(sheet.has('field01.tif'), false, 'a bare name listed with different designs is ambiguous and is not guessed');
  const s = summarise(d, files.map((f, i) => ({ file: f.name, spot_count: i })), files.map(f => ({ file: f.name, nuclei: 1 })), { measures: ['spot_count'] });
  assert.equal(s.replicates.length, 3);
});

test('statistics helpers agree with known values', () => {
  // Values from SciPy 1.18: stats.f.sf(4.0, 2, 12) = 0.046656; scipy.stats.f_oneway([1,2,3],[4,5,6],[7,8,9]) -> F 27, p 0.001
  assert.ok(Math.abs(fTestP(4.0, 2, 12) - 0.046656) < 1e-6);
  const a = oneWayAnova([[1, 2, 3], [4, 5, 6], [7, 8, 9]]); assert.ok(Math.abs(a.F - 27) < 1e-9 && Math.abs(a.p - 0.001) < 1e-6, JSON.stringify(a));
  // stats.ttest_rel([1,2,3,4],[1.5,2.1,3.9,4.2]) -> t -2.365068, p 0.098945
  const p = pairedT([1, 2, 3, 4], [1.5, 2.1, 3.9, 4.2]); assert.ok(Math.abs(p.t + 2.365068) < 1e-5 && Math.abs(p.p - 0.098945) < 1e-5, JSON.stringify(p));
  assert.deepEqual(holm([0.01, 0.04, 0.03]).map(x => +x.toFixed(4)), [0.03, 0.06, 0.06]);
});
