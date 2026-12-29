// Batch panel: choose files, use the settings of Segmentation and Foci, get one table for all.

import { analyseFile, compareGroups, groupOf } from './batch.js?v=5e602857d8';
import { readImage, IMAGE_NAME } from './formats.js?v=20f6b35f5d';
import { SOFTWARE, derive } from './stack.js?v=d332d25910';
import { groupChannelFiles, commonChannels, mergeField } from './channels.js?v=089ddd369c';
import { toCsv } from './export.js?v=4455f3011c';
import { buildDesign, parseSheet, summarise, compare as compareReplicates, superPlot, DEFAULT_PATTERN } from './replicates.js?v=6ebc63812e';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = v => v == null || !Number.isFinite(v) ? '' : Number.isInteger(v) ? v.toLocaleString('en') : String(+v.toPrecision(3));
const safe = r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/^[=+\-@\t\r]/, "'$&") : v])); // a file name must not run as a spreadsheet formula

export function mount(studio, root) {
  const st = { res: null, stop: null };
  root.innerHTML = `
    <div class="st-row"><label>Files (TIFF) <input id="baFiles" type="file" multiple accept=".tif,.tiff,.ome.tif,.nd2,.czi,.lif,image/tiff"></label><label title="A folder of condition/replicate/image folders, such as control/rep1/field01.tif">Or a folder <input id="baFolder" type="file" webkitdirectory multiple></label><span class="ws-muted" id="baCount"></span></div>
    <div class="st-row"><label>Nuclear channel <input id="baNuc" type="number" min="1" max="20" value="1"></label><label>Z-stacks <select id="baZ"><option value="max">Maximum over Z</option><option value="middle">Middle plane</option></select></label></div>
    <h3>Pipeline</h3><p class="ws-muted">Runs from top to bottom on every file. Settings come from each tool's own panel.</p>
    <ol class="ba-steps">
      <li class="is-on"><span><b>Check quality</b><small>Saturation, noise and background. Always on.</small></span></li>
      <li><label><input type="checkbox" id="baAlign"><span><b>Align channels</b><small id="baAlignSay"></small></span></label></li>
      <li><label><input type="checkbox" id="baBg"><span><b>Subtract background</b><small id="baBgSay"></small></span></label></li>
      <li class="is-on"><span><b>Outline nuclei</b><small id="baSegSay"></small></span><select id="baMethod" aria-label="How to outline nuclei"><option value="classical">Classical</option><option value="small-net">Small network</option></select></li>
      <li><label><input type="checkbox" id="baRing"><span><b>Measure the ring around each nucleus</b><small id="baRingSay"></small></span></label></li>
      <li><label><input type="checkbox" id="baSpots"><span><b>Count spots (foci)</b><small id="baSpotSay"></small></span></label><label class="ba-ch">Channel <input id="baSpot" type="number" min="1" max="20" value="2"></label></li>
      <li><label><input type="checkbox" id="baChrom"><span><b>Count chromatin domains</b><small id="baChromSay"></small></span></label><label class="ba-ch">Channel <input id="baChromCh" type="number" min="1" max="20" value="1"></label></li>
      <li><label><input type="checkbox" id="baClus"><span><b>Measure clustering (Ripley's L)</b><small>Mean of L(r) − r up to the distance, edge-corrected. Above 0 clustered, below 0 evenly spaced. One value per image, so replicates can be compared.</small></span></label><label class="ba-ch">Up to <input id="baClusR" type="number" min="0" step="any" value="50"></label><label class="ba-ch"><select id="baClusU" aria-label="Unit of the distance"><option>µm</option><option>px</option></select></label></li>
      <li class="is-on"><span><b>Measure and collect</b><small>One row per nucleus, one row per file.</small></span></li>
    </ol>
    <div class="st-row"><button class="ws-btn ghost small" type="button" id="baSave">Save pipeline</button><label class="rg-load">Load pipeline <input id="baLoad" type="file" accept=".json,application/json"></label></div>
    <div class="st-row"><label title="Images measured at the same time, each in its own worker on this device">At once <select id="baPar"></select></label><button class="ws-btn small" type="button" id="baRun">Run batch</button><button class="ws-btn ghost small" type="button" id="baStop" hidden>Stop</button><span class="ws-muted" id="baSay" aria-live="polite"></span></div>
    <div id="baOut" hidden><div class="st-table-wrap" tabindex="0" role="region" aria-label="One row per file"><table class="st-table" id="baTable"></table></div><div id="baErrors"></div>
      <div class="st-row"><button class="ws-btn small" type="button" data-ba="files">Files CSV</button><button class="ws-btn ghost small" type="button" data-ba="nuclei">All nuclei CSV</button><button class="ws-btn ghost small" type="button" data-ba="json">Settings and log (JSON)</button></div>
      <h3>Biological replicates</h3><p class="ws-muted">Each replicate's value is the mean of its nuclei; conditions are compared on replicate values, so n is the number of replicates, not nuclei.</p>
      <div class="st-row"><label>Design from <select id="baDesign"><option value="folders">Folders: condition/replicate/image</option><option value="folders-tech">Folders: condition/replicate/technical replicate/image</option><option value="names">File names</option><option value="sheet">Sample sheet (CSV)</option></select></label>
        <label id="baPatLabel" hidden title="A regular expression with the groups condition and replicate">Pattern <input id="baPat" type="text" maxlength="200" spellcheck="false"></label>
        <label id="baSheetLabel" hidden>Sheet <input id="baSheet" type="file" accept=".csv,text/csv"></label></div>
      <div class="st-row"><label>Measure <select id="baMeasure"></select></label><label>Control <input id="baRef" type="text" maxlength="60" placeholder="first condition"></label><label title="Replicates with the same name in two conditions come from the same experiment, such as the same day"><input type="checkbox" id="baPaired"> Replicates are paired</label><button class="ws-btn small" type="button" id="baRep">Summarise by replicate</button></div>
      <div id="baRepOut"></div>
      <h3>Compare two groups</h3><p class="ws-muted">Type a word that is in the file names of each group. Each file counts as one sample.</p>
      <div class="st-row"><label>Group A <input id="baA" type="text" maxlength="40" placeholder="control"></label><label>Group B <input id="baB" type="text" maxlength="40" placeholder="treated"></label><button class="ws-btn small" type="button" id="baCompare">Compare</button></div><div id="baCmp"></div></div>`;
  const q = s => root.querySelector(s), el = id => document.getElementById(id), n = (id, d) => { const e = el(id), v = e?.value.trim(); return v === '' || v == null || !Number.isFinite(+v) ? d : +v; };
  // The settings are read from the two panels, so what was tried on one image is what runs on all.
  function settings() {
    const method = el('fociMethod')?.value || 'log', on = id => q(id).checked, bg = { method: el('bgMethod')?.value || 'rolling_ball', size: n('bgSize', 25) };
    const thr = el('morphThr')?.value || 'otsu', by = el('morphSplitBy')?.value || 'distance', chosen = q('#baMethod').value === 'classical' && (thr !== 'otsu' || by !== 'distance') && studio.segmentationMethodOptions;
    const chrom = on('#baChrom') ? { channel: Math.max(1, n('baChromCh', 1)) - 1, options: { method: el('chMethod')?.value || 'zscore', k: n('chK', 1.5), smooth: n('chSmooth', 0.7), minDomainArea: n('chMinA', 4), localSigma: n('chLocal', 6), split: el('chSplit')?.checked ?? false, background: el('chBg')?.checked === false ? 'none' : 'outside' } } : null;
    return { nuclearChannel: Math.max(1, n('baNuc', 1)) - 1, projection: q('#baZ').value, method: chosen ? 'methods' : q('#baMethod').value, methods: chosen ? studio.segmentationMethodOptions() : null, chromatin: chrom, align: on('#baAlign') ? { maxShift: n('alMax', 50) } : null, background: on('#baBg') ? bg : null,
      segmentation: { smooth: n('morphSmooth', 1), minArea: n('morphMinArea', 80), split: el('morphSplit')?.checked ?? true, minDistance: n('morphSeed', 8), excludeBorder: el('morphBorder')?.checked ?? false }, network: { minArea: n('netMin', 20), shrink: n('netShrink', 1) },
      ring: on('#baRing') ? { width: Math.max(1, n('ringWidth', 5)), gap: Math.max(0, n('ringGap', 1)) } : null,
      clustering: on('#baClus') ? { distance: n('baClusR', 50), unit: q('#baClusU').value === 'px' ? 'px' : 'µm' } : null,
      spots: on('#baSpots') ? { channel: Math.max(1, n('baSpot', 2)) - 1, options: { method: method === 'log' || method === 'dog' ? method : 'log', diameter: n('fociDiam', 3.5), sensitivity: n('fociSens', 5), minDistance: n('fociDist', null) } } : null };
  }
  function say() {
    const set = (id, t) => { if (q(id).textContent !== t) q(id).textContent = t; }, bgName = el('bgMethod')?.selectedOptions[0]?.textContent || 'Rolling ball';
    set('#baAlignSay', `To the nuclear channel, at most ${n('alMax', 50)} px.`); set('#baBgSay', `${bgName}, size ${n('bgSize', 25)} px.`);
    set('#baSegSay', q('#baMethod').value === 'small-net' ? `Min area ${n('netMin', 20)} px${n('netShrink', 1) > 1 ? `, shrunk ${n('netShrink', 1)} times first` : ''}.` : `Smoothing ${n('morphSmooth', 1)} px, min area ${n('morphMinArea', 80)} px, ${el('morphSplit')?.checked ?? true ? `split at ${n('morphSeed', 8)} px` : 'no splitting'}${el('morphBorder')?.checked ? ', edge objects dropped' : ''}.`);
    set('#baChromSay', `${el('chMethod')?.selectedOptions[0]?.textContent || 'Z-score'} rule, from the Chromatin panel.`);
    set('#baRingSay', `${n('ringWidth', 5)} px wide, ${n('ringGap', 1)} px from the nucleus.`); set('#baSpotSay', `${n('fociDiam', 3.5)} px, sensitivity ${n('fociSens', 5)}.`);
  }
  // A pipeline file holds settings only, never images or file names.
  function applyPipeline(p) {
    const put = (id, v) => { const e = el(id); if (!e || v == null) return; if (e.type === 'checkbox') e.checked = !!v; else if (e.tagName === 'SELECT') { if ([...e.options].some(o => o.value === String(v) && !o.disabled)) e.value = String(v); } else if (Number.isFinite(+v)) e.value = String(+v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, g = p.segmentation || {};
    put('baNuc', (p.nuclearChannel ?? 0) + 1); put('baZ', p.projection); put('baMethod', p.method); for (const [id, v] of [['baAlign', p.align], ['baBg', p.background], ['baRing', p.ring], ['baSpots', p.spots], ['baChrom', p.chromatin], ['baClus', p.clustering]]) put(id, v ? 1 : 0);
    if (p.clustering) { put('baClusR', p.clustering.distance); put('baClusU', p.clustering.unit); }
    put('alMax', p.align?.maxShift); put('bgMethod', p.background?.method); put('bgSize', p.background?.size); put('morphSmooth', g.smooth); put('morphMinArea', g.minArea); put('morphSplit', g.split); put('morphSeed', g.minDistance); put('morphBorder', g.excludeBorder); put('netMin', p.network?.minArea); put('netShrink', p.network?.shrink); put('ringWidth', p.ring?.width); put('ringGap', p.ring?.gap);
    if (p.spots) { put('baSpot', (p.spots.channel ?? 1) + 1); put('fociMethod', p.spots.options?.method); put('fociDiam', p.spots.options?.diameter); put('fociSens', p.spots.options?.sensitivity); }
    say();
  }

  // Files saved one per channel (field01_DAPI.tif, field01_FITC.tif, ...) become one image per field, in
  // wavelength order. A field whose channels differ from most fields is not measured, so that a channel
  // number means the same dye in every row.
  function chosenItems() {
    const files = chosenFiles(), names = files.map(f => f.webkitRelativePath || f.name);
    const g = groupChannelFiles(names), common = commonChannels(g.fields).join(', '), items = [];
    for (const f of g.fields) {
      const sig = f.members.map(m => m.dye.name).join(', ');
      items.push({ first: f.members[0].index, name: f.key, files: f.members.map(m => files[m.index]), members: f.members,
        error: sig !== common ? `has ${sig}, but most fields have ${common}. Not measured, so each channel number keeps one meaning.` : null });
    }
    for (const i of g.singles) items.push({ first: i, name: names[i], files: [files[i]], members: null, error: null });
    for (const l of g.incomplete) items.push({ first: l.index, name: l.key, files: [files[l.index]], members: null,
      error: `has only ${l.dye.name}, but most fields have ${common}. Not measured, so each channel number keeps one meaning.` });
    items.sort((a, b) => a.first - b.first);
    return { items, fields: g.fields.length, incomplete: g.incomplete.length, channels: common, problems: g.problems.filter(x => /two files/.test(x)) };
  }
  async function readItem(it) {
    if (!it.members) return readImage(await it.files[0].arrayBuffer(), { UTIF: window.UTIF, name: it.name });
    const stacks = [];
    for (const f of it.files) stacks.push(await readImage(await f.arrayBuffer(), { UTIF: window.UTIF, name: f.webkitRelativePath || f.name }));
    const merged = await mergeField(stacks, it.members);
    return derive(merged, { source: { ...merged.source, name: it.name } });
  }

  async function run() {
    const chosen = chosenItems(), files = chosen.items; if (!files.length) { studio.message('Choose the files first.', 'error'); return; }
    const s = settings(), stop = new AbortController(), t0 = performance.now(), res = { settings: s, summaries: [], nuclei: [], errors: [], warnings: [], files: files.length, stopped: false }; st.stop = stop;
    q('#baRun').disabled = true; q('#baStop').hidden = false;
    // Several files at once, each read only when its turn comes and dropped after it is measured, so a
    // hundred images never sit in memory together. Results are put back in file order.
    const par = Math.max(1, Math.min(+q('#baPar').value || 1, files.length)), done = new Array(files.length);
    let next = 0, finished = 0;
    const tick = () => { const sec = (performance.now() - t0) / 1000, left = finished ? sec / finished * (files.length - finished) : null; q('#baSay').textContent = `${finished} of ${files.length} files done${left != null && finished < files.length ? `, about ${left < 90 ? `${Math.ceil(left)} s` : `${Math.ceil(left / 60)} min`} left` : ''}.`; };
    async function lane() {
      while (!stop.signal.aborted) {
        const i = next++; if (i >= files.length) return;
        const f = files[i];
        // Files in a chosen folder are named by their path in it, because replicate folders often hold files of the same name.
        try { if (f.error) throw new Error(f.error); const r = await analyseFile(await readItem(f), s, { signal: stop.signal }); done[i] = { ok: r }; }
        catch (e) { if (stop.signal.aborted) return; done[i] = { error: e.message }; }
        finished++; tick();
      }
    }
    try {
      tick();
      await Promise.all(Array.from({ length: par }, lane));
      if (stop.signal.aborted) res.stopped = true;
      done.forEach((d, i) => { const f = files[i]; if (!d) return; if (d.error) { res.errors.push({ file: f.name, error: d.error }); return; } res.summaries.push(d.ok.summary); for (const row of d.ok.nuclei) res.nuclei.push(row); if (d.ok.warnings.length) res.warnings.push({ file: f.name, warnings: d.ok.warnings }); });
      for (const pr of chosen.problems) res.warnings.push({ file: pr.split(':')[0], warnings: [pr] });
      if (chosen.fields) res.channel_files = { fields: chosen.fields, channels: chosen.channels.split(', ') };
      res.parallel = par; res.paths = files.map(f => ({ name: f.name, path: f.name }));
      res.seconds = +((performance.now() - t0) / 1000).toFixed(1); st.res = res; render();
      q('#baSay').textContent = `${res.stopped ? 'Stopped. ' : ''}${res.summaries.length} of ${files.length} files measured in ${res.seconds} s.`;
      studio.message(q('#baSay').textContent, res.errors.length ? 'warn' : '');
    } finally { st.stop = null; q('#baRun').disabled = false; q('#baStop').hidden = true; }
  }
  function render() {
    const r = st.res, cols = [['file', 'File'], ['nuclei', 'Nuclei'], ['median_area_px', 'Median area (px)'], ...(r.settings.spots ? [['mean_spots_per_nucleus', 'Spots per nucleus']] : []), ...(r.settings.chromatin ? [['mean_chromatin_domains', 'Domains per nucleus']] : []), ['signal_to_noise', 'Signal to noise'], ['quality_warnings', 'Warnings']];
    q('#baOut').hidden = false; q('#baCmp').innerHTML = ''; q('#baRepOut').innerHTML = ''; st.rep = null;
    q('#baTable').innerHTML = `<thead><tr>${cols.map(c => `<th scope="col">${c[1]}</th>`).join('')}</tr></thead><tbody>${r.summaries.slice(0, 500).map(s => `<tr>${cols.map(([k]) => `<td>${k === 'file' ? esc(s.file) : fmt(s[k])}</td>`).join('')}</tr>`).join('')}</tbody>`;
    q('#baErrors').innerHTML = r.errors.length ? `<p class="st-note">${r.errors.length} file${r.errors.length === 1 ? ' was' : 's were'} not measured:</p><ul class="rt-notes">${r.errors.map(e => `<li>${esc(e.file)}: ${esc(e.error)}</li>`).join('')}</ul>` : '';
  }
  function chosenFiles() { const tif = f => IMAGE_NAME.test(f.name); return [...q('#baFolder').files].filter(tif).concat([...q('#baFiles').files].filter(tif)); }
  async function byReplicate() {
    const r = st.res; if (!r) return;
    const source = q('#baDesign').value;
    let sheet = null;
    try {
      if (source === 'sheet') { const f = q('#baSheet').files[0]; if (!f) { studio.message('Choose the sample sheet first.', 'error'); return; } sheet = parseSheet(await f.text()); }
      const design = buildDesign(r.paths || r.summaries.map(s => ({ name: s.file })), { source: source === 'folders-tech' ? 'folders' : source, technical: source === 'folders-tech', pattern: q('#baPat').value.trim() || DEFAULT_PATTERN, sheet });
      const measures = [...new Set(r.nuclei.flatMap(Object.keys))].filter(k => /^(area_px|area_um2|circularity|spot_count|chromatin_|mean_)/.test(k) && r.nuclei.some(x => Number.isFinite(x[k])));
      const sum = summarise(design, r.nuclei.filter(x => !x.touches_border), r.summaries, { measures, imageMeasures: ['nuclei', ...(r.settings.clustering ? ['clustering_mean_L_minus_r'] : [])], fociAtLeast: r.settings.spots ? 1 : null });
      const keys = sum.valueKeys, sel = q('#baMeasure'), want = sel.value && keys.includes(sel.value) ? sel.value : (keys.find(k => k === 'spot_count') || keys.find(k => k === 'chromatin_domain_count') || keys[0]);
      sel.innerHTML = keys.map(k => `<option value="${esc(k)}" ${k === want ? 'selected' : ''}>${esc(k.replace(/_/g, ' '))}</option>`).join('');
      const cmp = compareReplicates(sum, want, { reference: q('#baRef').value.trim() || null, paired: q('#baPaired').checked });
      st.rep = { design, summary: sum, compare: cmp, measure: want, svg: superPlot(design, r.nuclei.filter(x => !x.touches_border), sum, want, { label: want.replace(/_/g, ' ') }) };
      const p = v => v == null ? '' : v < 0.001 ? '< 0.001' : v.toFixed(3);
      q('#baRepOut').innerHTML = `${design.warnings.length ? `<ul class="rt-notes">${design.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
        <div class="ba-superplot">${st.rep.svg}</div>
        <div class="st-table-wrap" tabindex="0" role="region" aria-label="One row per biological replicate"><table class="st-table" id="baRepTable"><thead><tr><th scope="col">Condition</th><th scope="col">Replicate</th>${sum.technical ? '<th scope="col">Technical replicates</th>' : ''}<th scope="col">Images</th><th scope="col">Nuclei</th><th scope="col">${esc(want.replace(/_/g, ' '))}</th></tr></thead><tbody>${sum.replicates.map(x => `<tr><td>${esc(x.condition)}</td><td>${esc(x.replicate)}</td>${sum.technical ? `<td>${x.technical_replicates}</td>` : ''}<td>${x.images}</td><td>${x.nuclei}</td><td>${fmt(x[want])}</td></tr>`).join('')}</tbody></table></div>
        <div class="st-table-wrap" tabindex="0" role="region" aria-label="Comparison of conditions"><table class="st-table" id="baRepCmp"><thead><tr><th scope="col">Condition</th><th scope="col">Against</th><th scope="col">Replicates</th><th scope="col">Difference</th><th scope="col">Hedges' g</th><th scope="col">Test</th><th scope="col">p</th><th scope="col">p, Holm</th></tr></thead><tbody>${cmp.tested ? cmp.comparisons.map(c => `<tr><td>${esc(c.condition)}</td><td>${esc(c.against)}</td><td>${c.pairs ?? cmp.conditions.find(x => x.condition === c.condition).n}</td><td>${fmt(c.mean_difference)}</td><td>${fmt(c.hedges_g)}</td><td>${esc(c.kind)}</td><td>${p(c.p)}</td><td>${p(c.p_holm)}</td></tr>`).join('') : `<tr><td colspan="8">${esc(cmp.note)}</td></tr>`}</tbody></table></div>
        ${cmp.anova ? `<p class="ws-muted">One-way ANOVA on replicate values: F(${cmp.anova.df1}, ${cmp.anova.df2}) = ${fmt(cmp.anova.F)}, p ${p(cmp.anova.p)}.</p>` : ''}
        <div class="st-row"><button class="ws-btn small" type="button" data-ba="replicates">Replicates CSV</button>${sum.technical ? '<button class="ws-btn ghost small" type="button" data-ba="technical">Technical replicates CSV</button>' : ''}<button class="ws-btn ghost small" type="button" data-ba="conditions">Conditions CSV</button><button class="ws-btn ghost small" type="button" data-ba="stats">Statistics (JSON)</button><button class="ws-btn ghost small" type="button" data-ba="superplot">SuperPlot (SVG)</button></div>`;
    } catch (e) { studio.message(e.message, 'error'); }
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
    const rep = st.rep, kind = b.dataset.ba;
    if (rep && kind === 'replicates') { studio.download('replicates.csv', toCsv(rep.summary.replicates.map(safe), Object.keys(rep.summary.replicates[0] || {})), 'text/csv'); return; }
    if (rep && kind === 'technical' && rep.summary.technical) { studio.download('technical_replicates.csv', toCsv(rep.summary.technical.map(safe), Object.keys(rep.summary.technical[0] || {})), 'text/csv'); return; }
    if (rep && kind === 'conditions') { studio.download('conditions.csv', toCsv(rep.summary.conditions.map(safe), Object.keys(rep.summary.conditions[0] || {})), 'text/csv'); return; }
    if (rep && kind === 'stats') { studio.download('replicate_statistics.json', JSON.stringify({ software: SOFTWARE, kind: 'replicate statistics', status: 'Experimental', unit: 'biological replicate', measure: rep.measure, design: { source: q('#baDesign').value, unassigned: rep.design.unassigned, warnings: rep.design.warnings }, comparison: rep.compare }, null, 2) + '\n', 'application/json'); return; }
    if (rep && kind === 'superplot') { studio.download(`superplot_${rep.measure}.svg`, rep.svg, 'image/svg+xml'); return; }
    const table = { files: r.summaries, nuclei: r.nuclei }[b.dataset.ba]; if (table && !table.length) { studio.message('There are no rows to save.', 'warn'); return; }
    if (table) { const keys = [...new Set(table.flatMap(Object.keys))]; studio.download(`batch_${b.dataset.ba}.csv`, toCsv(table.map(safe), keys), 'text/csv'); }
    else studio.download('batch_record.json', JSON.stringify({ software: SOFTWARE, kind: 'batch', status: 'Experimental', created: new Date().toISOString(), settings: r.settings, channels_count_from: 0, files: r.files, channel_files: r.channel_files || null, measured: r.summaries.length, stopped: r.stopped, seconds: r.seconds, errors: r.errors, quality_warnings: r.warnings, comparison: st.compare || null }, null, 2) + '\n', 'application/json');
  });
  q('#baSave').addEventListener('click', () => studio.download('pipeline.json', JSON.stringify({ software: SOFTWARE, kind: 'pipeline', channels_count_from: 0, pipeline: settings() }, null, 2) + '\n', 'application/json'));
  q('#baLoad').addEventListener('change', async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; try { const j = JSON.parse(await f.text()); if (j?.kind !== 'pipeline' || typeof j.pipeline !== 'object' || !j.pipeline) throw 0; applyPipeline(j.pipeline); studio.message('Pipeline loaded. Its settings are now in each tool.'); } catch { studio.message('This is not a pipeline file saved by Studio.', 'error'); } });
  q('#baRun').addEventListener('click', run); q('#baRep').addEventListener('click', byReplicate); q('#baMeasure').addEventListener('change', byReplicate);
  q('#baDesign').addEventListener('change', () => { const v = q('#baDesign').value; q('#baPatLabel').hidden = v !== 'names'; q('#baSheetLabel').hidden = v !== 'sheet'; });
  q('#baPat').placeholder = DEFAULT_PATTERN;
  const cores = Math.max(1, (navigator.hardwareConcurrency || 2) - 1), best = Math.min(4, cores);
  q('#baPar').innerHTML = [1, 2, 3, 4].filter(k => k <= Math.max(1, cores)).map(k => `<option value="${k}" ${k === best ? 'selected' : ''}>${k}</option>`).join('');
  const count = () => {
    const f = chosenFiles(); if (!f.length) { q('#baCount').textContent = ''; return; }
    const c = chosenItems();
    q('#baCount').textContent = `${f.length} image file${f.length === 1 ? '' : 's'} chosen.${c.fields ? ` ${c.fields} field${c.fields === 1 ? '' : 's'} saved one file per channel (${c.channels}), each measured as one image.` : ''}${c.incomplete ? ` ${c.incomplete} field${c.incomplete === 1 ? ' has' : 's have'} channels missing and will not be measured.` : ''}${c.problems.length ? ` ${c.problems.length} not combined: two files of one dye.` : ''}`;
  };
  q('#baFiles').addEventListener('change', count); q('#baFolder').addEventListener('change', count); q('#baStop').addEventListener('click', () => st.stop?.abort()); q('#baCompare').addEventListener('click', compare);
  document.addEventListener('input', say); document.addEventListener('change', say); studio.onChange(() => setTimeout(say)); say();
}
