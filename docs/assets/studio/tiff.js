// TIFF import for Image Studio. Decodes pages with UTIF.js (passed in, so the
// same code runs in the browser and in Node tests), reads ImageJ and OME-XML
// metadata, and builds a Stack with X, Y, Z, C and T axes. Every assumption the
// reader has to make is written to stack.notes.

import { makeStack, sha256, StudioError, LIMITS, DEFAULT_COLORS } from './stack.js?v=d332d25910';

const UNIT_ALIASES = { micron: 'µm', microns: 'µm', um: 'µm', 'µm': 'µm', 'μm': 'µm', nm: 'nm', mm: 'mm', cm: 'cm', m: 'm' };
const TO_MICRON = { 'µm': 1, nm: 1e-3, mm: 1e3, cm: 1e4, m: 1e6 };

function tag(page, id) {
  const v = page['t' + id];
  return v == null ? null : v;
}

function first(page, id, fallback = null) {
  const v = tag(page, id);
  if (v == null) return fallback;
  return Array.isArray(v) ? v[0] : v;
}

function text(page, id) {
  const v = tag(page, id);
  if (v == null) return '';
  return Array.isArray(v) ? v.join('') : String(v);
}

function normUnit(u) {
  if (!u) return null;
  const key = String(u).trim().replace(/\\u00B5/gi, 'µ').toLowerCase();
  return UNIT_ALIASES[key] || UNIT_ALIASES[key.replace('μ', 'µ')] || null;
}

export function parseImageJ(desc) {
  if (!desc || !desc.startsWith('ImageJ=')) return null;
  const out = {};
  for (const line of desc.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  const num = k => (out[k] != null && out[k] !== '' && Number.isFinite(+out[k]) ? +out[k] : null);
  return {
    channels: num('channels') || 1, slices: num('slices') || 1, frames: num('frames') || 1,
    images: num('images'), unit: normUnit(out.unit), spacing: num('spacing'),
    // Seconds between time points: finterval, or 1/fps. ImageJ writes either.
    frameInterval: num('finterval') || (num('fps') ? 1 / num('fps') : null), raw: out,
  };
}

// XML allows either quote style around attribute values.
function attr(xml, el, name) {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${el}\\b[^>]*?\\s${name}=(?:"([^"]*)"|'([^']*)')`));
  return m ? decodeXml(m[1] ?? m[2]) : null;
}

// XML character references in attribute values, as an OME writer produces them ("H3K9me3 &amp; DAPI").
// Decoded text is shown with textContent or escaped again on output, never inserted as HTML.
export function decodeXml(v) {
  return v.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k[0] === '#') { const cp = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[k];
  });
}

