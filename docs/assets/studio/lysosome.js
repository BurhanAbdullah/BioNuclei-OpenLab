// Lysosome (and other puncta) tracking in 2-D or 3-D time-lapse images.
//
// 1. Detection in every frame: Laplacian of Gaussian spots, the same detector as the
//    foci step (foci.js in 2-D, foci3d.js in 3-D).
// 2. Linking: frame-to-frame global assignment that minimises the total squared
//    displacement (Hungarian algorithm, as in the linear assignment framework of
//    Jaqaman et al. 2008), with a maximum displacement, then gap closing over
//    missed detections.
// 3. Per track: speeds, path, straightness, mean squared displacement with its
//    exponent alpha, a motion class, fast directed runs, and how size, elongation
//    and intensity change over time.
// Distances use the voxel size, so a coarser Z step is handled in 3-D.

import { detect } from './foci.js?v=0464e292fc';
import { detect3d } from './foci3d.js?v=3e6e2e22eb';
import { coords, meanOf, medianOf, sdOf, slope, round, eig3 } from './organelle-core.js?v=6456c7674d';
import { SOFTWARE } from './stack.js?v=d332d25910';

export const LYSOSOME_DEFINITIONS = {
  speed: 'Displacement between consecutive detections divided by the time between them. In µm/s when the pixel size and frame interval are known, otherwise pixels (voxels) per frame.',
  path_length: 'Sum of the displacements along the track',
  net_displacement: 'Distance from the first to the last position',
  straightness: 'Net displacement divided by path length. 1 is a straight line, near 0 a tortuous path.',
  msd_alpha: 'Exponent of the mean squared displacement, MSD(tau) proportional to tau^alpha, fitted on log-log over the first lags (up to a third of the track, at most 10). About 1 is free diffusion, below 1 confined or hindered motion, above 1 directed (motor-driven) motion. Needs 10 or more points.',
  diffusion_coefficient: 'Slope of MSD against lag over the first 4 lags divided by 2 x the number of dimensions (4 in 2-D, 6 in 3-D)',
  motion_class: 'confined (alpha below 0.7), diffusive (0.7 to 1.3) or directed (above 1.3). These cut-offs are conventions, not biological facts. Short tracks are not classified.',
  runs: 'Stretches of at least the chosen number of consecutive steps whose speed is at or above the run speed. Lysosome runs along microtubules are often reported near 0.5 to 2 µm/s, but set this from your own data.',
  size: 'Area (2-D) or volume (3-D) of the region at half the background-corrected peak, as in the foci step',
  elongation: 'Square root of the ratio of the largest to the smallest eigenvalue of the intensity-weighted second moments in a window around the spot. 1 is round. Small spots near the resolution limit read close to 1 whatever their true shape.',
  size_trend: 'Least-squares slope of size against time along the track',
  mean_acceleration: 'Mean magnitude of the change in the physical velocity vector between consecutive steps, divided by the time between step midpoints. Units are µm/s² when calibrated with a frame interval, otherwise px/frame² or voxels/frame².',
  max_acceleration: 'Largest step-to-step acceleration magnitude, calculated from physical velocity vectors and the time between step midpoints.',
  directional_persistence: 'Mean cosine of the turning angle between consecutive non-zero displacement vectors. 1 means continuing in the same direction, 0 means a right-angle turn on average, and -1 means reversal. It is undefined for fewer than two non-zero steps.',
  mean_turn_angle_deg: 'Mean angle in degrees between consecutive non-zero displacement vectors, from 0 (same direction) to 180 (reversal).',
  gap_count: 'Number of intervals between observed detections that skip one or more frames.',
  missing_frames: 'Number of unobserved integer frames between the first and last detection, not including frames before track start or after track end.',
  observed_fraction: 'Observed detections divided by the number of frames from first to last inclusive. A low value means the track contains substantial missing-frame gaps.',
};

// ---------- detection ----------

function planesOf(vol) {
  const n = vol.w * vol.h;
  return Array.from({ length: vol.d }, (_, z) => vol.data.subarray(z * n, (z + 1) * n));
}

