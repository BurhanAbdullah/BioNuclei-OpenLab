// Foci and puncta panel for Image Studio. Detection, nucleus assignment,
// manual review and export. Everything runs in this browser tab.

import { detect3d, measureSpot3d } from './foci3d.js?v=3e6e2e22eb';
import { FOCI_METHODS, detect, measureSpot, assign, perNucleus, summarize } from './foci.js?v=0464e292fc';
import { label, otsu, cleanMask } from './labels.js?v=069e3be880';
import { readTiff } from './tiff.js?v=bbf7f2ae5c';
import { getPlane, SOFTWARE, StudioError } from './stack.js?v=d332d25910';
import { toCsv } from './export.js?v=4455f3011c';
import { FACTORS, summariseSweep } from './foci-sensitivity.js?v=5b259d05ad';

const SPOT_COLUMNS = ['id', 'source', 'x', 'y', 'z', 'x_um', 'y_um', 'z_um', 'peak_x', 'peak_y', 'peak_z', 'nucleus_id', 'assignment', 'radial_position', 'volume_voxels', 'volume_um3', 'scale_diameter_px', 'area_px', 'area_um2', 'equivalent_diameter_px', 'equivalent_diameter_um', 'mean_intensity', 'max_intensity', 'integrated_intensity', 'integrated_intensity_bg_corrected', 'local_background', 'signal_to_noise', 'eccentricity', 'response'];
const NUCLEUS_COLUMNS = ['nucleus_id', 'centroid_x', 'centroid_y', 'nucleus_area_px', 'nucleus_area_um2', 'spot_count', 'spots_per_100_px2', 'spots_per_um2', 'mean_spot_intensity', 'total_spot_integrated_intensity_bg_corrected', 'mean_spot_radial_position'];

const html = String.raw;

