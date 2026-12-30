// The offline assistant on requests for the tools added on 29 December 2026 (ChromatinMap, the foci
// threshold test, the review queue, Ripley, the quality scorecard). Plans were written down first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planRequest, agentPlan, summarise, STEPS } from '../../docs/assets/studio2/assistant-rules.js';

const d = JSON.parse(readFileSync(new URL('./assistant_new_tools.json', import.meta.url)));
const ctxs = { one: { channels: ['DAPI'], sizeT: 1 }, two: { channels: ['DAPI', 'FITC'], sizeT: 1 }, done: { channels: ['DAPI'], sizeT: 1, nuclei: { count: 131 }, results: true } };

for (const [mode, f] of [['AI-assisted', planRequest], ['Agentic', agentPlan]]) {
  test(`${mode}: every request for the new tools gets its written-down plan`, () => {
    const wrong = d.requests.map(([c, text, want]) => ({ text, want, got: f(text, { ...ctxs[c] }).steps.map(s => s.id).filter(x => x !== 'inspect') }))
      .filter(x => x.want.length !== new Set(x.got).size || !x.want.every(w => x.got.includes(w)));
    assert.deepEqual(wrong, []);
  });
}

test('the new steps are known, and the ones that compute ask for approval', () => {
  for (const k of ['chromatinmap', 'fociSensitivity', 'ripley']) assert.ok(STEPS[k]?.compute, k);
  assert.ok(STEPS.review && !STEPS.review.compute);
});

test('the summary reports the new results with their caveats', () => {
  const ctx = { width: 10, height: 10, dtype: 'uint16', channels: ['DAPI'], pixelSize: 0.3 };
  const s = summarise({
    fociSensitivity: { levels: [{ foci_per_nucleus_mean: 9 }, { foci_per_nucleus_mean: 6 }, { foci_per_nucleus_mean: 3 }], sensitivity_index: 1, verdict: 'sensitive', message: 'Foci count is sensitive to the detection threshold. Interpret group differences cautiously.' },
    review: { items: [{}, {}], counts: { merged: 1, fragment: 1, border: 0, irregular: 0, weak_edge: 0 }, nuclei: 50 },
    chromatinmap: { scales: [1, 2, 4, 8], nuclei: [{ dominant_scale_px: 4 }, { dominant_scale_px: 4 }, { dominant_scale_px: 2 }] },
    ripley: { sims: 99, p_global: 0.01 },
    inspect: { min: 0, max: 10, mean: 5, full: 65535, ceiling: null, atCeiling: 0, pixels: 100, scorecard: { analyses: [{ label: 'Foci counting', verdict: 'caution', text: 'Foci counting is possible, but the signal-to-noise ratio is low (3.1).' }, { label: '3-D analysis', verdict: 'not suitable', text: '3-D analysis: needs a Z-stack; this image has one plane.' }] } },
  }, ctx);
  const all = JSON.stringify(s);
  assert.match(all, /sensitivity index 1 \(sensitive\)/); assert.match(all, /Interpret group differences cautiously/);
  assert.match(all, /2 outlines of 50 flagged for review: 1 possibly merged, 1 possible fragments/);
  assert.match(all, /most common dominant scale is 4 px \(2 nuclei\)/); assert.match(all, /not measurements of compaction/);
  assert.match(all, /p = 0.01: not consistent with random placement/);
  assert.match(all, /signal-to-noise ratio is low/); assert.doesNotMatch(all, /needs a Z-stack/); // what the image cannot do is not a warning
});
