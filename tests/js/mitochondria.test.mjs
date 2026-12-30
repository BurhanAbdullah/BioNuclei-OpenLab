// Mitochondria and cristae tests. All images are SYNTHETIC with known shapes and events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseMitochondria, mitoDynamics, analyseCristae, overlapLinks } from '../../docs/assets/studio/mitochondria.js';
import { volume, paintSegments, paintFn, circleSegments, blur, addNoise } from './organelle_synthetic.mjs';

// A field with 3 puncta, 3 rods, 2 branched networks, 2 donuts and 1 swollen mitochondrion.
function field(d = 1) {
  const z = d > 1 ? Math.floor(d / 2) : 0, vol = volume(200, 160, d);
  const r = 1.6, segs = [];
  // puncta
  const balls = [[20, 20], [40, 22], [22, 45]];
  paintFn(vol, (x, y, zz) => balls.some(([bx, by]) => Math.hypot(x - bx, y - by, (zz - z) * 1.0) <= 2.2));
  // swollen
  paintFn(vol, (x, y, zz) => Math.hypot(x - 175, y - 140, (zz - z)) <= 6);
  // rods (one curved)
  segs.push([60, 20, z, 90, 24, z], [60, 40, z, 62, 70, z]);
  segs.push(...[[100, 20, z, 108, 26, z], [108, 26, z, 114, 36, z], [114, 36, z, 116, 48, z]]);
  // networks: a Y and an X
  segs.push([40, 110, z, 40, 85, z], [40, 110, z, 20, 135, z], [40, 110, z, 62, 132, z]);
  segs.push([110, 80, z, 140, 110, z], [140, 80, z, 110, 110, z]);
  paintSegments(vol, segs, r);
  // donuts (rings with a hole)
  paintSegments(vol, circleSegments(160, 40, z, 9), r);
  paintSegments(vol, circleSegments(100, 135, z, 8), r);
  blur(vol, 0.8); addNoise(vol, { bg: 50, read: 8, seed: 11 });
  return vol;
}

const expected = { punctate: 3, large_round: 1, rod: 3, network: 2, donut: 2 };

for (const d of [1, 9]) {
  test(`${d > 1 ? '3' : '2'}-D: mitochondria are put in the right shape classes`, () => {
    const vol = field(d);
    const res = analyseMitochondria(vol, { method: 'local', sigma: 1 });
    const got = Object.fromEntries(Object.keys(expected).map(k => [k, res.summary[`count_${k}`]]));
    assert.deepEqual(got, expected, JSON.stringify(res.objects.map(o => [o.class, o.centroid_x, o.centroid_y, o.junctions, o.loops, o.skeleton_length])));
    const Y = res.objects.find(o => Math.abs(o.centroid_x - 40) < 8 && Math.abs(o.centroid_y - 110) < 10);
    assert.equal(Y.junctions, 1); assert.equal(Y.branches, 3); assert.equal(Y.endpoints, 3);
    // straight rod 60,20 -> 90,24 is 30.3 px long; skeleton loses about the radius at each end
    const rod = res.objects.find(o => o.class === 'rod' && Math.abs(o.centroid_y - 22) < 4 && o.centroid_x < 95);
    assert.ok(rod.skeleton_length > 25 && rod.skeleton_length < 33, `rod length ${rod.skeleton_length}`);
    const donut = res.objects.find(o => o.class === 'donut' && o.centroid_x > 150);
    // ring of radius 9: centre line about 56.5 px
    assert.ok(Math.abs(donut.skeleton_length - 2 * Math.PI * 9) / (2 * Math.PI * 9) < 0.12, `donut length ${donut.skeleton_length}`);
    assert.ok(res.summary.network_connectivity > 0);
  });
}

// Four frames: a rod splits (fission), two rods join (fusion), a rod closes into a ring.
function movieFrame(t) {
  const vol = volume(160, 100, 1), r = 1.6, segs = [];
  // A: one rod at t0, two rods afterwards (gap opens at t1)
  if (t === 0) segs.push([10, 20, 0, 60, 20, 0]); else segs.push([10, 20, 0, 31, 20, 0], [39, 20, 0, 60, 20, 0]);
  // B: two rods until t1, one rod from t2
  if (t <= 1) segs.push([10, 60, 0, 31, 60, 0], [39, 60, 0, 60, 60, 0]); else segs.push([10, 60, 0, 60, 60, 0]);
  // C: an open arc until t2, a closed ring at t3
  const arc = circleSegments(120, 50, 0, 14, 40);
  paintSegments(vol, t < 3 ? arc.slice(0, 34) : arc, r);
  paintSegments(vol, segs, r);
  blur(vol, 0.8); addNoise(vol, { bg: 50, read: 6, seed: 20 + t });
  return vol;
}

