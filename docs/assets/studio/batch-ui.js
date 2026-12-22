// Batch panel: choose files, use the settings of Segmentation and Foci, get one table for all.

import { analyseFile, compareGroups, groupOf } from './batch.js?v=e452725022';
import { readTiff } from './tiff.js?v=25e6e06082';
import { SOFTWARE } from './stack.js?v=80ede77285';
import { toCsv } from './export.js?v=489f05db26';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = v => v == null || !Number.isFinite(v) ? '' : Number.isInteger(v) ? v.toLocaleString('en') : String(+v.toPrecision(3));
const safe = r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/^[=+\-@\t\r]/, "'$&") : v])); // a file name must not run as a spreadsheet formula

export function mount(studio, root) {
  const st = { res: null, stop: null };
  root.innerHTML = `
    <div class="st-row"><label>Files (TIFF) <input id="baFiles" type="file" multiple accept=".tif,.tiff,image/tiff"></label></div>
    <div class="st-row"><label>Nuclear channel <input id="baNuc" type="number" min="1" max="20" value="1"></label><label>Z-stacks <select id="baZ"><option value="max">Maximum over Z</option><option value="middle">Middle plane</option></select></label></div>
    <h3>Pipeline</h3><p class="ws-muted">Runs from top to bottom on every file. Settings come from each tool's own panel.</p>
    <ol class="ba-steps">
      <li class="is-on"><span><b>Check quality</b><small>Saturation, noise and background. Always on.</small></span></li>
      <li><label><input type="checkbox" id="baAlign"><span><b>Align channels</b><small id="baAlignSay"></small></span></label></li>
      <li><label><input type="checkbox" id="baBg"><span><b>Subtract background</b><small id="baBgSay"></small></span></label></li>
      <li class="is-on"><span><b>Outline nuclei</b><small id="baSegSay"></small></span><select id="baMethod" aria-label="How to outline nuclei"><option value="classical">Classical</option><option value="small-net">Small network</option></select></li>
      <li><label><input type="checkbox" id="baRing"><span><b>Measure the ring around each nucleus</b><small id="baRingSay"></small></span></label></li>
      <li><label><input type="checkbox" id="baSpots"><span><b>Count spots</b><small id="baSpotSay"></small></span></label><label class="ba-ch">Channel <input id="baSpot" type="number" min="1" max="20" value="2"></label></li>
      <li class="is-on"><span><b>Measure and collect</b><small>One row per nucleus, one row per file.</small></span></li>
    </ol>
    <div class="st-row"><button class="ws-btn ghost small" type="button" id="baSave">Save pipeline</button><label class="rg-load">Load pipeline <input id="baLoad" type="file" accept=".json,application/json"></label></div>
    <div class="st-row"><button class="ws-btn small" type="button" id="baRun">Run batch</button><button class="ws-btn ghost small" type="button" id="baStop" hidden>Stop</button><span class="ws-muted" id="baSay" aria-live="polite"></span></div>
    <div id="baOut" hidden><div class="st-table-wrap" tabindex="0" role="region" aria-label="One row per file"><table class="st-table" id="baTable"></table></div><div id="baErrors"></div>
      <div class="st-row"><button class="ws-btn small" type="button" data-ba="files">Files CSV</button><button class="ws-btn ghost small" type="button" data-ba="nuclei">All nuclei CSV</button><button class="ws-btn ghost small" type="button" data-ba="json">Settings and log (JSON)</button></div>
      <h3>Compare two groups</h3><p class="ws-muted">Type a word that is in the file names of each group. Each file counts as one sample.</p>
      <div class="st-row"><label>Group A <input id="baA" type="text" maxlength="40" placeholder="control"></label><label>Group B <input id="baB" type="text" maxlength="40" placeholder="treated"></label><button class="ws-btn small" type="button" id="baCompare">Compare</button></div><div id="baCmp"></div></div>`;
  const q = s => root.querySelector(s), el = id => document.getElementById(id), n = (id, d) => { const e = el(id), v = e?.value.trim(); return v === '' || v == null || !Number.isFinite(+v) ? d : +v; };
  // The settings are read from the two panels, so what was tried on one image is what runs on all.
  function settings() {
    const method = el('fociMethod')?.value || 'log', on = id => q(id).checked, bg = { method: el('bgMethod')?.value || 'rolling_ball', size: n('bgSize', 25) };
    return { nuclearChannel: Math.max(1, n('baNuc', 1)) - 1, projection: q('#baZ').value, method: q('#baMethod').value, align: on('#baAlign') ? { maxShift: n('alMax', 50) } : null, background: on('#baBg') ? bg : null,
      segmentation: { smooth: n('morphSmooth', 1), minArea: n('morphMinArea', 80), split: el('morphSplit')?.checked ?? true, minDistance: n('morphSeed', 8), excludeBorder: el('morphBorder')?.checked ?? false }, network: { minArea: n('netMin', 20), shrink: n('netShrink', 1) },
      ring: on('#baRing') ? { width: Math.max(1, n('ringWidth', 5)), gap: Math.max(0, n('ringGap', 1)) } : null,
      spots: on('#baSpots') ? { channel: Math.max(1, n('baSpot', 2)) - 1, options: { method: method === 'log' || method === 'dog' ? method : 'log', diameter: n('fociDiam', 3.5), sensitivity: n('fociSens', 5), minDistance: n('fociDist', null) } } : null };
  }
  function say() {
    const set = (id, t) => { if (q(id).textContent !== t) q(id).textContent = t; }, bgName = el('bgMethod')?.selectedOptions[0]?.textContent || 'Rolling ball';
    set('#baAlignSay', `To the nuclear channel, at most ${n('alMax', 50)} px.`); set('#baBgSay', `${bgName}, size ${n('bgSize', 25)} px.`);
    set('#baSegSay', q('#baMethod').value === 'small-net' ? `Min area ${n('netMin', 20)} px${n('netShrink', 1) > 1 ? `, shrunk ${n('netShrink', 1)} times first` : ''}.` : `Smoothing ${n('morphSmooth', 1)} px, min area ${n('morphMinArea', 80)} px, ${el('morphSplit')?.checked ?? true ? `split at ${n('morphSeed', 8)} px` : 'no splitting'}${el('morphBorder')?.checked ? ', edge objects dropped' : ''}.`);
    set('#baRingSay', `${n('ringWidth', 5)} px wide, ${n('ringGap', 1)} px from the nucleus.`); set('#baSpotSay', `${n('fociDiam', 3.5)} px, sensitivity ${n('fociSens', 5)}.`);
  }
  // A pipeline file holds settings only, never images or file names.
  function applyPipeline(p) {
    const put = (id, v) => { const e = el(id); if (!e || v == null) return; if (e.type === 'checkbox') e.checked = !!v; else if (e.tagName === 'SELECT') { if ([...e.options].some(o => o.value === String(v) && !o.disabled)) e.value = String(v); } else if (Number.isFinite(+v)) e.value = String(+v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, g = p.segmentation || {};
    put('baNuc', (p.nuclearChannel ?? 0) + 1); put('baZ', p.projection); put('baMethod', p.method); for (const [id, v] of [['baAlign', p.align], ['baBg', p.background], ['baRing', p.ring], ['baSpots', p.spots]]) put(id, v ? 1 : 0);
    put('alMax', p.align?.maxShift); put('bgMethod', p.background?.method); put('bgSize', p.background?.size); put('morphSmooth', g.smooth); put('morphMinArea', g.minArea); put('morphSplit', g.split); put('morphSeed', g.minDistance); put('morphBorder', g.excludeBorder); put('netMin', p.network?.minArea); put('netShrink', p.network?.shrink); put('ringWidth', p.ring?.width); put('ringGap', p.ring?.gap);
    if (p.spots) { put('baSpot', (p.spots.channel ?? 1) + 1); put('fociMethod', p.spots.options?.method); put('fociDiam', p.spots.options?.diameter); put('fociSens', p.spots.options?.sensitivity); }
    say();
  }

  async function run() {
    const files = [...q('#baFiles').files]; if (!files.length) { studio.message('Choose the files first.', 'error'); return; }
    const s = settings(), stop = new AbortController(), t0 = performance.now(), res = { settings: s, summaries: [], nuclei: [], errors: [], warnings: [], files: files.length, stopped: false }; st.stop = stop;
    q('#baRun').disabled = true; q('#baStop').hidden = false;
    try {
      for (const [i, f] of files.entries()) {
        if (stop.signal.aborted) { res.stopped = true; break; }
        q('#baSay').textContent = `File ${i + 1} of ${files.length}: ${f.name}`;
        try { const r = await analyseFile(await readTiff(await f.arrayBuffer(), { UTIF: window.UTIF, name: f.name }), s, { signal: stop.signal }); res.summaries.push(r.summary); for (const row of r.nuclei) res.nuclei.push(row); if (r.warnings.length) res.warnings.push({ file: f.name, warnings: r.warnings }); }
        catch (e) { if (stop.signal.aborted) { res.stopped = true; break; } res.errors.push({ file: f.name, error: e.message }); }
      }
      res.seconds = +((performance.now() - t0) / 1000).toFixed(1); st.res = res; render();
      q('#baSay').textContent = `${res.stopped ? 'Stopped. ' : ''}${res.summaries.length} of ${files.length} files measured in ${res.seconds} s.`;
      studio.message(q('#baSay').textContent, res.errors.length ? 'warn' : '');
    } finally { st.stop = null; q('#baRun').disabled = false; q('#baStop').hidden = true; }
  }
  function render() {
    const r = st.res, cols = [['file', 'File'], ['nuclei', 'Nuclei'], ['median_area_px', 'Median area (px)'], ...(r.settings.spots ? [['mean_spots_per_nucleus', 'Spots per nucleus']] : []), ['signal_to_noise', 'Signal to noise'], ['quality_warnings', 'Warnings']];
    q('#baOut').hidden = false; q('#baCmp').innerHTML = '';
    q('#baTable').innerHTML = `<thead><tr>${cols.map(c => `<th scope="col">${c[1]}</th>`).join('')}</tr></thead><tbody>${r.summaries.slice(0, 500).map(s => `<tr>${cols.map(([k]) => `<td>${k === 'file' ? esc(s.file) : fmt(s[k])}</td>`).join('')}</tr>`).join('')}</tbody>`;
    q('#baErrors').innerHTML = r.errors.length ? `<p class="st-note">${r.errors.length} file${r.errors.length === 1 ? ' was' : 's were'} not measured:</p><ul class="rt-notes">${r.errors.map(e => `<li>${esc(e.file)}: ${esc(e.error)}</li>`).join('')}</ul>` : '';
  }
  function compare() {
    const r = st.res, a = q('#baA').value.trim(), b = q('#baB').value.trim(); if (!r) return;
    if (!a || !b || a.toLowerCase() === b.toLowerCase()) { studio.message('Type two different words, one for each group.', 'error'); return; }
    const keys = Object.keys(r.summaries[0] || {}).filter(k => /^(nuclei$|median_(area_px|circularity|mean_|nucleus_over)|mean_spots)/.test(k)), rows = compareGroups(r.summaries, [a, b], keys), left = r.summaries.filter(s => !groupOf(s.file, [a, b])).length, few = rows.some(x => x[`files_${a}`] < 3 || x[`files_${b}`] < 3);
    st.compare = rows;
    q('#baCmp').innerHTML = `<div class="st-table-wrap" tabindex="0" role="region" aria-label="Group comparison"><table class="st-table"><thead><tr><th scope="col">Measure, mean of files</th><th scope="col">${esc(a)} (${rows[0]?.[`files_${a}`] ?? 0})</th><th scope="col">${esc(b)} (${rows[0]?.[`files_${b}`] ?? 0})</th><th scope="col">Hedges' g</th><th scope="col">Welch p</th><th scope="col">Mann-Whitney p</th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(x.measure.replace(/_/g, ' '))}</td><td>${fmt(x[`mean_${a}`])}</td><td>${fmt(x[`mean_${b}`])}</td><td>${fmt(x.hedges_g)}</td><td>${fmt(x.welch_p)}</td><td>${fmt(x.mann_whitney_p)}</td></tr>`).join('')}</tbody></table></div>${left ? `<p class="st-note">${left} file${left === 1 ? ' is' : 's are'} in neither group, or in both, and left out.</p>` : ''}${few ? '<p class="st-note">Fewer than three files in a group. The p-values say very little.</p>' : ''}<p class="ws-muted">The p-values are not corrected for testing ${rows.length} measures. Files from one dish or animal are not independent.</p>`;
  }
  root.addEventListener('click', ev => {
    const b = ev.target.closest('[data-ba]'), r = st.res; if (!b || !r) return;
    const table = { files: r.summaries, nuclei: r.nuclei }[b.dataset.ba]; if (table && !table.length) { studio.message('There are no rows to save.', 'warn'); return; }
    if (table) { const keys = [...new Set(table.flatMap(Object.keys))]; studio.download(`batch_${b.dataset.ba}.csv`, toCsv(table.map(safe), keys), 'text/csv'); }
    else studio.download('batch_record.json', JSON.stringify({ software: SOFTWARE, kind: 'batch', status: 'Experimental', created: new Date().toISOString(), settings: r.settings, channels_count_from: 0, files: r.files, measured: r.summaries.length, stopped: r.stopped, seconds: r.seconds, errors: r.errors, quality_warnings: r.warnings, comparison: st.compare || null }, null, 2) + '\n', 'application/json');
  });
  q('#baSave').addEventListener('click', () => studio.download('pipeline.json', JSON.stringify({ software: SOFTWARE, kind: 'pipeline', channels_count_from: 0, pipeline: settings() }, null, 2) + '\n', 'application/json'));
  q('#baLoad').addEventListener('change', async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; try { const j = JSON.parse(await f.text()); if (j?.kind !== 'pipeline' || typeof j.pipeline !== 'object' || !j.pipeline) throw 0; applyPipeline(j.pipeline); studio.message('Pipeline loaded. Its settings are now in each tool.'); } catch { studio.message('This is not a pipeline file saved by Studio.', 'error'); } });
  q('#baRun').addEventListener('click', run); q('#baStop').addEventListener('click', () => st.stop?.abort()); q('#baCompare').addEventListener('click', compare);
  document.addEventListener('input', say); document.addEventListener('change', say); studio.onChange(() => setTimeout(say)); say();
}
