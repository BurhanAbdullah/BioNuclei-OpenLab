// 3-D spot detection in a Z-stack (one channel, one time point).
//
// Response: anisotropic scale-normalised Laplacian of Gaussian
//   R = -(sx^2 Lxx + sy^2 Lyy + sz^2 Lzz)
// with sigma = diameter / (2 sqrt 2) in XY and zDiameter / (2 sqrt 2) in Z,
// all filters with scipy.ndimage conventions (mode reflect, truncate 4).
// Spots are local maxima in a 3 x 3 x 3 neighbourhood above
// median + sensitivity x 1.4826 x MAD of R, kept strongest first with a
// minimum separation in XY and in Z.

import { gaussianKernel, robustNoise } from './foci.js?v=03caeac824';
import { SOFTWARE } from './stack.js?v=80ede77285';

function reflect(i, n) {
  while (i < 0 || i >= n) i = i < 0 ? -i - 1 : 2 * n - i - 1;
  return i;
}

// Convolve a volume (array of Z planes, each w*h) along one axis.
function convolveAxis(vol, w, h, axis, { k, r }) {
  const d = vol.length, out = Array.from({ length: d }, () => new Float64Array(w * h));
  for (let z = 0; z < d; z++) {
    const o = out[z];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let j = -r; j <= r; j++) {
        const kv = k[j + r];
        if (axis === 0) acc += vol[z][y * w + reflect(x - j, w)] * kv;
        else if (axis === 1) acc += vol[z][reflect(y - j, h) * w + x] * kv;
        else acc += vol[reflect(z - j, d)][y * w + x] * kv;
      }
      o[y * w + x] = acc;
    }
  }
  return out;
}

// Gaussian derivative of order (ox, oy, oz), each 0 or 2, equal to scipy.ndimage.gaussian_filter(order=...).
export function gaussian3d(vol, w, h, [sx, sy, sz], [ox, oy, oz] = [0, 0, 0]) {
  let v = convolveAxis(vol, w, h, 0, gaussianKernel(sx, ox));
  v = convolveAxis(v, w, h, 1, gaussianKernel(sy, oy));
  return vol.length > 1 ? convolveAxis(v, w, h, 2, gaussianKernel(sz, oz)) : v;
}

export function log3d(vol, w, h, sxy, sz) {
  const lxx = gaussian3d(vol, w, h, [sxy, sxy, sz], [2, 0, 0]);
  const lyy = gaussian3d(vol, w, h, [sxy, sxy, sz], [0, 2, 0]);
  const lzz = gaussian3d(vol, w, h, [sxy, sxy, sz], [0, 0, 2]);
  return lxx.map((p, z) => {
    const out = new Float64Array(p.length), a = sxy * sxy, c = sz * sz;
    for (let i = 0; i < p.length; i++) out[i] = -(a * p[i] + a * lyy[z][i] + c * lzz[z][i]);
    return out;
  });
}

function localMaxima3d(R, w, h, threshold, mdXY, mdZ) {
  const d = R.length, cands = [];
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = R[z][y * w + x];
    if (!(v > threshold)) continue;
    let isMax = true;
    for (let dz = -1; dz <= 1 && isMax; dz++) for (let dy = -1; dy <= 1 && isMax; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy && !dz) continue;
      const zz = z + dz, yy = y + dy, xx = x + dx;
      if (zz < 0 || zz >= d || yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
      const u = R[zz][yy * w + xx];
      // Ties go to the first voxel in scan order, so a plateau gives one peak.
      if (u > v || (u === v && (dz < 0 || (dz === 0 && (dy < 0 || (dy === 0 && dx < 0)))))) { isMax = false; break; }
    }
    if (isMax) cands.push([v, x, y, z]);
  }
  cands.sort((a, b) => b[0] - a[0]);
  const kept = [];
  for (const [v, x, y, z] of cands) {
    if (kept.some(k => Math.abs(k.x - x) <= mdXY && Math.abs(k.y - y) <= mdXY && Math.abs(k.z - z) <= mdZ)) continue;
    kept.push({ x, y, z, response: v });
  }
  return kept;
}

