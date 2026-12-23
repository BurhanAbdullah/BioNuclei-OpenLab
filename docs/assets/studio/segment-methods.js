// Segmentation methods: the standard classical family, each written to match scikit-image so results can be
// checked against it (tests/test_segment_methods.py). Status: Experimental.
//
//   Thresholds, global: otsu, li, triangle, yen, mean, isodata, minimum   (skimage.filters.threshold_*)
//   Thresholds, local:  gaussian, mean (threshold_local), sauvola, niblack
//   Splitting:          none, distance (distance-transform watershed), intensity (watershed on the image),
//                       gradient (watershed on the Sobel gradient)
//   Cell territories:   voronoi (nearest nucleus centre), nearest (nearest nucleus pixel, as
//                       skimage.segmentation.expand_labels), each optionally limited by distance or a mask
//
// Histograms follow skimage on floating-point images: 256 equal bins from the minimum to the maximum.
// On integer images skimage uses one bin per integer value, so thresholds there can differ by a fraction
// of a bin. Nothing here touches the page.

import { gaussianFilter, localMaxima, robustNoise } from './foci.js?v=03caeac824';
import { label, regions, watershed, cleanMask } from './labels.js?v=069e3be880';
import { distanceTransform, relabel, dropSmall, removeBorder, maxLabel } from './morphology.js?v=7299faa9c0';

// ---------- histogram, as numpy.histogram(image, bins=256, range=(min, max)) ----------
export function histogram(plane, nbins = 256) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < plane.length; i++) { const v = plane[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!(hi > lo)) return { counts: Float64Array.of(plane.length), centers: Float64Array.of(lo), lo, hi };
  const edges = new Float64Array(nbins + 1), step = (hi - lo) / nbins;
  for (let k = 0; k <= nbins; k++) edges[k] = k * step + lo;
  edges[nbins] = hi;
  const counts = new Float64Array(nbins), norm = nbins / (hi - lo);
  for (let i = 0; i < plane.length; i++) {
    const v = plane[i];
    let k = v === hi ? nbins - 1 : Math.floor((v - lo) * norm);
    if (k >= nbins) k = nbins - 1;
    if (v < edges[k]) k--;
    else if (k !== nbins - 1 && v >= edges[k + 1]) k++;
    counts[k]++;
  }
  const centers = new Float64Array(nbins);
  for (let k = 0; k < nbins; k++) centers[k] = (edges[k] + edges[k + 1]) / 2;
  return { counts, centers, lo, hi };
}

// ---------- global thresholds ----------
export function thresholdOtsu(plane, nbins = 256) {
  const { counts, centers } = histogram(plane, nbins);
  if (counts.length === 1) return centers[0];
  const n = counts.length, w1 = new Float64Array(n), w2 = new Float64Array(n), m1 = new Float64Array(n), m2 = new Float64Array(n);
  let a = 0, b = 0;
  for (let k = 0; k < n; k++) { a += counts[k]; b += counts[k] * centers[k]; w1[k] = a; m1[k] = b / a; }
  a = 0; b = 0;
  for (let k = n - 1; k >= 0; k--) { a += counts[k]; b += counts[k] * centers[k]; w2[k] = a; m2[k] = b / a; }
  let best = -Infinity, idx = 0;
  for (let k = 0; k < n - 1; k++) { const v = w1[k] * w2[k + 1] * (m1[k] - m2[k + 1]) ** 2; if (v > best) { best = v; idx = k; } }
  return centers[idx];
}

export function thresholdMean(plane) { let s = 0; for (let i = 0; i < plane.length; i++) s += plane[i]; return s / plane.length; }

