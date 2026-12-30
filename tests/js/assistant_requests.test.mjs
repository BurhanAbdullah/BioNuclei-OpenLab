// The assistant against requests whose right plans were written down before it was run on them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planRequest, agentPlan } from '../../docs/assets/studio2/assistant-rules.js';

const d = JSON.parse(readFileSync(new URL('./assistant_requests.json', import.meta.url)));
const score = (f, list) => list.map(([c, text, want]) => {
  const got = f(text, { ...d.contexts[c] }).steps.map(s => s.id).filter(x => x !== 'inspect');
  return { text, want, got, right: want.length === new Set(got).size && want.every(w => got.includes(w)) };
});

for (const [mode, f] of [['AI-assisted', planRequest], ['Agentic', agentPlan]]) {
  test(`${mode}: 47 of the 48 held-out requests get the right plan`, () => {
    const r = score(f, d.held_out), wrong = r.filter(x => !x.right);
    assert.ok(r.length - wrong.length >= 47, JSON.stringify(wrong));
  });
  test(`${mode}: every request it must refuse runs nothing, in both sets`, () => {
    for (const x of score(f, [...d.requests, ...d.held_out]).filter(x => !x.want.length && !/^(save|show)/.test(x.text))) assert.deepEqual(x.got, [], x.text);
  });
}
