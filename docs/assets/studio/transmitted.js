// Bright-field and DIC adjustment: flat-field correction, inversion and local contrast normalisation.
// Each step changes pixel values, so it is recorded in the history. The output is 32-bit float, like
// background subtraction, so nothing is clipped or rescaled to fit the source bit depth.
//
// Flat-field:      I / B × mean(B). B is either a Gaussian blur, G(I, s) as scipy.ndimage.gaussian_filter
//                  (reflect, truncate 4), or a degree-2 polynomial surface fitted to the plane by least
//                  squares. Removes slow illumination changes; keeps the overall brightness. The blur is
//                  biased within about 2·s of the edges, so there the correction is partial; the surface
//                  has no edge effect but follows only smooth, bowl- or ramp-shaped shading.
// Invert:          (min + max) − I, per plane, so dark nuclei on a bright field become bright objects.
// Local contrast:  (I − G(I, s)) / sqrt(G(I², s) − G(I, s)² + ε). Each pixel as a local z-score; evens out
//                  the relief of DIC and the uneven contrast of bright-field. Values are unitless.

import { derive, StudioError } from './stack.js?v=80ede77285';
import { record } from './history.js?v=a03a6fac09';
import { gaussianFilter } from './foci.js?v=03caeac824';

export const LIMITS = { flatten: [5, 200], localContrast: [2, 100] };
const EPS = 1e-6;

function check(name, v) {
  const [lo, hi] = LIMITS[name];
  if (!(v >= lo && v <= hi)) throw new StudioError(`${name === 'flatten' ? 'Flat-field' : 'Local contrast'} size must be between ${lo} and ${hi} pixels.`);
}

// Least-squares fit of a + bx + cy + dx² + exy + fy² (x, y scaled to −1..1), evaluated at every pixel.
export function polynomialSurface(plane, w, h) {
  const sx = w > 1 ? 2 / (w - 1) : 0, sy = h > 1 ? 2 / (h - 1) : 0;
  const A = Array.from({ length: 6 }, () => new Float64Array(6)), b = new Float64Array(6), t = new Float64Array(6);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x * sx - 1, v = y * sy - 1, z = plane[y * w + x];
    t[0] = 1; t[1] = u; t[2] = v; t[3] = u * u; t[4] = u * v; t[5] = v * v;
    for (let i = 0; i < 6; i++) { b[i] += t[i] * z; for (let j = 0; j < 6; j++) A[i][j] += t[i] * t[j]; }
  }
  // Gaussian elimination with partial pivoting; a 6 × 6 system.
  const n = (w > 2 && h > 2) ? 6 : 3;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const k = new Float64Array(6);
  for (let i = n - 1; i >= 0; i--) { let acc = b[i]; for (let c = i + 1; c < n; c++) acc -= A[i][c] * k[c]; k[i] = acc / A[i][i]; }
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x * sx - 1, v = y * sy - 1;
    out[y * w + x] = k[0] + k[1] * u + k[2] * v + k[3] * u * u + k[4] * u * v + k[5] * v * v;
  }
  return out;
}

export function flatField(plane, w, h, sigma, method = 'gaussian') {
  const bg = method === 'surface' ? polynomialSurface(plane, w, h) : gaussianFilter(plane, w, h, sigma);
  let mean = 0; for (let i = 0; i < bg.length; i++) mean += bg[i]; mean /= bg.length;
  const out = new Float32Array(plane.length);
  for (let i = 0; i < out.length; i++) out[i] = plane[i] / Math.max(bg[i], EPS) * mean;
  return out;
}

export function invertPlane(plane) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < plane.length; i++) { const v = plane[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const out = new Float32Array(plane.length), s = lo + hi;
  for (let i = 0; i < out.length; i++) out[i] = s - plane[i];
  return out;
}

export function localContrast(plane, w, h, sigma) {
  const x = Float64Array.from(plane), sq = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) sq[i] = x[i] * x[i];
  const mu = gaussianFilter(x, w, h, sigma), m2 = gaussianFilter(sq, w, h, sigma);
  const out = new Float32Array(x.length);
  for (let i = 0; i < out.length; i++) out[i] = (x[i] - mu[i]) / Math.sqrt(Math.max(m2[i] - mu[i] * mu[i], 0) + EPS);
  return out;
}

// One plane through the chosen steps, in this order.
export function adjustPlane(plane, w, h, { flatten = 0, flattenMethod = 'gaussian', invert = false, localContrast: lc = 0 } = {}) {
  let p = plane;
  if (flatten) p = flatField(p, w, h, flatten, flattenMethod);
  if (invert) p = invertPlane(p);
  if (lc) p = localContrast(p, w, h, lc);
  return p === plane ? Float32Array.from(plane) : p;
}

export async function adjustTransmitted(stack, { channels = [0], flatten = 0, flattenMethod = 'gaussian', invert = false, localContrast: lc = 0 } = {}) {
  if (!['gaussian', 'surface'].includes(flattenMethod)) throw new StudioError(`Unknown flat-field method ${flattenMethod}.`);
  if (!flatten && !invert && !lc) throw new StudioError('Choose at least one adjustment.');
  if (flatten && flattenMethod === 'gaussian') check('flatten', flatten);
  if (lc) check('localContrast', lc);
  const chosen = [...new Set(channels)].filter(c => c >= 0 && c < stack.sizeC);
  if (!chosen.length) throw new StudioError('Choose the bright-field or DIC channel.');
  const { width: w, height: h } = stack;
  const planes = stack.planes.map((p, idx) => chosen.includes(idx % stack.sizeC)
    ? adjustPlane(p, w, h, { flatten, flattenMethod, invert, localContrast: lc })
    : Float32Array.from(p));
  return record(stack, derive(stack, { dtype: 'float32', planes }), 'transmitted_adjustment', {
    channels: chosen, flat_field: flatten ? (flattenMethod === 'surface' ? 'polynomial surface, degree 2' : 'gaussian') : null,
    flat_field_sigma: flatten && flattenMethod === 'gaussian' ? flatten : null, invert, local_contrast_sigma: lc || null,
    order: 'flat-field, invert, local contrast', boundary: 'reflect', output_dtype: 'float32',
  });
}