test('2-D dynamics: fission, fusion and donut formation are detected at the right frames', () => {
  const frames = [0, 1, 2, 3].map(movieFrame).map(v => analyseMitochondria(v, { method: 'local' }));
  const dyn = mitoDynamics(frames, { minOverlap: 0.2, frameInterval: 30 });
  const ev = dyn.events.map(e => `${e.type}@${e.to_frame}`).sort();
  assert.deepEqual(ev, ['donut_formation@3', 'fission@1', 'fusion@2'], JSON.stringify(dyn.events));
  assert.equal(dyn.summary.fission_events, 1);
  assert.equal(dyn.summary.fission_per_minute, round(1 / 1.5));
  assert.equal(dyn.perFrame[3].count_donut, 1);
});

function round(v) { return +v.toFixed(4); }

test('3-D dynamics: a rod that splits in a Z-stack is a fission event', () => {
  const mk = split => {
    const vol = volume(80, 60, 9), segs = split ? [[10, 30, 4, 34, 30, 4], [42, 30, 4, 70, 30, 4]] : [[10, 30, 4, 70, 30, 4]];
    paintSegments(vol, segs, 1.8); blur(vol, 0.8); addNoise(vol, { bg: 50, read: 6, seed: split ? 2 : 1 });
    return analyseMitochondria(vol, { method: 'local' });
  };
  const dyn = mitoDynamics([mk(false), mk(true)]);
  assert.deepEqual(dyn.events.map(e => e.type), ['fission']);
});

// Cristae: an elliptical mitochondrion with N lamellar cristae across its long axis.
function cristaeImage({ d = 1, n = 7, spacing = 7, angleDeg = 0, polarity = 'dark' } = {}) {
  const w = 140, h = 80, vol = volume(w, h, d), cx = 70, cy = 40, cz = (d - 1) / 2, A = 55, B = 22, ZR = d > 1 ? 10 : 1;
  const th = angleDeg * Math.PI / 180, ca = Math.cos(th), sa = Math.sin(th);
  const matrix = polarity === 'dark' ? 800 : 200, membrane = polarity === 'dark' ? 250 : 900, cyto = polarity === 'dark' ? 500 : 60;
  const start = -((n - 1) / 2) * spacing;
  for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x - cx) * ca + (y - cy) * sa, v = -(x - cx) * sa + (y - cy) * ca, ww = d > 1 ? (z - cz) / ZR : 0;
    const e = (u / A) ** 2 + (v / B) ** 2 + ww * ww;
    let val = cyto;
    if (e <= 1) {
      val = matrix;
      if (e > 0.86) val = membrane; // outer membrane
      for (let k = 0; k < n; k++) if (Math.abs(u - (start + k * spacing)) <= 0.9 && Math.abs(v) < B * Math.sqrt(Math.max(0, 1 - (u / A) ** 2 - ww * ww)) - 3) val = membrane;
    }
    vol.data[z * w * h + y * w + x] = val;
  }
  blur(vol, 0.7); addNoise(vol, { bg: 0, read: 10, shot: false, seed: 5 });
  return vol;
}

test('2-D TEM-like cristae: count, spacing and orientation across the axis', () => {
  const vol = cristaeImage({ n: 7, spacing: 7, angleDeg: 20 });
  const res = analyseCristae(vol, { mitoPolarity: 'bright', polarity: 'dark', sigmas: [1, 1.5], edgeExclusion: 3 });
  assert.equal(res.mitochondria.length, 1);
  const m = res.mitochondria[0];
  assert.equal(m.cristae_count, 7, JSON.stringify(res.cristae));
  assert.ok(Math.abs(m.mean_spacing - 7) < 0.5, `spacing ${m.mean_spacing}`);
  assert.ok(m.spacing_cv < 0.1, `spacing cv ${m.spacing_cv}`);
  assert.ok(m.mean_angle_to_axis_deg > 80, `angle ${m.mean_angle_to_axis_deg}`);
});

test('2-D bright cristae (super-resolution polarity) with fewer, wider spaced cristae', () => {
  const vol = cristaeImage({ n: 4, spacing: 12, polarity: 'bright' });
  const res = analyseCristae(vol, { mitoPolarity: 'bright', polarity: 'bright', sigmas: [1, 1.5], edgeExclusion: 3 });
  const m = res.mitochondria[0];
  assert.equal(m.cristae_count, 4);
  assert.ok(Math.abs(m.mean_spacing - 12) < 0.8, `spacing ${m.mean_spacing}`);
});

test('3-D cristae: sheets are counted and their planes read as perpendicular to the axis', () => {
  const vol = cristaeImage({ d: 25, n: 5, spacing: 8 });
  const res = analyseCristae(vol, { mitoPolarity: 'bright', polarity: 'dark', sigmas: [1, 1.5], edgeExclusion: 3, minCristaSize: 20 });
  const m = res.mitochondria[0];
  assert.equal(m.cristae_count, 5, JSON.stringify(res.cristae.map(c => [c.size, c.axial_position])));
  assert.ok(Math.abs(m.mean_spacing - 8) < 0.6, `spacing ${m.mean_spacing}`);
  assert.ok(m.mean_angle_to_axis_deg > 75, `angle ${m.mean_angle_to_axis_deg}`);
});

