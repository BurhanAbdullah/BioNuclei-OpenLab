// Foci and puncta detection for fluorescence images (2-D, one plane at a time).
//
// Methods
//   log        Laplacian of Gaussian, scale-normalised. Best default for
//              diffraction-limited spots such as smFISH or endocytic puncta.
//   dog        Difference of Gaussians, a faster approximation of LoG.
//   threshold  Intensity threshold plus connected components. Suits larger,
//              well-separated puncta with a clean background. Touching spots merge.
//
// A detected spot is a local maximum of the filter response above a threshold
// set in robust noise units: median + k * 1.4826 * MAD of the response.
// Spots are not assumed to be single molecules or single particles.

import { label, regions, watershed } from './labels.js?v=069e3be880';
import { SOFTWARE } from './stack.js?v=80ede77285';

export const FOCI_METHODS = {
  log: { label: 'Laplacian of Gaussian (recommended for small spots)', help: 'Best for round, diffraction-limited spots such as smFISH or uptake puncta. Set the spot diameter to the typical spot size.' },
  dog: { label: 'Difference of Gaussians (faster, similar to LoG)', help: 'Approximates LoG. Use when images are large and spots are round.' },
  threshold: { label: 'Intensity threshold and connected components', help: 'For larger, well-separated puncta on a clean background. Touching spots merge unless you split them with the watershed.' },
  adaptive: { label: 'Adaptive (local) threshold and connected components', help: 'Like the threshold method, but each pixel is compared with its local mean background, so it copes with uneven illumination and dim regions. Use watershed splitting for touching puncta.' },
  blob: { label: 'Multi-scale blob detection (LoG over a size range)', help: 'Searches Laplacian of Gaussian responses across a range of spot diameters and keeps the best scale for each spot. Use when spot sizes vary. Each spot reports its estimated diameter.' },
};

// ---------- filters (scipy.ndimage conventions: mode "reflect", truncate 4) ----------

function reflect(i, n) {
  while (i < 0 || i >= n) i = i < 0 ? -i - 1 : 2 * n - i - 1;
  return i;
}

export function gaussianKernel(sigma, order = 0, truncate = 4) {
  const r = Math.max(1, Math.round(truncate * sigma));
  const k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-0.5 * (i / sigma) ** 2); k[i + r] = v; s += v; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  if (order === 2) {
    // second derivative of the normalised Gaussian, as in scipy.ndimage
    const s2 = sigma * sigma;
    for (let i = -r; i <= r; i++) k[i + r] *= (i * i - s2) / (s2 * s2);
  }
  return { k, r };
}

function convolveRows(src, w, h, { k, r }) {
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let j = -r; j <= r; j++) acc += src[row + reflect(x - j, w)] * k[j + r];
      out[row + x] = acc;
    }
  }
  return out;
}

function convolveCols(src, w, h, { k, r }) {
  const out = new Float64Array(w * h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let j = -r; j <= r; j++) acc += src[reflect(y - j, h) * w + x] * k[j + r];
      out[y * w + x] = acc;
    }
  }
  return out;
}

export function gaussianFilter(plane, w, h, sigma) {
  const g = gaussianKernel(sigma);
  return convolveCols(convolveRows(plane, w, h, g), w, h, g);
}

// Equal to scipy.ndimage.gaussian_laplace(plane, sigma).
export function gaussianLaplace(plane, w, h, sigma) {
  const g0 = gaussianKernel(sigma, 0), g2 = gaussianKernel(sigma, 2);
  const xx = convolveCols(convolveRows(plane, w, h, g2), w, h, g0);
  const yy = convolveCols(convolveRows(plane, w, h, g0), w, h, g2);
  for (let i = 0; i < xx.length; i++) xx[i] += yy[i];
  return xx;
}

