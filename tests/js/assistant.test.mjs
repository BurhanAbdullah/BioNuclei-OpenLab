// The in-page assistant's planner and summary: what each wording leads to, and what it refuses.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planRequest, filterFrom, channelFrom, summarise, imageFacts, STEPS, agentPlan, agentCheck, AGENT_LIMITS } from '../../docs/assets/studio2/assistant-rules.js';

const one = { channels: ['Channel 1'], sizeT: 1 }, two = { channels: ['DAPI', 'CENP-A'], sizeT: 1 }, movie = { channels: ['H2B'], sizeT: 20 };
const done = { ...one, nuclei: { count: 131 }, results: true }, server = { ...one, model: 'bionuclei-unet' };
const ids = (text, ctx) => planRequest(text, ctx).steps.map(s => s.id).join(' ');
const step = (text, ctx, id) => planRequest(text, ctx).steps.find(s => s.id === id)?.args;

test('plain requests lead to the right steps', () => {
  for (const [ctx, text, want] of [
    [one, 'Count the nuclei and measure them', 'inspect nuclei'], [one, 'how many nuclei are in this image?', 'inspect nuclei'],
    [done, 'how many nuclei are there', 'results'], [done, 'what is the median area?', 'results'], [done, 'count the nuclei again', 'inspect nuclei'],
    [done, 'Show nuclei larger than 800 px', 'filter'], [done, 'save the table', 'save'], [one, 'export nuclei areas to csv', 'inspect nuclei save'],
    [two, 'count CENP-A foci in each nucleus', 'inspect nuclei foci'], [two, 'measure dapi texture', 'inspect nuclei chromatin'],
    [one, 'Is the image saturated?', 'inspect'], [movie, 'track the nuclei over time', 'track'], [movie, 'track single molecules', 'molecules'], [movie, 'what is the diffusion coefficient', 'molecules'], [movie, 'remove the drift', 'align'], [two, 'align the channels', 'align'], [two, 'measure the colocalisation', 'coloc'], [done, 'are the nuclei clustered?', 'spatial'], [done, 'summarise the results', 'results'],
  ]) assert.equal(ids(text, ctx), want, text);
});

test('numbers and channels are read from the words, never guessed', () => {
  assert.deepEqual(step('segment, ignore objects smaller than 150 px and exclude those at the edges', one, 'nuclei'), { channel: 0, minArea: 150, excludeBorder: true });
  assert.deepEqual(step('count spots in channel 2, spot size 4 px, sensitivity 6', two, 'foci'), { channel: 1, diameter: 4, sensitivity: 6 });
  assert.equal(step('count foci per nucleus', two, 'foci').channel, 1, 'spots are looked for outside the nuclear stain');
  assert.equal(filterFrom('larger than 800 px and circularity below 0.7'), 'circularity < 0.7 and area_px > 800');
  assert.equal(filterFrom('bigger than 100 µm²'), 'area_um2 > 100');
  assert.equal(filterFrom('count the nuclei'), null);
  assert.deepEqual(channelFrom('spots in channel 5', ['a', 'b']), { missing: 5 });
});

test('it says no, and why, instead of doing something else', () => {
  for (const [ctx, text, why] of [
    [one, 'hello', /I can check the image/], [one, 'delete all my files', /I can check the image/], [server, 'hello', /I can check the image/],
    [one, 'track the nuclei over time', /needs a time-lapse/], [two, 'spots in channel 5', /no channel 5/], [one, 'measure mitochondria', /Organelles/],
    [one, 'does this patient have cancer', /not for clinical use/],
    [one, 'summarise the results', /no results on this image yet/], [done, 'nuclei bigger than 100 µm²', /no pixel size/],
  ]) { const p = planRequest(text, ctx); assert.equal(p.steps.length, 0, text); assert.match(p.notes.join(' '), why, text); }
});

