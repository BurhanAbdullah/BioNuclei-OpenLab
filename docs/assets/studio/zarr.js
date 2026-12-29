// OME-Zarr (OME-NGFF 0.4 on zarr v2, 0.5 on zarr v3) read in the browser from a folder the user picks.
// Reads one multiscale image: the finest pyramid level that fits Studio's limits, axes t, c, z, y, x in any
// subset (y and x required), channel labels from "omero", and pixel size, Z step and time step from the
// level's scale. A bioformats2raw folder (series 0, 1, …) opens one series at a time.
// Refused with a reason: sharded arrays, HCS plates, Fortran order, filters, and other zarr codecs.

import { makeStack, StudioError, LIMITS, DEFAULT_COLORS, sha256 } from './stack.js?v=d332d25910';
import { blosc, inflate, zstd } from './codecs.js?v=95cf7b3046';

// A store maps a path inside the dataset ("s0/0/1/2") to bytes, or null when the file is absent.
export function storeFromFiles(files) {
  const map = new Map();
  for (const f of files) {
    const rel = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
    map.set(rel, f);
  }
  // The dataset root is the shallowest folder holding zarr metadata.
  const roots = [...map.keys()].filter(k => /(^|\/)(\.zattrs|\.zgroup|zarr\.json)$/.test(k)).map(k => k.replace(/(^|\/)[^/]+$/, ''));
  if (!roots.length) throw new StudioError('This folder holds no zarr metadata (.zattrs, .zgroup or zarr.json).', 'Choose the folder whose name ends in .zarr, or a folder inside it.');
  const root = roots.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length)[0];
  const pre = root ? `${root}/` : '';
  const name = (root.split('/').pop() || files[0]?.name || 'dataset.zarr');
  let bytes = 0; for (const f of map.values()) bytes += f.size || 0;
  return {
    name, bytes, files: map.size,
    async get(path) { const f = map.get(pre + path); return f ? new Uint8Array(await f.arrayBuffer()) : null; },
  };
}

const json = async (store, path) => { const b = await store.get(path); if (!b) return null; try { return JSON.parse(new TextDecoder().decode(b)); } catch { throw new StudioError(`${path} is not valid JSON.`); } };

// Group attributes and zarr version at a path ('' for the root).
async function group(store, path) {
  const p = path ? `${path}/` : '';
  const v3 = await json(store, `${p}zarr.json`);
  if (v3) return { version: 3, attrs: v3.attributes?.ome ? { ...v3.attributes.ome, _v3: true } : (v3.attributes || {}), node: v3 };
  const attrs = await json(store, `${p}.zattrs`), g = await json(store, `${p}.zgroup`), a = await json(store, `${p}.zarray`);
  if (attrs || g || a) return { version: 2, attrs: attrs || {}, node: a };
  return null;
}

// The images in the dataset: the root itself, or bioformats2raw series 0, 1, 2, …
export async function zarrSeries(store) {
  const root = await group(store, '');
  if (!root) throw new StudioError('No zarr metadata at the top of this folder.');
  if (root.attrs.plate || root.attrs.well) throw new StudioError('This is an HCS plate or well, which Studio does not open as one image.', 'Choose the folder of one field inside a well (for example A/1/0).');
  if (root.attrs.multiscales) return { root, list: [{ path: '', name: root.attrs.multiscales[0]?.name || store.name }] };
  const list = [];
  for (let i = 0; i < 10000; i++) {
    const g = await group(store, String(i));
    if (!g?.attrs.multiscales) break;
    list.push({ path: String(i), name: g.attrs.multiscales[0]?.name || `Series ${i}` });
  }
  if (!list.length) throw new StudioError('This folder has no OME-Zarr image (no "multiscales" metadata).', 'Choose the folder of an OME-Zarr image.');
  return { root, list };
}

const DTYPES2 = { u1: 'uint8', i1: 'int8', u2: 'uint16', i2: 'int16', u4: 'uint32', i4: 'int32', f4: 'float32', f8: 'float64' };
const SIZE = { uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4, float32: 4, float64: 8 };

