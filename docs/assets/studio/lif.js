// Leica LIF (LAS X and LAS AF, container version 2) read in the browser. Written from the format's
// structure (an XML header, then numbered memory blocks); checked pixel for pixel against liffile (BSD-3) on
// real LAS X files. Read: 8-bit and 12/16-bit gray channels, X with Y or Z rows (XY images and XZ scans),
// Z, time, and emission or excitation wavelength sweeps (opened as channels); one series at a time.
// Refused with a reason: version 1 files, mosaics (tiles), RGB and float data, and other dimensions.

import { makeStack, StudioError, LIMITS, DEFAULT_COLORS, sha256 } from './stack.js?v=d332d25910';

const TEST = 0x70, MARK = 0x2a;
const NAMES = { 1: 'X', 2: 'Y', 3: 'Z', 4: 'T', 5: 'emission wavelength', 6: 'rotation', 7: 'XT slices', 8: 'TSlices', 9: 'excitation wavelength', 10: 'tiles (mosaic)' };

export function isLif(buffer) {
  if (buffer.byteLength < 16) return false;
  const dv = new DataView(buffer);
  return dv.getInt32(0, true) === TEST && dv.getUint8(8) === MARK;
}

const utf16 = (u8, at, chars) => new TextDecoder('utf-16le').decode(u8.subarray(at, at + 2 * chars));
const attrs = tag => { const o = {}; for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) o[m[1]] = m[2]; return o; };

// Every memory block: id -> { at, size }. The header XML says which element uses which block.
function memoryBlocks(dv, u8, start) {
  const blocks = new Map(); let p = start;
  while (p < u8.length) {
    if (p + 22 > u8.length || dv.getInt32(p, true) !== TEST || u8[p + 8] !== MARK || u8[p + 17] !== MARK) throw new StudioError('A memory block of this LIF file is damaged.', 'The file may be incomplete. Copy it again from the microscope computer.');
    const size = Number(dv.getBigInt64(p + 9, true)), chars = dv.getInt32(p + 18, true);
    const at = p + 22 + 2 * chars;
    if (size < 0 || chars < 0 || at + size > u8.length) throw new StudioError('A LIF memory block runs past the end of the file.', 'The file may be incomplete. Copy it again from the microscope computer.');
    blocks.set(utf16(u8, p + 22, chars), { at, size }); p = at + size;
  }
  return blocks;
}

// Image elements in the order LAS X lists them, with their path ("Project/Series001"). Elements nest, and an
// image's own Data can hold child elements (such as ROI sets) before its Memory tag, so each open element
// keeps its own description and the next Memory tag at its level belongs to it.
function series(xml) {
  const out = [], open = [];
  const unescape = v => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const re = /<Element\s[^>]*?Name="([^"]*)"[^>]*?(\/?)>|<\/Element>|<ImageDescription>([\s\S]*?)<\/ImageDescription>|<Memory\s[^>]*>/g;
  for (const m of xml.matchAll(re)) {
    if (m[0].startsWith('</Element')) { open.pop(); continue; }
    if (m[1] != null) { if (!m[2]) open.push({ name: unescape(m[1]), desc: null, done: false }); continue; }
    const top = open.at(-1); if (!top) continue;
    if (m[3] != null) { if (top.desc == null) top.desc = m[3]; continue; }
    if (top.done) continue;
    top.done = true; const a = attrs(m[0]);
    if (top.desc && +a.Size > 0) out.push({ name: open.slice(1).map(e => e.name).join('/') || top.name, desc: top.desc, block: a.MemoryBlockID, size: +a.Size });
  }
  return out;
}

function layout(desc) {
  const channels = [...desc.matchAll(/<ChannelDescription\s[^>]*>/g)].map(m => attrs(m[0]));
  const dims = [...desc.matchAll(/<DimensionDescription\s[^>]*>/g)].map(m => attrs(m[0])).map(d => ({ id: +d.DimID, n: +d.NumberOfElements, inc: +d.BytesInc, length: +d.Length, origin: +d.Origin, unit: d.Unit }));
  return { channels, dims };
}

