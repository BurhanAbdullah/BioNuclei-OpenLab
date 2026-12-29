// ChromatinMap on raw files: plane (float32), labels (int32), w, h, scales "1,2,4". Prints the nuclei rows and
// writes the band-pass (difference of Gaussians) and local-CV maps of every scale next to the plane.
import { readFileSync, writeFileSync } from 'node:fs';
import { chromatinMap } from '../../docs/assets/studio/chromatinmap.js';
const [planePath, labelPath, w, h, scales] = process.argv.slice(2);
const b = readFileSync(planePath), plane = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
const l = readFileSync(labelPath), labels = new Int32Array(l.buffer, l.byteOffset, l.byteLength / 4);
const ids = [...new Set(labels)].filter(v => v > 0).sort((a, c) => a - c);
const r = chromatinMap(plane, labels, ids.map(object_id => ({ object_id })), +w, +h, { scales: scales.split(',').map(Number) });
for (const [s, m] of r.maps) { writeFileSync(`${planePath}.dog${s}`, Buffer.from(m.dog.buffer)); writeFileSync(`${planePath}.cv${s}`, Buffer.from(m.cv.buffer)); }
console.log(JSON.stringify({ nuclei: r.nuclei, summary: r.summary }));