// Response where bright spots are positive.
export function response(plane, w, h, method, sigma) {
  if (method === 'log') {
    const r = gaussianLaplace(plane, w, h, sigma);
    const k = -sigma * sigma;
    for (let i = 0; i < r.length; i++) r[i] *= k;
    return r;
  }
  if (method === 'dog') {
    const a = gaussianFilter(plane, w, h, sigma), b = gaussianFilter(plane, w, h, sigma * 1.6);
    for (let i = 0; i < a.length; i++) a[i] -= b[i];
    return a;
  }
  const out = new Float64Array(plane.length);
  const s = gaussianFilter(plane, w, h, Math.max(0.5, sigma / 2));
  for (let i = 0; i < out.length; i++) out[i] = s[i];
  return out;
}

export function robustNoise(values) {
  const step = Math.max(1, Math.floor(values.length / 200000));
  const s = [];
  for (let i = 0; i < values.length; i += step) if (Number.isFinite(values[i])) s.push(values[i]);
  s.sort((a, b) => a - b);
  const med = s[Math.floor(s.length / 2)];
  const dev = s.map(v => Math.abs(v - med)).sort((a, b) => a - b);
  return { median: med, sigma: 1.4826 * dev[Math.floor(dev.length / 2)] || 1e-12 };
}

// Local maxima with value > threshold, at least minDistance apart (Chebyshev),
// strongest first, as in skimage.feature.peak_local_max with exclude_border=False.
export function localMaxima(r, w, h, threshold, minDistance) {
  const cands = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = r[y * w + x];
    if (!(v > threshold)) continue;
    let isMax = true;
    for (let dy = -1; dy <= 1 && isMax; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
      const u = r[yy * w + xx];
      if (u > v || (u === v && (dy < 0 || (dy === 0 && dx < 0)))) { isMax = false; break; }
    }
    if (isMax) cands.push([v, x, y]);
  }
  cands.sort((a, b) => b[0] - a[0]);
  const taken = new Uint8Array(w * h), out = [];
  const d = Math.max(0, Math.floor(minDistance));
  for (const [v, x, y] of cands) {
    if (taken[y * w + x]) continue;
    out.push({ x, y, response: v });
    for (let yy = Math.max(0, y - d); yy <= Math.min(h - 1, y + d); yy++) for (let xx = Math.max(0, x - d); xx <= Math.min(w - 1, x + d); xx++) taken[yy * w + xx] = 1;
  }
  return out;
}

// ---------- measurements ----------

function localBackground(plane, w, h, x, y, rIn, rOut) {
  const vals = [];
  const R = Math.ceil(rOut);
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const d2 = dx * dx + dy * dy;
    if (d2 < rIn * rIn || d2 > rOut * rOut) continue;
    const xx = x + dx, yy = y + dy;
    if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
    vals.push(plane[yy * w + xx]);
  }
  if (!vals.length) return { median: 0, sd: 0 };
  vals.sort((a, b) => a - b);
  const median = vals[Math.floor(vals.length / 2)];
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
  return { median, sd };
}