export function mount(studio, root) {
  const st = { result: null, nuclei: null, nucleiSource: null, edits: [], editing: false, stale: false, showSpots: true, showNuclei: true };
  const q = sel => root.querySelector(sel);

  root.innerHTML = html`
    <p class="ws-muted">Finds bright spots such as DNA damage foci, smFISH spots or endocytic puncta. Detection runs in 2-D on the plane shown in the viewer, or in 3-D across the whole Z-stack with the Laplacian of Gaussian method.</p>
    <div id="fociEmpty" class="st-note">Open an image first.</div>
    <div id="fociBody" hidden>
      <div class="st-ops">
        <div class="st-op">
          <h3>Detection</h3>
          <div class="st-row">
            <label>Channel <select id="fociChannel"></select></label>
            <label>Method <select id="fociMethod">${Object.entries(FOCI_METHODS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
          </div>
          <p class="ws-muted" id="fociHelp"></p>
          <p class="st-note" id="fociChannelWarn" hidden></p>
          <div class="st-row">
            <label title="Typical spot diameter in pixels. Sets the filter scale.">Spot diameter (px) <input id="fociDiam" type="number" min="1" max="40" step="0.5" value="3.5"></label>
            <label title="Threshold in robust noise units of the filter response. Lower finds more and dimmer spots.">Sensitivity <input id="fociSens" type="number" min="1" max="30" step="0.5" value="5"></label>
            <label title="Two spots closer than this are counted once. Empty means half the diameter.">Min distance (px) <input id="fociDist" type="number" min="1" max="40" step="1" placeholder="auto"></label>
          </div>
          <div class="st-row" id="fociSplitRow" hidden>
            <label><input type="checkbox" id="fociSplit"> Split touching objects (watershed)</label>
          </div>
          <div class="st-row" id="fociBlobRow" hidden>
            <label>Smallest diameter (px) <input id="fociDmin" type="number" min="1" max="40" step="0.5" value="2"></label>
            <label>Largest diameter (px) <input id="fociDmax" type="number" min="1" max="80" step="0.5" value="8"></label>
          </div>
          <div class="st-row" id="foci3dRow" hidden>
            <label><input type="checkbox" id="foci3d"> Detect in 3-D across all Z planes</label>
            <label>Spot depth (Z planes) <input id="fociDz" type="number" min="1" max="40" step="0.5" value="3"></label>
          </div>
          <div class="st-row">
            <label>Min area (px) <input id="fociMinA" type="number" min="1" step="1" value="1"></label>
            <label>Max area (px) <input id="fociMaxA" type="number" min="1" step="1" placeholder="none"></label>
            <button class="ws-btn small" type="button" id="fociRun">Detect spots on this plane</button>
          </div>
          <p class="ws-muted">The threshold is the median of the filter response plus sensitivity times its robust spread (1.4826 x MAD). Every setting is saved with the results.</p>
        </div>
        <div class="st-op">
          <h3>Nuclei for per-cell counts</h3>
          <div class="st-row">
            <label>Source <select id="nucSource">
              <option value="none">No nuclei, count over the whole image</option>
              <option value="morph" disabled>Objects from Segmentation</option>
              <option value="threshold">Simple threshold of a nuclear channel</option>
              <option value="file">Load a label or mask TIFF (for example from the Lab)</option>
            </select></label>
          </div>
          <div class="st-row" id="nucThresholdRow" hidden>
            <label>Nuclear channel <select id="nucChannel"></select></label>
            <label>Min nucleus area (px) <input id="nucMinArea" type="number" min="1" step="10" value="150"></label>
            <button class="ws-btn ghost small" type="button" id="nucMake">Make mask</button>
          </div>
          <p class="st-note" id="nucThresholdNote" hidden>This is an Otsu threshold with holes filled and small objects removed. It is not the trained segmentation model and touching nuclei stay merged. To split touching nuclei, use Segmentation first and choose its objects here.</p>
          <div class="st-row" id="nucFileRow" hidden>
            <label class="ws-btn ghost small st-file">Choose mask TIFF <input id="nucFile" type="file" accept=".tif,.tiff,image/tiff"></label>
          </div>
          <p class="ws-muted" id="nucStatus">No nuclei loaded.</p>
          <div class="st-row">
            <label><input type="checkbox" id="showSpots" checked> Show spots</label>
            <label><input type="checkbox" id="showNuclei" checked> Show nucleus outlines</label>
          </div>
        </div>
      </div>

      <div id="fociResults" hidden>
        <div class="st-row">
          <label>Clicking the image <select id="fociClick">
            <option value="none">does nothing</option>
            <option value="inspect">inspects a spot</option>
            <option value="edit">adds or removes a spot</option>
          </select></label>
          <span class="ws-muted">Every add, remove and reassignment is listed in the results file.</span>
        </div>
        <div class="st-op" id="spotInspector" hidden>
          <h3 id="spotTitle">Spot</h3>
          <dl class="st-meta" id="inspList"></dl>
          <div class="st-row">
            <label>Nucleus <input id="inspNucleus" type="number" min="0" step="1" title="0 means outside any nucleus"></label>
            <button class="ws-btn ghost small" type="button" id="inspAssign">Assign to this nucleus</button>
            <button class="ws-btn ghost small" type="button" id="inspRemove">Remove spot</button>
          </div>
        </div>
        <p class="st-note" id="fociStale" hidden>The image or plane changed after detection. Run detection again before exporting.</p>
        <h3>Summary</h3>
        <dl class="st-meta" id="fociSummary"></dl>
        <p class="ws-muted">A detected spot is a local intensity peak. It is not assumed to be one molecule or one particle.</p>
        <details class="fs" id="fsBox"><summary>How sensitive is the count to the threshold?</summary>
          <p class="ws-muted">Detects again with sensitivity two thirds of yours and one and a half times yours, all other settings unchanged, and compares the foci per nucleus. Counts always move with the threshold; this shows how much, and whether nuclei keep their order.</p>
          <div class="st-row"><button class="ws-btn small" type="button" id="fsRun">Test lower and higher thresholds</button></div>
          <div id="fsOut" hidden>
            <div class="st-table-wrap" tabindex="0" role="region" aria-label="Foci counts at three thresholds"><table class="st-table" id="fsTable"></table></div>
            <p id="fsSay" role="status"></p>
            <p class="ws-fine" id="fsConv"></p>
            <div class="st-row"><button class="ws-btn ghost small" type="button" id="fsCsv">Per-nucleus counts CSV</button><button class="ws-btn ghost small" type="button" id="fsJson">Sensitivity (JSON)</button></div>
          </div>
        </details>
        <div id="nucTableWrap" hidden>
          <h3>Per nucleus</h3>
          <div class="st-table-wrap" tabindex="0" role="region" aria-label="Foci per nucleus"><table class="st-table" id="nucTable"></table></div>
        </div>
        <div class="st-row">
          <button class="ws-btn small" type="button" id="fociCsv">Spots CSV</button>
          <button class="ws-btn ghost small" type="button" id="nucCsv">Per nucleus CSV</button>
          <button class="ws-btn ghost small" type="button" id="fociPng">Annotated PNG</button>
          <button class="ws-btn ghost small" type="button" id="fociJson">Settings and summary (JSON)</button>
        </div>
      </div>
    </div>`;

  // ---------- helpers ----------
  const num = (sel, fallback = null) => { const v = q(sel).value.trim(); return v === '' ? fallback : Number(v); };
  const base = () => (studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '');
  const cal = () => studio.stack?.calibration || null;
  const fmt = v => v == null ? 'n/a' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toPrecision(4)) : String(v);

  function fillChannels() {
    const s = studio.stack;
    for (const id of ['#fociChannel', '#nucChannel']) {
      const sel = q(id), prev = sel.value;
      sel.innerHTML = s.channels.map((ch, c) => `<option value="${c}">${c + 1}. ${escapeHtml(ch.name || `Channel ${c + 1}`)}</option>`).join('');
      if (prev && +prev < s.sizeC) sel.value = prev;
    }
    if (!q('#nucChannel').dataset.touched && s.sizeC > 1) {
      // Nuclear stain by name if one is named, otherwise channel 1. Spots go on the first other channel.
      const named = s.channels.findIndex(ch => /dapi|hoechst|nuc|h2b|draq/i.test(ch.name || ''));
      const nucC = named >= 0 ? named : 0;
      q('#nucChannel').value = String(nucC);
      if (!q('#fociChannel').dataset.touched) q('#fociChannel').value = String(nucC === 0 ? 1 : 0);
    }
  }

  // Detection on a nuclear stain finds chromatin texture, not foci. Say so before and after a run.
  function channelWarning() {
    const s = studio.stack; if (!s) return '';
    const c = +q('#fociChannel').value, nucOn = q('#nucSource').value === 'threshold';
    if (s.sizeC === 1) return 'This image has one channel. If it is a nuclear stain such as DAPI or Hoechst, detected spots are chromatin texture, not foci. Open an image that includes the spot channel.';
    if (nucOn && c === +q('#nucChannel').value) return 'Spots are being detected on the same channel used for nuclei. Pick the spot channel (for example smFISH or γH2AX) for detection.';
    return '';
  }
  function showChannelWarning() { const t = channelWarning(); q('#fociChannelWarn').hidden = !t; q('#fociChannelWarn').textContent = t; }

  function plane(c) { return getPlane(studio.stack, { c, z: studio.z, t: studio.t }); }

  function recompute() {
    const r = st.result; if (!r) return;
    r.spots.forEach((s, i) => { s.id = i + 1; });
    const c = cal();
    for (const s of r.spots) {
      if (r.is3d) continue; // 3-D measurements carry their own calibrated coordinates
      s.x_um = c?.x ? +(s.x * c.x).toFixed(4) : null;
      s.y_um = c?.x ? +(s.y * (c.y || c.x)).toFixed(4) : null;
    }
    const w = studio.stack.width, h = studio.stack.height;
    assign(r.spots, st.nuclei?.labels || null, w);
    r.nucleusRows = st.nuclei ? perNucleus(r.spots, st.nuclei.labels, w, h, c) : [];
    r.summary = summarize(r.spots, r.nucleusRows, w, h, c);
    renderResults();
    studio.redraw();
  }

  function renderResults() {
    const r = st.result;
    q('#fociResults').hidden = !r;
    if (!r) return;
    const s = r.summary, rows = [
      ['Spots', s.total_spots],
      ['Added by hand', r.spots.filter(x => x.source === 'manual').length],
      ['Removed by hand', st.edits.filter(e => e.action === 'remove').length],
      ['Nuclei', s.nuclei ?? 'none loaded'],
      ['Spots inside nuclei', s.spots_in_nuclei ?? 'n/a'],
      ['Spots per nucleus, median (IQR)', s.spots_per_nucleus ? `${fmt(s.spots_per_nucleus.median)} (${fmt(s.spots_per_nucleus.p25)} to ${fmt(s.spots_per_nucleus.p75)})` : 'n/a'],
      ['Spot area px, median', s.spot_area_px ? fmt(s.spot_area_px.median) : 'n/a'],
      ['Nearest neighbour px, median', s.nearest_neighbour_distance_px ? fmt(s.nearest_neighbour_distance_px.median) : 'n/a'],
      ['Density', s.image_density_per_um2 != null ? `${fmt(s.image_density_per_um2)} per µm²` : `${fmt(s.image_density_per_100_px2)} per 100 px²`],
      ['Plane', r.is3d ? `channel ${r.channel + 1}, all ${studio.stack.sizeZ} Z planes (3-D), T ${r.t + 1}` : `channel ${r.channel + 1}, Z ${r.z + 1}, T ${r.t + 1}`],
      ['Reassigned by hand', r.spots.filter(x => x.assignment === 'manual').length],
      ['Mean radial position', (() => { const v = r.spots.filter(x => x.radial_position != null); return v.length ? fmt(v.reduce((a, x) => a + x.radial_position, 0) / v.length) : 'n/a'; })()],
      ['Run time', `${r.ms.toFixed(0)} ms`],
    ];
    q('#fociSummary').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(String(v))}</dd>`).join('');
    q('#nucTableWrap').hidden = !r.nucleusRows.length;
    if (r.nucleusRows.length) {
      const show = r.nucleusRows.slice(0, 200);
      q('#nucTable').innerHTML = `<thead><tr><th>Nucleus</th><th>Area px</th><th>Spots</th><th>Mean spot intensity</th></tr></thead><tbody>${show.map(n => `<tr><td>${n.nucleus_id}</td><td>${n.nucleus_area_px}</td><td>${n.spot_count}</td><td>${fmt(n.mean_spot_intensity)}</td></tr>`).join('')}</tbody>${r.nucleusRows.length > 200 ? `<caption>First 200 of ${r.nucleusRows.length} nuclei. The CSV has all of them.</caption>` : ''}`;
    }
    q('#fociStale').hidden = !st.stale;
  }

  // ---------- detection ----------
  const options = () => ({ method: q('#fociMethod').value, diameter: num('#fociDiam', 3.5), sensitivity: num('#fociSens', 5), minDistance: num('#fociDist'), minArea: num('#fociMinA', 1), maxArea: num('#fociMaxA', Infinity), calibration: cal(),
    split: q('#fociSplit').checked, minDiameter: num('#fociDmin', 2), maxDiameter: num('#fociDmax', 8) });

  async function run() {
    const s = studio.stack; if (!s) return;
    const c = +q('#fociChannel').value;
    const opts = options();
    q('#fsOut').hidden = true; sweep = null; // a new detection makes the old threshold test out of date
    const is3d = use3d();
    if (!(opts.diameter > 0) || !(opts.sensitivity > 0)) { studio.message('Spot diameter and sensitivity must be positive numbers.', 'error'); return; }
    const t0 = performance.now();
    // Runs in a Web Worker with a Cancel button. null means cancelled or failed, and the status line says which.
    const out = is3d
      ? await studio.task('Detecting spots in 3-D…', 'detect3d', [Array.from({ length: s.sizeZ }, (_, z) => getPlane(s, { c, z, t: studio.t })), s.width, s.height, { diameter: opts.diameter, zDiameter: num('#fociDz', 3), sensitivity: opts.sensitivity, minDistance: opts.minDistance, calibration: opts.calibration }])
      : await studio.task('Detecting spots…', 'detect', [plane(c), s.width, s.height, opts]);
    if (!out) return;
    {
      try {
        const ms = performance.now() - t0;
        out.spots.forEach(sp => { sp.source = 'detected'; });
        st.result = { ...out, is3d, channel: c, channel_name: s.channels[c].name, z: studio.z, t: studio.t, ms, stackId: s, detectedAt: new Date().toISOString() };
        st.selected = null; showInspector();
        st.edits = []; st.stale = false;
        recompute();
        const warn = [...(out.warnings || []), channelWarning()].filter(Boolean).join(' ');
        studio.message(`Found ${out.spots.length} spots in ${ms.toFixed(0)} ms. ${warn || 'Review them on the image, then export.'}`, warn ? 'warn' : '');
        root.closest('section')?.scrollIntoView({ block: 'nearest' });
      } catch (e) {
        studio.message(`Detection failed: ${e.message}`, 'error');
      }
    }
  }

  // ---------- threshold sensitivity ----------
  let sweep = null;
  async function sweepRun() {
    const s = studio.stack, r = st.result;
    if (!s || !r || st.stale) { studio.message('Detect spots on this plane first.', 'error'); return null; }
    if (r.is3d) { studio.message('The threshold test works on one plane for now. Untick 3-D, detect, then test.', 'error'); return null; }
    const opts = options(), plane = getPlane(s, { c: r.channel, z: r.z, t: r.t }), levels = [];
    for (const f of FACTORS) {
      const o = { ...opts, sensitivity: opts.sensitivity * f };
      const out = await studio.task(`Detecting at sensitivity ${+o.sensitivity.toPrecision(3)}…`, 'detect', [plane, s.width, s.height, o]);
      if (!out) return null;
      levels.push({ sensitivity: +o.sensitivity.toPrecision(4), spots: out.spots });
    }
    sweep = { ...summariseSweep(levels, st.nuclei?.labels || null, s.width, s.height, cal()), settings: { ...opts, calibration: undefined }, channel: r.channel, channel_name: s.channels[r.channel].name, z: r.z, t: r.t };
    const L = sweep.levels, n = v => (v == null ? 'n/a' : fmt(v));
    q('#fsTable').innerHTML = `<thead><tr><th>Threshold</th><th>Sensitivity</th><th>Spots</th><th>Foci per nucleus, mean</th><th>median</th><th>Nuclei with foci</th></tr></thead><tbody>${L.map((l, i) => `<tr${i === 1 ? ' class="is-chosen"' : ''}><td>${['Lower', 'Yours', 'Higher'][i]}</td><td>${l.sensitivity}</td><td>${l.spots}</td><td>${n(l.foci_per_nucleus_mean)}</td><td>${n(l.foci_per_nucleus_median)}</td><td>${l.nuclei_with_foci_percent == null ? 'n/a' : `${fmt(l.nuclei_with_foci_percent)}%`}</td></tr>`).join('')}</tbody>`;
    q('#fsSay').textContent = `${sweep.verdict === 'unknown' ? '' : `Sensitivity index ${fmt(sweep.sensitivity_index)}: ${sweep.verdict}. `}${sweep.message}${st.nuclei ? '' : ' Load nuclei to compare counts per nucleus; without them the index uses the total spots.'} Spots added or removed by hand are not included.`;
    q('#fsSay').className = sweep.verdict === 'sensitive' ? 'st-warn' : '';
    q('#fsConv').textContent = `The index is (lower − higher) / yours, in foci per nucleus. Labels: ${sweep.convention}`;
    q('#fsOut').hidden = false;
    studio.message(`Threshold test: ${sweep.verdict}.`, sweep.verdict === 'sensitive' ? 'warn' : '');
    return sweep;
  }
  q('#fsRun').addEventListener('click', sweepRun);
  q('#fsCsv').addEventListener('click', () => {
    if (!sweep) return; const [lo, mid, hi] = sweep.counts;
    const rows = Object.keys(mid).map(id => ({ nucleus_id: +id, [`foci_at_${sweep.levels[0].sensitivity}`]: lo[id] ?? 0, [`foci_at_${sweep.levels[1].sensitivity}`]: mid[id], [`foci_at_${sweep.levels[2].sensitivity}`]: hi[id] ?? 0 }));
    studio.download(`${(studio.stack.source?.name || 'image').replace(/\.[^.]+$/, '')}_foci_threshold_test.csv`, toCsv(rows, Object.keys(rows[0] || { nucleus_id: 0 })), 'text/csv');
  });
  q('#fsJson').addEventListener('click', () => {
    if (!sweep) return; const s = studio.stack; const { counts, ...rest } = sweep;
    studio.download(`${(s.source?.name || 'image').replace(/\.[^.]+$/, '')}_foci_threshold_test.json`, JSON.stringify({ software: SOFTWARE, kind: 'Foci threshold sensitivity', created: new Date().toISOString(),
      image: { name: s.source?.name, sha256: s.source?.sha256 || null }, ...rest }, null, 2) + '\n', 'application/json');
  });

  // For the assistant (Studio 2.0): the same controls, then the same run.
  studio.fociTool = {
    thresholdTest: sweepRun,
    get result() { return st.result && !st.stale ? st.result : null; },
    async run({ channel = null, diameter = null, sensitivity = null } = {}) {
      if (channel != null) { q('#fociChannel').value = String(channel); q('#fociChannel').dataset.touched = '1'; }
      if (diameter != null) q('#fociDiam').value = String(diameter);
      if (sensitivity != null) q('#fociSens').value = String(sensitivity);
      if (studio.objects) { q('#nucSource').value = 'morph'; useMorphObjects(); }
      showChannelWarning();
      const before = st.result; await run();
      return st.result !== before ? st.result : null;
    },
  };

  // ---------- nuclei ----------
  function setNuclei(labels, count, source) {
    st.nuclei = labels ? { labels, count } : null;
    st.nucleiSource = source;
    q('#nucStatus').textContent = labels ? `${count} nuclei from ${source}.` : 'No nuclei loaded.';
    // Spots found on another image are never matched to these nuclei.
    if (st.result && st.result.stackId === studio.stack) recompute(); else studio.redraw();
  }

  // Objects segmented in the Morphology step, kept in step when they are edited there.
  function useMorphObjects() {
    const o = studio.objects, s = studio.stack;
    if (!o || o.width !== s.width || o.height !== s.height) { setNuclei(null, 0, null); q('#nucStatus').textContent = 'Outline the nuclei in Segmentation first.'; return; }
    setNuclei(o.labels, o.count, `Segmentation, by ${o.source}`);
    const open = s.source?.name;
    if (o.image && open && o.image !== open) q('#nucStatus').textContent += ` They were outlined on ${o.image}, not on this file. Use them only if both files show the same field of view.`;
  }
  const objectsChanged = o => {
    const opt = q('#nucSource option[value=morph]');
    opt.disabled = !o;
    opt.textContent = o ? `Objects from Segmentation (${o.count})` : 'Objects from Segmentation';
    if (q('#nucSource').value === 'morph') useMorphObjects();
    else if (o && q('#nucSource').value === 'none' && !st.nuclei) { q('#nucSource').value = 'morph'; useMorphObjects(); }
  };
  studio.onObjects(objectsChanged);

  function makeThresholdMask() {
    const s = studio.stack, c = +q('#nucChannel').value, p = plane(c);
    const t = otsu(p), mask = new Uint8Array(p.length);
    for (let i = 0; i < p.length; i++) mask[i] = p[i] > t ? 1 : 0;
    const { labels, count } = label(mask, s.width, s.height);
    const minArea = Math.max(1, num('#nucMinArea', 150));
    const clean = cleanMask(labels, s.width, s.height, count, minArea);
    setNuclei(clean.labels, clean.count, `a simple Otsu threshold of channel ${c + 1} (threshold ${fmt(t)}, min area ${minArea} px)`);
  }

  async function loadMaskFile(file) {
    const s = studio.stack;
    try {
      const UTIF = window.UTIF;
      const m = await readTiff(await file.arrayBuffer(), { UTIF, name: file.name });
      if (m.width !== s.width || m.height !== s.height) throw new StudioError(`The mask is ${m.width} × ${m.height} but the image is ${s.width} × ${s.height}.`, 'Load the mask made from this image, before any crop.');
      const p = getPlane(m, { c: 0, z: 0, t: 0 });
      const values = new Set(); for (let i = 0; i < p.length && values.size < 3; i++) values.add(p[i]);
      let labels, count;
      if (values.size <= 2) {
        const mask = new Uint8Array(p.length); for (let i = 0; i < p.length; i++) mask[i] = p[i] > 0 ? 1 : 0;
        ({ labels, count } = label(mask, s.width, s.height));
      } else {
        labels = new Int32Array(p.length); const ids = new Set();
        for (let i = 0; i < p.length; i++) { const v = Math.round(p[i]); if (v > 0) { labels[i] = v; ids.add(v); } }
        count = ids.size;
      }
      setNuclei(labels, count, `${file.name}${values.size <= 2 ? ' (binary mask, split into connected objects)' : ' (label image)'}`);
    } catch (e) {
      studio.message(e instanceof StudioError ? `${e.message}${e.advice ? ' ' + e.advice : ''}` : `The mask could not be read: ${e.message}`, 'error');
    }
  }

  // ---------- manual review ----------
  function nearestSpot(x, y) {
    const r = st.result, reach = Math.max(2, (r.parameters.diameter_px || 3));
    let best = -1, bestD = Infinity;
    r.spots.forEach((s, i) => {
      if (r.is3d && Math.abs(s.z - studio.z) > 1.5) return; // only spots drawn on this plane
      const d = Math.hypot(s.x - x, s.y - y); if (d < bestD) { bestD = d; best = i; }
    });
    return bestD <= reach ? best : -1;
  }

  function removeSpot(i) {
    const [gone] = st.result.spots.splice(i, 1);
    st.edits.push({ action: 'remove', x: gone.x, y: gone.y, ...(gone.z != null ? { z: gone.z } : {}), source: gone.source, at: new Date().toISOString() });
    if (st.selected === gone) { st.selected = null; showInspector(); }
  }

  function onCanvasClick(ev) {
    const mode = q('#fociClick').value;
    if (mode === 'none' || studio.clickOwner !== 'foci' || !st.result || !studio.stack) return;
    const { x, y } = studio.canvasToImage(ev), r = st.result, hit = nearestSpot(x, y);
    if (mode === 'inspect') { st.selected = hit >= 0 ? r.spots[hit] : null; showInspector(); studio.redraw(); return; }
    if (hit >= 0) removeSpot(hit);
    else {
      const s = studio.stack;
      const m = r.is3d
        ? measureSpot3d(Array.from({ length: s.sizeZ }, (_, z) => getPlane(s, { c: r.channel, z, t: r.t })), s.width, s.height, x, y, studio.z, r.parameters.sigma_xy_px, r.parameters.sigma_z_planes, cal())
        : measureSpot(plane(r.channel), s.width, s.height, x, y, r.parameters.sigma_px, cal());
      r.spots.push({ ...m, response: null, source: 'manual' });
      st.edits.push({ action: 'add', x: m.x, y: m.y, ...(m.z != null ? { z: m.z } : {}), at: new Date().toISOString() });
    }
    recompute();
  }

  const INSPECT_FIELDS = [['id', 'Spot'], ['source', 'Source'], ['x', 'x (px)'], ['y', 'y (px)'], ['z', 'z (plane)'], ['nucleus_id', 'Nucleus'], ['assignment', 'Assignment'], ['radial_position', 'Radial position'], ['area_px', 'Area (px)'], ['volume_voxels', 'Volume (voxels)'], ['scale_diameter_px', 'Estimated diameter (px)'], ['mean_intensity', 'Mean intensity'], ['max_intensity', 'Max intensity'], ['integrated_intensity_bg_corrected', 'Integrated, background corrected'], ['local_background', 'Local background'], ['signal_to_noise', 'Signal to noise'], ['eccentricity', 'Eccentricity']];
  function showInspector() {
    const sp = st.selected, box = q('#spotInspector');
    box.hidden = !sp;
    if (!sp) return;
    q('#spotTitle').textContent = `Spot ${sp.id}`;
    q('#inspList').innerHTML = INSPECT_FIELDS.filter(([k]) => sp[k] != null).map(([k, l]) => `<dt>${l}</dt><dd>${escapeHtml(fmt(sp[k]))}</dd>`).join('');
    q('#inspNucleus').value = sp.nucleus_id ?? 0;
    q('#inspAssign').disabled = !st.nuclei;
  }

  // ---------- overlay ----------
  studio.overlay = ctx => {
    const s = studio.stack; if (!s) return;
    const lw = Math.max(1, s.width / 500);
    // Objects from Segmentation are drawn by that step, in their own colours.
    if (st.showNuclei && st.nuclei && q('#nucSource').value !== 'morph') {
      const { labels } = st.nuclei, w = s.width, h = s.height;
      const img = ctx.createImageData(w, h), d = img.data;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, l = labels[i]; if (!l) continue;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || labels[i - 1] !== l || labels[i + 1] !== l || labels[i - w] !== l || labels[i + w] !== l) {
          d[i * 4] = 255; d[i * 4 + 1] = 210; d[i * 4 + 2] = 61; d[i * 4 + 3] = 230;
        }
      }
      const tmp = new OffscreenCanvas(w, h); tmp.getContext('2d').putImageData(img, 0, 0); ctx.drawImage(tmp, 0, 0);
    }
    const r = st.result;
    if (st.showSpots && r && r.stackId === s && studio.t === r.t && (r.is3d || studio.z === r.z)) {
      const rad = Math.max(2.5, r.parameters.diameter_px * 0.9);
      ctx.save(); ctx.lineWidth = lw;
      for (const sp of r.spots) {
        // In 3-D, a solid ring marks a spot centred on this plane and a dashed ring one centred on a neighbour.
        const dz = r.is3d ? Math.abs(sp.z - studio.z) : 0;
        if (dz > 1.5) continue;
        ctx.setLineDash(dz > 0.5 ? [3 * lw, 2 * lw] : []);
        ctx.strokeStyle = sp === st.selected ? '#ffffff' : sp.source === 'manual' ? '#3df2ff' : '#ff3df5';
        ctx.lineWidth = sp === st.selected ? 2 * lw : lw;
        ctx.beginPath(); ctx.arc(sp.x + 0.5, sp.y + 0.5, sp.scale_diameter_px ? Math.max(2.5, sp.scale_diameter_px * 0.9) : rad, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
  };

  // ---------- exports ----------
  function guard() {
    if (!st.result) return false;
    if (st.stale) { studio.message('The image or plane changed after detection. Run detection again before exporting.', 'error'); return false; }
    return true;
  }
  function resultsJson() {
    const r = st.result, s = studio.stack;
    return JSON.stringify({
      software: SOFTWARE, kind: 'foci_detection', created: new Date().toISOString(),
      image: { name: s.source?.name, sha256: s.source?.sha256, width: s.width, height: s.height, dtype: s.dtype, calibration: s.calibration, processing_steps: s.history.map(h => h.operation) },
      plane: r.is3d ? { channel: r.channel, channel_name: r.channel_name, z: 'all', t: r.t } : { channel: r.channel, channel_name: r.channel_name, z: r.z, t: r.t },
      parameters: r.parameters, detected_at: r.detectedAt, run_time_ms: +r.ms.toFixed(1),
      nuclei_source: st.nucleiSource, manual_edits: st.edits, summary: r.summary,
      limitations: [r.is3d ? '3-D detection. Nuclei are a 2-D mask applied at each spot x and y.' : '2-D detection on one plane.', 'A spot is a local intensity peak, not a molecule count.', st.nucleiSource && /Otsu/.test(st.nucleiSource) ? 'Nuclei come from a simple threshold, not the trained model. Touching nuclei stay merged.' : null].filter(Boolean),
    }, null, 2) + '\n';
  }
  q('#fociCsv').addEventListener('click', () => guard() && studio.download(`${base()}_c${st.result.channel + 1}_z${st.result.z + 1}_spots.csv`, toCsv(st.result.spots, SPOT_COLUMNS), 'text/csv'));
  q('#nucCsv').addEventListener('click', () => {
    if (!guard()) return;
    if (!st.result.nucleusRows.length) { studio.message('Load or make nuclei first to get per nucleus counts.', 'error'); return; }
    studio.download(`${base()}_c${st.result.channel + 1}_z${st.result.z + 1}_nuclei.csv`, toCsv(st.result.nucleusRows, NUCLEUS_COLUMNS), 'text/csv');
  });
  q('#fociJson').addEventListener('click', () => guard() && studio.download(`${base()}_foci_results.json`, resultsJson(), 'application/json'));
  q('#fociPng').addEventListener('click', () => {
    if (!guard()) return;
    const src = studio.canvas(), out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    const ctx = out.getContext('2d'); ctx.drawImage(src, 0, 0); studio.overlay(ctx);
    out.toBlob(b => studio.download(`${base()}_foci_annotated.png`, b, 'image/png'), 'image/png');
  });

  // ---------- wiring ----------
  const use3d = () => q('#foci3d').checked && !q('#foci3dRow').hidden;
  const help = () => {
    const m = q('#fociMethod').value;
    q('#fociHelp').textContent = FOCI_METHODS[m].help;
    q('#fociSplitRow').hidden = !(m === 'threshold' || m === 'adaptive');
    q('#fociBlobRow').hidden = m !== 'blob';
    q('#foci3dRow').hidden = !(studio.stack && studio.stack.sizeZ > 1 && m === 'log');
  };
  q('#fociMethod').addEventListener('change', help); help();
  q('#fociChannel').addEventListener('change', e => { e.target.dataset.touched = '1'; showChannelWarning(); });
  q('#nucChannel').addEventListener('change', e => { e.target.dataset.touched = '1'; showChannelWarning(); });
  q('#fociRun').addEventListener('click', run);
  q('#nucSource').addEventListener('change', e => {
    const v = e.target.value;
    q('#nucThresholdRow').hidden = q('#nucThresholdNote').hidden = v !== 'threshold';
    q('#nucFileRow').hidden = v !== 'file';
    if (v === 'none') setNuclei(null, 0, null);
    if (v === 'morph') useMorphObjects();
    showChannelWarning();
  });
  q('#nucMake').addEventListener('click', makeThresholdMask);
  q('#nucFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) loadMaskFile(f); e.target.value = ''; });
  q('#showSpots').addEventListener('change', e => { st.showSpots = e.target.checked; studio.redraw(); });
  q('#showNuclei').addEventListener('change', e => { st.showNuclei = e.target.checked; studio.redraw(); });
  document.addEventListener('studio-click-owner', e => { if (e.detail !== 'foci' && q('#fociClick').value !== 'none') { q('#fociClick').value = 'none'; st.selected = null; showInspector(); studio.redraw(); } });
  q('#fociClick').addEventListener('change', e => {
    studio.claimClick(e.target.value === 'none' ? null : 'foci');
    if (e.target.value !== 'inspect') { st.selected = null; showInspector(); studio.redraw(); }
  });
  q('#inspAssign').addEventListener('click', () => {
    const sp = st.selected; if (!sp) return;
    const id = Math.max(0, Math.round(num('#inspNucleus', 0)));
    if (id && !st.result.nucleusRows.some(n => n.nucleus_id === id)) { studio.message(`There is no nucleus ${id}. Nucleus numbers are in the per nucleus table.`, 'error'); return; }
    st.edits.push({ action: 'reassign', spot_x: sp.x, spot_y: sp.y, from_nucleus: sp.nucleus_id ?? null, to_nucleus: id || null, at: new Date().toISOString() });
    sp.nucleus_id = id || null; sp.assignment = 'manual';
    recompute(); showInspector();
  });
  q('#inspRemove').addEventListener('click', () => { const i = st.result.spots.indexOf(st.selected); if (i >= 0) { removeSpot(i); recompute(); } });
  studio.canvas().addEventListener('click', onCanvasClick);

  let lastStack = null;
  studio.onChange(stack => {
    q('#fociEmpty').hidden = !!stack; q('#fociBody').hidden = !stack;
    if (!stack) return;
    if (stack !== lastStack) {
      const sizeChanged = !lastStack || lastStack.width !== stack.width || lastStack.height !== stack.height;
      fillChannels();
      showChannelWarning();
      help();
      if (sizeChanged && st.nuclei) { q('#nucSource').value = 'none'; q('#nucThresholdRow').hidden = q('#nucThresholdNote').hidden = q('#nucFileRow').hidden = true; setNuclei(null, 0, null); }
      lastStack = stack;
    }
    if (st.result) {
      st.stale = st.result.stackId !== stack || st.result.t !== studio.t || (!st.result.is3d && st.result.z !== studio.z);
      renderResults();
    }
  });
  if (studio.stack) { q('#fociEmpty').hidden = true; q('#fociBody').hidden = false; fillChannels(); showChannelWarning(); lastStack = studio.stack; }
  // This panel may load after nuclei were outlined (slow devices). Pick those up last, once the
  // image is recorded, so the first-image handling above cannot clear them again.
  if (studio.objects) objectsChanged(studio.objects);
}

function escapeHtml(s) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
