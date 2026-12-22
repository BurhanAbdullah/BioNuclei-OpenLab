// Regions panel: draw a rectangle, ellipse, free shape or line and read the pixels under it.

import { pixelsOf, regionStats, lineProfile, imageQuality, kymograph } from './regions.js?v=56b748c1a7';
import { plot } from './molecule-ui.js?v=515bbf9a7a';
import { getPlane, makeStack, SOFTWARE } from './stack.js?v=80ede77285';
import { toCsv, writeTiff } from './export.js?v=489f05db26';

const COLOURS = ['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#cc79a7', '#d55e00'];
const fmt = v => v == null || !Number.isFinite(v) ? 'n/a' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en') : String(+v.toPrecision(4));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPES = [['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['freehand', 'Free shape'], ['line', 'Line']];

export function mount(studio, root, qualityRoot) {
  const st = { tool: null, list: [], sel: null, draft: null, next: 1, size: null, source: null };
  root.innerHTML = `
    <div class="st-row" role="group" aria-label="Draw">${TYPES.map(([k, t]) => `<button class="ws-btn ghost small" type="button" data-draw="${k}" aria-pressed="false">${t}</button>`).join('')}</div>
    <p class="ws-muted" id="rgHint">Choose a shape, then drag on the image.</p>
    <details class="st-details"><summary>Type the position instead</summary><div class="st-row"><label>Shape <select id="rgType"><option value="rect">Rectangle</option><option value="ellipse">Ellipse</option><option value="line">Line</option></select></label><label>x from <input id="rgX0" type="number" min="0" value="0"></label><label>y from <input id="rgY0" type="number" min="0" value="0"></label><label>x to <input id="rgX1" type="number" min="0" value="50"></label><label>y to <input id="rgY1" type="number" min="0" value="50"></label><button class="ws-btn small" type="button" id="rgAdd">Add region</button></div></details>
    <div class="st-row"><label>Channel <select id="rgChannel"></select></label><label title="Average across this many parallel lines">Line width (px) <input id="rgWidth" type="number" min="1" max="51" value="1"></label></div>
    <div id="rgOut" hidden><div class="st-table-wrap" tabindex="0" role="region" aria-label="Region measurements"><table class="st-table" id="rgTable"></table></div><div id="rgPlot"></div>
      <div class="st-row"><button class="ws-btn small" type="button" id="rgCsv">Regions CSV</button><button class="ws-btn ghost small" type="button" id="rgProfile" hidden>Profile CSV</button><button class="ws-btn ghost small" type="button" id="rgKymo" hidden>Kymograph TIFF</button><button class="ws-btn ghost small" type="button" id="rgJson">Shapes (JSON)</button><button class="ws-btn ghost small" type="button" id="rgDelete">Delete selected</button><button class="ws-btn ghost small" type="button" id="rgClear">Delete all</button></div></div>
    <div class="st-row"><label class="rg-load">Load shapes <input id="rgLoad" type="file" accept=".json,application/json"></label></div>`;
  const q = s => root.querySelector(s), canvas = studio.canvas(), wrap = document.getElementById('canvasWrap');
  const where = () => ({ c: +q('#rgChannel').value || 0, z: studio.z, t: studio.t }), plane = () => getPlane(studio.stack, where());
  const cal = () => { const c = studio.stack?.calibration; return c?.x > 0 && /^(um|µm|μm|micron|microns)$/i.test(c.unit || 'µm') ? { x: c.x, y: c.y || c.x } : null; };

  function setTool(t) {
    st.tool = st.tool === t ? null : t; st.draft = null;
    root.querySelectorAll('[data-draw]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.draw === st.tool)));
    if (st.tool) studio.claimClick('regions'); else if (studio.clickOwner === 'regions') studio.claimClick(null);
    wrap.classList.toggle('is-painting', !!st.tool);
    q('#rgHint').textContent = !st.tool ? 'Choose a shape, then drag on the image.' : 'Drag on the image. Press Escape to stop drawing.';
  }
  canvas.addEventListener('pointerdown', ev => {
    if (studio.clickOwner !== 'regions' || !st.tool || ev.button || !studio.stack) return;
    ev.preventDefault(); try { canvas.setPointerCapture(ev.pointerId); } catch { /* already gone */ }
    const { x, y } = studio.canvasToImage(ev); st.draft = { type: st.tool, x0: x, y0: y, x1: x, y1: y, points: [[x, y]] };
  });
  canvas.addEventListener('pointermove', ev => { if (!st.draft) return; const { x, y } = studio.canvasToImage(ev), d = st.draft, l = d.points.at(-1); d.x1 = x; d.y1 = y; if (l[0] !== x || l[1] !== y) d.points.push([x, y]); studio.redraw(); });
  canvas.addEventListener('pointerup', () => { const d = st.draft; st.draft = null; if (d) add(d); });
  canvas.addEventListener('pointercancel', () => { st.draft = null; studio.redraw(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && st.tool) setTool(st.tool); });
  document.addEventListener('studio-click-owner', ev => { if (ev.detail !== 'regions' && st.tool) setTool(st.tool); }); // another tool took over the image

  function clean(d) {
    const { width: w, height: h } = studio.stack, cx = v => Math.max(0, Math.min(w - 1, +v)), cy = v => Math.max(0, Math.min(h - 1, +v));
    if (d.type === 'freehand') return Array.isArray(d.points) && d.points.length > 2 && d.points.every(p => Number.isFinite(+p[0]) && Number.isFinite(+p[1])) ? { type: 'freehand', points: d.points.slice(0, 20000).map(p => [cx(p[0]), cy(p[1])]) } : null;
    if (!['rect', 'ellipse', 'line'].includes(d.type) || ![d.x0, d.y0, d.x1, d.y1].every(v => Number.isFinite(+v))) return null;
    return { type: d.type, x0: cx(d.x0), y0: cy(d.y0), x1: cx(d.x1), y1: cy(d.y1) };
  }
  function add(d, quiet) {
    const r = clean(d); if (r && (r.type === 'line' ? Math.hypot(r.x1 - r.x0, r.y1 - r.y0) < 1 : pixelsOf(r, studio.stack.width, studio.stack.height).length < 2)) { if (!quiet) studio.message('That region is too small. Drag over a larger area.', 'warn'); studio.redraw(); return false; }
    if (!r) return false;
    r.id = st.next++; st.list.push(r); st.sel = r.id; if (!quiet) { render(); studio.redraw(); } return true;
  }

  function rows() {
    const s = studio.stack, k = cal(), p = plane(), at = where(), lab = studio.objects?.labels?.length === s.width * s.height && !studio.labelLayer?.state.stale ? studio.objects.labels : null, name = s.channels[at.c]?.name || `Channel ${at.c + 1}`;
    return st.list.map(r => {
      const head = { region: r.id, shape: r.type, channel: name, z: at.z + 1, time: at.t + 1 };
      if (r.type === 'line') { const pr = lineProfile(p, s.width, s.height, r, +q('#rgWidth').value || 1), v = pr.map(a => a.value).filter(a => a != null), m = v.reduce((a, b) => a + b, 0) / v.length; return { ...head, pixels: null, area_um2: null, length_px: Math.hypot(r.x1 - r.x0, r.y1 - r.y0), length_um: k ? Math.hypot((r.x1 - r.x0) * k.x, (r.y1 - r.y0) * k.y) : null, mean: m, sd: Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, v.length - 1)), min: Math.min(...v), median: null, max: Math.max(...v), sum: null, nuclei: null }; }
      const px = pixelsOf(r, s.width, s.height), { pixels, ...a } = regionStats(p, px);
      return { ...head, pixels, area_um2: k ? pixels * k.x * k.y : null, length_px: null, length_um: null, ...a, nuclei: lab ? new Set(px.map(i => lab[i]).filter(Boolean)).size : null };
    });
  }
  function render() {
    const has = st.list.length > 0; q('#rgOut').hidden = !has; if (!has || !studio.stack) return;
    const R = rows(), k = cal(), cols = [['region', 'Region'], ['shape', 'Shape'], ['size', k ? 'Size (µm)' : 'Size (px)'], ['mean', 'Mean'], ['sd', 'SD'], ['min', 'Min'], ['max', 'Max'], ...(R.some(r => r.nuclei != null) ? [['nuclei', 'Nuclei']] : [])];
    q('#rgTable').innerHTML = `<thead><tr>${cols.map(c => `<th scope="col">${c[1]}</th>`).join('')}</tr></thead><tbody>${R.map(r => `<tr data-id="${r.region}"${r.region === st.sel ? ' class="is-selected"' : ''}>${cols.map(([c]) => `<td>${c === 'region' ? `<button type="button" class="rg-pick" aria-pressed="${r.region === st.sel}" aria-label="Select region ${r.region}"><i style="background:${COLOURS[(r.region - 1) % 6]}"></i>${r.region}</button>` : c === 'shape' ? TYPES.find(t => t[0] === r.shape)[1] : c === 'size' ? (r.shape === 'line' ? fmt(k ? r.length_um : r.length_px) : `${fmt(k ? r.area_um2 : r.pixels)}${k ? '²' : ''}`) : r[c] == null ? '' : fmt(r[c])}</td>`).join('')}</tr>`).join('')}</tbody>`;
    const r = st.list.find(x => x.id === st.sel), s = studio.stack, line = r?.type === 'line'; q('#rgProfile').hidden = !line; q('#rgKymo').hidden = !line || s.sizeT < 2;
    if (line) { const p = lineProfile(plane(), s.width, s.height, r, +q('#rgWidth').value || 1).filter(a => a.value != null), u = k ? Math.hypot((r.x1 - r.x0) * k.x, (r.y1 - r.y0) * k.y) / Math.hypot(r.x1 - r.x0, r.y1 - r.y0) : 1; q('#rgPlot').innerHTML = plot({ title: `Profile along line ${r.id}`, xLabel: `Distance (${k ? 'µm' : 'px'})`, yLabel: 'Intensity', lines: [{ name: 'Profile', colour: 'var(--st-accent)', points: p.map(a => [a.distance * u, a.value]) }], note: `${p.length} samples` }); if (s.sizeT > 1 && s.sizeT <= 2000) drawKymo(); }
    else if (r) {
      const px = pixelsOf(r, s.width, s.height), p = plane(), { min, max } = regionStats(p, px), N = 32, b = Array.from({ length: N }, (_, i) => ({ x0: min + i * (max - min) / N, x1: min + (i + 1) * (max - min) / N, y: 0 })); for (const i of px) b[Math.min(N - 1, Math.floor((p[i] - min) / (max - min || 1) * N))].y++;
      q('#rgPlot').innerHTML = plot({ title: `Intensities in region ${r.id}`, xLabel: 'Intensity', yLabel: 'Pixels', bars: b, note: `${px.length} pixels` });
    } else q('#rgPlot').innerHTML = '';
  }

  studio.overlays.push(ctx => {
    if (!studio.stack) return; ctx.save(); const lw = Math.max(0.5, 1.6 / (studio.scale || 1)); ctx.font = `${Math.max(6, 13 / (studio.scale || 1))}px system-ui`;
    for (const r of [...st.list, ...(st.draft ? [{ ...st.draft, id: 0 }] : [])]) {
      ctx.strokeStyle = ctx.fillStyle = r.id ? COLOURS[(r.id - 1) % 6] : '#fff'; ctx.lineWidth = r.id === st.sel ? lw * 1.8 : lw; ctx.beginPath();
      const x0 = Math.min(r.x0, r.x1), y0 = Math.min(r.y0, r.y1), w = Math.abs(r.x1 - r.x0) + 1, h = Math.abs(r.y1 - r.y0) + 1;
      if (r.type === 'freehand') { r.points.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p[0] + .5, p[1] + .5)); if (r.id) ctx.closePath(); } else if (r.type === 'line') { ctx.moveTo(r.x0 + .5, r.y0 + .5); ctx.lineTo(r.x1 + .5, r.y1 + .5); } else if (r.type === 'ellipse') ctx.ellipse(x0 + w / 2, y0 + h / 2, w / 2, h / 2, 0, 0, 7); else ctx.rect(x0, y0, w, h);
      ctx.stroke(); if (r.id) { const [a, b] = r.type === 'freehand' ? r.points[0] : [r.type === 'line' ? r.x0 : x0, r.type === 'line' ? r.y0 : y0]; ctx.fillText(String(r.id), a + 1, Math.max(8, b - 1)); }
    }
    ctx.restore();
  });

  // ---------- image quality ----------
  const qr = qualityRoot;
  qr.innerHTML = '<h3>Is this image fit to measure?</h3><div class="st-row"><button class="ws-btn small" type="button" id="qcRun">Check quality</button><button class="ws-btn ghost small" type="button" id="qcCsv" hidden>Quality CSV</button></div><div id="qcOut"></div>';
  let qc = null;
  const quality = () => { const s = studio.stack; qc = { stack: s, rows: s.channels.map((ch, c) => ({ channel: ch.name || `Channel ${c + 1}`, z: studio.z + 1, time: studio.t + 1, ...imageQuality(getPlane(s, { c, z: studio.z, t: studio.t }), s.width, s.height, s.dtype) })) }; return qc.rows; };
  qr.querySelector('#qcRun').addEventListener('click', () => {
    const R = quality(), L = [['background', 'Background'], ['maximum', 'Highest value'], ['saturated_percent', 'Saturated', '%'], ['zero_percent', 'Zero', '%'], ['noise', 'Noise'], ['signal_to_noise', 'Signal to noise'], ['uneven_background_percent', 'Uneven background', '%']];
    qr.querySelector('#qcOut').innerHTML = `<div class="st-table-wrap" tabindex="0" role="region" aria-label="Image quality"><table class="st-table"><thead><tr><th scope="col">Plane shown</th>${R.map(r => `<th scope="col">${esc(r.channel)}</th>`).join('')}</tr></thead><tbody>${L.map(([k, t, u = '']) => `<tr><th scope="row">${t}</th>${R.map(r => `<td>${r[k] == null ? 'n/a' : fmt(r[k]) + u}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${R.flatMap(r => r.warnings.map(w => `<p class="st-note">${R.length > 1 ? `${esc(r.channel)}: ` : ''}${w}</p>`)).join('') || '<p class="ws-muted">No problem found by these checks. They do not check focus, bleed-through or staining.</p>'}`;
    qr.querySelector('#qcCsv').hidden = false;
  });
  const base = () => (studio.stack.source?.name || 'image').replace(/\.[^.]+$/, '');
  qr.querySelector('#qcCsv').addEventListener('click', () => { const r = qc.rows.map(({ warnings, ...x }) => ({ ...x, warnings: warnings.join(' ') })); studio.download(`${base()}_quality.csv`, toCsv(r, Object.keys(r[0])), 'text/csv'); });

  root.addEventListener('click', ev => {
    const d = ev.target.closest('[data-draw]'), row = ev.target.closest('#rgTable tr[data-id]');
    if (d) setTool(d.dataset.draw); else if (row) { st.sel = +row.dataset.id; render(); studio.redraw(); }
  });
  q('#rgAdd').addEventListener('click', () => add({ type: q('#rgType').value, x0: q('#rgX0').value, y0: q('#rgY0').value, x1: q('#rgX1').value, y1: q('#rgY1').value }));
  q('#rgChannel').addEventListener('change', render); q('#rgWidth').addEventListener('input', render);
  q('#rgDelete').addEventListener('click', () => { st.list = st.list.filter(r => r.id !== st.sel); st.sel = st.list.at(-1)?.id ?? null; render(); studio.redraw(); });
  q('#rgClear').addEventListener('click', () => { st.list = []; st.sel = null; st.next = 1; render(); studio.redraw(); });
  q('#rgCsv').addEventListener('click', () => { const r = rows(); studio.download(`${base()}_regions.csv`, toCsv(r, Object.keys(r[0])), 'text/csv'); });
  q('#rgProfile').addEventListener('click', () => { const s = studio.stack, r = st.list.find(x => x.id === st.sel); if (r?.type === 'line') studio.download(`${base()}_profile_${r.id}.csv`, toCsv(lineProfile(plane(), s.width, s.height, r, +q('#rgWidth').value || 1).map(a => ({ distance_px: a.distance, value: a.value })), ['distance_px', 'value']), 'text/csv'); });
  // Distance along the line across, time down. Straight streaks are steady movement.
  const kymo = () => { const s = studio.stack, r = st.list.find(x => x.id === st.sel), { c, z } = where(); return r?.type === 'line' && s.sizeT > 1 ? kymograph(Array.from({ length: s.sizeT }, (_, t) => getPlane(s, { c, z, t })), s.width, s.height, r, +q('#rgWidth').value || 1) : null; };
  function drawKymo() { const k = kymo(); if (!k) return; let lo = Infinity, hi = -Infinity; for (const v of k.data) { lo = Math.min(lo, v); hi = Math.max(hi, v); } const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = k.width; c.height = k.height; const im = g.createImageData(k.width, k.height); k.data.forEach((v, i) => { const u = 255 * (v - lo) / (hi - lo || 1); im.data.set([u, u, u, 255], i * 4); }); g.putImageData(im, 0, 0); c.className = 'rg-kymo'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Kymograph, ${k.width} pixels across and ${k.height} time points down`); const f = document.createElement('figure'); f.className = 'ch'; f.innerHTML = '<figcaption>Kymograph: distance across, time down</figcaption>'; f.append(c); q('#rgPlot').append(f); }
  q('#rgKymo').addEventListener('click', () => { const k = kymo(); if (k) studio.download(`${base()}_kymograph_${st.sel}.tif`, writeTiff(makeStack({ width: k.width, height: k.height, dtype: 'float32', planes: [k.data], channels: [{ name: 'kymograph' }] })), 'image/tiff'); });
  q('#rgJson').addEventListener('click', () => studio.download(`${base()}_regions.json`, JSON.stringify({ software: SOFTWARE, kind: 'regions', image: { name: studio.stack.source?.name, width: studio.stack.width, height: studio.stack.height }, regions: st.list }, null, 2) + '\n', 'application/json'));
  q('#rgLoad').addEventListener('change', async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f || !studio.stack) return;
    try { const j = JSON.parse(await f.text()); if (j?.kind !== 'regions' || !Array.isArray(j.regions)) throw 0; const n = j.regions.slice(0, 500).filter(r => r && add(r, true)).length; render(); studio.redraw(); studio.message(`${n} of ${j.regions.length} regions loaded.${j.image?.width !== studio.stack.width || j.image?.height !== studio.stack.height ? ' They were drawn on an image of another size.' : ''}`, n ? '' : 'warn'); } catch { studio.message('This is not a regions file saved by Studio.', 'error'); }
  });
  studio.onChange(s => {
    if (!s) return; const prev = q('#rgChannel').value; q('#rgChannel').replaceChildren(...s.channels.map((ch, i) => new Option(`${i + 1}. ${ch.name || `Channel ${i + 1}`}`, i))); q('#rgChannel').value = prev && +prev < s.sizeC ? prev : '0';
    const size = `${s.width}x${s.height}`; if (st.size && st.size !== size && st.list.length) { st.list = []; st.sel = null; st.next = 1; studio.redraw(); } st.size = size;
    if (qc && qc.stack !== s) { qc = null; qr.querySelector('#qcOut').innerHTML = ''; qr.querySelector('#qcCsv').hidden = true; } render();
  });
  studio.regionTool = { add: r => add(r), get rows() { return st.list.length ? rows() : []; }, kymo, quality };
}
