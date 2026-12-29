// {w, h, dtype, planes: [[...]], sizeZ, sizeT, calibration, description, labels, count} -> scorecard JSON
import { readFileSync } from 'node:fs';
import { makeStack } from '../../docs/assets/studio/stack.js';
import { scorecard } from '../../docs/assets/studio/quality-scorecard.js';
const a = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const Kind = { uint8: Uint8Array, uint16: Uint16Array, float32: Float32Array }[a.dtype];
const planes = a.planes.map(p => Kind.from(p)), sizeZ = a.sizeZ || 1, sizeT = a.sizeT || 1, C = planes.length;
const all = []; for (let k = 0; k < sizeZ * sizeT; k++) all.push(...planes);
const s = makeStack({ width: a.w, height: a.h, sizeC: C, sizeZ, sizeT, dtype: a.dtype, planes: all, calibration: a.calibration ?? null, description: a.description ?? null, source: { name: 'x.tif', sha256: 'abc' } });
console.log(JSON.stringify(scorecard(s, planes, { objects: a.labels ? { labels: Int32Array.from(a.labels), count: a.count } : null })));
