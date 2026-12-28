// Non-destructive image operations. Each returns a new Stack whose history
// records the operation, its parameters and input and output pixel digests.
// The input Stack is never modified.

import { makeStack, derive, arrayFor, planeIndex, StudioError, typeRange } from './stack.js?v=80ede77285';
import { record } from './history.js?v=a03a6fac09';
import { gaussianFilter } from './foci.js?v=03caeac824';
import { driftOf, shiftBetween, shiftPlane } from './align.js?v=9dcf82f95a';

// ---------- axes ----------

// Z planes that are really time points (a time-lapse saved without metadata saying so). The pixel
// order is unchanged and channel names are kept; only the axis is renamed.
export async function planesAsTime(stack) {
  if (stack.sizeT !== 1 || stack.sizeZ < 2) throw new StudioError('This needs an image with several Z planes and one time point.', `This image has ${stack.sizeZ} Z planes and ${stack.sizeT} time points.`);
  const calibration = stack.calibration ? { ...stack.calibration, z: null } : stack.calibration;
  const out = derive(stack, { sizeZ: 1, sizeT: stack.sizeZ, axes: 'Z planes used as time points (user set)', calibration });
  return record(stack, out, 'planes_as_time', { time_points: stack.sizeZ });
}

export async function reinterpretPages(stack, { sizeC = 1, sizeZ = 1, sizeT = 1, order = 'CZT' }) {
  const n = stack.planes.length;
  if (sizeC * sizeZ * sizeT !== n) throw new StudioError(`C x Z x T must equal the ${n} planes in the file.`);
  if (!/^(CZT|ZCT|CTZ|ZTC|TCZ|TZC)$/.test(order)) throw new StudioError('Page order must list C, Z and T once each.');
  const sizes = { C: sizeC, Z: sizeZ, T: sizeT };
  const planes = new Array(n);
  for (let i = 0; i < n; i++) {
    let rest = i; const pos = {};
    for (const a of order) { pos[a] = rest % sizes[a]; rest = Math.floor(rest / sizes[a]); }
    planes[(pos.T * sizeZ + pos.Z) * sizeC + pos.C] = stack.planes[i];
  }
  const out = derive(stack, { sizeC, sizeZ, sizeT, planes, channels: null, axes: `pages as ${order} (user set)` });
  return record(stack, out, 'reinterpret_pages', { sizeC, sizeZ, sizeT, order_fastest_first: order });
}

// ---------- channels ----------

export async function splitChannel(stack, c) {
  if (c < 0 || c >= stack.sizeC) throw new StudioError(`Channel ${c + 1} does not exist.`);
  const planes = [];
  for (let t = 0; t < stack.sizeT; t++) for (let z = 0; z < stack.sizeZ; z++) planes.push(stack.planes[planeIndex(stack, { c, z, t })]);
  const out = derive(stack, { sizeC: 1, planes, channels: [stack.channels[c]] });
  return record(stack, out, 'split_channel', { channel_index: c, channel_name: stack.channels[c].name });
}

export async function mergeChannels(stacks) {
  if (!stacks.length) throw new StudioError('Select at least one channel to merge.');
  const a = stacks[0];
  for (const s of stacks) {
    if (s.width !== a.width || s.height !== a.height || s.sizeZ !== a.sizeZ || s.sizeT !== a.sizeT) throw new StudioError('Channels to merge must have the same width, height, Z and T.');
    if (s.dtype !== a.dtype) throw new StudioError('Channels to merge must have the same pixel type.', 'Convert them to the same bit depth first.');
  }
  const sizeC = stacks.reduce((n, s) => n + s.sizeC, 0);
  const planes = [];
  const channels = [];
  stacks.forEach(s => channels.push(...s.channels));
  for (let t = 0; t < a.sizeT; t++) for (let z = 0; z < a.sizeZ; z++) for (const s of stacks) for (let c = 0; c < s.sizeC; c++) planes.push(s.planes[planeIndex(s, { c, z, t })]);
  const out = makeStack({ ...a, sizeC, planes, channels, history: a.history, notes: a.notes });
  return record(a, out, 'merge_channels', { sources: stacks.map(s => s.source && s.source.sha256), channel_names: channels.map(c => c.name) });
}

// ---------- crop ----------

export async function crop(stack, { x, y, width, height }) {
  [x, y, width, height] = [x, y, width, height].map(v => Math.round(v));
  if (width < 2 || height < 2) throw new StudioError('The crop must be at least 2 x 2 pixels.');
  if (x < 0 || y < 0 || x + width > stack.width || y + height > stack.height) throw new StudioError('The crop rectangle extends outside the image.');
  const planes = stack.planes.map(p => {
    const out = arrayFor(stack.dtype, width * height);
    for (let r = 0; r < height; r++) out.set(p.subarray((y + r) * stack.width + x, (y + r) * stack.width + x + width), r * width);
    return out;
  });
  const out = derive(stack, { width, height, planes });
  return record(stack, out, 'crop_xy', { x, y, width, height, origin: 'top-left, pixels', applies_to: 'all Z, C and T planes' });
}

