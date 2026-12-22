// Temporal workspace: offline nuclear tracking of a time-lapse, in this browser tab.
import { readTiff } from '../studio/tiff.js?v=4f5f8abe2b';
import { getPlane, makeStack, SOFTWARE } from '../studio/stack.js?v=80ede77285';
import { autoRange } from '../studio/display.js?v=62d025bec9';
import { writeTiff, toCsv } from '../studio/export.js?v=489f05db26';
import { runTask } from '../studio/offload.js?v=28f56dbbc5';
import { frameObjects, trackNuclei, summariseTracks, ctcTable, trackedLabels, TRACK_LIMITS } from '../studio/nuclei-track.js?v=3950359e58';
import { syntheticMovie } from '../studio/synthetic-movie.js?v=2d4ec1b600';
import { lineChart, lineageSvg, colourOf } from '../studio/charts.js?v=fe6f932f94';

const $ = id => document.getElementById(id), num = (id, d) => { const v = $(id).value.trim(); return v === '' ? d : +v; };
const st = { stack: null, synthetic: false, t: 0, range: [0, 1], labels: null, frames: null, tracks: null, sum: null, sel: null, params: null, abort: null, play: 0, owner: null };
const UM = { 'µm': 1, 'μm': 1, um: 1, micron: 1, microns: 1, nm: 1e-3, mm: 1e3 };

function say(text, kind = '') { const m = $('tkMsg'); m.textContent = text; m.dataset.kind = kind; }
function sizeT() { const s = st.stack; return s ? (s.sizeT > 1 ? s.sizeT : $('tkZasT').checked ? s.sizeZ : 1) : 0; }
function plane(t) { const s = st.stack, c = +$('tkChannel').value || 0; return s.sizeT > 1 ? getPlane(s, { c, z: Math.min(s.sizeZ - 1, num('tkZ', 1) - 1), t }) : getPlane(s, { c, z: $('tkZasT').checked ? t : 0, t: 0 }); }

function setStack(stack, synthetic) {
  stopPlay(); st.stack = stack; st.synthetic = synthetic; st.t = 0; clear();
  $('tkChannel').innerHTML = stack.channels.map((c, i) => `<option value="${i}">${i + 1}</option>`).join('');
  const only = stack.sizeT < 2 && stack.sizeZ > 1;
  $('tkZasTRow').hidden = !only; $('tkZasT').checked = false;
  $('tkZRow').hidden = !(stack.sizeT > 1 && stack.sizeZ > 1); $('tkZ').max = stack.sizeZ; $('tkZ').value = Math.ceil(stack.sizeZ / 2);
  const cal = stack.calibration, f = cal && UM[cal.unit || 'µm'];
  $('tkPixel').value = cal?.x && f ? +(cal.x * f).toFixed(5) : ''; $('tkInterval').value = cal?.t || '';
  $('tkName').textContent = `${stack.source?.name || 'Image'}, ${stack.width} × ${stack.height}, ${stack.sizeT > 1 ? `${stack.sizeT} time points` : stack.sizeZ > 1 ? `${stack.sizeZ} pages` : '1 image'}`;
  $('tkSynth').hidden = !synthetic; $('tkView').hidden = false; $('tkEmpty').hidden = true;
  refresh();
  say(sizeT() > 1 ? 'Ready. Press Track nuclei.' : only ? 'This file has no time axis. If its pages are time points, tick the box below.' : 'This is a single image, so there is nothing to track. Open it in Image Studio instead.', sizeT() > 1 ? '' : 'warn');
}
function clear() { st.labels = st.frames = st.tracks = st.sum = null; st.sel = null; $('tkResults').hidden = true; }
function refresh() {
  const n = sizeT(); $('tkRun').disabled = n < 2; $('tkSlider').max = Math.max(0, n - 1); st.t = Math.min(st.t, Math.max(0, n - 1));
  st.range = autoRange(plane(Math.floor(Math.max(0, n - 1) / 2))); draw();
}

