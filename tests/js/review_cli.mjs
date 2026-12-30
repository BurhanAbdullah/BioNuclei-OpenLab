// Outlines (int32) + plane (float32) -> measureObjects rows -> review queue and edge contrast.
import { readFileSync } from 'node:fs';
import { measureObjects } from '../../docs/assets/studio/morphology.js';
import { reviewQueue, edgeContrast } from '../../docs/assets/studio/review.js';
const [lp, pp, w, h] = process.argv.slice(2);
const lb = readFileSync(lp), labels = new Int32Array(lb.buffer, lb.byteOffset, lb.byteLength / 4);
const pb = readFileSync(pp), plane = new Float32Array(pb.buffer, pb.byteOffset, pb.byteLength / 4);
let count = 0; for (const v of labels) if (v > count) count = v;
const rows = measureObjects(labels, count, +w, +h, { planes: [plane], channelNames: ['DNA'] });
const q = reviewQueue(rows, labels, plane, +w, +h);
console.log(JSON.stringify({ queue: q, edge: Object.fromEntries(edgeContrast(labels, plane, +w, +h)) }));
