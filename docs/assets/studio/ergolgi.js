// Endoplasmic reticulum and Golgi morphology, in 2-D or 3-D, and over time.
//
// ER: the mask is split into sheets and tubules by an opening with a disk (2-D) or ball
// (3-D) of the sheet radius: what survives the opening is wider than a tubule and counted
// as sheet. The tubular part is thinned to a skeleton for its length, three-way junctions,
// free ends and segment lengths. The closed polygons of the tubular network are counted as
// enclosed holes in 2-D and as independent skeleton loops in 3-D.
//
// Golgi: elements are connected components. Compaction and fragmentation are measured by
// the number of elements, the share of the largest element and a dispersion index (RMS
// distance of the Golgi signal from its centroid divided by the radius of a disk or sphere
// of the same total size). With a nucleus mask, distances to the nucleus are reported.
// With cell or nucleus regions, every measurement is made per cell.

import {
  smooth, ridgeFilter, growLabels, thresholdMask, removeSmall, labelVolume, distanceTransform, skeletonize, pruneSpurs,
  skeletonGraph, holesPerObject, openBall, shapes, trends, meanOf, medianOf, round, units, like, coords,
} from './organelle-core.js?v=6456c7674d';
import { SOFTWARE } from './stack.js?v=80ede77285';

export const ER_DEFINITIONS = {
  min_sheet_size: 'Sheet pieces smaller than this (voxels; default a disk of twice the sheet radius, two planes thick in 3-D) are junctions, not sheets.',
  sheet_fraction: '2-D: share of the ER mask that survives an opening with a disk of the sheet radius, so is wider than about twice that radius (set it just above the tubule half-width). 3-D: share of ER voxels nearest to a plate-like core rather than a tube-like core of the Hessian (decided at confident core voxels, then grown through the mask). At confocal resolution, dense tubule meshes can read as sheets (Nixon-Abell et al. 2016).',
  tubule_length: 'Skeleton length of the tubular part',
  junctions: 'Three-way (or higher) junctions of the tubular skeleton',
  junctions_per_length: 'Junctions per unit of tubule length. Does not depend on how much of the image the cell covers.',
  free_ends: 'Skeleton ends of the tubular part that do not touch a sheet',
  segment_length: 'Length of tubule pieces between junctions, ends and sheets',
  polygons: '2-D: background regions fully enclosed by the ER (the meshes of the network), at least the minimum polygon size. 3-D: independent loops of the ER skeleton.',
  largest_component_fraction: 'Share of the ER mask in its largest connected piece. Near 1 for a continuous network.',
};

export const GOLGI_DEFINITIONS = {
  elements: 'Connected Golgi pieces (8-connected in 2-D, 26 in 3-D) after the minimum size filter',
  largest_element_fraction: 'Size of the largest element divided by the total Golgi size',
  dispersion_index: 'Intensity-weighted RMS distance of Golgi signal from its centroid, divided by the radius of a disk (2-D) or sphere (3-D) with the total Golgi size. A filled disk scores 0.71 and a filled sphere 0.77. Scattered elements score higher.',
  nearest_neighbour_distance: 'Mean distance from each element centroid to the closest other element',
  rms_radius: 'Intensity-weighted RMS distance of the Golgi signal from its centroid',
  state: 'dispersed when the RMS radius is above the dispersed radius (default 4 µm, or 20 px without calibration); otherwise compact when there are fewer elements than the fragmented count and the largest holds at least the compact share, else fragmented. Cut-offs are in the parameters. These are conventions to sort images, not biological definitions. Check them against your controls.',
  nucleus_distance: 'Distance from the Golgi centroid to the nearest nucleus edge (0 when it lies over the nucleus)',
  perinuclear_fraction: 'Share of the Golgi signal within the perinuclear distance of a nucleus edge',
};

// Local-contrast segmentation shared by ER and Golgi: smooth, subtract a wide background, Otsu.
export function segmentLocal(vol, { sigma = 1, bgSigma = null, minSize = 4, threshold = 'otsu', region = null } = {}) {
  const v = smooth(vol, sigma), bg = smooth(like(vol, v), bgSigma ?? Math.max(5, 10 * sigma));
  for (let i = 0; i < v.length; i++) v[i] -= bg[i];
  const { mask, threshold: t } = thresholdMask(v, threshold, region);
  return { mask: removeSmall(mask, vol, minSize), threshold: t, contrast: v };
}

