// ChromatinMap inside the Chromatin panel: texture at several scales per nucleus, a spectrum chart and maps
// that show where on the image each measurement comes from.
import { chromatinMap, mapImage, MAP_DEFINITIONS, DEFAULT_SCALES } from './chromatinmap.js?v=2eda97ad6a';
import { getPlane, SOFTWARE } from './stack.js?v=d332d25910';
import { toCsv } from './export.js?v=4455f3011c';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = v => (v == null || !Number.isFinite(v) ? 'n/a' : Math.abs(v) < 1e-3 && v !== 0 ? v.toExponential(2) : v.toPrecision(3));
const SCALES = [1, 2, 4, 8, 16];
// Perceptually ordered colour ramp (dark blue to yellow), five stops, interpolated.
const RAMP = [[13, 8, 135], [126, 3, 168], [204, 71, 120], [248, 149, 64], [240, 249, 33]];
const ramp = t => { const x = Math.min(Math.max(t, 0), 1) * (RAMP.length - 1), i = Math.min(Math.floor(x), RAMP.length - 2), f = x - i; return RAMP[i].map((a, k) => Math.round(a + (RAMP[i + 1][k] - a) * f)); };

function spectrum(summary, um) {
  const W = 420, H = 170, m = { l: 48, r: 10, t: 10, b: 34 }, pts = summary.filter(s => s.band_energy);
  if (!pts.length) return '';
  const xs = pts.map(s => Math.log2(s.scale_px)), x0 = Math.min(...xs), x1 = Math.max(...xs) || 1;
  const hi = Math.max(...pts.map(s => s.band_energy.q3)) || 1;
  const X = v => m.l + (x1 === x0 ? 0.5 : (v - x0) / (x1 - x0)) * (W - m.l - m.r), Y = v => m.t + (1 - v / hi) * (H - m.t - m.b);
  const line = k => pts.map((s, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(s.band_energy[k]).toFixed(1)}`).join('');
  const band = `${line('q3')}${[...pts].map((_, i) => i).reverse().map(i => `L${X(xs[i]).toFixed(1)},${Y(pts[i].band_energy.q1).toFixed(1)}`).join('')}Z`;
  return `<svg class="cm-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Band-pass texture energy at each scale: median and interquartile range over nuclei">
    <path d="${band}" class="cm-band"/><path d="${line('median')}" class="cm-line"/>
    ${pts.map((s, i) => `<circle cx="${X(xs[i])}" cy="${Y(s.band_energy.median)}" r="3" class="cm-dot"/><text x="${X(xs[i])}" y="${H - 18}" text-anchor="middle">${s.scale_px}${um ? ` (${fmt(s.scale_px * um)})` : ''}</text>`).join('')}
    <text x="${(W + m.l) / 2}" y="${H - 3}" text-anchor="middle">scale, px${um ? ' (µm)' : ''}</text>
    <text x="${m.l - 6}" y="${Y(hi) + 4}" text-anchor="end">${fmt(hi)}</text><text x="${m.l - 6}" y="${Y(0) + 4}" text-anchor="end">0</text>
    <text x="12" y="${(H - m.b) / 2}" transform="rotate(-90 12 ${(H - m.b) / 2})" text-anchor="middle">texture energy</text></svg>`;
}

export function mountChromatinMap(studio, root, { channel }) {
  root.innerHTML = `<details class="cm" id="cmBox"><summary>ChromatinMap: texture at several scales</summary>
    <p class="ws-muted">Measures the chromatin texture of each nucleus at several spatial scales, from fine (1 px) to coarse, and maps where on the image each value comes from. The spectrum shows which size of structure carries most of the variation.</p>
    <p class="st-note">These are image-derived features. They depend on the stain, the optics, noise and the outlines, and are not by themselves measurements of chromatin compaction or epigenetic state. Compare conditions imaged the same way, with replicates.</p>
    <fieldset class="cm-scales"><legend>Scales (px)</legend>${SCALES.map(s => `<label><input type="checkbox" value="${s}" ${DEFAULT_SCALES.includes(s) ? 'checked' : ''}> ${s}<span class="cm-um" data-s="${s}"></span></label>`).join('')}</fieldset>
    <div class="st-row"><button class="ws-btn small" type="button" id="cmRun">Profile every nucleus</button></div>
    <div id="cmOut" hidden>
      <div id="cmChart"></div>
      <div class="st-table-wrap" tabindex="0" role="region" aria-label="ChromatinMap summary per scale"><table class="st-table" id="cmTable"></table></div>
      <p class="ws-fine" id="cmDominant"></p>
      <div class="st-row"><label><span>Map on the image</span> <select id="cmMap"><option value="">None</option></select></label>
        <label><span>Opacity</span> <input id="cmAlpha" type="range" min="0.1" max="1" step="0.05" value="0.7"></label></div>
      <div id="cmLegend" class="cm-legend" hidden></div>
      <p class="ws-fine" id="cmPick" role="status">Select a nucleus on the image to see its own values.</p>
      <details class="cm-defs"><summary>How each value is computed</summary><dl>${Object.entries(MAP_DEFINITIONS).map(([k, v]) => `<dt>${esc(k.replace(/_/g, ' '))}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>
      <div class="st-row"><button class="ws-btn ghost small" type="button" id="cmCsv">Per-nucleus CSV</button><button class="ws-btn ghost small" type="button" id="cmJson">Record (JSON)</button></div>
      <p class="st-note" id="cmStale" hidden>The image, plane or nuclei changed. Profile again.</p>
    </div></details>`;
  const q = s => root.querySelector(s);
  const st = { result: null, at: null, map: null, image: null };
  const um = () => (studio.stack?.calibration?.x > 0 ? studio.stack.calibration.x : null);

  function sync() {
    const u = um();
    root.querySelectorAll('.cm-um').forEach(e => { e.textContent = u ? ` (${fmt(+e.dataset.s * u)} µm)` : ''; });
    if (st.result) { const moved = st.at.stack !== studio.stack || st.at.z !== studio.z || st.at.t !== studio.t || st.at.objects !== studio.objects; q('#cmStale').hidden = !moved; if (moved && st.map) { st.map = null; st.image = null; q('#cmMap').value = ''; studio.redraw(); } }
  }

  function run() {
    const s = studio.stack, o = studio.objects;
    if (!s || !o || o.width !== s.width || o.height !== s.height) { studio.message('Outline nuclei first; ChromatinMap runs inside them.', 'error'); return null; }
    const scales = [...root.querySelectorAll('.cm-scales input:checked')].map(i => +i.value);
    if (!scales.length) { studio.message('Choose at least one scale.', 'error'); return null; }
    const c = channel(), t0 = performance.now();
    const ids = [...new Set(o.labels)].filter(v => v > 0).sort((a, b) => a - b);
    const plane = getPlane(s, { c, z: studio.z, t: studio.t });
    const r = chromatinMap(plane, o.labels, ids.map(object_id => ({ object_id })), s.width, s.height, { scales, calibration: s.calibration });
    st.result = { ...r, channel: c, ms: performance.now() - t0 }; st.at = { stack: s, z: studio.z, t: studio.t, objects: o };
    render(); studio.message(`Profiled ${r.nuclei.length} nuclei at ${scales.length} scales in ${st.result.ms.toFixed(0)} ms.`);
    return st.result;
  }

  function render() {
    const r = st.result, u = um(); q('#cmOut').hidden = !r; if (!r) return;
    q('#cmChart').innerHTML = spectrum(r.summary, u);
    const cell = x => (x ? `${fmt(x.median)} <small>(${fmt(x.q1)}–${fmt(x.q3)})</small>` : 'n/a');
    q('#cmTable').innerHTML = `<thead><tr><th>Scale</th><th>Texture energy</th><th>Local CV</th><th>GLCM contrast</th><th>GLCM homogeneity</th><th>Nuclei</th></tr></thead><tbody>${r.summary.map(s => `<tr><td>${s.scale_px} px${u ? ` · ${fmt(s.scale_px * u)} µm` : ''}</td><td>${cell(s.band_energy)}</td><td>${cell(s.local_cv)}</td><td>${cell(s.glcm_contrast)}</td><td>${cell(s.glcm_homogeneity)}</td><td>${s.band_energy?.n ?? 0}</td></tr>`).join('')}</tbody>`;
    const counts = r.scales.map(s => [s, r.nuclei.filter(n => n.dominant_scale_px === s).length]);
    q('#cmDominant').textContent = `Dominant scale (largest texture energy) across ${r.nuclei.length} nuclei: ${counts.map(([s, n]) => `${s} px: ${n}`).join(' · ')}. Values are medians with the interquartile range.`;
    q('#cmMap').innerHTML = '<option value="">None</option>' + r.scales.flatMap(s => [`<option value="band:${s}">Texture at ${s} px (band-pass)</option>`, `<option value="cv:${s}">Local heterogeneity at ${s} px</option>`]).join('');
    q('#cmStale').hidden = true; pick();
  }

  function pick() {
    const r = st.result, id = studio.labelLayer?.state?.selected; if (!r) return;
    const n = r.nuclei.find(x => x.object_id === id);
    q('#cmPick').textContent = n ? `Nucleus ${id}: dominant scale ${n.dominant_scale_px ?? 'n/a'} px; texture energy ${r.scales.map(s => `${s} px ${fmt(n[`band_energy_s${s}`])}`).join(', ')}.` : 'Select a nucleus on the image to see its own values.';
  }

  q('#cmRun').addEventListener('click', () => { try { run(); } catch (e) { studio.message(`ChromatinMap failed: ${e.message}`, 'error'); } });
  q('#cmMap').addEventListener('change', e => {
    const v = e.target.value, s = studio.stack; st.map = null; st.image = null;
    if (v && st.result && s) {
      const [kind, sc] = v.split(':'); const m = mapImage(st.result, studio.objects.labels, kind, +sc, s.width, s.height);
      st.map = m; const lo = m.lo, span = (m.hi - m.lo) || 1;
      const img = new ImageData(s.width, s.height), px = img.data;
      for (let i = 0; i < m.values.length; i++) { const val = m.values[i]; if (Number.isNaN(val)) continue; const [R, G, B] = ramp((val - lo) / span); px[i * 4] = R; px[i * 4 + 1] = G; px[i * 4 + 2] = B; px[i * 4 + 3] = 255; }
      st.image = img;
      q('#cmLegend').hidden = false;
      q('#cmLegend').innerHTML = `<span>${fmt(m.lo)}</span><i style="background:linear-gradient(90deg,${RAMP.map(c => `rgb(${c})`).join(',')})"></i><span>${fmt(m.hi)}</span><small>${kind === 'band' ? 'band-pass texture ÷ nucleus mean' : 'local coefficient of variation'}, 2nd–98th percentile</small>`;
    } else q('#cmLegend').hidden = true;
    studio.redraw();
  });
  q('#cmAlpha').addEventListener('input', () => studio.redraw());
  let shownFor;
  studio.overlays.push(ctx => {
    // Every selection calls studio.redraw(), so this is where a newly selected nucleus is noticed.
    const sel = studio.labelLayer?.state?.selected; if (sel !== shownFor) { shownFor = sel; pick(); }
    if (!st.image || !q('#cmStale').hidden) return;
    const tmp = new OffscreenCanvas(st.image.width, st.image.height); tmp.getContext('2d').putImageData(st.image, 0, 0);
    ctx.save(); ctx.globalAlpha = +q('#cmAlpha').value; ctx.drawImage(tmp, 0, 0); ctx.restore();
  });
  const name = () => (studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '');
  q('#cmCsv').addEventListener('click', () => { const r = st.result; if (!r) return; const cols = [...new Set(r.nuclei.flatMap(Object.keys))]; studio.download(`${name()}_chromatinmap_nuclei.csv`, toCsv(r.nuclei.map(n => ({ image: studio.stack.source?.name, channel: studio.stack.channels[r.channel]?.name, ...n })), ['image', 'channel', ...cols]), 'text/csv'); });
  q('#cmJson').addEventListener('click', () => {
    const r = st.result; if (!r) return; const s = studio.stack;
    studio.download(`${name()}_chromatinmap.json`, JSON.stringify({ software: SOFTWARE, kind: 'ChromatinMap multi-scale chromatin profile', status: 'Experimental', created: new Date().toISOString(),
      image: { name: s.source?.name, sha256: s.source?.sha256 || null, channel: s.channels[r.channel]?.name, z: st.at.z, t: st.at.t, pixel_size_um: um() },
      interpretation: 'Image-derived texture features. Not by themselves measurements of chromatin compaction or epigenetic state.',
      scales_px: r.scales, definitions: r.definitions, summary: r.summary, nuclei: r.nuclei }, null, 2) + '\n', 'application/json');
  });
  studio.onChange(() => { sync(); pick(); }); studio.onObjects(sync); sync();
  studio.chromatinMapTool = { run, get result() { return st.result; } };
}
