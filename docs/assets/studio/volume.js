// Volume preparation and camera maths for the 3-D viewer. Pure functions, no WebGL.
//
// The GPU receives 8-bit copies of the chosen channels, mapped through each
// channel's display window. The original voxel data are never changed. When a
// volume is larger than the GPU or memory limits, the copy is downsampled by an
// integer factor per axis and the viewer says so.

import { getPlane, typeRange } from './stack.js?v=80ede77285';

export const VOLUME_LIMITS = { maxVoxelsPerChannel: 64 * 2 ** 20, maxChannels: 4 };

// Integer downsampling factors so that every axis fits maxDim and the voxel count fits maxVoxels.
// Each step coarsens the axis with the finest physical voxel size (XY together), so the
// downsampled voxels stay as close to cubic as possible.
export function downsampleFactors(w, h, d, { maxDim = 2048, maxVoxels = VOLUME_LIMITS.maxVoxelsPerChannel, spacing = [1, 1, 1] } = {}) {
  const f = [Math.ceil(w / maxDim), Math.ceil(h / maxDim), Math.ceil(d / maxDim)];
  const dims = () => [Math.ceil(w / f[0]), Math.ceil(h / f[1]), Math.ceil(d / f[2])];
  while (dims().reduce((a, b) => a * b, 1) > maxVoxels) {
    const xy = Math.max(spacing[0] * f[0], spacing[1] * f[1]), z = spacing[2] * f[2];
    if (xy <= z || dims()[2] === 1) { f[0]++; f[1]++; } else f[2]++;
  }
  return { factors: f, dims: dims() };
}

// Map one channel of one time point to 8-bit display values, downsampled by block maximum
// (so bright small structures survive, which suits MIP and spot visualisation).
export function channelTexture(stack, c, t, { min, max, gamma = 1 }, factors = [1, 1, 1]) {
  const [fx, fy, fz] = factors, W = Math.ceil(stack.width / fx), H = Math.ceil(stack.height / fy), D = Math.ceil(stack.sizeZ / fz);
  const out = new Uint8Array(W * H * D), span = max - min || 1;
  for (let z = 0; z < stack.sizeZ; z++) {
    const p = getPlane(stack, { c, z, t }), oz = Math.floor(z / fz) * W * H;
    for (let y = 0; y < stack.height; y++) {
      const oy = oz + Math.floor(y / fy) * W, row = y * stack.width;
      for (let x = 0; x < stack.width; x++) {
        let v = (p[row + x] - min) / span; v = v <= 0 ? 0 : v >= 1 ? 1 : (gamma === 1 ? v : v ** (1 / gamma)); // same gamma as the 2-D display
        const b = Math.round(v * 255), i = oy + Math.floor(x / fx);
        if (b > out[i]) out[i] = b;
      }
    }
  }
  return { data: out, dims: [W, H, D] };
}

// Physical size of the box in µm (or voxels when the calibration is missing), and normalised to max 1.
export function boxExtent(stack, factors = [1, 1, 1]) {
  const c = stack.calibration || {};
  const sx = c.x || 1, sy = c.y || c.x || 1, sz = c.z || (c.x ? null : 1);
  const zSpacing = sz ?? sx; // without a Z step, assume isotropic voxels and say so
  const size = [stack.width * sx, stack.height * sy, stack.sizeZ * zSpacing];
  const m = Math.max(...size);
  return { size, norm: size.map(v => v / m), voxel: [sx * factors[0], sy * factors[1], zSpacing * factors[2]], unit: c.x ? (c.unit || 'µm') : 'voxel', zAssumed: sz == null };
}

// Reference maximum projection along Z of an 8-bit texture, for checking the GPU renderer.
export function cpuMipZ({ data, dims: [W, H, D] }) {
  const out = new Uint8Array(W * H);
  for (let z = 0; z < D; z++) for (let i = 0; i < W * H; i++) { const v = data[z * W * H + i]; if (v > out[i]) out[i] = v; }
  return out;
}

// Orthogonal slices from the original data: XY at z, XZ at y, YZ at x.
export function orthoSlice(stack, c, t, axis, index) {
  const W = stack.width, H = stack.height, D = stack.sizeZ;
  if (axis === 'xy') return { data: getPlane(stack, { c, z: index, t }), width: W, height: H };
  if (axis === 'xz') { const out = new Float32Array(W * D); for (let z = 0; z < D; z++) { const p = getPlane(stack, { c, z, t }); for (let x = 0; x < W; x++) out[z * W + x] = p[index * W + x]; } return { data: out, width: W, height: D }; }
  const out = new Float32Array(H * D); for (let z = 0; z < D; z++) { const p = getPlane(stack, { c, z, t }); for (let y = 0; y < H; y++) out[z * H + y] = p[y * W + index]; } return { data: out, width: H, height: D };
}

// ---------- 4 x 4 matrices, column major (as WebGL expects) ----------