const step = d => (d.n > 1 && Number.isFinite(d.length) ? d.length / (d.n - 1) : null);
const toMicron = (v, unit) => (v == null ? null : unit === 'm' ? v * 1e6 : unit === 'um' || unit === 'µm' ? v : null);

export function lifSeries(buffer) {
  const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
  const chars = dv.getInt32(9, true);
  if (chars <= 0 || 13 + 2 * chars > u8.length) throw new StudioError('The LIF header is damaged.');
  const xml = utf16(u8, 13, chars);
  const version = +(xml.match(/<LMSDataContainerHeader[^>]*Version="(\d+)"/)?.[1] ?? 0);
  return { u8, dv, xml, start: 13 + 2 * chars, version, list: series(xml) };
}

export async function readLif(buffer, { name = 'image.lif', series: pick = 0 } = {}) {
  const { u8, dv, start, version, list } = lifSeries(buffer);
  if (version !== 2) throw new StudioError(`This LIF file uses container version ${version || 'unknown'}; Studio reads version 2 (LAS X and recent LAS AF).`, 'Open it in LAS X or Fiji and save it as OME-TIFF.');
  if (!list.length) throw new StudioError('This LIF file holds no images.');
  if (!(pick >= 0 && pick < list.length)) throw new StudioError(`Series ${pick + 1} is not in this file, which has ${list.length}.`);
  const s = list[pick], blocks = memoryBlocks(dv, u8, start), block = blocks.get(s.block);
  if (!block) throw new StudioError(`The pixels of "${s.name}" are missing from the file.`, 'The file may be incomplete. Copy it again from the microscope computer.');
  const { channels, dims } = layout(s.desc);
  if (!channels.length || !dims.length) throw new StudioError(`"${s.name}" has no channel or dimension description.`);

  const res = channels.map(c => +c.Resolution);
  if (channels.some(c => +c.DataType !== 0)) throw new StudioError(`"${s.name}" holds floating-point or complex data, which Studio does not read from LIF.`, 'Save it as 32-bit OME-TIFF in Fiji.');
  if (new Set(res).size > 1) throw new StudioError(`The channels of "${s.name}" have different bit depths (${[...new Set(res)].join(', ')}-bit).`, 'Save it as OME-TIFF in Fiji.');
  if (!(res[0] >= 1 && res[0] <= 16)) throw new StudioError(`${res[0]}-bit LIF channels are not supported.`);
  const bpp = res[0] <= 8 ? 1 : 2, dtype = bpp === 1 ? 'uint8' : 'uint16', Arr = bpp === 1 ? Uint8Array : Uint16Array;

  const x = dims[0], other = dims.slice(1);
  if (x.id !== 1 || x.inc !== bpp) throw new StudioError(`"${s.name}" is not stored with X first, as Studio expects.`, 'Save it as OME-TIFF in Fiji.');
  const bad = other.find(d => ![2, 3, 4, 5, 9].includes(d.id));
  if (bad) throw new StudioError(`"${s.name}" has a ${NAMES[bad.id] || `type ${bad.id}`} dimension, which Studio does not read.`, bad.id === 10 ? 'Merge the tiles in LAS X (Mosaic Merge) and open the merged image.' : 'Save it as OME-TIFF in Fiji.');
  if (new Set(other.map(d => d.id)).size !== other.length) throw new StudioError(`"${s.name}" lists a dimension twice.`);
  const spectral = other.filter(d => d.id === 5 || d.id === 9);
  if (spectral.length > 1 || (spectral.length && channels.length > 1)) throw new StudioError(`"${s.name}" combines a wavelength sweep with other channels, which Studio cannot show as one channel axis.`, 'Save it as OME-TIFF in Fiji.');

  // The second stored dimension gives the rows: Y for an XY image, Z for an XZ scan, T for an XT line scan.
  const rows = other[0] || { id: 2, n: 1, inc: x.n * bpp, length: NaN, unit: 'm' };
  const rest = other.slice(1);
  const zDim = rest.find(d => d.id === 2 || d.id === 3) || null, tDim = rest.find(d => d.id === 4) || null;
  if (rest.filter(d => d.id === 2 || d.id === 3).length > 1) throw new StudioError(`"${s.name}" has more spatial dimensions than Studio can show.`);
  const cDim = spectral[0] || null;
  const width = x.n, height = rows.n, sizeZ = zDim?.n || 1, sizeT = tDim?.n || 1, sizeC = cDim ? cDim.n : channels.length;
  const total = width * height * sizeC * sizeZ * sizeT;
  if (width * height > LIMITS.maxPlanePixels || total > LIMITS.maxTotalPixels) throw new StudioError(`"${s.name}" holds ${total.toLocaleString('en')} pixels, above what this browser tab can open.`, 'Export a smaller region or fewer planes from LAS X.');

  const cInc = c => (cDim ? c * cDim.inc : +channels[c].BytesInc);
  let last = 0;
  for (let c = 0; c < sizeC; c++) last = Math.max(last, cInc(c));
  last += (width - 1) * bpp + (height - 1) * rows.inc + (sizeZ - 1) * (zDim?.inc || 0) + (sizeT - 1) * (tDim?.inc || 0) + bpp;
  if (last > block.size) throw new StudioError(`The pixels of "${s.name}" are shorter than its description says.`, 'The file may be incomplete. Copy it again from the microscope computer.');

  const planes = [], le = new DataView(u8.buffer, u8.byteOffset + block.at, block.size);
  for (let t = 0; t < sizeT; t++) for (let z = 0; z < sizeZ; z++) for (let c = 0; c < sizeC; c++) {
    const out = new Arr(width * height), base = cInc(c) + z * (zDim?.inc || 0) + t * (tDim?.inc || 0);
    for (let y = 0; y < height; y++) {
      const row = base + y * rows.inc;
      if (bpp === 1) out.set(u8.subarray(block.at + row, block.at + row + width), y * width);
      else for (let i = 0; i < width; i++) out[y * width + i] = le.getUint16(row + 2 * i, true);
    }
    planes.push(out);
  }

  const notes = [];
  const um = d => toMicron(step(d), d.unit);
  const px = um(x);
  const rowStep = rows.id === 4 ? null : um(rows);
  const calibration = px ? { x: px, y: rowStep || px, z: zDim ? um(zDim) : null, unit: 'µm', ...(tDim && tDim.unit === 's' && step(tDim) > 0 ? { t: step(tDim) } : {}) } : null;
  if (rows.id === 3) notes.push('This is an XZ scan: image rows are Z, and the row spacing is the Z step.');
  if (rows.id === 4) notes.push('This is a line scan over time: image rows are time points.');
  if (zDim?.id === 2) notes.push('The Z slider steps through Y positions of this XZ scan.');
  if (res[0] > 8 && res[0] < 16) notes.push(`${res[0]}-bit data, stored as 16-bit.`);
  if (list.length > 1) notes.push(`The file has ${list.length} series; series ${pick + 1}, "${s.name}", is open.`);
  if (cDim) notes.push(`The ${NAMES[cDim.id]} sweep is shown as ${sizeC} channels.`);

  const lambda = cDim ? (i => { const v = toMicron(cDim.origin + i * (step(cDim) || 0), cDim.unit); return v == null ? null : Math.round(v * 1000); }) : null;
  const chan = Array.from({ length: sizeC }, (_, c) => ({
    name: cDim ? `${cDim.id === 5 ? 'Emission' : 'Excitation'} ${lambda(c) ?? c + 1}${lambda(c) != null ? ' nm' : ''}` : `Ch ${c + 1}${channels[c].LUTName ? ` (${channels[c].LUTName})` : ''}`.slice(0, 60),
    color: DEFAULT_COLORS[c % DEFAULT_COLORS.length],
  }));
  return makeStack({
    width, height, sizeC, sizeZ, sizeT, dtype, planes, calibration, channels: chan,
    source: { name, bytes: u8.length, sha256: await sha256(u8), format: 'LIF', series: list.length, seriesIndex: pick, seriesName: s.name, seriesNames: list.map(e => e.name) },
    axes: `LIF C${sizeC} Z${sizeZ} T${sizeT}${list.length > 1 ? `, series ${pick + 1} of ${list.length}` : ''}`, notes,
  });
}
