// Chromatin and DNA domain analysis inside segmented nuclei.
//
// The marker is whatever the researcher stained for (DAPI, H3K9me3, HP1,
// H3K27me3, H3K4me3, ...). Nothing here assumes what a bright region means
// biologically. Bright domains of a marker are regions where that marker's
// signal is concentrated. Whether that is heterochromatin depends on the
// marker and the experiment, and is the researcher's interpretation.

import { label, otsu, regions, watershed } from './labels.js?v=069e3be880';
import { gaussianFilter, localMaxima } from './foci.js?v=0464e292fc';
import { distanceTransform } from './morphology.js?v=ad3f06b0dc';
import { SOFTWARE } from './stack.js?v=d332d25910';

export const DOMAIN_METHODS = {
  zscore: { label: 'Per-nucleus z-score', help: 'A pixel is in a domain when it is brighter than the nucleus mean by more than k standard deviations of that nucleus. Simple and comparable between nuclei with different total brightness.' },
  otsu: { label: 'Per-nucleus Otsu threshold', help: 'Otsu threshold computed separately inside every nucleus. Splits each nucleus into a bright and a dim class even when the contrast is low, so it always finds domains. Read the concentration index before interpreting them.' },
  local: { label: 'Local contrast (adaptive)', help: 'A pixel is in a domain when it is brighter than its local mean (Gaussian window) by more than k local standard deviations. Finds small bright foci on top of large-scale gradients inside the nucleus.' },
};

export const CHROMATIN_DEFINITIONS = {
  domain_count: 'Number of connected bright domains (8-connected) inside the nucleus, after the minimum area filter',
  domain_area_fraction: 'Domain pixels divided by nucleus pixels',
  concentration_index: 'Mean background-corrected marker intensity inside domains divided by the mean inside the whole nucleus. 1 means the domains are no brighter than the nucleus on average, larger means the signal is concentrated in them. Equals the fraction of the signal in domains divided by the fraction of the area they cover.',
  signal_fraction_in_domains: 'Background-corrected integrated marker signal inside domains divided by that of the whole nucleus',
  cv: 'Coefficient of variation of marker intensity in the nucleus (standard deviation divided by mean, background corrected). A measure of how uneven the signal is.',
  glcm: 'Grey-level co-occurrence texture (Haralick) at distance 1, averaged over 0, 45, 90 and 135 degrees, symmetric and normalised, with intensities inside the nucleus rescaled to 32 levels between its 1st and 99th percentile. Same definitions as skimage.feature.graycoprops.',
  radial: 'Nucleus split into 5 shells by distance from its edge (normalised to the deepest point). Shell 1 is the periphery. Each value is the fraction of the nucleus signal in that shell.',
  peripheral_enrichment: 'Fraction of the signal in the outer shell divided by the fraction of the nucleus area in it. Above 1 means the marker is enriched at the nuclear periphery.',
  domain_radial_position: 'Domain centroid distance from the nucleus centroid divided by the radius of a circle of equal area, averaged over domains. 0 is the centre, about 1 the edge.',
  clark_evans_ratio: 'Mean nearest-neighbour distance between domain centroids divided by the value expected for a random pattern of the same density in the nucleus area, 0.5 / sqrt(n / A). Below 1 suggests clustering, about 1 random, above 1 regular spacing. Needs 3 or more domains. Edge effects bias it upward in small nuclei.',
};

// ---------- texture ----------

const OFFSETS = [[1, 0], [1, -1], [0, -1], [-1, -1]]; // 0, 45, 90, 135 degrees as in skimage (row offset is -dy)

