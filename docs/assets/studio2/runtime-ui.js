// Studio 2.0: the runtime and assistant panel. It connects to the local runtime, lists the
// BioImagingMCP tools the runtime exposes, proposes a workflow, waits for your approval, runs it
// on this computer through BioImagingMCP, and loads the result into the existing viewer and table.
// AI-assisted mode asks the runtime's assistant for a plan in plain words, shows it, and runs
// it only after approval. The assistant uses built-in rules, or a local Ollama model when the
// runtime was started with --assistant-model. Its summary quotes only the run's own outputs.
// Agentic mode asks for one approval per request, then runs its steps without stopping.
// The runtime still checks every call against its tool list, and results stay on this computer.
// Nothing here calculates a measurement: the engine does.

import { RuntimeClient, RuntimeError, localAccess } from './runtime-client.js';
import { getPlane, makeStack } from '../studio/stack.js';
import { readTiff } from '../studio/tiff.js';
import { writeTiff } from '../studio/export.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hwText = h => !h ? 'this computer' : h.device === 'cuda' ? `GPU (${h.gpu})` : `CPU (${h.cpu_cores} cores${h.ram_gib ? `, ${h.ram_gib} GB` : ''})`;
const fmt = v => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3)) : esc(v));

// The oldest runtime whose plans and summaries match what this page describes.
const WANTED = [0, 2, 0];
const isOld = v => { const n = String(v || '').split('.').map(Number); for (let i = 0; i < 3; i++) if ((n[i] || 0) !== WANTED[i]) return (n[i] || 0) < WANTED[i]; return false; };
const EXAMPLES = ['Count the nuclei and measure their size', 'How many nuclei are in this image?', 'Is the image saturated?', 'Summarise the results', 'Which model made this?'];

function whenStudio() {
  return new Promise(resolve => {
    if (window.BioNucleiStudio) return resolve(window.BioNucleiStudio);
    document.addEventListener('bionuclei-studio-ready', () => resolve(window.BioNucleiStudio), { once: true });
  });
}

