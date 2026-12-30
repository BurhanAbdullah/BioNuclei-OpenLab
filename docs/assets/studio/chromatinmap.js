// ChromatinMap: multi-scale chromatin organisation profiling inside segmented nuclei.
//
// For each nucleus and each spatial scale s (pixels), three image-derived measurements:
//   - GLCM texture (contrast, homogeneity, entropy, correlation) at pixel distance s;
//   - band-pass texture energy: the standard deviation of a difference of Gaussians, G(s/2) - G(s), over the
//     nucleus, divided by the nucleus mean intensity. It says how much of the intensity variation sits in
//     structures about s pixels across;
//   - local heterogeneity: the mean local coefficient of variation in a Gaussian window of width s.
// Every Gaussian is a normalised convolution inside the nuclei, G(I·M) / G(M) with M the nucleus mask
// (Knutsson and Westin 1993), so the dark background and the nucleus outline never count as texture: a
// uniform nucleus has zero texture at every scale. A scale above the nucleus's inner radius (the largest
// distance from its edge) is not measured.
// Together they form a multi-scale feature vector per nucleus, and two kinds of map show where they come from.
//
// These are properties of the image: they depend on the stain, the optics, the noise and the segmentation.
// They are not measurements of chromatin compaction or epigenetic state, which need biological validation.

import { gaussianFilter } from './foci.js?v=0464e292fc';
import { distanceTransform } from './morphology.js?v=ad3f06b0dc';
import { glcmFeatures, quantise } from './chromatin.js?v=c1f46f7086';

export const DEFAULT_SCALES = [1, 2, 4, 8];

export const MAP_DEFINITIONS = {
  glcm: 'Grey-level co-occurrence texture at pixel distance s (the four directions averaged, 32 levels between the nucleus 1st and 99th percentile), as skimage graycomatrix with distances [s].',
  band_energy: 'Standard deviation of G(s/2) − G(s) (a difference of Gaussians, σ in pixels) over the nucleus, divided by the nucleus mean intensity. Structures about s pixels across contribute most. Each Gaussian is a normalised convolution inside the nuclei, G(I·M)/G(M), so the background and the outline do not count as texture. Not measured when s is above the nucleus inner radius.',
  local_cv: 'Local coefficient of variation in a Gaussian window of σ = s, inside the nuclei: √(G(I²) − G(I)²) / G(I) with the same normalised convolution, averaged over the nucleus.',
  dominant_scale: 'The scale with the largest band-pass texture energy for this nucleus.',
};

const pct = (sorted, p) => { const k = p * (sorted.length - 1), a = Math.floor(k), b = Math.ceil(k); return sorted[a] + (sorted[b] - sorted[a]) * (k - a); };

// One full-image filter set per scale, shared by every nucleus. G is the normalised convolution inside the
// nuclei: G(I·M) / G(M), zero outside them.
function filters(plane, labels, w, h, scales) {
  const M = new Float32Array(w * h), f = new Float32Array(w * h), sq = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) if (labels[i] > 0) { M[i] = 1; f[i] = plane[i]; sq[i] = plane[i] * plane[i]; }
  const G = (a, s) => { const num = gaussianFilter(a, w, h, s), den = gaussianFilter(M, w, h, s); for (let i = 0; i < num.length; i++) num[i] = M[i] && den[i] > 1e-6 ? num[i] / den[i] : 0; return num; };
  const out = new Map();
  for (const s of scales) {
    const fine = G(f, s / 2), coarse = G(f, s);
    const m = coarse, m2 = G(sq, s);
    const dog = new Float32Array(w * h), cv = new Float32Array(w * h);
    for (let i = 0; i < dog.length; i++) {
      dog[i] = fine[i] - coarse[i];
      const v = Math.max(m2[i] - m[i] * m[i], 0); cv[i] = m[i] > 0 ? Math.sqrt(v) / m[i] : 0;
    }
    out.set(s, { dog, cv });
  }
  return out;
}

