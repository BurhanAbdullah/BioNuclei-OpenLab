// Single-molecule tracking: find each molecule to a fraction of a pixel, link it from frame to
// frame, and estimate how fast it diffuses. Pure functions, 2-D, CPU only.
// Status: Experimental. Checked on simulated movies with known answers (docs/validation/single_molecule.json).
//
//  1. Candidates: Laplacian of Gaussian peaks above a noise threshold, as in the foci tool.
//  2. Position: least-squares fit of a round Gaussian plus a flat background (Levenberg-Marquardt).
//  3. Links: the global assignment in lysosome.js (Jaqaman et al. 2008), without motion prediction.
//  4. Diffusion: covariance-based estimator (Vestergaard, Blainey and Flyvbjerg 2014), mean squared
//     displacement, and one or two populations from the squared jump lengths.

import { response, localMaxima } from './foci.js?v=f6296a4d71';
import { track } from './lysosome.js?v=3817f0228c';

export const MOLECULE_LIMITS = [
  'Checked on simulated movies and on one real recording, of beads in water. Not yet checked on single molecules in cells.',
  'Two dimensions only. Fast molecules leave the focal plane, so their share is underestimated.',
  'When molecules are closer together than a few jump lengths, links can swap between them, and the diffusion coefficient is wrong.',
  'Two populations fit better than one does not prove two states. Confinement, errors in linking and a range of speeds look the same.',
  'It assumes free diffusion. Directed or confined motion needs another model.',
];

// ---------- 1 and 2: localisation ----------

// Solve the small symmetric system M x = v in place. Returns null when M is singular.
function solve(M, v) {
  const n = v.length, a = M.map((r, i) => [...r, v[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (!(Math.abs(a[p][c]) > 1e-300)) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c] / a[c][c]; if (f) for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k]; }
  }
  return a.map((r, i) => r[n] / r[i]);
}

// Fit A exp(-((x - cx)^2 + (y - cy)^2) / (2 s^2)) + b in a square window around a peak.
export function fitSpot(plane, w, h, px, py, sigma0) {
  const R = Math.max(2, Math.ceil(3 * sigma0)), x0 = Math.max(0, px - R), x1 = Math.min(w - 1, px + R), y0 = Math.max(0, py - R), y1 = Math.min(h - 1, py + R);
  const X = [], Y = [], V = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { X.push(x); Y.push(y); V.push(plane[y * w + x]); }
  const n = V.length; if (n < 9) return null;
  const sorted = [...V].sort((a, b) => a - b), b0 = sorted[Math.floor(n * 0.3)];
  let p = [Math.max(1e-9, plane[py * w + px] - b0), px, py, sigma0, b0], lambda = 1e-3;
  const cost = q => { let s = 0; for (let i = 0; i < n; i++) { const e = V[i] - q[4] - q[0] * Math.exp(-((X[i] - q[1]) ** 2 + (Y[i] - q[2]) ** 2) / (2 * q[3] * q[3])); s += e * e; } return s; };
  const normal = q => {
    const M = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]), g = [0, 0, 0, 0, 0], s2 = q[3] * q[3];
    for (let i = 0; i < n; i++) {
      const dx = X[i] - q[1], dy = Y[i] - q[2], r2 = dx * dx + dy * dy, G = Math.exp(-r2 / (2 * s2)), AG = q[0] * G, J = [G, AG * dx / s2, AG * dy / s2, AG * r2 / (s2 * q[3]), 1], e = V[i] - q[4] - AG;
      for (let a = 0; a < 5; a++) { g[a] += J[a] * e; for (let b = 0; b <= a; b++) M[a][b] += J[a] * J[b]; }
    }
    for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) M[a][b] = M[b][a];
    return { M, g };
  };
  let c = cost(p), done = false;
  for (let it = 0; it < 60 && !done; it++) {
    const { M, g } = normal(p); let better = false;
    for (let k = 0; k < 12 && !better; k++) {
      const step = solve(M.map((r, i) => r.map((v, j) => (i === j ? v * (1 + lambda) + 1e-12 : v))), g); if (!step) return null;
      const q = p.map((v, i) => v + step[i]), cq = q[3] > 0.2 ? cost(q) : Infinity;
      if (cq <= c) { done = c - cq <= 1e-12 * (c + 1e-12) || Math.hypot(step[1], step[2], step[3]) < 1e-7; p = q; c = cq; lambda = Math.max(1e-12, lambda / 5); better = true; } else lambda *= 4;
    }
    if (!better) done = true;
  }
  const { M } = normal(p), noise2 = c / (n - 5), vx = solve(M, [0, 1, 0, 0, 0]), vy = solve(M, [0, 0, 1, 0, 0]);
  if (!vx || !vy) return null;
  return { x: p[1], y: p[2], sigma: p[3], amplitude: p[0], background: p[4], noise: Math.sqrt(noise2), precision: Math.sqrt(noise2 * Math.max(0, (vx[1] + vy[2]) / 2)) };
}