function draw() {
  const s = st.stack; if (!s) return;
  const c = $('tkCanvas'), w = s.width, h = s.height, scale = Math.max(1, Math.min(4, Math.ceil(900 / w)));
  if (c.width !== w * scale) { c.width = w * scale; c.height = h * scale; }
  const p = plane(st.t), [lo, hi] = st.range, img = new ImageData(w, h), d = img.data, L = st.labels?.[st.t], own = st.owner?.[st.t];
  for (let i = 0; i < p.length; i++) {
    const v = Math.max(0, Math.min(1, (p[i] - lo) / (hi - lo || 1)));
    let r = 70 * v, g = 150 * v + 25 * v * v, b = 255 * v;
    if (L && L[i] && $('tkOutlines').checked) {
      const l = L[i], x = i % w;
      if (x === 0 || x === w - 1 || L[i - 1] !== l || L[i + 1] !== l || L[i - w] !== l || L[i + w] !== l) { const id = own.get(l); [r, g, b] = id === st.sel ? [255, 255, 255] : colourOf(id); }
    }
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
  }
  const off = new OffscreenCanvas(w, h); off.getContext('2d').putImageData(img, 0, 0);
  const x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(off, 0, 0, c.width, c.height);
  if (st.tracks && $('tkTails').checked) for (const t of st.tracks) {
    const pts = t.points.filter(q => q.t <= st.t && q.t >= st.t - 12); if (!pts.length || t.points.at(-1).t < st.t - 1) continue;
    x.strokeStyle = t.id === st.sel ? '#fff' : `rgb(${colourOf(t.id).join()})`; x.lineWidth = t.id === st.sel ? 3 : 1.8; x.beginPath();
    pts.forEach((q, i) => x[i ? 'lineTo' : 'moveTo']((q.x + .5) * scale, (q.y + .5) * scale)); x.stroke();
    if (t.parent && t.points[0].t === st.t) { x.strokeStyle = '#ffd23d'; x.lineWidth = 2; x.beginPath(); x.arc((t.points[0].x + .5) * scale, (t.points[0].y + .5) * scale, 16 * scale, 0, 7); x.stroke(); }
  }
  $('tkSlider').value = st.t; $('tkFrame').textContent = `Frame ${st.t + 1} of ${Math.max(1, sizeT())}${st.frames ? `, ${st.frames[st.t].length} nuclei` : ''}`;
  document.querySelectorAll('#tkCharts .ch-now').forEach(e => { const g = e.dataset; e.setAttribute('transform', `translate(${+g.x0 + st.t * +g.dx} 0)`); });
}

async function run() {
  const n = sizeT(), s = st.stack, w = s.width, h = s.height; if (n < 2) return;
  stopPlay(); clear(); draw();
  const opt = { smooth: num('tkSmooth', 1.5), minArea: num('tkMinArea', 60), split: $('tkSplit').checked, minDistance: 8 };
  const link = { maxDistance: num('tkMove', 14), maxGap: num('tkGap', 1), minTrack: num('tkMinTrack', 1) };
  st.abort = new AbortController(); $('tkRun').disabled = true; $('tkCancel').hidden = false; const t0 = performance.now();
  try {
    const labels = [], frames = [];
    for (let t = 0; t < n; t++) {
      say(`Outlining nuclei: frame ${t + 1} of ${n}`, 'busy'); $('tkBar').style.width = `${100 * t / n}%`;
      const p = plane(t), out = await runTask('segmentClassical', [p, w, h, opt], { signal: st.abort.signal });
      labels.push(out.labels); frames.push(frameObjects(out.labels, out.count, p, w, h));
    }
    say('Linking nuclei between frames', 'busy'); await new Promise(r => setTimeout(r, 20));
    const tracks = trackNuclei(frames, link), px = num('tkPixel', null), dt = num('tkInterval', null);
    Object.assign(st, { labels, frames, tracks, params: { segmentation: { method: 'classical: Gaussian, Otsu, watershed', ...opt }, linking: link, pixel_size_um: px, frame_interval_s: dt, channel: +$('tkChannel').value + 1 } });
    st.sum = summariseTracks(tracks, frames, { spacing: px || 1, frameInterval: dt });
    st.owner = frames.map(() => new Map()); tracks.forEach(t => t.points.forEach(q => st.owner[q.t].set(q.label, t.id)));
    st.units = { len: px ? 'µm' : 'px', time: dt ? 's' : 'frame' };
    results(); draw(); const u = st.sum.summary;
    say(`${u.tracks} tracks over ${u.frames} frames, ${u.division_candidates} division candidate${u.division_candidates === 1 ? '' : 's'}, in ${((performance.now() - t0) / 1000).toFixed(1)} s.`, 'ok');
  } catch (e) { say(e.name === 'CancelledError' ? 'Cancelled.' : `Tracking stopped: ${e.message}`, e.name === 'CancelledError' ? 'warn' : 'error'); }
  finally { st.abort = null; $('tkRun').disabled = sizeT() < 2; $('tkCancel').hidden = true; $('tkBar').style.width = '0'; }
}

