// Mitochondrial morphology and its dynamics, in 2-D images or 3-D stacks, and over time.
//
// Segmentation (choose one): a global intensity threshold, a local-contrast threshold, or
// local contrast joined with a tubeness filter for dense networks. The mask is thinned to a
// skeleton, which gives branches, junctions, free ends, loops and lengths for every object.
// Each object is then put in one of five classes by explicit, adjustable rules: punctate,
// large round (swollen), rod, network or donut (a ring, as formed under some stresses).
// Over time, objects in consecutive frames that overlap are linked, which flags candidate
// fission, fusion, donut formation and donut opening events.
//
// Cristae: inside each mitochondrion of an electron micrograph or a super-resolution image,
// cristae are found as thin lines (2-D) or thin sheets (3-D) and measured: number, density,
// spacing along the long axis, regularity, orientation and the fraction of the matrix they occupy.

import {
  smooth, ridgeFilter, thresholdMask, removeSmall, labelVolume, distanceTransform, skeletonize,
  pruneSpurs, skeletonGraph, holesPerObject, shapes, trends, meanOf, sdOf, medianOf, round, units, like, coords,
  eig3, eigvec3, fillHoles,
} from './organelle-core.js?v=6456c7674d';
import { SOFTWARE } from './stack.js?v=d332d25910';

export const MITO_SEGMENTATION = {
  intensity: { label: 'Intensity threshold (Otsu)', help: 'Smooths the image and applies one Otsu threshold. Good for clean images with even illumination.' },
  local: { label: 'Local contrast threshold', help: 'Subtracts a wide local background (Gaussian, 10 x the smoothing) before Otsu, so dim and bright cells are segmented alike. Recommended default.' },
  tubeness: { label: 'Local contrast + tubeness', help: 'Adds pixels found by a multi-scale tubeness (Frangi) filter to the local contrast mask. Helps separate dense, tangled networks. Puncta still come from the local contrast part.' },
};

export const MITO_CLASSES = {
  punctate: 'Small, round fragment: skeleton shorter than the punctate length and elongation below 2',
  large_round: 'Punctate-like but with an equivalent diameter above the swollen diameter (swollen mitochondria)',
  rod: 'Unbranched tubule (no junction, no loop) that is not punctate',
  network: 'Branched object: at least one junction, or loops together with more than two junctions',
  donut: 'Closed ring: at least one loop in the skeleton with at most two junctions. In 2-D the ring must also enclose a hole of at least the minimum hole size.',
};

export const MITO_DEFINITIONS = {
  skeleton_length: 'Length of the skeleton (centre line) in µm when calibrated, otherwise pixels. Sums voxel steps (1, sqrt 2, sqrt 3 times the spacing), which reads about 5 % long on curved paths.',
  branches: 'Skeleton pieces between junctions and free ends',
  junctions: 'Points where three or more branches meet',
  endpoints: 'Free ends of the skeleton',
  loops: 'Independent closed cycles in the skeleton (branches minus nodes plus one per object)',
  mean_width: 'Twice the mean distance from the skeleton to the object edge',
  elongation: 'Major axis divided by minor axis of the second-moment ellipse (ellipsoid in 3-D)',
  fragmentation_index: 'Number of objects per unit of total skeleton length. Rises when a network breaks into pieces.',
  network_connectivity: 'Junctions divided by free ends over the whole image. Higher means a more interconnected network.',
  shape_changes: 'A mitochondrion linked one to one between consecutive frames (no fission or fusion) is followed as the same object, and its class, size, skeleton length, elongation and branches are compared. class_changes counts those whose class changed, for example rod to punctate (fragmentation) or rod to donut.',
  events: 'Objects in consecutive frames are linked when they share at least the minimum overlap (fraction of the smaller object). Candidate events include per-link intersection voxels, coverage of each object, intersection-over-union and centroid displacement; these are segmentation-overlap evidence, not event probabilities. Fission: one object linked to two or more in the next frame. Fusion: two or more linked to one. These are candidates. Movement larger than an object between frames, touching mitochondria and segmentation noise all create false events, so check them in the images.',
};

// ---------- segmentation ----------