test('only an explicit choice of the trained model uploads, and "do not upload" wins', () => {
  const uploads = (t, c) => planRequest(t, c).steps.some(s => s.args.model);
  assert.ok(uploads('count nuclei with the trained model', one) && uploads('count the nuclei', server));
  for (const t of ['count the nuclei', 'is the image saturated?', 'count foci']) assert.ok(!uploads(t, one), t);
  for (const [t, c] of [['count nuclei, do not upload', server], ['trained model, but do not upload anything', one], ['without sending it to the server, count nuclei', server]]) assert.ok(!uploads(t, c), t);
  assert.ok(STEPS.nuclei.compute && STEPS.foci.compute && STEPS.chromatin.compute && STEPS.track.compute, 'steps that compute need approval');
});

test('the summary repeats the tools\' numbers and flags what can mislead', () => {
  const ctx = { ...one, width: 100, height: 50, dtype: 'uint16', pixelSize: null };
  const rows = [100, 100, 110, 90, 10, 400].map((a, i) => ({ area_px: a, circularity: .8, touches_border: i === 0 }));
  const s = summarise({ nuclei: { count: 6, rows, source: 'classical segmentation (not machine learning)', edits: 2 } }, ctx), all = JSON.stringify(s);
  for (const t of ['6 nuclei outlined', 'not machine learning', '2 edits by hand', 'Median area 100 px²', 'from 10 to 400', '1 of 6 are under', '1 of 6 is over', '1 of 6 touch', 'no pixel size', 'Experimental']) assert.ok(all.includes(t), `${t} in ${all}`);
  assert.match(JSON.stringify(summarise({ nuclei: { count: 0, rows: [], source: 'x' } }, ctx)), /No nuclei were found/);
  const im = imageFacts(Uint16Array.from([0, 5, 4095, 4095]), 'uint16');
  assert.deepEqual([im.ceiling, im.atCeiling, im.max], [4095, 2, 4095]);
  assert.match(JSON.stringify(summarise({ inspect: im }, ctx)), /2 pixels of 4 are at 4,095, the top of a 12-bit range/);
});

test('the agent picks only tools that fit the image, and never uploads', () => {
  const go = (t, c) => agentPlan(t, c).steps.map(s => s.id).join(' ');
  assert.equal(go('Analyse this image', one), 'inspect nuclei chromatin spatial');
  assert.equal(go('analyse everything', two), 'inspect nuclei foci chromatin spatial coloc');
  assert.equal(go('full analysis', movie), 'inspect nuclei chromatin spatial track');
  assert.equal(go('hello', one), '');
  const p = agentPlan('count nuclei with the trained model', server);
  assert.ok(p.steps.every(s => !s.args.model) && /never uploads/.test(p.notes.join(' ')));
});

test('the agent corrects at most once, only for a clear reason', () => {
  const step = { id: 'nuclei', args: {} }, rows = a => a.map(v => ({ area_px: v })), got = a => ({ count: a.length, rows: rows(a), parameters: { min_area_px: 80 } });
  assert.equal(agentCheck(step, got([])).args.minArea, 20);
  assert.equal(agentCheck(step, got([400, 400, 400, 400, 400, 400, 400, 400, 90, 90])).args.minArea, 100);
  assert.equal(agentCheck(step, got(Array(20).fill(400))), null, 'a good result is left alone');
  assert.equal(agentCheck(step, got([]), AGENT_LIMITS.corrections), null, 'no second correction');
  assert.equal(agentCheck({ id: 'nuclei', args: { minArea: 50 } }, got([])), null, 'a limit the person gave is never changed');
});

test('the small network runs in the page, so it is never marked as an upload, and the agent may use it', () => {
  const p = planRequest('count the nuclei with the small network', one), a = agentPlan('count the nuclei', { ...one, model: 'small-net' });
  assert.equal(p.steps.find(s => s.id === 'nuclei').args.model, 'small-net');
  assert.equal(a.steps.find(s => s.id === 'nuclei').args.model, 'small-net');
  assert.ok(/Nothing is uploaded/.test(p.steps.find(s => s.id === 'nuclei').reason));
});

test('a focus question is answered by the quality scorecard (Studio measures sharpness since 29 Dec 2026)', () => {
  const p = planRequest('is the image in focus?', one);
  assert.deepEqual(p.steps.map(x => x.id), ['inspect']); assert.match(p.steps[0].reason, /quality scorecard/);
});
