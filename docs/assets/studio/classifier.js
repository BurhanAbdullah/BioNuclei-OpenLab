// Pixel classifier: paint a few pixels of each class, learn, and label the rest (the idea of ilastik and
// Trainable Weka Segmentation). A random forest on smoothed, edge and texture features, all in this tab.
// Status: Experimental. Compared with scikit-learn on synthetic images.

import { gaussianFilter } from './foci.js?v=f6296a4d71';

export const FEATURE_SIGMAS = [0.7, 1.6, 3.5];
// Per pixel: the value, and at each scale the Gaussian, gradient size, Laplacian (difference of Gaussians),
// the two eigenvalues of the Hessian, and the local standard deviation (grain). Float32, one array per feature.
export function features(plane, w, h, sigmas = FEATURE_SIGMAS) {
  const out = [Float32Array.from(plane)], names = ['value']; let mean = 0; for (const v of plane) mean += v; mean /= plane.length; const sq = Float64Array.from(plane, v => (v - mean) ** 2);
  for (const s of sigmas) {
    const g = gaussianFilter(plane, w, h, s), g2 = gaussianFilter(plane, w, h, s * 1.6), n = w * h, m1 = gaussianFilter(plane, w, h, s * 2), m2 = gaussianFilter(sq, w, h, s * 2), S = Float32Array.from(m1, (m, i) => Math.sqrt(Math.max(0, m2[i] - (m - mean) ** 2))), G = Float32Array.from(g), E = new Float32Array(n), L = new Float32Array(n), H1 = new Float32Array(n), H2 = new Float32Array(n);
    for (let y = 0; y < h; y++) { const u = Math.max(0, y - 1) * w, d = Math.min(h - 1, y + 1) * w, c = y * w; for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - 1), r = Math.min(w - 1, x + 1), i = c + x, gx = (g[c + r] - g[c + l]) / 2, gy = (g[d + x] - g[u + x]) / 2, xx = g[c + r] - 2 * g[i] + g[c + l], yy = g[d + x] - 2 * g[i] + g[u + x], xy = (g[d + r] - g[d + l] - g[u + r] + g[u + l]) / 4, t = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
      E[i] = Math.hypot(gx, gy); L[i] = g[i] - g2[i]; H1[i] = (xx + yy) / 2 + t; H2[i] = (xx + yy) / 2 - t; } }
    out.push(G, E, L, H1, H2, S); names.push(...['smooth', 'edge', 'blob', 'ridge', 'valley', 'grain'].map(k => `${k} ${s}`));
  }
  return { columns: out, names };
}

const rng = seed => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

