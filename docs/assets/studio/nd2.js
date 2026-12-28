// Nikon ND2 (the modern chunked format, version 3) read in the browser. Checked against the nd2 Python
// package (BSD-3, tlambert03/nd2), whose chunk and CLX-lite layout this follows. Uncompressed and
// lossless (zlib) frames are read; lossy JPEG 2000 files (version 1 and 2) are refused with a reason.
// Loops: time and Z become Studio's T and Z; with several stage positions, one position is opened.

import { makeStack, StudioError, LIMITS, DEFAULT_COLORS, sha256 } from './stack.js?v=d332d25910';

const MAGIC = 0x0ABECEDA, JP2 = 0x0C000000;
const MAP_SIG = 'ND2 CHUNK MAP SIGNATURE 0000001!';
const FRAME_DATA = 4096; // pixel data starts 24 + 4072 bytes after an ImageDataSeq chunk's offset

const ascii = (u8, a, b) => { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u8[i]); return s; };

export function isNd2(buffer) {
  if (buffer.byteLength < 112) return false;
  const v = new DataView(buffer), m = v.getUint32(0, true);
  return m === MAGIC || m === JP2;
}

async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new StudioError('This browser cannot decompress ND2 data.', 'Use a recent Chrome, Edge, Firefox or Safari.');
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  return new Uint8Array(out);
}

// ---------- CLX lite: Nikon's binary key/value format for metadata chunks ----------
function utf16(u8, at, len) { let s = ''; for (let i = 0; i < len; i++) { const c = u8[at + 2 * i] | (u8[at + 2 * i + 1] << 8); if (!c) break; s += String.fromCharCode(c); } return s; }

export async function clxLite(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  async function block(pos, count, end) {
    const out = {};
    for (let n = 0; n < count && pos < end; n++) {
      const start = pos, type = u8[pos], nameLen = u8[pos + 1]; pos += 2;
      if (type === 76) { const inner = await inflate(u8.subarray(pos + 10, end)); return { value: await clxLite(inner), pos: end }; }
      if (type === 0 || type === 10 || type > 11) throw new StudioError('The ND2 metadata could not be read. The file may be damaged.');
      const name = utf16(u8, pos, nameLen).replace(/^[_a-z]*/, ''); pos += nameLen * 2;
      let value;
      switch (type) {
        case 1: value = !!u8[pos]; pos += 1; break;
        case 2: value = dv.getInt32(pos, true); pos += 4; break;
        case 3: value = dv.getUint32(pos, true); pos += 4; break;
        case 4: value = Number(dv.getBigInt64(pos, true)); pos += 8; break;
        case 5: value = Number(dv.getBigUint64(pos, true)); pos += 8; break;
        case 6: value = dv.getFloat64(pos, true); pos += 8; break;
        case 7: value = Number(dv.getBigUint64(pos, true)); pos += 8; break;
        case 8: { let e = pos; while (e + 1 < end && (u8[e] | u8[e + 1])) e += 2; value = utf16(u8, pos, (e - pos) / 2); pos = e + 2; break; }
        case 9: { const size = Number(dv.getBigUint64(pos, true)); pos += 8; value = u8.slice(pos, pos + size); pos += size; break; }
        case 11: {
          const items = dv.getUint32(pos, true), length = Number(dv.getBigUint64(pos + 4, true)); pos += 12;
          const stop = start + length;
          const inner = await block(pos, items, stop);
          value = inner.value; pos = stop + items * 8;
          if (Object.keys(value).length === 1 && '' in value) value = Array.isArray(value['']) ? value[''] : [value['']];
          break;
        }
        default: value = null;
      }
      if (name === '' && name in out) { if (!Array.isArray(out[name])) out[name] = [out[name]]; out[name].push(value); }
      else out[name] = value;
    }
    return { value: out, pos };
  }
  return (await block(0, Infinity, u8.length)).value;
}