// Measure one spot: the spot region is the 8-connected set of pixels around the
// peak, inside a window of 3 sigma, whose background-corrected value is at least
// half the background-corrected peak (full width at half maximum).
export function measureSpot(plane, w, h, x, y, sigma, calibration = null) {
  const R = Math.max(2, Math.ceil(3 * sigma));
  const bg = localBackground(plane, w, h, x, y, R + 1, R + 4);
  const peak = plane[y * w + x] - bg.median;
  const half = peak / 2;
  const seen = new Set([y * w + x]), queue = [[x, y]], pix = [];
  while (queue.length) {
    const [px, py] = queue.pop();
    pix.push([px, py]);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const qx = px + dx, qy = py + dy, i = qy * w + qx;
      if ((dx || dy) && qx >= 0 && qy >= 0 && qx < w && qy < h && Math.abs(qx - x) <= R && Math.abs(qy - y) <= R && !seen.has(i) && plane[i] - bg.median >= half) {
        seen.add(i); queue.push([qx, qy]);
      }
    }
  }
  let sum = 0, sumC = 0, max = -Infinity, mx = 0, my = 0, wsum = 0, sxx = 0, syy = 0, sxy = 0;
  for (const [px, py] of pix) {
    const v = plane[py * w + px], c = Math.max(0, v - bg.median);
    sum += v; sumC += c; if (v > max) max = v;
    mx += px * c; my += py * c; wsum += c;
  }
  // The centroid uses a round window of radius 2 sigma + 1 around the peak, not only the
  // half-maximum region, because a truncated region pulls the centroid toward the peak pixel.
  const rc = 2 * sigma + 1, rci = Math.ceil(rc);
  let cmx = 0, cmy = 0, cw = 0;
  for (let qy = Math.max(0, y - rci); qy <= Math.min(h - 1, y + rci); qy++) for (let qx = Math.max(0, x - rci); qx <= Math.min(w - 1, x + rci); qx++) {
    if ((qx - x) ** 2 + (qy - y) ** 2 > rc * rc) continue;
    const c = Math.max(0, plane[qy * w + qx] - bg.median);
    cmx += qx * c; cmy += qy * c; cw += c;
  }
  const cx = cw ? cmx / cw : (wsum ? mx / wsum : x), cy = cw ? cmy / cw : (wsum ? my / wsum : y);
  for (const [px, py] of pix) {
    const c = Math.max(0, plane[py * w + px] - bg.median);
    sxx += c * (px - cx) ** 2; syy += c * (py - cy) ** 2; sxy += c * (px - cx) * (py - cy);
  }
  let ecc = 0;
  if (wsum) {
    const a = sxx / wsum, b = syy / wsum, d = sxy / wsum;
    const t = Math.sqrt(((a - b) / 2) ** 2 + d * d), l1 = (a + b) / 2 + t, l2 = (a + b) / 2 - t;
    ecc = l1 > 0 ? Math.sqrt(Math.max(0, 1 - Math.max(0, l2) / l1)) : 0;
  }
  const area = pix.length;
  const px2 = calibration && calibration.x ? calibration.x * (calibration.y || calibration.x) : null;
  return {
    x: +cx.toFixed(3), y: +cy.toFixed(3), peak_x: x, peak_y: y,
    area_px: area, area_um2: px2 ? +(area * px2).toFixed(5) : null,
    equivalent_diameter_px: +(2 * Math.sqrt(area / Math.PI)).toFixed(3),
    equivalent_diameter_um: px2 ? +(2 * Math.sqrt(area * px2 / Math.PI)).toFixed(4) : null,
    mean_intensity: sum / area, max_intensity: max,
    integrated_intensity: sum, integrated_intensity_bg_corrected: sumC,
    local_background: bg.median, signal_to_noise: bg.sd > 0 ? (max - bg.median) / bg.sd : null,
    eccentricity: +ecc.toFixed(4),
  };
}

// ---------- detection ----------

// Blob scales: n diameters spaced evenly in log between minDiameter and maxDiameter.
export function blobScales(minDiameter, maxDiameter, n = 6) {
  if (!(minDiameter > 0) || !(maxDiameter >= minDiameter)) throw new Error('Choose a diameter range with 0 < min <= max.');
  if (maxDiameter === minDiameter) return [minDiameter];
  return Array.from({ length: n }, (_, i) => minDiameter * (maxDiameter / minDiameter) ** (i / (n - 1)));
}