export async function mountRuntimePanel(mount, { client = new RuntimeClient() } = {}) {
  const studio = await whenStudio();
  const st = { status: null, tools: [], job: null, abort: null, running: false };
  mount.innerHTML = `
    <div class="rt-conn">
      <p class="rt-state" id="rtState" data-state="unchecked" aria-live="polite">Runtime: not checked yet</p>
      <div class="st-row">
        <button class="ws-btn ghost small" type="button" id="rtCheck">Check connection</button>
        <button class="ws-btn ghost small" type="button" id="rtUnpair" hidden>Disconnect</button>
      </div>
      <form class="st-row rt-pair" id="rtPairForm" hidden autocomplete="off">
        <label>Pairing code <input id="rtCode" inputmode="text" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-JKLM" maxlength="20" required></label>
        <button class="ws-btn small" type="submit" id="rtPair">Connect</button>
      </form>
      <details class="st-meaning" id="rtInstall"><summary>Install and start the runtime</summary>
        <p>You need Python 3.10 or newer and Git. The runtime is a small program on your computer. It runs BioImagingMCP and the BioNuclei engine there. Your images go to it over this computer only.</p>
        <pre class="rt-cmd">python -m pip install "bionuclei[runtime] @ git+https://github.com/BurhanAbdullah/BioNuclei-OpenLab"
bionuclei-runtime fetch-model
bionuclei-runtime</pre>
        <p>Leave that window open, press Check connection, and type the pairing code it shows. If the browser asks whether this site may reach apps or devices on your computer or local network, choose Allow. Use Chrome or Edge: Safari may block the connection.</p>
        <p><a href="studio2-guide.html">Step-by-step guide with video</a> · <a href="https://github.com/BurhanAbdullah/BioNuclei-OpenLab/blob/main/docs/LOCAL_RUNTIME.md">Runtime guide</a></p>
      </details>
    </div>
    <fieldset class="rt-modes"><legend>Mode</legend>
      <label><input type="radio" name="rtMode" value="manual" checked> Manual <small>you choose and run each step</small></label>
      <label><input type="radio" name="rtMode" value="assisted"> AI-assisted <small>ask in words, approve the plan, read a summary</small></label>
      <label><input type="radio" name="rtMode" value="agentic"> Agentic <small>approve a request once, then its steps run without stopping</small></label>
    </fieldset>
    <p class="rt-need" id="rtNeed" role="status" hidden>These modes run the trained model on your computer, so connect the runtime first: start it, press Check connection, then type its pairing code. The same three modes work without installing anything in the Assistant above. <a href="studio2-guide.html">Show me how</a></p>
    <div id="rtAssist" hidden>
      <h3>Assistant <span class="rt-perm" id="rtPlanner" data-perm="read">rules</span></h3>
      <form id="rtAskForm" autocomplete="off">
        <label for="rtAskText">What do you want to do with this image?</label>
        <textarea id="rtAskText" rows="2" maxlength="2000" placeholder="Count the nuclei and measure their size"></textarea>
        <div class="rt-examples" role="group" aria-label="Example requests">${EXAMPLES.map(t => `<button type="button" class="rt-example">${esc(t)}</button>`).join('')}</div>
        <details class="rt-truth"><summary>Ground-truth labels <small>optional, to score the model</small></summary>
          <label>Label image (TIFF, same size)<input type="file" id="rtAskTruth" accept=".tif,.tiff,image/tiff"></label></details>
        <p class="st-note" id="rtAgentNote" hidden>Pressing Start approves every step for this one request, including the trained model, on this computer only. Press Cancel to stop it.</p>
        <div class="st-row"><label>Channel <select id="rtAskChannel"></select></label>
        <button class="ws-btn small" type="submit" id="rtAskBtn">Plan</button></div>
      </form>
      <div id="rtAssistPlan" hidden></div>
      <div class="st-row" id="rtAssistActions" hidden>
        <button class="ws-btn small st-primary" type="button" id="rtAssistRun">Approve and run</button>
        <button class="ws-btn ghost small" type="button" id="rtAssistDecline">Not now</button>
      </div>
      <div class="st-row"><p class="ws-muted" id="rtAssistProgress" aria-live="polite"></p>
        <button class="ws-btn ghost small" type="button" id="rtAssistCancel" hidden>Cancel</button></div>
      <div id="rtAssistSummary" hidden></div>
      <p class="ws-muted"><small>The assistant only proposes steps from the tools listed below. Nothing runs until you approve. Its summary uses only numbers from the run's own files.</small></p>
    </div>
    <div id="rtToolsWrap" hidden>
      <h3>BioImagingMCP tools on this computer</h3>
      <ul class="rt-tools" id="rtTools"></ul>
    </div>
    <div id="rtFlow" hidden>
      <h3>Workflow</h3>
      <div class="st-row"><label>Channel <select id="rtChannel"></select></label></div>
      <ol class="rt-plan" id="rtPlan">
        <li><b>Inspect the image</b> <span class="rt-perm" data-perm="read">read</span> <small>BioImagingMCP inspect_image</small></li>
        <li><b>Segment nuclei with the trained model</b> <span class="rt-perm" data-perm="compute">needs approval</span> <small>BioImagingMCP predict_image, on this computer's CPU or GPU</small></li>
        <li><b>Measure the objects in Studio</b> <span class="rt-perm" data-perm="local">this page</span> <small>same engine and table as manual segmentation</small></li>
      </ol>
      <button class="ws-btn small" type="button" id="rtReview">Review and run</button>
      <div class="rt-approve" id="rtApproveBox" hidden role="group" aria-labelledby="rtApproveTitle">
        <p id="rtApproveTitle"><b>Approve this run</b></p>
        <p id="rtApproveText"></p>
        <div class="st-row">
          <button class="ws-btn small st-primary" type="button" id="rtApprove">Approve and run</button>
          <button class="ws-btn ghost small" type="button" id="rtDecline">Not now</button>
        </div>
      </div>
      <div class="st-row" id="rtRunRow" hidden>
        <span class="ws-muted" id="rtProgress" aria-live="polite"></span>
        <button class="ws-btn ghost small" type="button" id="rtCancel">Cancel</button>
      </div>
      <div id="rtResult" hidden></div>
    </div>`;
  const $ = sel => mount.querySelector(sel);

  const setState = (kind, text) => { const el = $('#rtState'); el.dataset.state = kind; el.textContent = text; };

  async function check() {
    setState('checking', await localAccess() === 'prompt'
      ? 'Runtime: checking this computer. If the browser asks to reach apps on this device, choose Allow.'
      : 'Runtime: checking this computer');
    try {
      st.status = await client.status();
      const b = st.status.biomcp || {};
      if (!client.paired) {
        setState('running', `Runtime ${st.status.version} is running. Type its pairing code to connect.`);
        $('#rtPairForm').hidden = false; $('#rtUnpair').hidden = true; $('#rtToolsWrap').hidden = true; syncMode();
        return;
      }
      const listed = await client.tools();
      st.tools = listed.tools || [];
      setState(b.connected ? 'ok' : 'down', b.connected
        ? `Connected to runtime ${st.status.version} · ${b.name || 'BioImagingMCP'} · trained model ${st.status.model?.present ? 'ready' : 'not downloaded'} · runs on ${hwText(st.status.hardware)}`
        + (isOld(st.status.version) ? '. A newer runtime is available: run the install command again to update it.' : '')
        : `Connected, but BioImagingMCP is not running: ${b.error || 'starting'}`);
      $('#rtPairForm').hidden = true; $('#rtUnpair').hidden = false;
      $('#rtPlanner').textContent = st.status.assistant?.planner === 'rules' || !st.status.assistant ? 'built-in rules' : `local model ${st.status.assistant.planner}`;
      renderTools(); syncMode(); syncChannels();
    } catch (e) {
      if (e.status === 401) { setState('running', 'The runtime restarted or the session ended. Type the new pairing code.'); $('#rtPairForm').hidden = false; $('#rtUnpair').hidden = true; $('#rtToolsWrap').hidden = true; syncMode(); return; }
      setState('down', e instanceof RuntimeError ? e.message : `Runtime: ${e.message}`);
      $('#rtPairForm').hidden = true; $('#rtUnpair').hidden = true; $('#rtToolsWrap').hidden = true;
      st.status = null; syncMode(); $('#rtInstall').open = true;
    }
  }

  function renderTools() {
    $('#rtToolsWrap').hidden = !st.tools.length;
    $('#rtTools').innerHTML = st.tools.map(t => `<li class="${t.available ? '' : 'is-off'}"><code>${esc(t.name)}</code> <span class="rt-perm" data-perm="${esc(t.permission)}">${esc(t.permission === 'compute' ? 'needs approval' : t.permission)}</span>${t.available ? '' : ' <small>not available</small>'}<br><small>${esc(t.title || t.description)}</small></li>`).join('');
  }

  function syncChannels() {
    const s = studio.stack;
    for (const sel of [$('#rtChannel'), $('#rtAskChannel')]) {
      const keep = sel.value;
      sel.innerHTML = s ? s.channels.map((ch, i) => `<option value="${i}">${i + 1}. ${esc(ch.name || `Channel ${i + 1}`)}</option>`).join('') : '';
      if (keep && s && +keep < s.channels.length) sel.value = keep;
    }
    $('#rtReview').disabled = !s || st.running;
    $('#rtAskBtn').disabled = !s || st.running;
    if (st.sent && st.sent.stack !== s) st.sent = null;
    if (st.lastStack && st.lastStack !== s) { st.lastSeg = null; st.lastStack = null; } // earlier results belong to another image
    if (st.summaryStack && st.summaryStack !== s) { st.summaryStack = null; $('#rtAssistSummary').hidden = true; aProgress(''); }
    if (st.plan && !st.running && st.plan.at && !samePlane(st.plan.at)) dropPlan();
  }
  // What a plan or a run was made for. Outlines are never drawn on any other plane.
  const here = () => ({ stack: studio.stack, z: studio.z, t: studio.t });
  const samePlane = at => at.stack === studio.stack && at.z === studio.z && at.t === studio.t;
  function dropPlan() {
    st.plan = null; $('#rtAssistActions').hidden = true; $('#rtAssistPlan').hidden = true;
    aProgress('The image or plane changed, so the plan was cleared. Press Plan again.');
  }
  studio.onChange(() => syncChannels());

  function syncMode() {
    const connected = client.paired && st.status?.biomcp?.connected;
    const mode = mount.querySelector('input[name="rtMode"]:checked').value;
    $('#rtFlow').hidden = !connected || mode !== 'manual';
    $('#rtAssist').hidden = !connected || mode === 'manual';
    $('#rtNeed').hidden = !!connected;
    $('#rtAskBtn').textContent = mode === 'agentic' ? 'Start' : 'Plan';
    $('#rtAgentNote').hidden = mode !== 'agentic';
  }
  mount.querySelectorAll('input[name="rtMode"]').forEach(r => r.addEventListener('change', syncMode));

  $('#rtCheck').addEventListener('click', check);
  $('#rtPairForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await client.pair($('#rtCode').value); $('#rtCode').value = ''; await check(); }
    catch (e) { setState('down', e.message); }
  });
  $('#rtUnpair').addEventListener('click', async () => { await client.unpair().catch(() => {}); await check(); });

  // ---------- plan, approval, run ----------
  function planText() {
    const s = studio.stack, c = +$('#rtChannel').value;
    const cal = s.calibration && s.calibration.x ? `${(+s.calibration.x).toFixed(4)} ${s.calibration.unit || 'µm'} per pixel` : 'no pixel size recorded';
    const hw = st.status?.hardware || {};
    const where = hw.device === 'cuda' ? `the GPU (${hw.gpu})` : 'the CPU';
    return `One plane goes to the runtime on this computer: channel ${c + 1}, Z ${studio.z + 1}, time ${studio.t + 1}, ${s.width} × ${s.height} ${s.dtype}, ${cal}. It is stored encrypted there and is not uploaded anywhere. The trained BioNuclei model segments it on ${where} of this computer. The objects then come back to this page and are measured here.`;
  }
  $('#rtReview').addEventListener('click', () => {
    if (!studio.stack) { studio.message('Open an image first.', 'warn'); return; }
    if (!st.tools.find(t => t.name === 'predict_image' && t.available)) { studio.message('The runtime does not offer predict_image.', 'error'); return; }
    $('#rtApproveText').textContent = planText();
    $('#rtApproveBox').hidden = false; $('#rtApprove').focus();
  });
  $('#rtDecline').addEventListener('click', () => { $('#rtApproveBox').hidden = true; });
  $('#rtCancel').addEventListener('click', async () => {
    if (st.job) await client.cancel(st.job).catch(() => {});
    $('#rtProgress').textContent = 'Cancelling. The runtime restarts BioImagingMCP to stop the step.';
  });

  const step = (i, state) => { const li = $('#rtPlan').children[i]; if (li) li.dataset.state = state; };

  $('#rtApprove').addEventListener('click', async () => {
    $('#rtApproveBox').hidden = true;
    const c = +$('#rtChannel').value;
    st.running = true; $('#rtReview').disabled = true; $('#rtRunRow').hidden = false; $('#rtResult').hidden = true;
    [0, 1, 2].forEach(i => step(i, 'waiting'));
    const progress = t => { $('#rtProgress').textContent = t; };
    const at = here();
    try {
      const imageId = await sendPlane(c, progress);
      step(0, 'running');
      const ins = await run('inspect_image', { image_id: imageId }, false, progress);
      step(0, 'done');
      step(1, 'running');
      const seg = await run('predict_image', { image_id: imageId }, true, progress);
      step(1, 'done');
      step(2, 'running');
      progress('Loading the objects into the viewer.');
      st.lastSeg = seg.job_id; st.lastStack = at.stack;
      const n = await loadMask(seg, c, at);
      step(2, 'done');
      progress(`${n} objects from the trained model, measured here.`);
      showResult(ins, seg, n);
    } catch (e) {
      [0, 1, 2].forEach(i => { const li = $('#rtPlan').children[i]; if (li.dataset.state === 'running') li.dataset.state = 'failed'; });
      progress(e.message);
      studio.message(`Runtime: ${e.message}`, e.message.startsWith('cancelled') ? 'warn' : 'error');
    } finally {
      st.running = false; st.job = null; $('#rtReview').disabled = !studio.stack;
    }
  });

  async function run(tool, args, approved, progress) {
    const job = await client.createJob(tool, args, { approved });
    st.job = job.job_id;
    const t0 = Date.now();
    const done = await client.waitJob(job.job_id, { onUpdate: j => progress(`${tool}: ${j.state}, ${Math.round((Date.now() - t0) / 1000)} s`) });
    if (done.state !== 'succeeded') throw new RuntimeError(done.state === 'cancelled' ? `cancelled: ${done.error}` : `${tool} ${done.state}: ${done.error || 'no reason given'}`);
    return done;
  }

  // ---------- shared by both modes ----------
  async function sendPlane(c, progress) {
    const s = studio.stack, key = `${c}/${studio.z}/${studio.t}`;
    if (st.sent && st.sent.stack === s && st.sent.key === key) return st.sent.id;
    const plane = getPlane(s, { c, z: studio.z, t: studio.t });
    const bytes = writeTiff(makeStack({ width: s.width, height: s.height, dtype: s.dtype, planes: [plane], calibration: s.calibration }));
    const base = (s.source?.name || 'image').replace(/\.[^.]+$/, '');
    progress('Sending the plane to the runtime on this computer.');
    const { image_id: id } = await client.addImage(bytes, `${base}_c${c + 1}.tif`);
    st.sent = { stack: s, key, id };
    return id;
  }

  async function loadMask(seg, c, at) {
    if (!samePlane(at)) throw new RuntimeError('The image or plane changed while the model ran, so its outlines were not drawn. Go back to that plane and run it again.');
    const mask = await readTiff(await client.file(seg.job_id, 'segmentation_mask.tif'), { UTIF: window.UTIF, name: 'segmentation_mask.tif' });
    return studio.loadLabels(getPlane(mask, { c: 0, z: 0, t: 0 }), { method: 'trained BioNuclei model through the local runtime (BioImagingMCP predict_image)', channel: c, runtime_job: seg.job_id, provenance: seg.provenance }, 'the trained BioNuclei model (local runtime)');
  }

  // ---------- AI-assisted mode ----------
  const aProgress = t => { $('#rtAssistProgress').textContent = t; };
  $('#rtAskForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    const text = $('#rtAskText').value.trim();
    if (!text) { $('#rtAskText').focus(); return; }
    if (!studio.stack) { studio.message('Open an image first.', 'warn'); return; }
    $('#rtAssistSummary').hidden = true; $('#rtAssistActions').hidden = true; $('#rtAssistPlan').hidden = true;
    $('#rtAskBtn').disabled = true;
    try {
      const c = +$('#rtAskChannel').value, at = here();
      const truth = await sendTruth();
      const imageId = await sendPlane(c, aProgress);
      aProgress('Asking the assistant for a plan.');
      st.plan = await client.plan({ request: text, image_id: imageId, ...(truth ? { ground_truth_image_id: truth } : {}), ...(st.lastSeg ? { job_id: st.lastSeg } : {}) });
      if (!samePlane(at)) { dropPlan(); return; }
      st.plan.channel = c; st.plan.at = at;
      renderPlan(st.plan);
      const agentic = mount.querySelector('input[name="rtMode"]:checked').value === 'agentic';
      aProgress(st.plan.steps.length && !agentic ? 'Review the plan. Nothing has run yet.' : '');
      if (agentic && st.plan.steps.length) $('#rtAssistRun').click(); // Start approved this request
    } catch (e) { aProgress(e.message); } finally { syncChannels(); }
  });
  mount.querySelectorAll('.rt-example').forEach(b => b.addEventListener('click', () => { $('#rtAskText').value = b.textContent; $('#rtAskText').focus(); }));
  $('#rtAssistCancel').addEventListener('click', async () => {
    if (st.job) await client.cancel(st.job).catch(() => {});
    aProgress('Cancelling. The runtime restarts BioImagingMCP to stop the step.');
  });

  // A label image for scoring. It goes to the runtime on this computer, like the image.
  async function sendTruth() {
    const file = $('#rtAskTruth').files[0];
    if (!file) return null;
    const bytes = await file.arrayBuffer(), s = studio.stack;
    let m;
    try { m = await readTiff(bytes.slice(0), { UTIF: window.UTIF, name: file.name }); }
    catch (e) { throw new RuntimeError(`The ground-truth file could not be read: ${e.message}`); }
    if (m.width !== s.width || m.height !== s.height) throw new RuntimeError(`The ground truth is ${m.width} × ${m.height} but the image is ${s.width} × ${s.height}. They must match.`);
    aProgress('Sending the ground truth to the runtime on this computer.');
    return (await client.addImage(bytes, file.name)).image_id;
  }

  function renderPlan(plan) {
    const box = $('#rtAssistPlan');
    box.innerHTML = `${plan.steps.length ? `<ol class="rt-plan" id="rtAssistSteps">${plan.steps.map(s => `<li data-state="waiting"><b>${esc(s.title)}</b> <span class="rt-perm" data-perm="${esc(s.permission)}">${s.needs_approval ? 'needs approval' : esc(s.permission)}</span> <small>BioImagingMCP ${esc(s.tool)} · ${esc(s.reason)}</small></li>`).join('')}</ol>` : ''}
      ${plan.notes.length ? `<ul class="rt-notes">${plan.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      ${plan.steps.length ? `<p class="ws-muted"><small>For channel ${plan.channel + 1}, Z ${plan.at.z + 1}, time ${plan.at.t + 1} of ${esc(studio.stack.source?.name || 'this image')}.</small></p>` : ''}
      <p class="ws-muted"><small>Planned by ${esc(plan.planner === 'rules' ? 'the built-in rules' : plan.planner)}.</small></p>`;
    box.hidden = false;
    $('#rtAssistActions').hidden = !plan.steps.length;
    if (plan.steps.length) $('#rtAssistRun').focus();
  }
  $('#rtAssistDecline').addEventListener('click', () => { $('#rtAssistActions').hidden = true; aProgress('Plan declined. Nothing ran.'); });

  $('#rtAssistRun').addEventListener('click', async () => {
    const plan = st.plan; if (!plan) return;
    if (!samePlane(plan.at)) { dropPlan(); return; }
    $('#rtAssistActions').hidden = true; st.running = true; $('#rtAssistCancel').hidden = false; syncChannels();
    const items = [...$('#rtAssistSteps').children];
    let last = null, i = 0, drew = false;
    try {
      for (; i < plan.steps.length; i++) {
        const s = plan.steps[i];
        items[i].dataset.state = 'running';
        last = await run(s.tool, s.arguments, s.needs_approval, aProgress);
        items[i].dataset.state = 'done';
        if ((s.tool === 'predict_image' || s.tool === 'evaluate_image') && last.outputs?.includes('segmentation_mask.tif')) {
          st.lastSeg = last.job_id; st.lastStack = plan.at.stack;
          const n = await loadMask(last, plan.channel, plan.at);
          drew = true;
          aProgress(`${n} objects loaded into the viewer and measured here.`);
        }
      }
      aProgress('Reading the outputs for the summary.');
      showSummary(await client.explain(last.job_id), plan);
      aProgress(drew ? 'Done. Check the outlines in the viewer before you export.' : 'Done.');
    } catch (e) {
      if (items[i]) items[i].dataset.state = 'failed';
      const stopped = e.message.startsWith('cancelled');
      const text = stopped ? 'Cancelled. The step was stopped and nothing was loaded.' : e.message;
      aProgress(text);
      studio.message(`Assistant: ${text}`, stopped ? 'warn' : 'error');
    } finally { st.running = false; st.job = null; st.plan = null; $('#rtAssistCancel').hidden = true; syncChannels(); }
  });

  function showSummary(sum, plan) {
    if (plan.at.stack !== studio.stack) return; // another image is open now
    st.summaryStack = plan.at.stack;
    const li = (arr, f) => arr.map(f).join('');
    $('#rtAssistSummary').innerHTML = `<h3>Summary</h3>
      <p class="ws-muted"><small>${esc(plan.at.stack.source?.name || 'This image')}, channel ${plan.channel + 1}, Z ${plan.at.z + 1}, time ${plan.at.t + 1}.</small></p>
      ${sum.observations.length ? `<h4>Observed</h4><ul class="rt-obs">${li(sum.observations, o => `<li>${esc(o.text)} <small>from ${esc(o.source)}</small></li>`)}</ul>` : ''}
      ${sum.flags.length ? `<h4>Check</h4><ul class="rt-flags">${li(sum.flags, f => `<li>${esc(f.text)} <b>${esc(f.action)}</b> <small>from ${esc(f.source)}</small></li>`)}</ul>` : ''}
      <ul class="rt-notes">${li(sum.notes, n => `<li>${esc(n)}</li>`)}</ul>`;
    $('#rtAssistSummary').hidden = false;
  }

  function showResult(ins, seg, n) {
    const r = seg.result || {}, cal = r.spatial_calibration || {};
    const rows = [
      ['Objects measured here', n], ['Objects reported by the model', r.n_instances],
      ['Image (runtime inspect)', `${(ins.result.shape || []).join(' × ')} ${ins.result.dtype || ''}`],
      ['Pixel size', cal.available ? `${(+cal.pixel_size_x_um_per_px).toFixed(4)} µm (${esc(cal.source)})` : 'not recorded'],
      ['Decoder', r.decoder], ['Model SHA-256', (seg.provenance?.model_sha256 || '').slice(0, 16) + '…'],
      ['Runtime job', seg.job_id], ['Status', 'Experimental'],
    ];
    $('#rtResult').innerHTML = `<h3>Result</h3><dl class="st-meta">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${fmt(v)}</dd>`).join('')}</dl>
      <div class="st-row">${(seg.outputs || []).map(name => `<button class="ws-btn ghost small" type="button" data-out="${esc(name)}">${esc(name)}</button>`).join('')}</div>
      <details class="st-defs"><summary>Provenance</summary><pre class="rt-prov">${esc(JSON.stringify(seg.provenance, null, 2))}</pre></details>`;
    $('#rtResult').hidden = false;
    $('#rtResult').querySelectorAll('[data-out]').forEach(b => b.addEventListener('click', async () => {
      const name = b.dataset.out;
      try { studio.download(name, new Uint8Array(await client.file(seg.job_id, name)), name.endsWith('.json') ? 'application/json' : name.endsWith('.csv') ? 'text/csv' : 'application/octet-stream'); }
      catch (e) { studio.message(e.message, 'error'); }
    }));
  }

  // Reach out to this computer only when asked, or when this tab already paired.
  if (client.paired) check();
}

const m = document.getElementById('runtimeMount');
if (m) mountRuntimePanel(m);
