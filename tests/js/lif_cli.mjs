// Read a Leica LIF file with Studio's reader; print shape, names, calibration, notes and a hash of every plane.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readLif, lifSeries } from '../../docs/assets/studio/lif.js';
const [path, series] = process.argv.slice(2);
const b = readFileSync(path); const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
try {
  if (series === 'list') { console.log(JSON.stringify({ names: lifSeries(buf).list.map(s => s.name) })); process.exit(0); }
  const s = await readLif(buf, { name: path.split('/').pop(), series: series == null ? 0 : +series });
  const hashes = s.planes.map(p => createHash('sha256').update(Buffer.from(p.buffer, p.byteOffset, p.byteLength)).digest('hex'));
  console.log(JSON.stringify({ w: s.width, h: s.height, c: s.sizeC, z: s.sizeZ, t: s.sizeT, dtype: s.dtype, names: s.channels.map(c => c.name), cal: s.calibration, hashes, notes: s.notes, series: s.source.seriesName }));
} catch (e) { console.log(JSON.stringify({ error: e.message, advice: e.advice || '' })); }