// ---------- chunk map ----------
function chunkMap(u8, dv) {
  const n = u8.length;
  if (ascii(u8, n - 40, n - 8) !== MAP_SIG) throw new StudioError('This ND2 file has no chunk map at its end. It may be incomplete.', 'Copy the original file again and retry.');
  const at = Number(dv.getBigUint64(n - 8, true));
  if (!(at > 0 && at + 16 < n) || dv.getUint32(at, true) !== MAGIC) throw new StudioError('The ND2 chunk map is damaged.');
  const nameLen = dv.getUint32(at + 4, true), dataLen = Number(dv.getBigUint64(at + 8, true));
  let p = at + 16 + nameLen; const end = Math.min(n, p + dataLen), map = new Map();
  while (p < end) {
    let e = p; while (e < end && u8[e] !== 0x21) e++; // '!'
    const name = ascii(u8, p, e + 1); p = e + 1;
    if (name === MAP_SIG) break;
    map.set(name, Number(dv.getBigUint64(p, true))); p += 16;
  }
  return map;
}

function chunkData(u8, dv, offset) {
  if (dv.getUint32(offset, true) !== MAGIC) throw new StudioError('An ND2 chunk is damaged.');
  const nameLen = dv.getUint32(offset + 4, true), len = Number(dv.getBigUint64(offset + 8, true));
  const start = offset + 16 + nameLen;
  if (start + len > u8.length) throw new StudioError('The ND2 file is incomplete: a chunk runs past the end of the file.', 'Copy the original file again and retry.');
  return u8.subarray(start, start + len);
}

// Outer-to-inner loops of the experiment: [{ axis: 'T' | 'Z' | 'P', count }].
function loops(exp) {
  const out = []; let e = exp?.SLxExperiment ?? exp;
  for (let guard = 0; e && guard < 8; guard++) {
    const count = Number(e.LoopPars?.Count ?? e.Count ?? 0);
    const axis = { 1: 'T', 8: 'T', 2: 'P', 4: 'Z' }[Number(e.Type)];
    if (axis && count > 1) out.push({ axis, count, step: axis === 'Z' ? Number(e.LoopPars?.ZStep) || null : null });
    const next = e.NextLevelEx; e = Array.isArray(next) ? next[0] : next && typeof next === 'object' ? (next[0] ?? next.i0000000000 ?? Object.values(next)[0]) : null;
  }
  return out;
}

