// Correcting tracks by hand (docs/assets/studio/track-edit.js). Each edit must keep every point, keep
// track numbers stable (a split takes the next free number), keep tracks in time order and parents
// pointing at the right tracks, and refuse impossible edits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { joinTracks, splitTrack, setParent, clearParent, deleteTrack, renumber } from '../../docs/assets/studio/track-edit.js';
import { trackNuclei, summariseTracks } from '../../docs/assets/studio/nuclei-track.js';

const pts = (t0, t1, x, y = 10) => Array.from({ length: t1 - t0 + 1 }, (_, i) => ({ t: t0 + i, x: x + i, y, size: 100, label: 1 + i, intensity: 1 }));
const allPoints = tracks => tracks.flatMap(t => t.points.map(p => `${p.t}:${p.x}:${p.y}`)).sort();
const ok = tracks => {
  assert.equal(new Set(tracks.map(t => t.id)).size, tracks.length);
  for (let i = 1; i < tracks.length; i++) assert.ok(tracks[i - 1].points[0].t <= tracks[i].points[0].t);
  for (const t of tracks) if (t.parent != null) assert.ok(tracks.some(p => p.id === t.parent), `parent ${t.parent} exists`);
};

test('join puts a lost-and-found nucleus back into one track', () => {
  const tracks = [{ id: 1, parent: null, points: pts(0, 4, 0) }, { id: 2, parent: null, points: pts(6, 9, 6) }, { id: 3, parent: null, points: pts(0, 9, 50, 40) }];
  const { tracks: out, edit } = joinTracks(tracks, 2, 1);
  ok(out);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].points.map(p => p.t), [0, 1, 2, 3, 4, 6, 7, 8, 9]);
  assert.deepEqual(allPoints(out), allPoints(tracks));
  assert.deepEqual(edit, { op: 'join', tracks: [1, 2], gap_frames: 1, result: 1 });
});

test('join refuses tracks that overlap in time, and a track that divides', () => {
  const tracks = [{ id: 1, parent: null, points: pts(0, 5, 0) }, { id: 2, parent: null, points: pts(5, 9, 6) }];
  assert.throws(() => joinTracks(tracks, 1, 2), /overlap in time/);
  assert.throws(() => joinTracks(tracks, 1, 1), /two different/);
  const div = [{ id: 1, parent: null, points: pts(0, 3, 0) }, { id: 2, parent: 1, points: pts(4, 6, 4) }, { id: 3, parent: null, points: pts(5, 8, 30) }];
  assert.throws(() => joinTracks(div, 1, 3), /divides at its end/);
});

test('split makes two tracks at the frame shown, and a division follows the second part', () => {
  const tracks = [{ id: 1, parent: null, points: pts(0, 9, 0) }, { id: 2, parent: 1, points: pts(10, 12, 9) }, { id: 3, parent: 1, points: pts(10, 12, 30) }];
  const { tracks: out, edit } = splitTrack(tracks, 1, 4);
  ok(out);
  assert.equal(out.length, 4);
  assert.deepEqual(out.map(t => [t.points[0].t, t.points.at(-1).t]), [[0, 3], [4, 9], [10, 12], [10, 12]]);
  assert.deepEqual(out.map(t => t.id), [1, 4, 2, 3]); // the second part takes the next free number
  assert.deepEqual(out.filter(t => t.parent).map(t => t.parent), [4, 4]);
  assert.deepEqual(allPoints(out), allPoints(tracks));
  assert.deepEqual(edit, { op: 'split', track: 1, at_frame: 5, result: [1, 4] });
  assert.throws(() => splitTrack(tracks, 1, 0), /frames on both sides/);
  assert.throws(() => splitTrack(tracks, 1, 10), /frames on both sides/);
  assert.throws(() => splitTrack(tracks, 9, 3), /no track 9/);
});