export function thresholdLi(plane) {
  const v = Float64Array.from(plane), n = v.length;
  let first = v[0], same = true; for (let i = 1; i < n; i++) if (v[i] !== first) { same = false; break; }
  if (same) return first;
  const sorted = Float64Array.from(v).sort();
  let tol = Infinity; for (let i = 1; i < n; i++) { const d = sorted[i] - sorted[i - 1]; if (d > 0 && d < tol) tol = d; }
  tol /= 2;
  const min = sorted[0];
  let sum = 0; for (let i = 0; i < n; i++) { v[i] -= min; sum += v[i]; }
  let next = sum / n, curr = -2 * tol;
  while (Math.abs(next - curr) > tol) {
    curr = next;
    let sf = 0, nf = 0, sb = 0, nb = 0;
    for (let i = 0; i < n; i++) if (v[i] > curr) { sf += v[i]; nf++; } else { sb += v[i]; nb++; }
    const mf = sf / nf, mb = sb / nb;
    if (mb === 0) break;
    next = (mb - mf) / (Math.log(mb) - Math.log(mf));
  }
  return next + min;
}

export function thresholdTriangle(plane, nbins = 256) {
  let { counts: hist, centers } = histogram(plane, nbins);
  nbins = hist.length;
  let peak = 0; for (let k = 1; k < nbins; k++) if (hist[k] > hist[peak]) peak = k;
  let low = -1, high = -1; for (let k = 0; k < nbins; k++) if (hist[k]) { if (low < 0) low = k; high = k; }
  if (low === high) return plane[0];
  const flip = peak - low < high - peak;
  if (flip) { hist = Float64Array.from(hist).reverse(); low = nbins - high - 1; peak = nbins - peak - 1; }
  const width = peak - low, norm = Math.sqrt(hist[peak] ** 2 + width ** 2), ph = hist[peak] / norm, wd = width / norm;
  let best = -Infinity, arg = 0;
  for (let x = 0; x < width; x++) { const len = ph * x - wd * hist[x + low]; if (len > best) { best = len; arg = x; } }
  let level = arg + low;
  if (flip) level = nbins - level - 1;
  return centers[level];
}

export function thresholdYen(plane, nbins = 256) {
  const { counts, centers } = histogram(plane, nbins);
  const n = counts.length; if (n === 1) return centers[0];
  let total = 0; for (const c of counts) total += c;
  const pmf = counts.map(c => c / total), P1 = new Float64Array(n), P1sq = new Float64Array(n), P2sq = new Float64Array(n);
  let a = 0, b = 0; for (let k = 0; k < n; k++) { a += pmf[k]; b += pmf[k] ** 2; P1[k] = a; P1sq[k] = b; }
  a = 0; for (let k = n - 1; k >= 0; k--) { a += pmf[k] ** 2; P2sq[k] = a; }
  let best = -Infinity, idx = 0;
  for (let k = 0; k < n - 1; k++) { const crit = Math.log((1 / (P1sq[k] * P2sq[k + 1])) * (P1[k] * (1 - P1[k])) ** 2); if (crit > best) { best = crit; idx = k; } }
  return centers[idx];
}

export function thresholdIsodata(plane, nbins = 256) {
  const { counts, centers } = histogram(plane, nbins);
  const n = counts.length; if (n === 1) return centers[0];
  // skimage keeps counts in float32; counts are whole numbers below 2^24, so float64 gives the same values.
  const csuml = new Float64Array(n), csumI = new Float64Array(n);
  let a = 0, b = 0; for (let k = 0; k < n; k++) { a += counts[k]; csuml[k] = a; b += counts[k] * centers[k]; csumI[k] = b; }
  const width = centers[1] - centers[0];
  for (let k = 0; k < n - 1; k++) {
    const csumh = csuml[n - 1] - csuml[k];
    const lower = csumI[k] / csuml[k], higher = (csumI[n - 1] - csumI[k]) / csumh, d = (lower + higher) / 2 - centers[k];
    if (d >= 0 && d < width) return centers[k];
  }
  return centers[n - 2];
}

