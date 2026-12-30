// cmd 'spearman' {a, b} or 'sweep' {plane (array), w, h, labels (array), opts}
import { readFileSync } from 'node:fs';
import { spearman, sensitivitySweep } from '../../docs/assets/studio/foci-sensitivity.js';
const [cmd, path] = process.argv.slice(2), a = JSON.parse(readFileSync(path, 'utf8'));
if (cmd === 'spearman') console.log(JSON.stringify(a.pairs.map(([x, y]) => spearman(x, y))));
else console.log(JSON.stringify(sensitivitySweep(Float32Array.from(a.plane), a.w, a.h, a.opts, a.labels ? Int32Array.from(a.labels) : null)));