// The same median and scaled absolute deviation as foci.js, with typed arrays, which sort much faster.
function robustNoise(v) {
  const step = Math.max(1, Math.floor(v.length / 200000)), s = new Float64Array(Math.ceil(v.length / step)); for (let i = 0; i < s.length; i++) s[i] = v[i * step];
  s.sort(); const median = s[Math.floor(s.length / 2)]; for (let i = 0; i < s.length; i++) s[i] = Math.abs(s[i] - median);
  s.sort(); return { median, sigma: 1.4826 * s[Math.floor(s.length / 2)] || 1e-12 };
}

// Every molecule in one frame. diameter is the full width of a spot in pixels, about 2.36 sigma.
export function localise(plane, w, h, { diameter = 3, sensitivity = 5 } = {}) {
  if (!(diameter >= 1)) throw new Error('The spot width must be at least 1 pixel.');
  const s0 = diameter / 2.3548, r = response(plane, w, h, 'log', s0), noise = robustNoise(r), out = [];
  for (const p of localMaxima(r, w, h, noise.median + sensitivity * noise.sigma, Math.max(1, Math.round(diameter / 2)))) {
    const f = fitSpot(plane, w, h, p.x, p.y, s0);
    // A fit that ran away, or a width no single molecule has here, is not kept.
    if (!f || !(f.amplitude > 0) || Math.hypot(f.x - p.x, f.y - p.y) > diameter || f.sigma < 0.5 * s0 || f.sigma > 2 * s0 || f.x < 0 || f.y < 0 || f.x > w - 1 || f.y > h - 1) continue;
    if (out.some(o => Math.hypot(o.x - f.x, o.y - f.y) < s0)) continue; // two peaks that fitted the same molecule
    out.push({ ...f, z: 0 });
  }
  return out;
}
export const localiseFrames = (planes, w, h, options) => planes.map(p => localise(p, w, h, options));

// ---------- 3: links ----------

export function linkMolecules(frames, { maxJump = 5, maxGap = 1 } = {}) {
  return track(frames, { spacing: [1, 1, 1], maxDistance: maxJump, maxGap, predict: false }).map((points, i) => ({ id: i + 1, points }));
}

// ---------- 4: diffusion ----------

// Jumps between neighbouring frames, and pairs of jumps that follow each other. Gaps are skipped.
function jumps(points, k) {
  const J = []; for (let i = 1; i < points.length; i++) J.push(points[i].t - points[i - 1].t === 1 ? [(points[i].x - points[i - 1].x) * k, (points[i].y - points[i - 1].y) * k] : null);
  return J;
}

// Covariance-based estimator. It separates diffusion from localisation error and is unbiased for short tracks.
// R = exposure / (6 x frame interval) is the motion blur for a shutter that is open for part of the frame.
export function covarianceEstimate(tracks, { k = 1, dt = 1, exposure = 1 } = {}) {
  let sq = 0, n = 0, cross = 0, m = 0, later = 0, q = 0;
  for (const t of tracks) { const J = jumps(t.points, k); J.forEach((a, i) => { if (!a) return; sq += a[0] ** 2 + a[1] ** 2; n += 2; const b = J[i + 1]; if (b) { cross += a[0] * b[0] + a[1] * b[1]; m += 2; } const d = J[i + 2]; if (d) { later += a[0] * d[0] + a[1] * d[1]; q += 2; } }); }
  if (!n || !m) return null;
  const s = sq / n, c = cross / m, R = exposure / 6, v = R * s + (2 * R - 1) * c;
  return { D: s / (2 * dt) + c / dt, error: v > 0 ? Math.sqrt(v) : 0, jumps: n / 2, mean_square_jump: 2 * s, repeat: q ? later / q / s : null, pairs: q };
}

