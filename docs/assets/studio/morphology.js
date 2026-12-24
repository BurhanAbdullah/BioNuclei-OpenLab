// Object segmentation and shape measurements.
//
// Classical segmentation (no machine learning): Gaussian smoothing, Otsu
// threshold, holes filled, small objects removed, then optional splitting of
// touching objects by a watershed on the Euclidean distance transform.
//
// Measurements follow scikit-image regionprops conventions where one exists,
// and the reference tests check them against scikit-image.

import { label, otsu, cleanMask, watershed, regions } from './labels.js?v=069e3be880';
import { gaussianFilter, localMaxima } from './foci.js?v=0464e292fc';
import { SOFTWARE } from './stack.js?v=d332d25910';

// ---------- Euclidean distance transform (Felzenszwalb and Huttenlocher 2012) ----------

function edt1d(f, n) {
  const d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s;
    for (;;) {
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      if (s <= z[k]) { k--; if (k < 0) { k = 0; break; } } else break;
    }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
  return d;
}

// Distance from each foreground pixel to the nearest background pixel, as
// scipy.ndimage.distance_transform_edt. Pixels outside the image count as foreground.
export function distanceTransform(mask, w, h) {
  const INF = 1e20, g = new Float64Array(w * h);
  const col = new Float64Array(h), row = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) col[y] = mask[y * w + x] ? INF : 0;
    const d = edt1d(col, h);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) row[x] = g[y * w + x];
    const d = edt1d(row, w);
    for (let x = 0; x < w; x++) out[y * w + x] = mask[y * w + x] ? Math.sqrt(d[x]) : 0;
  }
  return out;
}

// Split objects in a label image by a watershed on the distance transform,
// seeded at distance maxima at least minDistance apart.
export function splitTouching(labels, w, h, minDistance = 5) {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = labels[i] ? 1 : 0;
  const dt = distanceTransform(mask, w, h);
  // A small blur stops jagged edges from making several seeds in one round object.
  const sm = gaussianFilter(dt, w, h, 1);
  for (let i = 0; i < sm.length; i++) if (!mask[i]) sm[i] = 0;
  const seeds = localMaxima(sm, w, h, 0.5, minDistance);
  const markers = new Int32Array(w * h);
  seeds.forEach((p, k) => { markers[p.y * w + p.x] = k + 1; });
  // Objects with no seed keep one marker at their deepest pixel so nothing is lost.
  const seeded = new Set(seeds.map(p => labels[p.y * w + p.x]));
  let next = seeds.length;
  for (const r of regions(labels, w, maxLabel(labels))) {
    if (!r.area || seeded.has(r.id)) continue;
    let best = -1, bi = -1;
    for (let y = r.bbox[1]; y <= r.bbox[3]; y++) for (let x = r.bbox[0]; x <= r.bbox[2]; x++) { const i = y * w + x; if (labels[i] === r.id && dt[i] > best) { best = dt[i]; bi = i; } }
    markers[bi] = ++next;
  }
  const neg = new Float64Array(w * h); for (let i = 0; i < neg.length; i++) neg[i] = -sm[i];
  const out = watershed(neg, markers, mask, w, h);
  return relabel(out);
}

// Largest label without spreading the array (spreading millions of values overflows the stack).
export function maxLabel(labels) { let m = 0; for (let i = 0; i < labels.length; i++) if (labels[i] > m) m = labels[i]; return m; }

// Consecutive labels 1..n in raster order of first appearance.
export function relabel(labels) {
  const map = new Map(), out = new Int32Array(labels.length);
  for (let i = 0; i < labels.length; i++) { const l = labels[i]; if (!l) continue; if (!map.has(l)) map.set(l, map.size + 1); out[i] = map.get(l); }
  return { labels: out, count: map.size };
}