// Intensity-weighted second moments of the background-corrected signal in an ellipsoidal
// window around a spot, in physical units. Returns elongation (sqrt of lmax / lmin).
export function spotElongation(vol, s, rxy, rz, bg) {
  const { w, h, d, data, spacing: [px, py, pz] } = vol;
  let W = 0, mx = 0, my = 0, mz = 0;
  const pts = [];
  const zr = d > 1 ? Math.ceil(rz) : 0, z0 = Math.round(s.z || 0);
  for (let z = Math.max(0, z0 - zr); z <= Math.min(d - 1, z0 + zr); z++)
    for (let y = Math.max(0, Math.floor(s.y - rxy)); y <= Math.min(h - 1, Math.ceil(s.y + rxy)); y++)
      for (let x = Math.max(0, Math.floor(s.x - rxy)); x <= Math.min(w - 1, Math.ceil(s.x + rxy)); x++) {
        const e = ((x - s.x) ** 2 + (y - s.y) ** 2) / (rxy * rxy) + (d > 1 ? ((z - (s.z || 0)) / rz) ** 2 : 0);
        if (e > 1) continue;
        const c = Math.max(0, data[z * w * h + y * w + x] - bg); if (!c) continue;
        const X = x * px, Y = y * py, Z = z * pz;
        pts.push([X, Y, Z, c]); W += c; mx += c * X; my += c * Y; mz += c * Z;
      }
  if (!W) return null;
  mx /= W; my /= W; mz /= W;
  let a = 0, b = 0, c3 = 0, dd = 0, e = 0, f = 0;
  for (const [X, Y, Z, c] of pts) { a += c * (X - mx) ** 2; b += c * (Y - my) ** 2; c3 += c * (Z - mz) ** 2; dd += c * (X - mx) * (Y - my); e += c * (Y - my) * (Z - mz); f += c * (X - mx) * (Z - mz); }
  a /= W; b /= W; c3 /= W; dd /= W; e /= W; f /= W;
  let ev;
  if (d > 1) ev = eig3(a, b, c3, dd, e, f);
  else { const t = Math.sqrt(((a - b) / 2) ** 2 + dd * dd); ev = [(a + b) / 2 + t, (a + b) / 2 - t]; }
  const lo = ev[ev.length - 1];
  return lo > 1e-12 ? Math.sqrt(ev[0] / lo) : null;
}

export function detectFrame(vol, { diameter = 4, zDiameter = 4, sensitivity = 5, method = 'log' } = {}) {
  const cal = { x: vol.spacing[0], y: vol.spacing[1], z: vol.spacing[2] };
  let spots;
  if (vol.d > 1) spots = detect3d(planesOf(vol), vol.w, vol.h, { diameter, zDiameter, sensitivity, calibration: cal }).spots;
  else spots = detect(vol.data, vol.w, vol.h, { method, diameter, sensitivity, calibration: cal }).spots.map(s => ({ ...s, z: 0 }));
  const rxy = diameter, rz = Math.max(1, zDiameter);
  return spots.map(s => ({
    x: s.x, y: s.y, z: s.z || 0,
    size_voxels: vol.d > 1 ? s.volume_voxels : s.area_px,
    intensity: s.integrated_intensity_bg_corrected ?? s.integrated_intensity,
    elongation: spotElongation(vol, s, rxy, rz, s.local_background ?? 0),
  }));
}

// ---------- linking ----------

// Minimum-cost assignment for a square cost matrix (Hungarian algorithm with potentials).
export function hungarian(cost) {
  const n = cost.length, INF = Infinity;
  const u = new Float64Array(n + 1), v = new Float64Array(n + 1), p = new Int32Array(n + 1), way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const minv = new Float64Array(n + 1).fill(INF), used = new Uint8Array(n + 1);
    do {
      used[j0] = 1; const i0 = p[j0]; let delta = INF, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) { if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta; }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const assign = new Int32Array(n).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j]) assign[p[j] - 1] = j - 1;
  return assign;
}

const dist2 = (a, b, s) => ((a.x - b.x) * s[0]) ** 2 + ((a.y - b.y) * s[1]) ** 2 + ((a.z - b.z) * s[2]) ** 2;