export function segmentMitochondria(vol, { method = 'local', sigma = 1, minSize = 4, tubeSigmas = [1, 1.5, 2], polarity = 'bright', threshold = 'otsu' } = {}) {
  let v = smooth(vol, sigma);
  if (polarity === 'dark') for (let i = 0; i < v.length; i++) v[i] = -v[i];
  if (method === 'local' || method === 'tubeness') {
    const bg = smooth(like(vol, v), Math.max(5, 10 * sigma));
    for (let i = 0; i < v.length; i++) v[i] -= bg[i];
  }
  let { mask, threshold: t } = thresholdMask(v, threshold);
  if (method === 'tubeness') {
    const { response } = ridgeFilter(vol, { sigmas: tubeSigmas, polarity });
    const r = thresholdMask(response, 'otsu');
    for (let i = 0; i < mask.length; i++) mask[i] = mask[i] || (r.mask[i] && v[i] > 0) ? 1 : 0;
  }
  mask = removeSmall(mask, vol, minSize);
  return { mask, threshold: t };
}

// ---------- per-frame analysis ----------

export function analyseMitochondria(vol, {
  method = 'local', sigma = 1, minSize = 4, tubeSigmas = [1, 1.5, 2], polarity = 'bright', threshold = 'otsu',
  pruneLength = null, punctateLength = null, swollenDiameter = null, minHoleSize = 4, mask: given = null,
} = {}) {
  const u = units(vol), sp = vol.spacing, px = sp[0];
  const pl = punctateLength ?? 6 * px, sw = swollenDiameter ?? 8 * px, pr = pruneLength ?? 3 * px;
  const mask = given || segmentMitochondria(vol, { method, sigma, minSize, tubeSigmas, polarity, threshold }).mask;
  const { labels, count } = labelVolume(mask, vol);
  const dt = distanceTransform(mask, vol);
  const skel = pruneSpurs(skeletonize(mask, vol), vol, pr);
  const graph = skeletonGraph(skel, vol, { dt });
  const shp = shapes(labels, count, vol);
  const holes = vol.d === 1 ? holesPerObject(labels, count, vol.w, vol.h) : null;
  // map skeleton pieces to objects (a thinned object can, rarely, split into several pieces)
  const per = Array.from({ length: count + 1 }, () => ({ length: 0, branches: 0, junctions: 0, endpoints: 0, loops: 0, branch_lengths: [], widths: [] }));
  for (const o of graph.objects) {
    const lab = labels[o.voxels[0]]; if (!lab) continue;
    const p = per[lab];
    p.length += o.length; p.branches += o.branches; p.junctions += o.junctions; p.endpoints += o.endpoints; p.loops += o.loops;
    p.branch_lengths.push(...o.branch_lengths); if (o.mean_width != null) p.widths.push(o.mean_width);
  }
  const voxelSize = sp[0] * sp[1] * (vol.d > 1 ? sp[2] : 1);
  const objects = [];
  for (let id = 1; id <= count; id++) {
    const s = shp[id], p = per[id]; if (!s) continue;
    const holeList = holes ? holes[id].areas.filter(a => a >= minHoleSize) : [];
    const eqDiam = vol.d > 1 ? Math.cbrt(6 * s.size / Math.PI) : 2 * Math.sqrt(s.size / Math.PI);
    let cls;
    const ringLike = p.loops >= 1 && p.junctions <= 2 && (vol.d > 1 || holeList.length >= 1);
    if (ringLike) cls = 'donut';
    else if (p.junctions >= 1) cls = 'network';
    else if (p.length < pl && s.elongation < 2) cls = eqDiam > sw ? 'large_round' : 'punctate';
    else cls = 'rod';
    objects.push({
      object_id: id, class: cls, centroid_x: round(s.cx, 2), centroid_y: round(s.cy, 2), centroid_z: round(s.cz, 2),
      size: round(s.size, 5), voxels: s.voxels, equivalent_diameter: round(eqDiam, 4),
      skeleton_length: round(p.length, 4), branches: p.branches, junctions: p.junctions, endpoints: p.endpoints, loops: p.loops,
      holes_2d: holes ? holeList.length : null, hole_size_2d: holes ? round(holeList.reduce((a, b) => a + b, 0) * sp[0] * sp[1], 5) : null,
      mean_branch_length: round(meanOf(p.branch_lengths), 4), mean_width: round(meanOf(p.widths), 4),
      elongation: round(s.elongation, 3), major_axis: round(s.major, 4), minor_axis: round(s.minor, 4),
    });
  }
  const byClass = {}; for (const c of Object.keys(MITO_CLASSES)) byClass[c] = objects.filter(o => o.class === c);
  const totalSize = objects.reduce((s, o) => s + o.size, 0), totalLen = objects.reduce((s, o) => s + o.skeleton_length, 0);
  const J = objects.reduce((s, o) => s + o.junctions, 0), E = objects.reduce((s, o) => s + o.endpoints, 0);
  const summary = {
    dimensions: vol.d > 1 ? '3-D' : '2-D', objects: objects.length,
    ...Object.fromEntries(Object.keys(MITO_CLASSES).map(c => [`count_${c}`, byClass[c].length])),
    ...Object.fromEntries(Object.keys(MITO_CLASSES).map(c => [`size_fraction_${c}`, totalSize ? round(byClass[c].reduce((s, o) => s + o.size, 0) / totalSize) : null])),
    total_size: round(totalSize, 4), total_skeleton_length: round(totalLen, 4),
    mean_object_size: round(meanOf(objects.map(o => o.size)), 5), mean_branch_length: round(meanOf(objects.flatMap(o => per[o.object_id].branch_lengths)), 4),
    mean_width: round(meanOf(objects.map(o => o.mean_width)), 4), mean_elongation: round(meanOf(objects.map(o => o.elongation)), 3),
    branches_per_network: byClass.network.length ? round(meanOf(byClass.network.map(o => o.branches)), 2) : null,
    fragmentation_index: totalLen ? round(objects.length / totalLen, 5) : null,
    network_connectivity: E ? round(J / E, 4) : null,
    size_unit: u.size, length_unit: u.length, fragmentation_unit: `objects per ${u.length}`,
  };
  return {
    objects, summary, labels, count, skeleton: skel, mask,
    parameters: { method, smoothing_sigma_px: sigma, threshold, min_size_voxels: minSize, tube_sigmas_px: method === 'tubeness' ? tubeSigmas : null, polarity, spur_prune_length: round(pr, 4), punctate_length: round(pl, 4), swollen_diameter: round(sw, 4), min_hole_size_px: vol.d === 1 ? minHoleSize : null, voxel_spacing: sp, connectivity: vol.d > 1 ? 26 : 8, voxel_size: round(voxelSize, 8) },
    definitions: { ...MITO_DEFINITIONS, classes: MITO_CLASSES }, software: SOFTWARE,
  };
}