export function segmentClassical(plane, w, h, { smooth = 1, threshold = 'otsu', minArea = 50, split = true, minDistance = 6, excludeBorder = false } = {}) {
  const s = smooth > 0 ? gaussianFilter(plane, w, h, smooth) : Float64Array.from(plane);
  const t = threshold === 'otsu' ? otsu(s) : +threshold;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = s[i] > t ? 1 : 0;
  let { labels, count } = label(mask, w, h);
  ({ labels, count } = cleanMask(labels, w, h, count, minArea));
  if (split && count) ({ labels, count } = splitTouching(labels, w, h, minDistance));
  // After splitting, drop fragments with a label-preserving filter. cleanMask would re-label
  // the binary mask and merge the objects that were just separated.
  if (split && count) ({ labels, count } = dropSmall(labels, Math.max(1, Math.floor(minArea / 2))));
  if (excludeBorder) ({ labels, count } = removeBorder(labels, w, h));
  return { labels, count, parameters: { method: 'classical', model: 'none (not machine learning)', smoothing_sigma_px: smooth, threshold: threshold === 'otsu' ? `otsu (${+t.toFixed(4)})` : t, min_area_px: minArea, split_touching: split, min_seed_distance_px: split ? minDistance : null, exclude_border: excludeBorder }, software: SOFTWARE };
}

export function dropSmall(labels, minArea) {
  const sizes = new Map();
  for (const l of labels) if (l) sizes.set(l, (sizes.get(l) || 0) + 1);
  const out = new Int32Array(labels.length);
  for (let i = 0; i < labels.length; i++) out[i] = labels[i] && sizes.get(labels[i]) >= minArea ? labels[i] : 0;
  return relabel(out);
}

export function removeBorder(labels, w, h) {
  const edge = new Set();
  for (let x = 0; x < w; x++) { edge.add(labels[x]); edge.add(labels[(h - 1) * w + x]); }
  for (let y = 0; y < h; y++) { edge.add(labels[y * w]); edge.add(labels[y * w + w - 1]); }
  const out = new Int32Array(labels.length);
  for (let i = 0; i < labels.length; i++) out[i] = edge.has(labels[i]) ? 0 : labels[i];
  return relabel(out);
}

// ---------- measurements ----------

// Perimeter as skimage.measure.perimeter(neighborhood=4): boundary pixels
// weighted by their local configuration.
export function perimeterOf(mask, w, h, bbox) {
  const [x0, y0, x1, y1] = bbox, W = x1 - x0 + 3, H = y1 - y0 + 3;
  const m = new Uint8Array(W * H);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[(y - y0 + 1) * W + (x - x0 + 1)] = mask(y * w + x) ? 1 : 0;
  const b = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (m[i] && !(m[i - 1] && m[i + 1] && m[i - W] && m[i + W])) b[i] = 1;
  }
  const weight = { 5: 1, 7: 1, 15: 1, 17: 1, 25: 1, 27: 1, 21: Math.SQRT2, 33: Math.SQRT2, 13: (1 + Math.SQRT2) / 2, 23: (1 + Math.SQRT2) / 2 };
  let p = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (!b[i]) continue;
    const v = b[i - W - 1] * 10 + b[i - W] * 2 + b[i - W + 1] * 10 + b[i - 1] * 2 + 1 + b[i + 1] * 2 + b[i + W - 1] * 10 + b[i + W] * 2 + b[i + W + 1] * 10;
    p += weight[v] || 0;
  }
  return p;
}

function convexHull(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop(); lower.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop(); upper.push(p); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function polygonPerimeter(poly) { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += Math.hypot(b[0] - a[0], b[1] - a[1]); } return s; }

// Pixel count of the convex hull, as skimage.morphology.convex_hull_image: the hull of
// the pixel edge midpoints, then every pixel whose centre lies inside it or on its edge.
function convexArea(hull, bbox) {
  const [x0, y0, x1, y1] = bbox; let n = 0;
  const inside = (px, py) => { for (let i = 0; i < hull.length; i++) { const a = hull[i], b = hull[(i + 1) % hull.length]; if ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]) < -1e-9) return false; } return true; };
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inside(x, y)) n++;
  return n;
}

