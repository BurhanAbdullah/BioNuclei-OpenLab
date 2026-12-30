// The assistant card in Studio 2.0. It needs no installation: it plans steps with fixed rules,
// and then presses the same controls you would press yourself. Three modes: you run each step
// (manual), you approve each plan (AI-assisted), or you approve a goal once and it works through
// it and checks the nuclei result (agentic). The optional local runtime has its own panel below.

import { EXAMPLES, STEPS, planRequest, agentPlan, agentCheck, summarise, imageFacts } from './assistant-rules.js';
import { getPlane, SOFTWARE } from '../studio/stack.js';
import { planesAsTime } from '../studio/ops.js';

const MODES = {
  manual: ['Manual', 'you choose and run each step'],
  assisted: ['AI-assisted', 'ask in words, approve the plan, read a summary'],
  agentic: ['Agentic', 'approve a goal once, then it runs the steps itself'],
};
const MANUAL = [['inspect', 'Check the image'], ['nuclei', 'Outline the nuclei'], ['foci', 'Find spots'], ['chromatin', 'Measure chromatin'], ['track', 'Track over time'], ['molecules', 'Track molecules'], ['results', 'Summarise']];
const KEY = 'bionuclei.studio.mode.v1';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function whenStudio() {
  return new Promise(resolve => {
    if (window.BioNucleiStudio) return resolve(window.BioNucleiStudio);
    document.addEventListener('bionuclei-studio-ready', () => resolve(window.BioNucleiStudio), { once: true });
  });
}
// The tool panels load as separate modules. Wait for the one a step needs.
async function tool(studio, name) {
  for (let i = 0; i < 200 && !studio[name]; i++) await new Promise(r => setTimeout(r, 50));
  if (!studio[name]) throw new Error('That tool did not load. Reload the page.');
  return studio[name];
}

