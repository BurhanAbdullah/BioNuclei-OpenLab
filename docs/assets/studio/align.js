// Alignment of channels and time points by whole-image shift (the job of StackReg or a translation in
// elastix). Phase correlation, refined to a fraction of a pixel. Pure functions. Status: Tested.

// In-place radix-2 FFT of complex data.
export function fft(re, im, inverse = false) {
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let L = 2; L <= n; L <<= 1) {
    const a = (inverse ? 2 : -2) * Math.PI / L, H = L >> 1, cw = new Float64Array(H), sw = new Float64Array(H); for (let k = 0; k < H; k++) { cw[k] = Math.cos(a * k); sw[k] = Math.sin(a * k); }
    for (let i = 0; i < n; i += L) for (let k = 0; k < H; k++) { const p = i + k, q = p + H, r = re[q] * cw[k] - im[q] * sw[k], s = re[q] * sw[k] + im[q] * cw[k]; re[q] = re[p] - r; im[q] = im[p] - s; re[p] += r; im[p] += s; }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
function fft2(re, im, N, M, inv) {
  for (let y = 0; y < M; y++) fft(re.subarray(y * N, y * N + N), im.subarray(y * N, y * N + N), inv);
  const a = new Float64Array(M), b = new Float64Array(M); for (let x = 0; x < N; x++) { for (let y = 0; y < M; y++) { a[y] = re[y * N + x]; b[y] = im[y * N + x]; } fft(a, b, inv); for (let y = 0; y < M; y++) { re[y * N + x] = a[y]; im[y * N + x] = b[y]; } }
}
const up2 = v => 2 ** Math.ceil(Math.log2(v));

// The spectrum of a plane after its mean is taken off and its edges are faded out. (ox, oy) moves the faded window.
export function spectrum(plane, w, h, ox = 0, oy = 0) {
  const N = up2(w), M = up2(h), re = new Float64Array(N * M), im = new Float64Array(N * M); let s = 0; for (const v of plane) s += v; s /= plane.length;
  const fade = (i, n) => { const e = Math.max(1, n * 0.1), d = Math.min(i + 0.5, n - i - 0.5); return d >= e ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * d / e); };
  const both = (i, n, o) => (i - o < 0 || i - o > n - 1 ? 0 : fade(i, n) * fade(i - o, n)), fx = Float64Array.from({ length: w }, (_, i) => both(i, w, ox)); for (let y = 0; y < h; y++) { const fy = both(y, h, oy); for (let x = 0; x < w; x++) re[y * N + x] = (plane[y * w + x] - s) * fx[x] * fy; }
  fft2(re, im, N, M, false); return { re, im, N, M };
}