// Crop along Z and time. Keeps every channel and the full XY field.
export async function cropZT(stack, { z0 = 0, z1 = null, t0 = 0, t1 = null } = {}) {
  z1 = z1 == null ? stack.sizeZ - 1 : z1; t1 = t1 == null ? stack.sizeT - 1 : t1;
  const ok = (a, b, n) => Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b < n && a <= b;
  if (!ok(z0, z1, stack.sizeZ)) throw new StudioError(`Choose a Z range inside 1 to ${stack.sizeZ}.`);
  if (!ok(t0, t1, stack.sizeT)) throw new StudioError(`Choose a time range inside 1 to ${stack.sizeT}.`);
  if (z0 === 0 && z1 === stack.sizeZ - 1 && t0 === 0 && t1 === stack.sizeT - 1) throw new StudioError('The range covers the whole image, so nothing would change.');
  const sizeZ = z1 - z0 + 1, sizeT = t1 - t0 + 1, planes = [];
  for (let t = t0; t <= t1; t++) for (let z = z0; z <= z1; z++) for (let c = 0; c < stack.sizeC; c++) planes.push(stack.planes[planeIndex(stack, { c, z, t })]);
  const out = derive(stack, { sizeZ, sizeT, planes });
  return record(stack, out, 'crop_zt', { z_first: z0, z_last: z1, t_first: t0, t_last: t1, indexing: 'zero-based, inclusive', applies_to: 'all channels, full XY field' });
}

// ---------- projections ----------

export async function project(stack, { method = 'max', z0 = 0, z1 = null } = {}) {
  if (stack.sizeZ < 2) throw new StudioError('A projection needs a Z-stack with at least 2 planes.');
  z1 = z1 == null ? stack.sizeZ - 1 : z1;
  if (!Number.isInteger(z0) || !Number.isInteger(z1) || z0 < 0 || z1 >= stack.sizeZ || z0 > z1) throw new StudioError(`Choose a Z range inside 1 to ${stack.sizeZ}.`);
  if (!['max', 'min', 'mean', 'sum'].includes(method)) throw new StudioError(`Unknown projection ${method}.`);
  const keepType = method === 'max' || method === 'min';
  const dtype = keepType ? stack.dtype : 'float32';
  const n = stack.width * stack.height;
  const planes = [];
  for (let t = 0; t < stack.sizeT; t++) for (let c = 0; c < stack.sizeC; c++) {
    const out = arrayFor(dtype, n);
    const acc = keepType ? null : new Float64Array(n);
    for (let z = z0; z <= z1; z++) {
      const p = stack.planes[planeIndex(stack, { c, z, t })];
      if (method === 'max') { if (z === z0) out.set(p); else for (let i = 0; i < n; i++) if (p[i] > out[i]) out[i] = p[i]; }
      else if (method === 'min') { if (z === z0) out.set(p); else for (let i = 0; i < n; i++) if (p[i] < out[i]) out[i] = p[i]; }
      else for (let i = 0; i < n; i++) acc[i] += p[i];
    }
    if (acc) { const k = method === 'mean' ? 1 / (z1 - z0 + 1) : 1; for (let i = 0; i < n; i++) out[i] = acc[i] * k; }
    planes[t * stack.sizeC + c] = out;
  }
  const out = derive(stack, { sizeZ: 1, dtype, planes, calibration: stack.calibration ? { ...stack.calibration, z: null } : null });
  return record(stack, out, 'z_projection', { method, z_first: z0, z_last: z1, z_planes_used: z1 - z0 + 1, per: 'channel and time point' },
    'A 2-D projection of a Z range, not a 3-D volume.');
}

// ---------- background estimation (2-D, per plane) ----------

export function ballOffsets(radius) {
  const r = Math.ceil(radius);
  const offs = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const ss = dx * dx + dy * dy;
    if (Math.sqrt(ss) > radius) continue;
    // Height difference between the ball apex and the ball surface at this offset.
    offs.push([dy, dx, radius - Math.sqrt(Math.max(0, radius * radius - ss))]);
  }
  return offs;
}

// Grey erosion with a ball: min over the ball of (I(p+o) + d(o)), outside = +inf.
// This is exactly what skimage.restoration.rolling_ball returns.
export function ballErosion(plane, width, height, radius) {
  const n = width * height;
  const out = new Float32Array(n).fill(Infinity);
  for (const [dy, dx, d] of ballOffsets(radius)) {
    const y0 = Math.max(0, -dy), y1 = Math.min(height, height - dy);
    const x0 = Math.max(0, -dx), x1 = Math.min(width, width - dx);
    for (let y = y0; y < y1; y++) {
      const row = y * width, src = (y + dy) * width + dx;
      for (let x = x0; x < x1; x++) { const v = plane[src + x] + d; if (v < out[row + x]) out[row + x] = v; }
    }
  }
  return out;
}