test('switching off the boundary-parallel rule keeps membrane pieces (documented trade-off)', () => {
  const vol = cristaeImage({ n: 4, spacing: 12, polarity: 'bright' });
  const on = analyseCristae(vol, { mitoPolarity: 'bright', polarity: 'bright', sigmas: [1, 1.5], edgeExclusion: 3 }).mitochondria[0];
  const off = analyseCristae(vol, { mitoPolarity: 'bright', polarity: 'bright', sigmas: [1, 1.5], edgeExclusion: 3, dropBoundaryParallel: false }).mitochondria[0];
  assert.equal(on.boundary_parallel_pieces_dropped, 2);
  assert.equal(off.cristae_count, on.cristae_count + 2);
});

test('shape changes: a rod that shrinks to a punctum is followed one to one and reported as rod to punctate', async () => {
  const { cristaeDynamics } = await import('../../docs/assets/studio/mitochondria.js');
  const mk = t => {
    const vol = volume(120, 60, 1);
    paintSegments(vol, [[10, 20, 0, 50, 20, 0]], 1.6);                              // stays a rod
    paintSegments(vol, t === 0 ? [[70, 40, 0, 105, 40, 0]] : [[86, 40, 0, 88, 40, 0]], 1.6); // rod, then a punctum in its middle
    blur(vol, 0.8); addNoise(vol, { bg: 50, read: 6, seed: 40 + t });
    return analyseMitochondria(vol, { method: 'local' });
  };
  const dyn = mitoDynamics([mk(0), mk(1)], { minOverlap: 0.2 });
  assert.equal(dyn.summary.followed_one_to_one, 2);
  assert.equal(dyn.summary.class_changes, 1);
  assert.deepEqual(dyn.transitionCounts, { 'rod to punctate': 1 });
  const ch = dyn.transitions.find(x => x.class_changed);
  assert.ok(ch.size_change < 0 && ch.skeleton_length_change < -20, JSON.stringify(ch));
  assert.equal(typeof cristaeDynamics, 'function');
});

test('cristae over time: the same mitochondrion losing cristae is followed and the loss is counted', async () => {
  const { cristaeDynamics } = await import('../../docs/assets/studio/mitochondria.js');
  const opts = { mitoPolarity: 'bright', polarity: 'dark', sigmas: [1, 1.5], edgeExclusion: 3 };
  const a = analyseCristae(cristaeImage({ n: 7, spacing: 7 }), opts), b = analyseCristae(cristaeImage({ n: 4, spacing: 12 }), opts);
  const dyn = cristaeDynamics([a, b], { frameInterval: 60 });
  assert.equal(dyn.changes.length, 1);
  const c = dyn.changes[0];
  assert.equal(c.cristae_from, 7); assert.equal(c.cristae_to, 4); assert.equal(c.cristae_count_change, -3);
  assert.ok(c.mean_spacing_change > 4, `spacing change ${c.mean_spacing_change}`);
  assert.equal(dyn.summary.with_fewer_cristae, 1);
  assert.ok(dyn.trends.cristae.slope < 0 && dyn.trends.cristae.slope_unit === 'per minute');
});


test('mitochondrial overlap links expose object coverage and IoU evidence', () => {
  const a = { labels: Uint32Array.from([1, 1, 1, 1, 0, 0, 0, 0]), count: 1 };
  const b = { labels: Uint32Array.from([1, 1, 0, 0, 2, 2, 0, 0]), count: 2 };
  const links = overlapLinks(a, b, { minOverlap: 0.2 });
  assert.equal(links.length, 1);
  const [from, to, intersection, fromFraction, toFraction, iou, smallerFraction] = links[0];
  assert.deepEqual([from, to, intersection], [1, 1, 2]);
  assert.equal(fromFraction, 0.5);
  assert.equal(toFraction, 1);
  assert.equal(iou, 0.5);
  assert.equal(smallerFraction, 1);
});

test('candidate fission and fusion events retain quantitative overlap evidence', () => {
  const frames = [0, 1, 2, 3].map(movieFrame).map(v => analyseMitochondria(v, { method: 'local' }));
  const dyn = mitoDynamics(frames, { minOverlap: 0.2, frameInterval: 30 });
  const fission = dyn.events.find(e => e.type === 'fission');
  const fusion = dyn.events.find(e => e.type === 'fusion');
  assert.equal(fission.overlap_evidence.length, 2);
  assert.equal(fusion.overlap_evidence.length, 2);
  for (const e of [...fission.overlap_evidence, ...fusion.overlap_evidence]) {
    assert.ok(e.intersection_voxels > 0);
    assert.ok(e.fraction_of_from_object > 0 && e.fraction_of_from_object <= 1);
    assert.ok(e.fraction_of_to_object > 0 && e.fraction_of_to_object <= 1);
    assert.ok(e.intersection_over_union > 0 && e.intersection_over_union <= 1);
    assert.ok(e.overlap_fraction_of_smaller > 0 && e.overlap_fraction_of_smaller <= 1);
    assert.ok(Number.isFinite(e.centroid_displacement));
  }
});