// Measure a spot in 3-D: background is the median of an ellipsoidal shell, the
// centroid is intensity weighted inside an ellipsoid of 2 sigma + 1, the volume
// is the 26-connected set at or above half the background-corrected peak.
export function measureSpot3d(vol, w, h, x, y, z, sxy, sz, calibration = null) {
  const d = vol.length, rxy = 2 * sxy + 1, rz = 2 * sz + 1;
  const shell = [], Rin = 3 * sxy + 1, Rout = 3 * sxy + 4, Zin = 3 * sz + 1, Zout = 3 * sz + 2;
  for (let zz = Math.max(0, Math.floor(z - Zout)); zz <= Math.min(d - 1, Math.ceil(z + Zout)); zz++)
    for (let yy = Math.max(0, Math.floor(y - Rout)); yy <= Math.min(h - 1, Math.ceil(y + Rout)); yy++)
      for (let xx = Math.max(0, Math.floor(x - Rout)); xx <= Math.min(w - 1, Math.ceil(x + Rout)); xx++) {
        const e = ((xx - x) ** 2 + (yy - y) ** 2) / (Rout * Rout) + (d > 1 ? ((zz - z) / Zout) ** 2 : 0);
        const ein = ((xx - x) ** 2 + (yy - y) ** 2) / (Rin * Rin) + (d > 1 ? ((zz - z) / Zin) ** 2 : 0);
        if (e <= 1 && ein > 1) shell.push(vol[zz][yy * w + xx]);
      }
  shell.sort((a, b) => a - b);
  const bg = shell.length ? shell[Math.floor(shell.length / 2)] : 0;
  let cx = 0, cy = 0, cz = 0, cw = 0;
  for (let zz = Math.max(0, Math.floor(z - rz)); zz <= Math.min(d - 1, Math.ceil(z + rz)); zz++)
    for (let yy = Math.max(0, Math.floor(y - rxy)); yy <= Math.min(h - 1, Math.ceil(y + rxy)); yy++)
      for (let xx = Math.max(0, Math.floor(x - rxy)); xx <= Math.min(w - 1, Math.ceil(x + rxy)); xx++) {
        if (((xx - x) ** 2 + (yy - y) ** 2) / (rxy * rxy) + ((zz - z) / rz) ** 2 > 1) continue;
        const c = Math.max(0, vol[zz][yy * w + xx] - bg);
        cx += xx * c; cy += yy * c; cz += zz * c; cw += c;
      }
  const peak = vol[z][y * w + x], half = (peak - bg) / 2;
  const seen = new Set([`${x},${y},${z}`]), stack = [[x, y, z]];
  let n = 0, sum = 0, sumC = 0, max = -Infinity;
  const R = Math.max(2, Math.ceil(3 * sxy)), RZ = Math.max(1, Math.ceil(3 * sz));
  while (stack.length) {
    const [px, py, pz] = stack.pop(); const v = vol[pz][py * w + px];
    n++; sum += v; sumC += Math.max(0, v - bg); if (v > max) max = v;
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const qx = px + dx, qy = py + dy, qz = pz + dz, key = `${qx},${qy},${qz}`;
      if (qx < 0 || qy < 0 || qz < 0 || qx >= w || qy >= h || qz >= d || seen.has(key)) continue;
      if (Math.abs(qx - x) > R || Math.abs(qy - y) > R || Math.abs(qz - z) > RZ) continue;
      if (vol[qz][qy * w + qx] - bg < half) continue;
      seen.add(key); stack.push([qx, qy, qz]);
    }
  }
  const vx = calibration && calibration.x ? calibration.x * (calibration.y || calibration.x) * (calibration.z || NaN) : NaN;
  const X = cw ? cx / cw : x, Y = cw ? cy / cw : y, Z = cw ? cz / cw : z;
  return {
    x: +X.toFixed(3), y: +Y.toFixed(3), z: +Z.toFixed(3), peak_x: x, peak_y: y, peak_z: z,
    x_um: calibration?.x ? +(X * calibration.x).toFixed(4) : null,
    y_um: calibration?.x ? +(Y * (calibration.y || calibration.x)).toFixed(4) : null,
    z_um: calibration?.z ? +(Z * calibration.z).toFixed(4) : null,
    volume_voxels: n, volume_um3: Number.isFinite(vx) ? +(n * vx).toFixed(5) : null,
    mean_intensity: sum / n, max_intensity: max, integrated_intensity: sum, integrated_intensity_bg_corrected: sumC,
    local_background: bg,
  };
}

export function detect3d(vol, w, h, { diameter = 3, zDiameter = 4, sensitivity = 5, minDistance = null, minZDistance = null, calibration = null } = {}) {
  if (!Array.isArray(vol) || vol.length < 2) throw new Error('3-D detection needs at least 2 Z planes.');
  if (!(diameter > 0) || !(zDiameter > 0)) throw new Error('Spot diameters must be positive.');
  const sxy = diameter / (2 * Math.SQRT2), sz = zDiameter / (2 * Math.SQRT2);
  const R = log3d(vol, w, h, sxy, sz);
  const flat = new Float64Array(R.length * w * h); R.forEach((p, z) => flat.set(p, z * w * h));
  const noise = robustNoise(flat);
  const threshold = noise.median + sensitivity * noise.sigma;
  const md = minDistance ?? Math.max(1, Math.round(diameter / 2)), mdz = minZDistance ?? Math.max(1, Math.round(zDiameter / 2));
  const peaks = localMaxima3d(R, w, h, threshold, md, mdz);
  const spots = peaks.map((p, i) => ({ id: i + 1, ...measureSpot3d(vol, w, h, p.x, p.y, p.z, sxy, sz, calibration), response: +p.response.toFixed(4) }));
  return {
    spots,
    parameters: { method: 'log3d', diameter_px: diameter, z_diameter_planes: zDiameter, sigma_xy_px: +sxy.toFixed(4), sigma_z_planes: +sz.toFixed(4), sensitivity, threshold: +threshold.toFixed(6), threshold_rule: 'median + sensitivity x 1.4826 x MAD of the 3-D filter response', min_distance_px: md, min_z_distance_planes: mdz, neighbourhood: '3 x 3 x 3', filter_boundary: 'reflect' },
    software: SOFTWARE,
  };
}
