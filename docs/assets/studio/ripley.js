// Ripley's K and Besag's L for points in a rectangle, with Ripley's isotropic edge correction, a pointwise
// envelope from complete spatial randomness (CSR) and a global maximum-deviation test. Pure functions.
//
// K(r) = A / (n (n - 1)) · Σ_{i≠j} w_ij · 1(d_ij ≤ r), w_ij = 1 / (fraction of the circle around point i
// of radius d_ij that lies inside the rectangle). L(r) = sqrt(K(r) / π); under CSR, L(r) − r ≈ 0.
// The edge weight is the formula spatstat uses for a rectangle (Ripley 1977; Baddeley, Rubak and Turner 2015,
// section 7.4.4); tests/test_ripley.py checks it against numerical integration of the circle.

// Fraction of the circumference of a circle (centre x, y; radius r) inside the rectangle [0, W] × [0, H].
export function insideFraction(x, y, r, W, H) {
  if (r <= 0) return 1;
  // A point exactly on a side or corner makes atan2(0, 0) undefined; a tiny distance gives the correct limit.
  const eps = 1e-9 * Math.max(W, H), c = d => Math.max(d, eps);
  const dL = c(x), dR = c(W - x), dD = c(y), dU = c(H - y);
  const half = d => (d < r ? Math.acos(d / r) : 0); // half-angle of the arc cut off by a side at distance d
  // Each cut-off arc is split at the perpendicular; each half is bounded by the direction to the nearer corner.
  const side = (d, a, b) => (d < r ? Math.min(half(d), Math.atan2(a, d)) + Math.min(half(d), Math.atan2(b, d)) : 0);
  const out = side(dL, dU, dD) + side(dR, dU, dD) + side(dD, dL, dR) + side(dU, dL, dR);
  return Math.max(1 - out / (2 * Math.PI), 1e-6);
}

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// K at each radius in `radii` (ascending). points: [{x, y}] inside [0, W] × [0, H].
export function ripleyK(points, W, H, radii) {
  const n = points.length, A = W * H, rmax = radii[radii.length - 1], m = radii.length;
  const sums = new Float64Array(m);
  if (n < 2) return { K: Array.from(sums, () => NaN), n };
  const order = points.map((_, i) => i).sort((a, b) => points[a].x - points[b].x);
  const add = (d, w) => { // add w to every radius ≥ d (binary search for the first)
    let lo = 0, hi = m; while (lo < hi) { const mid = (lo + hi) >> 1; if (radii[mid] < d) lo = mid + 1; else hi = mid; }
    if (lo < m) sums[lo] += w;
  };
  for (let a = 0; a < n; a++) {
    const p = points[order[a]];
    for (let b = a + 1; b < n; b++) {
      const q = points[order[b]], dx = q.x - p.x; if (dx > rmax) break;
      const d = Math.hypot(dx, q.y - p.y); if (d > rmax) continue;
      // Ordered pairs (i, j) and (j, i) each get the weight of their own centre.
      add(d, 1 / insideFraction(p.x, p.y, d, W, H) + 1 / insideFraction(q.x, q.y, d, W, H));
    }
  }
  const K = []; let run = 0;
  for (let k = 0; k < m; k++) { run += sums[k]; K.push(A * run / (n * (n - 1))); }
  return { K, n };
}

export const toL = K => K.map(k => Math.sqrt(k / Math.PI));

// The full analysis: K, L − r, a pointwise envelope from `sims` CSR patterns with the same n, and a global
// test (maximum |L − r| over the radii; Loosmore and Ford 2006), p = (1 + #sims as extreme) / (sims + 1).
// The async form yields between simulations so the page stays responsive; `signal` cancels it.
export async function ripleyAnalysisAsync(points, W, H, { rmax = null, steps = 40, sims = 99, seed = 1 } = {}, { onProgress = null, signal = null } = {}) {
  const n = points.length;
  if (n < 3) throw new Error('Ripley\'s K needs at least 3 nuclei.');
  if (!(W > 0 && H > 0)) throw new Error('The image size is unknown.');
  const R = rmax ?? Math.min(W, H) / 4; // the usual limit: a quarter of the shorter side
  if (!(R > 0)) throw new Error('The largest distance must be above zero.');
  const radii = Array.from({ length: steps }, (_, i) => (R * (i + 1)) / steps);
  const obs = toL(ripleyK(points, W, H, radii).K).map((l, i) => l - radii[i]);
  const rnd = rng(seed), lo = obs.map(() => Infinity), hi = obs.map(() => -Infinity), devs = [];
  let last = Date.now();
  for (let s = 0; s < sims; s++) {
    const pts = Array.from({ length: n }, () => ({ x: rnd() * W, y: rnd() * H }));
    const l = toL(ripleyK(pts, W, H, radii).K).map((v, i) => v - radii[i]);
    let dev = 0;
    for (let i = 0; i < l.length; i++) { lo[i] = Math.min(lo[i], l[i]); hi[i] = Math.max(hi[i], l[i]); dev = Math.max(dev, Math.abs(l[i])); }
    devs.push(dev);
    if (Date.now() - last > 40) { // let the page draw, and stop if asked
      onProgress?.((s + 1) / sims); await new Promise(r => setTimeout(r, 0)); last = Date.now();
      if (signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
    }
  }
  const dobs = Math.max(...obs.map(Math.abs));
  const p = (1 + devs.filter(d => d >= dobs).length) / (sims + 1);
  const above = obs.map((v, i) => v > hi[i]), below = obs.map((v, i) => v < lo[i]);
  return { n, W, H, radii, L_minus_r: obs, envelope_low: lo, envelope_high: hi, max_deviation: dobs, p_global: p, sims, seed,
    clustered_at: radii.filter((_, i) => above[i]), regular_at: radii.filter((_, i) => below[i]) };
}