export function parseOme(desc) {
  if (!desc || !/<(\w+:)?OME[\s>]/.test(desc)) return null;
  const sizeOf = n => { const v = attr(desc, 'Pixels', n); return v == null ? 1 : parseInt(v, 10); };
  const order = attr(desc, 'Pixels', 'DimensionOrder') || 'XYZCT';
  const phys = (n) => { const v = attr(desc, 'Pixels', n); return v == null ? null : parseFloat(v); };
  // A Channel start tag, allowing ">" inside quoted attribute values.
  const channelNames = [...desc.matchAll(/<(?:\w+:)?Channel\b(?:[^>"']|"[^"]*"|'[^']*')*>/g)].map(m => { const n = m[0].match(/\sName=(?:"([^"]*)"|'([^']*)')/); return n ? decodeXml(n[1] ?? n[2]) : null; });
  const imageCount = (desc.match(/<(?:\w+:)?Image\b/g) || []).length;
  return {
    order, sizeC: sizeOf('SizeC'), sizeZ: sizeOf('SizeZ'), sizeT: sizeOf('SizeT'),
    x: phys('PhysicalSizeX'), y: phys('PhysicalSizeY'), z: phys('PhysicalSizeZ'),
    unitX: normUnit(attr(desc, 'Pixels', 'PhysicalSizeXUnit') || 'µm'),
    unitZ: normUnit(attr(desc, 'Pixels', 'PhysicalSizeZUnit') || 'µm'),
    // Seconds between time points (OME TimeIncrement, converted from its unit).
    timeIncrement: (() => { const v = phys('TimeIncrement'); if (v == null || !(v > 0)) return null; const u = (attr(desc, 'Pixels', 'TimeIncrementUnit') || 's').trim(); const f = { s: 1, ms: 1e-3, 'µs': 1e-6, us: 1e-6, min: 60, h: 3600 }[u]; return f ? v * f : null; })(),
    channelNames, imageCount,
    externalData: /<(?:\w+:)?UUID\b[^>]*FileName="/.test(desc),
  };
}

function rational(page, id) {
  const v = tag(page, id);
  if (v == null) return null;
  const x = Array.isArray(v) ? v[0] : v;
  if (Array.isArray(x)) return x[1] ? x[0] / x[1] : null;
  return Number.isFinite(x) ? x : null;
}

function readSamples(page, dtype, spp) {
  const n = page.width * page.height;
  const data = page.data;
  if (!data) throw new StudioError('A TIFF page could not be decoded.', 'The file may use an unsupported compression. Re-save it as uncompressed or LZW TIFF in Fiji.');
  const bytesPer = dtype === 'uint8' ? 1 : dtype === 'uint16' ? 2 : 4;
  if (data.length < n * spp * bytesPer) throw new StudioError('A TIFF page is shorter than its declared size. The file is incomplete or corrupt.');
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // UTIF converts 16-bit big-endian data to little-endian itself; 32-bit data stays in file byte order.
  const le32 = page.isLE !== false;
  const channels = [];
  for (let s = 0; s < spp; s++) {
    const out = dtype === 'uint8' ? new Uint8Array(n) : dtype === 'uint16' ? new Uint16Array(n) : new Float32Array(n);
    for (let i = 0, k = s; i < n; i++, k += spp) {
      out[i] = dtype === 'uint8' ? data[k] : dtype === 'uint16' ? dv.getUint16(k * 2, true) : page._float ? dv.getFloat32(k * 4, le32) : page._signed ? dv.getInt32(k * 4, le32) : dv.getUint32(k * 4, le32);
    }
    channels.push(out);
  }
  return channels;
}

function pageFormat(page) {
  const bits = first(page, 258, 1);
  const spp = first(page, 277, 1);
  const fmt = first(page, 339, 1);
  const photometric = first(page, 262, 1);
  if (!(spp >= 1)) throw new StudioError('The TIFF declares no samples per pixel. The file is corrupt.');
  if (photometric === 3) throw new StudioError('Palette (indexed colour) TIFFs are display images, not measurement data.', 'Export the raw channels from your acquisition software.');
  if (bits === 1) throw new StudioError('1-bit TIFFs hold masks, not fluorescence intensities.');
  if (first(page, 284, 1) === 2 && spp > 1) throw new StudioError('Planar-configuration TIFFs with several samples per pixel are not supported.', 'Re-save the file in Fiji as a standard TIFF.');
  let dtype;
  if (bits === 8) dtype = 'uint8';
  else if (bits === 16) {
    if (fmt === 2) throw new StudioError('Signed 16-bit TIFFs are not supported yet.', 'Convert to unsigned 16-bit in Fiji.');
    dtype = 'uint16';
  } else if (bits === 32) dtype = 'float32';
  else throw new StudioError(`${bits}-bit TIFF samples are not supported. Use 8, 16 or 32-bit images.`);
  page._float = bits === 32 && fmt === 3;
  page._signed = bits === 32 && fmt === 2;
  return { bits, spp, fmt, dtype, photometric };
}

// Map a linear page index to (c, z, t) for an OME DimensionOrder such as XYZCT.
function omeIndexer(order, sizes) {
  const axes = order.replace(/^XY/, '').split('');
  return (index) => {
    const pos = {};
    let rest = index;
    for (const a of axes) { const s = sizes[a]; pos[a] = rest % s; rest = Math.floor(rest / s); }
    return { c: pos.C, z: pos.Z, t: pos.T };
  };
}

export async function readTiff(buffer, { UTIF, name = 'image.tif' } = {}) {
  if (!UTIF) throw new Error('readTiff needs the UTIF decoder.');
  const bytes = buffer.byteLength;
  if (bytes > LIMITS.maxFileBytes) {
    throw new StudioError(`This file is ${(bytes / 1048576).toFixed(0)} MiB, above the ${LIMITS.maxFileBytes / 1048576} MiB browser limit.`, 'Open a smaller Z range or crop the image in Fiji first.');
  }
  const head = new Uint8Array(buffer, 0, Math.min(4, bytes));
  const isTiff = head.length === 4 && ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 42) || (head[0] === 0x4d && head[1] === 0x4d && head[3] === 42));
  if (!isTiff) {
    if (head[0] === 0x49 && head[1] === 0x49 && head[2] === 43) throw new StudioError('BigTIFF files are not supported in the browser yet.', 'Use the Lab analysis server, which reads BigTIFF, or save a standard TIFF.');
    throw new StudioError('This file is not a TIFF image.', 'Image Studio opens TIFF and OME-TIFF. ND2 files can be analyzed in the Lab.');
  }
  let ifds;
  try { ifds = UTIF.decode(buffer); } catch (e) { throw new StudioError('The TIFF structure could not be read. The file is corrupt or incomplete.'); }
  const notes = [];
  // Keep full-resolution image pages; skip thumbnails and reduced-resolution pages (NewSubfileType bit 0).
  const pages = ifds.filter(p => tag(p, 256) && (first(p, 254, 0) & 1) === 0);
  if (!pages.length) throw new StudioError('The TIFF contains no image pages.');
  if (pages.length < ifds.length) notes.push(`Skipped ${ifds.length - pages.length} thumbnail or reduced-resolution pages.`);
  // UTIF fills missing bytes instead of failing, so check that every strip or tile lies inside the file.
  for (const p of pages) {
    const offsets = tag(p, 273) || tag(p, 324) || [];
    const counts = tag(p, 279) || tag(p, 325) || [];
    for (let i = 0; i < offsets.length; i++) {
      if (offsets[i] + (counts[i] || 0) > bytes) throw new StudioError('The TIFF is incomplete: image data runs past the end of the file. The file may be truncated or corrupt.', 'Copy the original file again and retry.');
    }
  }
  // Check the declared sizes before decoding, so a corrupt header cannot use up the memory of the tab.
  let total = 0;
  for (const p of pages) {
    const w = first(p, 256, 0), h = first(p, 257, 0), bits = (tag(p, 258) || [1]), perPixel = bits[0] * Math.max(bits.length, first(p, 277, 1)) / 8;
    if (!(w > 0 && h > 0)) throw new StudioError('The TIFF declares an image without width or height. The file is corrupt.');
    total += w * h * Math.max(1, first(p, 277, 1)); // every sample becomes a channel plane, so count samples, not pixels
    if (w * h > LIMITS.maxPlanePixels || total > LIMITS.maxTotalPixels) throw new StudioError(`The TIFF declares ${total.toLocaleString('en')} pixels, above what this browser tab can open.`, 'Open a smaller region or fewer planes. If the image is not that large, the file is corrupt.');
    const tiled = tag(p, 324), counts = tag(p, 279), rows = Math.min(first(p, 278, h) || h, h);
    if (tiled) {
      const tw = first(p, 322, 0), th = first(p, 323, 0);
      if (!(tw > 0 && th > 0) || tw * th > LIMITS.maxPlanePixels || tiled.length < Math.ceil(w / tw) * Math.ceil(h / th)) throw new StudioError('The TIFF is incomplete: some image tiles are missing. The file may be corrupt.');
    } else {
      const strips = tag(p, 273);
      if (!strips || strips.length < Math.ceil(h / rows)) throw new StudioError('The TIFF is incomplete: some rows are missing. The file may be corrupt.');
      const need = Math.ceil(w * perPixel) * h;
      if (first(p, 259, 1) === 1 && (strips.length === 1 ? strips[0] + need > bytes : counts && counts.reduce((a, b) => a + b, 0) < need)) throw new StudioError('The TIFF is incomplete: image data is missing. The file may be truncated or corrupt.', 'Copy the original file again and retry.');
    }
  }
  // Refuse pages that disagree before decoding any of them: a damaged header can declare hundreds of samples per pixel.
  const shape = p => [first(p, 256, 0), first(p, 257, 0), (tag(p, 258) || [1])[0], first(p, 277, 1)].join();
  if (pages.some(p => shape(p) !== shape(pages[0]))) throw new StudioError('The pages in this TIFF have different sizes or pixel types.', 'Image Studio needs every page to have the same size and type.');
  for (const p of pages) {
    try { UTIF.decodeImage(buffer, p, ifds); } catch (e) { throw new StudioError('A TIFF page could not be decoded. The file may be corrupt or use unsupported compression.'); }
  }
  const p0 = pages[0];
  const width = p0.width, height = p0.height;
  const fmt0 = pageFormat(p0);
  for (const p of pages) {
    const f = pageFormat(p);
    if (p.width !== width || p.height !== height || f.dtype !== fmt0.dtype || f.spp !== fmt0.spp) {
      throw new StudioError('The pages in this TIFF have different sizes or pixel types.', 'Image Studio needs every page to have the same size and type.');
    }
  }
  const desc = text(p0, 270);
  const ij = parseImageJ(desc);
  const ome = parseOme(desc);
  let spp = fmt0.spp;
  if (spp === 4) notes.push('The alpha channel was dropped.');
  const keep = Math.min(spp, 3);
  const pageChannels = pages.map(p => readSamples(p, fmt0.dtype, spp).slice(0, keep));
  if (fmt0.bits === 32 && !p0._float) notes.push('32-bit integer samples were converted to 32-bit float.');

  let sizeC, sizeZ, sizeT, planes, axes, calibration = null, names = null;
  const P = pages.length;
  if (ome && !(keep > 1)) {
    if (ome.externalData && ome.sizeC * ome.sizeZ * ome.sizeT > P) {
      throw new StudioError('This OME-TIFF references planes stored in other files.', 'Open the multi-file dataset in Fiji and save it as a single OME-TIFF.');
    }
    if (ome.sizeC * ome.sizeZ * ome.sizeT !== P) {
      notes.push(`OME metadata describes ${ome.sizeC * ome.sizeZ * ome.sizeT} planes but the file has ${P}. Pages were treated as Z.`);
      sizeC = 1; sizeZ = P; sizeT = 1; axes = 'ZYX (assumed)';
      planes = pageChannels.map(c => c[0]);
    } else {
      sizeC = ome.sizeC; sizeZ = ome.sizeZ; sizeT = ome.sizeT; axes = ome.order;
      planes = new Array(P);
      const at = omeIndexer(ome.order, { C: sizeC, Z: sizeZ, T: sizeT });
      for (let i = 0; i < P; i++) { const { c, z, t } = at(i); planes[(t * sizeZ + z) * sizeC + c] = pageChannels[i][0]; }
      if (ome.x) calibration = { x: ome.x, y: ome.y || ome.x, z: ome.z, unit: ome.unitX || 'µm' };
      if (ome.timeIncrement) calibration = { ...(calibration || { x: null, y: null, z: null, unit: null }), t: ome.timeIncrement };
      if (ome.channelNames.length === sizeC && ome.channelNames.some(Boolean)) names = ome.channelNames.map((n, i) => ({ name: n || `Channel ${i + 1}`, color: DEFAULT_COLORS[i % DEFAULT_COLORS.length] }));
    }
  } else if (ij && !(keep > 1)) {
    const expected = ij.channels * ij.slices * ij.frames;
    if (expected === P) {
      sizeC = ij.channels; sizeZ = ij.slices; sizeT = ij.frames; axes = 'ImageJ CZT order';
      planes = pageChannels.map(c => c[0]); // ImageJ stores C fastest, then Z, then T, which matches the Stack layout.
    } else {
      notes.push(`ImageJ metadata describes ${expected} planes but the file has ${P}. Pages were treated as Z.`);
      sizeC = 1; sizeZ = P; sizeT = 1; axes = 'ZYX (assumed)';
      planes = pageChannels.map(c => c[0]);
    }
  } else if (keep > 1) {
    sizeC = keep; sizeZ = P; sizeT = 1; axes = P > 1 ? 'Z, RGB samples as C' : 'RGB samples as C';
    planes = [];
    for (let z = 0; z < P; z++) for (let c = 0; c < keep; c++) planes.push(pageChannels[z][c]);
    names = ['Red', 'Green', 'Blue'].slice(0, keep).map((n, i) => ({ name: n, color: ['#ff3b3b', '#2ee66b', '#3d7bff'][i] }));
    notes.push('RGB samples were split into separate channels. RGB files are often display images, so check that intensities are raw data.');
  } else {
    sizeC = 1; sizeZ = P; sizeT = 1; axes = P > 1 ? 'ZYX (assumed)' : 'YX';
    planes = pageChannels.map(c => c[0]);
    if (P > 1) notes.push('The file has no axis metadata. Pages were treated as Z planes. Use Reinterpret pages if they are channels or time points.');
  }

  if (!(calibration && calibration.x)) {
    const keepT = calibration && calibration.t;
    calibration = null;
    const xres = rational(p0, 282), yres = rational(p0, 283);
    const resUnit = first(p0, 296, 2);
    if (ij && xres) {
      const unit = ij.unit || null;
      if (unit) calibration = { x: 1 / xres, y: 1 / (yres || xres), z: ij.spacing, unit };
    } else if (xres && resUnit === 3) {
      calibration = { x: 1e4 / xres, y: 1e4 / (yres || xres), z: null, unit: 'µm' };
    } else if (xres && resUnit === 2 && ![72, 96, 150, 300, 600].includes(Math.round(xres))) {
      calibration = { x: 25400 / xres, y: 25400 / (yres || xres), z: null, unit: 'µm' };
    }
    if (calibration && keepT) calibration.t = keepT;
    if (!calibration && keepT) calibration = { x: null, y: null, z: null, unit: null, t: keepT };
    if (!(calibration && calibration.x)) notes.push('No pixel size was found in the file. Measurements are in pixels.');
  }
  if (ij && ij.frameInterval > 0 && !(calibration && calibration.t)) calibration = { ...(calibration || { x: null, y: null, z: null, unit: null }), t: ij.frameInterval };
  if (calibration && calibration.unit && calibration.unit !== 'µm' && TO_MICRON[calibration.unit]) {
    const f = TO_MICRON[calibration.unit];
    calibration = { ...calibration, x: calibration.x * f, y: calibration.y * f, z: calibration.z != null ? calibration.z * f : null, unit: 'µm' };
  }

  let dtype = fmt0.dtype;
  if (dtype === 'float32' && !(planes[0] instanceof Float32Array)) dtype = 'float32';
  const digest = await sha256(buffer);
  return makeStack({
    width, height, sizeZ, sizeC, sizeT, dtype, planes, calibration, channels: names,
    source: { name, bytes, sha256: digest, byteOrder: p0.isLE === false ? 'big-endian' : 'little-endian', bitsPerSample: fmt0.bits },
    axes, description: desc.slice(0, 20000), notes,
  });
}