export function detect(plane, w, h, { method = 'log', diameter = 3, sensitivity = 5, minDistance = null, minArea = 1, maxArea = Infinity, absoluteThreshold = null, calibration = null, split = false, minDiameter = null, maxDiameter = null } = {}) {
  if (!FOCI_METHODS[method]) throw new Error(`Unknown detection method ${method}`);
  if (!(diameter > 0)) throw new Error('Spot diameter must be positive.');
  const segmenting = method === 'threshold' || method === 'adaptive';
  const sigma = segmenting ? diameter / 2 : diameter / (2 * Math.SQRT2);
  let r, scaleOf = null, scales = null;
  if (method === 'blob') {
    scales = blobScales(minDiameter ?? diameter * 0.6, maxDiameter ?? diameter * 2);
    // Each scale's LoG response is first put in its own robust noise units, because small scales
    // respond far more to pixel noise than large ones. Then keep, for every pixel, the strongest
    // scale and its index. The threshold is therefore in noise units at the winning scale.
    r = null; scaleOf = new Uint8Array(w * h);
    scales.forEach((d, k) => {
      const rk = response(plane, w, h, 'log', d / (2 * Math.SQRT2));
      const nk = robustNoise(rk);
      for (let i = 0; i < rk.length; i++) rk[i] = (rk[i] - nk.median) / nk.sigma;
      if (!r) { r = rk; return; }
      for (let i = 0; i < rk.length; i++) if (rk[i] > r[i]) { r[i] = rk[i]; scaleOf[i] = k; }
    });
  } else if (method === 'adaptive') {
    // Response is a local z-score: the smoothed image minus its local mean, divided by the local
    // standard deviation of the residual. Both use a Gaussian window of sigma 4 x the spot diameter,
    // so the threshold adapts to local background and to local noise (shot noise grows with signal).
    const smooth = response(plane, w, h, 'threshold', sigma), bgSigma = Math.max(5, 4 * diameter);
    const local = gaussianFilter(plane, w, h, bgSigma);
    const sq = new Float64Array(w * h);
    for (let i = 0; i < sq.length; i++) sq[i] = (plane[i] - local[i]) ** 2;
    const localVar = gaussianFilter(sq, w, h, bgSigma);
    r = new Float64Array(w * h);
    for (let i = 0; i < r.length; i++) r[i] = (smooth[i] - local[i]) / Math.sqrt(localVar[i] + 1e-12);
  } else {
    r = response(plane, w, h, method, sigma);
  }
  const noise = robustNoise(r);
  // Photon-limited images (a few counts per pixel) have noise with long tails, so a threshold in
  // units of the median absolute deviation counts noise as spots. Found on real gamma-H2AX images.
  const warnings = [];
  const level = robustNoise(plane).median;
  if (absoluteThreshold == null && method !== 'adaptive' && level < 10) warnings.push(`This image has very few counts per pixel (median ${+level.toFixed(1)}), so its noise is not Gaussian and this threshold can count noise as spots. Raise Sensitivity until an untreated control image shows few spots, then use that setting for every image.`);
  const threshold = absoluteThreshold != null ? absoluteThreshold : noise.median + sensitivity * noise.sigma;
  const md = minDistance != null ? minDistance : Math.max(1, Math.round((method === 'blob' ? Math.min(...scales) : diameter) / 2));
  let peaks;
  if (segmenting) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = r[i] > threshold ? 1 : 0;
    let { labels, count } = label(mask, w, h);
    if (split) {
      // Watershed from the local maxima of the response, so touching puncta separate along their saddle.
      const seeds = localMaxima(r, w, h, threshold, md), markers = new Int32Array(w * h);
      seeds.forEach((p, k) => { markers[p.y * w + p.x] = k + 1; });
      const neg = new Float64Array(r.length); for (let i = 0; i < r.length; i++) neg[i] = -r[i];
      labels = watershed(neg, markers, mask, w, h); count = seeds.length;
    }
    peaks = regions(labels, w, count).filter(reg => reg.area > 0).map(reg => {
      let best = -Infinity, bx = Math.round(reg.cx), by = Math.round(reg.cy);
      for (let y = reg.bbox[1]; y <= reg.bbox[3]; y++) for (let x = reg.bbox[0]; x <= reg.bbox[2]; x++) {
        const i = y * w + x; if (labels[i] === reg.id && plane[i] > best) { best = plane[i]; bx = x; by = y; }
      }
      return { x: bx, y: by, response: r[by * w + bx], region_area: reg.area };
    });
  } else {
    peaks = localMaxima(r, w, h, threshold, md);
    if (scaleOf) {
      // Blob pruning: drop a weaker peak inside the radius of a stronger one, as blob methods do.
      const kept = [];
      for (const p of peaks) {
        const rp = scales[scaleOf[p.y * w + p.x]] / 2;
        if (kept.some(k => Math.hypot(k.x - p.x, k.y - p.y) < Math.max(rp, k.rad))) continue;
        kept.push({ ...p, rad: rp });
      }
      peaks = kept;
    }
  }
  const spots = [];
  for (const p of peaks) {
    const d = scaleOf ? scales[scaleOf[p.y * w + p.x]] : null;
    const m = measureSpot(plane, w, h, p.x, p.y, d ? d / (2 * Math.SQRT2) : sigma, calibration);
    if (segmenting && p.region_area != null) { m.area_px = p.region_area; }
    if (m.area_px < minArea || m.area_px > maxArea) continue;
    spots.push({ ...m, ...(d ? { scale_diameter_px: +d.toFixed(3) } : {}), response: +p.response.toFixed(4) });
  }
  spots.forEach((s, i) => { s.id = i + 1; });
  return {
    spots, warnings,
    parameters: { method, diameter_px: diameter, sigma_px: +sigma.toFixed(4), sensitivity, threshold: +threshold.toFixed(6), threshold_rule: absoluteThreshold != null ? 'absolute' : 'median + sensitivity x 1.4826 x MAD of the filter response', response_median: noise.median, response_noise: noise.sigma, min_distance_px: md, min_area_px: minArea, max_area_px: Number.isFinite(maxArea) ? maxArea : null, filter_boundary: 'reflect',
      ...(segmenting ? { watershed_split: !!split } : {}),
      ...(method === 'adaptive' ? { local_background_sigma_px: Math.max(5, 4 * diameter), response_units: 'local z-score' } : {}),
      ...(scales ? { blob_pruning: 'weaker peak inside the radius of a stronger one is dropped', response_units: 'robust noise units per scale' } : {}),
      ...(scales ? { blob_diameters_px: scales.map(d => +d.toFixed(3)) } : {}) },
    software: SOFTWARE,
  };
}

