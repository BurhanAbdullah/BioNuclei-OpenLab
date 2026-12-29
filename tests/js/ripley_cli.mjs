// Studio's Ripley functions on JSON input: {cmd:'frac', cases:[[x,y,r,W,H]...]} or {cmd:'K', points, W, H, radii}
// or {cmd:'analysis', points, W, H, opts}.
import { readFileSync } from 'node:fs';
import { insideFraction, ripleyK, ripleyAnalysisAsync } from '../../docs/assets/studio/ripley.js';
const a = JSON.parse(readFileSync(process.argv[2], 'utf8'));
let out;
if (a.cmd === 'frac') out = a.cases.map(c => insideFraction(...c));
else if (a.cmd === 'K') out = ripleyK(a.points, a.W, a.H, a.radii).K;
else out = await ripleyAnalysisAsync(a.points, a.W, a.H, a.opts || {});
console.log(JSON.stringify(out));