// How far `moving` has to be moved to lie on `fixed`: { dx, dy, fit }. maxShift limits the search.
export function findShift(fixed, moving, { maxShift = Infinity, sigma = 1.2 } = {}) {
  const { N, M } = fixed, re = new Float64Array(N * M), im = new Float64Array(N * M); let top = 0;
  for (let y = 0; y < M; y++) { const fy = (y <= M / 2 ? y : y - M) / M; for (let x = 0; x < N; x++) {
    // Normalised cross power spectrum under a Gaussian, so noise at high frequencies does not decide.
    const i = y * N + x, fx = (x <= N / 2 ? x : x - N) / N, a = fixed.re[i] * moving.re[i] + fixed.im[i] * moving.im[i], b = fixed.im[i] * moving.re[i] - fixed.re[i] * moving.im[i], m = Math.hypot(a, b) || 1, g = Math.exp(-2 * (Math.PI * sigma) ** 2 * (fx * fx + fy * fy)) / m; top += g * m;
    re[i] = a * g; im[i] = b * g; } }
  const cr = re.slice(), ci = im.slice(); fft2(re, im, N, M, true);
  let best = -Infinity, bx = 0, by = 0; for (let y = 0; y < M; y++) { const sy = y <= M / 2 ? y : y - M; if (Math.abs(sy) > maxShift) continue; for (let x = 0; x < N; x++) { const sx = x <= N / 2 ? x : x - N; if (Math.abs(sx) > maxShift) continue; const v = re[y * N + x]; if (v > best) { best = v; bx = sx; by = sy; } } }
  // Refine: evaluate the correlation at fractions of a pixel with the Fourier sum itself.
  const at = (dx, dy) => { let s = 0; const cx = new Float64Array(N), sx = new Float64Array(N); for (let x = 0; x < N; x++) { const p = 2 * Math.PI * (x <= N / 2 ? x : x - N) * dx / N; cx[x] = Math.cos(p); sx[x] = Math.sin(p); }
    for (let y = 0; y < M; y++) { const p = 2 * Math.PI * (y <= M / 2 ? y : y - M) * dy / M, c = Math.cos(p), d = Math.sin(p); let a = 0, b = 0; for (let x = 0; x < N; x++) { const i = y * N + x; a += cr[i] * cx[x] - ci[i] * sx[x]; b += cr[i] * sx[x] + ci[i] * cx[x]; } s += a * c - b * d; } return s; };
  let x = bx, y = by; for (let step = 0.5; step > 0.01; step /= 2) for (let k = 0; k < 2; k++) { const x1 = at(x - step, y), x0 = at(x, y), x2 = at(x + step, y), qx = x1 - 2 * x0 + x2; if (qx < 0) x += Math.max(-step, Math.min(step, step * (x1 - x2) / (2 * qx))); const y1 = at(x, y - step), y0 = at(x, y), y2 = at(x, y + step), qy = y1 - 2 * y0 + y2; if (qy < 0) y += Math.max(-step, Math.min(step, step * (y1 - y2) / (2 * qy))); }
  return { dx: x, dy: y, fit: Math.max(0, Math.min(1, at(x, y) / top)) }; // fit: 1 when both planes show the same thing
}

// Move a plane by a fraction of a pixel, linear between pixels. Places with no data get `fill`.
export function shiftPlane(plane, w, h, dx, dy, fill = 0) {
  const out = new Float32Array(w * h), ix = Math.abs(dx - Math.round(dx)) < 1e-9 && Math.abs(dy - Math.round(dy)) < 1e-9;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x - dx, sy = y - dy; if (sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) { out[y * w + x] = fill; continue; }
    if (ix) { out[y * w + x] = plane[Math.round(sy) * w + Math.round(sx)]; continue; }
    const a = Math.min(w - 2, Math.floor(sx)), b = Math.min(h - 2, Math.floor(sy)), u = sx - a, v = sy - b, i = b * w + a; out[y * w + x] = (plane[i] * (1 - u) + plane[i + 1] * u) * (1 - v) + (plane[i + w] * (1 - u) + plane[i + w + 1] * u) * v;
  }
  return out;
}

// Two planes of one scene. After a first answer the fade is moved with the scene, so both planes are compared
// over the same content. Without that the answer leans towards zero.
function refined(a, b, w, h, A, B, options) {
  let r = findShift(A, B, options);
  for (let k = 0; k < 2 && Math.abs(r.dx) < w / 2 && Math.abs(r.dy) < h / 2; k++) { const n = findShift(spectrum(a, w, h, r.dx, r.dy), spectrum(b, w, h, -r.dx, -r.dy), options); if (Math.hypot(n.dx - r.dx, n.dy - r.dy) > 3) break; r = n; }
  return r;
}

// Shifts that put every plane on the first one. Each frame is compared with the one before and with the first,
// and the first wins when both agree to within 2 pixels, so small errors do not add up.
export function driftOf(planes, w, h, options = {}) {
  const S = planes.map(p => spectrum(p, w, h)), out = [{ dx: 0, dy: 0 }];
  for (let t = 1; t < S.length; t++) { const a = refined(planes[t - 1], planes[t], w, h, S[t - 1], S[t], options), p = out[t - 1], step = { dx: p.dx + a.dx, dy: p.dy + a.dy, fit: a.fit }, b = refined(planes[0], planes[t], w, h, S[0], S[t], options); out.push(Math.hypot(step.dx - b.dx, step.dy - b.dy) < 2 ? { dx: b.dx, dy: b.dy, fit: b.fit } : step); }
  return out;
}
export const shiftBetween = (a, b, w, h, options) => refined(a, b, w, h, spectrum(a, w, h), spectrum(b, w, h), options);
