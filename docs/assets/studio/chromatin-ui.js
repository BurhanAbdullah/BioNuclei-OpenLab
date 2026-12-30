// Chromatin panel: domain analysis per nucleus and comparisons between
// experimental groups, with biological replicates as the unit of inference.

import { DOMAIN_METHODS, CHROMATIN_DEFINITIONS, analyseChromatin } from './chromatin.js?v=c1f46f7086';
import { describe, mean, welchT, mannWhitney, hedgesG } from './stats.js?v=da3c4c30c6';
import { getPlane, SOFTWARE, plural } from './stack.js?v=d332d25910';
import { toCsv } from './export.js?v=4455f3011c';
import { mountChromatinMap } from './chromatinmap-ui.js?v=9f4dfc3518';

const html = String.raw;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = v => v == null || Number.isNaN(v) ? 'n/a' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : Math.abs(v) < 1e-3 && v !== 0 ? v.toExponential(2) : v.toPrecision(4)) : String(v);

const METRICS = [
  ['concentration_index', 'Concentration index'], ['domain_count', 'Domain count'], ['domain_area_fraction', 'Domain area fraction'],
  ['domain_area_mean_px', 'Mean domain area (px)'], ['domain_density_per_um2', 'Domains per µm²'], ['signal_fraction_in_domains', 'Signal fraction in domains'],
  ['cv', 'Coefficient of variation'], ['mean_intensity', 'Mean intensity'], ['integrated_intensity', 'Integrated intensity'],
  ['peripheral_enrichment', 'Peripheral enrichment'], ['domain_radial_position_mean', 'Domain radial position'], ['clark_evans_ratio', 'Clark-Evans ratio'],
  ['glcm_contrast', 'Texture contrast'], ['glcm_homogeneity', 'Texture homogeneity'], ['glcm_entropy', 'Texture entropy'], ['marker_to_dna_ratio', 'Marker to DNA ratio'],
  ['nucleus_area_um2', 'Nucleus area (µm²)'],
];