export const mat4 = {
  identity: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  multiply(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; },
  perspective(fovy, aspect, near, far) { const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far); return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]; },
  ortho(l, r, b, t, n, f) { return [2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1]; },
  lookAt(eye, target, up) {
    const sub = (a, b) => a.map((v, i) => v - b[i]), norm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const z = norm(sub(eye, target)), x = norm(cross(up, z)), y = cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
  },
  invert(m) {
    const inv = new Array(16), [a, b, c, d, e, f, g, h, i, j, k, l, mm, n, o, p] = m;
    inv[0] = f * k * p - f * l * o - j * g * p + j * h * o + n * g * l - n * h * k; inv[4] = -e * k * p + e * l * o + i * g * p - i * h * o - mm * g * l + mm * h * k;
    inv[8] = e * j * p - e * l * n - i * f * p + i * h * n + mm * f * l - mm * h * j; inv[12] = -e * j * o + e * k * n + i * f * o - i * g * n - mm * f * k + mm * g * j;
    inv[1] = -b * k * p + b * l * o + j * c * p - j * d * o - n * c * l + n * d * k; inv[5] = a * k * p - a * l * o - i * c * p + i * d * o + mm * c * l - mm * d * k;
    inv[9] = -a * j * p + a * l * n + i * b * p - i * d * n - mm * b * l + mm * d * j; inv[13] = a * j * o - a * k * n - i * b * o + i * c * n + mm * b * k - mm * c * j;
    inv[2] = b * g * p - b * h * o - f * c * p + f * d * o + n * c * h - n * d * g; inv[6] = -a * g * p + a * h * o + e * c * p - e * d * o - mm * c * h + mm * d * g;
    inv[10] = a * f * p - a * h * n - e * b * p + e * d * n + mm * b * h - mm * d * f; inv[14] = -a * f * o + a * g * n + e * b * o - e * c * n - mm * b * g + mm * c * f;
    inv[3] = -b * g * l + b * h * k + f * c * l - f * d * k - j * c * h + j * d * g; inv[7] = a * g * l - a * h * k - e * c * l + e * d * k + i * c * h - i * d * g;
    inv[11] = -a * f * l + a * h * j + e * b * l - e * d * j - i * b * h + i * d * f; inv[15] = a * f * k - a * g * j - e * b * k + e * c * j + i * b * g - i * c * f;
    const det = a * inv[0] + b * inv[4] + c * inv[8] + d * inv[12];
    if (Math.abs(det) < 1e-12) throw new Error('Matrix is not invertible.');
    return inv.map(v => v / det);
  },
  transform(m, [x, y, z, w = 1]) { return [0, 1, 2, 3].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w); },
};

// Orbit camera. yaw and pitch in degrees, distance in box units, pan in view units.
export function defaultCamera() { return { yaw: 0, pitch: 0, roll: 0, distance: 2.4, panX: 0, panY: 0, projection: 'perspective', fov: 35 }; }

export function cameraMatrices(cam, aspect) {
  const yr = cam.yaw * Math.PI / 180, pr = cam.pitch * Math.PI / 180;
  // At yaw 0, pitch 0 the camera looks down -Z with +Y up, so the view matches the XY image (y flipped to screen up).
  const dir = [Math.sin(yr) * Math.cos(pr), Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  const up0 = [-Math.sin(yr) * Math.sin(pr), Math.cos(pr), -Math.cos(yr) * Math.sin(pr)];
  const right0 = [Math.cos(yr), 0, -Math.sin(yr)];
  // Roll turns the view about the viewing direction.
  const rr = (cam.roll || 0) * Math.PI / 180, cr = Math.cos(rr), sr = Math.sin(rr);
  const up = up0.map((v, i) => v * cr + right0[i] * sr), right = right0.map((v, i) => v * cr - up0[i] * sr);
  const target = [0, 1, 2].map(i => right[i] * cam.panX + up[i] * cam.panY);
  const eye = target.map((v, i) => v + dir[i] * cam.distance);
  const view = mat4.lookAt(eye, target, up);
  const half = cam.distance * Math.tan((cam.fov * Math.PI / 180) / 2);
  const proj = cam.projection === 'orthographic' ? mat4.ortho(-half * aspect, half * aspect, -half, half, 0.01, 100) : mat4.perspective(cam.fov * Math.PI / 180, aspect, 0.01, 100);
  const viewProj = mat4.multiply(proj, view);
  return { view, proj, viewProj, invViewProj: mat4.invert(viewProj), eye };
}

// Linear interpolation of camera keyframes, with yaw taking the short way round.
export function lerpCamera(a, b, s) {
  let dy = b.yaw - a.yaw; dy -= 360 * Math.round(dy / 360);
  const l = (x, y) => x + (y - x) * s;
  let dr = (b.roll || 0) - (a.roll || 0); dr -= 360 * Math.round(dr / 360);
  return { ...a, yaw: a.yaw + dy * s, roll: (a.roll || 0) + dr * s, pitch: l(a.pitch, b.pitch), distance: l(a.distance, b.distance), panX: l(a.panX, b.panX), panY: l(a.panY, b.panY), fov: l(a.fov, b.fov) };
}

// A scale bar length of 1, 2 or 5 x 10^k, about a fifth of the box width.
export function niceLength(total) {
  const target = total / 5, k = Math.floor(Math.log10(target));
  return [1, 2, 5, 10].map(m => m * 10 ** k).reduce((b, v) => Math.abs(v - target) < Math.abs(b - target) ? v : b);
}

export { typeRange };