// ---------- ER ----------

export function analyseER(vol, { sigma = 1, minSize = 10, sheetRadius = 2.5, sheetMethod = 'auto', sheetSigmas = [1, 1.5, 2], minSheetSize = null, pruneLength = null, minPolygonSize = 6, region = null, mask: given = null } = {}) {
  const sp = vol.spacing, u = units(vol), px = sp[0];
  const mask = given || segmentLocal(vol, { sigma, minSize, region }).mask;
  const method = sheetMethod === 'auto' ? (vol.d > 1 ? 'hessian' : 'opening') : sheetMethod;
  // A sheet must be larger than a junction: where tubules meet or cross, the mask is a little
  // wider than a tubule and would otherwise read as a tiny sheet that cuts the network apart.
  // Default minimum: a disk of twice the sheet radius (2-D), or that disk two planes thick (3-D).
  const minSheet = minSheetSize ?? Math.round(Math.PI * (2 * sheetRadius) ** 2 * (vol.d > 1 ? 2 : 1));
  let sheet;
  if (method === 'opening') sheet = removeSmall(openBall(mask, vol, sheetRadius * px), vol, minSheet);
  else {
    // 3-D: ER sheets are flat cisternae, often only a few planes thick at light-microscopy
    // resolution, too thin to survive an opening. The Hessian tells plates from tubes, but only
    // near their centre: the flanks of a tube also look plate-like. So the decision is made at
    // confident core voxels (plate response >= 0.5 and twice the tube response: sheet; tube
    // response >= 0.3 and above the plate response: tubule), then both labels grow through the
    // mask and each remaining voxel takes the class of the nearest core. Small sheets are dropped.
    if (vol.d === 1) throw new Error('The Hessian sheet rule needs a Z-stack.');
    const plate = ridgeFilter(vol, { sigmas: sheetSigmas, shape: 'sheet' }).response, tube = ridgeFilter(vol, { sigmas: sheetSigmas, shape: 'tube' }).response;
    // Filters mirror the image at its border, so a tubule running along the edge merges with
    // its mirror image and looks plate-like. No decision is taken within 3 filter widths of
    // the border (or of the top and bottom planes, when the stack is deep enough); those
    // voxels take the class of the nearest decision inside.
    const m = Math.ceil(3 * Math.max(...sheetSigmas)), mz = vol.d > 2 * m + 2 ? Math.ceil(m * vol.spacing[0] / vol.spacing[2]) : 0;
    const inside = i => { const x = i % vol.w, y = Math.floor(i / vol.w) % vol.h, z = Math.floor(i / (vol.w * vol.h)); return x >= m && y >= m && x < vol.w - m && y < vol.h - m && z >= mz && z < vol.d - mz; };
    const seeds = Int32Array.from(mask, (mm, i) => (!mm || !inside(i) ? 0 : plate[i] >= 0.5 && plate[i] > 2 * tube[i] ? 1 : tube[i] >= 0.3 && tube[i] > plate[i] ? 2 : 0));
    const grown = growLabels(seeds, mask, vol);
    sheet = removeSmall(Uint8Array.from(grown, g => (g === 1 ? 1 : 0)), vol, minSheet);
  }
  const tubule = Uint8Array.from(mask, (m, i) => (m && !sheet[i] ? 1 : 0));
  const vox = sp[0] * sp[1] * (vol.d > 1 ? sp[2] : 1);
  let nMask = 0, nSheet = 0; for (let i = 0; i < mask.length; i++) { nMask += mask[i]; nSheet += sheet[i]; }
  // tubular skeleton: thin the whole mask, then keep the skeleton outside the sheets
  const dtMask = distanceTransform(mask, vol);
  const skelAll = pruneSpurs(skeletonize(mask, vol), vol, pruneLength ?? 2 * px);
  const skelTub = Uint8Array.from(skelAll, (s, i) => (s && !sheet[i] ? 1 : 0));
  const g = skeletonGraph(skelTub, vol, { dt: dtMask });
  // free ends: tubular skeleton ends that are not next to a sheet voxel
  const nearSheet = i => { const [x, y, z] = coords(vol, i); for (let dz = vol.d > 1 ? -2 : 0; dz <= (vol.d > 1 ? 2 : 0); dz++) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy, zz = z + dz; if (xx < 0 || yy < 0 || zz < 0 || xx >= vol.w || yy >= vol.h || zz >= vol.d) continue; if (sheet[zz * vol.w * vol.h + yy * vol.w + xx]) return true; } return false; };
  let freeEnds = 0, junctions = 0, length = 0; const segs = [];
  for (const o of g.objects) {
    junctions += o.junctions; length += o.length; segs.push(...o.branch_lengths);
    for (const b of o.branchList) for (const i of b.voxels) if (g.degree[i] <= 1 && !nearSheet(i)) freeEnds++;
  }
  // polygons
  const { labels, count } = labelVolume(mask, vol);
  let polygons, polygonSizes = [];
  if (vol.d === 1) {
    const ones = Int32Array.from(labels, l => (l ? 1 : 0));
    const h = holesPerObject(ones, 1, vol.w, vol.h)[1];
    polygonSizes = h.areas.filter(a => a >= minPolygonSize).map(a => a * sp[0] * sp[1]);
    polygons = polygonSizes.length;
  } else {
    polygons = skeletonGraph(skelAll, vol).objects.reduce((s, o) => s + o.loops, 0);
  }
  const sizes = new Int32Array(count + 1); for (const l of labels) if (l) sizes[l]++;
  const largest = count ? Math.max(...sizes.slice(1)) : 0;
  let regionVox = vol.data.length; if (region) { regionVox = 0; for (const r of region) regionVox += r; }
  const regionSize = regionVox * vox;
  const summary = {
    dimensions: vol.d > 1 ? '3-D' : '2-D',
    er_size: round(nMask * vox, 5), er_coverage: round(nMask / regionVox, 4),
    sheet_fraction: nMask ? round(nSheet / nMask, 4) : null, tubule_fraction: nMask ? round(1 - nSheet / nMask, 4) : null,
    tubule_length: round(length, 4), tubule_length_density: round(length / regionSize, 5),
    junctions, junctions_per_length: length ? round(junctions / length, 5) : null, junction_density: round(junctions / regionSize, 6),
    free_ends: freeEnds, mean_segment_length: round(meanOf(segs), 4), median_segment_length: round(medianOf(segs), 4),
    mean_tubule_width: round(meanOf(g.objects.map(o => o.mean_width)), 4),
    polygons, mean_polygon_size: vol.d === 1 ? round(meanOf(polygonSizes), 5) : null,
    components: count, largest_component_fraction: nMask ? round(largest / nMask, 4) : null,
    size_unit: u.size, length_unit: u.length,
  };
  return {
    summary, mask, sheet, skeleton: skelTub,
    parameters: { segmentation: 'local contrast (Gaussian background 10 x smoothing) and Otsu', smoothing_sigma_px: sigma, min_size_voxels: minSize, sheet_rule: method === 'opening' ? `opening with a ${vol.d > 1 ? 'ball' : 'disk'} of radius ${sheetRadius} px` : 'Hessian cores (plate >= 0.5 and > 2 x tube: sheet; tube >= 0.3: tubule), grown through the mask (3-D)', sheet_sigmas_px: method === 'hessian' ? sheetSigmas : null, min_sheet_voxels: minSheet, min_polygon_size_px: minPolygonSize, region: region ? 'given' : 'whole image', voxel_spacing: sp },
    definitions: ER_DEFINITIONS, software: SOFTWARE,
  };
}

