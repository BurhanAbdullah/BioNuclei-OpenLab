// Phenotype and Spatial panels. They read the nuclei table, never change it, and write no
// biological names: a class is only what the person calls it.

import { CLASS_COLOURS, nice, numericColumns, classify, histogram, spatialStats, median } from './phenotype.js?v=d23bb34623';
import { learnClasses } from './objectclass.js?v=3ffb541b00';
import { SOFTWARE } from './stack.js?v=d332d25910';
import { mountRipley } from './ripley-ui.js?v=8ffc0a5451';
import { toCsv } from './export.js?v=4455f3011c';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rgb = c => `rgb(${c.join()})`;
const fmt = v => v == null || !Number.isFinite(v) ? 'n/a' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en') : String(+v.toPrecision(3));
const W = 340, H = 250, M = { l: 44, r: 18, t: 12, b: 34 };

export function mountPhenotype(studio, root, spatialRoot) {
  const st = { x: 'area_px', y: null, gateX: null, gateY: null, names: ['Both high', 'High Y only', 'Both low', 'High X only'], paint: false, noEdge: false, rows: [], res: null, lines: false, spatial: null, mode: 'gates', examples: new Map(), learned: null };
  root.innerHTML = `
    <p class="st-note" id="phNone">Outline the nuclei in Segmentation first. Every nucleus then appears here as a point.</p>
    <div id="phBody" hidden>
      <div class="st-row"><label>X axis <select id="phX"></select></label><label>Y axis <select id="phY"></select></label></div>
      <div class="ph-plot" id="phPlot"></div>
      <div class="st-row"><label>Gate X <input id="phGX" type="number" step="any"></label><label>Gate Y <input id="phGY" type="number" step="any"></label></div>
      <p class="ws-muted" id="phHint">Drag a dashed line, or type a value. Click a point to find its nucleus.</p>
      <div class="st-row"><label><input type="checkbox" id="phPaint"> Colour the nuclei by class</label><label><input type="checkbox" id="phEdge"> Leave out nuclei cut by the image edge</label></div>
      <table class="st-table ph-classes" id="phClasses"></table>
      <details id="phLearn"><summary>Classify by example</summary>
        <p class="ws-muted">Choose a class, select a nucleus on the image or a point on the plot, and press Add. Mark at least 3 nuclei of each class you use. Studio learns from their measurements (a random forest, not their position) and sorts every other nucleus. Experimental: check the result on the image.</p>
        <div class="st-row"><label>Class <select id="phLearnClass"></select></label><button class="ws-btn ghost small" type="button" id="phLearnAdd">Add the selected nucleus</button>
          <button class="ws-btn ghost small" type="button" id="phLearnDel">Remove it</button><button class="ws-btn ghost small" type="button" id="phLearnClear">Clear examples</button></div>
        <p class="ws-fine" id="phLearnCount" role="status">No examples yet.</p>
        <div class="st-row"><button class="ws-btn small" type="button" id="phLearnRun">Learn and sort every nucleus</button></div>
        <div class="st-row" role="radiogroup" aria-label="Which rule sorts the nuclei"><label><input type="radio" name="phMode" value="gates" checked> Use the gates</label><label><input type="radio" name="phMode" value="learned" disabled> Use the examples</label></div>
        <p class="ws-fine" id="phLearnSay"></p>
      </details>
      <div id="phHist"></div>
      <div class="st-row"><button class="ws-btn small" type="button" id="phCsv">Classes CSV</button><button class="ws-btn ghost small" type="button" id="phJson">Gates (JSON)</button></div>
    </div>`;
  spatialRoot.innerHTML = `
    <p class="st-note" id="spNone">Outline the nuclei in Segmentation first. This tool measures how they are spread out.</p>
    <div id="spBody" hidden>
      <div class="st-row"><label><span>Neighbour distance (<span id="spUnit">px</span>)</span> <input id="spR" type="number" min="1" step="any" value="60"></label></div>
      <div class="st-row"><label><input type="checkbox" id="spClasses" checked> Compare the classes from Phenotype</label><button class="ws-btn small" type="button" id="spRun">Measure</button></div>
      <div id="spOut" hidden></div>
      <div id="rkMount"></div>
    </div>`;
  const q = s => root.querySelector(s), p = s => spatialRoot.querySelector(s);
  let rk = null; // Ripley's K and L, mounted below
  // Nuclei outlined on another image or plane are never gated or measured on this one.
  const stale = () => !!studio.labelLayer?.state.stale;
  const result = () => stale() ? null : studio.nucleiTool?.result || null;

  function rows() { const r = result()?.rows || []; return st.noEdge ? r.filter(x => !x.touches_border) : r; }
  function fillSelects(cols) {
    const keep = (sel, v) => { sel.replaceChildren(...cols.map(c => new Option(nice(c), c))); sel.value = v; };
    if (!cols.includes(st.x)) st.x = cols[0];
    if (!cols.includes(st.y)) st.y = cols.find(c => /^mean_/.test(c) && c !== st.x) || cols.find(c => c === 'circularity') || cols.find(c => c !== st.x) || cols[0];
    keep(q('#phX'), st.x); keep(q('#phY'), st.y);
  }
  // A new axis or a new segmentation starts with its gate at the median, which splits the nuclei in half.
  const start = k => +(median(st.rows.map(r => r[k])) ?? 0).toPrecision(4);

  let seen = null;
  function refresh() {
    const r = result(); st.rows = rows(); const cols = numericColumns(st.rows), ok = cols.length > 1;
    q('#phNone').hidden = ok; q('#phBody').hidden = !ok; const some = r?.rows.length > 1; p('#spNone').hidden = some; p('#spBody').hidden = !some;
    if (r?.rows !== seen) { seen = r?.rows; p('#spOut').hidden = true; st.spatial = null; rk?.clear(); }
    const old = 'The outlined nuclei belong to another image or plane. Outline the nuclei here first.';
    q('#phNone').textContent = stale() ? old : 'Outline the nuclei in Segmentation first. Every nucleus then appears here as a point.';
    p('#spNone').textContent = stale() ? old : 'Outline the nuclei in Segmentation first. This tool measures how they are spread out.';
    if (!ok) { st.res = null; return; }
    const before = [st.x, st.y]; fillSelects(cols);
    if (st.gateX == null || before[0] !== st.x) st.gateX = start(st.x);
    if (st.gateY == null || before[1] !== st.y) st.gateY = start(st.y);
    draw();
  }
  let box = null;
  function draw() {
    st.res = st.mode === 'learned' && st.learned ? learnedRes() : classify(st.rows, st); const { classes, counts, percent, used, missing } = st.res;
    const gated = st.mode !== 'learned' || !st.learned;
    const ext = k => { let a = Infinity, b = -Infinity; for (const r of st.rows) if (Number.isFinite(r[k])) { a = Math.min(a, r[k]); b = Math.max(b, r[k]); } const pad = (b - a) * 0.04 || 1; return [a - pad, b + pad, a, b]; };
    const [x0, x1, xa, xb] = ext(st.x), [y0, y1, ya, yb] = ext(st.y); box = { x0, x1, y0, y1 };
    const X = v => M.l + (v - x0) / (x1 - x0) * (W - M.l - M.r), Y = v => H - M.b - (v - y0) / (y1 - y0) * (H - M.t - M.b);
    const cx = v => Math.max(M.l, Math.min(W - M.r, X(v))), cy = v => Math.max(M.t, Math.min(H - M.b, Y(v))), sel = studio.labelLayer?.state.selected;
    const tick = (v, a) => a === 'x' ? `<text x="${X(v)}" y="${H - M.b + 14}" text-anchor="middle">${fmt(v)}</text>` : `<text x="${M.l - 5}" y="${Y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
    const corner = [[W - M.r - 4, M.t + 12, 'end'], [M.l + 4, M.t + 12, 'start'], [M.l + 4, H - M.b - 5, 'start'], [W - M.r - 4, H - M.b - 5, 'end']];
    const focus = document.activeElement?.dataset?.gate;
    q('#phPlot').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(nice(st.x))} against ${esc(nice(st.y))}, ${used} nuclei">
      <rect class="ph-frame" x="${M.l}" y="${M.t}" width="${W - M.l - M.r}" height="${H - M.t - M.b}"/>
      ${gated ? `<g class="ph-gate" data-gate="x" tabindex="0" role="slider" aria-orientation="horizontal" aria-label="Gate X" aria-valuemin="${x0}" aria-valuemax="${x1}" aria-valuenow="${st.gateX}" aria-valuetext="${fmt(st.gateX)}"><line class="hit" x1="${cx(st.gateX)}" x2="${cx(st.gateX)}" y1="${M.t}" y2="${H - M.b}"/><path d="M${cx(st.gateX)} ${M.t}l-5 -8h10z"/><line x1="${cx(st.gateX)}" x2="${cx(st.gateX)}" y1="${M.t}" y2="${H - M.b}"/></g>
      <g class="ph-gate" data-gate="y" tabindex="0" role="slider" aria-orientation="vertical" aria-label="Gate Y" aria-valuemin="${y0}" aria-valuemax="${y1}" aria-valuenow="${st.gateY}" aria-valuetext="${fmt(st.gateY)}"><line class="hit" x1="${M.l}" x2="${W - M.r}" y1="${cy(st.gateY)}" y2="${cy(st.gateY)}"/><path d="M${W - M.r} ${cy(st.gateY)}l8 -5v10z"/><line x1="${M.l}" x2="${W - M.r}" y1="${cy(st.gateY)}" y2="${cy(st.gateY)}"/></g>` : ''}
      ${st.rows.map((r, i) => classes[i] < 0 ? '' : `<circle data-id="${r.object_id}" cx="${X(r[st.x]).toFixed(1)}" cy="${Y(r[st.y]).toFixed(1)}" r="${r.object_id === sel ? 5 : st.examples.has(r.object_id) ? 4 : 2.6}" fill="${rgb(CLASS_COLOURS[classes[i]])}"${r.object_id === sel ? ' class="is-sel"' : st.examples.has(r.object_id) ? ' class="is-example"' : ''}/>`).join('')}
      ${gated ? corner.map(([x, y, a], i) => `<text class="ph-pc" x="${x}" y="${y}" text-anchor="${a}">${percent[i].toFixed(1)}%</text>`).join('') : ''}
      ${[xa, (xa + xb) / 2, xb].map(v => tick(v, 'x')).join('')}${[ya, (ya + yb) / 2, yb].map(v => tick(v, 'y')).join('')}
      <text x="${(W + M.l) / 2}" y="${H - 4}" text-anchor="middle">${esc(nice(st.x))}</text></svg>`;
    if (focus) q(`[data-gate="${focus}"]`)?.focus({ preventScroll: true });
    if (document.activeElement !== q('#phGX')) q('#phGX').value = st.gateX; if (document.activeElement !== q('#phGY')) q('#phGY').value = st.gateY;
    if (!q('#phClasses').contains(document.activeElement)) q('#phClasses').innerHTML = `<thead><tr><th scope="col">Class</th><th scope="col">Nuclei</th><th scope="col">Share</th></tr></thead><tbody>${counts.map((c, i) => `<tr><td><i style="background:${rgb(CLASS_COLOURS[i])}"></i><input type="text" maxlength="40" data-class="${i}" aria-label="Name of class ${i + 1}" value="${esc(st.names[i])}"></td><td>${c}</td><td>${percent[i].toFixed(1)}%</td></tr>`).join('')}</tbody>`;
    else counts.forEach((c, i) => { const td = q(`[data-class="${i}"]`).closest('tr').children; td[1].textContent = c; td[2].textContent = `${percent[i].toFixed(1)}%`; });
    const h = histogram(st.rows.map(r => r[st.x]), 24), top = Math.max(...h.counts);
    q('#phHist').innerHTML = `<figure class="ch"><figcaption>${esc(nice(st.x))}, ${used} nuclei${missing ? `, ${missing} without a value` : ''}</figcaption><svg viewBox="0 0 ${W} 90" role="img" aria-label="Histogram of ${esc(nice(st.x))}, from ${fmt(h.min)} to ${fmt(h.max)}">${h.counts.map((c, i) => { const w = (W - 20) / h.counts.length, b = c / top * 62; return `<rect class="ph-bar" x="${(10 + i * w).toFixed(1)}" y="${(70 - b).toFixed(1)}" width="${(w - 1.5).toFixed(1)}" height="${b.toFixed(1)}"/>`; }).join('')}<text x="10" y="85">${fmt(h.min)}</text><text x="${W - 10}" y="85" text-anchor="end">${fmt(h.max)}</text></svg></figure>`;
    if (st.paint) studio.redraw();
    document.dispatchEvent(new CustomEvent('studio-classes'));
  }
  function learnedRes() {
    const byId = st.learned.byId, classes = st.rows.map(r => byId.has(r.object_id) ? byId.get(r.object_id) : -1);
    const counts = [0, 0, 0, 0]; let used = 0; for (const c of classes) if (c >= 0) { counts[c]++; used++; }
    return { classes, counts, used, missing: st.rows.length - used, percent: counts.map(c => used ? 100 * c / used : 0) };
  }
  function learnState() {
    q('#phLearnClass').replaceChildren(...st.names.map((n, i) => new Option(`${i + 1}. ${n}`, i))); q('#phLearnClass').value = String(st.pick ?? 0);
    const per = [0, 0, 0, 0]; for (const c of st.examples.values()) per[c]++;
    q('#phLearnCount').textContent = st.examples.size ? `Examples: ${per.map((n, i) => n ? `${n} ${st.names[i]}` : '').filter(Boolean).join(', ')}.` : 'No examples yet.';
    q('input[name=phMode][value=learned]').disabled = !st.learned;
  }
  const setGate = (k, v) => { if (!Number.isFinite(v)) return; st[k === 'x' ? 'gateX' : 'gateY'] = +v.toPrecision(5); st.spatial = null; draw(); };

  // Drag a gate, or move it with the arrow keys.
  const plot = q('#phPlot');
  plot.addEventListener('pointerdown', ev => {
    const c = ev.target.closest('circle'), g = ev.target.closest('[data-gate]');
    if (g) {
      ev.preventDefault(); const k = g.dataset.gate; g.focus({ preventScroll: true });
      const move = e => { const r = plot.querySelector('svg').getBoundingClientRect(), s = W / r.width; k === 'x'
        ? setGate('x', box.x0 + Math.max(0, Math.min(1, ((e.clientX - r.left) * s - M.l) / (W - M.l - M.r))) * (box.x1 - box.x0))
        : setGate('y', box.y0 + Math.max(0, Math.min(1, (H - M.b - (e.clientY - r.top) * s) / (H - M.t - M.b))) * (box.y1 - box.y0)); };
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
      addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    } else if (c) studio.nucleiTool.select(+c.dataset.id);
  });
  plot.addEventListener('keydown', ev => {
    const k = ev.target.closest?.('[data-gate]')?.dataset.gate; if (!k) return;
    const dir = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[ev.key]; if (!dir) return;
    ev.preventDefault(); const [a, b] = k === 'x' ? [box.x0, box.x1] : [box.y0, box.y1];
    setGate(k, st[k === 'x' ? 'gateX' : 'gateY'] + dir * (b - a) / (ev.shiftKey ? 20 : 100));
  });
  q('#phX').addEventListener('change', e => { st.x = e.target.value; st.gateX = start(st.x); st.spatial = null; draw(); });
  q('#phY').addEventListener('change', e => { st.y = e.target.value; st.gateY = start(st.y); st.spatial = null; draw(); });
  q('#phGX').addEventListener('input', e => e.target.value !== '' && setGate('x', +e.target.value));
  q('#phGY').addEventListener('input', e => e.target.value !== '' && setGate('y', +e.target.value));
  q('#phPaint').addEventListener('change', e => { st.paint = e.target.checked; studio.redraw(); });
  q('#phEdge').addEventListener('change', e => { st.noEdge = e.target.checked; st.gateX = st.gateY = null; refresh(); studio.redraw(); });
  q('#phClasses').addEventListener('input', e => { if (e.target.dataset.class) { st.names[+e.target.dataset.class] = e.target.value.trim() || `Class ${+e.target.dataset.class + 1}`; document.dispatchEvent(new CustomEvent('studio-classes')); learnState(); } });

  const selected = () => { const id = studio.labelLayer?.state.selected; if (!id) throw new Error('Select a nucleus first: click it on the image or its point on the plot.'); return id; };
  const tryIt = f => () => { try { f(); } catch (e) { studio.message(e.message + (e.hint ? ` ${e.hint}` : ''), 'error'); } };
  q('#phLearnClass').addEventListener('change', e => { st.pick = +e.target.value; });
  q('#phLearnAdd').addEventListener('click', tryIt(() => { const id = selected(); st.examples.set(id, +q('#phLearnClass').value); learnState(); draw(); }));
  q('#phLearnDel').addEventListener('click', tryIt(() => { st.examples.delete(selected()); learnState(); draw(); }));
  q('#phLearnClear').addEventListener('click', () => { st.examples.clear(); st.learned = null; st.mode = 'gates'; q('input[name=phMode][value=gates]').checked = true; q('#phLearnSay').textContent = ''; learnState(); draw(); });
  q('#phLearnRun').addEventListener('click', tryIt(() => {
    const out = learnClasses(st.rows, st.examples, 4);
    st.learned = { ...out, byId: new Map(st.rows.map((r, i) => [r.object_id, out.classes[i]])) };
    st.mode = 'learned'; q('input[name=phMode][value=learned]').checked = true; learnState(); draw();
    const top = out.importance.slice(0, 3).map(x => nice(x.column)).join(', ');
    q('#phLearnSay').textContent = `Sorted ${st.rows.length} nuclei from ${out.examples.reduce((a, b) => a + b, 0)} examples. ${out.uncertain} had less than 60% of the trees agreeing. Out-of-bag error on the examples: ${out.oob_error == null ? 'not available' : `${(100 * out.oob_error).toFixed(0)}%`} (optimistic with few examples). Most used: ${top}.`;
  }));
  root.addEventListener('change', e => { if (e.target.name === 'phMode') { st.mode = e.target.value; draw(); } });
  const name = () => (studio.stack.source?.name || 'image').replace(/\.[^.]+$/, '');
  const gates = () => ({ software: SOFTWARE, kind: 'gating', status: 'Experimental', created: new Date().toISOString(), image: { name: studio.stack.source?.name, sha256: studio.stack.source?.sha256 || null }, segmentation: result()?.source, leave_out_edge_nuclei: st.noEdge,
    rule_used: st.mode === 'learned' && st.learned ? 'learned from examples' : 'gates',
    learned: st.learned ? { method: 'random forest on per-nucleus measurements (position left out)', trees: st.learned.trees, seed: st.learned.seed, examples_per_class: st.learned.examples, oob_error: st.learned.oob_error, nuclei_below_60_percent_agreement: st.learned.uncertain, columns: st.learned.columns, importance: st.learned.importance.slice(0, 12), examples: [...st.examples].map(([object_id, c]) => ({ object_id, class: st.names[c] })) } : null,
    x: { column: st.x, gate: st.gateX }, y: { column: st.y, gate: st.gateY }, rule: 'a value equal to a gate counts as high', classes: st.names.map((n, i) => ({ name: n, nuclei: st.res.counts[i], percent: +st.res.percent[i].toFixed(3) })), note: 'Class names were typed by the user. A gate is a threshold, not evidence of a biological state.' });
  q('#phCsv').addEventListener('click', () => { const r = st.rows.map((x, i) => ({ ...x, class: st.res.classes[i] < 0 ? '' : st.names[st.res.classes[i]].replace(/^[=+\-@\t\r]/, "'$&") })); studio.download(`${name()}_classes.csv`, toCsv(r, Object.keys(r[0])), 'text/csv'); });
  q('#phJson').addEventListener('click', () => studio.download(`${name()}_gates.json`, JSON.stringify(gates(), null, 2) + '\n', 'application/json'));

  // ---------- spatial ----------
  const px = () => { const c = studio.stack?.calibration; return c?.x > 0 && /^(um|µm|μm|micron|microns)$/i.test(c.unit || 'µm') ? c.x : null; };
  const measureSpacing = () => {
    const s = studio.stack, r = rows(), k = px() || 1, u = px() ? 'µm' : 'px', radius = +p('#spR').value;
    if (!(radius > 0)) { studio.message('Type a neighbour distance above zero.', 'error'); return null; }
    if (r.length < 2) { studio.message('Outline the nuclei first.', 'error'); return null; }
    const useClasses = p('#spClasses').checked && st.res && st.rows.length === r.length;
    const out = spatialStats(r.map(a => ({ x: a.centroid_x * k, y: a.centroid_y * k })), { area: s.width * s.height * k * k, radius, classes: useClasses ? st.res.classes : null });
    st.spatial = { ...out, rows: r, unit: u, k, classNames: [...st.names] };
    const ce = out.clark_evans, word = ce == null ? '' : ce < 0.9 ? 'Closer together than random' : ce > 1.1 ? 'More evenly spaced than random' : 'Close to random';
    p('#spOut').innerHTML = `<dl class="st-meta"><dt>Nuclei</dt><dd>${out.n}</dd><dt>Density (per ${u === 'µm' ? 'mm²' : 'million px'})</dt><dd>${fmt(out.density * 1e6)}</dd><dt>Median nearest distance (${u})</dt><dd>${fmt(out.median_nearest)}</dd><dt>Median neighbours within ${fmt(radius)} ${u}</dt><dd>${fmt(out.median_neighbours)}</dd><dt>Without a neighbour</dt><dd>${out.isolated}</dd><dt>Clark-Evans ratio</dt><dd>${fmt(ce)} <small>${word}</small></dd></dl>
      <div class="st-row"><label><input type="checkbox" id="spLines"${st.lines ? ' checked' : ''}> Draw the neighbour links</label></div>
      ${out.mixing ? `<h3>Do the classes mix?</h3><table class="st-table"><thead><tr><th scope="col">Neighbours</th><th scope="col">Pairs</th><th scope="col">By chance</th><th scope="col">Ratio</th></tr></thead><tbody>${out.mixing.map(m => `<tr><td>${esc(st.names[m.a])} · ${esc(st.names[m.b])}</td><td>${m.observed}</td><td>${fmt(m.expected)}</td><td>${fmt(m.ratio)}</td></tr>`).join('')}</tbody></table><p class="ws-muted">By chance is the mean of 500 shuffles of the classes. Above 1 means found together more often. One image is not a replicate, so this is a description, not a test.</p>` : ''}
      <p class="ws-muted">The Clark-Evans ratio has no edge correction, so it reads slightly high when there are few nuclei. Nuclei cannot overlap, so a crowded field reads above 1 without any pattern. Missed or merged nuclei change every number here.</p>
      <div class="st-row"><button class="ws-btn ghost small" type="button" id="spCsv">Per nucleus CSV</button><button class="ws-btn ghost small" type="button" id="spJson">Summary (JSON)</button></div>`;
    p('#spOut').hidden = false; studio.redraw();
    studio.message(`Measured the spacing of ${out.n} nuclei.`); return { ...out, unit: u };
  };
  p('#spRun').addEventListener('click', measureSpacing);
  studio.spatialTool = { run: async () => { refresh(); return measureSpacing(); } };
  spatialRoot.addEventListener('change', e => { if (e.target.id === 'spLines') { st.lines = e.target.checked; studio.redraw(); } });
  spatialRoot.addEventListener('click', e => {
    const a = st.spatial; if (!/^sp(Csv|Json)$/.test(e.target.id)) return;
    if (!a) { studio.message('The gates or the nuclei changed. Press Measure again before saving.', 'error'); return; }
    if (e.target.id === 'spCsv') { const r = a.rows.map((x, i) => ({ object_id: x.object_id, centroid_x_px: x.centroid_x, centroid_y_px: x.centroid_y, [`nearest_distance_${a.unit === 'µm' ? 'um' : 'px'}`]: a.nearest[i], neighbours: a.neighbours[i] })); studio.download(`${name()}_spatial.csv`, toCsv(r, Object.keys(r[0])), 'text/csv'); }
    else { const { rows: _r, nearest: _n, neighbours: _m, pairs, k: _k, classNames, mixing, ...rest } = a; studio.download(`${name()}_spatial.json`, JSON.stringify({ software: SOFTWARE, kind: 'spatial summary', status: 'Experimental', created: new Date().toISOString(), image: { name: studio.stack.source?.name, sha256: studio.stack.source?.sha256 || null }, ...rest, links: pairs.length, mixing: mixing?.map(m => ({ ...m, a: classNames[m.a], b: classNames[m.b] })) || null, limits: ['no edge correction', 'one image is not a replicate'] }, null, 2) + '\n', 'application/json'); }
  });

  // ---------- on the image ----------
  const paint = document.createElement('canvas');
  studio.overlays.push(ctx => {
    const r = result(), o = studio.objects, s = studio.stack; if (!r || !o || !s || o.labels.length !== s.width * s.height) return;
    if (st.paint && st.res && studio.labelLayer.state.visible) {
      // Painted behind the outlines that are already there.
      const cls = new Map(st.rows.map((x, i) => [x.object_id, st.res.classes[i]])), L = o.labels, img = new ImageData(s.width, s.height), d = img.data;
      for (let i = 0; i < L.length; i++) { const c = L[i] ? cls.get(L[i]) : null; if (c == null || c < 0) continue; const k = CLASS_COLOURS[c]; d[i * 4] = k[0]; d[i * 4 + 1] = k[1]; d[i * 4 + 2] = k[2]; d[i * 4 + 3] = 130; }
      paint.width = s.width; paint.height = s.height; paint.getContext('2d').putImageData(img, 0, 0);
      ctx.save(); ctx.globalCompositeOperation = 'destination-over'; ctx.drawImage(paint, 0, 0); ctx.restore();
    }
    if (st.lines && st.spatial) {
      ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = Math.max(1, 1.2 / (studio.scale || 1)); ctx.beginPath();
      for (const [a, b] of st.spatial.pairs) { const A = st.spatial.rows[a], B = st.spatial.rows[b]; ctx.moveTo(A.centroid_x + .5, A.centroid_y + .5); ctx.lineTo(B.centroid_x + .5, B.centroid_y + .5); }
      ctx.stroke(); ctx.restore();
    }
  });

  // Ripley uses every outlined nucleus: its edge correction already accounts for the border.
  rk = mountRipley(studio, p('#rkMount'), { rows: () => result()?.rows || [], px, name, software: SOFTWARE });
  let unit = null;
  const later = () => requestAnimationFrame(() => { const u = px() ? 'µm' : 'px'; if (u !== unit) { unit = u; p('#spUnit').textContent = u; if (px()) p('#spR').value = +(60 * px()).toPrecision(2); rk?.sync(); } refresh(); });
  studio.onObjects(() => {
    st.gateX = st.gateY = null;
    if (st.examples.size || st.learned) { st.examples.clear(); st.learned = null; st.mode = 'gates'; q('input[name=phMode][value=gates]').checked = true; q('#phLearnSay').textContent = 'The nuclei were outlined again, so the examples were cleared.'; }
    learnState(); later();
  }); studio.onChange(later);
  studio.phenotype = { get state() { return { x: st.x, y: st.y, gateX: st.gateX, gateY: st.gateY, names: [...st.names] }; }, classOf(id) { const i = st.rows.findIndex(r => r.object_id === id); return i < 0 || !st.res || st.res.classes[i] < 0 ? null : { name: st.names[st.res.classes[i]], colour: rgb(CLASS_COLOURS[st.res.classes[i]]) }; }, redraw: () => { if (st.res) draw(); } };
  refresh(); learnState();
}
