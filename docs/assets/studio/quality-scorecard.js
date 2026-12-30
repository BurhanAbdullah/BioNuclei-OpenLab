// Image quality scorecard: is this image fit for the analysis you are about to run, and if not, why?
// Per channel (the plane on screen): the existing quality numbers (regions.js imageQuality) plus a sharpness
// index; for the image: metadata checks and, when nuclei are outlined, crowding. Each analysis then gets
// "ready", "caution" or "not suitable" with the reasons in plain words.
//
// Every cut-off below is a convention chosen for this tool, stated in the result; none is a validated standard.

import { imageQuality } from './regions.js?v=56b748c1a7';

export const CUTOFFS = {
  saturated_caution_percent: 0.01, saturated_problem_percent: 1, zero_caution_percent: 1, snr_caution: 5,
  uneven_caution_percent: 20, sharpness_caution: 1.5, touching_caution_percent: 30, coverage_caution_percent: 50,
  pixel_um_low: 0.02, pixel_um_high: 20,
};

// Sharpness: variance of the 4-neighbour Laplacian over the variance it would have for pure noise of the same
// level (20 σ², σ from Immerkaer's estimator). About 1: no fine detail above the noise (out of focus, or empty).
export function sharpness(plane, w, h, noise) {
  if (!(w > 2 && h > 2) || !(noise > 0)) return null;
  let n = 0, s = 0, s2 = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, v = 4 * plane[i] - plane[i - 1] - plane[i + 1] - plane[i - w] - plane[i + w];
    n++; s += v; s2 += v * v;
  }
  return (s2 / n - (s / n) ** 2) / (20 * noise * noise);
}

// Nuclei that touch another nucleus (4-connected), and the share of the image the nuclei cover.
export function crowding(labels, w, h, count) {
  const touching = new Set(); let covered = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = labels[i]; if (!l) continue; covered++;
    if (x + 1 < w) { const r = labels[i + 1]; if (r && r !== l) { touching.add(l); touching.add(r); } }
    if (y + 1 < h) { const d = labels[i + w]; if (d && d !== l) { touching.add(l); touching.add(d); } }
  }
  const n = count || new Set(labels).size - 1;
  return { nuclei: n, touching_percent: n ? (100 * touching.size) / n : 0, coverage_percent: (100 * covered) / (w * h) };
}

const attr = (xml, tag, name) => { const m = xml?.match(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*\\s${name}="([^"]*)"`)); return m ? m[1] : null; };

export function acquisition(stack) {
  const d = stack.description || '', ome = /<(\w+:)?OME[\s>]/.test(d);
  const na = ome ? attr(d, 'Objective', 'LensNA') : null, mag = ome ? attr(d, 'Objective', 'NominalMagnification') : null;
  const immersion = ome ? attr(d, 'Objective', 'Immersion') : null, detector = ome ? (attr(d, 'Detector', 'Model') || attr(d, 'Detector', 'Type')) : null;
  const c = stack.calibration || {};
  return {
    format: stack.source?.format || (ome ? 'OME-TIFF' : 'TIFF'), bit_depth: stack.source?.bitsPerSample || ({ uint8: 8, uint16: 16, float32: 32 }[stack.dtype] ?? null),
    pixel_size: c.x > 0 ? { x: c.x, y: c.y || c.x, unit: c.unit || 'µm' } : null, z_step: stack.sizeZ > 1 ? (c.z > 0 ? c.z : null) : undefined,
    time_step_s: stack.sizeT > 1 ? (c.t > 0 ? c.t : null) : undefined,
    objective: { magnification: mag ? +mag : null, numerical_aperture: na ? +na : null, immersion },
    detector, read_from: ome ? 'OME-XML' : /^(ND2|CZI|LIF|OME-Zarr)$/.test(stack.source?.format || '') ? 'not read by Studio from this format' : 'not stored in plain TIFF',
  };
}

const pct = v => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2));
const toUm = (v, unit) => ({ 'µm': v, um: v, nm: v / 1000, mm: v * 1000 }[unit] ?? v);

