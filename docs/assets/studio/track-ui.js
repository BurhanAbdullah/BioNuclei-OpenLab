// Tracking panel: follow nuclei through a saved time-lapse. Each frame is outlined with the
// classical method, then nuclei are linked by position. The live section follows a folder that acquisition
// software writes into, frame by frame. It never connects to the microscope.

import { frameObjects, trackNuclei, summariseTracks, ctcTable, trackedLabels, TRACK_LIMITS } from './nuclei-track.js?v=138d5031ea';
import { syntheticMovie } from './synthetic-movie.js?v=2d4ec1b600';
import { lineChart, lineageSvg, colourOf } from './charts.js?v=a0ae32c14e';
import { getPlane, makeStack, SOFTWARE } from './stack.js?v=d332d25910';
import { planesAsTime } from './ops.js?v=f2ec1e681d';
import { joinTracks, splitTrack, setParent, clearParent, deleteTrack } from './track-edit.js?v=ea28868a23';
import { writeTiff, toCsv } from './export.js?v=6a55956349';
import { readTiff } from './tiff.js?v=bbf7f2ae5c';
import { readyFrames, LIVE_LIMITS } from './live.js?v=01038e9630';

const UM = { 'µm': 1, 'μm': 1, um: 1, micron: 1, microns: 1, nm: 1e-3, mm: 1e3 };