// ---------- dynamics ----------

// Overlap links between the objects of two consecutive frames.
export function overlapLinks(a, b, { minOverlap = 0.2 } = {}) {
  const pairs = new Map(), sa = new Int32Array(a.count + 1), sb = new Int32Array(b.count + 1);
  for (let i = 0; i < a.labels.length; i++) {
    const la = a.labels[i], lb = b.labels[i];
    if (la) sa[la]++; if (lb) sb[lb]++;
    if (la && lb) { const k = String(la) + ':' + String(lb); pairs.set(k, (pairs.get(k) || 0) + 1); }
  }
  const links = [];
  for (const [key, n] of pairs) {
    const [la, lb] = key.split(':').map(Number);
    if (n < minOverlap * Math.min(sa[la], sb[lb])) continue;
    const fromFraction = n / sa[la], toFraction = n / sb[lb];
    const iou = n / (sa[la] + sb[lb] - n);
    const smallerFraction = n / Math.min(sa[la], sb[lb]);
    // Fractions are evidence about the segmentation overlap, not event probabilities.
    links.push([la, lb, n, fromFraction, toFraction, iou, smallerFraction]);
  }
  return links;
}

export function mitoDynamics(frameResults, { minOverlap = 0.2, frameInterval = null } = {}) {
  const events = [], transitions = [];
  for (let t = 0; t + 1 < frameResults.length; t++) {
    const A = frameResults[t], B = frameResults[t + 1];
    const links = overlapLinks(A, B, { minOverlap });
    const succ = new Map(), pred = new Map();
    for (const [la, lb] of links) { (succ.get(la) || succ.set(la, []).get(la)).push(lb); (pred.get(lb) || pred.set(lb, []).get(lb)).push(la); }
    const clsA = new Map(A.objects.map(o => [o.object_id, o])), clsB = new Map(B.objects.map(o => [o.object_id, o]));
    const spacing = A.parameters?.voxel_spacing || [1, 1, 1];
    const evidenceFor = (la, lb) => {
      const link = links.find(x => x[0] === la && x[1] === lb), oa = clsA.get(la), ob = clsB.get(lb);
      if (!link || !oa || !ob) return null;
      const displacement = Math.hypot((ob.centroid_x - oa.centroid_x) * spacing[0], (ob.centroid_y - oa.centroid_y) * spacing[1], (ob.centroid_z - oa.centroid_z) * spacing[2]);
      return { from_object: la, to_object: lb, intersection_voxels: link[2],
        fraction_of_from_object: round(link[3], 4), fraction_of_to_object: round(link[4], 4),
        intersection_over_union: round(link[5], 4), overlap_fraction_of_smaller: round(link[6], 4),
        centroid_displacement: round(displacement, 4) };
    };
    for (const [la, lbs] of succ) if (lbs.length >= 2) events.push({ type: 'fission', from_frame: t, to_frame: t + 1, from_objects: [la], to_objects: lbs, overlap_evidence: lbs.map(lb => evidenceFor(la, lb)).filter(Boolean), x: clsA.get(la)?.centroid_x, y: clsA.get(la)?.centroid_y, z: clsA.get(la)?.centroid_z });
    for (const [lb, las] of pred) if (las.length >= 2) events.push({ type: 'fusion', from_frame: t, to_frame: t + 1, from_objects: las, to_objects: [lb], overlap_evidence: las.map(la => evidenceFor(la, lb)).filter(Boolean), x: clsB.get(lb)?.centroid_x, y: clsB.get(lb)?.centroid_y, z: clsB.get(lb)?.centroid_z });
    for (const [lb, las] of pred) {
      const ob = clsB.get(lb); if (!ob) continue;
      const wasDonut = las.some(la => clsA.get(la)?.class === 'donut');
      if (ob.class === 'donut' && !wasDonut) events.push({ type: 'donut_formation', from_frame: t, to_frame: t + 1, from_objects: las, to_objects: [lb], overlap_evidence: las.map(la => evidenceFor(la, lb)).filter(Boolean), x: ob.centroid_x, y: ob.centroid_y, z: ob.centroid_z });
    }
    // Shape changes of single mitochondria: objects linked one to one (no fission or fusion)
    // are the same mitochondrion in both frames, so their class, size, length and elongation
    // can be compared directly.
    for (const [la, lbs] of succ) {
      if (lbs.length !== 1 || (pred.get(lbs[0]) || []).length !== 1) continue;
      const oa = clsA.get(la), ob = clsB.get(lbs[0]); if (!oa || !ob) continue;
      transitions.push({ from_frame: t, to_frame: t + 1, from_object: la, to_object: lbs[0], from_class: oa.class, to_class: ob.class, class_changed: oa.class !== ob.class,
        size_change: round(ob.size - oa.size, 5), skeleton_length_change: round(ob.skeleton_length - oa.skeleton_length, 4), elongation_change: round(ob.elongation - oa.elongation, 3), branches_change: ob.branches - oa.branches, overlap_evidence: evidenceFor(la, lbs[0]),
        x: ob.centroid_x, y: ob.centroid_y, z: ob.centroid_z });
    }
    for (const [la, lbs] of succ) {
      const oa = clsA.get(la); if (!oa || oa.class !== 'donut') continue;
      if (!lbs.some(lb => clsB.get(lb)?.class === 'donut')) events.push({ type: 'donut_opening', from_frame: t, to_frame: t + 1, from_objects: [la], to_objects: lbs, overlap_evidence: lbs.map(lb => evidenceFor(la, lb)).filter(Boolean), x: oa.centroid_x, y: oa.centroid_y, z: oa.centroid_z });
    }
  }
  const perFrame = frameResults.map((r, t) => ({ frame: t, time: frameInterval ? round(t * frameInterval) : null, ...r.summary,
    fission: events.filter(e => e.type === 'fission' && e.to_frame === t).length, fusion: events.filter(e => e.type === 'fusion' && e.to_frame === t).length }));
  const keys = ['objects', 'count_punctate', 'count_rod', 'count_network', 'count_donut', 'count_large_round', 'total_skeleton_length', 'mean_branch_length', 'fragmentation_index', 'network_connectivity', 'mean_width', 'size_fraction_network', 'size_fraction_donut'];
  const steps = Math.max(1, frameResults.length - 1), minutes = frameInterval ? steps * frameInterval / 60 : null;
  const count = type => events.filter(e => e.type === type).length;
  const changed = transitions.filter(x => x.class_changed);
  const transitionCounts = {};
  for (const x of changed) { const k = `${x.from_class} to ${x.to_class}`; transitionCounts[k] = (transitionCounts[k] || 0) + 1; }
  return {
    events, transitions, transitionCounts, perFrame, trends: trends(perFrame, keys, frameInterval),
    summary: {
      followed_one_to_one: transitions.length, class_changes: changed.length,
      frames: frameResults.length, fission_events: count('fission'), fusion_events: count('fusion'), donut_formations: count('donut_formation'), donut_openings: count('donut_opening'),
      fission_per_minute: minutes ? round(count('fission') / minutes) : null, fusion_per_minute: minutes ? round(count('fusion') / minutes) : null,
      fission_to_fusion_ratio: count('fusion') ? round(count('fission') / count('fusion'), 3) : null,
    },
    parameters: { min_overlap_fraction_of_smaller_object: minOverlap, frame_interval_s: frameInterval },
  };
}

