// Nuclear tracking in a time-lapse: one 2-D plane per time point. EXPERIMENTAL.
// Each frame is segmented, nuclei are linked between frames by minimum-cost assignment
// (the same tested linker the lysosome module uses), and a track that splits into two
// similar, smaller nuclei is reported as a division candidate for a person to check.
// This is offline analysis of a saved file. It is not live tracking.

import { track, trackMetrics } from './lysosome.js?v=8accb89a72';

export const TRACK_LIMITS = [
  'Checked on synthetic time-lapses only. Accuracy on your images is not known.',
  'A division is a candidate from size and position, not a confirmed mitosis.',
  'Errors in the outlines carry over into the tracks. Nuclei that touch or overlap can swap identity.',
  'Cell death, migration type and other biological events are not classified.',
];

// Centroid, area, mean intensity and edge contact of each label.
export function frameObjects(labels, count, plane, w, h) {
  const a = Array.from({ length: count + 1 }, () => ({ n: 0, x: 0, y: 0, s: 0, edge: false }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = labels[i]; if (!l) continue;
    const o = a[l]; o.n++; o.x += x; o.y += y; o.s += plane[i];
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) o.edge = true;
  }
  return a.slice(1).map((o, k) => ({ label: k + 1, x: o.x / o.n, y: o.y / o.n, z: 0, size: o.n, intensity: o.s / o.n, elongation: null, edge: o.edge }));
}