// skimage smooths a float32 histogram with scipy.ndimage.uniform_filter1d(size 3) until two peaks are left.
// SciPy keeps a running sum in double precision and stores each value back as float32; repeated many
// times, that rounding decides where flat peaks fall, so it is copied exactly here.
function uniform3f32(x) {
  const n = x.length, out = new Float32Array(n), at = i => x[i < 0 ? 0 : i >= n ? n - 1 : i];
  let tmp = (at(-1) + at(0) + at(1)) / 3;
  out[0] = tmp;
  for (let i = 1; i < n; i++) { tmp += (at(i + 1) - at(i - 2)) / 3; out[i] = tmp; }
  return out;
}

export function thresholdMinimum(plane, nbins = 256, maxIter = 10000) {
  const { counts, centers } = histogram(plane, nbins);
  let s = Float32Array.from(counts), maxima = [], it = 0;
  const n = s.length;
  for (it = 0; it < maxIter; it++) {
    s = uniform3f32(s); maxima = [];
    let dir = 1;
    for (let k = 0; k < n - 1; k++) {
      if (dir > 0) { if (s[k + 1] < s[k]) { dir = -1; maxima.push(k); } } else if (s[k + 1] > s[k]) dir = 1;
    }
    if (maxima.length < 3) break;
  }
  if (it === maxIter) it = maxIter - 1;
  if (maxima.length !== 2) throw new Error('The minimum method needs a histogram with two peaks, and this image has ' + (maxima.length < 2 ? 'fewer' : 'more') + '. Choose another threshold.');
  if (it === maxIter - 1) throw new Error('The minimum method did not settle. Choose another threshold.');
  let arg = maxima[0]; for (let k = maxima[0]; k <= maxima[1]; k++) if (s[k] < s[arg]) arg = k;
  return centers[arg];
}

export const GLOBAL_THRESHOLDS = { otsu: thresholdOtsu, li: thresholdLi, triangle: thresholdTriangle, yen: thresholdYen, mean: thresholdMean, isodata: thresholdIsodata, minimum: thresholdMinimum };

// ---------- local thresholds ----------
// numpy 'reflect' padding (mirror without repeating the edge), as skimage's _mean_std uses.
const npReflect = (i, n) => { if (n === 1) return 0; const p = 2 * (n - 1); i = ((i % p) + p) % p; return i < n ? i : p - i; };
// scipy 'reflect' (mirror with the edge repeated), as ndi.uniform_filter uses.
const spReflect = (i, n) => { const p = 2 * n; i = ((i % p) + p) % p; return i < n ? i : p - 1 - i; };

function boxMean(plane, w, h, size, reflect) {
  const r0 = Math.floor(size / 2), tmp = new Float64Array(w * h), out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = -r0; j < size - r0; j++) s += plane[y * w + reflect(x + j, w)]; tmp[y * w + x] = s / size; }
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) { let s = 0; for (let j = -r0; j < size - r0; j++) s += tmp[reflect(y + j, h) * w + x]; out[y * w + x] = s / size; }
  return out;
}

// Local mean and standard deviation over a window, as skimage.filters._mean_std.
export function localMeanStd(plane, w, h, size) {
  const m = boxMean(plane, w, h, size, npReflect), sq = new Float64Array(w * h);
  for (let i = 0; i < sq.length; i++) sq[i] = plane[i] * plane[i];
  const m2 = boxMean(sq, w, h, size, npReflect), sd = new Float64Array(w * h);
  for (let i = 0; i < sd.length; i++) sd[i] = Math.sqrt(Math.max(0, m2[i] - m[i] * m[i]));
  return { mean: m, std: sd };
}