// Link two frames. Candidate pairs closer than maxDistance form a sparse graph. Each
// connected group is solved exactly: the cost of linking is the squared distance, the cost
// of leaving a spot unlinked is maxDistance^2 (Jaqaman et al. 2008, frame-to-frame step).
export function linkFrames(A, B, spacing, maxDistance) {
  const max2 = maxDistance * maxDistance, links = [];
  const adj = A.map(() => []);
  // grid bucketing keeps this near linear in the number of spots
  const cell = maxDistance, key = (x, y, z) => `${x},${y},${z}`, grid = new Map();
  B.forEach((b, j) => { const k = key(Math.floor(b.x * spacing[0] / cell), Math.floor(b.y * spacing[1] / cell), Math.floor(b.z * spacing[2] / cell)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(j); });
  A.forEach((a, i) => {
    const seen = new Set();
    for (const c of a.pred ? [a, a.pred] : [a]) {
      const cx = Math.floor(c.x * spacing[0] / cell), cy = Math.floor(c.y * spacing[1] / cell), cz = Math.floor(c.z * spacing[2] / cell);
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        for (const j of grid.get(key(cx + dx, cy + dy, cz + dz)) || []) {
          if (seen.has(j)) continue; seen.add(j);
          // Cost: squared distance from the last position or from the position predicted by
          // the last step, whichever is smaller. Directed movers are followed through
          // crossings, and diffusing particles are not penalised for changing direction.
          const d2 = Math.min(dist2(a, B[j], spacing), a.pred ? dist2(a.pred, B[j], spacing) : Infinity);
          if (d2 <= max2) adj[i].push([j, d2]);
        }
      }
    }
  });
  const seenA = new Uint8Array(A.length), seenB = new Uint8Array(B.length);
  const byB = B.map(() => []);
  adj.forEach((l, i) => l.forEach(([j]) => byB[j].push(i)));
  for (let s = 0; s < A.length; s++) {
    if (seenA[s] || !adj[s].length) continue;
    const ga = [], gb = [], st = [['a', s]]; seenA[s] = 1;
    while (st.length) {
      const [side, k] = st.pop();
      if (side === 'a') { ga.push(k); for (const [j] of adj[k]) if (!seenB[j]) { seenB[j] = 1; st.push(['b', j]); } }
      else { gb.push(k); for (const i of byB[k]) if (!seenA[i]) { seenA[i] = 1; st.push(['a', i]); } }
    }
    const na = ga.length, nb = gb.length, N = na + nb, BIG = 1e18;
    const C = Array.from({ length: N }, () => new Float64Array(N).fill(BIG));
    const ib = new Map(gb.map((j, k) => [j, k]));
    ga.forEach((i, r) => { for (const [j, d2] of adj[i]) { const c = ib.get(j); C[r][c] = d2; C[na + c][nb + r] = d2; } });
    for (let r = 0; r < na; r++) C[r][nb + r] = max2;          // spot in A not linked
    for (let c = 0; c < nb; c++) C[na + c][c] = max2;          // spot in B not linked
    for (let r = na; r < N; r++) for (let c = nb; c < N; c++) if (C[r][c] >= BIG) C[r][c] = BIG; // keep the lower right block feasible only on mirrored links
    // every row of the lower right block needs at least one finite entry
    for (let r = na; r < N; r++) { let ok = false; for (let c = nb; c < N; c++) if (C[r][c] < BIG) { ok = true; break; } if (!ok) for (let c = nb; c < N; c++) C[r][c] = 0; }
    const asg = hungarian(C);
    for (let r = 0; r < na; r++) { const c = asg[r]; if (c < nb && C[r][c] <= max2) links.push([ga[r], gb[c]]); }
  }
  return links;
}