const median = v => { const s = [...v].sort((a, b) => a - b), m = (s.length - 1) / 2; return s.length ? (s[Math.floor(m)] + s[Math.ceil(m)]) / 2 : NaN; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// frames: arrays from frameObjects. Distances are in pixels. Returns lineage tracks
// [{ id, parent, points }] with ids from 1, parents before daughters.
export function trackNuclei(frames, { maxDistance = 20, maxGap = 1, divisionDistance = null, minTrack = 1 } = {}) {
  const near = divisionDistance ?? maxDistance * 1.5;
  const segs = track(frames, { maxDistance, maxGap, predict: false }).map(points => ({ points, parent: null }));
  const at = (s, t) => s.points.find(p => p.t === t);
  const sizeBefore = (s, t) => median(s.points.filter(p => p.t < t && p.t >= t - 3).map(p => p.size));
  // Two daughters: similar in size, both smaller than the parent, together about its size.
  const fits = (parent, a, b) => {
    const r = a.size / b.size, sum = (a.size + b.size) / parent;
    return r > 0.5 && r < 2 && a.size < 0.85 * parent && b.size < 0.85 * parent && sum > 0.6 && sum < 1.5;
  };
  const divisions = [], cands = [];
  segs.forEach((b, ib) => {
    const t = b.points[0].t; if (t === 0) return;
    const pb = b.points[0];
    segs.forEach((a, ia) => {
      if (ia === ib) return;
      const before = at(a, t - 1); if (!before || dist(before, pb) > near) return;
      const pa = at(a, t), size = sizeBefore(a, t);
      if (pa) { if (fits(size, pa, pb) && dist(before, pa) <= near) cands.push({ cost: dist(before, pa) + dist(before, pb), t, parent: ia, kids: [ia, ib], splits: true }); }
      else if (a.points.at(-1).t === t - 1) {
        segs.forEach((c, ic) => {
          if (ic <= ib || ic === ia || c.points[0].t !== t) return;
          if (dist(before, c.points[0]) <= near && fits(size, pb, c.points[0])) cands.push({ cost: dist(before, pb) + dist(before, c.points[0]), t, parent: ia, kids: [ib, ic], splits: false });
        });
      }
    });
  });
  cands.sort((x, y) => x.cost - y.cost);
  const used = new Set();
  for (const c of cands) {
    const keys = [`p${c.parent}@${c.t}`, ...c.kids.map(k => `k${k}@${c.t}`)];
    if (keys.some(k => used.has(k))) continue;
    keys.forEach(k => used.add(k)); divisions.push(c);
  }
  // Cut each dividing track at the division, latest first, so earlier cuts stay valid.
  const all = [...segs];
  for (const d of [...divisions].sort((x, y) => y.t - x.t)) {
    const p = all[d.parent];
    if (d.splits) {
      const child = { points: p.points.filter(q => q.t >= d.t), parent: p };
      all.forEach(s => { if (s.parent === p && s.points[0].t > d.t) s.parent = child; });
      p.points = p.points.filter(q => q.t < d.t);
      all.push(child); all[d.kids[1]].parent = p;
    } else d.kids.forEach(k => { all[k].parent = p; });
  }
  let kept = all.filter(s => s.points.length);
  if (minTrack > 1) { const parents = new Set(kept.map(s => s.parent).filter(Boolean)); kept = kept.filter(s => s.points.length >= minTrack || parents.has(s) || s.parent); }
  kept.sort((a, b) => a.points[0].t - b.points[0].t || a.points[0].y - b.points[0].y);
  const id = new Map(kept.map((s, i) => [s, i + 1]));
  return kept.map(s => ({ id: id.get(s), parent: s.parent ? id.get(s.parent) ?? null : null, points: s.points }));
}

// Per-track measurements, the number of nuclei in each frame, and a summary.
// spacing: size of a pixel (1 when not calibrated). frameInterval: seconds, or null for frames.
export function summariseTracks(tracks, frames, { spacing = 1, frameInterval = null } = {}) {
  const kids = new Map(), byId = new Map(tracks.map(t => [t.id, t])); tracks.forEach(t => { if (t.parent) kids.set(t.parent, [...(kids.get(t.parent) || []), t.id]); });
  const rows = tracks.map(t => {
    const m = trackMetrics(t.points, { spacing: [spacing, spacing, 1], frameInterval });
    const a0 = t.points[0].size;
    return { track_id: t.id, parent_id: t.parent, daughters: (kids.get(t.id) || []).join(' '), n_points: m.n_points, first_frame: m.first_frame + 1, last_frame: m.last_frame + 1, duration: m.duration,
      path_length: m.path_length, net_displacement: m.net_displacement, straightness: m.straightness, mean_speed: m.mean_speed, max_speed: m.max_speed,
      mean_area: m.mean_size == null ? null : +(m.mean_size * spacing * spacing).toFixed(4), area_change: a0 ? +(t.points.at(-1).size / a0 - 1).toFixed(4) : null, mean_intensity: m.mean_intensity, touches_edge: t.points.some(p => p.edge) };
  });
  const perFrame = frames.map((f, t) => ({ frame: t + 1, time: frameInterval ? +(t * frameInterval).toFixed(4) : t, nuclei: f.length, median_area: f.length ? +(median(f.map(o => o.size)) * spacing * spacing).toFixed(4) : null, mean_intensity: f.length ? +(f.reduce((s, o) => s + o.intensity, 0) / f.length).toFixed(3) : null,
    divisions: [...kids.values()].filter(k => byId.get(k[0]).points[0].t === t).length })); // by id: corrected tracks keep their ids, with gaps
  const speeds = rows.filter(r => r.n_points > 1).map(r => r.mean_speed), full = rows.filter(r => r.first_frame === 1 && r.last_frame === frames.length).length;
  return { rows, perFrame, summary: { frames: frames.length, tracks: tracks.length, tracked_from_first_to_last_frame: full, division_candidates: kids.size, nuclei_first_frame: frames[0].length, nuclei_last_frame: frames.at(-1).length, median_of_mean_speeds: speeds.length ? +median(speeds).toFixed(4) : null } };
}

// Cell Tracking Challenge text format: "label first last parent", frames from 0, parent 0 for none.
export function ctcTable(tracks) { return tracks.map(t => `${t.id} ${t.points[0].t} ${t.points.at(-1).t} ${t.parent || 0}`).join('\n') + '\n'; }

// Label images in which every nucleus carries its track id.
export function trackedLabels(labelFrames, tracks) {
  const maps = labelFrames.map(() => new Map());
  tracks.forEach(t => t.points.forEach(p => maps[p.t].set(p.label, t.id)));
  return labelFrames.map((L, t) => Uint16Array.from(L, l => (l ? maps[t].get(l) || 0 : 0)));
}
