import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCENARIOS, score } from './track_synthetic.mjs';
import { trackNuclei, summariseTracks, ctcTable, trackedLabels, frameObjects } from '../../docs/assets/studio/nuclei-track.js';

const o = (label, x, y, size = 100) => ({ label, x, y, z: 0, size, intensity: 10, elongation: null, edge: false });

test('links follow nuclei and a division makes two daughters of one parent', () => {
  const frames = [[o(1, 10, 10, 200), o(2, 80, 80)], [o(1, 12, 10, 200), o(2, 82, 80)], [o(1, 8, 10, 105), o(2, 18, 10, 100), o(3, 84, 80)], [o(1, 6, 10, 105), o(2, 20, 10, 100), o(3, 86, 80)]];
  const tracks = trackNuclei(frames, { maxDistance: 8 });
  assert.equal(tracks.length, 4);
  const parent = tracks.find(t => t.points.length === 2 && t.points[0].x === 10), kids = tracks.filter(t => t.parent === parent.id);
  assert.equal(kids.length, 2);
  assert.ok(kids.every(k => k.points[0].t === 2 && k.points.length === 2));
  assert.equal(ctcTable(tracks).trim().split('\n').length, 4);
  const s = summariseTracks(tracks, frames, { spacing: 0.5, frameInterval: 60 });
  assert.equal(s.summary.division_candidates, 1);
  assert.equal(s.perFrame[2].divisions, 1);
  const other = s.rows.find(r => r.first_frame === 1 && r.last_frame === 4);
  assert.ok(Math.abs(other.mean_speed - 2 * 0.5 / 60) < 1e-3, 'speed in calibrated units per second');
});

test('a new nucleus that is not half of a neighbour is not called a division', () => {
  const frames = [[o(1, 10, 10, 200)], [o(1, 10, 10, 200), o(2, 20, 10, 190)]];
  const tracks = trackNuclei(frames, { maxDistance: 12 });
  assert.ok(tracks.every(t => t.parent === null));
});

test('a nucleus missed in one frame keeps its track, and labels carry track ids', () => {
  const frames = [[o(1, 10, 10)], [], [o(1, 13, 10)]];
  const tracks = trackNuclei(frames, { maxDistance: 8, maxGap: 1 });
  assert.equal(tracks.length, 1);
  const L = trackedLabels([Int32Array.of(1, 0), Int32Array.of(0, 0), Int32Array.of(0, 1)], tracks);
  assert.deepEqual([...L[2]], [0, 1]);
});

test('frame objects: centroid, size, intensity and edge contact', () => {
  const w = 5, L = new Int32Array(25), p = new Float32Array(25).fill(1); [12, 13].forEach(i => { L[i] = 1; p[i] = 5; }); L[0] = 2;
  const [a, b] = frameObjects(L, 2, p, w, 5);
  assert.deepEqual([a.x, a.y, a.size, a.intensity, a.edge, b.edge], [2.5, 2, 2, 5, false, true]);
});

test('synthetic scores match the published file, hard cases included', () => {
  const published = JSON.parse(readFileSync(new URL('../../docs/validation/nuclei_tracking_synthetic.json', import.meta.url)));
  assert.equal(published.scenarios.length, SCENARIOS.length);
  for (const [i, sc] of SCENARIOS.entries()) {
    const now = score(sc, published.seeds), was = published.scenarios[i];
    for (const k of ['detection_recall', 'link_precision', 'link_recall']) assert.ok(Math.abs(now[k] - was[k]) < 0.005, `${sc.name} ${k}: ${now[k]} vs ${was[k]}`);
    assert.equal(now.divisions_correct, was.divisions_correct, sc.name);
    if (!sc.name.startsWith('Hard')) assert.ok(now.link_recall > 0.99 && now.link_precision > 0.99, sc.name);
  }
});