export function mount(studio, root) {
  const st = { res: null, sel: null, show: true };
  root.innerHTML = `
    <div class="st-live" id="trkLive">
      <h3>Live: follow a folder</h3>
      <p class="ws-muted">Set your acquisition software to save one TIFF per time point into a folder, then choose that folder here. Studio outlines each new frame when it arrives and extends the tracks. It reads the files on this computer and uploads nothing. It does not control the microscope.</p>
      <div class="st-row"><label>Look every (s) <input id="trkLiveEvery" type="number" min="1" max="60" value="2"></label><button class="ws-btn small" type="button" id="trkLiveStart">Choose a folder and start</button><button class="ws-btn ghost small" type="button" id="trkLiveStop" hidden>Stop</button></div>
      <p class="st-note" id="trkLiveNo" hidden>Following a folder needs Chrome or Edge on a computer. In this browser you can still track a saved time-lapse below.</p>
      <p class="ws-muted" id="trkLiveStatus" aria-live="polite"></p>
      <details><summary>Limits of live mode</summary><ul class="rt-notes">${LIVE_LIMITS.map(t => `<li>${t}</li>`).join('')}</ul></details>
    </div>
    <p class="st-note" id="trkNone">Tracking needs a time-lapse, and this image has one time point. If it is a time-lapse saved as a Z-stack, use the button below.</p>
    <div class="st-row" id="trkNoneZ" hidden><button class="ws-btn small" type="button" id="trkNoneZBtn"></button> <small class="ws-muted">For a time-lapse saved as a Z-stack. Recorded; Undo goes back.</small></div>
    <div class="st-row" id="trkDemoRow"><button class="ws-btn ghost small" type="button" id="trkDemo">Try a synthetic time-lapse</button> <small class="ws-muted">Drawn by code. It is not microscopy data.</small></div>
    <div id="trkBody" hidden>
      <div class="st-row"><label>Channel <select id="trkChannel"></select></label>
        <label title="A nucleus that moves further than this between frames becomes a new track">Furthest move per frame (px) <input id="trkMove" type="number" min="1" max="200" value="14"></label></div>
      <div class="st-row"><label>Smoothing (px) <input id="trkSmooth" type="number" min="0" max="10" step="0.5" value="1.5"></label>
        <label>Min area (px) <input id="trkMinArea" type="number" min="1" step="10" value="60"></label>
        <label title="How many frames a nucleus may be missed and still be the same track">Missed frames allowed <input id="trkGap" type="number" min="0" max="5" value="1"></label></div>
      <p class="ws-muted" id="trkCal"></p>
      <div class="st-row"><button class="ws-btn small" type="button" id="trkRun">Track nuclei</button></div>
    </div>
    <div id="trkResults" hidden>
      <p class="st-note" id="trkStale" hidden>These tracks belong to another image. Track again.</p>
      <dl class="st-meta" id="trkSummary"></dl>
      <div class="st-row"><label><input type="checkbox" id="trkShow" checked> Show tracks on the image</label></div>
      <div class="trk-charts" id="trkCharts"></div>
      <h3>Lineage</h3><div class="trk-tree" id="trkTree" tabindex="0" role="region" aria-label="Lineage of every track"></div>
      <h3>Tracks</h3><div class="st-table-wrap" tabindex="0" role="region" aria-label="Track measurements"><table class="st-table" id="trkTable"></table></div>
      <details id="trkEdit"><summary>Correct tracks by hand</summary>
        <p class="ws-muted">Select a track in the table or the lineage. Corrections change only which points belong to which track; no point is moved or added. Each one is listed in the exported record.</p>
        <p class="ws-fine" id="trkEditSel" role="status">No track selected.</p>
        <div class="st-row"><button class="ws-btn ghost small" type="button" id="trkSplit">Split at the frame shown</button>
          <label>Join with track <input id="trkJoinId" type="number" min="1" step="1"></label><button class="ws-btn ghost small" type="button" id="trkJoin">Join</button></div>
        <div class="st-row"><label>Parent track <input id="trkParentId" type="number" min="1" step="1"></label><button class="ws-btn ghost small" type="button" id="trkSetParent">Mark as a division</button>
          <button class="ws-btn ghost small" type="button" id="trkClearParent">Clear parent</button><button class="ws-btn ghost small" type="button" id="trkDelete">Delete track</button>
          <button class="ws-btn ghost small" type="button" id="trkEditUndo">Undo last correction</button></div>
        <p class="ws-fine" id="trkEditLog"></p>
      </details>
      <div class="st-row"><button class="ws-btn small" type="button" data-save="tracks">Tracks CSV</button><button class="ws-btn ghost small" type="button" data-save="frames">Per frame CSV</button><button class="ws-btn ghost small" type="button" data-save="labels">Tracked labels TIFF</button><button class="ws-btn ghost small" type="button" data-save="ctc">Cell Tracking Challenge text</button><button class="ws-btn ghost small" type="button" data-save="json">Settings and tracks (JSON)</button></div>
      <ul class="rt-notes">${TRACK_LIMITS.map(t => `<li>${t}</li>`).join('')}</ul>
    </div>`;
  const q = s => root.querySelector(s), num = (s, d) => { const v = q(s).value.trim(); return v === '' ? d : +v; };
  const fresh = () => st.res && st.res.stack === studio.stack;
  const calibration = () => { const c = studio.stack?.calibration, f = c && UM[c.unit || 'µm']; return { px: c?.x && f ? c.x * f : null, dt: c?.t || null }; };

  async function run({ channel = null, maxDistance = null } = {}) {
    const s = studio.stack; if (!s || s.sizeT < 2) return null;
    if (channel != null) q('#trkChannel').value = String(channel);
    if (maxDistance != null) q('#trkMove').value = String(maxDistance);
    const c = +q('#trkChannel').value, z = studio.z, w = s.width, h = s.height, t0 = performance.now();
    const seg = { smooth: num('#trkSmooth', 1.5), minArea: num('#trkMinArea', 60), split: true, minDistance: 8 };
    const link = { maxDistance: num('#trkMove', 14), maxGap: num('#trkGap', 1), minTrack: 1 };
    const labels = [], frames = [];
    q('#trkRun').disabled = true;
    try {
      for (let t = 0; t < s.sizeT; t++) {
        const p = getPlane(s, { c, z, t }), out = await studio.task(`Outlining nuclei: frame ${t + 1} of ${s.sizeT}`, 'segmentClassical', [p, w, h, seg]);
        if (!out) return null; // cancelled or failed: the status line says which
        if (studio.stack !== s) { studio.message('The image changed, so tracking stopped.', 'warn'); return null; }
        labels.push(out.labels); frames.push(frameObjects(out.labels, out.count, p, w, h));
      }
      const tracks = trackNuclei(frames, link), { px, dt } = calibration();
      const owner = frames.map(() => new Map()); tracks.forEach(t => t.points.forEach(p => owner[p.t].set(p.label, t.id)));
      st.res = { stack: s, z, channel: c, labels, frames, tracks, owner, px, dt, parameters: { segmentation: { method: 'classical: Gaussian, Otsu, watershed', ...seg }, linking: link },
        ...summariseTracks(tracks, frames, { spacing: px || 1, frameInterval: dt }) };
      st.sel = null; st.show = true; q('#trkShow').checked = true; st.res.edits = []; st.undo = [];
      render(); studio.redraw();
      const u = st.res.summary;
      studio.message(`${u.tracks} tracks over ${u.frames} frames, ${u.division_candidates} division candidate${u.division_candidates === 1 ? '' : 's'}, in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
      return st.res;
    } finally { q('#trkRun').disabled = false; }
  }

  // ---------- live ----------
  const live = { dir: null, timer: null, seen: new Set(), sizes: new Map(), planes: [], labels: [], frames: [], width: 0, height: 0, dtype: null, busy: false, latency: [], skipped: [], tries: new Map() };
  const LIVE_MAX = 1000;
  function liveStatus(text) { q('#trkLiveStatus').textContent = text; }
  function liveStop(why) {
    clearTimeout(live.timer); live.timer = null; live.dir = null;
    q('#trkLiveStart').hidden = false; q('#trkLiveStop').hidden = true;
    if (why) liveStatus(why);
  }
  function liveShow() {
    const n = live.planes.length, link = { maxDistance: num('#trkMove', 14), maxGap: num('#trkGap', 1), minTrack: 1 };
    const s = makeStack({ width: live.width, height: live.height, sizeT: n, dtype: live.dtype, planes: live.planes.slice(), channels: [{ name: live.channelName }], source: { name: `${live.folder} (live)` } });
    const tracks = trackNuclei(live.frames, link), owner = live.frames.map(() => new Map());
    tracks.forEach(t => t.points.forEach(p => owner[p.t].set(p.label, t.id)));
    studio.openStack(s);
    st.res = { stack: s, z: 0, channel: 0, labels: live.labels.slice(), frames: live.frames.slice(), tracks, owner, px: null, dt: null, live: true,
      parameters: { segmentation: { method: 'classical: Gaussian, Otsu, watershed', ...live.seg }, linking: link, source: 'live folder' }, ...summariseTracks(tracks, live.frames, { spacing: 1, frameInterval: null }) };
    st.show = true; q('#trkShow').checked = true;
    const slider = document.getElementById('tSlider'); if (slider && n > 1) { slider.value = String(n - 1); slider.dispatchEvent(new Event('input')); }
    render(); studio.redraw();
    if (n === 1) studio.showTool?.('trackCard');
  }
  async function liveRead(name) {
    const file = await (await live.dir.getFileHandle(name)).getFile(), t0 = performance.now();
    const stack = await readTiff(await file.arrayBuffer(), { UTIF: window.UTIF, name });
    if (!live.width) {
      live.width = stack.width; live.height = stack.height; live.dtype = stack.dtype;
      const named = stack.channels.findIndex(ch => /dapi|hoechst|nuc|h2b|draq/i.test(ch.name || ''));
      live.c = Math.max(0, named); live.channelName = stack.channels[live.c]?.name || 'Channel 1';
    } else if (stack.width !== live.width || stack.height !== live.height) { liveStatus(`${name} is ${stack.width} x ${stack.height}, not ${live.width} x ${live.height}, so it was skipped.`); return; }
    const plane = getPlane(stack, { c: Math.min(live.c, stack.sizeC - 1), z: 0, t: 0 });
    const out = await studio.task(`Outlining ${name}`, 'segmentClassical', [plane, live.width, live.height, live.seg]);
    if (!out) throw new Error('Outlining was cancelled.');
    live.planes.push(plane); live.labels.push(out.labels); live.frames.push(frameObjects(out.labels, out.count, plane, live.width, live.height));
    live.latency.push(performance.now() - t0);
  }
  async function livePoll() {
    if (!live.dir || live.busy) return;
    live.busy = true;
    try {
      const listing = [];
      for await (const [name, h] of live.dir.entries()) if (h.kind === 'file') { const f = await h.getFile(); listing.push({ name, size: f.size }); }
      const ready = readyFrames(listing, live.seen, live.sizes);
      for (const name of ready) {
        if (!live.dir) break;
        if (live.planes.length >= LIVE_MAX) { liveStop(`Stopped at ${LIVE_MAX} frames, the most this tab keeps. Save the tracks, then start again.`); break; }
        try { await liveRead(name); live.seen.add(name); } catch (e) {
          // A file that is still being written looks incomplete. Look again later, and keep the frames in order.
          const tries = (live.tries.get(name) || 0) + 1; live.tries.set(name, tries);
          if (tries < 5) break;
          live.skipped.push(`${name}: ${e.message || e}`); live.seen.add(name);
        }
      }
      if (ready.length && live.planes.length) {
        liveShow();
        const ms = live.latency.slice(-ready.length), last = Math.round(ms.reduce((a, b) => a + b, 0) / ms.length);
        liveStatus(`Following ${live.folder}: ${live.planes.length} frame${live.planes.length === 1 ? '' : 's'}, ${st.res.summary.tracks} tracks. About ${last} ms per new frame.`);
      } else if (live.dir && !live.planes.length) liveStatus(`Following ${live.folder}. Waiting for the first TIFF.`);
      if (live.skipped.length) liveStatus(`${q('#trkLiveStatus').textContent} Skipped ${live.skipped.length}: ${live.skipped.at(-1)}.`);
    } catch (e) { liveStop(`The folder could not be read: ${e.message || e}. Following stopped.`); }
    finally { live.busy = false; }
    if (live.dir) live.timer = setTimeout(livePoll, 1000 * Math.min(60, Math.max(1, num('#trkLiveEvery', 2))));
  }
  async function liveStart(dir) {
    liveStop();
    Object.assign(live, { dir, folder: dir.name, seen: new Set(), sizes: new Map(), planes: [], labels: [], frames: [], width: 0, height: 0, dtype: null, latency: [], skipped: [], tries: new Map(),
      seg: { smooth: num('#trkSmooth', 1.5), minArea: num('#trkMinArea', 60), split: true, minDistance: 8 } });
    q('#trkLiveStart').hidden = true; q('#trkLiveStop').hidden = false;
    liveStatus(`Following ${dir.name}. Waiting for the first TIFF.`);
    await livePoll();
  }
  const outside = document.getElementById('studioLive'), outsideNote = document.getElementById('studioLiveNote');
  if (!('showDirectoryPicker' in window)) {
    q('#trkLiveNo').hidden = false; q('#trkLiveStart').disabled = true;
    if (outside) { outside.disabled = true; outsideNote.textContent = 'Following a live folder needs Chrome or Edge on a computer.'; }
  }
  const pick = async () => {
    try { await liveStart(await window.showDirectoryPicker({ mode: 'read' })); }
    catch (e) { if (e?.name !== 'AbortError') liveStatus(`The folder could not be opened: ${e.message || e}`); }
  };
  outside?.addEventListener('click', async () => {
    outsideNote.textContent = 'Waiting for the first TIFF in the folder. The workspace opens when it arrives.';
    await pick(); if (live.dir) studio.showTool?.('trackCard');
  });
  q('#trkLiveStart').addEventListener('click', pick);
  q('#trkLiveStop').addEventListener('click', () => liveStop(`Stopped after ${live.planes.length} frames. The tracks stay below.`));

  const units = r => ({ l: r.px ? 'µm' : 'px', t: r.dt ? 's' : 'frame' });
  const fmt = v => v == null || v === '' ? '' : typeof v === 'number' && !Number.isInteger(v) ? v.toPrecision(3) : v;
  function render() {
    const r = st.res; q('#trkResults').hidden = !r; if (!r) return;
    const { l, t } = units(r), u = r.summary;
    q('#trkStale').hidden = fresh();
    q('#trkSummary').innerHTML = [['Tracks', u.tracks], ['Followed from first to last frame', u.tracked_from_first_to_last_frame], ['Division candidates', u.division_candidates], ['Nuclei, first and last frame', `${u.nuclei_first_frame}, ${u.nuclei_last_frame}`], [`Median speed (${l}/${t})`, fmt(u.median_of_mean_speeds) || 'n/a']].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    q('#trkCharts').innerHTML = lineChart({ title: 'Nuclei per frame', values: r.perFrame.map(p => p.nuclei), from0: true, xLabel: 'Frame' }) + lineChart({ title: `Median area (${l}²)`, values: r.perFrame.map(p => p.median_area), xLabel: 'Frame' });
    q('#trkTree').innerHTML = lineageSvg(r.tracks, r.perFrame.length);
    table(); now(); editState();
  }
  function editState() {
    const r = st.res, t = r?.tracks.find(x => x.id === st.sel);
    q('#trkEditSel').textContent = t ? `Track ${t.id}: frames ${t.points[0].t + 1} to ${t.points.at(-1).t + 1}${t.parent ? `, daughter of track ${t.parent}` : ''}.` : 'No track selected.';
    for (const id of ['#trkSplit', '#trkJoin', '#trkSetParent', '#trkDelete']) q(id).disabled = !t || !fresh();
    q('#trkClearParent').disabled = !t || !t.parent || !fresh();
    q('#trkEditUndo').disabled = !st.undo?.length;
    q('#trkEditLog').textContent = r?.edits?.length ? `${r.edits.length} correction${r.edits.length === 1 ? '' : 's'} by hand: ${r.edits.map(e => e.op.replace('_', ' ')).join(', ')}.` : '';
  }
  function correct(fn) {
    const r = st.res; if (!r || !fresh()) return;
    try {
      const out = fn(r.tracks);
      st.undo = st.undo || []; st.undo.push({ tracks: r.tracks, edits: r.edits || [], sel: st.sel });
      apply(out.tracks, [...(r.edits || []), out.edit]);
      const res = out.edit.result;
      st.sel = typeof res === 'number' ? res : Array.isArray(res) ? res[0] : res?.child ?? null;
      render(); studio.redraw();
      studio.message(`Track correction: ${out.edit.op.replace('_', ' ')}. Tables and exports now include it.`);
    } catch (e) { studio.message(e.message + (e.hint ? ` ${e.hint}` : ''), 'error'); }
  }
  function apply(tracks, edits) {
    const r = st.res;
    r.tracks = tracks; r.edits = edits;
    r.owner = r.frames.map(() => new Map()); tracks.forEach(t => t.points.forEach(p => r.owner[p.t].set(p.label, t.id)));
    Object.assign(r, summariseTracks(tracks, r.frames, { spacing: r.px || 1, frameInterval: r.dt }));
    r.summary.corrected_by_hand = edits.length;
  }
  function table() {
    const r = st.res, { l, t } = units(r), shown = r.rows.slice(0, 200);
    const cols = [['track_id', 'Track'], ['parent_id', 'Parent'], ['first_frame', 'First'], ['last_frame', 'Last'], ['path_length', `Path (${l})`], ['straightness', 'Straightness'], ['mean_speed', `Speed (${l}/${t})`], ['mean_area', `Area (${l}²)`]];
    q('#trkTable').innerHTML = `<thead><tr>${cols.map(c => `<th scope="col">${c[1]}</th>`).join('')}</tr></thead><tbody>${shown.map(x => `<tr data-id="${x.track_id}"${x.track_id === st.sel ? ' class="is-selected"' : ''}>${cols.map(([k]) => `<td>${fmt(x[k])}</td>`).join('')}</tr>`).join('')}</tbody>${r.rows.length > 200 ? `<caption>First 200 of ${r.rows.length} shown. The CSV has all of them.</caption>` : ''}`;
  }
  function now() { root.querySelectorAll('.ch-now').forEach(e => e.setAttribute('transform', `translate(${+e.dataset.x0 + studio.t * +e.dataset.dx} 0)`)); }
  function select(id) { st.sel = st.sel === id ? null : id; table(); editState(); q('#trkTree').querySelectorAll('[data-id]').forEach(g => g.classList.toggle('is-sel', +g.dataset.id === st.sel)); studio.redraw(); }

  studio.overlays.push(ctx => {
    if (!st.show || !fresh() || st.res.z !== studio.z) return;
    const r = st.res, T = studio.t, w = r.stack.width, h = r.stack.height, L = r.labels[T], own = r.owner[T];
    const img = ctx.createImageData(w, h), d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, l = L[i]; if (!l) continue;
      if (x && y && x < w - 1 && y < h - 1 && L[i - 1] === l && L[i + 1] === l && L[i - w] === l && L[i + w] === l) continue;
      const id = own.get(l), c = id === st.sel ? [255, 255, 255] : colourOf(id); d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
    }
    const tmp = new OffscreenCanvas(w, h); tmp.getContext('2d').putImageData(img, 0, 0); ctx.drawImage(tmp, 0, 0);
    ctx.save(); const line = Math.max(1, 1.6 / (studio.scale || 1));
    for (const t of r.tracks) {
      if (t.points.at(-1).t < T - 1) continue;
      const pts = t.points.filter(p => p.t <= T && p.t >= T - 12); if (!pts.length) continue;
      ctx.strokeStyle = t.id === st.sel ? '#fff' : `rgb(${colourOf(t.id).join()})`; ctx.lineWidth = line * (t.id === st.sel ? 1.8 : 1); ctx.beginPath();
      pts.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x + .5, p.y + .5)); ctx.stroke();
      if (t.parent && t.points[0].t === T) { ctx.strokeStyle = '#ffd23d'; ctx.beginPath(); ctx.arc(pts[0].x + .5, pts[0].y + .5, 16, 0, 7); ctx.stroke(); }
    }
    ctx.restore();
  });

  const base = () => (st.res.stack.source?.name || 'movie').replace(/\.[^.]+$/, '');
  const csv = rows => toCsv(rows, Object.keys(rows[0] || { track_id: 0 }));
  const SAVE = {
    tracks: r => ['tracks.csv', csv(r.rows), 'text/csv'], frames: r => ['per_frame.csv', csv(r.perFrame), 'text/csv'],
    labels: r => ['tracked_labels.tif', writeTiff(makeStack({ width: r.stack.width, height: r.stack.height, sizeT: r.labels.length, dtype: 'uint16', planes: trackedLabels(r.labels, r.tracks), calibration: r.stack.calibration, channels: [{ name: 'track id' }] })), 'image/tiff'],
    ctc: r => ['res_track.txt', ctcTable(r.tracks), 'text/plain'],
    json: r => ['tracking.json', JSON.stringify({ software: SOFTWARE, kind: r.live ? 'nuclear tracking of a live folder' : 'offline nuclear tracking', status: 'Experimental', created: new Date().toISOString(),
      image: { name: r.stack.source?.name, sha256: r.stack.source?.sha256 || null, synthetic: !!r.stack.source?.synthetic, width: r.stack.width, height: r.stack.height, frames: r.labels.length, channel: r.channel + 1, z: r.z + 1, processing_steps: (r.stack.history || []).map(h => h.operation) },
      parameters: r.parameters, corrections_by_hand: r.edits || [], units: { length: r.px ? 'µm' : 'px', time: r.dt ? 's' : 'frame' }, summary: r.summary, per_frame: r.perFrame,
      tracks: r.tracks.map(t => ({ id: t.id, parent: t.parent, points: t.points.map(p => ({ frame: p.t + 1, x_px: +p.x.toFixed(3), y_px: +p.y.toFixed(3), area_px: p.size })) })), limitations: TRACK_LIMITS }, null, 2) + '\n', 'application/json'],
  };
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-save]'), row = e.target.closest('tr[data-id], g[data-id]');
    if (b) {
      if (!fresh()) { studio.message('These tracks belong to another image. Track again before exporting.', 'error'); return; }
      const [name, data, type] = SAVE[b.dataset.save](st.res); studio.download(`${base()}_${name}`, data, type);
    } else if (row) select(+row.dataset.id);
  });
  q('#trkRun').addEventListener('click', () => run());
  const idIn = s => { const v = Math.round(+q(s).value); if (!(v >= 1)) throw new Error('Type the other track\'s number first.'); return v; };
  const guard = f => () => { try { f(); } catch (e) { studio.message(e.message, 'error'); } };
  q('#trkSplit').addEventListener('click', () => correct(t => splitTrack(t, st.sel, studio.t)));
  q('#trkJoin').addEventListener('click', guard(() => { const other = idIn('#trkJoinId'); correct(t => joinTracks(t, st.sel, other)); }));
  q('#trkSetParent').addEventListener('click', guard(() => { const parent = idIn('#trkParentId'); correct(t => setParent(t, st.sel, parent)); }));
  q('#trkClearParent').addEventListener('click', () => correct(t => clearParent(t, st.sel)));
  q('#trkDelete').addEventListener('click', () => correct(t => deleteTrack(t, st.sel)));
  q('#trkEditUndo').addEventListener('click', () => { const u = st.undo?.pop(); if (!u) return; apply(u.tracks, u.edits); st.sel = u.sel; render(); studio.redraw(); studio.message('Last track correction undone.'); });
  q('#trkShow').addEventListener('change', e => { st.show = e.target.checked; studio.redraw(); });
  q('#trkNoneZBtn').addEventListener('click', () => studio.apply('Using the Z planes as time points…', () => planesAsTime(studio.stack), { stay: true }));
  q('#trkDemo').addEventListener('click', () => {
    const m = syntheticMovie();
    studio.openStack(makeStack({ width: m.width, height: m.height, sizeT: m.planes.length, dtype: 'uint16', planes: m.planes, channels: [{ name: 'Synthetic nuclei' }], source: { name: 'synthetic_timelapse.tif', synthetic: true } }));
    studio.message('Opened a synthetic time-lapse, drawn by code. It is not microscopy data.', 'warn');
  });

  let last = null;
  studio.onChange(s => {
    if (!s) return;
    const many = s.sizeT > 1;
    q('#trkNone').hidden = many; q('#trkDemoRow').hidden = many; q('#trkBody').hidden = !many;
    q('#trkNoneZ').hidden = many || s.sizeZ < 2; q('#trkNoneZBtn').textContent = `Use the ${s.sizeZ} Z planes as time points`;
    if (s !== last) {
      last = s; const prev = q('#trkChannel').value;
      q('#trkChannel').replaceChildren(...s.channels.map((ch, i) => new Option(`${i + 1}. ${ch.name || `Channel ${i + 1}`}`, i)));
      const named = s.channels.findIndex(ch => /dapi|hoechst|nuc|h2b|draq/i.test(ch.name || ''));
      q('#trkChannel').value = prev && +prev < s.sizeC ? prev : String(Math.max(0, named));
      const { px, dt } = calibration();
      q('#trkCal').textContent = `${s.sizeT} time points. ${px ? `Pixel size ${+px.toPrecision(4)} µm.` : 'No pixel size, so distances are in pixels.'} ${dt ? `${dt} s between frames.` : 'No frame interval, so speeds are per frame.'}`;
      if (st.res) q('#trkStale').hidden = fresh();
    }
    if (st.res) now();
  });
  studio.trackTool = { run, liveStart, liveStop, get live() { return { following: !!live.dir, frames: live.planes.length, latency: live.latency.slice() }; }, get result() { return fresh() ? st.res : null; } };
}
