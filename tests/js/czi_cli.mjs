// Read a CZI file with Studio's reader; print shape, names, calibration and a hash of every plane.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readCzi } from '../../docs/assets/studio/czi.js';
const [path, scene] = process.argv.slice(2);
const b = readFileSync(path); const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
try {
  const s = await readCzi(buf, { name: path.split('/').pop(), scene: scene == null ? null : +scene });
  const hashes = s.planes.map(p => createHash('sha256').update(Buffer.from(p.buffer, p.byteOffset, p.byteLength)).digest('hex'));
  console.log(JSON.stringify({ w: s.width, h: s.height, c: s.sizeC, z: s.sizeZ, t: s.sizeT, dtype: s.dtype, names: s.channels?.map(c => c.name) || null, cal: s.calibration, hashes, notes: s.notes }));
} catch (e) { console.log(JSON.stringify({ error: e.message })); }