export function mount(studio, root) {
  const st = { result: null, at: null, stale: false, sets: [], showDomains: true };
  const q = s => root.querySelector(s);
  root.innerHTML = html`
    <p class="ws-muted">Measures how a chromatin or DNA marker is organised inside each nucleus: bright domains, their size and spacing, how concentrated the signal is, its texture and where it sits between the centre and the edge. Then compares experimental groups using biological replicates.</p>
    <p class="st-note">A bright domain is a region where the chosen marker's signal is concentrated. It is not by itself evidence of heterochromatin or euchromatin. That depends on the marker, controls and the experiment.</p>
    <div id="chEmpty" class="st-note">Open an image and segment nuclei in Segmentation first.</div>
    <div id="chBody" hidden>
      <div class="st-ops">
        <div class="st-op">
          <h3>Marker and domains</h3>
          <div class="st-row">
            <label>Marker channel <select id="chChannel"></select></label>
            <label>Marker name <input id="chMarker" type="text" maxlength="40" placeholder="for example H3K9me3"></label>
          </div>
          <div class="st-row">
            <label>DNA channel for ratios <select id="chDna"><option value="">None</option></select></label>
          </div>
          <div class="st-row">
            <label>Domain rule <select id="chMethod">${Object.entries(DOMAIN_METHODS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
          </div>
          <p class="ws-muted" id="chHelp"></p>
          <div class="st-row">
            <label id="chKLabel" title="Number of standard deviations above the mean">k <input id="chK" type="number" min="0" max="10" step="0.1" value="1.5"></label>
            <label>Smoothing (px) <input id="chSmooth" type="number" min="0" max="5" step="0.1" value="0.7"></label>
            <label>Min domain area (px) <input id="chMinA" type="number" min="1" step="1" value="4"></label>
            <label id="chLocalLabel" hidden>Local window sigma (px) <input id="chLocal" type="number" min="2" max="50" step="1" value="6"></label>
          </div>
          <div class="st-row">
            <label><input type="checkbox" id="chSplit"> Split touching domains (watershed)</label>
            <label><input type="checkbox" id="chBg" checked> Subtract background (median outside nuclei)</label>
          </div>
          <div class="st-row"><button class="ws-btn small" type="button" id="chRun">Analyse nuclei on this plane</button></div>
        </div>
        <div class="st-op" id="chResults" hidden>
          <h3>This image</h3>
          <dl class="st-meta" id="chSummary"></dl>
          <p class="st-note" id="chStale" hidden>The image, plane or nuclei changed after the analysis. Run it again before exporting or adding to the comparison.</p>
          <div class="st-row"><label><input type="checkbox" id="chShow" checked> Show domains</label></div>
          <div class="st-row">
            <button class="ws-btn small" type="button" id="chNucCsv">Per nucleus CSV</button>
            <button class="ws-btn ghost small" type="button" id="chDomCsv">Domains CSV</button>
            <button class="ws-btn ghost small" type="button" id="chJson">Settings (JSON)</button>
          </div>
        </div>
      </div>
      <details class="st-defs"><summary>How each measurement is defined</summary><dl id="chDefs"></dl></details>
    </div>

    <div class="st-op st-compare" id="chCompare">
      <h3>Compare groups</h3>
      <p class="ws-muted">Add each analysed image with its condition and biological replicate. Replicates are independent samples, such as separate cultures, animals or patients. Images and nuclei from the same replicate are not independent, so the test between conditions uses one mean per replicate.</p>
      <div class="st-row">
        <label>Condition <input id="cmpCond" type="text" maxlength="40" placeholder="Control"></label>
        <label>Biological replicate <input id="cmpRep" type="text" maxlength="40" placeholder="1"></label>
        <button class="ws-btn small" type="button" id="cmpAdd" disabled>Add this image's nuclei</button>
      </div>
      <div class="st-table-wrap" id="cmpSetsWrap" hidden tabindex="0" role="region" aria-label="Groups"><table class="st-table" id="cmpSets"></table></div>
      <div class="st-row">
        <button class="ws-btn ghost small" type="button" id="cmpSave" disabled>Save comparison (JSON)</button>
        <label class="ws-btn ghost small st-file">Load comparison <input id="cmpLoad" type="file" accept=".json,application/json"></label>
        <button class="ws-btn ghost small" type="button" id="cmpCsv" disabled>All nuclei CSV</button>
      </div>
      <div id="cmpAnalysis" hidden>
        <div class="st-row">
          <label>Measurement <select id="cmpMetric">${METRICS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
          <label>Group A <select id="cmpA"></select></label>
          <label>Group B <select id="cmpB"></select></label>
        </div>
        <div id="cmpPlot" class="st-plot" role="img" aria-label="Distribution of the chosen measurement per condition"></div>
        <div class="st-table-wrap" tabindex="0" role="region" aria-label="Group comparison"><table class="st-table" id="cmpTable"></table></div>
        <div id="cmpTests"></div>
        <div class="st-row"><button class="ws-btn ghost small" type="button" id="cmpSummaryCsv">Summary CSV</button></div>
      </div>
      <div id="cmMount"></div>
    </div>`;

  q('#chDefs').innerHTML = Object.entries(CHROMATIN_DEFINITIONS).map(([k, v]) => `<dt>${k.replace(/_/g, ' ')}</dt><dd>${esc(v)}</dd>`).join('');
  const num = (s, d) => { const v = q(s).value.trim(); return v === '' ? d : Number(v); };
  const base = () => (studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '');
  const objectsFit = () => { const o = studio.objects, s = studio.stack; return o && s && o.width === s.width && o.height === s.height; };

  function fill() {
    const s = studio.stack, opts = s.channels.map((ch, c) => `<option value="${c}">${c + 1}. ${esc(ch.name || `Channel ${c + 1}`)}</option>`).join('');
    const prev = q('#chChannel').value; q('#chChannel').innerHTML = opts;
    const dnaIdx = s.channels.findIndex(ch => /dapi|hoechst|draq|dna/i.test(ch.name || ''));
    q('#chChannel').value = prev && +prev < s.sizeC ? prev : String(s.sizeC > 1 && dnaIdx === 0 ? 1 : 0);
    q('#chDna').innerHTML = '<option value="">None</option>' + opts;
    if (dnaIdx >= 0 && s.sizeC > 1) q('#chDna').value = String(dnaIdx);
    if (!q('#chMarker').value) q('#chMarker').value = s.channels[+q('#chChannel').value]?.name || '';
  }
  function help() {
    const m = q('#chMethod').value;
    q('#chHelp').textContent = DOMAIN_METHODS[m].help;
    q('#chKLabel').hidden = m === 'otsu'; q('#chLocalLabel').hidden = m !== 'local';
  }
  function gate() {
    const ok = !!studio.stack && objectsFit();
    q('#chEmpty').hidden = ok; q('#chBody').hidden = !ok;
    q('#chEmpty').textContent = studio.stack ? 'Segment nuclei in Segmentation first. This analysis runs inside those nuclei.' : 'Open an image and segment nuclei in Segmentation first.';
  }

  function run() {
    const s = studio.stack, o = studio.objects; if (!s || !objectsFit()) return;
    const c = +q('#chChannel').value, dnaC = q('#chDna').value === '' ? null : +q('#chDna').value;
    if (dnaC === c) { studio.message('Choose a DNA channel different from the marker channel, or None.', 'error'); return; }
    studio.message('Analysing chromatin domains.', 'busy');
    return new Promise(done => setTimeout(() => {
      try {
        const t0 = performance.now();
        const out = analyseChromatin(getPlane(s, { c, z: studio.z, t: studio.t }), o.labels, s.width, s.height, {
          method: q('#chMethod').value, k: num('#chK', 1.5), smooth: num('#chSmooth', 0.7), minDomainArea: num('#chMinA', 4), localSigma: num('#chLocal', 6),
          split: q('#chSplit').checked, background: q('#chBg').checked ? 'outside' : 'none',
          dnaPlane: dnaC == null ? null : getPlane(s, { c: dnaC, z: studio.z, t: studio.t }), markerName: q('#chMarker').value.trim() || s.channels[c].name, calibration: s.calibration,
        });
        st.result = { ...out, channel: c, dna: dnaC, ms: performance.now() - t0, nucleiSource: o.source, objects: o };
        st.at = { stack: s, z: studio.z, t: studio.t, objects: o }; st.stale = false;
        render(); studio.redraw();
        studio.message(`Analysed ${out.nuclei.length} nuclei and found ${out.domainCount} domains in ${st.result.ms.toFixed(0)} ms.`);
      } catch (e) { studio.message(`Chromatin analysis failed: ${e.message}`, 'error'); }
      done();
    }, 20));
  }
  // For the assistant (Studio 2.0): the same controls, then the same run.
  studio.chromatinTool = {
    get result() { return st.result && !st.stale ? st.result : null; },
    async run({ channel = null } = {}) {
      if (channel != null) { q('#chChannel').value = String(channel); q('#chMarker').value = studio.stack.channels[channel]?.name || ''; if (q('#chDna').value === String(channel)) q('#chDna').value = ''; }
      const before = st.result; await run();
      return st.result !== before ? st.result : null;
    },
  };

  function render() {
    const r = st.result; q('#chResults').hidden = !r; q('#cmpAdd').disabled = !r || st.stale;
    if (!r) return;
    const d = k => describe(r.nuclei.map(n => n[k]).filter(v => v != null));
    const row = (l, k) => { const x = d(k); return [l, x.n ? `${fmt(x.median)} (IQR ${fmt(x.q1)} to ${fmt(x.q3)})` : 'n/a']; };
    const items = [['Marker', r.parameters.marker], ['Nuclei', r.nuclei.length], ['Domains', r.domainCount], ['Background subtracted', fmt(r.parameters.background_value)],
      row('Domains per nucleus', 'domain_count'), row('Concentration index', 'concentration_index'), row('Domain area fraction', 'domain_area_fraction'), row('Peripheral enrichment', 'peripheral_enrichment'), row('Coefficient of variation', 'cv')];
    q('#chSummary').innerHTML = items.map(([k, v]) => `<dt>${k}</dt><dd>${esc(String(v))}</dd>`).join('');
    q('#chStale').hidden = !st.stale;
  }

  studio.overlays.push(ctx => {
    const r = st.result, s = studio.stack;
    if (!r || !st.showDomains || st.stale || !s || r.domainLabels.length !== s.width * s.height) return;
    const L = r.domainLabels, w = s.width, h = s.height, img = ctx.createImageData(w, h), px = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, l = L[i]; if (!l) continue;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || L[i - 1] !== l || L[i + 1] !== l || L[i - w] !== l || L[i + w] !== l) { px[i * 4] = 255; px[i * 4 + 1] = 61; px[i * 4 + 2] = 245; px[i * 4 + 3] = 255; }
    }
    const tmp = new OffscreenCanvas(w, h); tmp.getContext('2d').putImageData(img, 0, 0); ctx.drawImage(tmp, 0, 0);
  });

  // ---------- exports for this image ----------
  const guard = () => { if (!st.result) return false; if (st.stale) { studio.message('The image, plane or nuclei changed. Run the analysis again first.', 'error'); return false; } return true; };
  const tag = row => ({ image: studio.stack.source?.name, image_sha256: studio.stack.source?.sha256, channel: st.result.channel + 1, z: st.at.z + 1, t: st.at.t + 1, ...row });
  q('#chNucCsv').addEventListener('click', () => guard() && studio.download(`${base()}_chromatin_nuclei.csv`, toCsv(st.result.nuclei.map(tag), ['image', 'image_sha256', 'channel', 'z', 't', ...Object.keys(st.result.nuclei[0] || {})]), 'text/csv'));
  q('#chDomCsv').addEventListener('click', () => guard() && studio.download(`${base()}_chromatin_domains.csv`, toCsv(st.result.domains.map(tag), ['image', 'channel', 'z', 't', ...Object.keys(st.result.domains[0] || { nucleus_id: 0 })]), 'text/csv'));
  q('#chJson').addEventListener('click', () => guard() && studio.download(`${base()}_chromatin.json`, JSON.stringify({
    software: SOFTWARE, kind: 'chromatin_domains', created: new Date().toISOString(),
    image: { name: studio.stack.source?.name, sha256: studio.stack.source?.sha256, calibration: studio.stack.calibration, processing_steps: studio.stack.history.map(h => h.operation) },
    plane: { channel: st.result.channel, dna_channel: st.result.dna, z: st.at.z, t: st.at.t }, nuclei_source: st.result.nucleiSource,
    parameters: st.result.parameters, definitions: CHROMATIN_DEFINITIONS,
    interpretation: 'Domains are regions where the chosen marker is concentrated. They do not by themselves establish heterochromatin or euchromatin.',
    limitations: ['2-D analysis on one plane.', 'Results depend on segmentation quality and on the domain rule and k.'],
  }, null, 2) + '\n', 'application/json'));

  // ---------- comparison ----------
  function addSet() {
    if (!guard()) return;
    const cond = q('#cmpCond').value.trim(), rep = q('#cmpRep').value.trim();
    if (!cond || !rep) { studio.message('Enter a condition and a biological replicate before adding.', 'error'); return; }
    const s = studio.stack;
    if (st.sets.some(x => x.image_sha256 === s.source?.sha256 && x.z === st.at.z && x.t === st.at.t && x.channel === st.result.channel)) { studio.message('This image and plane are already in the comparison.', 'error'); return; }
    const params = st.result.parameters;
    const first = st.sets[0];
    if (first && (first.parameters.method !== params.method || first.parameters.k !== params.k || first.parameters.min_domain_area_px !== params.min_domain_area_px || first.parameters.marker !== params.marker)) {
      studio.message(`Added, but the settings differ from the first image (${first.parameters.marker}, ${first.parameters.method}, k ${first.parameters.k}). Compare images analysed with the same settings.`, 'warn');
    } else studio.message(`Added ${st.result.nuclei.length} nuclei as ${cond}, replicate ${rep}.`);
    st.sets.push({ condition: cond, replicate: rep, image: s.source?.name, image_sha256: s.source?.sha256, channel: st.result.channel, z: st.at.z, t: st.at.t, parameters: params, nuclei_source: st.result.nucleiSource, nuclei: st.result.nuclei, added: new Date().toISOString() });
    renderSets();
  }

  function renderSets() {
    const has = st.sets.length > 0;
    q('#cmpSetsWrap').hidden = !has; q('#cmpSave').disabled = !has; q('#cmpCsv').disabled = !has;
    q('#cmpSets').innerHTML = `<thead><tr><th>Condition</th><th>Replicate</th><th>Image</th><th>Nuclei</th><th></th></tr></thead><tbody>${st.sets.map((x, i) => `<tr><td>${esc(x.condition)}</td><td>${esc(x.replicate)}</td><td>${esc(x.image || '')} (Z ${x.z + 1})</td><td>${x.nuclei.length}</td><td><button class="ws-btn ghost small" type="button" data-rm="${i}">Remove</button></td></tr>`).join('')}</tbody>`;
    const conds = [...new Set(st.sets.map(x => x.condition))];
    q('#cmpAnalysis').hidden = conds.length < 1;
    for (const [id, pick] of [['#cmpA', 0], ['#cmpB', 1]]) {
      const sel = q(id), prev = sel.value;
      sel.innerHTML = conds.map(c => `<option>${esc(c)}</option>`).join('');
      sel.value = conds.includes(prev) ? prev : conds[Math.min(pick, conds.length - 1)] || '';
    }
    // Two different groups whenever two exist.
    if (conds.length > 1 && q('#cmpA').value === q('#cmpB').value) q('#cmpB').value = conds.find(c => c !== q('#cmpA').value);
    analyse();
  }

  function groupData(metric) {
    const by = new Map();
    for (const x of st.sets) for (const n of x.nuclei) {
      const v = n[metric]; if (v == null || !Number.isFinite(v)) continue;
      if (!by.has(x.condition)) by.set(x.condition, new Map());
      const reps = by.get(x.condition); if (!reps.has(x.replicate)) reps.set(x.replicate, []);
      reps.get(x.replicate).push(v);
    }
    return by;
  }

  function analyse() {
    if (!st.sets.length) return;
    const metric = q('#cmpMetric').value, label = METRICS.find(m => m[0] === metric)[1], by = groupData(metric);
    const rows = [...by.entries()].map(([cond, reps]) => {
      const repMeans = [...reps.values()].map(mean), all = [...reps.values()].flat(), dn = describe(all), dr = describe(repMeans);
      return { condition: cond, metric, replicates: reps.size, images: st.sets.filter(x => x.condition === cond).length, nuclei: all.length, mean_of_replicate_means: dr.mean, sd_of_replicate_means: dr.sd, nuclei_median: dn.median, nuclei_q1: dn.q1, nuclei_q3: dn.q3, repMeans, all };
    });
    st.summary = rows;
    q('#cmpTable').innerHTML = `<thead><tr><th>Condition</th><th>Replicates</th><th>Images</th><th>Nuclei</th><th>Mean of replicate means</th><th>SD</th><th>Nuclei median (IQR)</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.condition)}</td><td>${r.replicates}</td><td>${r.images}</td><td>${r.nuclei}</td><td>${fmt(r.mean_of_replicate_means)}</td><td>${fmt(r.sd_of_replicate_means)}</td><td>${fmt(r.nuclei_median)} (${fmt(r.nuclei_q1)} to ${fmt(r.nuclei_q3)})</td></tr>`).join('')}</tbody>`;
    q('#cmpPlot').innerHTML = stripPlot(rows, label);
    const A = rows.find(r => r.condition === q('#cmpA').value), B = rows.find(r => r.condition === q('#cmpB').value);
    let t = '';
    if (A && B && A !== B) {
      const w = welchT(A.repMeans, B.repMeans), g = hedgesG(A.repMeans, B.repMeans), mw = mannWhitney(A.all, B.all);
      t += `<h4>${esc(A.condition)} versus ${esc(B.condition)}, ${esc(label)}</h4>`;
      t += w ? `<p><b>Replicate level</b> (${A.replicates} vs ${B.replicates} biological replicates): difference of means ${fmt(mean(A.repMeans) - mean(B.repMeans))}, Welch t = ${fmt(w.t)}, df = ${fmt(w.df)}, p = ${fmt(w.p)}, Hedges' g = ${fmt(g)}.</p>`
        : `<p class="st-note">A test between conditions needs at least 2 biological replicates in each. You have ${A.replicates} and ${B.replicates}. The numbers above are descriptive only.</p>`;
      t += mw ? `<p class="ws-muted"><b>Nucleus level, descriptive only:</b> Mann-Whitney U = ${fmt(mw.U)}, p = ${fmt(mw.p)} over ${A.nuclei} and ${B.nuclei} nuclei. This treats nuclei as independent, which they are not, so its p-value overstates the evidence. Report the replicate-level result.</p>` : '';
      t += '<p class="ws-muted">No correction for testing several measurements is applied. If you compare many measurements, correct for it or pick the primary measurement in advance.</p>';
    } else if (rows.length < 2) t = '<p class="ws-muted">Add images from a second condition to compare groups.</p>';
    q('#cmpTests').innerHTML = t;
    st.lastTest = A && B && A !== B ? { a: A.condition, b: B.condition, welch: welchT(A.repMeans, B.repMeans), hedges_g: hedgesG(A.repMeans, B.repMeans), mann_whitney_nuclei: mannWhitney(A.all, B.all) } : null;
  }

  // Strip plot: nuclei as small grey points, replicate means as larger coloured points.
  function stripPlot(rows, label) {
    const W = 640, H = 300, L = 70, R = 20, T = 20, B = 50;
    const vals = rows.flatMap(r => r.all); if (!vals.length) return '';
    let lo = Math.min(...vals), hi = Math.max(...vals); if (lo === hi) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
    const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo)), bw = (W - L - R) / rows.length;
    const ticks = Array.from({ length: 5 }, (_, i) => lo + (hi - lo) * i / 4);
    const colors = ['#2563eb', '#d97706', '#059669', '#db2777', '#7c3aed', '#0891b2'];
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter, Arial, sans-serif" font-size="11">`;
    svg += ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e5e7eb"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" fill="#6b7280">${esc(String(+v.toPrecision(3)))}</text>`).join('');
    svg += `<text transform="translate(14 ${(H - B + T) / 2}) rotate(-90)" text-anchor="middle" fill="#374151">${esc(label)}</text>`;
    rows.forEach((r, i) => {
      const cx = L + bw * (i + 0.5), rnd = mulberry(i + 1);
      svg += r.all.map(v => `<circle cx="${(cx + (rnd() - 0.5) * bw * 0.5).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2" fill="#9ca3af" fill-opacity="0.55"/>`).join('');
      const med = describe(r.all).median;
      svg += `<line x1="${cx - bw * 0.3}" x2="${cx + bw * 0.3}" y1="${y(med)}" y2="${y(med)}" stroke="#111827" stroke-width="2"/>`;
      svg += r.repMeans.map((v, k) => `<circle cx="${(cx + (k - (r.repMeans.length - 1) / 2) * 10).toFixed(1)}" cy="${y(v).toFixed(1)}" r="6" fill="${colors[k % colors.length]}" stroke="#fff" stroke-width="1.5"/>`).join('');
      svg += `<text x="${cx}" y="${H - B + 18}" text-anchor="middle" fill="#111827" font-weight="600">${esc(r.condition)}</text><text x="${cx}" y="${H - B + 33}" text-anchor="middle" fill="#6b7280">${r.replicates} rep, ${r.nuclei} nuclei</text>`;
    });
    svg += '</svg>';
    return svg + '<p class="ws-fine">Grey points are nuclei. Large points are replicate means, one colour per replicate within a condition. The black line is the median over nuclei.</p>';
  }

  q('#cmpAdd').addEventListener('click', addSet);
  q('#cmpSets').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { st.sets.splice(+b.dataset.rm, 1); renderSets(); } });
  ['#cmpMetric', '#cmpA', '#cmpB'].forEach(id => q(id).addEventListener('change', analyse));
  q('#cmpSave').addEventListener('click', () => studio.download(`chromatin_comparison_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ software: SOFTWARE, kind: 'chromatin_comparison', version: 1, saved: new Date().toISOString(), sets: st.sets }, null, 2) + '\n', 'application/json'));
  q('#cmpLoad').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.kind !== 'chromatin_comparison' || !Array.isArray(d.sets) || !d.sets.every(s => s.condition && s.replicate && Array.isArray(s.nuclei))) throw new Error('This is not a saved chromatin comparison.');
      st.sets = d.sets; renderSets(); studio.message(`Loaded ${plural(d.sets.length, 'image')} into the comparison.`);
    } catch (err) { studio.message(`The comparison could not be loaded: ${err.message}`, 'error'); }
  });
  q('#cmpCsv').addEventListener('click', () => {
    const rows = st.sets.flatMap(x => x.nuclei.map(n => ({ condition: x.condition, biological_replicate: x.replicate, image: x.image, image_sha256: x.image_sha256, z: x.z + 1, ...n })));
    studio.download('chromatin_comparison_nuclei.csv', toCsv(rows, Object.keys(rows[0])), 'text/csv');
  });
  q('#cmpSummaryCsv').addEventListener('click', () => {
    const rows = st.summary.map(({ repMeans, all, ...r }) => ({ ...r, replicate_means: repMeans.map(v => +v.toPrecision(6)).join(' ') }));
    const t = st.lastTest;
    if (t) rows.push({ condition: `${t.a} vs ${t.b}`, metric: q('#cmpMetric').value, welch_t_replicates: t.welch?.t, welch_df: t.welch?.df, welch_p_replicates: t.welch?.p, hedges_g_replicates: t.hedges_g, mann_whitney_p_nuclei_descriptive: t.mann_whitney_nuclei?.p });
    const cols = [...new Set(rows.flatMap(Object.keys))];
    studio.download(`chromatin_comparison_summary_${q('#cmpMetric').value}.csv`, toCsv(rows, cols), 'text/csv');
  });

  mountChromatinMap(studio, q('#cmMount'), { channel: () => +q('#chChannel').value });
  q('#chMethod').addEventListener('change', help); help();
  q('#chChannel').addEventListener('change', () => { q('#chMarker').value = studio.stack.channels[+q('#chChannel').value]?.name || ''; });
  q('#chRun').addEventListener('click', run);
  q('#chShow').addEventListener('change', e => { st.showDomains = e.target.checked; studio.redraw(); });

  let last = null;
  const sync = () => {
    gate();
    const s = studio.stack; if (!s) return;
    if (s !== last) { if (!last || last.sizeC !== s.sizeC) q('#chMarker').value = ''; fill(); last = s; }
    if (st.result) {
      const moved = st.at.stack !== s || st.at.z !== studio.z || st.at.t !== studio.t || st.at.objects !== studio.objects;
      if (moved !== st.stale) { st.stale = moved; render(); }
    }
  };
  studio.onChange(sync); studio.onObjects(sync); sync();
}

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
