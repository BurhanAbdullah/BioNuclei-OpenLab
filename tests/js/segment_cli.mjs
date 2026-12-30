// One JSON request per line on standard input, one JSON answer per line, for tests/test_segment_methods.py.
import { createInterface } from 'node:readline';
import * as S from '../../docs/assets/studio/segment-methods.js';

const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  const q = JSON.parse(line), p = Float64Array.from(q.plane), { w, h } = q;
  let out;
  try {
    if (q.op === 'global') out = { value: S.GLOBAL_THRESHOLDS[q.method](p) };
    else if (q.op === 'local') out = { values: Array.from(S.thresholdLocal(p, w, h, q.opts)) };
    else if (q.op === 'sobel') out = { values: Array.from(S.sobelMagnitude(p, w, h)) };
    else if (q.op === 'territories') out = { labels: Array.from(S.cellTerritories(Int32Array.from(q.plane), w, h, q.opts).labels) };
    else if (q.op === 'segment') { const r = S.segmentWith(p, w, h, q.opts); out = { labels: Array.from(r.labels), count: r.count, parameters: r.parameters, warnings: r.warnings }; }
    else out = { error: `unknown op ${q.op}` };
  } catch (e) { out = { error: String(e.message || e) }; }
  process.stdout.write(JSON.stringify(out) + '\n');
}