// Build tracks from per-frame spots: frame-to-frame links (with a constant-velocity
// prediction from the previous step when predict is on), then gap closing, which joins a
// track end to a track start up to maxGap frames later when the distance is within
// maxDistance x sqrt(frames apart), nearest pairs first.
export function track(frames, { spacing = [1, 1, 1], maxDistance = 5, maxGap = 1, predict = true } = {}) {
  const T = frames.length, next = frames.map(f => new Int32Array(f.length).fill(-1)), prev = frames.map(f => new Int32Array(f.length).fill(-1));
  for (let t = 0; t + 1 < T; t++) {
    const A = frames[t].map((s, i) => {
      const k = prev[t][i]; if (!predict || k < 0) return s;
      const p = frames[t - 1][k];
      return { ...s, pred: { x: 2 * s.x - p.x, y: 2 * s.y - p.y, z: 2 * s.z - p.z } };
    });
    for (const [i, j] of linkFrames(A, frames[t + 1], spacing, maxDistance)) { next[t][i] = j; prev[t + 1][j] = i; }
  }
  const tracks = [];
  for (let t = 0; t < T; t++) frames[t].forEach((s, i) => {
    if (prev[t][i] >= 0) return;
    const pts = []; let tt = t, k = i;
    while (k >= 0) { pts.push({ t: tt, ...frames[tt][k] }); const nk = next[tt][k]; tt++; k = nk; }
    tracks.push(pts);
  });
  if (maxGap > 0) {
    const cands = [];
    tracks.forEach((a, ia) => tracks.forEach((b, ib) => {
      if (ia === ib) return;
      const e = a[a.length - 1], s = b[0], gap = s.t - e.t;
      if (gap < 2 || gap > maxGap + 1) return;
      const d2 = dist2(e, s, spacing), lim = maxDistance * maxDistance * gap;
      if (d2 <= lim) cands.push([d2 / gap, ia, ib]);
    }));
    cands.sort((x, y) => x[0] - y[0]);
    const usedEnd = new Set(), usedStart = new Set(), joinTo = new Map();
    for (const [, ia, ib] of cands) { if (usedEnd.has(ia) || usedStart.has(ib)) continue; usedEnd.add(ia); usedStart.add(ib); joinTo.set(ia, ib); }
    const merged = [], absorbed = new Set(joinTo.values());
    tracks.forEach((tr, i) => {
      if (absorbed.has(i)) return;
      let cur = i, pts = [...tr];
      const guard = new Set([i]);
      while (joinTo.has(cur) && !guard.has(joinTo.get(cur))) { cur = joinTo.get(cur); guard.add(cur); pts = pts.concat(tracks[cur]); }
      merged.push(pts);
    });
    return merged;
  }
  return tracks;
}

// ---------- per-track measurements ----------

export function msd(points, spacing, maxLag) {
  const out = [];
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0, n = 0;
    for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) {
      const dt = points[b].t - points[a].t; if (dt > lag) break; if (dt !== lag) continue;
      s += dist2(points[a], points[b], spacing); n++;
    }
    if (n) out.push({ lag, msd: s / n, n });
  }
  return out;
}

