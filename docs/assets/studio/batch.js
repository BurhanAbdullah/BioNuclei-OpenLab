// Batch: the same outlines, measurements and spot counts for many files, then one row per file.
// Nothing here touches the page, so the tests run it in Node. Status: Experimental, like the tools it uses.

import { getPlane } from './stack.js?v=80ede77285';
import { measureObjects } from './morphology.js?v=7299faa9c0';
import { assign, perNucleus } from './foci.js?v=03caeac824';
import { imageQuality } from './regions.js?v=56b748c1a7';
import { describe, welchT, mannWhitney, hedgesG } from './stats.js?v=da3c4c30c6';
import { addRing } from './cells.js?v=a08c73d291';
import { runTask } from './offload.js?v=e646af7655';

// Chromatin measures copied into each nucleus row, prefixed chromatin_.
export const CHROMATIN_KEYS = ['domain_count', 'domain_area_fraction', 'signal_fraction_in_domains', 'concentration_index', 'cv', 'peripheral_enrichment', 'glcm_contrast', 'glcm_homogeneity'];

const median = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y), m = (v.length - 1) / 2; return v.length ? (v[Math.floor(m)] + v[Math.ceil(m)]) / 2 : null; };

// The plane to measure: the middle Z plane, or the maximum over Z. Always the first time point.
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
  const q = imageQuality(planes[c], w, h, stack.dtype), key = Object.keys(rows[0] || {}).filter(k => /^(mean_|nucleus_over_ring_)/.test(k));
  const summary = { file, width: w, height: h, channels: stack.sizeC, z_planes: stack.sizeZ, time_points: stack.sizeT, nuclei: rows.length, nuclei_on_the_edge: rows.filter(r => r.touches_border).length, median_area_px: median(rows.map(r => r.area_px)), median_area_um2: median(rows.map(r => r.area_um2)), median_circularity: median(rows.map(r => r.circularity)),
    ...Object.fromEntries(key.map(k => [`median_${k}`, median(rows.map(r => r[k]))])), ...(spots ? { spots: spots.length, spots_in_nuclei: spots.filter(s => s.nucleus_id).length, mean_spots_per_nucleus: rows.length ? rows.reduce((a, r) => a + r.spot_count, 0) / rows.length : null } : {}),
    ...(chromatin ? { median_chromatin_domains: median(chromatin), mean_chromatin_domains: chromatin.length ? chromatin.reduce((a, b) => a + b, 0) / chromatin.length : null } : {}),
    signal_to_noise: q.signal_to_noise, saturated_percent: q.saturated_percent, quality_warnings: q.warnings.length };
  return { summary, nuclei: rows.map(r => ({ file, ...r })), warnings: [...q.warnings, ...(seg.warnings || [])] };
}

// Two groups, named by text in the file name. Each file is one sample.
export function groupOf(name, words) { const hit = words.map(w => w.trim()).filter(Boolean).filter(w => name.toLowerCase().includes(w.toLowerCase())); return hit.length === 1 ? hit[0] : null; }
export function compareGroups(summaries, [a, b], measures) {
  return measures.map(k => { const of = g => summaries.filter(s => groupOf(s.file, [a, b]) === g).map(s => s[k]).filter(Number.isFinite), x = of(a), y = of(b), ok = x.length > 1 && y.length > 1, t = ok ? welchT(x, y) : null, u = ok ? mannWhitney(x, y) : null;
    return { measure: k, [`files_${a}`]: x.length, [`files_${b}`]: y.length, [`mean_${a}`]: x.length ? describe(x).mean : null, [`mean_${b}`]: y.length ? describe(y).mean : null, hedges_g: ok ? hedgesG(x, y) : null, welch_p: t && Number.isFinite(t.p) ? t.p : null, mann_whitney_p: u?.p ?? null }; });
}
