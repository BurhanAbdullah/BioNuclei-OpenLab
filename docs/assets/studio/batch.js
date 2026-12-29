// Batch: the same outlines, measurements and spot counts for many files, then one row per file.
// Nothing here touches the page, so the tests run it in Node. Status: Experimental, like the tools it uses.

import { getPlane } from './stack.js?v=d332d25910';
import { measureObjects } from './morphology.js?v=ad3f06b0dc';
import { assign, perNucleus } from './foci.js?v=0464e292fc';
import { imageQuality } from './regions.js?v=56b748c1a7';
import { describe, welchT, mannWhitney, hedgesG } from './stats.js?v=da3c4c30c6';
import { addRing } from './cells.js?v=501414d7c7';
import { runTask } from './offload.js?v=c3cc537840';
import { ripleyK, toL } from './ripley.js?v=5a61a37b79';

// Chromatin measures copied into each nucleus row, prefixed chromatin_.
export const CHROMATIN_KEYS = ['domain_count', 'domain_area_fraction', 'signal_fraction_in_domains', 'concentration_index', 'cv', 'peripheral_enrichment', 'glcm_contrast', 'glcm_homogeneity'];

const median = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y), m = (v.length - 1) / 2; return v.length ? (v[Math.floor(m)] + v[Math.ceil(m)]) / 2 : null; };

// The plane to measure: the middle Z plane, or the maximum over Z. Always the first time point.

// One number per image for comparing replicates: the mean of L(r) − r over 20 distances up to R, with
// Ripley's edge correction. Above 0: clustered over that range; below 0: evenly spaced. R is in µm for
// calibrated files, or px when the setting says px; a file that cannot be measured in that unit gets null.
export function clusteringOf(rows, w, h, calibration, { distance, unit = 'µm' }) {
  const um = calibration?.x > 0 && /^(um|µm|μm|micron|microns)$/i.test(calibration.unit || 'µm') ? calibration.x : null;
  const k = unit === 'px' ? 1 : um;
  if (k == null) return { value: null, warning: 'Clustering was not measured: the file has no pixel size in µm, and the distance is in µm.' };
  const W = w * k, H = h * k;
  if (!(distance > 0)) return { value: null, warning: 'Clustering was not measured: the distance must be above zero.' };
  if (rows.length < 3) return { value: null, warning: 'Clustering was not measured: fewer than 3 nuclei.' };
  const radii = Array.from({ length: 20 }, (_, i) => (distance * (i + 1)) / 20);
  const L = toL(ripleyK(rows.map(r => ({ x: r.centroid_x * k, y: r.centroid_y * k })), W, H, radii).K);
  const value = L.reduce((a, l, i) => a + (l - radii[i]), 0) / radii.length;
  return { value, warning: distance > Math.min(W, H) / 2 ? `Clustering up to ${distance} ${unit} is more than half the shorter side of the image, so it rests on few pairs.` : null };
}

export function planeFor(s, c, projection) {
  if (s.sizeZ < 2 || projection !== 'max') return getPlane(s, { c, z: Math.floor((s.sizeZ - 1) / 2), t: 0 });
  const out = getPlane(s, { c, z: 0, t: 0 }).slice(); for (let z = 1; z < s.sizeZ; z++) { const p = getPlane(s, { c, z, t: 0 }); for (let i = 0; i < out.length; i++) if (p[i] > out[i]) out[i] = p[i]; } return out;
}