// ---------- nuclei and summaries ----------

export function assign(spots, nucleusLabels, w) {
  for (const s of spots) {
    if (s.assignment === 'manual') continue; // kept as the user set it
    const l = nucleusLabels ? nucleusLabels[Math.round(s.y) * w + Math.round(s.x)] : 0;
    s.nucleus_id = l || null;
  }
  return spots;
}

export function perNucleus(spots, nucleusLabels, w, h, calibration = null) {
  if (!nucleusLabels) return [];
  const area = new Map(), sx = new Map(), sy = new Map();
  for (let i = 0; i < nucleusLabels.length; i++) {
    const l = nucleusLabels[i]; if (!l) continue;
    area.set(l, (area.get(l) || 0) + 1); sx.set(l, (sx.get(l) || 0) + (i % w)); sy.set(l, (sy.get(l) || 0) + Math.floor(i / w));
  }
  const px2 = calibration && calibration.x ? calibration.x * (calibration.y || calibration.x) : null;
  // Radial position: distance from the nucleus centroid divided by the radius of a circle of equal
  // area. 0 is the centre. About 1 is the edge of a round nucleus. Elongated nuclei reach above 1.
  for (const s of spots) {
    const a = area.get(s.nucleus_id);
    s.radial_position = a ? +(Math.hypot(s.x - sx.get(s.nucleus_id) / a, s.y - sy.get(s.nucleus_id) / a) / Math.sqrt(a / Math.PI)).toFixed(4) : null;
  }
  const rows = [...area.keys()].sort((a, b) => a - b).map(id => {
    const mine = spots.filter(s => s.nucleus_id === id);
    const a = area.get(id);
    return {
      nucleus_id: id, nucleus_area_px: a, nucleus_area_um2: px2 ? +(a * px2).toFixed(4) : null,
      centroid_x: +(sx.get(id) / a).toFixed(2), centroid_y: +(sy.get(id) / a).toFixed(2),
      spot_count: mine.length,
      spots_per_100_px2: +(mine.length / a * 100).toFixed(4),
      spots_per_um2: px2 ? +(mine.length / (a * px2)).toFixed(5) : null,
      mean_spot_intensity: mine.length ? mine.reduce((t, s) => t + s.mean_intensity, 0) / mine.length : null,
      total_spot_integrated_intensity_bg_corrected: mine.reduce((t, s) => t + s.integrated_intensity_bg_corrected, 0),
      mean_spot_radial_position: mine.length ? +(mine.reduce((t, s) => t + s.radial_position, 0) / mine.length).toFixed(4) : null,
    };
  });
  return rows;
}