export function trackMetrics(points, { spacing = [1, 1, 1], frameInterval = null, dims = 2, runSpeed = null, minRunSteps = 3 } = {}) {
  const dt = frameInterval || 1, n = points.length;
  const steps = [];
  for (let k = 1; k < n; k++) {
    const a = points[k - 1], b = points[k], frames = b.t - a.t;
    const dx = (b.x - a.x) * spacing[0], dy = (b.y - a.y) * spacing[1], dz = (b.z - a.z) * spacing[2];
    const d = Math.hypot(dx, dy, dz), elapsed = frames * dt;
    steps.push({ d, dx, dy, dz, speed: d / elapsed, vx: dx / elapsed, vy: dy / elapsed, vz: dz / elapsed, frames, midTime: (a.t + b.t) * dt / 2 });
  }
  const path = steps.reduce((s, x) => s + x.d, 0), net = n > 1 ? Math.sqrt(dist2(points[0], points[n - 1], spacing)) : 0;
  const duration = (points[n - 1].t - points[0].t) * dt;
  const speeds = steps.map(s => s.speed);
  const turns = [];
  for (let k = 1; k < steps.length; k++) {
    const a = steps[k - 1], b = steps[k], na = Math.hypot(a.dx, a.dy, a.dz), nb = Math.hypot(b.dx, b.dy, b.dz);
    if (na <= 1e-12 || nb <= 1e-12) continue;
    const cosine = Math.max(-1, Math.min(1, (a.dx * b.dx + a.dy * b.dy + a.dz * b.dz) / (na * nb)));
    turns.push({ cosine, angle: Math.acos(cosine) * 180 / Math.PI });
  }
  const accelerations = [];
  for (let k = 1; k < steps.length; k++) {
    const a = steps[k - 1], b = steps[k], elapsed = b.midTime - a.midTime;
    if (elapsed <= 0) continue;
    accelerations.push(Math.hypot(b.vx - a.vx, b.vy - a.vy, b.vz - a.vz) / elapsed);
  }
  const spanFrames = points[n - 1].t - points[0].t + 1;
  const missingFrames = Math.max(0, spanFrames - n);
  const gapCount = steps.filter(s => s.frames > 1).length;
  let alpha = null, D = null, motion = 'too short';
  const maxLag = Math.min(10, Math.floor(n / 3));
  const curve = n >= 4 ? msd(points, spacing, Math.max(maxLag, Math.min(4, n - 1))) : [];
  if (n >= 10 && maxLag >= 3) {
    const fit = curve.filter(c => c.lag <= maxLag && c.msd > 0);
    alpha = slope(fit.map(c => Math.log(c.lag * dt)), fit.map(c => Math.log(c.msd)));
    if (alpha != null) motion = alpha < 0.7 ? 'confined' : alpha <= 1.3 ? 'diffusive' : 'directed';
  }
  if (curve.length >= 2) {
    const first = curve.filter(c => c.lag <= 4);
    const s = slope(first.map(c => c.lag * dt), first.map(c => c.msd));
    D = s != null ? s / (2 * dims) : null;
  }
  // runs
  let runs = 0, runSteps = 0, runSpeeds = [];
  if (runSpeed != null) {
    let cur = [];
    const flush = () => { if (cur.length >= minRunSteps) { runs++; runSteps += cur.length; runSpeeds.push(meanOf(cur)); } cur = []; };
    for (const s of steps) { if (s.speed >= runSpeed && s.frames === 1) cur.push(s.speed); else flush(); }
    flush();
  }
  const ts = points.map(p => p.t * dt);
  const sizes = points.map(p => p.size), el = points.map(p => p.elongation), it = points.map(p => p.intensity);
  return {
    n_points: n, first_frame: points[0].t, last_frame: points[n - 1].t, duration: round(duration),
    path_length: round(path), net_displacement: round(net), straightness: path > 0 ? round(net / path) : null,
    mean_speed: round(meanOf(speeds)), median_speed: round(medianOf(speeds)), max_speed: round(speeds.length ? Math.max(...speeds) : null),
    mean_acceleration: round(meanOf(accelerations), 6), max_acceleration: round(accelerations.length ? Math.max(...accelerations) : null, 6),
    directional_persistence: round(meanOf(turns.map(x => x.cosine)), 4), mean_turn_angle_deg: round(meanOf(turns.map(x => x.angle)), 2),
    gap_count: gapCount, missing_frames: missingFrames, observed_fraction: round(n / spanFrames, 4),
    msd_alpha: round(alpha, 3), diffusion_coefficient: round(D, 6), motion_class: motion,
    runs, run_fraction: steps.length ? round(runSteps / steps.length) : null, mean_run_speed: round(meanOf(runSpeeds)),
    mean_size: round(meanOf(sizes)), size_cv: meanOf(sizes) ? round(sdOf(sizes) / meanOf(sizes)) : null, size_trend: round(slope(ts, sizes), 6),
    mean_elongation: round(meanOf(el), 3), elongation_trend: round(slope(ts, el), 6),
    mean_intensity: round(meanOf(it), 2), intensity_trend: round(slope(ts, it), 4),
    msd_curve: curve.map(c => ({ lag: c.lag, tau: round(c.lag * dt), msd: round(c.msd, 6), pairs: c.n })),
  };
}

// ---------- whole analysis ----------