test('set parent marks a missed division, within the rules', () => {
  const tracks = [{ id: 1, parent: null, points: pts(0, 5, 0) }, { id: 2, parent: null, points: pts(6, 9, 5) }, { id: 3, parent: null, points: pts(6, 9, 20) }, { id: 4, parent: null, points: pts(7, 9, 40) }, { id: 5, parent: null, points: pts(3, 9, 60) }];
  let r = setParent(tracks, 2, 1); ok(r.tracks); r = setParent(r.tracks, 3, 1); ok(r.tracks);
  assert.deepEqual(r.tracks.filter(t => t.parent === 1).map(t => t.points[0].x).sort((a, b) => a - b), [5, 20]);
  assert.throws(() => setParent(r.tracks, 4, 1), /already has two daughters/);
  assert.throws(() => setParent(tracks, 5, 1), /still runs at frame 4/);
  assert.throws(() => setParent(tracks, 1, 1), /own parent/);
  const far = [{ id: 1, parent: null, points: pts(0, 1, 0) }, { id: 2, parent: null, points: pts(8, 9, 0) }];
  assert.throws(() => setParent(far, 2, 1), /at most 2 missed frames/);
  const chain = [{ id: 1, parent: null, points: pts(0, 2, 0) }, { id: 2, parent: 1, points: pts(3, 5, 0) }];
  assert.throws(() => setParent(chain, 1, 2), /must end before/);
  const c = clearParent(r.tracks, r.tracks.find(t => t.parent === 1).id); ok(c.tracks);
  assert.equal(c.tracks.filter(t => t.parent === 1).length, 1);
  assert.throws(() => clearParent(tracks, 1), /has no parent/);
});

test('delete removes one track; its daughters stay, without a parent', () => {
  const tracks = [{ id: 1, parent: null, points: pts(0, 3, 0) }, { id: 2, parent: 1, points: pts(4, 6, 0) }, { id: 3, parent: 1, points: pts(4, 6, 30) }];
  const { tracks: out } = deleteTrack(tracks, 1);
  ok(out);
  assert.deepEqual(out.map(t => t.id), [2, 3]); // numbers are not reused or shifted
  assert.ok(out.every(t => t.parent === null));
});

test('renumber keeps parents pointing at the same tracks', () => {
  const tracks = [{ id: 7, parent: null, points: pts(5, 6, 0) }, { id: 3, parent: null, points: pts(0, 4, 0) }, { id: 9, parent: 3, points: pts(5, 6, 30) }];
  const { tracks: out } = renumber(tracks);
  assert.deepEqual(out.map(t => [t.id, t.parent, t.points[0].t]), [[1, null, 0], [2, null, 5], [3, 1, 5]]);
});

test('corrected tracks still summarise, and edits from the real tracker keep every point', () => {
  // Two nuclei; one is missed for 3 frames, longer than the tracker bridges, so it is cut in two.
  const frames = Array.from({ length: 12 }, (_, t) => [
    { label: 1, x: 10 + t, y: 10, z: 0, size: 200, intensity: 5, elongation: null, edge: false },
    ...(t >= 4 && t <= 6 ? [] : [{ label: 2, x: 60 + t, y: 50, z: 0, size: 200, intensity: 5, elongation: null, edge: false }]),
  ]);
  const tracks = trackNuclei(frames, { maxDistance: 10, maxGap: 1 });
  assert.equal(tracks.length, 3);
  const cut = tracks.filter(t => t.points[0].x >= 60 || t.points.at(-1).x >= 60);
  const { tracks: out } = joinTracks(tracks, cut[0].id, cut[1].id);
  assert.equal(out.length, 2);
  assert.deepEqual(allPoints(out), allPoints(tracks));
  assert.deepEqual(out.map(t => t.id), [1, 2]); // the later part (track 3) joined track 2
  const s = summariseTracks(out, frames);
  assert.equal(s.summary.tracks, 2);
  assert.equal(s.summary.tracked_from_first_to_last_frame, 2);
});

test('summaries and lineage work with gaps in the track numbers', async () => {
  const { lineageSvg } = await import('../../docs/assets/studio/charts.js');
  const frames = Array.from({ length: 8 }, () => [{ label: 1, x: 1, y: 1, z: 0, size: 100, intensity: 1, edge: false }]);
  const tracks = [{ id: 2, parent: null, points: pts(0, 3, 0) }, { id: 7, parent: 2, points: pts(4, 7, 0) }, { id: 9, parent: 2, points: pts(4, 7, 30) }];
  const s = summariseTracks(tracks, frames);
  assert.equal(s.perFrame[4].divisions, 1);
  assert.equal(s.summary.division_candidates, 1);
  assert.match(lineageSvg(tracks, 8), /<svg/);
});
