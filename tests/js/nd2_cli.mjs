// Read an ND2 file with Studio's reader and print its shape, names, calibration and per-plane sums.
import { readFileSync } from 'node:fs';
import { readNd2 } from '../../docs/assets/studio/nd2.js';
import { createHash } from 'node:crypto';
const [path, position] = process.argv.slice(2);
const b = readFileSync(path); const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
try {
  const s = await readNd2(buf, { name: path.split('/').pop(), position: +(position || 0) });
  const sums = s.planes.map(p => { let a = 0; for (const v of p) a += v; return a; });
  const firsts = s.planes.map(p => Array.from(p.subarray(0, 8)));
  const hashes = s.planes.map(p => createHash('sha256').update(Buffer.from(p.buffer, p.byteOffset, p.byteLength)).digest('hex'));
  console.log(JSON.stringify({ hashes, w: s.width, h: s.height, c: s.sizeC, z: s.sizeZ, t: s.sizeT, dtype: s.dtype, names: s.channels.map(c => c.name), cal: s.calibration, sums, firsts, sha: s.source.sha256, notes: s.notes }));
} catch (e) { console.log(JSON.stringify({ error: e.message })); }
