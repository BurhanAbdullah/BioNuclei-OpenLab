// Scores nuclear tracking against synthetic movies with known tracks. SYNTHETIC data only.
import { segmentClassical } from '../../docs/assets/studio/morphology.js';
import { frameObjects, trackNuclei } from '../../docs/assets/studio/nuclei-track.js';
import { syntheticMovie } from '../../docs/assets/studio/synthetic-movie.js';

export const SCENARIOS = [
  { name: 'Sparse, slow', movie: {}, track: { maxDistance: 14 } },
  { name: 'Dense', movie: { nuclei: 34, divisions: 6, width: 360, height: 280, radius: 10 }, track: { maxDistance: 14 } },
  { name: 'Fast (moves about half a nucleus per frame)', movie: { speed: 5, nuclei: 12 }, track: { maxDistance: 22 } },
  { name: 'Low signal', movie: { signal: 260, noise: 90 }, track: { maxDistance: 14 } },
  // Expected to fail in part: these show where the method stops working.
  { name: 'Hard: nuclei touch and overlap', movie: { nuclei: 40, divisions: 6, width: 300, height: 230, gap: 0.8 }, track: { maxDistance: 14 } },
  { name: 'Hard: moves more than its own diameter per frame', movie: { speed: 12, nuclei: 18 }, track: { maxDistance: 45 } },
  { name: 'Hard: very low signal', movie: { signal: 70, noise: 110 }, track: { maxDistance: 14 } },
];

export function runScenario(sc, seed) {
  const m = syntheticMovie({ ...sc.movie, seed }), { width: w, height: h } = m, t0 = performance.now();
  const frames = m.planes.map(p => { const s = segmentClassical(p, w, h, { smooth: 1.5, minArea: 60, split: true, minDistance: 8 }); return frameObjects(s.labels, s.count, p, w, h); });
  const tracks = trackNuclei(frames, sc.track), ms = performance.now() - t0;
  // Match each detection to the nearest true nucleus within 8 px, one to one.
  const name = new Map(); let detected = 0, truthN = 0, found = 0;
  frames.forEach((f, t) => {
    const pairs = []; f.forEach((o, i) => m.truth[t].forEach(g => { const d = Math.hypot(o.x - g.x, o.y - g.y); if (d <= 8) pairs.push([d, i, g.id]); }));
    pairs.sort((a, b) => a[0] - b[0]); const ui = new Set(), ug = new Set();
    for (const [, i, g] of pairs) if (!ui.has(i) && !ug.has(g)) { ui.add(i); ug.add(g); name.set(`${t}/${f[i].label}`, g); found++; }
    detected += f.length; truthN += m.truth[t].length;
  });
  const truthLinks = new Set(); let prev = null;
  m.truth.forEach((f, t) => { const ids = new Set(f.map(g => g.id)); if (prev) ids.forEach(g => { if (prev.has(g)) truthLinks.add(`${t}/${g}`); }); prev = ids; });
  let links = 0, good = 0;
  tracks.forEach(tr => tr.points.forEach((p, k) => {
    if (!k || p.t - tr.points[k - 1].t !== 1) return; links++;
    const a = name.get(`${tr.points[k - 1].t}/${tr.points[k - 1].label}`), b = name.get(`${p.t}/${p.label}`);
    if (a && a === b) good++;
  }));
  const kids = new Map(); tracks.forEach(t => { if (t.parent) kids.set(t.parent, [...(kids.get(t.parent) || []), t]); });
  let dGood = 0;
  for (const [pid, ds] of kids) { // right parent and both right daughters, within one frame
    const end = tracks[pid - 1].points.at(-1), gp = name.get(`${end.t}/${end.label}`), gd = ds.map(d => name.get(`${d.points[0].t}/${d.points[0].label}`));
    if (m.divisions.some(v => v.parent === gp && v.daughters.every(x => gd.includes(x)) && Math.abs(v.t - ds[0].points[0].t) <= 1)) dGood++;
  }
  return { detection_precision: found / detected, detection_recall: found / truthN, link_precision: good / links, link_recall: good / truthLinks.size, divisions_true: m.divisions.length, divisions_found: kids.size, divisions_correct: dGood, ms_per_frame: ms / frames.length };
}
export function score(sc, seeds) {
  const runs = seeds.map(s => runScenario(sc, s)), mean = k => +(runs.reduce((a, r) => a + r[k], 0) / runs.length).toFixed(4), sum = k => runs.reduce((a, r) => a + r[k], 0);
  return { name: sc.name, movie: sc.movie, track: sc.track, detection_precision: mean('detection_precision'), detection_recall: mean('detection_recall'), link_precision: mean('link_precision'), link_recall: mean('link_recall'), divisions_true: sum('divisions_true'), divisions_found: sum('divisions_found'), divisions_correct: sum('divisions_correct'), ms_per_frame: +mean('ms_per_frame').toFixed(1) };
}