// ---------- cristae ----------

export const CRISTAE_DEFINITIONS = {
  cristae_count: 'Separate cristae found inside the mitochondrion, away from its edge',
  cristae_density: 'Cristae per µm² of mitochondrial area (2-D) or per µm³ of volume (3-D), per pixel or voxel when uncalibrated',
  cristae_length_density: '2-D: total crista skeleton length divided by mitochondrial area',
  cristae_fraction: 'Pixels (voxels) of the cristae mask divided by those of the mitochondrion',
  spacing: 'Distances between neighbouring crista centroids projected on the long axis of the mitochondrion',
  spacing_cv: 'Coefficient of variation of the spacing. Low values mean regularly stacked cristae.',
  orientation_to_axis: 'Angle between each crista and the long axis of the mitochondrion, 0 to 90 degrees. Lamellar cristae across the organelle read near 90, longitudinal cristae near 0. In 3-D the angle is between the crista plane and the axis.',
  changes_over_time: 'With several time points, each mitochondrion is followed one to one by overlap between consecutive frames and the change in its cristae count, density, matrix fraction, spacing and angle is reported. Mitochondria that split, merge or move more than their own size are not followed.',
  boundary_parallel: 'Pieces lying parallel to the mitochondrial edge at almost constant depth are taken as the boundary membrane and dropped (on by default). Concentric, onion-like cristae are also parallel to the edge, so switch this off when you expect them.',
  note: 'Cristae need electron microscopy (TEM, FIB-SEM, electron tomography) or super-resolution (STED, SIM at best near its limit). Confocal images cannot resolve them, and the numbers would be meaningless.',
};