export const SHAPE_DEFINITIONS = {
  area: 'Pixel count (µm² with calibration)',
  perimeter: 'Boundary length as skimage.measure.perimeter with 4-connectivity',
  equivalent_diameter: 'Diameter of a circle with the same area',
};
Object.assign(SHAPE_DEFINITIONS, {
  major_axis_length: 'Length of the major axis of the ellipse with the same second moments (4 x sqrt of the larger eigenvalue)',
  minor_axis_length: 'Length of the minor axis of that ellipse',
  aspect_ratio: 'Major axis length divided by minor axis length. 1 is round.',
  eccentricity: 'Eccentricity of that ellipse. 0 is a circle, near 1 a line.',
  orientation_deg: 'Angle of the major axis from the image x axis, counter-clockwise with y pointing up, -90 to 90 degrees',
  circularity: '4 pi area / perimeter². 1 for a perfect circle, lower for irregular outlines.',
  compactness: 'perimeter² / (4 pi area), the inverse of circularity',
  solidity: 'Area divided by convex hull area. Below 1 when the outline has concavities.',
  extent: 'Area divided by bounding box area',
  shape_irregularity: 'Perimeter divided by convex hull perimeter, minus 1. 0 for a convex outline, larger for wavy or lobed outlines.',
  touching_neighbours: 'Number of other objects sharing a boundary (8-connected)',
  nearest_neighbour_distance: 'Distance between centroids to the closest other object',
});

