// Answers one JSON request per line with one JSON line, so scripts/validate_studio_random.py can run
// thousands of random cases through the Studio's own code without starting Node each time.
import { createInterface } from 'node:readline';
import { loadUTIF } from './load_utif.mjs';
import { readTiff } from '../../docs/assets/studio/tiff.js';
import { writeTiff, toCsv } from '../../docs/assets/studio/export.js';
import { StudioError } from '../../docs/assets/studio/stack.js';
import { squareOpening } from '../../docs/assets/studio/ops.js';
import { gaussianLaplace, gaussianFilter, detect, matchSpots } from '../../docs/assets/studio/foci.js';
import { spatialStats, classify } from '../../docs/assets/studio/phenotype.js';
import { pixelsOf, regionStats, lineProfile, imageQuality } from '../../docs/assets/studio/regions.js';
import { fitSpot, covarianceEstimate, jumpPopulations, localiseFrames, linkMolecules, analyseMolecules } from '../../docs/assets/studio/molecule.js';
import { shiftBetween, shiftPlane, fft } from '../../docs/assets/studio/align.js';
import { colocalise } from '../../docs/assets/studio/coloc.js';
import { classifyPixels, features } from '../../docs/assets/studio/classifier.js';
import { expandLabels, addRing } from '../../docs/assets/studio/cells.js';
import { readFileSync } from 'node:fs';
import { readModel, probabilities, outline, forward } from '../../docs/assets/studio/smallnet.js';
import { label } from '../../docs/assets/studio/labels.js';
import { measureObjects, distanceTransform, segmentClassical } from '../../docs/assets/studio/morphology.js';
import { glcmFeatures } from '../../docs/assets/studio/chromatin.js';
import { welchT, mannWhitney, hedgesG } from '../../docs/assets/studio/stats.js';
import { planRequest, agentPlan } from '../../docs/assets/studio2/assistant-rules.js';