// GLCM properties as skimage.feature.graycoprops on graycomatrix(img, [1], angles, levels, symmetric=True, normed=True),
// counting only pairs where both pixels are inside the mask.
// `distance` > 1 gives the offsets graycomatrix(img, [distance], angles) uses: row round(sin a * d),
// column round(cos a * d), so the 45 degree offset at distance 2 is one pixel each way, as in skimage.
const ANGLES = [0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4];
export function glcmFeatures(q, mask, w, h, levels = 32, distance = 1) {
  const props = { contrast: 0, dissimilarity: 0, homogeneity: 0, energy: 0, correlation: 0, ASM: 0, entropy: 0 };
  let used = 0;
  const offsets = distance === 1 ? OFFSETS : ANGLES.map(a => [Math.round(Math.cos(a) * distance), -Math.round(Math.sin(a) * distance)]);
  for (const [dx, dy] of offsets) {
    const P = new Float64Array(levels * levels); let n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!mask[i]) continue;
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx; if (!mask[j]) continue;
      P[q[i] * levels + q[j]]++; P[q[j] * levels + q[i]]++; n += 2;
    }
    if (!n) continue;
    used++;
    let mi = 0, mj = 0;
    for (let a = 0; a < levels; a++) for (let b = 0; b < levels; b++) { const p = P[a * levels + b] /= n; mi += a * p; mj += b * p; }
    let si = 0, sj = 0, cov = 0, asm = 0, con = 0, dis = 0, hom = 0, ent = 0;
    for (let a = 0; a < levels; a++) for (let b = 0; b < levels; b++) {
      const p = P[a * levels + b]; if (!p) continue;
      si += (a - mi) ** 2 * p; sj += (b - mj) ** 2 * p; cov += (a - mi) * (b - mj) * p;
      asm += p * p; con += (a - b) ** 2 * p; dis += Math.abs(a - b) * p; hom += p / (1 + (a - b) ** 2); ent -= p * Math.log2(p);
    }
    props.contrast += con; props.dissimilarity += dis; props.homogeneity += hom; props.ASM += asm; props.energy += Math.sqrt(asm);
    props.correlation += si > 1e-15 && sj > 1e-15 ? cov / Math.sqrt(si * sj) : 1; props.entropy += ent;
  }
  for (const k of Object.keys(props)) props[k] = used ? props[k] / used : null;
  return props;
}

export function quantise(values, lo, hi, levels = 32) {
  const out = new Uint8Array(values.length), span = hi - lo || 1;
  for (let i = 0; i < values.length; i++) out[i] = Math.min(levels - 1, Math.max(0, Math.floor((values[i] - lo) / span * levels)));
  return out;
}

// ---------- main analysis ----------

function percentile(sorted, p) { const k = p * (sorted.length - 1), lo = Math.floor(k), hi = Math.ceil(k); return sorted[lo] + (sorted[hi] - sorted[lo]) * (k - lo); }

