// Zeiss CZI (ZISRAW) read in the browser. Checked against files written by Zeiss's own pylibCZIrw.
// Read: uncompressed and zstd (both Zeiss variants, including the hi-lo byte packing) subblocks; gray
// 8-bit, 16-bit and 32-bit float; tiled (mosaic) images, which are put together from their tile
// positions; one scene at a time. Refused with a reason: JPEG and JPEG XR compression (lossy, or
// needing a decoder this page does not have), colour (BGR) pixel types and pyramid levels.

import { makeStack, StudioError, LIMITS, DEFAULT_COLORS, sha256 } from './stack.js?v=d332d25910';
import { decompress as zstd } from '../vendor/fzstd-0.1.1.mjs';

const PIXEL = { 0: ['uint8', 1], 1: ['uint16', 2], 2: ['float32', 4] };
const COLOUR = { 3: 'BGR 24-bit', 4: 'BGR 48-bit', 8: 'BGR float', 9: 'BGRA 32-bit', 10: 'complex', 11: 'complex', 12: '32-bit integer', 13: '64-bit integer' };
const COMPRESSION = { 1: 'JPEG', 2: 'LZW', 4: 'JPEG XR' };

const id16 = (u8, at) => { let s = ''; for (let i = 0; i < 16 && u8[at + i]; i++) s += String.fromCharCode(u8[at + i]); return s; };

export function isCzi(buffer) { return buffer.byteLength >= 512 && id16(new Uint8Array(buffer, 0, 16), 0) === 'ZISRAWFILE'; }

function entry(dv, u8, p) {
  if (String.fromCharCode(u8[p], u8[p + 1]) !== 'DV') throw new StudioError('A CZI directory entry is damaged.');
  const e = { pixel: dv.getInt32(p + 2, true), pos: Number(dv.getBigInt64(p + 6, true)), compression: dv.getInt32(p + 18, true), pyramid: u8[p + 22], dims: {} };
  const n = dv.getInt32(p + 28, true);
  if (!(n > 0 && n < 32)) throw new StudioError('A CZI directory entry is damaged.');
  for (let k = 0; k < n; k++) {
    const q = p + 32 + 20 * k; let name = ''; for (let i = 0; i < 4 && u8[q + i]; i++) name += String.fromCharCode(u8[q + i]);
    e.dims[name] = { start: dv.getInt32(q + 4, true), size: dv.getInt32(q + 8, true), stored: dv.getInt32(q + 16, true) };
  }
  e.bytes = 32 + 20 * n;
  return e;
}

function text(xml, tag) { const m = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(xml); return m ? m[1] : null; }

function metadata(xml) {
  const names = [...xml.matchAll(/<Channel\b[^>]*\bName="([^"]*)"/g)].map(m => m[1]);
  const dist = {}; for (const m of xml.matchAll(/<Distance\b[^>]*\bId="([XYZ])"[^>]*>([\s\S]*?)<\/Distance>/g)) { const v = Number(text(m[2], 'Value')); if (v > 0) dist[m[1]] = +(v * 1e6).toPrecision(12); } // metres to µm
  return { names, calibration: dist.X ? { x: dist.X, y: dist.Y || dist.X, z: dist.Z || null, unit: 'µm' } : null };
}

function pixelsOf(u8, dv, e, len, Arr, bpp) {
  const start = e.pos + 32; // segment header
  const metaSize = dv.getInt32(start, true), dataSize = Number(dv.getBigInt64(start + 8, true));
  const head = Math.max(256, 16 + e.bytes);
  const at = start + head + metaSize;
  if (!(dataSize >= 0) || at + dataSize > u8.length) throw new StudioError('The CZI file is incomplete: image data runs past the end of the file.', 'Copy the original file again and retry.');
  let raw = u8.subarray(at, at + dataSize), hiLo = false;
  if (e.compression === 5) raw = zstd(raw);
  else if (e.compression === 6) {
    const hs = raw[0]; // header: its own size, then chunks; chunk 1 carries the hi-lo flag
    for (let p = 1; p < hs;) { const type = raw[p]; if (type === 1) { hiLo = !!(raw[p + 1] & 1); p += 2; } else break; }
    raw = zstd(raw.subarray(hs));
  } else if (e.compression !== 0) throw new StudioError(`This CZI file uses ${COMPRESSION[e.compression] || `compression ${e.compression}`}, which the browser cannot read.`, 'Save it from ZEN as uncompressed or zstd CZI, or as OME-TIFF.');
  if (raw.length < len * bpp) throw new StudioError('A CZI image block is shorter than its declared size. The file may be damaged.');
  if (hiLo && bpp === 2) { const out = new Uint16Array(len); for (let i = 0; i < len; i++) out[i] = raw[i] | (raw[len + i] << 8); return out; }
  const copy = raw.slice(0, len * bpp); return new Arr(copy.buffer, 0, len);
}

