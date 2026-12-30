// Command-line bridge used by pytest cross-validation tests.
//   node studio_cli.mjs read <tiff>                      -> JSON summary and per-plane checksums
//   node studio_cli.mjs background <raw.f32> <w> <h> <method> <size>  -> writes <raw.f32>.out
//   node studio_cli.mjs roundtrip <tiff> <out.tif>       -> re-export with writeTiff
//   node studio_cli.mjs project <tiff> <method>           -> JSON of projected plane sums
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadUTIF } from './load_utif.mjs';
import { readTiff } from '../../docs/assets/studio/tiff.js';
import { backgroundPreview, project } from '../../docs/assets/studio/ops.js';
import { writeTiff } from '../../docs/assets/studio/export.js';
import { gaussianLaplace, gaussianFilter } from '../../docs/assets/studio/foci.js';
import { label, otsu, watershed } from '../../docs/assets/studio/labels.js';
import { log3d } from '../../docs/assets/studio/foci3d.js';
import { measureObjects, distanceTransform } from '../../docs/assets/studio/morphology.js';
import { glcmFeatures } from '../../docs/assets/studio/chromatin.js';
import { welchT, mannWhitney, hedgesG, incompleteBeta } from '../../docs/assets/studio/stats.js';

const [cmd, ...args] = process.argv.slice(2);
const UTIF = loadUTIF();
const open = async (path) => { const b = readFileSync(path); return readTiff(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), { UTIF, name: path.split('/').pop() }); };
const digest = (p) => createHash('sha256').update(Buffer.from(p.buffer, p.byteOffset, p.byteLength)).digest('hex');

if (cmd === 'read') {
  try {
    const s = await open(args[0]);
    console.log(JSON.stringify({ ok: true, width: s.width, height: s.height, sizeZ: s.sizeZ, sizeC: s.sizeC, sizeT: s.sizeT, dtype: s.dtype, calibration: s.calibration, channels: s.channels.map(c => c.name), axes: s.axes, notes: s.notes, source: s.source, planes: s.planes.map(digest) }));
  } catch (e) { console.log(JSON.stringify({ ok: false, error: e.message, advice: e.advice || '' })); }
} else if (cmd === 'background') {
  const [path, w, h, method, size] = args;
  const raw = readFileSync(path);
  const plane = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const bg = backgroundPreview(plane, +w, +h, { method, size: +size });
  writeFileSync(path + '.out', Buffer.from(Float32Array.from(bg).buffer)); // always 32-bit, whatever the estimator returns
} else if (cmd === 'filter') {
  // node studio_cli.mjs filter <raw.f32> <w> <h> <laplace|gaussian> <sigma>
  const [path, w, h, kind, sigma] = args;
  const raw = readFileSync(path);
  const plane = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const r = kind === 'laplace' ? gaussianLaplace(plane, +w, +h, +sigma) : gaussianFilter(plane, +w, +h, +sigma);
  writeFileSync(path + '.out', Buffer.from(Float64Array.from(r).buffer));
} else if (cmd === 'label') {
  // node studio_cli.mjs label <mask.u8> <w> <h>
  const [path, w, h] = args;
  const raw = readFileSync(path);
  const { labels, count } = label(new Uint8Array(raw), +w, +h);
  writeFileSync(path + '.out', Buffer.from(labels.buffer));
  console.log(JSON.stringify({ count }));
} else if (cmd === 'otsu') {
  const raw = readFileSync(args[0]);
  console.log(JSON.stringify({ threshold: otsu(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))) }));
} else if (cmd === 'roundtrip') {
  const s = await open(args[0]);
  writeFileSync(args[1], writeTiff(s));
} else if (cmd === 'project') {
  const s = await open(args[0]);
  const p = await project(s, { method: args[1], z0: args[2] ? +args[2] : 0, z1: args[3] ? +args[3] : null });
  console.log(JSON.stringify({ dtype: p.dtype, sizeZ: p.sizeZ, sizeC: p.sizeC, sizeT: p.sizeT, planes: p.planes.map(digest), sums: p.planes.map(x => x.reduce((a, b) => a + b, 0)), history: p.history.map(h => h.operation) }));
}
else if (cmd === 'log3d') {
  // node studio_cli.mjs log3d <vol.f32> <w> <h> <d> <sigma_xy> <sigma_z>  -> <vol.f32>.out as float64
  const [path, w, h, d, sxy, sz] = args;
  const raw = readFileSync(path), all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const vol = Array.from({ length: +d }, (_, z) => all.subarray(z * w * h, (z + 1) * w * h));
  const R = log3d(vol, +w, +h, +sxy, +sz), out = new Float64Array(+d * w * h);
  R.forEach((p, z) => out.set(p, z * w * h));
  writeFileSync(path + '.out', Buffer.from(out.buffer));
} else if (cmd === 'watershed') {
  // node studio_cli.mjs watershed <elev.f64> <markers.i32> <mask.u8> <w> <h>  -> <elev.f64>.out as int32
  const [ep, mp, kp, w, h] = args;
  const rd = p => { const b = readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const out = watershed(new Float64Array(rd(ep)), new Int32Array(rd(mp)), new Uint8Array(rd(kp)), +w, +h);
  writeFileSync(ep + '.out', Buffer.from(out.buffer));
}
else if (cmd === 'measure') {
  // node studio_cli.mjs measure <labels.i32> <w> <h> <count>  -> JSON rows
  const [path, w, h, count] = args; const b = readFileSync(path);
  console.log(JSON.stringify(measureObjects(new Int32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), +count, +w, +h)));
} else if (cmd === 'edt') {
  // node studio_cli.mjs edt <mask.u8> <w> <h>  -> <mask.u8>.out as float64
  const [path, w, h] = args;
  writeFileSync(path + '.out', Buffer.from(distanceTransform(new Uint8Array(readFileSync(path)), +w, +h).buffer));
}
else if (cmd === 'glcm') {
  // node studio_cli.mjs glcm <levels.u8> <w> <h> <levels> [distance]  -> JSON of GLCM properties over the whole image
  const [path, w, h, levels, distance = '1'] = args; const q = new Uint8Array(readFileSync(path));
  console.log(JSON.stringify(glcmFeatures(q, new Uint8Array(q.length).fill(1), +w, +h, +levels, +distance)));
} else if (cmd === 'stats') {
  // node studio_cli.mjs stats '<json {a:[...], b:[...]}>'  -> JSON of test results
  const { a, b } = JSON.parse(args[0]);
  console.log(JSON.stringify({ welch: welchT(a, b), mw: mannWhitney(a, b), g: hedgesG(a, b), ibeta: incompleteBeta(2.5, 3.5, 0.4) }));
}
