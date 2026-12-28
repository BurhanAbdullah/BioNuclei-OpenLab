// Export: ImageJ-compatible TIFF and OME-TIFF (uncompressed, little-endian,
// hyperstack or OME-XML metadata, calibration), CSV tables and JSON provenance.
// Exports are new files. The source file is never written.

import { provenance } from './history.js?v=e0836bd16c';
import { StudioError } from './stack.js?v=d332d25910';

const TYPE = { BYTE: 1, ASCII: 2, SHORT: 3, LONG: 4, RATIONAL: 5 };
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8 };

function imagejDescription(stack) {
  const lines = ['ImageJ=1.54f', `images=${stack.planes.length}`];
  if (stack.sizeC > 1) lines.push(`channels=${stack.sizeC}`);
  if (stack.sizeZ > 1) lines.push(`slices=${stack.sizeZ}`);
  if (stack.sizeT > 1) lines.push(`frames=${stack.sizeT}`);
  if (stack.planes.length > 1) lines.push('hyperstack=true');
  if (stack.sizeC > 1) lines.push('mode=composite');
  const cal = stack.calibration;
  if (cal && cal.x) {
    lines.push('unit=micron');
    if (cal.z) lines.push(`spacing=${cal.z}`);
  }
  lines.push('loop=false');
  return lines.join('\n') + '\n';
}

function toRational(v) {
  // pixels per unit as a rational with a 1e6 denominator
  const den = 1000000;
  return [Math.max(1, Math.round(v * den)), den];
}

const xml = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const OME_UNITS = new Set(['µm', 'nm', 'mm', 'cm', 'm']);

// OME-XML for a stack held in Studio's plane order: channel fastest, then Z, then time,
// which is OME's XYCZT. Pixel sizes, the time step and channel names are written only when known.
export function omeXml(stack, { name = 'image' } = {}) {
  const type = { uint8: 'uint8', uint16: 'uint16', float32: 'float' }[stack.dtype];
  if (!type) throw new StudioError(`OME-TIFF export does not support ${stack.dtype} pixels.`);
  const cal = stack.calibration || {}, unit = OME_UNITS.has(cal.unit) ? cal.unit : 'µm';
  const phys = [
    cal.x > 0 ? ` PhysicalSizeX="${cal.x}" PhysicalSizeXUnit="${unit}"` : '',
    cal.x > 0 ? ` PhysicalSizeY="${cal.y > 0 ? cal.y : cal.x}" PhysicalSizeYUnit="${unit}"` : '',
    cal.z > 0 && stack.sizeZ > 1 ? ` PhysicalSizeZ="${cal.z}" PhysicalSizeZUnit="${unit}"` : '',
    cal.t > 0 && stack.sizeT > 1 ? ` TimeIncrement="${cal.t}" TimeIncrementUnit="s"` : '',
  ].join('');
  const channels = Array.from({ length: stack.sizeC }, (_, c) => {
    const n = stack.channels?.[c]?.name;
    return `<Channel ID="Channel:0:${c}"${n ? ` Name="${xml(n)}"` : ''} SamplesPerPixel="1"/>`;
  }).join('');
  const steps = (stack.history || []).map(h => h.operation).filter(Boolean);
  const note = `Written by BioNuclei Studio.${steps.length ? ` Steps applied: ${steps.join(', ')}. The full record is in the provenance JSON.` : ''}`;
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + '<OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    + ' xsi:schemaLocation="http://www.openmicroscopy.org/Schemas/OME/2016-06 http://www.openmicroscopy.org/Schemas/OME/2016-06/ome.xsd" Creator="BioNuclei Studio">'
    + `<Image ID="Image:0" Name="${xml(name)}"><Description>${xml(note)}</Description>`
    + `<Pixels ID="Pixels:0" DimensionOrder="XYCZT" Type="${type}" SizeX="${stack.width}" SizeY="${stack.height}" SizeC="${stack.sizeC}" SizeZ="${stack.sizeZ}" SizeT="${stack.sizeT}"${phys}>`
    + `${channels}<TiffData IFD="0" PlaneCount="${stack.planes.length}"/></Pixels></Image></OME>`;
}

// A standard TIFF file is limited to 4 GiB; BigTIFF is not written.
const TIFF_LIMIT = 2 ** 32 - 1;

export function writeOmeTiff(stack, { name } = {}) {
  return writeTiff(stack, { description: omeXml(stack, { name: name || stack.source?.name || 'image' }) });
}

