// Write a SYNTHETIC test stack with Studio's OME-TIFF writer, so independent readers
// (tifffile, the OME schema) can check it. Args: out path, JSON spec.
import { writeFileSync } from 'node:fs';
import { makeStack } from '../../docs/assets/studio/stack.js';
import { writeOmeTiff, writeTiff } from '../../docs/assets/studio/export.js';
const [out, specJson] = process.argv.slice(2);
const spec = JSON.parse(specJson);
const { width: w, height: h, sizeC = 1, sizeZ = 1, sizeT = 1, dtype } = spec;
const Kind = { uint8: Uint8Array, uint16: Uint16Array, float32: Float32Array }[dtype];
const planes = [];
// Pixel value encodes where it is, so a reader that mixes up the plane order fails.
for (let t = 0; t < sizeT; t++) for (let z = 0; z < sizeZ; z++) for (let c = 0; c < sizeC; c++) {
  const p = new Kind(w * h);
  for (let i = 0; i < p.length; i++) p[i] = dtype === 'float32' ? c + 10 * z + 100 * t + i / 1000 : (c + 3 * z + 7 * t + i) % (dtype === 'uint8' ? 256 : 65536);
  planes.push(p);
}
const s = makeStack({ width: w, height: h, sizeC, sizeZ, sizeT, dtype, planes, calibration: spec.calibration ?? null });
(spec.names || []).forEach((n, c) => { s.channels[c].name = n; });
try {
  writeFileSync(out, spec.imagej ? writeTiff(s) : writeOmeTiff(s, { name: spec.title }));
  console.log(JSON.stringify({ ok: true }));
} catch (e) { console.log(JSON.stringify({ error: e.message })); }