// A threshold image. Returns a Float64Array, one threshold per pixel.
export function thresholdLocal(plane, w, h, { method = 'gaussian', blockSize = 51, offset = 0, k = 0.2, r = null } = {}) {
  if (blockSize % 2 === 0 || blockSize < 3) throw new Error('The block size must be odd and at least 3.');
  let t;
  if (method === 'gaussian') t = gaussianFilter(plane, w, h, (blockSize - 1) / 6);
  else if (method === 'mean') t = boxMean(plane, w, h, blockSize, spReflect);
  else if (method === 'sauvola' || method === 'niblack') {
    const { mean, std } = localMeanStd(plane, w, h, blockSize);
    t = new Float64Array(w * h);
    if (method === 'niblack') for (let i = 0; i < t.length; i++) t[i] = mean[i] - k * std[i];
    else {
      let R = r; if (R == null) { let lo = Infinity, hi = -Infinity; for (const v of plane) { if (v < lo) lo = v; if (v > hi) hi = v; } R = 0.5 * (hi - lo) || 1; }
      for (let i = 0; i < t.length; i++) t[i] = mean[i] * (1 + k * (std[i] / R - 1));
    }
    return t;
  } else throw new Error(`Unknown local threshold ${method}`);
  for (let i = 0; i < t.length; i++) t[i] -= offset;
  return t;
}

// ---------- gradient ----------
export function sobelMagnitude(plane, w, h) {
  const out = new Float64Array(w * h), at = (x, y) => plane[spReflect(y, h) * w + spReflect(x, w)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
    const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
    out[y * w + x] = Math.hypot(gx / 4, gy / 4) / Math.SQRT2; // skimage.filters.sobel
  }
  return out;
}

// ---------- splitting touching nuclei ----------
function seedsIn(score, labels, w, h, minDistance) {
  const markers = new Int32Array(w * h);
  const seeds = localMaxima(score, w, h, -Infinity, minDistance).filter(p => labels[p.y * w + p.x]);
  seeds.forEach((p, k) => { markers[p.y * w + p.x] = k + 1; });
  // An object without a seed keeps one at its highest score, so nothing is lost.
  const seeded = new Set(seeds.map(p => labels[p.y * w + p.x]));
  let next = seeds.length;
  for (const r of regions(labels, w, maxLabel(labels))) {
    if (!r.area || seeded.has(r.id)) continue;
    let best = -Infinity, bi = -1;
    for (let y = r.bbox[1]; y <= r.bbox[3]; y++) for (let x = r.bbox[0]; x <= r.bbox[2]; x++) { const i = y * w + x; if (labels[i] === r.id && score[i] > best) { best = score[i]; bi = i; } }
    markers[bi] = ++next;
  }
  return markers;
}

export function splitObjects(labels, w, h, smoothed, { split = 'distance', minDistance = 6 } = {}) {
  if (split === 'none') return relabel(labels);
  const mask = new Uint8Array(w * h); for (let i = 0; i < mask.length; i++) mask[i] = labels[i] ? 1 : 0;
  const dt = gaussianFilter(distanceTransform(mask, w, h), w, h, 1);
  let elevation, score;
  if (split === 'distance') { score = dt; elevation = dt.map(v => -v); }
  else if (split === 'intensity') {
    // Seeds from the image smoothed at the scale of a nucleus, as CellProfiler's intensity declumping does,
    // so noise on a flat-topped nucleus does not make extra seeds.
    score = gaussianFilter(smoothed, w, h, Math.max(1, minDistance / 2));
    elevation = score.map(v => -v);
  }
  else if (split === 'gradient') { score = dt; elevation = sobelMagnitude(smoothed, w, h); }
  else throw new Error(`Unknown split method ${split}`);
  return relabel(watershed(elevation, seedsIn(score, labels, w, h, minDistance), mask, w, h));
}

// Defaults for the local thresholds, chosen on 80 BBBC038 training images, never the test split
// (results/browser/segmentation_local_defaults.json). Offset 0 let half of a flat background through.
export const LOCAL_DEFAULTS = { gaussian: { noiseK: 1 }, mean: { noiseK: 2 }, sauvola: { k: 0.05 }, niblack: { k: -1.0 } };