async function arrayMeta(store, path) {
  const v3 = await json(store, `${path}/zarr.json`);
  if (v3) {
    if (v3.node_type !== 'array') throw new StudioError(`${path} is not a zarr array.`);
    const dtype = v3.data_type;
    if (!SIZE[dtype]) throw new StudioError(`Pixels of type ${dtype} are not supported.`);
    if (v3.chunk_grid?.name !== 'regular') throw new StudioError(`The chunk grid "${v3.chunk_grid?.name}" is not supported.`);
    let endian = 'little'; const steps = [];
    for (const c of v3.codecs || []) {
      if (c.name === 'bytes') endian = c.configuration?.endian || 'little';
      else if (c.name === 'zstd' || c.name === 'gzip' || c.name === 'blosc') steps.push(c.name);
      else if (c.name === 'crc32c') steps.push('crc32c');
      else if (c.name === 'sharding_indexed') throw new StudioError('This dataset uses sharding (zarr v3), which Studio does not read yet.', 'Rewrite it without sharding, or open it in napari or Fiji.');
      else throw new StudioError(`The zarr codec "${c.name}" is not supported.`, 'Rewrite the data with zstd, gzip or Blosc compression.');
    }
    const enc = v3.chunk_key_encoding || { name: 'default' }, sep = enc.configuration?.separator ?? (enc.name === 'v2' ? '.' : '/');
    const key = enc.name === 'v2' ? idx => idx.join(sep) || '0' : idx => ['c', ...idx].join(sep);
    return { shape: v3.shape, chunks: v3.chunk_grid.configuration.chunk_shape, dtype, little: endian !== 'big', fill: v3.fill_value ?? 0, steps: steps.reverse(), key };
  }
  const a = await json(store, `${path}/.zarray`);
  if (!a) throw new StudioError(`The array ${path} is missing from the folder.`, 'The folder may be incomplete. Copy it again.');
  if (a.order && a.order !== 'C') throw new StudioError('This array is stored in Fortran order, which Studio does not read.');
  if (a.filters?.length) throw new StudioError(`This array uses zarr filters (${a.filters.map(f => f.id).join(', ')}), which Studio does not read.`);
  const m = /^([<>|])([uif])(\d)$/.exec(a.dtype || '');
  const dtype = m && DTYPES2[m[2] + m[3]];
  if (!dtype) throw new StudioError(`Pixels of type ${a.dtype} are not supported.`);
  const comp = a.compressor?.id ?? null;
  if (comp && !['blosc', 'zstd', 'gzip', 'zlib'].includes(comp)) throw new StudioError(`The compressor "${comp}" is not supported.`, 'Rewrite the data with zstd, gzip or Blosc compression.');
  const sep = a.dimension_separator || '.';
  return { shape: a.shape, chunks: a.chunks, dtype, little: m[1] !== '>', fill: a.fill_value ?? 0, steps: comp ? [comp] : [], key: idx => idx.join(sep) || '0' };
}

async function decode(bytes, steps) {
  for (const s of steps) {
    if (s === 'blosc') bytes = await blosc(bytes);
    else if (s === 'zstd') bytes = zstd(bytes);
    else if (s === 'gzip') bytes = await inflate(bytes, 'gzip');
    else if (s === 'zlib') bytes = await inflate(bytes, 'deflate');
    else if (s === 'crc32c') bytes = bytes.subarray(0, bytes.length - 4);
  }
  return bytes;
}

function reader(dtype, little, dv) {
  switch (dtype) {
    case 'uint8': return i => dv.getUint8(i);
    case 'int8': return i => dv.getInt8(i);
    case 'uint16': return i => dv.getUint16(2 * i, little);
    case 'int16': return i => dv.getInt16(2 * i, little);
    case 'uint32': return i => dv.getUint32(4 * i, little);
    case 'int32': return i => dv.getInt32(4 * i, little);
    case 'float32': return i => dv.getFloat32(4 * i, little);
    default: return i => dv.getFloat64(8 * i, little);
  }
}

const TO_MICRON = { angstrom: 1e-4, nanometer: 1e-3, micrometer: 1, millimeter: 1e3, centimeter: 1e4, meter: 1e6 };
const SECONDS = { second: 1, millisecond: 1e-3, microsecond: 1e-6, minute: 60, hour: 3600 };