const COLS = () => { const l = st.units.len, t = st.units.time; return [['track_id', 'Track'], ['parent_id', 'Parent'], ['daughters', 'Daughters'], ['first_frame', 'First'], ['last_frame', 'Last'], ['path_length', `Path (${l})`], ['net_displacement', `Net (${l})`], ['straightness', 'Straightness'], ['mean_speed', `Speed (${l}/${t})`], ['mean_area', `Area (${l}²)`]]; };
function results() {
  const { summary: u, perFrame, rows } = st.sum, l = st.units.len, t = st.units.time;
  $('tkResults').hidden = false;
  $('tkSummary').innerHTML = [['Tracks', u.tracks], ['First to last frame', u.tracked_from_first_to_last_frame], ['Division candidates', u.division_candidates], ['Nuclei, first frame', u.nuclei_first_frame], ['Nuclei, last frame', u.nuclei_last_frame], [`Median speed (${l}/${t})`, u.median_of_mean_speeds ?? 'n/a']].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('tkCharts').innerHTML = lineChart({ title: 'Nuclei per frame', values: perFrame.map(p => p.nuclei), from0: true, xLabel: 'Frame' }) + lineChart({ title: `Median area (${l}²)`, values: perFrame.map(p => p.median_area), xLabel: 'Frame' });
  $('tkTree').innerHTML = lineageSvg(st.tracks, perFrame.length);
  table(rows);
}
function table(rows) {
  const fmt = v => v == null || v === '' ? '' : typeof v === 'number' && !Number.isInteger(v) ? v.toPrecision(3) : v, c = COLS();
  $('tkTable').innerHTML = `<thead><tr>${c.map(([, n]) => `<th scope="col">${n}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr data-id="${r.track_id}"${r.track_id === st.sel ? ' class="is-sel"' : ''}>${c.map(([k], i) => `<td>${i ? fmt(r[k]) : `<button type="button">${r[k]}</button>`}</td>`).join('')}</tr>`).join('')}</tbody>`;
}
function select(id) { st.sel = st.sel === id ? null : id; const tr = st.tracks.find(t => t.id === st.sel); if (tr && !tr.points.some(p => p.t === st.t)) st.t = tr.points[0].t; table(st.sum.rows); $('tkTree').querySelectorAll('[data-id]').forEach(g => g.classList.toggle('is-sel', +g.dataset.id === st.sel)); draw(); }