// Grey dilation with the same ball: max over the ball of (E(p+o) - d(o)), outside = -inf.
export function ballDilation(plane, width, height, radius) {
  const n = width * height;
  const out = new Float32Array(n).fill(-Infinity);
  for (const [dy, dx, d] of ballOffsets(radius)) {
    const y0 = Math.max(0, -dy), y1 = Math.min(height, height - dy);
    const x0 = Math.max(0, -dx), x1 = Math.min(width, width - dx);
    for (let y = y0; y < y1; y++) {
      const row = y * width, src = (y + dy) * width + dx;
      for (let x = x0; x < x1; x++) { const v = plane[src + x] - d; if (v > out[row + x]) out[row + x] = v; }
    }
  }
  return out;
}

function reflectIndex(i, n) {
  // scipy.ndimage mode "reflect": d c b a | a b c d | d c b a
  while (i < 0 || i >= n) i = i < 0 ? -i - 1 : 2 * n - i - 1;
  return i;
}

function slide(line, size, takeMin) {
  const n = line.length, half = Math.floor(size / 2), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let best = takeMin ? Infinity : -Infinity;
    for (let k = i - half; k < i - half + size; k++) { const v = line[reflectIndex(k, n)]; if (takeMin ? v < best : v > best) best = v; }
    out[i] = best;
  }
  return out;
}

function separable(plane, width, height, size, takeMin) {
  const tmp = new Float32Array(width * height), out = new Float32Array(width * height);
  const row = new Float32Array(width), col = new Float32Array(height);
  for (let y = 0; y < height; y++) { for (let x = 0; x < width; x++) row[x] = plane[y * width + x]; tmp.set(slide(row, size, takeMin), y * width); }
  for (let x = 0; x < width; x++) { for (let y = 0; y < height; y++) col[y] = tmp[y * width + x]; const r = slide(col, size, takeMin); for (let y = 0; y < height; y++) out[y * width + x] = r[y]; }
  return out;
}

// Grey opening with a flat square window, equal to scipy.ndimage.grey_opening(size=(k, k)).
export function squareOpening(plane, width, height, size) {
  return separable(separable(plane, width, height, size, true), width, height, size, false);
}

export const BACKGROUND_METHODS = {
  rolling_ball: {
    label: 'Rolling ball (classic, ball opening)',
    help: 'Rolls a ball of the given radius under the intensity surface (Sternberg 1983). Use a radius larger than the largest object you want to keep. Same idea as ImageJ Subtract Background without its speed-up shrinking.',
    estimate: (p, w, h, r) => ballDilation(ballErosion(p, w, h, r), w, h, r),
    param: 'radius', min: 1, max: 50,
  },
  ball_erosion: {
    label: 'Ball erosion (scikit-image rolling_ball)',
    help: 'Matches skimage.restoration.rolling_ball exactly. It is a grey erosion with a ball, so the background sits lower than with the classic opening.',
    estimate: (p, w, h, r) => ballErosion(p, w, h, r),
    param: 'radius', min: 1, max: 50,
  },
  square_opening: {
    label: 'Morphological opening (square window)',
    help: 'Fast flat opening with a square window, equal to scipy.ndimage.grey_opening. Window must be wider than the objects to keep.',
    estimate: (p, w, h, k) => squareOpening(p, w, h, k),
    param: 'window', min: 3, max: 201,
  },
  gaussian: {
    label: 'Local mean background (Gaussian blur)',
    help: 'Estimates a smooth local background as the image blurred with a wide Gaussian, then subtracts it. Fast and good for uneven illumination. Sigma should be several times the object radius, or bright objects lift their own background.',
    estimate: (p, w, h, sigma) => gaussianFilter(p, w, h, sigma),
    param: 'sigma', min: 2, max: 200,
  },
};

export function estimateSeconds(method, size, pixels) {
  if (method === 'square_opening') return pixels * size * 4 / 4e8;
  if (method === 'gaussian') return pixels * (8 * size + 1) * 2 / 6e8;
  const kernel = Math.PI * size * size;
  return pixels * kernel * (method === 'rolling_ball' ? 2 : 1) / 6e8;
}