// ---------- Golgi ----------

// Grow labels outwards by up to maxSteps voxels (each step one voxel, 8- or 26-connected),
// so a nucleus label becomes an approximate cell region. Ties go to the label met first.
export function expandLabels(labels, vol, maxSteps) {
  const out = Int32Array.from(labels), nb = [];
  for (let dz = vol.d > 1 ? -1 : 0; dz <= (vol.d > 1 ? 1 : 0); dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy || dz) nb.push([dx, dy, dz]);
  let front = []; for (let i = 0; i < out.length; i++) if (out[i]) front.push(i);
  for (let s = 0; s < maxSteps && front.length; s++) {
    const next = [];
    for (const i of front) {
      const [x, y, z] = coords(vol, i);
      for (const [dx, dy, dz] of nb) {
        const xx = x + dx, yy = y + dy, zz = z + dz;
        if (xx < 0 || yy < 0 || zz < 0 || xx >= vol.w || yy >= vol.h || zz >= vol.d) continue;
        const j = zz * vol.w * vol.h + yy * vol.w + xx;
        if (!out[j]) { out[j] = out[i]; next.push(j); }
      }
    }
    front = next;
  }
  return out;
}

function golgiMetrics(vol, el, ids, weights, nucleusDt, { perinuclearDistance, compactLargest, fragmentedElements, dispersedRadius }) {
  const sp = vol.spacing, three = vol.d > 1, vox = sp[0] * sp[1] * (three ? sp[2] : 1);
  const S = shapes(el.labels, el.count, vol);
  const elems = ids.map(id => S[id]).filter(Boolean);
  if (!elems.length) return null;
  const total = elems.reduce((s, e) => s + e.size, 0), largest = Math.max(...elems.map(e => e.size));
  const set = new Set(ids);
  let W = 0, mx = 0, my = 0, mz = 0, peri = 0;
  for (let i = 0; i < el.labels.length; i++) {
    if (!set.has(el.labels[i])) continue;
    const [x, y, z] = coords(vol, i), w = weights[i];
    W += w; mx += w * x * sp[0]; my += w * y * sp[1]; mz += w * z * sp[2];
    if (nucleusDt && nucleusDt[i] <= perinuclearDistance) peri += w;
  }
  mx /= W; my /= W; mz /= W;
  let r2 = 0;
  for (let i = 0; i < el.labels.length; i++) {
    if (!set.has(el.labels[i])) continue;
    const [x, y, z] = coords(vol, i);
    r2 += weights[i] * ((x * sp[0] - mx) ** 2 + (y * sp[1] - my) ** 2 + (z * sp[2] - mz) ** 2);
  }
  const rms = Math.sqrt(r2 / W), Req = three ? Math.cbrt(3 * total / (4 * Math.PI)) : Math.sqrt(total / Math.PI);
  const disp = rms / Req;
  const nn = elems.length > 1 ? elems.map(a => Math.min(...elems.filter(b => b !== a).map(b => Math.hypot((a.cx - b.cx) * sp[0], (a.cy - b.cy) * sp[1], (a.cz - b.cz) * sp[2])))) : [];
  const lf = largest / total;
  // Spread and fragmentation are judged separately: dispersed when the signal spreads far from
  // its centroid (RMS radius above dispersedRadius), otherwise compact or fragmented by the
  // number of elements and the share of the largest one.
  const state = rms > dispersedRadius ? 'dispersed' : (lf >= compactLargest && elems.length < fragmentedElements ? 'compact' : 'fragmented');
  let nucDist = null;
  if (nucleusDt) {
    const cx = Math.round(mx / sp[0]), cy = Math.round(my / sp[1]), cz = Math.round(mz / sp[2]);
    nucDist = nucleusDt[Math.min(vol.d - 1, Math.max(0, cz)) * vol.w * vol.h + Math.min(vol.h - 1, Math.max(0, cy)) * vol.w + Math.min(vol.w - 1, Math.max(0, cx))];
  }
  return {
    elements: elems.length, total_size: round(total, 5), mean_element_size: round(total / elems.length, 5),
    largest_element_fraction: round(lf, 4), rms_radius: round(rms, 4), dispersion_index: round(disp, 4),
    nearest_neighbour_distance: round(meanOf(nn), 4), state,
    centroid_x: round(mx / sp[0], 2), centroid_y: round(my / sp[1], 2), centroid_z: round(mz / sp[2], 2),
    nucleus_distance: nucleusDt ? round(nucDist, 4) : null, perinuclear_fraction: nucleusDt ? round(peri / W, 4) : null,
  };
}

