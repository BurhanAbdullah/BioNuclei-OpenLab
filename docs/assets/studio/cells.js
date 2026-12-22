// The cell around each nucleus, as secondary and tertiary objects in CellProfiler: grow every nucleus by a set
// distance without letting neighbours overlap, and measure the ring. Pure functions. Status: Tested.

import { distanceTransform } from './morphology.js?v=ca087d5b5f';

// Each background pixel within `distance` of a nucleus gets the label of the nearest nucleus.
export function expandLabels(labels, w, h, distance) {
  const n = w * h, out = Int32Array.from(labels), R = Math.ceil(distance), free = new Uint8Array(n); for (let i = 0; i < n; i++) free[i] = labels[i] ? 0 : 1;
  const d = distanceTransform(free, w, h), off = []; for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const q = x * x + y * y; if (q && q <= distance * distance) off.push([x, y, q]); } off.sort((a, b) => a[2] - b[2]);
  for (let i = 0; i < n; i++) if (free[i] && d[i] <= distance) { const x = i % w, y = (i - x) / w; for (const [a, b] of off) { const u = x + a, v = y + b; if (u >= 0 && v >= 0 && u < w && v < h && labels[v * w + u]) { out[i] = labels[v * w + u]; break; } } }
  return out;
}

// The ring: from `gap` to `gap + width` pixels outside the nucleus. The gap keeps blur of the nucleus out of it.
export function ringLabels(labels, w, h, { width = 5, gap = 1 } = {}) {
  const outer = expandLabels(labels, w, h, width + gap), inner = gap > 0 ? expandLabels(labels, w, h, gap) : labels; for (let i = 0; i < outer.length; i++) if (inner[i]) outer[i] = 0; return outer;
}

// Adds ring_area_px, and for each channel ring_mean_* and nucleus_over_ring_*, to the rows of the nuclei table.
export function addRing(rows, labels, w, h, planes, names, options) {
  const ring = ringLabels(labels, w, h, options), top = rows.reduce((m, r) => Math.max(m, r.object_id), 0), area = new Float64Array(top + 1), sum = planes.map(() => new Float64Array(top + 1)); for (let i = 0; i < ring.length; i++) { const l = ring[i]; if (!l || l > top) continue; area[l]++; planes.forEach((p, c) => { sum[c][l] += p[i]; }); }
  for (const r of rows) { const a = area[r.object_id]; r.ring_area_px = a; names.forEach((k, c) => { const key = (k || `c${c + 1}`).replace(/\W+/g, '_'), m = a ? sum[c][r.object_id] / a : null; r[`ring_mean_${key}`] = m; r[`nucleus_over_ring_${key}`] = m ? r[`mean_${key}`] / m : null; }); }
  return ring;
}
