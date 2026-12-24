// One JSON request per line on standard input, one JSON answer per line, for tests/test_channels_transmitted.py.
import { createInterface } from 'node:readline';
import * as C from '../../docs/assets/studio/channels.js';
import * as T from '../../docs/assets/studio/transmitted.js';
import { makeStack } from '../../docs/assets/studio/stack.js';

const stackOf = q => makeStack({ width: q.w, height: q.h, sizeC: q.sizeC || 1, dtype: q.dtype || 'uint16',
  planes: q.planes.map(p => (q.dtype === 'float32' ? Float32Array : q.dtype === 'uint8' ? Uint8Array : Uint16Array).from(p)),
  channels: q.channels || null });
const view = s => ({ sizeC: s.sizeC, dtype: s.dtype, channels: s.channels, planes: s.planes.map(p => Array.from(p)),
  history: s.history.map(e => ({ operation: e.operation, parameters: e.parameters })), notes: s.notes });

const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  const q = JSON.parse(line);
  let out;
  try {
    if (q.op === 'detect') out = { result: q.names.map(n => C.detectDye(n)) };
    else if (q.op === 'group') out = C.groupChannelFiles(q.names);
    else if (q.op === 'plane') out = { values: Array.from(T.adjustPlane(Float64Array.from(q.plane), q.w, q.h, q.opts)) };
    else if (q.op === 'flat') out = { values: Array.from(T.flatField(Float64Array.from(q.plane), q.w, q.h, q.sigma, q.method)) };
    else if (q.op === 'surface') out = { values: Array.from(T.polynomialSurface(Float64Array.from(q.plane), q.w, q.h)) };
    else if (q.op === 'invert') out = { values: Array.from(T.invertPlane(Float64Array.from(q.plane))) };
    else if (q.op === 'local') out = { values: Array.from(T.localContrast(Float64Array.from(q.plane), q.w, q.h, q.sigma)) };
    else if (q.op === 'adjust') out = view(await T.adjustTransmitted(stackOf(q), q.opts));
    else if (q.op === 'merge') {
      const g = C.groupChannelFiles(q.names);
      const f = g.fields[0];
      const stacks = f.members.map(m => stackOf({ ...q, planes: [q.files[m.index]] }));
      out = view(await C.mergeField(stacks, f.members));
    } else if (q.op === 'rename') out = view(await C.renameChannels(stackOf(q), q.changes));
    else if (q.op === 'four') out = { names: C.standardFour(stackOf(q)) };
    else out = { error: `unknown op ${q.op}` };
  } catch (e) { out = { error: String(e.message || e) }; }
  process.stdout.write(JSON.stringify(out) + '\n');
}