export async function subtractBackground(stack, { method = 'rolling_ball', size = 25, channels = null, clipNegative = true } = {}) {
  const spec = BACKGROUND_METHODS[method];
  if (!spec) throw new StudioError(`Unknown background method ${method}.`);
  if (!(size >= spec.min && size <= spec.max)) throw new StudioError(`${spec.param[0].toUpperCase() + spec.param.slice(1)} must be between ${spec.min} and ${spec.max} pixels.`);
  if (method === 'square_opening' && size % 2 === 0) size += 1;
  const chosen = channels ?? Array.from({ length: stack.sizeC }, (_, i) => i);
  const { width: w, height: h } = stack;
  const planes = stack.planes.map((p, idx) => {
    const c = idx % stack.sizeC;
    const out = new Float32Array(w * h);
    if (!chosen.includes(c)) { for (let i = 0; i < out.length; i++) out[i] = p[i]; return out; }
    const bg = spec.estimate(p, w, h, size);
    for (let i = 0; i < out.length; i++) { const v = p[i] - bg[i]; out[i] = clipNegative && v < 0 ? 0 : v; }
    return out;
  });
  const result = derive(stack, { dtype: 'float32', planes });
  return record(stack, result, 'background_subtraction', {
    method, [spec.param]: size, channels: chosen, clip_negative: clipNegative, boundary: method === 'square_opening' || method === 'gaussian' ? 'reflect' : 'ball restricted to image',
    output_dtype: 'float32',
  });
}

export function backgroundPreview(plane, width, height, { method = 'rolling_ball', size = 25 } = {}) {
  const spec = BACKGROUND_METHODS[method];
  if (method === 'square_opening' && size % 2 === 0) size += 1;
  return spec.estimate(plane, width, height, size);
}

// Convert a processed float plane back to the source bit depth for export,
// clipping to the type range and rounding.
export function toType(plane, dtype) {
  const [lo, hi] = typeRange(dtype);
  const out = arrayFor(dtype, plane.length);
  for (let i = 0; i < plane.length; i++) { const v = plane[i]; out[i] = dtype === 'float32' ? v : Math.min(hi, Math.max(lo, Math.round(v))); }
  return out;
}

// ---------- alignment ----------

// Put every channel on one reference channel, or every time point on the first. Whole-image shifts only, found by
// phase correlation. The type of the pixels is kept. Places that moved in from outside are zero.
export async function align(stack, { what = 'channels', reference = 0, maxShift = 50 } = {}) {
  const { width: w, height: h, sizeC, sizeZ, sizeT } = stack, r = reference; if (!(r >= 0 && r < sizeC)) throw new StudioError(`Channel ${r + 1} does not exist.`);
  if (what === 'channels' && sizeC < 2) throw new StudioError('Aligning channels needs at least two channels.'); if (what === 'time' && sizeT < 2) throw new StudioError('Removing drift needs a time-lapse. This image has one time point.');
  const view = (c, t) => { if (sizeZ === 1) return stack.planes[planeIndex(stack, { c, z: 0, t })]; const m = Float64Array.from(stack.planes[planeIndex(stack, { c, z: 0, t })]); for (let z = 1; z < sizeZ; z++) { const p = stack.planes[planeIndex(stack, { c, z, t })]; for (let i = 0; i < m.length; i++) if (p[i] > m[i]) m[i] = p[i]; } return m; };
  const shifts = what === 'time' ? driftOf(Array.from({ length: sizeT }, (_, t) => view(r, t)), w, h, { maxShift }) : Array.from({ length: sizeC }, (_, c) => (c === r ? { dx: 0, dy: 0 } : shiftBetween(view(r, 0), view(c, 0), w, h, { maxShift })));
  // Below this fit the two planes do not clearly show the same thing. Channels are then left where they are.
  const q = shifts.map(s => { const fit = s.fit == null ? null : +s.fit.toFixed(2); return what === 'channels' && fit != null && fit < 0.3 ? { dx: 0, dy: 0, fit, left_alone: true } : { dx: +s.dx.toFixed(2), dy: +s.dy.toFixed(2), ...(fit == null ? {} : { fit }) }; }), [lo, hi] = typeRange(stack.dtype), planes = [];
  for (let t = 0; t < sizeT; t++) for (let z = 0; z < sizeZ; z++) for (let c = 0; c < sizeC; c++) {
    const p = stack.planes[planeIndex(stack, { c, z, t })], s = q[what === 'time' ? t : c]; if (!s.dx && !s.dy) { planes.push(p); continue; }
    const m = shiftPlane(p, w, h, s.dx, s.dy), out = arrayFor(stack.dtype, w * h); for (let i = 0; i < out.length; i++) out[i] = stack.dtype === 'float32' ? m[i] : Math.max(lo, Math.min(hi, Math.round(m[i]))); planes.push(out);
  }
  return record(stack, derive(stack, { planes }), 'align', { what, reference_channel: r, max_shift_px: maxShift, shifts_px: q, method: 'phase correlation, whole-image shift, linear interpolation', empty_edges: 0 });
}