// settings.method is 'classical', 'methods' (threshold and split chosen in settings.methods) or 'small-net'.
// settings.chromatin: { channel, options } adds chromatin domains per nucleus (chromatin.js), or null. settings.align, .background and .ring are optional steps.
// settings: { nuclearChannel, segmentation, spots: { channel, options } | null, projection }. Channels count from 0.
export async function analyseFile(stack, settings, { signal, segmentSmall = null } = {}) {
  if (settings.align && stack.sizeC > 1) stack = await runTask('align', [stack, { what: 'channels', reference: settings.nuclearChannel, maxShift: settings.align.maxShift ?? 50 }], { signal });
  if (settings.background) stack = await runTask('subtractBackground', [stack, settings.background], { signal });
  const { width: w, height: h } = stack, file = stack.source?.name || 'image', c = settings.nuclearChannel;
  const need = Math.max(c, settings.spots ? settings.spots.channel : 0, settings.chromatin ? settings.chromatin.channel : 0); if (need >= stack.sizeC) throw new Error(`The file has ${stack.sizeC} channel${stack.sizeC === 1 ? '' : 's'}, and channel ${need + 1} was asked for.`);
  const planes = stack.channels.map((_, i) => planeFor(stack, i, settings.projection)), seg = settings.method === 'small-net' ? await (segmentSmall ? segmentSmall(planes[c], w, h, settings.network) : runTask('segmentSmall', [planes[c], w, h, settings.network || {}], { signal })) : settings.method === 'methods' ? await runTask('segmentWith', [planes[c], w, h, settings.methods || {}], { signal }) : await runTask('segmentClassical', [planes[c], w, h, settings.segmentation], { signal });
  const rows = measureObjects(seg.labels, seg.count, w, h, { planes, channelNames: stack.channels.map((ch, i) => ch.name || `Channel ${i + 1}`), calibration: stack.calibration });
  if (settings.ring) addRing(rows, seg.labels, w, h, planes, stack.channels.map((ch, i) => ch.name || `Channel ${i + 1}`), settings.ring);
  let spots = null;
  if (settings.spots) {
    const d = await runTask('detect', [planes[settings.spots.channel], w, h, { ...settings.spots.options, calibration: stack.calibration }], { signal });
    spots = assign(d.spots, seg.labels, w); const per = new Map(perNucleus(spots, seg.labels, w, h, stack.calibration).map(r => [r.nucleus_id, r.spot_count])); for (const r of rows) r.spot_count = per.get(r.object_id) ?? 0;
  }
  let chromatin = null;
  if (settings.chromatin && seg.count) {
    const ch = settings.chromatin, out = await runTask('chromatin', [planes[ch.channel], seg.labels, w, h, { ...(ch.options || {}), calibration: stack.calibration, markerName: stack.channels[ch.channel]?.name || `Channel ${ch.channel + 1}` }], { signal });
    const per = new Map(out.nuclei.map(n => [n.nucleus_id, n]));
    for (const r of rows) { const n = per.get(r.object_id); for (const k of CHROMATIN_KEYS) r[`chromatin_${k}`] = n ? n[k] : null; }
    chromatin = rows.map(r => r.chromatin_domain_count).filter(Number.isFinite);
  }
  const clus = settings.clustering ? clusteringOf(rows, w, h, stack.calibration, settings.clustering) : null;
  const q = imageQuality(planes[c], w, h, stack.dtype), key = Object.keys(rows[0] || {}).filter(k => /^(mean_|nucleus_over_ring_)/.test(k));
  const summary = { file, width: w, height: h, channels: stack.sizeC, z_planes: stack.sizeZ, time_points: stack.sizeT, nuclei: rows.length, nuclei_on_the_edge: rows.filter(r => r.touches_border).length, median_area_px: median(rows.map(r => r.area_px)), median_area_um2: median(rows.map(r => r.area_um2)), median_circularity: median(rows.map(r => r.circularity)),
    ...Object.fromEntries(key.map(k => [`median_${k}`, median(rows.map(r => r[k]))])), ...(spots ? { spots: spots.length, spots_in_nuclei: spots.filter(s => s.nucleus_id).length, mean_spots_per_nucleus: rows.length ? rows.reduce((a, r) => a + r.spot_count, 0) / rows.length : null } : {}),
    ...(chromatin ? { median_chromatin_domains: median(chromatin), mean_chromatin_domains: chromatin.length ? chromatin.reduce((a, b) => a + b, 0) / chromatin.length : null } : {}),
    ...(clus ? { clustering_mean_L_minus_r: clus.value, clustering_distance: settings.clustering.distance, clustering_unit: settings.clustering.unit || 'µm' } : {}),
    signal_to_noise: q.signal_to_noise, saturated_percent: q.saturated_percent, quality_warnings: q.warnings.length };
  return { summary, nuclei: rows.map(r => ({ file, ...r })), warnings: [...q.warnings, ...(seg.warnings || []), ...(clus?.warning ? [clus.warning] : [])] };
}

// Two groups, named by text in the file name. Each file is one sample.
export function groupOf(name, words) { const hit = words.map(w => w.trim()).filter(Boolean).filter(w => name.toLowerCase().includes(w.toLowerCase())); return hit.length === 1 ? hit[0] : null; }
export function compareGroups(summaries, [a, b], measures) {
  return measures.map(k => { const of = g => summaries.filter(s => groupOf(s.file, [a, b]) === g).map(s => s[k]).filter(Number.isFinite), x = of(a), y = of(b), ok = x.length > 1 && y.length > 1, t = ok ? welchT(x, y) : null, u = ok ? mannWhitney(x, y) : null;
    return { measure: k, [`files_${a}`]: x.length, [`files_${b}`]: y.length, [`mean_${a}`]: x.length ? describe(x).mean : null, [`mean_${b}`]: y.length ? describe(y).mean : null, hedges_g: ok ? hedgesG(x, y) : null, welch_p: t && Number.isFinite(t.p) ? t.p : null, mann_whitney_p: u?.p ?? null }; });
}