function stopPlay() { clearTimeout(st.play); st.play = 0; $('tkPlay').textContent = 'Play'; $('tkPlay').setAttribute('aria-pressed', 'false'); }
function play() { if (st.play) { stopPlay(); return; } $('tkPlay').textContent = 'Pause'; $('tkPlay').setAttribute('aria-pressed', 'true'); const step = () => { st.t = (st.t + 1) % sizeT(); draw(); st.play = setTimeout(step, 120); }; step(); }
function save(name, data, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = `${(st.stack.source?.name || 'movie').replace(/\.[^.]+$/, '')}_${name}`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

async function openFile(f) {
  if (!f) return; say(`Reading ${f.name}`, 'busy');
  try { setStack(await readTiff(await f.arrayBuffer(), { UTIF: window.UTIF, name: f.name }), false); } catch (e) { say(`${e.message}${e.advice ? ` ${e.advice}` : ''}`, 'error'); }
}
$('tkFile').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; });
addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
addEventListener('drop', e => { if (e.dataTransfer.files[0]) { e.preventDefault(); openFile(e.dataTransfer.files[0]); } });
$('tkDemo').addEventListener('click', () => {
  const m = syntheticMovie();
  setStack(makeStack({ width: m.width, height: m.height, sizeT: m.planes.length, dtype: 'uint16', planes: m.planes, channels: [{ name: 'Synthetic nuclei' }], source: { name: 'synthetic_timelapse.tif', synthetic: true } }), true);
});
$('tkRun').addEventListener('click', run); $('tkCancel').addEventListener('click', () => st.abort?.abort());
$('tkSlider').addEventListener('input', e => { stopPlay(); st.t = +e.target.value; draw(); }); $('tkPlay').addEventListener('click', play);
['tkOutlines', 'tkTails'].forEach(i => $(i).addEventListener('change', draw));
['tkChannel', 'tkZ', 'tkZasT'].forEach(i => $(i).addEventListener('change', () => { clear(); refresh(); if (sizeT() > 1) say('Ready. Press Track nuclei.'); }));
$('tkTable').addEventListener('click', e => { const r = e.target.closest('tr[data-id]'); if (r) select(+r.dataset.id); });
$('tkTree').addEventListener('click', e => { const g = e.target.closest('[data-id]'); if (g) select(+g.dataset.id); });
$('tkCanvas').addEventListener('click', e => { if (!st.labels) return; const r = e.currentTarget.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * st.stack.width), y = Math.floor((e.clientY - r.top) / r.height * st.stack.height), id = st.owner[st.t].get(st.labels[st.t][y * st.stack.width + x]); if (id) select(id); });
$('exTracks').addEventListener('click', () => save('tracks.csv', toCsv(st.sum.rows, Object.keys(st.sum.rows[0] || { track_id: 0 })), 'text/csv'));
$('exFrames').addEventListener('click', () => save('per_frame.csv', toCsv(st.sum.perFrame, Object.keys(st.sum.perFrame[0])), 'text/csv'));
$('exLabels').addEventListener('click', () => save('tracked_labels.tif', writeTiff(makeStack({ width: st.stack.width, height: st.stack.height, sizeT: st.labels.length, dtype: 'uint16', planes: trackedLabels(st.labels, st.tracks), calibration: st.stack.calibration, channels: [{ name: 'track id' }] })), 'image/tiff'));
$('exCtc').addEventListener('click', () => save('res_track.txt', ctcTable(st.tracks), 'text/plain'));
$('exJson').addEventListener('click', () => save('tracking.json', JSON.stringify({ software: SOFTWARE, kind: 'offline nuclear tracking', status: 'Experimental', created: new Date().toISOString(), image: { name: st.stack.source?.name, sha256: st.stack.source?.sha256 || null, synthetic: st.synthetic, width: st.stack.width, height: st.stack.height, frames: sizeT() }, parameters: st.params, units: { length: st.units.len, time: st.units.time }, summary: st.sum.summary, per_frame: st.sum.perFrame, tracks: st.tracks.map(t => ({ id: t.id, parent: t.parent, points: t.points.map(p => ({ frame: p.t + 1, x_px: +p.x.toFixed(3), y_px: +p.y.toFixed(3), area_px: p.size })) })), limitations: TRACK_LIMITS }, null, 2), 'application/json'));
window.BioNucleiTemporal = st;