export async function readNd2(buffer, { name = 'image.nd2', position = 0 } = {}) {
  const bytes = buffer.byteLength;
  if (bytes > LIMITS.maxFileBytes) throw new StudioError(`This file is ${(bytes / 1048576).toFixed(0)} MiB, above the ${LIMITS.maxFileBytes / 1048576} MiB browser limit.`);
  const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
  if (dv.getUint32(0, true) === JP2) throw new StudioError('This is an older ND2 file (JPEG 2000), which the browser cannot read.', 'Open it in NIS-Elements or Fiji and save it as TIFF, or use the Lab analysis server.');
  if (dv.getUint32(0, true) !== MAGIC) throw new StudioError('This file is not an ND2 image.');
  const map = chunkMap(u8, dv);
  const need = k => { const o = map.get(k); if (o == null) throw new StudioError(`This ND2 file has no ${k.replace('!', '')} chunk.`, 'It may be incomplete or from an unsupported version.'); return o; };
  const attrs = (await clxLite(chunkData(u8, dv, need('ImageAttributesLV!')))).SLxImageAttributes;
  if (!attrs) throw new StudioError('The ND2 image attributes could not be read.');
  const width = attrs.Width, height = attrs.Height, comp = attrs.Comp || 1, bits = attrs.BpcInMemory, seq = attrs.SequenceCount;
  const widthBytes = attrs.WidthBytes || width * comp * (bits / 8);
  if (!(width > 0 && height > 0 && comp > 0 && seq > 0)) throw new StudioError('The ND2 file declares an empty image. It may be damaged.');
  if (attrs.Compression === 1) throw new StudioError('This ND2 file uses lossy compression, which is not measurement data and is not read here.');
  if (attrs.TileWidth && attrs.TileWidth !== width) throw new StudioError('Tiled ND2 files are not supported in the browser yet.', 'Use the Lab analysis server, or export a TIFF from NIS-Elements.');
  const dtype = bits === 8 ? 'uint8' : bits === 16 ? 'uint16' : bits === 32 ? 'float32' : null;
  if (!dtype) throw new StudioError(`${bits}-bit ND2 data is not supported.`);
  const Arr = { uint8: Uint8Array, uint16: Uint16Array, float32: Float32Array }[dtype], bpp = bits / 8;

  let exp = null; try { const o = map.get('ImageMetadataLV!'); if (o != null) exp = await clxLite(chunkData(u8, dv, o)); } catch { exp = null; }
  let L = loops(exp);
  if (L.reduce((a, l) => a * l.count, 1) !== seq) L = [{ axis: 'T', count: seq }]; // loops that do not add up: frames in order, as time
  const size = { T: 1, Z: 1, P: 1 }; for (const l of L) size[l.axis] *= l.count;
  const P = Math.max(0, Math.min(size.P - 1, position | 0));
  const total = width * height * comp * size.T * size.Z;
  if (width * height > LIMITS.maxPlanePixels || total > LIMITS.maxTotalPixels) throw new StudioError(`The ND2 file holds ${total.toLocaleString('en')} pixels, above what this browser tab can open.`, 'Export a smaller region or fewer planes from NIS-Elements.');

  const frames = new Map(); for (const [k, o] of map) { const m = /^ImageDataSeq\|(\d+)!$/.exec(k); if (m) frames.set(+m[1], o); }
  const lossless = attrs.Compression === 0;
  const planes = new Array(size.T * size.Z * comp);
  const strides = []; { let s = 1; for (let i = L.length - 1; i >= 0; i--) { strides[i] = s; s *= L[i].count; } }
  for (let t = 0; t < size.T; t++) for (let z = 0; z < size.Z; z++) {
    let idx = 0; L.forEach((l, i) => { idx += (l.axis === 'T' ? t : l.axis === 'Z' ? z : P) * strides[i]; });
    const off = frames.get(idx);
    if (off == null) throw new StudioError(`ND2 frame ${idx + 1} is missing. The file may be incomplete.`);
    let data, rowBytes = widthBytes, dataStart = 0;
    if (lossless) { data = await inflate(chunkData(u8, dv, off).subarray(8)); rowBytes = width * comp * bpp; }
    else { data = u8; dataStart = off + FRAME_DATA; }
    if (dataStart + rowBytes * (height - 1) + width * comp * bpp > data.length) throw new StudioError(`ND2 frame ${idx + 1} is shorter than its declared size. The file is incomplete or damaged.`);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let c = 0; c < comp; c++) {
      const out = new Arr(width * height);
      for (let y = 0; y < height; y++) {
        let p = dataStart + y * rowBytes + c * bpp;
        for (let x = 0; x < width; x++, p += comp * bpp) out[y * width + x] = bpp === 1 ? data[p] : bpp === 2 ? view.getUint16(p, true) : view.getFloat32(p, true);
      }
      planes[(t * size.Z + z) * comp + c] = out;
    }
  }

  // Names, pixel size and objective, from the first frame's metadata.
  let channels = null, calibration = null; const notes = [];
  try {
    const o = map.get('ImageMetadataSeqLV|0!');
    if (o != null) {
      const pm = (await clxLite(chunkData(u8, dv, o))).SLxPictureMetadata || {};
      const planesMeta = pm.PicturePlanes?.Plane || pm.PicturePlanes?.PlaneNew || {};
      const list = Array.isArray(planesMeta) ? planesMeta : Object.values(planesMeta);
      if (list.length === comp) channels = list.map((p, i) => ({ name: String(p?.Description || `Channel ${i + 1}`).slice(0, 60), color: DEFAULT_COLORS[i % DEFAULT_COLORS.length] }));
      if (pm.Calibration > 0) calibration = { x: pm.Calibration, y: pm.Calibration * (pm.Aspect || 1), z: L.find(l => l.axis === 'Z')?.step || null, unit: 'µm' };
      if (pm.ObjectiveName) notes.push(`Objective: ${pm.ObjectiveName}${pm.ObjectiveNA ? `, NA ${pm.ObjectiveNA}` : ''}.`);
    }
  } catch { /* names and calibration are optional */ }
  if (size.P > 1) notes.push(`The file has ${size.P} stage positions; position ${P + 1} is open.`);
  return makeStack({
    width, height, sizeC: comp, sizeZ: size.Z, sizeT: size.T, dtype, planes, calibration, channels,
    source: { name, bytes, sha256: await sha256(u8), format: 'ND2', positions: size.P, position: P },
    axes: `ND2 loops ${L.map(l => `${l.axis}${l.count}`).join(' ') || 'single frame'}${lossless ? ', lossless' : ''}`, notes,
  });
}
