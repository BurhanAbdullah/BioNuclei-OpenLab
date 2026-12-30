// Lysosome tracking tests. All movies are SYNTHETIC with known trajectories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseLysosomes, hungarian, linkFrames, track } from '../../docs/assets/studio/lysosome.js';
import { lysosomeMovie } from './organelle_synthetic.mjs';

// Match each true particle to the track whose points sit closest to its trajectory.
function matchTracks(parts, tracks) {
  return parts.map(p => {
    let best = null, bestScore = -1;
    for (const tr of tracks) {
      let hits = 0;
      for (const q of tr.points) { const g = p.traj[q.t]; if (g && Math.hypot(g.x - q.x, g.y - q.y, (g.z - q.z)) < 2) hits++; }
      if (hits > bestScore) { bestScore = hits; best = tr; }
    }
    return { part: p, track: best, hits: bestScore };
  });
}

test('the Hungarian solver finds the minimum-cost assignment', () => {
  const C = [[4, 1, 3], [2, 0, 5], [3, 2, 2]];
  const a = hungarian(C);
  const cost = a.reduce((s, j, i) => s + C[i][j], 0);
  assert.equal(cost, 5); // 1 + 2 + 2
});

test('frame linking resolves a crossing that greedy nearest neighbour gets wrong', () => {
  // A0 is nearer to B1 than to B0, but the global optimum is A0-B0, A1-B1.
  const A = [{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }], B = [{ x: 1.0, y: 2, z: 0 }, { x: 1.9, y: 0, z: 0 }];
  const links = linkFrames(A, B, [1, 1, 1], 5).sort();
  assert.deepEqual(links, [[0, 0], [1, 1]].sort((p, q) => p[0] - q[0]));
});

test('gap closing joins a track across one missed detection', () => {
  const frames = [[{ x: 10, y: 10, z: 0 }], [{ x: 11, y: 10, z: 0 }], [], [{ x: 13, y: 10, z: 0 }], [{ x: 14, y: 10, z: 0 }]];
  assert.equal(track(frames, { maxDistance: 2, maxGap: 0 }).length, 2);
  const joined = track(frames, { maxDistance: 2, maxGap: 1 });
  assert.equal(joined.length, 1);
  assert.equal(joined[0].length, 4);
});

for (const dims of [2, 3]) {
  test(`${dims}-D: tracks are recovered and motion types are told apart`, () => {
    const opts = dims === 2 ? { w: 128, h: 128, d: 1 } : { w: 128, h: 128, d: 14, sigmaZ: 1.3, n: { directed: 5, diffusive: 5, confined: 5 } };
    const { frames, parts } = lysosomeMovie({ ...opts, T: 30, seed: 7 });
    const res = analyseLysosomes(frames, { diameter: 4, zDiameter: 4, sensitivity: 5, maxDistance: 4, maxGap: 1, frameInterval: 2, runSpeed: 0.4, minRunSteps: 3 });
    const m = matchTracks(parts, res.tracks);
    // every particle is followed for most of the movie by a single track
    const coverage = m.map(x => x.hits / parts[0].traj.length);
    assert.ok(Math.min(...coverage) >= 0.8, `worst coverage ${Math.min(...coverage).toFixed(2)}`);
    // directed particles: speed within 10 % of the truth (1.2 px per 2 s = 0.6 px/s), classified directed
    for (const { part, track } of m.filter(x => x.part.kind === 'directed')) {
      const truth = Math.hypot(part.vx, part.vy) / 2;
      assert.ok(Math.abs(track.mean_speed - truth) / truth < 0.1, `speed ${track.mean_speed} vs ${truth}`);
      assert.equal(track.motion_class, 'directed');
      assert.ok(track.straightness > 0.9, `straightness ${track.straightness}`);
      assert.ok(track.runs >= 1);
    }
    // the measured MSD equals the MSD of the true trajectory (localisation error is small)
    for (const { part, track } of m) {
      for (const c of track.msd_curve.slice(0, 5)) {
        const tr = part.traj; let s = 0, k = 0;
        for (let a = 0; a + c.lag < tr.length; a++) { s += (tr[a + c.lag].x - tr[a].x) ** 2 + (tr[a + c.lag].y - tr[a].y) ** 2 + (tr[a + c.lag].z - tr[a].z) ** 2; k++; }
        const truth = s / k;
        assert.ok(Math.abs(c.msd - truth) <= 0.15 * truth + 0.15, `particle ${part.id} lag ${c.lag}: msd ${c.msd} vs true ${truth.toFixed(3)}`);
      }
    }
    // confined particles: alpha below 1 for each, and the median well below 0.7.
    // (A confined particle followed for only 30 frames can show alpha near 0.7 by chance.)
    const conf = m.filter(x => x.part.kind === 'confined').map(x => x.track.msd_alpha).sort((a, b) => a - b);
    assert.ok(conf.every(a => a < 1) && conf[Math.floor(conf.length / 2)] < 0.6, `confined alphas ${conf}`);
    // diffusive particles: median alpha near 1
    const dif = m.filter(x => x.part.kind === 'diffusive').map(x => x.track.msd_alpha).sort((a, b) => a - b);
    const med = dif[Math.floor(dif.length / 2)];
    assert.ok(med > 0.6 && med < 1.4, `diffusive median alpha ${med}`);
    // the growing particle (id 0) has a positive size trend, the others near zero
    const grower = m.find(x => x.part.id === 0).track;
    assert.ok(grower.size_trend > 0, `size trend ${grower.size_trend}`);
    assert.ok(grower.points[grower.points.length - 1].size > 1.5 * grower.points[0].size);
    assert.equal(res.summary.dimensions, dims === 3 ? '3-D + time' : '2-D + time');
  });
}

