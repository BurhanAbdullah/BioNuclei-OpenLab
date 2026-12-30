// Read an OME-Zarr folder with Studio's reader; print shape, names, calibration, notes and a hash of every plane.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { readZarr, zarrSeries } from '../../docs/assets/studio/zarr.js';
const [dir, series] = process.argv.slice(2);
const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dir).map(p => ({ webkitRelativePath: basename(dir) + '/' + relative(dir, p).replace(/\\/g, '/'), name: basename(p), size: statSync(p).size, arrayBuffer: async () => { const b = readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } }));
const { storeFromFiles } = await import('../../docs/assets/studio/zarr.js');
try {
  const store = storeFromFiles(files);
  if (series === 'list') { console.log(JSON.stringify({ names: (await zarrSeries(store)).list.map(s => s.name) })); process.exit(0); }
  const s = await readZarr(store, { series: series == null ? 0 : +series });
  const hashes = s.planes.map(p => createHash('sha256').update(Buffer.from(p.buffer, p.byteOffset, p.byteLength)).digest('hex'));
  console.log(JSON.stringify({ w: s.width, h: s.height, c: s.sizeC, z: s.sizeZ, t: s.sizeT, dtype: s.dtype, names: s.channels.map(c => c.name), cal: s.calibration, hashes, notes: s.notes, level: s.source.level, sha256: s.source.sha256 }));
} catch (e) { console.log(JSON.stringify({ error: e.message, advice: e.advice || '' })); }
