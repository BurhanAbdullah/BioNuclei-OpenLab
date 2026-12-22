// Gating and spatial statistics on the nuclei table. Pure functions: rows in, numbers out.
// Status: Experimental. Checked against SciPy on synthetic points (tests/test_phenotype_js.py).

export const CLASS_COLOURS = [[230, 159, 0], [86, 180, 233], [0, 158, 115], [204, 121, 167]]; // Okabe-Ito
// A column name as people read it: area_px becomes Area (px).
export const nice = k => k.replace(/_/g, ' ').replace(/\bpx\b/, '(px)').replace(/\bum2\b/, '(µm²)').replace(/\bum\b/, '(µm)').replace(/^./, c => c.toUpperCase());
export const median = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y), m = (v.length - 1) / 2; return v.length ? (v[Math.floor(m)] + v[Math.ceil(m)]) / 2 : null; };

const SKIP = /^(object_id|centroid_|bbox|touches_border|neighbour_ids|orientation)/;
// Columns that can be plotted: numbers that are present and not all the same.
export function numericColumns(rows) {
  if (!rows.length) return [];
  return Object.keys(rows[0]).filter(k => {
    if (SKIP.test(k)) return false;
    let min = Infinity, max = -Infinity, n = 0;
    for (const r of rows) { const v = r[k]; if (typeof v === 'number' && Number.isFinite(v)) { n++; if (v < min) min = v; if (v > max) max = v; } }
    return n > 1 && max > min;
  });
}

// Four classes from two thresholds. A value equal to a gate counts as high.
// 0 high X and high Y, 1 low X and high Y, 2 low X and low Y, 3 high X and low Y, -1 missing value.
export function classify(rows, { x, y, gateX, gateY }) {
  const classes = rows.map(r => {
    const a = r[x], b = r[y];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return -1;
    return b >= gateY ? (a >= gateX ? 0 : 1) : (a >= gateX ? 3 : 2);
  });
  const counts = [0, 0, 0, 0]; let used = 0;
  for (const c of classes) if (c >= 0) { counts[c]++; used++; }
  return { classes, counts, used, missing: rows.length - used, percent: counts.map(c => used ? 100 * c / used : 0) };
}

export function histogram(values, bins = 24) {
  const v = values.filter(Number.isFinite); if (!v.length) return { counts: [], min: 0, max: 0 };
  let min = Infinity, max = -Infinity; for (const a of v) { if (a < min) min = a; if (a > max) max = a; }
  const counts = new Array(bins).fill(0), w = (max - min) / bins || 1;
  for (const a of v) counts[Math.min(bins - 1, Math.floor((a - min) / w))]++;
  return { counts, min, max };
}

function random(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Pairs of points closer than a radius, found by sweeping along x.
export function pairsWithin(points, radius) {
  const order = points.map((_, i) => i).sort((a, b) => points[a].x - points[b].x), out = [];
  for (let i = 0; i < order.length; i++) {
    const a = points[order[i]];
    for (let j = i + 1; j < order.length; j++) {
      const b = points[order[j]]; if (b.x - a.x > radius) break;
      if ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 <= radius * radius) out.push(order[i] < order[j] ? [order[i], order[j]] : [order[j], order[i]]);
    }
  }
  return out;
}

// points: [{ x, y }] in one unit, area in that unit squared, classes: optional class per point.
export function spatialStats(points, { area, radius, classes = null, permutations = 500, seed = 1 }) {
  const n = points.length, nearest = new Array(n).fill(null), neighbours = new Array(n).fill(0);
  const order = points.map((_, i) => i).sort((a, b) => points[a].x - points[b].x);
  for (let i = 0; i < n; i++) {
    const a = points[order[i]]; let best = Infinity;
    for (const step of [1, -1]) for (let j = i + step; j >= 0 && j < n; j += step) {
      const b = points[order[j]], dx = Math.abs(b.x - a.x); if (dx >= best) break;
      best = Math.min(best, Math.hypot(dx, b.y - a.y));
    }
    if (Number.isFinite(best)) nearest[order[i]] = best;
  }
  const pairs = pairsWithin(points, radius); for (const [a, b] of pairs) { neighbours[a]++; neighbours[b]++; }
  const density = area > 0 ? n / area : null, near = nearest.filter(Number.isFinite);
  const meanNearest = near.length ? near.reduce((a, b) => a + b, 0) / near.length : null;
  const out = {
    n, density, radius, mean_nearest: meanNearest, median_nearest: median(near), median_neighbours: median(neighbours), isolated: neighbours.filter(k => !k).length,
    // Clark and Evans 1954, no edge correction: 1 random, below 1 clustered, above 1 evenly spaced.
    clark_evans: meanNearest != null && density ? meanNearest * 2 * Math.sqrt(density) : null,
    nearest, neighbours, pairs, mixing: null,
  };
  if (classes && pairs.length) {
    const names = [...new Set(classes.filter(c => c >= 0))].sort(), idx = classes.map(c => names.indexOf(c)), k = names.length;
    const count = lab => { const m = new Float64Array(k * k); for (const [a, b] of pairs) { const p = lab[a], q = lab[b]; if (p < 0 || q < 0) continue; m[Math.min(p, q) * k + Math.max(p, q)]++; } return m; };
    const seen = count(idx), sum = new Float64Array(k * k), rnd = random(seed), lab = idx.slice(), free = idx.map((c, i) => (c >= 0 ? i : -1)).filter(i => i >= 0);
    for (let p = 0; p < permutations; p++) {
      for (let i = free.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [lab[free[i]], lab[free[j]]] = [lab[free[j]], lab[free[i]]]; }
      const m = count(lab); for (let i = 0; i < m.length; i++) sum[i] += m[i];
    }
    out.mixing = [];
    for (let a = 0; a < k; a++) for (let b = a; b < k; b++) { const e = sum[a * k + b] / permutations; out.mixing.push({ a: names[a], b: names[b], observed: seen[a * k + b], expected: e, ratio: e > 0 ? seen[a * k + b] / e : null }); }
  }
  return out;
}