// polarity 'dark': cristae membranes darker than the matrix (typical TEM). 'bright': cristae
// brighter (membrane dyes or inner-membrane markers in STED or SIM).
// mitoLabels: optional label image of mitochondria (otherwise found by a smooth threshold).
export function analyseCristae(vol, {
  mitoLabels = null, mitoPolarity = 'bright', mitoSigma = 3, minMitoSize = 100,
  polarity = 'dark', sigmas = [1, 1.5], edgeExclusion = 2, minCristaSize = 4, threshold = 'otsu',
  dropBoundaryParallel = true, parallelSpread = 0.3,
} = {}) {
  const sp = vol.spacing, three = vol.d > 1, u = units(vol);
  let labels = mitoLabels, count = 0;
  if (!labels) {
    let s = smooth(vol, mitoSigma); if (mitoPolarity === 'dark') for (let i = 0; i < s.length; i++) s[i] = -s[i];
    const { mask } = thresholdMask(s, 'otsu');
    // Mitochondria are solid: fill the matrix inside a bright (or dark) outline.
    ({ labels, count } = labelVolume(fillHoles(removeSmall(mask, vol, minMitoSize), vol), vol));
  } else { for (let i = 0; i < labels.length; i++) if (labels[i] > count) count = labels[i]; }
  const mitoMask = Uint8Array.from(labels, l => (l ? 1 : 0));
  const dt = distanceTransform(mitoMask, vol);
  const { response } = ridgeFilter(vol, { sigmas, polarity, shape: three ? 'sheet' : 'tube' });
  const inner = Uint8Array.from(dt, (d, i) => (labels[i] && d > edgeExclusion * sp[0] ? 1 : 0));
  const shp = shapes(labels, count, vol);
  const cristaMask = new Uint8Array(labels.length);
  const rows = [], allCristae = [];
  // Bounding box of every mitochondrion, so each is analysed in its own small crop.
  const W = vol.w, Hh = vol.h, plane = W * Hh, box = Array.from({ length: count + 1 }, () => [Infinity, Infinity, Infinity, -1, -1, -1]);
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]; if (!l) continue;
    const z = Math.floor(i / plane), r = i - z * plane, y = Math.floor(r / W), x = r - y * W, b = box[l];
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (z < b[2]) b[2] = z; if (x > b[3]) b[3] = x; if (y > b[4]) b[4] = y; if (z > b[5]) b[5] = z;
  }
  for (let id = 1; id <= count; id++) {
    const m = shp[id]; if (!m) continue;
    const [x0, y0, z0, x1, y1, z1] = box[id], cw = x1 - x0 + 1, ch = y1 - y0 + 1, cd = z1 - z0 + 1;
    const cv = { w: cw, h: ch, d: cd, spacing: sp }, n = cw * ch * cd, map = new Int32Array(n);
    for (let z = 0; z < cd; z++) for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) map[(z * ch + y) * cw + x] = (z + z0) * plane + (y + y0) * W + (x + x0);
    const resp = Float64Array.from(map, g => response[g]), dtC = Float64Array.from(map, g => (labels[g] === id ? dt[g] : 0));
    const region = Uint8Array.from(map, g => (labels[g] === id && inner[g] ? 1 : 0));
    let regionN = 0; for (const v of region) regionN += v;
    if (regionN < 4) continue;
    const { mask } = thresholdMask(resp, threshold, region);
    // keep only voxels with a real response
    for (let i = 0; i < mask.length; i++) if (mask[i] && resp[i] <= 0) mask[i] = 0;
    const clean = removeSmall(mask, cv, minCristaSize);
    const { labels: cl, count: cn } = labelVolume(clean, cv);
    // Cristae cross the matrix, so the depth (distance from the mitochondrial edge) along a
    // crista spans a good part of the half-width. Pieces of the boundary membrane run parallel
    // to the edge at an almost constant depth. A piece whose depth spread (90th minus 10th
    // percentile) is below parallelSpread x the deepest point of the mitochondrion is dropped.
    // Concentric (onion-like) cristae are parallel to the edge too: switch this off for them.
    let maxDepth = 0; for (let i = 0; i < n; i++) if (dtC[i] > maxDepth) maxDepth = dtC[i];
    let dropped = 0;
    if (dropBoundaryParallel && cn) {
      const depths = Array.from({ length: cn + 1 }, () => []);
      for (let i = 0; i < n; i++) if (cl[i]) depths[cl[i]].push(dtC[i]);
      for (let k = 1; k <= cn; k++) {
        const dd = depths[k].sort((p, q) => p - q); if (!dd.length) continue;
        const spread = dd[Math.floor(0.9 * (dd.length - 1))] - dd[Math.floor(0.1 * (dd.length - 1))];
        if (spread < parallelSpread * maxDepth) { for (let i = 0; i < n; i++) if (cl[i] === k) { cl[i] = 0; clean[i] = 0; } dropped++; }
      }
    }
    for (let i = 0; i < n; i++) if (clean[i]) cristaMask[map[i]] = 1;
    const cs = shapes(cl, cn, cv);
    let skelLen = null;
    if (!three) { const sk = skeletonize(clean, cv); skelLen = skeletonGraph(sk, cv).objects.reduce((t, o) => t + o.length, 0); }
    const axis = m.axis, ax = [axis[0], -axis[1], axis[2]]; // back to image coordinates (y down)
    const cr = [];
    for (let k = 1; k <= cn; k++) {
      const c = cs[k]; if (!c) continue;
      // crista direction: 2-D the major axis of the crista; 3-D the plane normal (minor axis)
      let angle;
      const vox = []; for (let i = 0; i < n; i++) if (cl[i] === k) vox.push(i);
      const cov = covariance(vox, cv);
      if (!three) {
        const t = Math.sqrt(((cov[0] - cov[1]) / 2) ** 2 + cov[3] ** 2), l1 = (cov[0] + cov[1]) / 2 + t;
        const v = Math.abs(cov[3]) > 1e-12 ? [l1 - cov[1], cov[3]] : (cov[0] >= cov[1] ? [1, 0] : [0, 1]);
        const nv = Math.hypot(...v), cos = Math.abs((v[0] * ax[0] + v[1] * ax[1]) / nv);
        angle = Math.acos(Math.min(1, cos)) * 180 / Math.PI;
      } else {
        const ev = eig3(cov[0], cov[1], cov[2], cov[3], cov[4], cov[5]);
        const nrm = eigvec3(cov[0], cov[1], cov[2], cov[3], cov[4], cov[5], ev[2]);
        const cos = Math.abs(nrm[0] * ax[0] + nrm[1] * ax[1] + nrm[2] * ax[2]);
        angle = 90 - Math.acos(Math.min(1, cos)) * 180 / Math.PI; // plane angle to the axis
      }
      const gx = c.cx + x0, gy = c.cy + y0, gz = (three ? c.cz : 0) + z0;
      const pos = ((gx - m.cx) * sp[0]) * ax[0] + ((gy - m.cy) * sp[1]) * ax[1] + ((gz - m.cz) * sp[2]) * ax[2];
      cr.push({ mito_id: id, crista_id: cr.length + 1, centroid_x: round(gx, 2), centroid_y: round(gy, 2), centroid_z: round(gz, 2), size: round(c.size, 5), length: round(c.major, 4), angle_to_axis_deg: round(angle, 2), axial_position: round(pos, 4) });
    }
    const positions = cr.map(c => c.axial_position).sort((a, b) => a - b), spacing = positions.slice(1).map((p, i) => p - positions[i]);
    let cristaVox = 0; for (const v of clean) cristaVox += v;
    rows.push({
      mito_id: id, mito_size: round(m.size, 5), mito_length: round(m.major, 4), mito_width: round(m.minor, 4),
      cristae_count: cr.length, cristae_density: round(cr.length / m.size, 5),
      cristae_length_density: skelLen != null ? round(skelLen / m.size, 5) : null,
      cristae_fraction: round(cristaVox / m.voxels, 4),
      mean_crista_length: round(meanOf(cr.map(c => c.length)), 4), mean_crista_size: round(meanOf(cr.map(c => c.size)), 5),
      mean_spacing: round(meanOf(spacing), 4), spacing_cv: meanOf(spacing) ? round(sdOf(spacing) / meanOf(spacing), 4) : null,
      mean_angle_to_axis_deg: round(meanOf(cr.map(c => c.angle_to_axis_deg)), 2),
      boundary_parallel_pieces_dropped: dropped,
    });
    allCristae.push(...cr);
  }
  return {
    mitochondria: rows, cristae: allCristae, cristaMask, mitoLabels: labels,
    summary: {
      dimensions: three ? '3-D' : '2-D', mitochondria: rows.length, cristae: allCristae.length,
      mean_cristae_per_mito: round(meanOf(rows.map(r => r.cristae_count)), 3), mean_cristae_density: round(meanOf(rows.map(r => r.cristae_density)), 5),
      mean_cristae_fraction: round(meanOf(rows.map(r => r.cristae_fraction)), 4), mean_spacing: round(meanOf(rows.map(r => r.mean_spacing)), 4),
      median_angle_to_axis_deg: round(medianOf(allCristae.map(c => c.angle_to_axis_deg)), 2),
      size_unit: u.size, length_unit: u.length, density_unit: `per ${u.size}`,
    },
    parameters: { polarity, structure: three ? 'sheets (3-D plate filter)' : 'lines (2-D tubeness)', sigmas_px: sigmas, edge_exclusion_px: edgeExclusion, min_crista_voxels: minCristaSize, threshold, drop_boundary_parallel: dropBoundaryParallel, parallel_spread_fraction: parallelSpread, mito_source: mitoLabels ? 'given labels' : `smoothed (sigma ${mitoSigma}) Otsu threshold, ${mitoPolarity} mitochondria`, voxel_spacing: sp },
    definitions: CRISTAE_DEFINITIONS, software: SOFTWARE,
  };
}