function quantiles(values) {
  if (!values.length) return null;
  // Linear interpolation between order statistics, the numpy default.
  const s = [...values].sort((a, b) => a - b);
  const q = p => { const k = p * (s.length - 1), lo = Math.floor(k), hi = Math.ceil(k); return s[lo] + (s[hi] - s[lo]) * (k - lo); };
  return { min: s[0], p25: q(0.25), median: q(0.5), p75: q(0.75), max: s[s.length - 1], mean: s.reduce((a, b) => a + b, 0) / s.length };
}

export function summarize(spots, nucleusRows, w, h, calibration = null) {
  const px2 = calibration && calibration.x ? calibration.x * (calibration.y || calibration.x) : null;
  const inNuclei = spots.filter(s => s.nucleus_id).length;
  const counts = nucleusRows.map(r => r.spot_count);
  return {
    total_spots: spots.length,
    spots_in_nuclei: nucleusRows.length ? inNuclei : null,
    spots_outside_nuclei: nucleusRows.length ? spots.length - inNuclei : null,
    nuclei: nucleusRows.length || null,
    spots_per_nucleus: nucleusRows.length ? quantiles(counts) : null,
    image_density_per_100_px2: +(spots.length / (w * h) * 100).toFixed(5),
    image_density_per_um2: px2 ? +(spots.length / (w * h * px2)).toFixed(6) : null,
    spot_mean_intensity: quantiles(spots.map(s => s.mean_intensity)),
    spot_area_px: quantiles(spots.map(s => s.area_px)),
    spot_integrated_intensity_bg_corrected: quantiles(spots.map(s => s.integrated_intensity_bg_corrected)),
    nearest_neighbour_distance_px: quantiles(nearestNeighbour(spots)),
    caution: 'A detected spot is a local intensity peak. It is not assumed to be one molecule or one particle.',
  };
}

export function nearestNeighbour(spots) {
  const out = [];
  for (let i = 0; i < spots.length; i++) {
    let best = Infinity;
    for (let j = 0; j < spots.length; j++) if (i !== j) best = Math.min(best, Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y));
    if (Number.isFinite(best)) out.push(best);
  }
  return out;
}

// ---------- validation helper ----------

// Greedy one-to-one matching of detections to ground truth within maxDist.
export function matchSpots(pred, truth, maxDist = 2) {
  const pairs = [];
  pred.forEach((p, i) => truth.forEach((t, j) => { const d = Math.hypot(p.x - t.x, p.y - t.y); if (d <= maxDist) pairs.push([d, i, j]); }));
  pairs.sort((a, b) => a[0] - b[0]);
  const usedP = new Set(), usedT = new Set();
  let tp = 0, se = 0;
  for (const [d, i, j] of pairs) if (!usedP.has(i) && !usedT.has(j)) { usedP.add(i); usedT.add(j); tp++; se += d * d; }
  const fp = pred.length - tp, fn = truth.length - tp;
  const precision = pred.length ? tp / pred.length : (truth.length ? 0 : 1);
  const recall = truth.length ? tp / truth.length : 1;
  const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
  return { tp, fp, fn, precision, recall, f1, count_error: pred.length - truth.length, localisation_rmse_px: tp ? Math.sqrt(se / tp) : null };
}