export function writeTiff(stack, { description = null } = {}) {
  const bits = stack.dtype === 'uint8' ? 8 : stack.dtype === 'uint16' ? 16 : 32;
  const sampleFormat = stack.dtype === 'float32' ? 3 : 1;
  const bytesPer = bits / 8;
  const desc = new TextEncoder().encode((description ?? imagejDescription(stack)) + '\0');
  const cal = stack.calibration;
  const planeBytes = stack.width * stack.height * bytesPer;
  const pages = stack.planes.length;

  const pageEntries = (i, stripOffset, extraOffset) => {
    const entries = [
      [254, TYPE.LONG, 1, 0],
      [256, TYPE.LONG, 1, stack.width],
      [257, TYPE.LONG, 1, stack.height],
      [258, TYPE.SHORT, 1, bits],
      [259, TYPE.SHORT, 1, 1],
      [262, TYPE.SHORT, 1, 1],
    ];
    if (i === 0) entries.push([270, TYPE.ASCII, desc.length, { bytes: desc }]);
    entries.push([273, TYPE.LONG, 1, stripOffset], [277, TYPE.SHORT, 1, 1], [278, TYPE.LONG, 1, stack.height], [279, TYPE.LONG, 1, planeBytes]);
    if (cal && cal.x) {
      entries.push([282, TYPE.RATIONAL, 1, { rational: toRational(1 / cal.x) }], [283, TYPE.RATIONAL, 1, { rational: toRational(1 / (cal.y || cal.x)) }], [296, TYPE.SHORT, 1, 1]);
    }
    entries.push([339, TYPE.SHORT, 1, sampleFormat]);
    return entries;
  };

  // Layout: header | pixel data for every page | IFDs with their out-of-line values
  const header = 8;
  const dataStart = header;
  const dataEnd = dataStart + planeBytes * pages;
  const ifdSizes = [];
  for (let i = 0; i < pages; i++) {
    const e = pageEntries(i, 0);
    let extra = 0;
    for (const [, type, count, value] of e) {
      const sz = SIZE[type] * count;
      if (sz > 4) extra += sz + (sz % 2);
      else if (value && value.bytes) extra += 0;
    }
    ifdSizes.push(2 + e.length * 12 + 4 + extra);
  }
  const total = dataEnd + ifdSizes.reduce((a, b) => a + b, 0);
  if (total > TIFF_LIMIT) throw new StudioError('This image is larger than 4 GiB, the limit of a standard TIFF file.', 'Export fewer channels or time points, or crop the image first.');
  const buf = new ArrayBuffer(total + (total % 2));
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8[0] = 0x49; u8[1] = 0x49; dv.setUint16(2, 42, true);
  // pixel data
  for (let i = 0; i < pages; i++) {
    const p = stack.planes[i], off = dataStart + i * planeBytes;
    if (bits === 8) u8.set(p, off);
    else if (bits === 16) for (let k = 0; k < p.length; k++) dv.setUint16(off + k * 2, p[k], true);
    else for (let k = 0; k < p.length; k++) dv.setFloat32(off + k * 4, p[k], true);
  }
  let ifdOffset = dataEnd;
  dv.setUint32(4, ifdOffset, true);
  for (let i = 0; i < pages; i++) {
    const entries = pageEntries(i, dataStart + i * planeBytes);
    let extra = ifdOffset + 2 + entries.length * 12 + 4;
    dv.setUint16(ifdOffset, entries.length, true);
    entries.forEach(([tagId, type, count, value], j) => {
      const at = ifdOffset + 2 + j * 12;
      dv.setUint16(at, tagId, true); dv.setUint16(at + 2, type, true); dv.setUint32(at + 4, count, true);
      const sz = SIZE[type] * count;
      if (value && value.bytes) {
        if (sz <= 4) u8.set(value.bytes, at + 8);
        else { u8.set(value.bytes, extra); dv.setUint32(at + 8, extra, true); extra += sz + (sz % 2); }
      } else if (value && value.rational) {
        dv.setUint32(extra, value.rational[0], true); dv.setUint32(extra + 4, value.rational[1], true);
        dv.setUint32(at + 8, extra, true); extra += 8;
      } else if (type === TYPE.SHORT) dv.setUint16(at + 8, value, true);
      else dv.setUint32(at + 8, value, true);
    });
    const next = i < pages - 1 ? ifdOffset + ifdSizes[i] : 0;
    dv.setUint32(ifdOffset + 2 + entries.length * 12, next, true);
    ifdOffset += ifdSizes[i];
  }
  return new Uint8Array(buf, 0, total);
}

function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows, columns = null) {
  if (!rows.length) return columns ? columns.join(',') + '\n' : '';
  const cols = columns || Object.keys(rows[0]);
  return [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n') + '\n';
}

export function provenanceJson(stack, extra = {}) {
  return JSON.stringify({ ...provenance(stack), ...extra }, null, 2) + '\n';
}