export async function readZarr(store, { series: pick = 0 } = {}) {
  const { list } = await zarrSeries(store);
  if (!(pick >= 0 && pick < list.length)) throw new StudioError(`Series ${pick + 1} is not in this dataset, which has ${list.length}.`);
  const base = list[pick].path, g = await group(store, base);
  const ms = g.attrs.multiscales?.[0];
  if (!ms?.datasets?.length) throw new StudioError('The multiscales metadata lists no datasets.');
  const version = g.attrs.version || ms.version || (g.attrs._v3 ? '0.5' : '0.4');
  const axes = (ms.axes || ['t', 'c', 'z', 'y', 'x'].slice(-((await arrayMeta(store, join(base, ms.datasets[0].path))).shape.length))).map(a => (typeof a === 'string' ? { name: a } : a));
  const names = axes.map(a => String(a.name).toLowerCase());
  const at = n => names.indexOf(n);
  if (at('y') < 0 || at('x') < 0) throw new StudioError(`This image has axes ${names.join(', ')}; Studio needs y and x.`);
  const unknown = names.filter(n => !['t', 'c', 'z', 'y', 'x'].includes(n));
  if (unknown.length) throw new StudioError(`This image has an axis Studio does not know (${unknown.join(', ')}).`);

  // The finest level that fits the limits.
  let level = -1, meta = null;
  for (let k = 0; k < ms.datasets.length; k++) {
    const m = await arrayMeta(store, join(base, ms.datasets[k].path));
    const size = n => (at(n) >= 0 ? m.shape[at(n)] : 1);
    const plane = size('x') * size('y'), total = plane * size('c') * size('z') * size('t');
    if (plane <= LIMITS.maxPlanePixels && total <= LIMITS.maxTotalPixels) { level = k; meta = m; break; }
  }
  if (level < 0) throw new StudioError('Even the smallest pyramid level of this image is above what this browser tab can open.', 'Open a crop or fewer time points, exported from napari or Fiji.');
  const m = meta, size = n => (at(n) >= 0 ? m.shape[at(n)] : 1);
  const W = size('x'), H = size('y'), C = size('c'), Z = size('z'), T = size('t');
  const outType = m.dtype === 'uint8' || m.dtype === 'uint16' || m.dtype === 'float32' ? m.dtype : 'float32';
  const Out = { uint8: Uint8Array, uint16: Uint16Array, float32: Float32Array }[outType];
  const planes = Array.from({ length: T * Z * C }, () => new Out(W * H));
  if (m.fill) for (const p of planes) p.fill(m.fill);

  // Visit every chunk once and copy its pixels into the planes.
  const nd = m.shape.length, grid = m.shape.map((s, i) => Math.ceil(s / m.chunks[i]));
  const strides = m.chunks.map((_, i) => m.chunks.slice(i + 1).reduce((a, b) => a * b, 1));
  const idx = new Array(nd).fill(0), path = join(base, ms.datasets[level].path);
  let missing = 0;
  for (let done = false; !done;) {
    const raw = await store.get(`${path}/${m.key(idx)}`);
    if (!raw) missing++;
    else {
      const bytes = await decode(raw, m.steps);
      const count = strides[0] * m.chunks[0];
      if (bytes.length < count * SIZE[m.dtype]) throw new StudioError(`A chunk of ${path} decoded to ${bytes.length} bytes, fewer than its ${count} pixels need.`);
      // Fast path: same type, little-endian, x last: copy whole rows from a typed view.
      const direct = m.little && m.dtype === outType && strides[at('x')] === 1;
      let view = null;
      if (direct) {
        const n = count, al = bytes.byteOffset % SIZE[m.dtype] === 0 ? bytes : bytes.slice(0, n * SIZE[m.dtype]);
        view = new Out(al.buffer, al.byteOffset, n);
      }
      const get = direct ? null : reader(m.dtype, m.little, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      const lo = idx.map((c, i) => c * m.chunks[i]), hi = lo.map((l, i) => Math.min(l + m.chunks[i], m.shape[i]));
      const pos = lo.slice();
      const xi = at('x'), yi = at('y');
      for (;;) {
        // pos walks every element of the chunk except along x, which is copied as a row.
        const t = at('t') >= 0 ? pos[at('t')] : 0, z = at('z') >= 0 ? pos[at('z')] : 0, c = at('c') >= 0 ? pos[at('c')] : 0;
        const plane = planes[(t * Z + z) * C + c], y = pos[yi];
        let local = 0; for (let i = 0; i < nd; i++) if (i !== xi) local += (pos[i] - lo[i]) * strides[i];
        if (view) plane.set(view.subarray(local, local + hi[xi] - lo[xi]), y * W + lo[xi]);
        else for (let x = lo[xi]; x < hi[xi]; x++) plane[y * W + x] = get(local + (x - lo[xi]) * strides[xi]);
        let k = nd - 1;
        for (; k >= 0; k--) { if (k === xi) continue; if (++pos[k] < hi[k]) break; pos[k] = lo[k]; }
        if (k < 0) break;
      }
    }
    let k = nd - 1;
    for (; k >= 0; k--) { if (++idx[k] < grid[k]) break; idx[k] = 0; }
    done = k < 0;
  }

  // Calibration: the level's scale, times any scale that applies to every level.
  const scaleOf = ts => (ts || []).filter(t => t.type === 'scale').reduce((acc, t) => acc.map((v, i) => v * (t.scale?.[i] ?? 1)), new Array(nd).fill(1));
  const sc = scaleOf(ms.datasets[level].coordinateTransformations).map((v, i) => v * scaleOf(ms.coordinateTransformations)[i]);
  const unitOf = n => axes[at(n)]?.unit;
  // Lengths are converted to micrometres, so axes in different units (x in nm, z in µm) still agree.
  const um = n => sc[at(n)] * TO_MICRON[unitOf(n)];
  const known = ['x', 'y', 'z'].filter(n => at(n) >= 0).every(n => TO_MICRON[unitOf(n)]);
  const hasScale = ms.datasets[level].coordinateTransformations?.some(t => t.type === 'scale');
  const calibration = known && hasScale ? {
    x: um('x'), y: um('y'), z: at('z') >= 0 && Z > 1 ? um('z') : null, unit: 'µm',
    ...(at('t') >= 0 && T > 1 && SECONDS[unitOf('t')] ? { t: sc[at('t')] * SECONDS[unitOf('t')] } : {}),
  } : null;

  const notes = [`OME-Zarr ${version}, zarr v${g.version}.`];
  if (level > 0) {
    const m0 = await arrayMeta(store, join(base, ms.datasets[0].path));
    notes.push(`The full-resolution level is too large for this tab, so pyramid level ${level} (${W} × ${H} instead of ${m0.shape[at('x')]} × ${m0.shape[at('y')]}) is open.`);
  }
  if (outType !== m.dtype) notes.push(`${m.dtype} pixels are shown as 32-bit float.${m.dtype === 'uint32' || m.dtype === 'int32' ? ' Values above 16,777,216 lose precision.' : ''}`);
  if (missing) notes.push(`${missing} chunk${missing === 1 ? ' is' : 's are'} absent and filled with ${m.fill}, as zarr defines.`);
  if (!calibration && hasScale) notes.push('The pixel size was not read: the spatial axes have no length unit.');
  if (list.length > 1) notes.push(`The dataset has ${list.length} series; series ${pick + 1}, "${list[pick].name}", is open.`);

  // A folder has no single file to hash, so the record holds a digest of the decoded pixels instead.
  const each = []; for (const p of planes) each.push(await sha256(new Uint8Array(p.buffer, p.byteOffset, p.byteLength)));
  const digest = await sha256(new TextEncoder().encode(each.join('')));
  const labels = g.attrs.omero?.channels || [];
  const channels = Array.from({ length: C }, (_, c) => ({ name: String(labels[c]?.label || `Channel ${c + 1}`).slice(0, 60), color: DEFAULT_COLORS[c % DEFAULT_COLORS.length] }));
  return makeStack({
    width: W, height: H, sizeC: C, sizeZ: Z, sizeT: T, dtype: outType, planes, calibration, channels,
    source: { name: store.name, bytes: store.bytes, sha256: digest, sha256_of: 'decoded pixels of the open level (SHA-256 of each plane, then of those)', format: 'OME-Zarr', level, series: list.length, seriesIndex: pick, seriesName: list[pick].name, seriesNames: list.map(e => e.name) },
    axes: `OME-Zarr ${names.join('')} level ${level}`, notes,
  });
}

const join = (a, b) => (a ? `${a}/${b}` : b);
