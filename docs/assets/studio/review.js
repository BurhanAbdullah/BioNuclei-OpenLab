// Segmentation review queue: which outlined nuclei most need a person's look, and why.
//
// Classical outlining gives no model probability, so confidence comes from independent checks of each
// outline: shape (possibly two nuclei merged, a fragment, an irregular outline), position (cut by the image
// edge) and the image itself (a weak boundary: little intensity contrast across the outline). Every cut-off
// is a convention chosen for this tool and is returned with the result; none is a validated standard.

export const REVIEW_CUTOFFS = {
  merged_solidity_below: 0.9, merged_area_above_median_x: 1.4, merged_area_alone_above_median_x: 1.8,
  fragment_area_below_median_x: 0.35, irregular_circularity_below: 0.6, weak_edge_contrast_below: 0.35,
};

export const FLAG_TEXT = {
  merged: 'may be two or more nuclei merged (much larger than typical, or large and not convex)',
  fragment: 'may be a fragment or debris (much smaller than typical)',
  border: 'is cut by the image edge, so its size and shape are incomplete',
  irregular: 'has an irregular outline',
  weak_edge: 'has a weak boundary (little contrast across its outline)',
};

const median = v => { const s = [...v].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

// Edge contrast per nucleus: (mean just inside the outline − mean just outside, in background) divided by
// (mean of the interior − mean just outside). About 1 for a sharp edge, near 0 for a blurred or faint one.
// Nuclei with no background next to them (fully surrounded by other nuclei) get null.
export function edgeContrast(labels, plane, w, h) {
  const acc = new Map(), get = l => { let a = acc.get(l); if (!a) acc.set(l, a = { inS: 0, inN: 0, outS: 0, outN: 0, coreS: 0, coreN: 0 }); return a; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = labels[i], v = plane[i];
    const nb = [x > 0 ? labels[i - 1] : l, x < w - 1 ? labels[i + 1] : l, y > 0 ? labels[i - w] : l, y < h - 1 ? labels[i + w] : l];
    if (l) {
      const a = get(l);
      if (nb.every(n => n === l)) { a.coreS += v; a.coreN++; } else { a.inS += v; a.inN++; }
    } else {
      for (const n of new Set(nb)) if (n) { const a = get(n); a.outS += v; a.outN++; }
    }
  }
  const out = new Map();
  for (const [l, a] of acc) {
    if (!a.outN || !a.inN) { out.set(l, null); continue; }
    const inside = a.inS / a.inN, outside = a.outS / a.outN, core = a.coreN ? a.coreS / a.coreN : inside;
    out.set(l, core - outside > 0 ? (inside - outside) / (core - outside) : 0);
  }
  return out;
}

// rows: measureObjects() rows; labels/plane: the outlines and the channel they were drawn on.
export function reviewQueue(rows, labels, plane, w, h, { cutoffs = REVIEW_CUTOFFS } = {}) {
  const c = cutoffs, area = median(rows.map(r => r.area_px)) || 1, edge = plane ? edgeContrast(labels, plane, w, h) : new Map();
  const items = [];
  for (const r of rows) {
    const flags = [];
    // Two overlapping nuclei can be fairly convex (pixelated discs only reach solidity about 0.96), so being about
    // twice the typical area is a sign on its own.
    if ((r.solidity != null && r.solidity < c.merged_solidity_below && r.area_px > c.merged_area_above_median_x * area) || r.area_px > c.merged_area_alone_above_median_x * area) flags.push({ kind: 'merged', value: r.area_px / area });
    if (r.area_px < c.fragment_area_below_median_x * area) flags.push({ kind: 'fragment', value: r.area_px / area });
    if (r.touches_border) flags.push({ kind: 'border', value: 1 });
    if (r.circularity != null && r.circularity < c.irregular_circularity_below && !flags.some(f => f.kind === 'merged')) flags.push({ kind: 'irregular', value: r.circularity });
    const e = edge.get(r.object_id);
    if (e != null && e < c.weak_edge_contrast_below) flags.push({ kind: 'weak_edge', value: e });
    if (flags.length) items.push({ object_id: r.object_id, x: r.centroid_x, y: r.centroid_y, area_px: r.area_px, edge_contrast: e ?? null, flags, why: flags.map(f => FLAG_TEXT[f.kind]) });
  }
  // Most flags first; among equals, merged and fragments (which change counts) before the others.
  const weight = { merged: 3, fragment: 3, weak_edge: 2, irregular: 1, border: 1 };
  items.sort((a, b) => b.flags.reduce((s, f) => s + weight[f.kind], 0) - a.flags.reduce((s, f) => s + weight[f.kind], 0) || a.object_id - b.object_id);
  const counts = Object.fromEntries(Object.keys(FLAG_TEXT).map(k => [k, items.filter(i => i.flags.some(f => f.kind === k)).length]));
  return { items, counts, nuclei: rows.length, median_area_px: area, cutoffs: c };
}

export function stats(rows, flagged) {
  const a = rows.map(r => r.area_px);
  return { nuclei: rows.length, median_area_px: median(a), mean_area_px: a.length ? a.reduce((s, v) => s + v, 0) / a.length : null, flagged };
}