// Mean squared displacement over all tracks, weighted by the number of pairs.
export function ensembleMsd(tracks, { k = 1, dt = 1, maxLag = 10 } = {}) {
  const s = new Float64Array(maxLag + 1), n = new Float64Array(maxLag + 1);
  for (const { points: p } of tracks) for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) { const l = p[b].t - p[a].t; if (l > maxLag) break; s[l] += ((p[b].x - p[a].x) ** 2 + (p[b].y - p[a].y) ** 2) * k * k; n[l]++; }
  return Array.from({ length: maxLag }, (_, i) => ({ lag: i + 1, time: (i + 1) * dt, msd: n[i + 1] ? s[i + 1] / n[i + 1] : null, pairs: n[i + 1] })).filter(r => r.pairs);
}

// Squared jump lengths of one freely diffusing population are exponential. Fit one and two by maximum
// likelihood (expectation maximisation) and keep two only when the Bayesian information criterion drops by over 10.
export function jumpPopulations(r2) {
  const n = r2.length; if (n < 50) return null;
  const mean = r2.reduce((a, b) => a + b, 0) / n; if (!(mean > 0)) return null;
  const ll1 = -n * Math.log(mean) - n, s = [...r2].sort((a, b) => a - b);
  let f = 0.5, a = Math.max(mean * 1e-3, s[Math.floor(n * 0.25)]), b = Math.max(mean * 1.5, s[Math.floor(n * 0.85)]), ll = -Infinity;
  for (let it = 0; it < 3000; it++) {
    let w = 0, sa = 0, sb = 0, l = 0;
    for (const v of r2) { const pa = f / a * Math.exp(-v / a), pb = (1 - f) / b * Math.exp(-v / b), t = pa + pb || 1e-300, g = pa / t; w += g; sa += g * v; sb += (1 - g) * v; l += Math.log(t); }
    f = w / n; a = sa / w || mean * 1e-6; b = sb / (n - w) || mean;
    if (!(f > 1e-6 && f < 1 - 1e-6)) { l = -Infinity; ll = l; break; }
    if (Math.abs(l - ll) < 1e-9 * Math.abs(l)) { ll = l; break; }
    ll = l;
  }
  const bic1 = Math.log(n) - 2 * ll1, bic2 = 3 * Math.log(n) - 2 * ll, two = bic1 - bic2 > 10;
  return { jumps: n, populations: two ? 2 : 1, one: { mean }, two: Number.isFinite(ll) ? { slow_share: a < b ? f : 1 - f, slow_mean: Math.min(a, b), fast_mean: Math.max(a, b) } : null, bic_gain: Number.isFinite(ll) ? bic1 - bic2 : null };
}