export const METHODS = {
  threshold: ['otsu', 'li', 'triangle', 'yen', 'mean', 'isodata', 'minimum'],
  local: ['gaussian', 'mean', 'sauvola', 'niblack'],
  split: ['none', 'distance', 'intensity', 'gradient'],
  territories: ['voronoi', 'nearest'],
};

// Nuclei with a chosen threshold and split. threshold: a global method name, a number, or 'local' with options.local.
export function segmentWith(plane, w, h, { smooth = 1, threshold = 'otsu', local = null, split = 'distance', minArea = 50, minDistance = 6, excludeBorder = false } = {}) {
  const s = smooth > 0 ? gaussianFilter(plane, w, h, smooth) : Float64Array.from(plane);
  const mask = new Uint8Array(w * h);
  let used;
  if (threshold === 'local') {
    const m = (local && local.method) || 'gaussian', given = local || {};
    const lo = { ...((given.offset == null && given.noiseK == null && given.k == null) ? LOCAL_DEFAULTS[m] : {}), ...given, method: m };
    // noiseK: for local Gaussian and mean, the threshold is the local mean plus noiseK times the image's
    // noise (a MAD estimate), so flat background does not split into objects. It replaces offset when set.
    let noteK = '';
    if (lo.noiseK != null && (m === 'gaussian' || m === 'mean')) { const sigma = robustNoise(s).sigma; lo.offset = -lo.noiseK * sigma; noteK = `, offset ${+lo.noiseK} x noise (${+sigma.toPrecision(4)})`; }
    const t = thresholdLocal(s, w, h, lo);
    for (let i = 0; i < mask.length; i++) mask[i] = s[i] > t[i] ? 1 : 0;
    used = `local ${m}, block ${lo.blockSize || 51} px${noteK}`;
  } else {
    const fn = GLOBAL_THRESHOLDS[threshold];
    const t = fn ? fn(s) : +threshold;
    if (!Number.isFinite(t)) throw new Error(`Unknown threshold ${threshold}`);
    for (let i = 0; i < mask.length; i++) mask[i] = s[i] > t ? 1 : 0;
    used = fn ? `${threshold} (${+t.toPrecision(6)})` : t;
  }
  // A threshold can suit one image and not another: say so when almost nothing, or most of the image, is foreground.
  const warnings = [];
  let fg = 0; for (let i = 0; i < mask.length; i++) fg += mask[i];
  const frac = fg / mask.length, pct = (100 * frac).toFixed(frac < 0.01 ? 2 : 0);
  const others = ['otsu', 'li', 'triangle'].filter(t => t !== threshold).slice(0, 2).map(t => t[0].toUpperCase() + t.slice(1)).join(' or ');
  if (frac < 0.01) warnings.push(`The ${threshold === 'local' ? 'local' : threshold} threshold leaves only ${pct}% of the image as foreground, so most nuclei are probably missed. Try ${others}.`);
  else if (frac > 0.6) warnings.push(`The ${threshold === 'local' ? 'local' : threshold} threshold makes ${pct}% of the image foreground, so background is probably being counted as nuclei. Try ${others}${threshold === 'local' ? ', or a higher strength' : ''}.`);
  let { labels, count } = label(mask, w, h);
  ({ labels, count } = cleanMask(labels, w, h, count, minArea));
  if (split !== 'none' && count) ({ labels, count } = splitObjects(labels, w, h, s, { split, minDistance }));
  if (split !== 'none' && count) ({ labels, count } = dropSmall(labels, Math.max(1, Math.floor(minArea / 2))));
  if (excludeBorder) ({ labels, count } = removeBorder(labels, w, h));
  return { labels, count, warnings, foreground_fraction: frac, parameters: { method: 'classical', model: 'none (not machine learning)', smoothing_sigma_px: smooth, threshold: used, split, min_area_px: minArea, min_seed_distance_px: split === 'none' ? null : minDistance, exclude_border: excludeBorder } };
}