// planes: one plane per channel (the Z and time on screen). objects: { labels, count } or null.
export function scorecard(stack, planes, { objects = null, z = 0, t = 0 } = {}) {
  const w = stack.width, h = stack.height, C = CUTOFFS;
  const channels = planes.map((p, c) => {
    const q = imageQuality(p, w, h, stack.dtype);
    return { channel: stack.channels[c]?.name || `Channel ${c + 1}`, ...q, sharpness: sharpness(p, w, h, q.noise) };
  });
  const meta = acquisition(stack), crowd = objects ? crowding(objects.labels, w, h, objects.count) : null;
  const checks = [];
  const add = (level, text) => checks.push({ level, text });
  if (!meta.pixel_size) add('caution', 'No pixel size in the file. Sizes, densities and distances are in pixels only. Set it under Pixel size and steps if you know it.');
  else {
    const x = toUm(meta.pixel_size.x, meta.pixel_size.unit);
    if (x < C.pixel_um_low || x > C.pixel_um_high) add('caution', `The pixel size (${meta.pixel_size.x} ${meta.pixel_size.unit}) is unusual for light microscopy. Check it before measuring sizes.`);
    if (Math.abs(meta.pixel_size.y / meta.pixel_size.x - 1) > 0.01) add('ok', `Pixels are not square (x ${meta.pixel_size.x}, y ${meta.pixel_size.y} ${meta.pixel_size.unit}); Studio uses both.`);
  }
  if (meta.z_step === null) add('caution', `${stack.sizeZ} Z planes but no Z step in the file. 3-D sizes and distances need it.`);
  if (meta.time_step_s === null) add('caution', `${stack.sizeT} time points but no time step in the file. Speeds and rates will be per frame.`);
  if (!meta.objective.numerical_aperture) add('ok', `Objective and numerical aperture: ${meta.read_from === 'OME-XML' ? 'not in the file' : meta.read_from === 'not stored in plain TIFF' ? 'a plain TIFF file does not store them' : `not read by Studio from ${stack.source.format} files yet`}.`);
  const worst = (k, f = Math.max) => { const v = channels.map(c => c[k]).filter(x => x != null && Number.isFinite(x)); return v.length ? f(...v) : null; };
  const sat = worst('saturated_percent'), zero = worst('zero_percent'), snr = worst('signal_to_noise', Math.min), uneven = worst('uneven_background_percent'), sharp = worst('sharpness', Math.min);
  const which = (k, f = Math.max) => { const v = worst(k, f); const c = channels.find(x => x[k] === v); return c && channels.length > 1 ? ` (${c.channel})` : ''; };

  const reasons = {
    saturated: sat > C.saturated_caution_percent ? `${pct(sat)}% of pixels are saturated${which('saturated_percent')}` : null,
    zero: zero > C.zero_caution_percent ? `${pct(zero)}% of pixels are zero${which('zero_percent')}, so the dark level may be cut off` : null,
    snr: snr != null && snr < C.snr_caution ? `the signal-to-noise ratio is low (${snr.toFixed(1)}${which('signal_to_noise', Math.min)})` : null,
    uneven: uneven > C.uneven_caution_percent ? `the background is uneven (${uneven.toFixed(0)}% of the signal${which('uneven_background_percent')})` : null,
    blur: sharp != null && sharp < C.sharpness_caution ? `there is little fine detail above the noise (sharpness ${sharp.toFixed(2)}${which('sharpness', Math.min)}), so the image may be out of focus` : null,
    bit8: stack.dtype === 'uint8' ? 'the image is 8-bit, so fine intensity differences may have been lost' : null,
    nopx: !meta.pixel_size ? 'there is no pixel size, so results are in pixels' : null,
    touching: crowd && crowd.touching_percent > C.touching_caution_percent ? `${crowd.touching_percent.toFixed(0)}% of the outlined nuclei touch another nucleus` : null,
  };
  const verdict = (label, list, { notSuitable = null } = {}) => {
    const r = list.map(k => reasons[k]).filter(Boolean);
    if (notSuitable) return { label, verdict: 'not suitable', text: `${label}: ${notSuitable}` };
    return r.length ? { label, verdict: 'caution', text: `${label} is possible, but ${r.join('; ')}.`, reasons: r } : { label, verdict: 'ready', text: `${label}: no problems found in these checks.` };
  };
  const analyses = [
    verdict('Outlining nuclei', ['snr', 'blur', 'touching']),
    verdict('Intensity measurements', ['saturated', 'zero', 'uneven', 'bit8'], { notSuitable: sat > C.saturated_problem_percent ? `${pct(sat)}% of pixels are saturated${which('saturated_percent')}, so intensities read low and comparisons are biased. Re-image with a shorter exposure or lower gain.` : null }),
    verdict('Chromatin texture analysis', ['saturated', 'blur', 'bit8', 'nopx']),
    verdict('Foci counting', ['snr', 'blur', 'bit8']),
    verdict('Size and shape in µm', [], { notSuitable: !meta.pixel_size ? 'needs the pixel size, which is not in the file. Sizes are available in pixels.' : null }),
    verdict('3-D analysis', [], { notSuitable: stack.sizeZ < 2 ? 'needs a Z-stack; this image has one plane.' : meta.z_step === null ? 'needs the Z step, which is not in the file.' : null }),
    verdict('Tracking', [], { notSuitable: stack.sizeT < 2 ? 'needs a time-lapse; this image has one time point.' : null }),
  ];
  if (stack.sizeT > 1 && meta.time_step_s === null) analyses[6] = { label: 'Tracking', verdict: 'caution', text: 'Tracking is possible, but there is no time step, so speeds are per frame.' };
  return { image: { name: stack.source?.name, sha256: stack.source?.sha256 || null, width: w, height: h, z, t }, acquisition: meta, channels, crowding: crowd, checks, analyses, cutoffs: CUTOFFS,
    note: 'Cut-offs are conventions chosen for this tool, not validated standards. The checks look at the plane on screen.' };
}
