// Actin and microtubule (tubulin) organisation, in 2-D or 3-D, and over time.
//
// Orientation: the structure tensor gives the local fibre direction and its coherency.
// From these: how aligned the fibres are (nematic order parameter), their main direction
// and an orientation histogram. Filaments: a multi-scale tubeness filter, a threshold and
// a skeleton give filament length, density, branching and width. Two layout measures:
// the share of filaments near the cell edge (cortical actin) and how radial they are
// around a centre (microtubule aster around the centrosome).

import {
  smooth, ridgeFilter, thresholdMask, removeSmall, fillHoles, labelVolume, distanceTransform,
  skeletonize, pruneSpurs, skeletonGraph, structureTensor, skeletonDirections, nematicOrder, trends, meanOf, medianOf,
  round, units, coords,
} from './organelle-core.js?v=6456c7674d';
import { SOFTWARE } from './stack.js?v=80ede77285';

export const CYTO_PRESETS = {
  actin: { label: 'Actin (phalloidin, Lifeact)', ridgeSigmas: [1, 1.5], sigmaWin: 3, centre: 'centroid' },
  tubulin: { label: 'Microtubules (tubulin, EB, MAP)', ridgeSigmas: [1, 1.5], sigmaWin: 3, centre: 'brightest' },
};

export const CYTO_DEFINITIONS = {
  coherency: 'Structure tensor coherency, averaged over the cell weighted by signal energy. 1 for perfectly straight parallel structure, 0 for isotropic texture. 2-D: (l1 - l2) / (l1 + l2). 3-D: (l2 - l3) / (l2 + l3), eigenvalues in decreasing order.',
  fibre_direction: 'The local fibre axis is the principal axis of the filament skeleton within 3 pixels of each skeleton point. It follows the centre line only, so neither the edges of the cell body nor a flattened cross-section (fibres look wider in Z in a stack) can pull it.',
  order_parameter: 'Nematic order of fibre axes along the filament skeleton, one vote per skeleton voxel. 1 when all fibres are parallel, 0 when they point every way. 2-D: |mean of exp(2 i theta)|. 3-D: largest eigenvalue of the Q tensor.',
  main_direction: 'Mean fibre axis in degrees, counter-clockwise from the image x axis with y up, 0 to 180. 3-D also gives its elevation out of the XY plane.',
  filament_length: 'Skeleton length of the filament mask (tubeness filter, Otsu inside the cell). At light-microscopy resolution a bright line can be a bundle of many filaments, so this is the length of resolvable fibres.',
  filament_density: 'Filament length per unit of cell area (2-D) or volume (3-D)',
  junctions_per_length: 'Branch points per unit of filament length: higher in meshworks, lower in long straight cables',
  mean_width: 'Twice the mean distance from the filament skeleton to the mask edge. Thicker for bundles and stress fibres, close to the resolution limit for single filaments.',
  bundling_index: 'Mean intensity on the filament skeleton divided by the median intensity of the cell (background corrected). Bundles are brighter than single filaments.',
  cortical_fraction: 'Share of the filament length within the cortical width of the cell edge',
  radial_alignment: 'Mean of cos^2 of the angle between each fibre and the line to the centre. Random fibres give 0.5 in 2-D and 1/3 in 3-D, radial fibres 1, circumferential (tangential) fibres 0.',
  radiality: 'Radial alignment rescaled so random is 0, fully radial 1 and fully tangential negative: (a - r) / (1 - r) with r the random value',
  centre: 'Tubulin preset: the brightest point of the heavily smoothed signal inside the cell (usually the centrosome). Actin preset: the cell centroid. Can be set by hand.',
};

