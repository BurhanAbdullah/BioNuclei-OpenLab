// Reads points and settings as JSON on stdin, prints the statistics. Used by tests/test_phenotype_js.py.
import { spatialStats, classify, histogram } from '../../docs/assets/studio/phenotype.js';
let s = ''; for await (const c of process.stdin) s += c;
const q = JSON.parse(s);
const out = q.op === 'classify' ? classify(q.rows, q.gates) : q.op === 'histogram' ? histogram(q.values, q.bins) : spatialStats(q.points, q);
process.stdout.write(JSON.stringify(out));