console.log = () => {}; // the decoder prints warnings, and standard output carries the answers
const UTIF = loadUTIF();
const TYPES = { f8: Float64Array, f4: Float32Array, i4: Int32Array, u1: Uint8Array, u2: Uint16Array };
const get = ([t, b]) => { const r = Buffer.from(b, 'base64'); return new TYPES[t](r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength)); };
const put = a => { const t = Object.keys(TYPES).find(k => a instanceof TYPES[k]); return [t, Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')]; };
const bytes = b => { const r = Buffer.from(b, 'base64'); return r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength); };
const shape = s => ({ ok: true, width: s.width, height: s.height, sizeC: s.sizeC, sizeZ: s.sizeZ, sizeT: s.sizeT, dtype: s.dtype, sizes: s.planes.map(p => p.length) });

let net = null; const model = async () => { if (!net) { const at = k => new URL(`../../docs/assets/models/nuclei-small-e11.${k}`, import.meta.url), b = readFileSync(at('bin')); net = await readModel(JSON.parse(readFileSync(at('json'), 'utf8')), b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); } return net; };
const ops = {
  small: async q => { const p = probabilities(await model(), get(q.plane), q.w, q.h, q.tiles || {}), r = outline(p, q.w, q.h, {}); return { count: r.count, labels: put(r.labels), prob: p.map(put) }; },
  measure: q => measureObjects(get(q.labels), q.count, q.w, q.h, { planes: [get(q.plane)], channelNames: ['c'] }),
  label: q => { const r = label(get(q.mask), q.w, q.h); return { count: r.count, labels: put(r.labels) }; },
  gaussian: q => put((q.laplace ? gaussianLaplace : gaussianFilter)(get(q.plane), q.w, q.h, q.sigma)),
  distance: q => put(distanceTransform(get(q.mask), q.w, q.h)),
  opening: q => put(squareOpening(get(q.plane), q.w, q.h, q.size)),
  glcm: q => glcmFeatures(get(q.q), get(q.mask), q.w, q.h, q.levels),
  stats: q => ({ welch: welchT(q.a, q.b), mwu: mannWhitney(q.a, q.b), g: hedgesG(q.a, q.b) }),
  csv: q => toCsv(q.rows, q.columns),
  tiff: async q => { const s = await readTiff(bytes(q.file), { UTIF, name: 'r.tif' }); return { ...shape(s), planes: s.planes.map(p => put(p)), again: q.write ? Buffer.from(writeTiff(s)).toString('base64') : null }; },
  damaged: async q => { try { return shape(await readTiff(bytes(q.file), { UTIF, name: 'd.tif' })); } catch (e) { return { ok: false, typed: e instanceof StudioError, message: String(e.message), stack: String(e.stack).slice(0, 300) }; } },
  segment: q => { const r = segmentClassical(get(q.plane), q.w, q.h, q.options || {}); return { count: r.count, labels: put(Int32Array.from(r.labels)) }; },
  foci_warn: q => detect(get(q.plane), q.w, q.h, { diameter: 3 }).warnings.length,
  foci: q => { const r = detect(get(q.plane), q.w, q.h, q.options); return matchSpots(r.spots, q.truth, q.dist); },
  spatial: q => spatialStats(q.points, q),
  classify: q => classify(q.rows, q.gates),
  region: q => { const p = pixelsOf(q.region, q.w, q.h); return { pixels: p, stats: regionStats(get(q.plane), p) }; },
  profile: q => lineProfile(get(q.plane), q.w, q.h, q.line, q.width),
  quality: q => imageQuality(get(q.plane), q.w, q.h, q.dtype),
  fit: q => fitSpot(get(q.plane), q.w, q.h, q.x, q.y, q.sigma),
  covariance: q => covarianceEstimate(q.tracks, q),
  populations: q => jumpPopulations(q.r2),
  spot_widths: q => localiseFrames([get(q.plane)], q.w, q.h, q.find)[0].map(p => p.sigma),
  molecules: q => { const f = localiseFrames(q.planes.map(get), q.w, q.h, q.find), t = linkMolecules(f, q.link); const a = analyseMolecules(f, t, q); return { frames: f.map(a => a.map(p => [p.x, p.y, p.precision])), summary: a.summary, warnings: a.warnings }; },
  fft: q => { const a = get(q.re), b = get(q.im); fft(a, b, q.inverse); return [put(a), put(b)]; },
  shift: q => shiftBetween(get(q.a), get(q.b), q.w, q.h, q.options || {}),
  move: q => put(shiftPlane(get(q.plane), q.w, q.h, q.dx, q.dy, 0)),
  coloc: q => colocalise(get(q.a), get(q.b), q),
  classifier: q => { const r = classifyPixels(get(q.plane), q.w, q.h, get(q.marks), q.classes); return { ...r, probability: r.probability.map(put), ...(q.features ? { columns: features(get(q.plane), q.w, q.h).columns.map(put) } : {}) }; },
  ring: q => { const L = get(q.labels), rows = Array.from({ length: q.count }, (_, i) => ({ object_id: i + 1, mean_c: 1 })), ring = addRing(rows, L, q.w, q.h, [get(q.plane)], ['c'], q); return { grown: put(expandLabels(L, q.w, q.h, q.width + q.gap)), ring: put(ring), rows }; },
  assistant: q => ({ plan: planRequest(q.text, q.ctx), again: planRequest(q.text, q.ctx), agent: agentPlan(q.text, q.ctx) }),
};

process.stdout.write(JSON.stringify({ ops: Object.keys(ops).filter(k => ops[k]) }) + '\n');
for await (const line of createInterface({ input: process.stdin })) {
  const q = JSON.parse(line), t = performance.now(); let out;
  try { out = { result: await ops[q.op](q) }; } catch (e) { out = { error: String(e.stack).slice(0, 600) }; }
  out.ms = performance.now() - t;
  process.stdout.write(JSON.stringify(out, (k, v) => (Number.isNaN(v) ? null : v)) + '\n');
}