// ---------- cell territories ----------
// Exact Euclidean nearest site, by the Felzenszwalb-Huttenlocher lower envelope in each direction.
function nearest1d(f, site, n, outD, outS) {
  const v = new Int32Array(n), z = new Float64Array(n + 1);
  const cross = (q, p) => ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
  let k = -1;
  for (let q = 0; q < n; q++) {
    if (f[q] === Infinity) continue;
    if (k < 0) { k = 0; v[0] = q; z[0] = -Infinity; z[1] = Infinity; continue; }
    let s = cross(q, v[k]);
    while (s <= z[k]) { k--; s = cross(q, v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  if (k < 0) { for (let q = 0; q < n; q++) { outD[q] = Infinity; outS[q] = -1; } return; }
  let j = 0;
  for (let q = 0; q < n; q++) { while (z[j + 1] < q) j++; const p = v[j]; outD[q] = (q - p) ** 2 + f[p]; outS[q] = site[p]; }
}

// For every pixel: squared distance to, and index of, the nearest pixel where sites[i] is true.
export function nearestSite(sites, w, h) {
  const n = w * h, d1 = new Float64Array(n), s1 = new Int32Array(n);
  const f = new Float64Array(Math.max(w, h)), site = new Int32Array(Math.max(w, h)), od = new Float64Array(Math.max(w, h)), os = new Int32Array(Math.max(w, h));
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) { const i = y * w + x; f[y] = sites[i] ? 0 : Infinity; site[y] = i; }
    nearest1d(f, site, h, od, os);
    for (let y = 0; y < h; y++) { d1[y * w + x] = od[y]; s1[y * w + x] = os[y]; }
  }
  const dist = new Float64Array(n), idx = new Int32Array(n);
  for (let y = 0; y < h; y++) {
    // The column pass gave each pixel its nearest site in its column; this pass combines the columns.
    for (let x = 0; x < w; x++) { f[x] = d1[y * w + x]; site[x] = s1[y * w + x]; }
    nearest1d(f, site, w, od, os);
    for (let x = 0; x < w; x++) { dist[y * w + x] = od[x]; idx[y * w + x] = os[x]; }
  }
  return { dist2: dist, index: idx };
}

// Cell territories from nucleus labels. method 'nearest': every pixel joins the nucleus whose nearest pixel is
// closest (skimage.segmentation.expand_labels with that distance). 'voronoi': every pixel joins the nucleus
// whose centre is closest. maxDistance limits the reach (in pixels); mask (optional) limits territories to it.
export function cellTerritories(labels, w, h, { method = 'nearest', maxDistance = Infinity, mask = null } = {}) {
  const n = w * h, sites = new Uint8Array(n), owner = new Int32Array(n);
  if (method === 'nearest') {
    for (let i = 0; i < n; i++) if (labels[i]) { sites[i] = 1; owner[i] = labels[i]; }
  } else if (method === 'voronoi') {
    for (const r of regions(labels, w, maxLabel(labels))) {
      if (!r.area) continue;
      let sx = 0, sy = 0, c = 0;
      for (let y = r.bbox[1]; y <= r.bbox[3]; y++) for (let x = r.bbox[0]; x <= r.bbox[2]; x++) if (labels[y * w + x] === r.id) { sx += x; sy += y; c++; }
      const i = Math.round(sy / c) * w + Math.round(sx / c);
      sites[i] = 1; owner[i] = r.id;
    }
  } else throw new Error(`Unknown territory method ${method}`);
  const { dist2, index } = nearestSite(sites, w, h), lim = maxDistance * maxDistance, out = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (method === 'nearest' && labels[i]) { out[i] = labels[i]; continue; }
    if (index[i] < 0 || dist2[i] > lim || (mask && !mask[i])) continue;
    out[i] = owner[index[i]];
  }
  let count = 0; for (let i = 0; i < n; i++) if (out[i] > count) count = out[i];
  return { labels: out, count, parameters: { territories: method, max_distance_px: Number.isFinite(maxDistance) ? maxDistance : null, limited_to_mask: !!mask } };
}