export function measureObjects(labels, count, w, h, { planes = [], channelNames = [], calibration = null } = {}) {
  const regs = regions(labels, w, count);
  const px = calibration?.x || null, py = calibration?.y || px;
  const acc = regs.map(() => ({ mu20: 0, mu02: 0, mu11: 0, corners: [], neighbours: new Set(), sums: planes.map(() => ({ s: 0, s2: 0, max: -Infinity })) }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = labels[i]; if (!l) continue;
    const r = regs[l - 1], a = acc[l - 1], dx = x - r.cx, dy = y - r.cy;
    a.mu20 += dx * dx; a.mu02 += dy * dy; a.mu11 += dx * dy;
    const bd = x === 0 || y === 0 || x === w - 1 || y === h - 1 || labels[i - 1] !== l || labels[i + 1] !== l || labels[i - w] !== l || labels[i + w] !== l;
    if (bd) a.corners.push([x - 0.5, y], [x + 0.5, y], [x, y - 0.5], [x, y + 0.5]); // edge midpoints, as skimage
    for (let dy2 = -1; dy2 <= 1; dy2++) for (let dx2 = -1; dx2 <= 1; dx2++) {
      const xx = x + dx2, yy = y + dy2; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const o = labels[yy * w + xx]; if (o && o !== l) a.neighbours.add(o);
    }
    planes.forEach((p, c) => { const v = p[i], t = a.sums[c]; t.s += v; t.s2 += v * v; if (v > t.max) t.max = v; });
  }
  const rows = regs.map((r, k) => {
    const a = acc[k], n = r.area;
    if (!n) return null;
    const c20 = a.mu20 / n, c02 = a.mu02 / n, c11 = a.mu11 / n;
    const t = Math.sqrt(((c20 - c02) / 2) ** 2 + c11 * c11), l1 = (c20 + c02) / 2 + t, l2 = Math.max(0, (c20 + c02) / 2 - t);
    const major = 4 * Math.sqrt(l1), minor = 4 * Math.sqrt(l2);
    const perim = perimeterOf(i => labels[i] === r.id, w, h, r.bbox);
    const hull = convexHull(a.corners), hullArea = convexArea(hull, r.bbox), hullPerim = polygonPerimeter(hull);
    // Image y points down. Report the angle with y pointing up, counter-clockwise from +x.
    const theta = 0.5 * Math.atan2(-2 * c11, c20 - c02) * 180 / Math.PI;
    const row = {
      object_id: r.id, centroid_x: +r.cx.toFixed(3), centroid_y: +r.cy.toFixed(3),
      centroid_x_um: px ? +(r.cx * px).toFixed(4) : null, centroid_y_um: px ? +(r.cy * py).toFixed(4) : null,
      bbox_x0: r.bbox[0], bbox_y0: r.bbox[1], bbox_x1: r.bbox[2], bbox_y1: r.bbox[3],
      area_px: n, area_um2: px ? +(n * px * py).toFixed(5) : null,
      perimeter_px: +perim.toFixed(4), perimeter_um: px ? +(perim * px).toFixed(4) : null,
      equivalent_diameter_px: +(2 * Math.sqrt(n / Math.PI)).toFixed(4),
      equivalent_diameter_um: px ? +(2 * Math.sqrt(n * px * py / Math.PI)).toFixed(4) : null,
      major_axis_length_px: +major.toFixed(4), minor_axis_length_px: +minor.toFixed(4),
      aspect_ratio: minor > 0 ? +(major / minor).toFixed(4) : null,
      eccentricity: l1 > 0 ? +Math.sqrt(1 - l2 / l1).toFixed(5) : 0,
      orientation_deg: +theta.toFixed(3),
      circularity: perim > 0 ? +(4 * Math.PI * n / perim ** 2).toFixed(5) : null,
      compactness: n > 0 ? +(perim ** 2 / (4 * Math.PI * n)).toFixed(5) : null,
      convex_area_px: hullArea, solidity: hullArea ? +(n / hullArea).toFixed(5) : null,
      extent: +(n / ((r.bbox[2] - r.bbox[0] + 1) * (r.bbox[3] - r.bbox[1] + 1))).toFixed(5),
      shape_irregularity: hullPerim > 0 ? +(perim / hullPerim - 1).toFixed(5) : null,
      touches_border: r.bbox[0] === 0 || r.bbox[1] === 0 || r.bbox[2] === w - 1 || r.bbox[3] === h - 1,
      touching_neighbours: a.neighbours.size, neighbour_ids: [...a.neighbours].sort((p, q) => p - q).join(' '),
    };
    planes.forEach((p, c) => {
      const t = a.sums[c], key = (channelNames[c] || `c${c + 1}`).replace(/\W+/g, '_');
      row[`mean_${key}`] = t.s / n; row[`integrated_${key}`] = t.s; row[`max_${key}`] = t.max;
      row[`std_${key}`] = Math.sqrt(Math.max(0, t.s2 / n - (t.s / n) ** 2));
    });
    return row;
  }).filter(Boolean);
  for (const r of rows) {
    let best = Infinity;
    for (const o of rows) if (o !== r) best = Math.min(best, Math.hypot(o.centroid_x - r.centroid_x, o.centroid_y - r.centroid_y));
    r.nearest_neighbour_distance_px = Number.isFinite(best) ? +best.toFixed(3) : null;
    r.nearest_neighbour_distance_um = Number.isFinite(best) && px ? +(best * px).toFixed(4) : null;
  }
  return rows;
}

// ---------- manual correction ----------

export function deleteObject(labels, id) {
  const out = Int32Array.from(labels);
  for (let i = 0; i < out.length; i++) if (out[i] === id) out[i] = 0;
  return relabel(out);
}

export function mergeObjects(labels, a, b) {
  const out = Int32Array.from(labels);
  for (let i = 0; i < out.length; i++) if (out[i] === b) out[i] = a;
  return relabel(out);
}

export function splitObject(labels, w, h, id, minDistance = 4) {
  const one = new Int32Array(labels.length);
  for (let i = 0; i < one.length; i++) one[i] = labels[i] === id ? 1 : 0;
  const parts = splitTouching(one, w, h, minDistance);
  if (parts.count < 2) return null;
  const out = Int32Array.from(labels), base = maxLabel(labels);
  for (let i = 0; i < out.length; i++) if (parts.labels[i] > 1) out[i] = base + parts.labels[i];
  return relabel(out);
}

// ---------- 3-D objects ----------

// 26-connected components of a binary volume (array of Z planes).
export function label3d(vol, w, h) {
  const d = vol.length, n = w * h, out = Array.from({ length: d }, () => new Int32Array(n));
  let count = 0; const stack = [];
  for (let z = 0; z < d; z++) for (let i = 0; i < n; i++) {
    if (!vol[z][i] || out[z][i]) continue;
    out[z][i] = ++count; stack.push(z, i);
    while (stack.length) {
      const ii = stack.pop(), zz = stack.pop(), x = ii % w, y = (ii - x) / w;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qz = zz + dz, qy = y + dy, qx = x + dx;
        if (qz < 0 || qz >= d || qy < 0 || qy >= h || qx < 0 || qx >= w) continue;
        const j = qy * w + qx;
        if (vol[qz][j] && !out[qz][j]) { out[qz][j] = count; stack.push(qz, j); }
      }
    }
  }
  return { labels: out, count };
}