export function analyseChromatin(plane, nuclei, w, h, {
  method = 'zscore', k = 1.5, smooth = 0.7, minDomainArea = 4, localSigma = 6, split = false,
  background = 'outside', dnaPlane = null, markerName = 'marker', calibration = null, levels = 32,
} = {}) {
  if (!DOMAIN_METHODS[method]) throw new Error(`Unknown domain method ${method}`);
  const n = w * h, px = calibration?.x || null, py = calibration?.y || px;
  // Background: median of pixels outside every nucleus, so that ratios are not inflated by an offset.
  let bg = 0;
  if (background === 'outside') {
    const out = []; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 200000))) if (!nuclei[i]) out.push(plane[i]);
    out.sort((a, b) => a - b); bg = out.length ? percentile(out, 0.5) : 0;
  }
  const corr = new Float64Array(n); for (let i = 0; i < n; i++) corr[i] = plane[i] - bg;
  const sm = smooth > 0 ? gaussianFilter(corr, w, h, smooth) : corr;
  const localMean = method === 'local' ? gaussianFilter(corr, w, h, localSigma) : null;
  let localSd = null;
  if (method === 'local') { const sq = new Float64Array(n); for (let i = 0; i < n; i++) sq[i] = (corr[i] - localMean[i]) ** 2; localSd = gaussianFilter(sq, w, h, localSigma).map(Math.sqrt); }

  let maxId = 0; for (let i = 0; i < n; i++) if (nuclei[i] > maxId) maxId = nuclei[i];
  const nucRegions = regions(nuclei, w, maxId).filter(r => r.area > 0);
  const domainLabels = new Int32Array(n); let domainCount = 0;
  const nucleusRows = [], domainRows = [];

  for (const r of nucRegions) {
    const id = r.id, [x0, y0, x1, y1] = r.bbox, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const inN = new Uint8Array(bw * bh), vals = [], smVals = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (nuclei[y * w + x] === id) { inN[(y - y0) * bw + (x - x0)] = 1; vals.push(corr[y * w + x]); smVals.push(sm[y * w + x]); }
    const A = vals.length, m = vals.reduce((a, b) => a + b, 0) / A;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / A);
    const sorted = Float64Array.from(vals).sort();
    const skew = sd > 0 ? vals.reduce((a, b) => a + ((b - m) / sd) ** 3, 0) / A : 0;
    const kurt = sd > 0 ? vals.reduce((a, b) => a + ((b - m) / sd) ** 4, 0) / A - 3 : 0;

    // Domain mask inside this nucleus.
    let thr = null; const dm = new Uint8Array(bw * bh);
    if (method === 'zscore') {
      const sm_m = smVals.reduce((a, b) => a + b, 0) / A, sm_sd = Math.sqrt(smVals.reduce((a, b) => a + (b - sm_m) ** 2, 0) / A);
      thr = sm_m + k * sm_sd;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const j = (y - y0) * bw + (x - x0); if (inN[j] && sm[y * w + x] > thr) dm[j] = 1; }
    } else if (method === 'otsu') {
      thr = otsu(Float64Array.from(smVals));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const j = (y - y0) * bw + (x - x0); if (inN[j] && sm[y * w + x] > thr) dm[j] = 1; }
    } else {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * w + x, j = (y - y0) * bw + (x - x0); if (inN[j] && localSd[i] > 0 && (sm[i] - localMean[i]) / localSd[i] > k) dm[j] = 1; }
    }
    let { labels: dl, count: dc } = label(dm, bw, bh);
    if (split && dc) {
      const sub = new Float64Array(bw * bh); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) sub[(y - y0) * bw + (x - x0)] = sm[y * w + x];
      const seeds = localMaxima(sub, bw, bh, -Infinity, 2).filter(p => dm[p.y * bw + p.x]);
      const markers = new Int32Array(bw * bh); seeds.forEach((p, s) => { markers[p.y * bw + p.x] = s + 1; });
      dl = watershed(sub.map(v => -v), markers, dm, bw, bh); dc = seeds.length;
    }
    const dregs = regions(dl, bw, dc).filter(d => d.area >= minDomainArea);
    const keep = new Map(dregs.map(d => [d.id, true]));

    // Per-domain measurements.
    const dstats = dregs.map(d => ({ id: d.id, area: 0, sum: 0, max: -Infinity, sx: 0, sy: 0, sq: 0 }));
    const byId = new Map(dstats.map(d => [d.id, d]));
    let domPix = 0, domSum = 0, totSum = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const j = (y - y0) * bw + (x - x0); if (!inN[j]) continue;
      const v = corr[y * w + x]; totSum += v;
      const l = dl[j]; if (!l || !keep.has(l)) continue;
      const d = byId.get(l); d.area++; d.sum += v; d.sq += v * v; if (v > d.max) d.max = v; d.sx += x; d.sy += y;
      domPix++; domSum += v; domainLabels[y * w + x] = domainCount + dstats.indexOf(d) + 1;
    }
    const cx = r.cx, cy = r.cy, R = Math.sqrt(A / Math.PI);
    const cents = dstats.map(d => [d.sx / d.area, d.sy / d.area]);
    dstats.forEach((d, s) => {
      const [dx, dy] = cents[s];
      domainRows.push({
        nucleus_id: id, domain_id: domainCount + s + 1, centroid_x: +dx.toFixed(3), centroid_y: +dy.toFixed(3),
        area_px: d.area, area_um2: px ? +(d.area * px * py).toFixed(5) : null,
        mean_intensity: d.sum / d.area, integrated_intensity: d.sum, max_intensity: d.max, intensity_variance: d.sq / d.area - (d.sum / d.area) ** 2,
        radial_position: +(Math.hypot(dx - cx, dy - cy) / R).toFixed(4),
      });
    });
    domainCount += dstats.length;

    // Nearest-neighbour distances and Clark-Evans ratio of domain centroids.
    const nn = cents.map((c, s) => { let b = Infinity; cents.forEach((o, t) => { if (t !== s) b = Math.min(b, Math.hypot(o[0] - c[0], o[1] - c[1])); }); return b; });
    const meanNN = nn.length > 1 ? nn.reduce((a, b) => a + b, 0) / nn.length : null;
    const ce = dstats.length >= 3 ? meanNN / (0.5 / Math.sqrt(dstats.length / A)) : null;

    // Radial shells from the distance transform of this nucleus.
    const dt = distanceTransform(inN, bw, bh); let dmax = 0; for (let j = 0; j < dt.length; j++) if (dt[j] > dmax) dmax = dt[j];
    const shellSig = new Float64Array(5), shellArea = new Float64Array(5);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const j = (y - y0) * bw + (x - x0); if (!inN[j]) continue;
      const s = Math.min(4, Math.floor((dt[j] - 0.5) / Math.max(1e-9, dmax - 0.5) * 5));
      shellSig[Math.max(0, s)] += Math.max(0, corr[y * w + x]); shellArea[Math.max(0, s)]++;
    }
    const sigTot = shellSig.reduce((a, b) => a + b, 0) || 1;

    // Texture on the nucleus, quantised between its 1st and 99th percentile.
    const lo = percentile(sorted, 0.01), hi = percentile(sorted, 0.99);
    const sub = new Float64Array(bw * bh); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) sub[(y - y0) * bw + (x - x0)] = corr[y * w + x];
    const tex = glcmFeatures(quantise(sub, lo, hi, levels), inN, bw, bh, levels);

    // DNA normalisation.
    let dnaMean = null;
    if (dnaPlane) { let s = 0; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inN[(y - y0) * bw + (x - x0)]) s += dnaPlane[y * w + x]; dnaMean = s / A; }

    const fracArea = domPix / A, fracSig = totSum > 0 ? domSum / totSum : null;
    nucleusRows.push({
      nucleus_id: id, marker: markerName, centroid_x: +cx.toFixed(3), centroid_y: +cy.toFixed(3),
      nucleus_area_px: A, nucleus_area_um2: px ? +(A * px * py).toFixed(5) : null,
      mean_intensity: m, integrated_intensity: m * A, max_intensity: sorted[sorted.length - 1], sd_intensity: sd,
      cv: m > 0 ? sd / m : null, skewness: skew, excess_kurtosis: kurt, p10: percentile(sorted, 0.1), p50: percentile(sorted, 0.5), p90: percentile(sorted, 0.9),
      domain_threshold: thr, domain_count: dstats.length,
      domain_density_per_100_px2: +(dstats.length / A * 100).toFixed(5), domain_density_per_um2: px ? +(dstats.length / (A * px * py)).toFixed(5) : null,
      domain_area_total_px: domPix, domain_area_mean_px: dstats.length ? domPix / dstats.length : null,
      domain_area_median_px: dstats.length ? percentile(Float64Array.from(dstats.map(d => d.area)).sort(), 0.5) : null,
      domain_area_fraction: fracArea,
      signal_fraction_in_domains: fracSig, concentration_index: fracArea > 0 && fracSig != null ? fracSig / fracArea : null,
      domain_mean_intensity: domPix ? domSum / domPix : null,
      domain_nn_distance_mean_px: meanNN, clark_evans_ratio: ce,
      domain_radial_position_mean: dstats.length ? +(domainRows.slice(-dstats.length).reduce((a, d) => a + d.radial_position, 0) / dstats.length).toFixed(4) : null,
      ...Object.fromEntries([...shellSig].map((v, s) => [`radial_shell_${s + 1}_signal_fraction`, v / sigTot])),
      peripheral_enrichment: shellArea[0] ? (shellSig[0] / sigTot) / (shellArea[0] / A) : null,
      glcm_contrast: tex.contrast, glcm_dissimilarity: tex.dissimilarity, glcm_homogeneity: tex.homogeneity, glcm_energy: tex.energy, glcm_correlation: tex.correlation, glcm_entropy: tex.entropy,
      dna_mean_intensity: dnaMean, marker_to_dna_ratio: dnaMean ? m / dnaMean : null,
    });
  }
  return {
    nuclei: nucleusRows, domains: domainRows, domainLabels, domainCount,
    parameters: { method, k: method === 'otsu' ? null : k, smoothing_sigma_px: smooth, local_sigma_px: method === 'local' ? localSigma : null, min_domain_area_px: minDomainArea, watershed_split: split, background_rule: background === 'outside' ? 'median of pixels outside all nuclei' : 'none', background_value: bg, glcm_levels: levels, marker: markerName },
    software: SOFTWARE,
  };
}