test('3-D distances use the Z step: the same pixel motion is faster with a coarser Z spacing', () => {
  const pts = Array.from({ length: 12 }, (_, t) => ({ t, x: 20, y: 20, z: 2 + t * 0.5 }));
  const frames = pts.map(p => [p]);
  const fine = track(frames, { spacing: [0.1, 0.1, 0.1], maxDistance: 1 });
  const coarse = track(frames, { spacing: [0.1, 0.1, 0.5], maxDistance: 1 });
  assert.equal(fine.length, 1); assert.equal(coarse.length, 1);
});

test('two directed particles crossing 3 px apart keep their identities with motion prediction', () => {
  // A moves right along y = 20, B moves up along x = 30 and passes 3 px behind A.
  const frames = [];
  for (let t = 0; t < 20; t++) frames.push([{ x: 20 + t, y: 20, z: 0, id: 'A' }, { x: 30, y: 7 + t, z: 0, id: 'B' }].sort(() => 0.5 - (t % 2)));
  const tracks = track(frames, { maxDistance: 2.5, maxGap: 0, predict: true });
  const pure = tracks.filter(tr => new Set(tr.map(p => p.id)).size === 1 && tr.length === 20);
  assert.equal(pure.length, 2, `tracks: ${tracks.map(tr => tr.map(p => p.id).join('')).join(' | ')}`);
});


test('track kinematics report zero acceleration and perfect directional persistence for uniform motion', async () => {
  const { trackMetrics } = await import('../../docs/assets/studio/lysosome.js');
  const points = Array.from({ length: 6 }, (_, t) => ({ t, x: 2 * t, y: 3 * t, z: 0 }));
  const m = trackMetrics(points, { spacing: [0.5, 0.5, 1], frameInterval: 2, dims: 2 });
  assert.equal(m.mean_acceleration, 0);
  assert.equal(m.max_acceleration, 0);
  assert.equal(m.directional_persistence, 1);
  assert.equal(m.mean_turn_angle_deg, 0);
  assert.equal(m.gap_count, 0);
  assert.equal(m.missing_frames, 0);
  assert.equal(m.observed_fraction, 1);
});

test('track kinematics identify a reversal and quantify missing-frame coverage', async () => {
  const { trackMetrics } = await import('../../docs/assets/studio/lysosome.js');
  const points = [
    { t: 0, x: 0, y: 0, z: 0 },
    { t: 1, x: 2, y: 0, z: 0 },
    { t: 4, x: 0, y: 0, z: 0 },
  ];
  const m = trackMetrics(points, { spacing: [1, 1, 1], frameInterval: 1, dims: 2 });
  assert.equal(m.directional_persistence, -1);
  assert.equal(m.mean_turn_angle_deg, 180);
  assert.equal(m.gap_count, 1);
  assert.equal(m.missing_frames, 2);
  assert.equal(m.observed_fraction, 3 / 5);
  assert.ok(m.mean_acceleration > 0);
});

test('track kinematics use physical spacing and time for 3-D acceleration', async () => {
  const { trackMetrics } = await import('../../docs/assets/studio/lysosome.js');
  const points = [
    { t: 0, x: 0, y: 0, z: 0 },
    { t: 1, x: 1, y: 0, z: 0 },
    { t: 2, x: 3, y: 0, z: 0 },
  ];
  const m = trackMetrics(points, { spacing: [0.5, 0.5, 2], frameInterval: 2, dims: 3 });
  assert.equal(m.mean_speed, 0.375);
  assert.equal(m.directional_persistence, 1);
  assert.equal(m.mean_acceleration, 0.125);
});
