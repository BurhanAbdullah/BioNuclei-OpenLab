// Single molecules panel: localise, link, estimate diffusion, draw and export.

import { linkMolecules, analyseMolecules, syntheticMolecules, MOLECULE_LIMITS } from './molecule.js?v=cdcd962702';
import { colourOf } from './charts.js?v=fe6f932f94';
import { getPlane, makeStack, SOFTWARE } from './stack.js?v=80ede77285';
import { planesAsTime } from './ops.js?v=ad64fd9ce3';
import { toCsv } from './export.js?v=489f05db26';

const UM = { 'µm': 1, 'μm': 1, um: 1, micron: 1, microns: 1, nm: 1e-3, mm: 1e3 };
const fmt = v => v == null || !Number.isFinite(v) ? 'n/a' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en') : String(+v.toPrecision(3));

// A small chart: bars or points, with lines over them. Axes start at zero.
export function plot({ title, xLabel, yLabel, bars = null, points = null, lines = [], note = '' }) {
  const W = 420, H = 210, L = 52, R = 12, T = 12, B = 38, all = [...(bars || []).map(b => [b.x1, b.y]), ...(points || []), ...lines.flatMap(l => l.points)], mx = Math.max(...all.map(p => p[0])) || 1, my = Math.max(...all.map(p => p[1])) * 1.06 || 1;
  const X = v => L + v / mx * (W - L - R), Y = v => H - B - v / my * (H - T - B), ticks = m => [0, m / 2, m];
  return `<figure class="ch"><figcaption>${title}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}. ${note}">
    ${ticks(my).map(v => `<line class="ch-grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join('')}
    ${ticks(mx).map((v, i) => `<text x="${X(v)}" y="${H - B + 15}" text-anchor="${i === 2 ? 'end' : 'middle'}">${fmt(v)}</text>`).join('')}<text x="${(L + W - R) / 2}" y="${H - 5}" text-anchor="middle">${xLabel}</text><text transform="translate(11 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${yLabel}</text>
    ${(bars || []).map(b => `<rect class="ph-bar" x="${X(b.x0).toFixed(1)}" y="${Y(b.y).toFixed(1)}" width="${Math.max(0.5, X(b.x1) - X(b.x0) - 1).toFixed(1)}" height="${(Y(0) - Y(b.y)).toFixed(1)}"/>`).join('')}
    ${lines.map(l => `<polyline class="ch-line" style="stroke:${l.colour}${l.dash ? ';stroke-dasharray:5 3' : ''}" points="${l.points.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}"/>`).join('')}
    ${(points || []).map(p => `<circle class="ph-dot" cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="3"/>`).join('')}</svg>${lines.length > 1 ? `<p class="ch-key">${lines.map(l => `<span><i style="background:${l.colour}"></i>${l.name}</span>`).join('')}</p>` : ''}</figure>`;
}

export function mount(studio, root) {
  const st = { res: null, sel: null, show: true };
  root.innerHTML = `
    <p class="st-note" id="molNone">This tool needs a time-lapse, and this image has one time point. If it is a time-lapse saved as a Z-stack, use the button below.</p>
    <div class="st-row" id="molNoneZ" hidden><button class="ws-btn small" type="button" id="molNoneZBtn"></button> <small class="ws-muted">For a time-lapse saved as a Z-stack. Recorded; Undo goes back.</small></div>
    <div class="st-row" id="molDemoRow"><button class="ws-btn ghost small" type="button" id="molDemo">Try a simulated movie</button> <small class="ws-muted">Drawn by code, with known answers. It is not microscopy data.</small></div>
    <div id="molBody" hidden>
      <div class="st-ops"><div class="st-op"><h3>Find molecules</h3>
        <div class="st-row"><label>Channel <select id="molChannel"></select></label>
          <label title="Full width of one spot at half its height">Spot width (px) <input id="molWidth" type="number" min="1" max="20" step="0.5" value="3"></label>
          <label title="Threshold in noise units. Lower finds dimmer spots and more false ones">Sensitivity <input id="molSens" type="number" min="2" max="30" step="0.5" value="5"></label></div>
        <div class="st-row"><button class="ws-btn ghost small" type="button" id="molPreview">Preview this frame</button><span class="ws-muted" id="molPreviewMsg"></span></div></div>
      <div class="st-op"><h3>Link and measure</h3>
        <div class="st-row"><label title="A molecule that moves further than this between two frames becomes a new track">Furthest jump (px) <input id="molJump" type="number" min="0.5" max="60" step="0.5" value="6"></label>
          <label title="Frames a molecule may be dark and still be the same track">Dark frames allowed <input id="molGap" type="number" min="0" max="5" value="1"></label>
          <label title="Shorter tracks are drawn and exported, but not used for diffusion">Shortest track (positions) <input id="molMin" type="number" min="3" max="200" value="5"></label></div>
        <div class="st-row"><label title="Size of one pixel in the sample">Pixel size (µm) <input id="molPx" type="number" min="0" step="any" placeholder="unknown"></label>
          <label title="Time from the start of one frame to the start of the next">Frame interval (ms) <input id="molDt" type="number" min="0" step="any" placeholder="unknown"></label>
          <label title="Part of the frame interval when the shutter or laser is on. 1 is continuous, 0 is a short flash">Exposure (0 to 1) <input id="molExp" type="number" min="0" max="1" step="0.05" value="1"></label></div>
        <p class="ws-muted" id="molUnits"></p></div></div>
      <div class="st-row"><button class="ws-btn small" type="button" id="molRun">Track molecules</button></div>
    </div>
    <div id="molResults" hidden>
      <p class="st-note" id="molStale" hidden>These tracks belong to another image. Track again.</p>
      <div id="molWarn"></div><dl class="st-meta" id="molSummary"></dl><p class="ws-muted" id="molTruth" hidden></p>
      <div class="st-row"><label><input type="checkbox" id="molShow" checked> Show molecules on the image</label></div>
      <div class="trk-charts" id="molCharts"></div>
      <h3>Tracks</h3><div class="st-table-wrap" tabindex="0" role="region" aria-label="Single-molecule tracks"><table class="st-table" id="molTable"></table></div>
      <div class="st-row"><button class="ws-btn small" type="button" data-mol="points">Positions CSV</button><button class="ws-btn ghost small" type="button" data-mol="tracks">Tracks CSV</button><button class="ws-btn ghost small" type="button" data-mol="msd">MSD CSV</button><button class="ws-btn ghost small" type="button" data-mol="json">Full record (JSON)</button></div>
      <ul class="rt-notes">${MOLECULE_LIMITS.map(t => `<li>${t}</li>`).join('')}</ul>
    </div>`;
  const q = s => root.querySelector(s), num = (s, d) => { const v = q(s).value.trim(); return v === '' || !Number.isFinite(+v) ? d : +v; };
  const fresh = () => !!st.res && st.res.stack === studio.stack;
  const finding = () => ({ diameter: num('#molWidth', 3), sensitivity: num('#molSens', 5) });
  const units = () => { const px = num('#molPx', 0), dt = num('#molDt', 0) / 1000; return { px: px > 0 ? px : null, dt: dt > 0 ? dt : null }; };
  const names = u => ({ l: u.px ? 'µm' : 'px', t: u.dt ? 's' : 'frame' });
  function sayUnits() { const n = names(units()); q('#molUnits').textContent = n.l === 'µm' && n.t === 's' ? 'Diffusion is given in µm²/s.' : `Diffusion is given in ${n.l}²/${n.t}. Fill in the pixel size and the frame interval for µm²/s.`; }

  async function preview() {
    const s = studio.stack, c = +q('#molChannel').value, t = studio.t, z = studio.z; if (!s) return;
    const out = await studio.task('Finding molecules…', 'localiseFrames', [[getPlane(s, { c, z, t })], s.width, s.height, finding()]); if (!out || studio.stack !== s) return;
    st.preview = { stack: s, t, z, spots: out[0] }; st.res = null; q('#molResults').hidden = true;
    q('#molPreviewMsg').textContent = `${out[0].length} found in frame ${t + 1}.`; studio.redraw();
  }

  async function run({ channel = null } = {}) {
    const s = studio.stack; if (!s || s.sizeT < 2) return null;
    if (channel != null) q('#molChannel').value = String(channel);
    const c = +q('#molChannel').value, z = studio.z, find = finding(), link = { maxJump: num('#molJump', 6), maxGap: num('#molGap', 1) }, minTrack = Math.max(3, num('#molMin', 5)), exposure = Math.min(1, Math.max(0, num('#molExp', 1))), u = units(), t0 = performance.now(), frames = [];
    if (!(find.diameter >= 1) || !(link.maxJump > 0)) { studio.message('Spot width must be at least 1 px and the furthest jump above 0.', 'error'); return null; }
    q('#molRun').disabled = true;
    try {
      const step = Math.max(1, Math.min(50, Math.floor(6e6 / (s.width * s.height))));
      for (let t = 0; t < s.sizeT; t += step) {
        const planes = []; for (let i = t; i < Math.min(s.sizeT, t + step); i++) planes.push(getPlane(s, { c, z, t: i }));
        const out = await studio.task(`Finding molecules: frame ${t + 1} of ${s.sizeT}`, 'localiseFrames', [planes, s.width, s.height, find]);
        if (!out) return null; // cancelled or failed: the status line says which
        if (studio.stack !== s) { studio.message('The image changed, so tracking stopped.', 'warn'); return null; }
        frames.push(...out);
      }
      if (!frames.some(f => f.length)) { studio.message('No molecules were found. Lower the sensitivity, or check the channel and the spot width.', 'warn'); return null; }
      const tracks = linkMolecules(frames, link), a = analyseMolecules(frames, tracks, { k: u.px || 1, dt: u.dt || 1, exposure, minTrack, maxJump: link.maxJump });
      st.res = { stack: s, channel: c, z, frames, tracks, ...a, units: u, parameters: { localisation: { method: 'Laplacian of Gaussian peaks, then a least-squares Gaussian fit', ...find }, linking: link, shortest_track: minTrack, exposure_fraction: exposure, pixel_size_um: u.px, frame_interval_s: u.dt } };
      st.preview = null; st.sel = null; st.show = true; q('#molShow').checked = true; q('#molPreviewMsg').textContent = '';
      render(); studio.redraw();
      studio.message(`${a.summary.localisations.toLocaleString('en')} positions and ${a.summary.tracks.toLocaleString('en')} tracks in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
      return st.res;
    } finally { q('#molRun').disabled = false; }
  }

  function render() {
    const r = st.res; q('#molResults').hidden = !r; if (!r) return;
    const u = r.summary, { l, t } = names(r.units), D = `${l}²/${t}`, two = u.populations === 2;
    q('#molStale').hidden = fresh();
    q('#molWarn').innerHTML = r.warnings.map(w => `<p class="st-note">${w}</p>`).join('');
    q('#molSummary').innerHTML = [['Positions', u.localisations.toLocaleString('en')], ['Molecules per frame', fmt(u.per_frame)], ['Median precision of the fit', `${fmt(u.median_precision)} ${l}`], ['Tracks, and used for diffusion', `${u.tracks}, ${u.tracks_used}`], ['Diffusion coefficient, all', `${fmt(u.diffusion_coefficient)} ${D}`],
      ...(two ? [['Slow population', `${(u.slow_share * 100).toFixed(0)}% of jumps, ${fmt(u.slow_diffusion_coefficient)} ${D}`], ['Fast population', `${((1 - u.slow_share) * 100).toFixed(0)}% of jumps, ${fmt(u.fast_diffusion_coefficient)} ${D}`]] : [['Populations', 'One fits as well as two']]), ['MSD exponent', fmt(u.msd_exponent)]].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    const truth = r.stack.source?.truth; q('#molTruth').hidden = !truth; if (truth) q('#molTruth').textContent = `The movie was drawn with ${truth.slow} µm²/s for ${truth.slow_share * 100}% of new molecules and ${truth.fast} µm²/s for the others. Shares counted in jumps differ, because tracks have different lengths.`;
    // Jump lengths against the fitted curve(s).
    const p = r.populations, len = r.jump_squares.map(Math.sqrt).sort((a, b) => a - b), top = len[Math.floor(len.length * 0.995)] || 1, N = 30, bars = Array.from({ length: N }, (_, i) => ({ x0: i * top / N, x1: (i + 1) * top / N, y: 0 }));
    for (const v of len) { const i = Math.floor(v / top * N); if (i < N) bars[i].y++; }
    const curve = f => Array.from({ length: 80 }, (_, i) => { const x = (i + 0.5) * top / 80; return [x, f(x) * len.length * top / N]; }), ray = m => x => 2 * x / m * Math.exp(-x * x / m);
    const lines = !p ? [] : two ? [{ name: 'Both', colour: 'var(--st-accent)', points: curve(x => p.two.slow_share * ray(p.two.slow_mean)(x) + (1 - p.two.slow_share) * ray(p.two.fast_mean)(x)) }, { name: 'Slow', colour: '#56b4e9', dash: true, points: curve(x => p.two.slow_share * ray(p.two.slow_mean)(x)) }, { name: 'Fast', colour: '#d55e00', dash: true, points: curve(x => (1 - p.two.slow_share) * ray(p.two.fast_mean)(x)) }] : [{ name: 'Fit', colour: 'var(--st-accent)', points: curve(ray(p.one.mean)) }];
    q('#molCharts').innerHTML = (len.length ? plot({ title: 'Jump length between frames', xLabel: `Jump (${l})`, yLabel: 'Jumps', bars, lines, note: `${len.length} jumps` }) : '') + (r.msd.length > 1 ? plot({ title: 'Mean squared displacement', xLabel: `Time (${t === 's' ? 's' : 'frames'})`, yLabel: `${l}²`, points: r.msd.map(m => [m.time, m.msd]), lines: [{ name: 'MSD', colour: 'var(--st-accent)', points: r.msd.map(m => [m.time, m.msd]) }], note: `${r.msd.length} lags` }) : '');
    table();
  }
  function table() {
    const r = st.res, { l, t } = names(r.units), cols = [['track_id', 'Track'], ['first_frame', 'First'], ['positions', 'Positions'], ['diffusion_coefficient', `D (${l}²/${t})`], ['net_displacement', `Net (${l})`], ['mean_precision', `Precision (${l})`]], rows = [...r.rows].sort((a, b) => b.positions - a.positions).slice(0, 200);
    q('#molTable').innerHTML = `<thead><tr>${cols.map(c => `<th scope="col">${c[1]}</th>`).join('')}</tr></thead><tbody>${rows.map(x => `<tr data-id="${x.track_id}"${x.track_id === st.sel ? ' class="is-selected"' : ''}>${cols.map(([k]) => `<td>${x[k] == null ? '' : Number.isInteger(x[k]) ? x[k] : fmt(x[k])}</td>`).join('')}</tr>`).join('')}</tbody>${r.rows.length > 200 ? `<caption>The 200 longest of ${r.rows.length}. The CSV has all.</caption>` : ''}`;
  }

  studio.overlays.push(ctx => {
    const pv = st.preview, line = Math.max(0.4, 1.4 / (studio.scale || 1)), ring = num('#molWidth', 3) * 1.3;
    if (pv && pv.stack === studio.stack && pv.t === studio.t && pv.z === studio.z) { ctx.save(); ctx.strokeStyle = '#ffd23d'; ctx.lineWidth = line; for (const p of pv.spots) { ctx.beginPath(); ctx.arc(p.x + .5, p.y + .5, ring, 0, 7); ctx.stroke(); } ctx.restore(); }
    if (!st.show || !fresh() || st.res.z !== studio.z) return;
    const T = studio.t; ctx.save();
    for (const t of st.res.tracks) {
      const on = t.id === st.sel, a = t.points[0].t, b = t.points.at(-1).t; if (!on && (a > T || b < T)) continue;
      const pts = on ? t.points : t.points.filter(p => p.t <= T && p.t > T - 30), here = t.points.find(p => p.t === T);
      ctx.strokeStyle = on ? '#fff' : `rgb(${colourOf(t.id).join()})`; ctx.lineWidth = on ? line * 1.6 : line; ctx.beginPath(); pts.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x + .5, p.y + .5)); ctx.stroke();
      if (here) { ctx.beginPath(); ctx.arc(here.x + .5, here.y + .5, ring, 0, 7); ctx.stroke(); }
    }
    ctx.restore();
  });

  const base = () => (st.res.stack.source?.name || 'movie').replace(/\.[^.]+$/, ''), rnd = (v, d = 6) => v == null ? null : +v.toFixed(d);
  const SAVE = {
    points: r => { const k = r.units.px || 1, dt = r.units.dt || 1, l = r.units.px ? 'um' : 'px', rows = r.tracks.flatMap(t => t.points.map(p => ({ track_id: t.id, frame: p.t + 1, [r.units.dt ? 'time_s' : 'time_frames']: rnd(p.t * dt), [`x_${l}`]: rnd(p.x * k), [`y_${l}`]: rnd(p.y * k), x_px: rnd(p.x, 4), y_px: rnd(p.y, 4), [`precision_${l}`]: rnd(p.precision * k), sigma_px: rnd(p.sigma, 4), amplitude: rnd(p.amplitude, 3), background: rnd(p.background, 3) }))); return ['molecule_positions.csv', toCsv(rows, Object.keys(rows[0])), 'text/csv']; },
    tracks: r => ['molecule_tracks.csv', toCsv(r.rows, Object.keys(r.rows[0])), 'text/csv'],
    msd: r => ['molecule_msd.csv', toCsv(r.msd, ['lag', 'time', 'msd', 'pairs']), 'text/csv'],
    json: r => { const n = names(r.units), src = r.stack.source; return ['molecules.json', JSON.stringify({ software: SOFTWARE, kind: 'offline single-molecule tracking', status: 'Experimental', created: new Date().toISOString(), image: { name: src?.name, sha256: src?.sha256 || null, synthetic: !!src?.synthetic, width: r.stack.width, height: r.stack.height, frames: r.frames.length, channel: r.channel + 1, z: r.z + 1, processing_steps: (r.stack.history || []).map(h => h.operation) }, parameters: r.parameters, units: { length: n.l, time: n.t, diffusion: `${n.l}²/${n.t}` }, summary: r.summary, populations: r.populations, msd: r.msd, warnings: r.warnings, tracks: r.rows, limitations: MOLECULE_LIMITS }, null, 2) + '\n', 'application/json']; },
  };
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-mol]'), row = e.target.closest('#molTable tr[data-id]');
    if (b) { if (!fresh()) { studio.message('These tracks belong to another image. Track again before exporting.', 'error'); return; } const [n, d, type] = SAVE[b.dataset.mol](st.res); studio.download(`${base()}_${n}`, d, type); }
    else if (row) { st.sel = st.sel === +row.dataset.id ? null : +row.dataset.id; table(); studio.redraw(); }
  });
  q('#molRun').addEventListener('click', () => run()); q('#molPreview').addEventListener('click', preview);
  q('#molShow').addEventListener('change', e => { st.show = e.target.checked; studio.redraw(); });
  for (const id of ['#molPx', '#molDt']) q(id).addEventListener('input', sayUnits);
  q('#molDemo').addEventListener('click', () => {
    const m = syntheticMolecules();
    studio.openStack(makeStack({ width: m.width, height: m.height, sizeT: m.planes.length, dtype: 'uint16', planes: m.planes, channels: [{ name: 'Simulated molecules' }], calibration: { x: m.pixel, y: m.pixel, unit: 'µm', t: m.dt }, source: { name: 'simulated_molecules.tif', synthetic: true, truth: m.parameters } }));
    q('#molExp').value = '0'; q('#molJump').value = '8';
    studio.message('Opened a simulated movie, drawn by code. It is not microscopy data.', 'warn');
  });

  q('#molNoneZBtn').addEventListener('click', () => studio.apply('Using the Z planes as time points…', () => planesAsTime(studio.stack), { stay: true }));

  let last = null;
  studio.onChange(s => {
    if (!s) return; const many = s.sizeT > 1;
    q('#molNone').hidden = many; q('#molDemoRow').hidden = many; q('#molBody').hidden = !many;
    q('#molNoneZ').hidden = many || s.sizeZ < 2; q('#molNoneZBtn').textContent = `Use the ${s.sizeZ} Z planes as time points`;
    if (s === last) return; const sameImage = last?.source === s.source; last = s;
    const prev = q('#molChannel').value; q('#molChannel').replaceChildren(...s.channels.map((ch, i) => new Option(`${i + 1}. ${ch.name || `Channel ${i + 1}`}`, i))); q('#molChannel').value = prev && +prev < s.sizeC ? prev : '0';
    if (!sameImage) { const c = s.calibration, f = c && UM[c.unit || 'µm']; q('#molPx').value = c?.x && f ? +(c.x * f).toPrecision(6) : ''; q('#molDt').value = c?.t ? +(c.t * 1000).toPrecision(6) : ''; }
    sayUnits(); if (st.res) q('#molStale').hidden = fresh();
  });
  studio.moleculeTool = { run, get result() { return fresh() ? st.res : null; } };
}