export function analyseCytoskeleton(vol, {
  preset = 'actin', ridgeSigmas = null, sigmaGrad = 1, sigmaWin = null, cellMask = null, autoCell = true,
  centre = null, corticalWidth = null, minSize = 6, pruneLength = null, threshold = 'otsu',
} = {}) {
  const P = CYTO_PRESETS[preset] || CYTO_PRESETS.actin, sp = vol.spacing, u = units(vol), three = vol.d > 1, n = vol.data.length;
  const rs = ridgeSigmas ?? P.ridgeSigmas, sw = sigmaWin ?? P.sigmaWin;
  // cell region
  let region = cellMask ? Uint8Array.from(cellMask, v => (v ? 1 : 0)) : null, regionSource = cellMask ? 'given' : 'whole image';
  if (!region && autoCell) {
    const s = smooth(vol, 4), { mask } = thresholdMask(s, 'otsu');
    const lab = labelVolume(fillHoles(mask, vol), vol);
    const sizes = new Int32Array(lab.count + 1); for (const l of lab.labels) if (l) sizes[l]++;
    let best = 0; for (let l = 1; l <= lab.count; l++) if (sizes[l] > sizes[best]) best = l;
    if (best) { region = Uint8Array.from(lab.labels, l => (l === best ? 1 : 0)); regionSource = 'largest object of a smoothed (sigma 4) Otsu mask, holes filled'; }
  }
  if (!region) region = new Uint8Array(n).fill(1);
  let regionN = 0; for (const v of region) regionN += v;
  const vox = sp[0] * sp[1] * (three ? sp[2] : 1), regionSize = regionN * vox;
  // background: median outside the region, or the 5th percentile when the region is everything
  const outside = [], inside = [];
  for (let i = 0; i < n; i++) (region[i] ? inside : outside).push(vol.data[i]);
  const bg = outside.length > 0.05 * n ? medianOf(outside) : [...inside].sort((a, b) => a - b)[Math.floor(0.05 * inside.length)];
  const cellMedian = medianOf(inside) - bg;
  // filaments
  const { response } = ridgeFilter(vol, { sigmas: rs, polarity: 'bright' });
  let { mask: fil } = thresholdMask(response, threshold, region);
  fil = removeSmall(fil, vol, minSize);
  const dtFil = distanceTransform(fil, vol);
  const skel = pruneSpurs(skeletonize(fil, vol), vol, pruneLength ?? 3 * sp[0]);
  const g = skeletonGraph(skel, vol, { dt: dtFil });
  const length = g.objects.reduce((s, o) => s + o.length, 0), junctions = g.objects.reduce((s, o) => s + o.junctions, 0);
  const segs = g.objects.flatMap(o => o.branch_lengths);
  // orientation
  const st = structureTensor(vol, { sigmaGrad, sigmaWin: sw });
  let cohW = 0, cohS = 0;
  for (let i = 0; i < n; i++) if (region[i]) { cohW += st.energy[i]; cohS += st.energy[i] * st.coherency[i]; }
  // Fibre axes along the filament skeleton (principal axis of the skeleton within 3 pixels),
  // one vote per skeleton voxel, so every unit of filament length counts once.
  const fdir = skeletonDirections(skel, vol, 3 * sp[0]);
  const weights = Float64Array.from(skel, (k, i) => (k && (fdir[3 * i] || fdir[3 * i + 1] || fdir[3 * i + 2]) ? 1 : 0));
  const ord = nematicOrder(fdir, weights, three);
  // orientation histograms on the filament mask
  const hist = new Float64Array(18), elev = new Float64Array(9);
  let hw = 0;
  for (let i = 0; i < n; i++) {
    if (!weights[i]) continue;
    const x = fdir[3 * i], y = fdir[3 * i + 1], z = fdir[3 * i + 2];
    let a = Math.atan2(y, x) * 180 / Math.PI; if (a < 0) a += 180; if (a >= 180) a -= 180;
    hist[Math.min(17, Math.floor(a / 10))] += weights[i]; hw += weights[i];
    if (three) elev[Math.min(8, Math.floor(Math.asin(Math.min(1, Math.abs(z))) * 180 / Math.PI / 10))] += weights[i];
  }
  // bundling: intensity on the skeleton relative to the cell median
  let skI = 0, skN = 0; for (let i = 0; i < n; i++) if (skel[i]) { skI += vol.data[i] - bg; skN++; }
  // cortical fraction
  let cortical = null;
  const cw = corticalWidth ?? 3 * sp[0];
  if (regionSource !== 'whole image') {
    const dtCell = distanceTransform(region, vol);
    let near = 0, all = 0; for (let i = 0; i < n; i++) if (skel[i]) { all++; if (dtCell[i] <= cw) near++; }
    cortical = all ? near / all : null;
  }
  // radial organisation around a centre
  let c = centre;
  if (!c) {
    if (P.centre === 'brightest') {
      const s = smooth(vol, 4); let best = -Infinity, bi = 0;
      for (let i = 0; i < n; i++) if (region[i] && s[i] > best) { best = s[i]; bi = i; }
      c = coords(vol, bi);
    } else {
      let sx = 0, sy = 0, sz = 0; for (let i = 0; i < n; i++) if (region[i]) { const [x, y, z] = coords(vol, i); sx += x; sy += y; sz += z; }
      c = [sx / regionN, sy / regionN, sz / regionN];
    }
  }
  let rad = 0, rw = 0;
  for (let i = 0; i < n; i++) {
    if (!weights[i]) continue;
    const [x, y, z] = coords(vol, i);
    const vx = (x - c[0]) * sp[0], vy = -(y - c[1]) * sp[1], vz = three ? (z - (c[2] || 0)) * sp[2] : 0, r = Math.hypot(vx, vy, vz);
    if (r < 2 * sp[0]) continue;
    const dot = (fdir[3 * i] * vx + fdir[3 * i + 1] * vy + fdir[3 * i + 2] * vz) / r;
    rad += dot * dot; rw++;
  }
  const radialAlignment = rw ? rad / rw : null, rnd = three ? 1 / 3 : 0.5;
  const summary = {
    dimensions: three ? '3-D' : '2-D', preset,
    cell_size: round(regionSize, 4), mean_coherency: cohW ? round(cohS / cohW, 4) : null,
    order_parameter: round(ord.order, 4), main_direction_deg: round(ord.direction_deg, 2), main_direction_elevation_deg: three ? round(ord.elevation_deg, 2) : null,
    filament_length: round(length, 4), filament_density: round(length / regionSize, 6), filament_segments: segs.length,
    mean_segment_length: round(meanOf(segs), 4), junctions, junctions_per_length: length ? round(junctions / length, 5) : null,
    mean_width: round(meanOf(g.objects.map(o => o.mean_width)), 4),
    bundling_index: skN && cellMedian > 0 ? round((skI / skN) / cellMedian, 4) : null,
    cortical_fraction: round(cortical, 4), radial_alignment: round(radialAlignment, 4),
    radiality: radialAlignment != null ? round((radialAlignment - rnd) / (1 - rnd), 4) : null,
    centre_x: round(c[0], 2), centre_y: round(c[1], 2), centre_z: three ? round(c[2] || 0, 2) : null,
    size_unit: u.size, length_unit: u.length,
  };
  return {
    summary, filamentMask: fil, skeleton: skel, region,
    orientation_histogram: Array.from(hist, (v, k) => ({ from_deg: k * 10, to_deg: k * 10 + 10, fraction: hw ? round(v / hw, 4) : 0 })),
    elevation_histogram: three ? Array.from(elev, (v, k) => ({ from_deg: k * 10, to_deg: k * 10 + 10, fraction: hw ? round(v / hw, 4) : 0 })) : null,
    parameters: { preset, ridge_sigmas_px: rs, gradient_sigma_px: sigmaGrad, window_sigma_px: sw, threshold, min_size_voxels: minSize, cell_region: regionSource, cortical_width: round(cw, 4), centre_rule: centre ? 'given' : P.centre, voxel_spacing: sp, background: round(bg, 3) },
    definitions: CYTO_DEFINITIONS, software: SOFTWARE,
  };
}

export function cytoDynamics(frames, opts = {}, frameInterval = null) {
  const res = frames.map(v => analyseCytoskeleton(v, opts));
  const perFrame = res.map((r, t) => ({ frame: t, time: frameInterval ? round(t * frameInterval) : null, ...r.summary }));
  return { perFrame, trends: trends(perFrame, ['order_parameter', 'mean_coherency', 'filament_length', 'filament_density', 'junctions_per_length', 'mean_width', 'bundling_index', 'cortical_fraction', 'radiality'], frameInterval), results: res };
}