// regions: optional label image (cells, or nuclei to be expanded by regionExpand voxels).
// nucleusMask: optional binary mask of nuclei for distances.
export function analyseGolgi(vol, {
  sigma = 1, minSize = 4, regions = null, regionExpand = 0, nucleusMask = null, perinuclearDistance = null,
  compactLargest = 0.5, fragmentedElements = 6, dispersedRadius = null, mask: given = null,
} = {}) {
  const sp = vol.spacing, u = units(vol);
  const seg = given ? { mask: given, contrast: vol.data } : segmentLocal(vol, { sigma, minSize });
  const el = labelVolume(seg.mask, vol);
  const weights = Float64Array.from(seg.contrast, (c, i) => (seg.mask[i] ? Math.max(c, 1e-6) : 0));
  let nucleusDt = null;
  const pd = perinuclearDistance ?? 3 * sp[0];
  if (nucleusMask) { const inv = Uint8Array.from(nucleusMask, v => (v ? 0 : 1)); nucleusDt = distanceTransform(inv, vol); }
  const dr = dispersedRadius ?? (vol.calibrated ? 4 : 20);
  const opts = { perinuclearDistance: pd, compactLargest, fragmentedElements, dispersedRadius: dr };
  const allIds = Array.from({ length: el.count }, (_, k) => k + 1);
  const image = golgiMetrics(vol, el, allIds, weights, nucleusDt, opts);
  let cells = [];
  if (regions) {
    const reg = regionExpand > 0 ? expandLabels(regions, vol, regionExpand) : regions;
    const S = shapes(el.labels, el.count, vol), byCell = new Map();
    for (let id = 1; id <= el.count; id++) {
      const s = S[id]; if (!s) continue;
      const r = reg[Math.round(s.cz) * vol.w * vol.h + Math.round(s.cy) * vol.w + Math.round(s.cx)];
      if (!r) continue;
      (byCell.get(r) || byCell.set(r, []).get(r)).push(id);
    }
    cells = [...byCell.entries()].sort((a, b) => a[0] - b[0]).map(([cell, ids]) => ({ cell_id: cell, ...golgiMetrics(vol, el, ids, weights, nucleusDt, opts) }));
  }
  const states = { compact: 0, fragmented: 0, dispersed: 0 }; cells.forEach(c => states[c.state]++);
  return {
    image, cells, labels: el.labels, count: el.count, mask: seg.mask,
    summary: {
      dimensions: vol.d > 1 ? '3-D' : '2-D', ...(image || { elements: 0 }), cells: cells.length,
      ...(cells.length ? { cells_compact: states.compact, cells_fragmented: states.fragmented, cells_dispersed: states.dispersed, mean_cell_elements: round(meanOf(cells.map(c => c.elements)), 2), mean_cell_dispersion_index: round(meanOf(cells.map(c => c.dispersion_index)), 4) } : {}),
      size_unit: u.size, length_unit: u.length,
    },
    parameters: { segmentation: given ? 'given mask' : 'local contrast and Otsu', smoothing_sigma_px: sigma, min_size_voxels: minSize, regions: regions ? (regionExpand ? `labels expanded by ${regionExpand} voxels` : 'given labels') : 'whole image', perinuclear_distance: round(pd, 4), compact_if_largest_fraction_at_least: compactLargest, fragmented_if_elements_at_least: fragmentedElements, dispersed_if_rms_radius_above: dr, dispersed_radius_unit: u.length, intensity_weights: 'background-corrected local contrast', voxel_spacing: sp },
    definitions: GOLGI_DEFINITIONS, software: SOFTWARE,
  };
}

// ---------- time series ----------

export function erDynamics(frames, opts = {}, frameInterval = null) {
  const res = frames.map(v => analyseER(v, opts));
  const perFrame = res.map((r, t) => ({ frame: t, time: frameInterval ? round(t * frameInterval) : null, ...r.summary }));
  return { perFrame, trends: trends(perFrame, ['sheet_fraction', 'tubule_length', 'junctions', 'junctions_per_length', 'polygons', 'free_ends', 'mean_segment_length', 'largest_component_fraction'], frameInterval), results: res };
}

export function golgiDynamics(frames, opts = {}, frameInterval = null) {
  const res = frames.map(v => analyseGolgi(v, opts));
  const perFrame = res.map((r, t) => ({ frame: t, time: frameInterval ? round(t * frameInterval) : null, ...r.summary }));
  return { perFrame, trends: trends(perFrame, ['elements', 'total_size', 'largest_element_fraction', 'dispersion_index', 'nearest_neighbour_distance', 'perinuclear_fraction'], frameInterval), results: res };
}