// Covariance [xx, yy, zz, xy, yz, xz] of voxel positions in physical units.
function covariance(vox, vol) {
  const sp = vol.spacing; let n = 0, mx = 0, my = 0, mz = 0;
  const P = vox.map(i => { const [x, y, z] = coords(vol, i); return [x * sp[0], y * sp[1], z * sp[2]]; });
  for (const [x, y, z] of P) { n++; mx += x; my += y; mz += z; }
  mx /= n; my /= n; mz /= n;
  const c = [0, 0, 0, 0, 0, 0];
  for (const [x, y, z] of P) { const a = x - mx, b = y - my, d = z - mz; c[0] += a * a; c[1] += b * b; c[2] += d * d; c[3] += a * b; c[4] += b * d; c[5] += a * d; }
  return c.map(v => v / n);
}

// Cristae over time. Mitochondria in consecutive frames are linked one to one by overlap
// (as for mitochondrial events), and the cristae of each linked mitochondrion are compared:
// change in count, density, matrix fraction, spacing and angle. frameResults are outputs of
// analyseCristae for each time point.
export function cristaeDynamics(frameResults, { minOverlap = 0.3, frameInterval = null } = {}) {
  const changes = [];
  const asLabels = r => { let c = 0; for (const l of r.mitoLabels) if (l > c) c = l; return { labels: r.mitoLabels, count: c }; };
  for (let t = 0; t + 1 < frameResults.length; t++) {
    const A = frameResults[t], B = frameResults[t + 1];
    const links = overlapLinks(asLabels(A), asLabels(B), { minOverlap });
    const nA = new Map(), nB = new Map();
    for (const [la, lb] of links) { nA.set(la, (nA.get(la) || 0) + 1); nB.set(lb, (nB.get(lb) || 0) + 1); }
    const ra = new Map(A.mitochondria.map(m => [m.mito_id, m])), rb = new Map(B.mitochondria.map(m => [m.mito_id, m]));
    for (const [la, lb] of links) {
      if (nA.get(la) !== 1 || nB.get(lb) !== 1) continue;
      const a = ra.get(la), b = rb.get(lb); if (!a || !b) continue;
      const d = (k, dd = 4) => (a[k] != null && b[k] != null ? round(b[k] - a[k], dd) : null);
      changes.push({ from_frame: t, to_frame: t + 1, from_mito: la, to_mito: lb, cristae_from: a.cristae_count, cristae_to: b.cristae_count,
        cristae_count_change: b.cristae_count - a.cristae_count, cristae_density_change: d('cristae_density', 6), cristae_fraction_change: d('cristae_fraction'),
        mean_spacing_change: d('mean_spacing'), spacing_cv_change: d('spacing_cv'), mean_angle_change: d('mean_angle_to_axis_deg', 2) });
    }
  }
  const perFrame = frameResults.map((r, t) => ({ frame: t, time: frameInterval ? round(t * frameInterval) : null, ...r.summary }));
  return {
    changes, perFrame, trends: trends(perFrame, ['cristae', 'mean_cristae_per_mito', 'mean_cristae_density', 'mean_cristae_fraction', 'mean_spacing', 'median_angle_to_axis_deg'], frameInterval),
    summary: { mitochondria_followed: changes.length, with_fewer_cristae: changes.filter(c => c.cristae_count_change < 0).length, with_more_cristae: changes.filter(c => c.cristae_count_change > 0).length },
    parameters: { min_overlap_fraction_of_smaller_mitochondrion: minOverlap, frame_interval_s: frameInterval },
  };
}