// Everything the panel shows. k is the pixel size, dt the frame interval. Both 1 when unknown.
export function analyseMolecules(frames, tracks, { k = 1, dt = 1, exposure = 1, minTrack = 5, maxJump = 5 } = {}) {
  const long = tracks.filter(t => t.points.length >= minTrack), all = covarianceEstimate(long, { k, dt, exposure }), msd = ensembleMsd(long, { k, dt });
  const r2 = long.flatMap(t => jumps(t.points, k).filter(Boolean).map(j => j[0] ** 2 + j[1] ** 2)), pop = jumpPopulations(r2), pr = frames.flat().map(p => p.precision).sort((a, b) => a - b), seen = pr.length ? pr[Math.floor(pr.length / 2)] * k : null, err2 = (seen || 0) ** 2, blur = 1 - exposure / 3;
  const toD = m => Math.max(0, (m - 4 * err2) / (4 * dt * blur));
  // Exponent of the MSD after the localisation error is taken off. 1 is free diffusion.
  let alpha = null; const pts = msd.filter(r => r.pairs >= 20).map(r => [Math.log(r.time), r.msd - 4 * err2]).filter(p => p[1] > 0).map(p => [p[0], Math.log(p[1])]);
  if (pts.length >= 4) { const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length; alpha = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0); }
  const rows = tracks.map(t => { const e = covarianceEstimate([t], { k, dt, exposure }), p = t.points, ok = p.length >= minTrack && e; return {
    track_id: t.id, first_frame: p[0].t + 1, last_frame: p.at(-1).t + 1, positions: p.length, duration: (p.at(-1).t - p[0].t) * dt, used: p.length >= minTrack,
    diffusion_coefficient: ok ? e.D : null, mean_square_jump: ok ? e.mean_square_jump : null, net_displacement: Math.hypot(p.at(-1).x - p[0].x, p.at(-1).y - p[0].y) * k,
    mean_amplitude: p.reduce((a, b) => a + b.amplitude, 0) / p.length, mean_precision: p.reduce((a, b) => a + b.precision, 0) / p.length * k }; });
  // Warnings about the links, from the data itself.
  const near = []; for (const f of frames) for (let i = 0; i < f.length; i++) { let d = Infinity; for (let j = 0; j < f.length; j++) if (j !== i) d = Math.min(d, Math.hypot(f[i].x - f[j].x, f[i].y - f[j].y)); if (Number.isFinite(d)) near.push(d); }
  near.sort((a, b) => a - b); const apart = near.length ? near[Math.floor(near.length / 2)] : null, warnings = [];
  if (apart != null && maxJump > apart / 2) warnings.push(`Half of the molecules have a neighbour within ${apart.toFixed(1)} px, close to the furthest jump of ${maxJump} px. Some links are probably wrong. Use a shorter jump, or record fewer molecules at a time.`);
  const fast = pop && (pop.populations === 2 ? pop.two.fast_mean : pop.one.mean);
  if (fast && Math.exp(-((maxJump * k) ** 2) / fast) > 0.02) warnings.push(`Some jumps are probably longer than ${maxJump} px and were cut off, so the diffusion coefficient reads low. Raise the furthest jump, or record faster.`);
  // In free diffusion a step says nothing about the step two frames later. Blur and localisation error reach only the next step.
  if (all && all.pairs >= 400 && all.repeat > Math.max(0.03, 5 / Math.sqrt(all.pairs))) warnings.push('Steps tend to repeat earlier steps, which free diffusion does not do. Drift, directed motion or compressed video can cause this. Do not trust the two populations, and record without compression.');
  if (r2.length < 200) warnings.push(`Only ${r2.length} jumps. The numbers are uncertain.`);
  const counts = frames.map(f => f.length), found = counts.reduce((a, b) => a + b, 0);
  return { rows, msd, jump_squares: r2, populations: pop, warnings, summary: {
    frames: frames.length, localisations: found, per_frame: found / Math.max(1, frames.length), median_precision: seen,
    tracks: tracks.length, tracks_used: long.length, jumps: r2.length, diffusion_coefficient: all?.D ?? null, step_repeat: all?.repeat ?? null, localisation_error: all?.error ?? null, msd_exponent: alpha,
    populations: pop?.populations ?? null, slow_share: pop?.populations === 2 ? pop.two.slow_share : null, slow_diffusion_coefficient: pop?.populations === 2 ? toD(pop.two.slow_mean) : null, fast_diffusion_coefficient: pop?.populations === 2 ? toD(pop.two.fast_mean) : null } };
}

// ---------- a simulated movie ----------
// Drawn by code for the demonstration and the tests. It is not microscopy data.
export function syntheticMolecules({ width = 160, height = 160, frames = 300, molecules = 10, slowShare = 0.4, slow = 0.05, fast = 1, pixel = 0.1, dt = 0.02, sigma = 1.3, photons = 900, background = 20, life = 40, seed = 11 } = {}) {
  let a = seed >>> 0; const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()), fresh = () => ({ x: 5 + r() * (width - 10), y: 5 + r() * (height - 10), D: r() < slowShare ? slow : fast, id: ++id });
  let id = 0; const m = Array.from({ length: molecules }, fresh), planes = [], truth = [];
  for (let t = 0; t < frames; t++) {
    const f = new Float64Array(width * height).fill(background);
    m.forEach((p, i) => {
      if (t) { const s = Math.sqrt(2 * p.D * dt) / pixel; p.x += s * g(); p.y += s * g(); if (r() < 1 / life || p.x < 2 || p.y < 2 || p.x > width - 3 || p.y > height - 3) m[i] = p = fresh(); }
      const amp = photons / (2 * Math.PI * sigma * sigma), R = Math.ceil(5 * sigma), cx = Math.round(p.x), cy = Math.round(p.y);
      for (let y = Math.max(0, cy - R); y <= Math.min(height - 1, cy + R); y++) for (let x = Math.max(0, cx - R); x <= Math.min(width - 1, cx + R); x++) f[y * width + x] += amp * Math.exp(-((x - p.x) ** 2 + (y - p.y) ** 2) / (2 * sigma * sigma));
    });
    planes.push(Uint16Array.from(f, v => Math.max(0, Math.round(100 + v + Math.sqrt(v + 4) * g())))); truth.push(m.map(p => ({ id: p.id, x: p.x, y: p.y, D: p.D })));
  }
  return { width, height, planes, truth, pixel, dt, parameters: { slow_share: slowShare, slow, fast, exposure: 0 } };
}