export async function mountAssistant(mount) {
  const studio = await whenStudio(), st = { plan: null, running: false, stop: false, record: null, shownFor: null };
  mount.innerHTML = `
    <fieldset class="rt-modes"><legend>Mode</legend>${Object.entries(MODES).map(([k, [n, t]]) => `<label><input type="radio" name="asMode" value="${k}"${k === 'assisted' ? ' checked' : ''}> ${n} <small>${t}</small></label>`).join('')}</fieldset>
    <div id="asManual" hidden><p class="ws-muted">Press a step to run it now, with the settings in its panel. Run them in any order. Spots and chromatin need nuclei first.</p>
      <div class="rt-examples" role="group" aria-label="Steps">${MANUAL.map(([k, t]) => `<button type="button" class="ws-btn ghost small" data-step="${k}">${t}</button>`).join('')}</div></div>
    <form id="asForm" autocomplete="off">
      <label for="asText">What do you want to know about this image?</label>
      <textarea id="asText" rows="2" maxlength="500" placeholder="Count the nuclei and measure them"></textarea>
      <div class="rt-examples" role="group" aria-label="Example requests">${EXAMPLES.map(t => `<button type="button" class="rt-example">${esc(t)}</button>`).join('')}</div>
      <p class="st-note" id="asAgentNote" hidden>Pressing Start approves every step for this one request. The agent picks the tools, checks the nuclei result, and may correct one setting and try once more. It logs each decision, never uploads, and stops when you press Stop.</p>
      <div class="st-row"><label id="asModelRow">Nuclei method <select id="asModel"><option value="classical">Classical, in this page</option><option value="small-net">Small network, in this page</option><option value="bionuclei-unet">Trained model, on our server</option></select></label>
        <button class="ws-btn small" type="submit" id="asPlanBtn">Plan</button></div>
    </form>
    <div id="asPlan" hidden></div>
    <div class="st-row" id="asOffer" hidden></div>
    <div class="st-row" id="asActions" hidden>
      <button class="ws-btn small st-primary" type="button" id="asRun">Approve and run</button>
      <button class="ws-btn ghost small" type="button" id="asDecline">Not now</button></div>
    <div class="st-row"><p class="ws-muted" id="asProgress" role="status"></p>
      <button class="ws-btn ghost small" type="button" id="asSample">Use the sample image</button>
      <button class="ws-btn ghost small" type="button" id="asCancel" hidden>Cancel</button></div>
    <div id="asSummary" hidden></div>`;
  const mode = () => mount.querySelector('input[name=asMode]:checked').value;
  const $ = s => mount.querySelector(s), say = t => { $('#asProgress').textContent = t; };
  const here = () => ({ stack: studio.stack, z: studio.z, t: studio.t });
  const same = at => at.stack === studio.stack && at.z === studio.z && (at.t === studio.t);
  const current = () => ({ nuclei: studio.nucleiTool?.result, foci: studio.fociTool?.result, chromatin: studio.chromatinTool?.result, track: studio.trackTool?.result, molecules: studio.moleculeTool?.result });
  const context = () => { const s = studio.stack; return { channels: s.channels.map(c => c.name || ''), sizeT: s.sizeT, width: s.width, height: s.height, dtype: s.dtype, pixelSize: s.calibration?.x || null, synthetic: !!s.source?.synthetic, nuclei: studio.nucleiTool?.result ? { count: studio.nucleiTool.result.count } : null, results: Object.values(current()).some(Boolean) }; };

  function drop() { st.plan = null; $('#asPlan').hidden = true; $('#asActions').hidden = true; $('#asOffer').hidden = true; }

  // A request that cannot run on this image (tracking a single image, say): say why at once, keep no
  // plan, and offer the fix as a button. Pressing a button is the person's approval to try again.
  function offer(text, plan) {
    say(plan.notes[0] || 'There is nothing to run for that on this image.');
    const s = studio.stack, wantsTime = /track|molecul|diffus|over time|movie|frames?/i.test(text) && s && s.sizeT < 2;
    const buttons = [];
    if (wantsTime && s.sizeZ > 1) buttons.push([`Use the ${s.sizeZ} Z planes as time points, then try again`, async () => {
      if (await studio.apply('Using the Z planes as time points…', () => planesAsTime(studio.stack), { stay: true })) again(text);
    }]);
    if (wantsTime) {
      const mol = /molecul|single|diffus|spt/i.test(text);
      buttons.push([`Try it on the ${mol ? 'simulated single-molecule movie' : 'synthetic time-lapse'}`, async () => {
        await tool(studio, mol ? 'moleculeTool' : 'trackTool');
        document.getElementById(mol ? 'molDemo' : 'trkDemo').click();
        again(text);
      }]);
    }
    const box = $('#asOffer'); box.replaceChildren(...buttons.map(([label, fn]) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ws-btn ghost small'; b.textContent = label;
      b.addEventListener('click', () => { box.hidden = true; fn(); }); return b;
    }));
    box.hidden = !buttons.length;
  }
  function again(text) { $('#asText').value = text; setTimeout(() => $('#asForm').requestSubmit(), 0); }
  function sync() {
    $('#asSample').hidden = !!studio.stack;
    if (!studio.stack) say('Open an image first.'); else if ($('#asProgress').textContent === 'Open an image first.') say('');
    if (st.plan && !st.running && !same(st.plan.at)) { drop(); say('The image or plane changed, so the plan was cleared. Press Plan again.'); }
    if (st.shownFor && st.shownFor !== studio.stack) { st.shownFor = null; $('#asSummary').hidden = true; }
  }
  function setMode() {
    const m = mode(); if (st.running) return;
    drop(); $('#asSummary').hidden = true; say('');
    $('#asManual').hidden = m !== 'manual'; $('#asForm').hidden = m === 'manual';
    $('#asAgentNote').hidden = m !== 'agentic'; $('#asModelRow').hidden = false;
    $('#asPlanBtn').textContent = m === 'agentic' ? 'Start' : 'Plan'; $('#asCancel').textContent = m === 'agentic' ? 'Stop' : 'Cancel';
    $('#asText').placeholder = m === 'agentic' ? 'Analyse this image' : 'Count the nuclei and measure them';
    try { localStorage.setItem(KEY, m); } catch { /* private mode */ }
    sync();
  }
  mount.querySelectorAll('input[name=asMode]').forEach(r => r.addEventListener('change', setMode));
  try { const saved = localStorage.getItem(KEY), r = saved && mount.querySelector(`input[name=asMode][value="${Object.hasOwn(MODES, saved) ? saved : 'assisted'}"]`); if (r) r.checked = true; } catch { /* private mode */ }
  studio.onChange(sync); setMode();

  // Manual mode: one press, one step. Nothing is planned or chained.
  mount.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', async () => {
    if (st.running) return;
    if (!studio.stack) { say('Open an image first.'); return; }
    await tool(studio, 'nucleiTool');
    const id = b.dataset.step, ctx = context();
    if ((id === 'foci' || id === 'chromatin') && !ctx.nuclei) { say('Outline the nuclei first.'); return; }
    if ((id === 'track' || id === 'molecules') && ctx.sizeT < 2) { say('Tracking needs a time-lapse, and this image has one time point.'); return; }
    if (id === 'results' && !ctx.results) { say('There are no results on this image yet.'); return; }
    st.plan = { steps: [{ id, ...STEPS[id], args: {} }], notes: [], text: STEPS[id].title, mode: 'manual', at: here() };
    $('#asPlan').hidden = true; $('#asSummary').hidden = true; run();
  }));

  $('#asSample').addEventListener('click', () => document.getElementById('studioSample').click());
  mount.querySelectorAll('.rt-example').forEach(b => b.addEventListener('click', () => { $('#asText').value = b.textContent; if (studio.stack && mode() !== 'agentic') $('#asForm').requestSubmit(); else $('#asText').focus(); })); // only Start approves an agentic run
  $('#asText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && mode() !== 'agentic') { e.preventDefault(); $('#asForm').requestSubmit(); } });

  $('#asForm').addEventListener('submit', async e => {
    e.preventDefault();
    const text = $('#asText').value.trim();
    if (!text) { $('#asText').focus(); return; }
    if (!studio.stack || st.running) { if (!studio.stack) say('Open an image first.'); return; }
    await tool(studio, 'nucleiTool');
    const agentic = mode() === 'agentic';
    const plan = (agentic ? agentPlan : planRequest)(text, { ...context(), model: $('#asModel').value });
    st.plan = { ...plan, text, mode: mode(), at: here() }; $('#asSummary').hidden = true;
    const compute = plan.steps.some(s => s.compute), upload = plan.steps.some(s => s.args.model === 'bionuclei-unet');
    drawPlan(plan);
    $('#asPlan').hidden = false; $('#asActions').hidden = true; $('#asOffer').hidden = true; say('');
    if (!plan.steps.length) { st.plan = null; offer(text, plan); return; }
    if (agentic) { run(); return; } // Start approved the request
    // Reading results that are already on the page needs no approval. Anything that computes or downloads does.
    if (!compute && !plan.steps.some(s => s.id === 'save')) { run(); return; }
    $('#asRun').textContent = upload ? 'Approve, upload this plane and run' : 'Approve and run';
    $('#asActions').hidden = false; say('Nothing has run yet.'); $('#asRun').focus({ preventScroll: true });
  });
  $('#asDecline').addEventListener('click', () => { drop(); say('Plan declined. Nothing ran.'); });
  $('#asCancel').addEventListener('click', () => { st.stop = true; document.getElementById('studioCancel')?.click(); say('Cancelling.'); });
  $('#asRun').addEventListener('click', run);

  function drawPlan(plan, log = []) {
    $('#asPlan').innerHTML = `${plan.steps.length ? `<ol class="rt-plan">${plan.steps.map(s => `<li data-state="waiting"><b>${esc(s.title)}</b> <span class="rt-perm" data-perm="${s.args.model === 'bionuclei-unet' ? 'compute' : 'local'}">${s.args.model === 'bionuclei-unet' ? 'uploads this plane' : 'this page'}</span> <small>${esc(s.tool)}. ${esc(s.reason)}</small></li>`).join('')}</ol>` : ''}
      ${plan.notes.length ? `<ul class="rt-notes">${plan.notes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${log.length ? `<h4>Decisions</h4><ul class="rt-notes" id="asLog">${log.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  }
  const RUN = {
    inspect: async () => { const s = studio.stack, named = s.channels.findIndex(c => /dapi|hoechst|nuc|h2b|draq/i.test(c.name || '')); return { ...imageFacts(getPlane(s, { c: Math.max(0, named), z: studio.z, t: studio.t }), s.dtype), scorecard: studio.qualityTool?.run() || null }; },
    nuclei: async a => (await tool(studio, 'nucleiTool')).run({ ...a, consent: a.model === 'bionuclei-unet' }), // approved by name on the button
    foci: async a => (await tool(studio, 'fociTool')).run(a),
    chromatin: async a => (await tool(studio, 'chromatinTool')).run(a),
    track: async a => (await tool(studio, 'trackTool')).run(a),
    spatial: async () => (await tool(studio, 'spatialTool')).run(),
    align: async a => { const e = document.getElementById('alWhat'); if (a.what) { e.value = a.what; e.dispatchEvent(new Event('change')); } return (await tool(studio, 'alignTool')).run(); },
    coloc: async () => (await tool(studio, 'colocTool')).run(),
    molecules: async a => (await tool(studio, 'moleculeTool')).run(a),
    filter: async a => { const r = studio.nucleiTool.filter(a.filter); if (r.error) throw new Error(r.error); return { ...r, text: a.filter }; },
    save: async a => { studio.nucleiTool.save(a.shown); return a.shown ? 'the rows shown, as CSV' : 'every row, as CSV'; },
    results: async () => current(),
    chromatinmap: async a => { await tool(studio, 'chromatinTool'); const c = document.getElementById('chChannel'); if (a.channel != null && c) c.value = String(a.channel); return studio.chromatinMapTool.run(); },
    fociSensitivity: async () => (await tool(studio, 'fociTool')).thresholdTest(),
    review: async () => { await tool(studio, 'nucleiTool'); return (await tool(studio, 'reviewTool')).refresh(); },
    ripley: async () => { await tool(studio, 'spatialTool'); return studio.ripleyTool.run(); },
  };
  async function run() {
    const plan = st.plan; if (!plan || st.running) return;
    if (!same(plan.at)) { sync(); return; }
    const lock = on => mount.querySelectorAll('input[name=asMode], [data-step]').forEach(e => { e.disabled = on; });
    lock(true); st.running = true; st.stop = false; $('#asActions').hidden = true; $('#asCancel').hidden = false; $('#asPlanBtn').disabled = true;
    let items = [...mount.querySelectorAll('#asPlan .rt-plan li')];
    const results = {}, t0 = performance.now(), log = [], mark = (k, v) => { if (items[k]) items[k].dataset.state = v; }; let i = 0, fixes = 0;
    const ctx = context();
    try {
      for (; i < plan.steps.length; i++) {
        const s = plan.steps[i]; mark(i, 'running'); say(`${s.title}…`);
        const got = await RUN[s.id](s.args);
        if (st.stop) throw new Error('Cancelled. Finished steps stay on the page.');
        if (!got) throw new Error(document.getElementById('studioMsg').textContent.trim() || `${s.title} did not finish.`);
        if (s.id === 'align') plan.at = { ...plan.at, stack: studio.stack }; // this step makes a new version on purpose
        if (!same(plan.at)) throw new Error('The image or plane changed during the run, so no summary was written.');
        if (s.id === 'results') Object.assign(results, got); else results[s.id] = got;
        mark(i, 'done');
        if (plan.mode === 'agentic') {
          const fix = agentCheck(s, got, fixes);
          if (fix) {
            fixes++; log.push(fix.why); plan.steps.splice(i + 1, 0, { ...s, args: fix.args, reason: fix.why });
          } else if (s.id === 'nuclei') {
            log.push(got.count ? `${got.count} objects. ${fixes ? 'It keeps this result.' : 'No correction was needed.'}` : 'Still no nuclei, so it stops here.');
            if (!got.count) plan.steps.length = i + 1; // later steps would have nothing to measure
          }
          const states = items.map(x => x.dataset.state); drawPlan(plan, log);
          items = [...mount.querySelectorAll('#asPlan .rt-plan li')]; items.forEach((x, k) => { x.dataset.state = k <= i ? states[k] || 'done' : 'waiting'; });
        }
      }
      // The filter is read after everything else, so its count matches the table now.
      const sum = summarise(results, ctx); show(sum, plan, t0, results, log);
      say(plan.steps.some(s => s.compute) ? 'Done. Check the result on the image.' : 'Done.');
    } catch (e) {
      mark(i, 'failed');
      say(e.message);
    } finally { lock(false); st.running = false; st.plan = null; $('#asCancel').hidden = true; $('#asPlanBtn').disabled = false; sync(); }
  }

  function show(sum, plan, t0, results, log) {
    const s = plan.at.stack; st.shownFor = s;
    st.record = { software: SOFTWARE, kind: 'assistant run', status: 'Experimental', planner: 'fixed rules in this page, no language model', created: new Date().toISOString(), mode: plan.mode, approval: { manual: 'each step pressed by the user', assisted: 'the plan was approved by the user', agentic: 'one approval for the whole request' }[plan.mode], decisions: log, request: plan.text,
      image: { name: s.source?.name, sha256: s.source?.sha256 || null, z: plan.at.z + 1, t: plan.at.t + 1 }, uploaded: plan.steps.some(x => x.args.model === 'bionuclei-unet'),
      steps: plan.steps.map(x => ({ step: x.id, tool: x.tool, arguments: x.args })), parameters: { nuclei: results.nuclei?.parameters, foci: results.foci?.parameters, chromatin: results.chromatin?.parameters, tracking: results.track?.parameters, molecules: results.molecules?.parameters }, seconds: +((performance.now() - t0) / 1000).toFixed(2), summary: sum };
    const li = (a, g) => a.map(g).join('');
    $('#asSummary').innerHTML = `<h3 tabindex="-1">Summary</h3>
      <ul class="rt-obs">${li(sum.observations, o => `<li>${esc(o.text)} <small>${esc(o.source)}</small></li>`)}</ul>
      ${sum.flags.length ? `<h4>Check</h4><ul class="rt-flags">${li(sum.flags, f => `<li>${esc(f.text)} <b>${esc(f.action)}</b></li>`)}</ul>` : ''}
      <ul class="rt-notes">${li(sum.notes, x => `<li>${esc(x)}</li>`)}</ul>
      <div class="st-row"><button class="ws-btn ghost small" type="button" id="asRecord">Save this run (JSON)</button></div>`;
    $('#asSummary').hidden = false;
    $('#asRecord').addEventListener('click', () => studio.download(`${(s.source?.name || 'image').replace(/\.[^.]+$/, '')}_assistant_run.json`, JSON.stringify(st.record, null, 2) + '\n', 'application/json'));
  }
}

const m = document.getElementById('assistantMount');
if (m) mountAssistant(m);