// frames: one volume per time point (2-D: d = 1). Returns spots, tracks with paths and
// measurements, a per-frame table and a summary.
export function analyseLysosomes(frames, {
  diameter = 4, zDiameter = 4, sensitivity = 5, maxDistance = null, maxGap = 1, minTrackLength = 3,
  frameInterval = null, runSpeed = null, minRunSteps = 3, onProgress = null,
} = {}) {
  if (!frames.length) throw new Error('No frames to analyse.');
  const vol0 = frames[0], dims = vol0.d > 1 ? 3 : 2, spacing = vol0.spacing;
  const maxD = maxDistance ?? 3 * diameter * spacing[0];
  const spots = frames.map((v, t) => { const s = detectFrame(v, { diameter, zDiameter, sensitivity }); onProgress?.(t + 1, frames.length); return s.map(p => ({ ...p, size: p.size_voxels * (vol0.d > 1 ? spacing[0] * spacing[1] * spacing[2] : spacing[0] * spacing[1]) })); });
  const all = track(spots, { spacing, maxDistance: maxD, maxGap });
  const kept = all.filter(tr => tr.length >= minTrackLength);
  const tracks = kept.map((pts, k) => ({ track_id: k + 1, ...trackMetrics(pts, { spacing, frameInterval, dims, runSpeed, minRunSteps }), points: pts.map(p => ({ t: p.t, x: round(p.x, 3), y: round(p.y, 3), z: round(p.z, 3), size: round(p.size, 5), elongation: round(p.elongation, 3), intensity: round(p.intensity, 2) })) }));
  const perFrame = spots.map((s, t) => ({ frame: t, time: frameInterval ? round(t * frameInterval) : null, count: s.length, mean_size: round(meanOf(s.map(p => p.size)), 5), mean_elongation: round(meanOf(s.map(p => p.elongation)), 3), mean_intensity: round(meanOf(s.map(p => p.intensity)), 2) }));
  const classes = { confined: 0, diffusive: 0, directed: 0, 'too short': 0 };
  tracks.forEach(t => classes[t.motion_class]++);
  const unitL = vol0.calibrated ? 'um' : 'px', unitT = frameInterval ? 's' : 'frame';
  const summary = {
    dimensions: dims === 3 ? '3-D + time' : '2-D + time', frames: frames.length,
    spots_total: spots.reduce((s, f) => s + f.length, 0), tracks: tracks.length,
    tracks_discarded_short: all.length - kept.length,
    mean_track_length_points: round(meanOf(tracks.map(t => t.n_points)), 2),
    mean_speed: round(meanOf(tracks.map(t => t.mean_speed))), median_speed: round(medianOf(tracks.map(t => t.median_speed))),
    mean_acceleration: round(meanOf(tracks.map(t => t.mean_acceleration)), 6),
    mean_directional_persistence: round(meanOf(tracks.map(t => t.directional_persistence)), 4),
    mean_observed_fraction: round(meanOf(tracks.map(t => t.observed_fraction)), 4),
    total_missing_frames: tracks.reduce((s, t) => s + t.missing_frames, 0),
    mean_straightness: round(meanOf(tracks.map(t => t.straightness))), mean_msd_alpha: round(meanOf(tracks.map(t => t.msd_alpha)), 3),
    fraction_confined: tracks.length ? round(classes.confined / tracks.length) : null,
    fraction_diffusive: tracks.length ? round(classes.diffusive / tracks.length) : null,
    fraction_directed: tracks.length ? round(classes.directed / tracks.length) : null,
    fraction_unclassified: tracks.length ? round(classes['too short'] / tracks.length) : null,
    tracks_with_runs: tracks.filter(t => t.runs > 0).length,
    speed_unit: `${unitL}/${unitT}`, acceleration_unit: `${unitL}/${unitT}2`, length_unit: unitL, size_unit: dims === 3 ? (vol0.calibrated && vol0.zCalibrated ? 'um3' : 'voxels') : (vol0.calibrated ? 'um2' : 'px2'),
  };
  return {
    spots, tracks, perFrame, summary,
    parameters: { detector: dims === 3 ? 'log3d (foci3d.js)' : 'log (foci.js)', diameter_px: diameter, z_diameter_planes: dims === 3 ? zDiameter : null, sensitivity, max_displacement: round(maxD), max_displacement_unit: unitL, max_gap_frames: maxGap, min_track_points: minTrackLength, frame_interval_s: frameInterval, run_speed: runSpeed, min_run_steps: minRunSteps, voxel_spacing: spacing, linking: 'global frame-to-frame assignment minimising squared displacement (Hungarian), then gap closing nearest first' },
    definitions: LYSOSOME_DEFINITIONS, software: SOFTWARE,
  };
}

export { coords };
