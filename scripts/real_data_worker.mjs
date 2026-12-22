// Helper for scripts/validate_real_data.py: runs Studio's own tracking and spot code on files that script writes.
import { readFileSync, writeFileSync } from 'node:fs';
import { frameObjects, trackNuclei } from '../docs/assets/studio/nuclei-track.js';
import { segmentClassical } from '../docs/assets/studio/morphology.js';
import { detect } from '../docs/assets/studio/foci.js';

const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const u16 = f => new Uint16Array(readFileSync(f).buffer.slice(0));
let out;
if (job.kind === 'track') {
  const { w, h, frames: T } = job, img = u16(job.image), lab = job.labels ? u16(job.labels) : null, frames = [];
  for (let t = 0; t < T; t++) {
    const plane = Float64Array.from(img.subarray(t * w * h, (t + 1) * w * h));
    let labels, count = 0;
    if (lab) { labels = Int32Array.from(lab.subarray(t * w * h, (t + 1) * w * h)); for (const v of labels) if (v > count) count = v; }
    else ({ labels, count } = segmentClassical(plane, w, h, {}));
    frames.push(frameObjects(labels, count, plane, w, h).filter(o => o.size > 0));
  }
  const t0 = Date.now(), tracks = trackNuclei(frames, {});
  out = { seconds: (Date.now() - t0) / 1000, tracks: tracks.map(t => ({ id: t.id, parent: t.parent, points: t.points.map(q => [q.t, q.x, q.y]) })) };
} else {
  out = job.images.map(([file, w, h]) => {
    const p = Float64Array.from(u16(file));
    return job.settings.map(([d, s]) => { const r = detect(p, w, h, { method: 'log', diameter: d, sensitivity: s }); return [r.spots.length, r.warnings.length]; });
  });
}
writeFileSync(job.out, JSON.stringify(out));