export function segment3d(vol, w, h, { smooth = 1, minVolume = 100 } = {}) {
  const sm = vol.map(p => gaussianFilter(p, w, h, smooth));
  const flat = new Float64Array(sm.length * w * h); sm.forEach((p, z) => flat.set(p, z * w * h));
  const t = otsu(flat);
  const mask = sm.map(p => Uint8Array.from(p, v => v > t ? 1 : 0));
  const { labels, count } = label3d(mask, w, h);
  const sizes = new Int32Array(count + 1); labels.forEach(p => p.forEach(l => { if (l) sizes[l]++; }));
  const map = new Int32Array(count + 1); let next = 0;
  for (let l = 1; l <= count; l++) if (sizes[l] >= minVolume) map[l] = ++next;
  return { labels: labels.map(p => p.map(l => map[l])), count: next, parameters: { method: 'classical 3-D', model: 'none (not machine learning)', smoothing_sigma_px: smooth, threshold: `otsu over the volume (${+t.toFixed(4)})`, connectivity: 26, min_volume_voxels: minVolume }, software: SOFTWARE };
}

// Volume, surface and shape of 3-D objects. Surface area counts exposed voxel
// faces, which overestimates a smooth surface (about 1.5 x for a sphere), so
// sphericity from it is biased low. Both are reported with that caution.
export function measureObjects3d(labels, count, w, h, calibration = null) {
  const d = labels.length, sx = calibration?.x || 1, sy = calibration?.y || sx, sz = calibration?.z || 1;
  const hasCal = !!(calibration?.x && calibration?.z);
  const st = Array.from({ length: count + 1 }, () => ({ n: 0, fx: 0, fy: 0, fz: 0, cx: 0, cy: 0, cz: 0 }));
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l = labels[z][y * w + x]; if (!l) continue;
    const s = st[l]; s.n++; s.cx += x; s.cy += y; s.cz += z;
    const at = (xx, yy, zz) => (xx < 0 || yy < 0 || zz < 0 || xx >= w || yy >= h || zz >= d) ? 0 : labels[zz][yy * w + xx];
    if (at(x - 1, y, z) !== l) s.fx++; if (at(x + 1, y, z) !== l) s.fx++;
    if (at(x, y - 1, z) !== l) s.fy++; if (at(x, y + 1, z) !== l) s.fy++;
    if (at(x, y, z - 1) !== l) s.fz++; if (at(x, y, z + 1) !== l) s.fz++;
  }
  return st.slice(1).map((s, k) => {
    if (!s.n) return null;
    const V = s.n * sx * sy * sz, A = s.fx * sy * sz + s.fy * sx * sz + s.fz * sx * sy;
    return {
      object_id: k + 1, centroid_x: +(s.cx / s.n).toFixed(3), centroid_y: +(s.cy / s.n).toFixed(3), centroid_z: +(s.cz / s.n).toFixed(3),
      volume_voxels: s.n, volume_um3: hasCal ? +V.toFixed(4) : null,
      surface_area_faces_um2: hasCal ? +A.toFixed(4) : null,
      equivalent_sphere_diameter_um: hasCal ? +Math.cbrt(6 * V / Math.PI).toFixed(4) : null,
      sphericity_from_faces: hasCal ? +(Math.PI ** (1 / 3) * (6 * V) ** (2 / 3) / A).toFixed(4) : null,
    };
  }).filter(Boolean);
}
