// Correct tracks by hand: join two tracks, split one at a frame, mark or clear a division, delete one.
// Pure functions: each takes the track list and returns a new one, plus a record of the edit for the
// provenance. Track numbers stay as they were, so the number a person just read keeps meaning the same
// track: a split gets the next free number, a join or delete leaves a gap. Points are never moved or invented.

import { StudioError } from './stack.js?v=d332d25910';

const clone = tracks => tracks.map(t => ({ id: t.id, parent: t.parent ?? null, points: t.points.slice() }));
const get = (tracks, id) => { const t = tracks.find(x => x.id === id); if (!t) throw new StudioError(`There is no track ${id}.`); return t; };
const first = t => t.points[0].t, last = t => t.points.at(-1).t;

// Put tracks in time order, keeping their numbers.
function order(tracks) {
  const keep = tracks.filter(t => t.points.length);
  keep.sort((a, b) => first(a) - first(b) || a.points[0].y - b.points[0].y || a.points[0].x - b.points[0].x);
  return { tracks: keep, map: new Map(keep.map(t => [t.id, t.id])) };
}

// Number tracks 1..n by first frame, then position, and carry parents through (for exports that need it).
export function renumber(tracks) {
  const keep = tracks.filter(t => t.points.length);
  keep.sort((a, b) => first(a) - first(b) || a.points[0].y - b.points[0].y || a.points[0].x - b.points[0].x);
  const map = new Map(keep.map((t, i) => [t.id, i + 1]));
  return { tracks: keep.map(t => ({ id: map.get(t.id), parent: t.parent != null ? map.get(t.parent) ?? null : null, points: t.points })), map };
}

const daughters = (tracks, id) => tracks.filter(t => t.parent === id);
function ancestors(tracks, id) { const seen = new Set(); let t = tracks.find(x => x.id === id); while (t && t.parent != null && !seen.has(t.parent)) { seen.add(t.parent); t = tracks.find(x => x.id === t.parent); } return seen; }

// Join b onto the end of a: one nucleus that the tracker lost and found again.
export function joinTracks(tracks, a, b) {
  if (a === b) throw new StudioError('Choose two different tracks to join.');
  const out = clone(tracks), A = get(out, a), B = get(out, b);
  const [early, late] = first(A) <= first(B) ? [A, B] : [B, A];
  if (first(late) <= last(early)) throw new StudioError(`Tracks ${early.id} and ${late.id} overlap in time (frames ${first(late) + 1} to ${Math.min(last(early), last(late)) + 1}), so they are two nuclei.`, 'Split one of them first, or join different tracks.');
  if (daughters(out, early.id).length) throw new StudioError(`Track ${early.id} divides at its end, so nothing can follow it.`, 'Clear the division first.');
  const gap = first(late) - last(early) - 1;
  early.points = [...early.points, ...late.points];
  for (const d of daughters(out, late.id)) d.parent = early.id;
  out.splice(out.indexOf(late), 1);
  const { tracks: t, map } = order(out);
  return { tracks: t, edit: { op: 'join', tracks: [early.id, late.id], gap_frames: gap, result: map.get(early.id) } };
}

// Split track id so that frame `at` (0-based) starts a new track: two nuclei the tracker linked by mistake.
export function splitTrack(tracks, id, at) {
  const out = clone(tracks), T = get(out, id);
  const before = T.points.filter(p => p.t < at), after = T.points.filter(p => p.t >= at);
  if (!before.length || !after.length) throw new StudioError(`Track ${id} runs from frame ${first(T) + 1} to ${last(T) + 1}; a split must leave frames on both sides of frame ${at + 1}.`);
  T.points = before;
  const tail = { id: Math.max(...out.map(t => t.id)) + 1, parent: null, points: after };
  for (const d of daughters(out, id)) d.parent = tail.id; // a division at the end now belongs to the second part
  out.push(tail);
  const { tracks: t, map } = order(out);
  return { tracks: t, edit: { op: 'split', track: id, at_frame: at + 1, result: [map.get(id), map.get(tail.id)] } };
}

// Mark `child` as a daughter of `parent`: a division the tracker missed.
export function setParent(tracks, child, parent) {
  if (child === parent) throw new StudioError('A track cannot be its own parent.');
  const out = clone(tracks), C = get(out, child), P = get(out, parent);
  if (last(P) >= first(C)) throw new StudioError(`Track ${parent} still runs at frame ${first(C) + 1}, where track ${child} starts. A parent must end before its daughters start.`, `Split track ${parent} at frame ${first(C) + 1} first.`);
  if (first(C) - last(P) > 3) throw new StudioError(`Track ${parent} ends ${first(C) - last(P) - 1} frames before track ${child} starts. Divisions are linked across at most 2 missed frames.`);
  if (ancestors(out, parent).has(child)) throw new StudioError(`Track ${child} is already an ancestor of track ${parent}.`);
  const kids = daughters(out, parent).filter(d => d.id !== child);
  if (kids.length >= 2) throw new StudioError(`Track ${parent} already has two daughters (${kids.map(k => k.id).join(' and ')}).`, 'Clear one of them first.');
  C.parent = parent;
  const { tracks: t, map } = order(out);
  return { tracks: t, edit: { op: 'set_parent', child, parent, result: { child: map.get(child), parent: map.get(parent) } } };
}

export function clearParent(tracks, child) {
  const out = clone(tracks), C = get(out, child);
  if (C.parent == null) throw new StudioError(`Track ${child} has no parent.`);
  const was = C.parent; C.parent = null;
  const { tracks: t, map } = order(out);
  return { tracks: t, edit: { op: 'clear_parent', child, was_parent: was, result: map.get(child) } };
}

// Delete a track (debris, a nucleus at the edge). Its daughters keep their points and lose their parent.
export function deleteTrack(tracks, id) {
  const out = clone(tracks); get(out, id);
  for (const d of daughters(out, id)) d.parent = null;
  const { tracks: t } = order(out.filter(x => x.id !== id));
  return { tracks: t, edit: { op: 'delete', track: id } };
}