// columns: feature arrays. rows: pixel indices used for training, y: their classes 0..k-1.
// Trees see a bootstrap sample and the square root of the features at each split, and stop at pure leaves.
export function trainForest(columns, rows, y, classes, { trees = 40, maxDepth = 14, minLeaf = 2, seed = 7 } = {}) {
  const r = rng(seed), F = columns.length, tryN = Math.max(1, Math.round(Math.sqrt(F))), n = rows.length, weight = new Float64Array(classes), count = new Float64Array(classes); for (const c of y) count[c]++; for (let c = 0; c < classes; c++) weight[c] = count[c] ? n / (classes * count[c]) : 0; // a class painted less is not outvoted
  const forest = [], votes = new Float64Array(n * classes), seen = new Uint16Array(n), importance = new Float64Array(F);
  for (let t = 0; t < trees; t++) {
    const bag = new Int32Array(n), inBag = new Uint8Array(n); for (let i = 0; i < n; i++) { bag[i] = Math.floor(r() * n); inBag[bag[i]] = 1; }
    const f = [], th = [], L = [], R = [], P = [];
    const leaf = (k, s) => { f[k] = -1; th[k] = 0; L[k] = R[k] = 0; const p = new Float64Array(classes); let m = 0; for (const i of s) { p[y[i]] += weight[y[i]]; m += weight[y[i]]; } P[k] = p.map(v => v / m); };
    const stack = [[0, bag, 0]]; let next = 1;
    while (stack.length) {
      const [k, s, depth] = stack.pop(), tot = new Float64Array(classes); let W = 0; for (const i of s) { tot[y[i]] += weight[y[i]]; W += weight[y[i]]; }
      const g0 = tot.reduce((a, v) => a + v * v, 0) / W; if (depth >= maxDepth || s.length < 2 * minLeaf || g0 > W - 1e-9) { leaf(k, s); continue; }
      let best = 0, bf = -1, bt = 0; const tried = new Set(); while (tried.size < tryN) tried.add(Math.floor(r() * F));
      for (const q of tried) {
        const c = columns[q], o = Array.from(s).sort((a, b) => c[rows[a]] - c[rows[b]]), left = new Float64Array(classes); let wl = 0;
        for (let i = 0; i < o.length - 1; i++) { const cl = y[o[i]]; left[cl] += weight[cl]; wl += weight[cl]; const a = c[rows[o[i]]], b = c[rows[o[i + 1]]]; if (a === b || i + 1 < minLeaf || o.length - i - 1 < minLeaf) continue; let x = 0, z = 0; for (let j = 0; j < classes; j++) { x += left[j] ** 2; z += (tot[j] - left[j]) ** 2; } const gain = x / wl + z / (W - wl) - g0; if (gain > best + 1e-12) { best = gain; bf = q; bt = (a + b) / 2; } }
      }
      if (bf < 0) { leaf(k, s); continue; }
      importance[bf] += best; const a = [], b = []; for (const i of s) (columns[bf][rows[i]] <= bt ? a : b).push(i); if (!a.length || !b.length) { leaf(k, s); continue; }
      f[k] = bf; th[k] = bt; L[k] = next++; R[k] = next++; P[k] = null; stack.push([L[k], a, depth + 1], [R[k], b, depth + 1]);
    }
    const tree = { f: Int32Array.from(f), th: Float64Array.from(th), L: Int32Array.from(L), R: Int32Array.from(R), P }; forest.push(tree);
    for (let i = 0; i < n; i++) if (!inBag[i]) { let k = 0; while (tree.f[k] >= 0) k = columns[tree.f[k]][rows[i]] <= tree.th[k] ? tree.L[k] : tree.R[k]; seen[i]++; for (let c = 0; c < classes; c++) votes[i * classes + c] += tree.P[k][c]; }
  }
  // Out-of-bag error: each painted pixel judged only by trees that did not learn from it. Neighbouring pixels
  // are alike, so it is optimistic. It says the examples are separable, not that the result is right.
  let wrong = 0, judged = 0; for (let i = 0; i < n; i++) if (seen[i]) { judged++; let b = 0; for (let c = 1; c < classes; c++) if (votes[i * classes + c] > votes[i * classes + b]) b = c; if (b !== y[i]) wrong++; }
  const s = importance.reduce((a, v) => a + v, 0) || 1; return { trees: forest, classes, oob_error: judged ? wrong / judged : null, importance: Array.from(importance, v => v / s), painted: Array.from(count) };
}

// The probability of each class for every pixel, one Float32Array per class.
export function predictForest(model, columns) {
  const n = columns[0].length, out = Array.from({ length: model.classes }, () => new Float32Array(n)), k1 = 1 / model.trees.length;
  for (const t of model.trees) for (let i = 0; i < n; i++) { let k = 0; while (t.f[k] >= 0) k = columns[t.f[k]][i] <= t.th[k] ? t.L[k] : t.R[k]; const p = t.P[k]; for (let c = 0; c < model.classes; c++) out[c][i] += p[c] * k1; }
  return out;
}

// One call for the worker. marks: Uint8Array, 0 is not painted, 1..k are the classes. Uses at most maxPixels marks, spread evenly.
export function classifyPixels(plane, w, h, marks, classes, { maxPixels = 4000, ...options } = {}) {
  const all = []; for (let i = 0; i < marks.length; i++) if (marks[i]) all.push(i); const by = Array.from({ length: classes }, (_, c) => all.filter(i => marks[i] === c + 1)); if (by.some(b => b.length < 5)) throw new Error('Paint at least 5 pixels of each class.');
  const cap = Math.floor(maxPixels / classes), rows = by.flatMap(b => b.length <= cap ? b : Array.from({ length: cap }, (_, i) => b[Math.floor(i * b.length / cap)])), { columns, names } = features(plane, w, h), model = trainForest(columns, rows, rows.map(i => marks[i] - 1), classes, options), probability = predictForest(model, columns);
  const order = model.importance.map((v, i) => [names[i], v]).sort((a, b) => b[1] - a[1]).slice(0, 5); return { probability, oob_error: model.oob_error, painted: model.painted, used: rows.length, trees: model.trees.length, top_features: order };
}