export async function readCzi(buffer, { name = 'image.czi', scene = null } = {}) {
  const bytes = buffer.byteLength;
  if (bytes > LIMITS.maxFileBytes) throw new StudioError(`This file is ${(bytes / 1048576).toFixed(0)} MiB, above the ${LIMITS.maxFileBytes / 1048576} MiB browser limit.`);
  const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
  if (id16(u8, 0) !== 'ZISRAWFILE') throw new StudioError('This file is not a CZI image.');
  const dirPos = Number(dv.getBigInt64(32 + 52, true)), metaPos = Number(dv.getBigInt64(32 + 60, true));
  if (!(dirPos > 0 && dirPos + 160 < bytes) || id16(u8, dirPos) !== 'ZISRAWDIRECTORY') throw new StudioError('The CZI file has no readable directory. It may be incomplete.');
  const count = dv.getInt32(dirPos + 32, true);
  if (!(count > 0 && count < 1e7)) throw new StudioError('The CZI directory is damaged.');
  let entries = []; for (let i = 0, p = dirPos + 160; i < count; i++) { const e = entry(dv, u8, p); entries.push(e); p += e.bytes; }
  // Full resolution only: a stored size smaller than the logical size is a pyramid level.
  entries = entries.filter(e => e.pyramid === 0 && e.dims.X && e.dims.X.size === e.dims.X.stored);
  if (!entries.length) throw new StudioError('This CZI file holds no full-resolution image.');
  const scenes = [...new Set(entries.map(e => e.dims.S?.start ?? 0))].sort((a, b) => a - b);
  const S = scene ?? scenes[0];
  entries = entries.filter(e => (e.dims.S?.start ?? 0) === S);
  const types = new Set(entries.map(e => e.pixel));
  if (types.size > 1) throw new StudioError('This CZI file mixes pixel types between its planes, which is not supported.');
  const pt = [...types][0];
  if (!PIXEL[pt]) throw new StudioError(`CZI ${COLOUR[pt] || `pixel type ${pt}`} images are not supported in the browser.`, 'Export the channels from ZEN as gray OME-TIFF.');
  const [dtype, bpp] = PIXEL[pt], Arr = { uint8: Uint8Array, uint16: Uint16Array, float32: Float32Array }[dtype];

  const span = k => { const v = entries.map(e => e.dims[k]?.start ?? 0); return [Math.min(...v), Math.max(...v)]; };
  const [c0, c1] = span('C'), [z0, z1] = span('Z'), [t0, t1] = span('T');
  const sizeC = c1 - c0 + 1, sizeZ = z1 - z0 + 1, sizeT = t1 - t0 + 1;
  const x0 = Math.min(...entries.map(e => e.dims.X.start)), y0 = Math.min(...entries.map(e => e.dims.Y.start));
  const width = Math.max(...entries.map(e => e.dims.X.start + e.dims.X.size)) - x0, height = Math.max(...entries.map(e => e.dims.Y.start + e.dims.Y.size)) - y0;
  const total = width * height * sizeC * sizeZ * sizeT;
  if (width * height > LIMITS.maxPlanePixels || total > LIMITS.maxTotalPixels) throw new StudioError(`The CZI scene holds ${total.toLocaleString('en')} pixels, above what this browser tab can open.`, 'Export a smaller region or fewer planes from ZEN.');

  const planes = Array.from({ length: sizeC * sizeZ * sizeT }, () => new Arr(width * height));
  const filled = new Uint8Array(planes.length);
  // Tiles are drawn in M order, so where tiles overlap the later one wins, as ZEN shows them.
  entries.sort((a, b) => (a.dims.M?.start ?? 0) - (b.dims.M?.start ?? 0));
  for (const e of entries) {
    const w = e.dims.X.size, h = e.dims.Y.size;
    const px = pixelsOf(u8, dv, e, w * h, Arr, bpp);
    const c = (e.dims.C?.start ?? 0) - c0, z = (e.dims.Z?.start ?? 0) - z0, t = (e.dims.T?.start ?? 0) - t0;
    const k = (t * sizeZ + z) * sizeC + c, out = planes[k], ox = e.dims.X.start - x0, oy = e.dims.Y.start - y0;
    for (let y = 0; y < h; y++) out.set(px.subarray(y * w, (y + 1) * w), (oy + y) * width + ox);
    filled[k] = 1;
  }
  const notes = [];
  const missing = filled.reduce((n, f) => n + !f, 0);
  if (missing) notes.push(`${missing} of the ${planes.length} planes have no image data in the file; they are shown as zero.`);
  if (scenes.length > 1) notes.push(`The file has ${scenes.length} scenes; scene ${scenes.indexOf(S) + 1} is open.`);
  if (entries.some(e => (e.dims.M?.start ?? 0) > 0)) notes.push(`Put together from ${entries.filter(e => (e.dims.C?.start ?? 0) === c0 && (e.dims.Z?.start ?? 0) === z0 && (e.dims.T?.start ?? 0) === t0).length} tiles.`);

  let channels = null, calibration = null;
  if (metaPos > 0 && id16(u8, metaPos) === 'ZISRAWMETADATA') {
    const xmlSize = dv.getInt32(metaPos + 32, true), at = metaPos + 32 + 256;
    if (xmlSize > 0 && at + xmlSize <= bytes) {
      const m = metadata(new TextDecoder().decode(u8.subarray(at, at + xmlSize)));
      if (m.names.length >= sizeC) channels = m.names.slice(c0, c0 + sizeC).map((n, i) => ({ name: (n || `Channel ${i + 1}`).slice(0, 60), color: DEFAULT_COLORS[i % DEFAULT_COLORS.length] }));
      calibration = m.calibration;
    }
  }
  return makeStack({
    width, height, sizeC, sizeZ, sizeT, dtype, planes, calibration, channels,
    source: { name, bytes, sha256: await sha256(u8), format: 'CZI', scenes: scenes.length, scene: S },
    axes: `CZI C${sizeC} Z${sizeZ} T${sizeT}${scenes.length > 1 ? `, scene ${scenes.indexOf(S) + 1} of ${scenes.length}` : ''}`, notes,
  });
}