// labels: nucleus label image (0 = background); rows: [{object_id, ...}] from Outline nuclei.
export function chromatinMap(plane, labels, rows, w, h, { scales = DEFAULT_SCALES, levels = 32, calibration = null } = {}) {
  scales = [...new Set(scales.map(Number))].filter(s => s >= 1).sort((a, b) => a - b);
  if (!scales.length) throw new Error('Choose at least one scale of 1 pixel or more.');
  const F = filters(plane, labels, w, h, scales);
  const ids = rows.map(r => r.object_id), want = new Set(ids);
  const boxes = new Map(ids.map(id => [id, { x0: w, y0: h, x1: -1, y1: -1 }]));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const id = labels[y * w + x]; if (!want.has(id)) continue;
    const b = boxes.get(id); if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
  }
  const um = calibration?.x > 0 ? calibration.x : null;
  const nuclei = [];
  for (const id of ids) {
    const b = boxes.get(id); if (b.x1 < 0) continue;
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1, n = bw * bh;
    const mask = new Uint8Array(n), sub = new Float32Array(n), inside = [];
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = (b.y0 + y) * w + b.x0 + x, k = y * bw + x;
      if (labels[i] === id) { mask[k] = 1; sub[k] = plane[i]; inside.push(plane[i]); }
    }
    const sorted = Float64Array.from(inside).sort(), mean = inside.reduce((a, v) => a + v, 0) / inside.length;
    const q = quantise(sub, pct(sorted, 0.01), pct(sorted, 0.99), levels);
    // Distance from the nucleus edge: pad the box so the edge of the box is outside the nucleus.
    const pw = bw + 2, ph = bh + 2, padded = new Uint8Array(pw * ph);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) padded[(y + 1) * pw + x + 1] = mask[y * bw + x];
    const dist = distanceTransform(padded, pw, ph);
    let inradius = 0; for (const v of dist) if (v > inradius) inradius = v;
    const row = { object_id: id, area_px: inside.length, mean_intensity: mean, inner_radius_px: inradius };
    let best = null, bestE = -Infinity;
    for (const s of scales) {
      const t = glcmFeatures(q, mask, bw, bh, levels, s), { dog, cv } = F.get(s);
      let n1 = 0, a1 = 0, a2 = 0, cvSum = 0;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const k = y * bw + x; if (!mask[k]) continue;
        const i = (b.y0 + y) * w + b.x0 + x;
        cvSum += cv[i]; n1++; a1 += dog[i]; a2 += dog[i] * dog[i];
      }
      const fits = s <= inradius;
      const energy = fits && mean > 0 ? Math.sqrt(Math.max(a2 / n1 - (a1 / n1) ** 2, 0)) / mean : null;
      Object.assign(row, {
        [`glcm_contrast_s${s}`]: t.contrast, [`glcm_homogeneity_s${s}`]: t.homogeneity, [`glcm_entropy_s${s}`]: t.entropy, [`glcm_correlation_s${s}`]: t.correlation,
        [`band_energy_s${s}`]: energy, [`local_cv_s${s}`]: fits ? cvSum / inside.length : null,
      });
      if (energy != null && energy > bestE) { bestE = energy; best = s; }
    }
    row.dominant_scale_px = best;
    if (um && best != null) row.dominant_scale_um = best * um;
    nuclei.push(row);
  }
  // Summary per scale across nuclei: median and interquartile range.
  const summary = scales.map(s => {
    const col = k => nuclei.map(r => r[k]).filter(v => v != null && Number.isFinite(v)).sort((a, b) => a - b);
    const sumOf = k => { const v = col(k); return v.length ? { median: pct(v, 0.5), q1: pct(v, 0.25), q3: pct(v, 0.75), n: v.length } : null; };
    return { scale_px: s, ...(um ? { scale_um: s * um } : {}), glcm_contrast: sumOf(`glcm_contrast_s${s}`), glcm_homogeneity: sumOf(`glcm_homogeneity_s${s}`), glcm_entropy: sumOf(`glcm_entropy_s${s}`), band_energy: sumOf(`band_energy_s${s}`), local_cv: sumOf(`local_cv_s${s}`) };
  });
  return { nuclei, summary, scales, maps: F, definitions: MAP_DEFINITIONS };
}

// A map image for display: values inside the nuclei only, scaled to their 2nd-98th percentile.
export function mapImage(result, labels, kind, scale, w, h) {
  const f = result.maps.get(scale); if (!f) return null;
  const src = kind === 'band' ? f.dog : f.cv, means = new Map(result.nuclei.map(r => [r.object_id, r.mean_intensity]));
  const vals = new Float32Array(w * h).fill(NaN), sample = [];
  for (let i = 0; i < w * h; i++) {
    const m = means.get(labels[i]); if (m == null) continue;
    const v = kind === 'band' ? Math.abs(src[i]) / (m || 1) : src[i];
    vals[i] = v; if ((i & 7) === 0) sample.push(v);
  }
  sample.sort((a, b) => a - b);
  return { values: vals, lo: sample.length ? pct(sample, 0.02) : 0, hi: sample.length ? pct(sample, 0.98) : 1 };
}
