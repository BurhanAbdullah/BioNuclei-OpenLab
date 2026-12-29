// Morphology panel for Image Studio: segment objects with a classical method,
// the trained BioNuclei model (opt-in upload) or a loaded label image, measure
// their shape, correct them by hand and export the results.

import { paintLine, fillAt } from './paint.js?v=8e370e8593';
import { MODELS, checkServer, runServerModel } from './models.js?v=732e465bbe';
import { addRing } from './cells.js?v=501414d7c7';
import { removeBorder, segmentClassical, segment3d, measureObjects, measureObjects3d, deleteObject, mergeObjects, splitObject, relabel, SHAPE_DEFINITIONS } from './morphology.js?v=ad3f06b0dc';
import { label } from './labels.js?v=069e3be880';
import { readTiff } from './tiff.js?v=bbf7f2ae5c';
import { getPlane, makeStack, SOFTWARE, StudioError, plural } from './stack.js?v=d332d25910';
import { toCsv, writeTiff } from './export.js?v=4455f3011c';
import { parseFilter, sortRows, toCsv as rowsToCsv } from './results-table.js?v=776b9b9720';
import { mountReview } from './review-ui.js?v=285082ad03';

const html = String.raw;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function mount(studio, root) {
  const st = { sortKey: null, sortDir: 'asc', filter: '', hidden: new Set(['perimeter_px', 'equivalent_diameter_px', 'major_axis_length_px', 'minor_axis_length_px', 'orientation_deg', 'centroid_x', 'centroid_y']), shownRows: [], labels: null, count: 0, rows: [], is3d: false, params: null, source: null, edits: [], selected: null, merging: false, stale: false, at: null, server: null, showOutlines: true, showIds: false, filled: false, opacity: 1, tool: null, brush: 10, active: 1, undo: [], hover: null };
  const q = sel => root.querySelector(sel);
  const opts = [...MODELS, { id: 'file', name: 'Load a label image (TIFF)', available: true, kind: 'your own segmentation', runs: 'In this browser', note: 'A label image (each object a different number) or a binary mask of the same width and height, for example segmentation_mask.tif from the Lab or a mask from Cellpose, StarDist or ImageJ.' }];

  root.innerHTML = html`
    <p class="ws-muted">Outlines each nucleus or cell and measures its size and shape. Pick how to segment, check the outlines on the image, correct them, then export. The objects also become the nuclei for per-nucleus foci counts.</p>
    <div id="morphEmpty" class="st-note">Open an image first.</div>
    <div id="morphBody" hidden>
      <div class="st-ops">
        <div class="st-op">
          <h3>Segmentation</h3>
          <div class="st-row">
            <label>Method <select id="morphModel">${opts.map(m => `<option value="${m.id}" ${m.available === false ? 'disabled' : ''}>${esc(m.name)}${m.available === false ? ' (not available)' : ''}</option>`).join('')}</select></label>
            <label>Channel <select id="morphChannel"></select></label>
          </div>
          <p class="ws-muted" id="morphNote"></p>
          <details class="st-details" id="ringBox"><summary>Also measure the cell around each nucleus</summary><p class="ws-muted">A ring just outside the nucleus stands in for the cytoplasm. The table gets its mean in every channel, and nucleus divided by ring.</p><div class="st-row"><label><input type="checkbox" id="ringOn"> Measure the ring</label><label>Ring width (px) <input id="ringWidth" type="number" min="1" max="60" value="5"></label><label>Gap to the nucleus (px) <input id="ringGap" type="number" min="0" max="20" value="1"></label></div></details>
          <div id="morphClassical">
            <div class="st-row">
              <label title="Gaussian blur before the threshold">Smoothing (px) <input id="morphSmooth" type="number" min="0" max="10" step="0.5" value="1"></label>
              <label>Min area (px) <input id="morphMinArea" type="number" min="1" step="10" value="80"></label>
            </div>
            <div class="st-row">
              <label><input type="checkbox" id="morphSplit" checked> Split touching objects</label>
              <label title="Smallest distance between two object centres that are split apart">Min centre distance (px) <input id="morphSeed" type="number" min="1" max="200" step="1" value="8"></label>
              <label><input type="checkbox" id="morphBorder"> Drop objects touching the edge</label>
            </div>
            <div class="st-row">
              <label title="How the image is split into nuclei and background. Each follows scikit-image">Threshold <select id="morphThr">
                <optgroup label="One value for the image"><option value="otsu" selected>Otsu</option><option value="li">Li</option><option value="triangle">Triangle</option><option value="yen">Yen</option><option value="mean">Mean</option><option value="isodata">IsoData</option><option value="minimum">Minimum</option></optgroup>
                <optgroup label="Local, for uneven background"><option value="local:gaussian">Local Gaussian</option><option value="local:mean">Local mean</option><option value="local:sauvola">Sauvola</option><option value="local:niblack">Niblack</option></optgroup>
              </select></label>
              <label title="How touching nuclei are separated, when splitting is on">Split by <select id="morphSplitBy"><option value="distance" selected>Distance (shape)</option><option value="intensity">Intensity (brightness peaks)</option><option value="gradient">Gradient (edges)</option></select></label>
              <span id="morphLocalRow" hidden><label title="Odd number of pixels; a little larger than a nucleus">Block (px) <input id="morphBlock" type="number" min="3" step="2" value="51"></label><label title="Leave empty for the tested defaults. Local Gaussian and mean: how many times the image noise the threshold sits above the local mean (default 1 and 2). Sauvola and Niblack: their k (default 0.05 and -1)">Strength <input id="morphOffset" type="number" step="any" placeholder="auto"></label></span>
            </div>
            <div class="st-row">
              <label title="Grow each outlined nucleus into the area of its cell">Cell territories <select id="morphTerr"><option value="voronoi">Voronoi, from nucleus centres</option><option value="nearest">Nearest nucleus edge</option></select></label>
              <label title="Pixels farther than this from a nucleus stay background">Up to (px) <input id="morphTerrDist" type="number" min="1" step="1" value="30"></label>
              <button class="ws-btn ghost small" type="button" id="morphTerrRun" disabled title="Outline nuclei first">Grow into territories</button>
            </div>
            <div class="st-row" id="morph3dRow" hidden>
              <label><input type="checkbox" id="morph3d"> Segment in 3-D across all Z planes</label>
              <label>Min volume (voxels) <input id="morphMinVol" type="number" min="1" step="50" value="200"></label>
            </div>
          </div>
          <div id="morphNet" hidden><div class="st-row"><label title="The network knows nuclei of about 10 to 60 pixels across. Larger ones are shrunk first">Nuclei are <select id="netShrink"><option value="1">up to 60 px across</option><option value="2">60 to 120 px across</option><option value="4">wider than 120 px</option></select></label><label>Min area (px) <input id="netMin" type="number" min="1" value="20"></label></div></div>
          <div id="morphServer" hidden>
            <p class="ws-muted" id="morphServerStatus">Checking the server.</p>
            <label class="st-consent"><input type="checkbox" id="morphConsent"> Send this one plane to the BioNuclei server for this run. Nothing else leaves this tab. The server deletes the upload after the run and this page deletes the job when it has the result.</label>
          </div>
          <div class="st-row" id="morphFileRow" hidden>
            <label class="ws-btn ghost small st-file">Choose label TIFF <input id="morphFile" type="file" accept=".tif,.tiff,image/tiff"></label>
          </div>
          <div class="st-row"><button class="ws-btn small" type="button" id="morphRun">Segment</button></div>
        </div>
        <div class="st-op" id="morphResults" hidden>
          <h3>Objects</h3>
          <dl class="st-meta" id="morphSummary"></dl>
          <p class="st-note" id="morphStale" hidden>The image or plane changed after segmentation. Segment again before exporting.</p>
          <div class="st-row">
            <label><input type="checkbox" id="morphShowOutlines" checked> Outlines</label>
            <label><input type="checkbox" id="morphShowIds"> Numbers</label>
          </div>
          <div class="st-row" id="morphEditRow">
            <button class="ws-btn ghost small" type="button" id="morphSelect" aria-pressed="false">Select objects by clicking</button>
            <button class="ws-btn ghost small" type="button" id="morphDelete" disabled>Delete</button>
            <button class="ws-btn ghost small" type="button" id="morphMerge" disabled>Merge with next click</button>
            <button class="ws-btn ghost small" type="button" id="morphSplitOne" disabled>Split</button>
          </div>
          <p class="ws-muted" id="morphSelInfo"></p>
          <div id="rvMount"></div>
        </div>
      </div>
      <div id="morphTableWrap" hidden>
        <h3>Measurements</h3>
        <div class="st-tablebar">
          <label class="st-filter"><span class="st-sr">Filter objects</span><input id="morphFilter" type="search" placeholder="Filter: 12, or area > 500 and circularity < 0.8" autocomplete="off" spellcheck="false"></label>
          <details class="st-colpick"><summary>Columns</summary><div id="morphCols"></div></details>
          <span class="ws-muted" id="morphCount" aria-live="polite"></span>
        </div>
        <p class="st-filter-err" id="morphFilterErr" role="alert" hidden></p>
        <div class="st-table-wrap" tabindex="0" role="region" aria-label="Object measurements"><table class="st-table" id="morphTable"></table></div>
        <details class="st-defs"><summary>How each measurement is defined</summary><dl id="morphDefs"></dl></details>
        <div class="st-row">
          <button class="ws-btn small" type="button" id="morphCsv">Objects CSV</button>
          <button class="ws-btn ghost small" type="button" id="morphCsvShown">Shown rows CSV</button>
          <button class="ws-btn ghost small" type="button" id="morphMask">Label image TIFF</button>
          <button class="ws-btn ghost small" type="button" id="morphJson">Settings and edits (JSON)</button>
        </div>
      </div>
    </div>`;

  const num = (sel, d) => { const v = q(sel).value.trim(); return v === '' ? d : Number(v); };
  const fmt = v => v == null ? 'n/a' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toPrecision(4)) : String(v);
  const base = () => (studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '');
  const model = () => q('#morphModel').value;
  q('#morphDefs').innerHTML = Object.entries(SHAPE_DEFINITIONS).map(([k, v]) => `<dt>${k.replace(/_/g, ' ')}</dt><dd>${esc(v)}</dd>`).join('');

  function fillChannels() {
    const s = studio.stack, sel = q('#morphChannel'), prev = sel.value;
    sel.innerHTML = s.channels.map((ch, c) => `<option value="${c}">${c + 1}. ${esc(ch.name || `Channel ${c + 1}`)}</option>`).join('');
    const named = s.channels.findIndex(ch => /dapi|hoechst|nuc|h2b|draq/i.test(ch.name || ''));
    sel.value = prev && +prev < s.sizeC ? prev : String(named >= 0 ? named : 0);
  }

  async function showModel() {
    const m = model(), spec = opts.find(o => o.id === m);
    q('#morphNote').textContent = `${spec.kind[0].toUpperCase()}${spec.kind.slice(1)}. Runs: ${spec.runs}. ${spec.note}`;
    q('#morphClassical').hidden = m !== 'classical'; q('#morphNet').hidden = m !== 'small-net';
    q('#morphServer').hidden = m !== 'bionuclei-unet';
    q('#morphFileRow').hidden = m !== 'file';
    q('#morphRun').hidden = m === 'file';
    q('#morph3dRow').hidden = !(studio.stack && studio.stack.sizeZ > 1);
    if (m === 'bionuclei-unet') {
      q('#morphRun').disabled = true;
      q('#morphServerStatus').textContent = 'Checking whether the trained model is loaded on the server. No image is sent for this check.';
      // The free server sleeps when idle. Say so while it wakes, so the wait does not look like a fault.
      const t0 = Date.now(), wait = setInterval(() => {
        const sec = Math.round((Date.now() - t0) / 1000);
        if (sec >= 3) q('#morphServerStatus').textContent = `Checking the server. It sleeps when idle and is waking up: ${sec} s, usually under a minute. No image is sent for this check.`;
      }, 1000);
      try { st.server = await checkServer(); } finally { clearInterval(wait); }
      q('#morphServerStatus').textContent = st.server.available
        ? `The trained model is loaded on the server. A run usually takes about a minute. Uploads up to ${Math.round(st.server.maxUploadBytes / 2 ** 20)} MiB. Input retention: ${st.server.inputRetention}. Results kept at most ${st.server.retentionHours} h.`
        : `${st.server.reason} Choose another method and then this one to check again, or use the classical method now.`;
      // Another method may have been chosen while the server was waking: leave its button alone.
      if (model() === m) q('#morphRun').disabled = !st.server.available;
    } else q('#morphRun').disabled = false;
  }

  function planeOf(c) { return getPlane(studio.stack, { c, z: studio.z, t: studio.t }); }

  function measure() {
    const s = studio.stack;
    if (st.is3d) {
      st.rows = measureObjects3d(st.labels, st.count, s.width, s.height, s.calibration);
    } else {
      st.rows = measureObjects(st.labels, st.count, s.width, s.height, { planes: s.channels.map((_, c) => planeOf(c)), channelNames: s.channels.map(ch => ch.name), calibration: s.calibration });
      st.ring = q('#ringOn').checked ? addRing(st.rows, st.labels, s.width, s.height, s.channels.map((_, c) => planeOf(c)), s.channels.map(ch => ch.name), { width: Math.max(1, num('#ringWidth', 5)), gap: Math.max(0, num('#ringGap', 1)) }) : null;
      studio.setObjects({ labels: st.labels, count: st.count, width: s.width, height: s.height, source: st.source, image: s.source?.name || null });
    }
    render(); studio.redraw();
  }

  function methodOptions() {
    const thr = q('#morphThr').value, local = thr.startsWith('local:') ? thr.slice(6) : null, raw = q('#morphOffset').value.trim(), k = raw === '' ? null : +raw;
    return { smooth: num('#morphSmooth', 1), minArea: num('#morphMinArea', 80), minDistance: num('#morphSeed', 8), excludeBorder: q('#morphBorder').checked,
      threshold: local ? 'local' : thr, split: q('#morphSplit').checked ? q('#morphSplitBy').value : 'none',
      // Strength left empty: the defaults chosen on training images (segment-methods.js, LOCAL_DEFAULTS).
      local: local ? { method: local, blockSize: Math.max(3, Math.round(num('#morphBlock', 51)) | 1), ...(k == null || !Number.isFinite(k) ? {} : local === 'gaussian' || local === 'mean' ? { noiseK: k } : { k }) } : null };
  }
  studio.segmentationMethodOptions = methodOptions;
  async function territories() {
    const s = studio.stack; if (!s || !st.labels || st.is3d) { studio.message('Outline nuclei in 2-D first.', 'error'); return; }
    const method = q('#morphTerr').value, maxDistance = Math.max(1, num('#morphTerrDist', 30));
    const out = await studio.task('Growing cell territories…', 'cellTerritories', [st.labels, s.width, s.height, { method, maxDistance }]);
    if (!out) return;
    finish({ labels: out.labels, count: out.count, parameters: { ...st.params, ...out.parameters, from: 'nuclei outlined before' } }, `cell territories (${method === 'voronoi' ? 'Voronoi from nucleus centres' : 'nearest nucleus edge'}, up to ${maxDistance} px)`);
  }

  function finish(result, source, is3d = false) {
    const s = studio.stack;
    st.labels = result.labels; st.count = result.count; st.params = result.parameters; st.source = source; st.is3d = is3d;
    st.edits = []; st.selected = null; st.merging = false; st.stale = false; st.undo = []; st.active = st.count + 1;
    st.at = { stack: s, z: studio.z, t: studio.t, channel: +q('#morphChannel').value, when: new Date().toISOString() };
    measure();
    q('#morphTerrRun').disabled = !st.count || is3d; q('#morphTerrRun').title = st.count ? 'Replace the objects with their cell territories' : 'Outline nuclei first';
    studio.message(`${plural(st.count, 'object')} from ${source}.`);
  }

  async function run() {
    const s = studio.stack; if (!s) return;
    const c = +q('#morphChannel').value, m = model();
    if (m === 'bionuclei-unet') {
      if (!q('#morphConsent').checked) { studio.message('Tick the box to agree to send this plane to the server, or choose the classical method, which runs here.', 'error'); return; }
      const bytes = s.width * s.height * (s.dtype === 'uint8' ? 1 : s.dtype === 'uint16' ? 2 : 4);
      if (st.server?.maxUploadBytes && bytes > st.server.maxUploadBytes) { studio.message('This plane is larger than the server accepts. Crop it first.', 'error'); return; }
      q('#morphRun').disabled = true;
      try {
        const out = await runServerModel(planeOf(c), s.width, s.height, { dtype: s.dtype, name: `${base()}_c${c + 1}_z${studio.z + 1}.tif`, UTIF: window.UTIF, onStatus: t => studio.message(t, 'busy') });
        const r = relabel(out.labels);
        finish({ labels: r.labels, count: r.count, parameters: { ...out.parameters, channel: c } }, 'the trained BioNuclei model (server)');
      } catch (e) { studio.message(e.message, 'error'); } finally { q('#morphRun').disabled = false; q('#morphConsent').checked = false; }
      return;
    }
    if (m === 'small-net') {
      const k = +q('#netShrink').value, out = await studio.task('Outlining with the small network…', 'segmentSmall', [planeOf(c), s.width, s.height, { minArea: num('#netMin', 20), shrink: k }]);
      if (out && st.netBorder) { Object.assign(out, removeBorder(out.labels, s.width, s.height)); out.parameters.edge_objects_dropped = true; } st.netBorder = false;
      if (out) finish({ ...out, parameters: { ...out.parameters, channel: c } }, 'the small network in this page (experiment E11)');
      return;
    }
    // Runs in a Web Worker with a Cancel button. null means cancelled or failed, and the status line says which.
    const t0 = performance.now();
    if (q('#morph3d').checked && s.sizeZ > 1) {
      const vol = Array.from({ length: s.sizeZ }, (_, z) => getPlane(s, { c, z, t: studio.t }));
      const out = await studio.task('Segmenting in 3-D…', 'segment3d', [vol, s.width, s.height, { smooth: num('#morphSmooth', 1), minVolume: num('#morphMinVol', 200) }]);
      if (!out) return;
      try { finish({ ...out, parameters: { ...out.parameters, channel: c, seconds: +((performance.now() - t0) / 1000).toFixed(2) } }, 'classical 3-D segmentation (not machine learning)', true); } catch (e) { studio.message(`Segmentation failed: ${e.message}`, 'error'); }
    } else {
      const thr = q('#morphThr').value, by = q('#morphSplitBy').value;
      // Otsu with distance splitting is the original method, kept exactly; anything else uses segment-methods.js.
      const out = thr === 'otsu' && by === 'distance'
        ? await studio.task('Segmenting…', 'segmentClassical', [planeOf(c), s.width, s.height, { smooth: num('#morphSmooth', 1), minArea: num('#morphMinArea', 80), split: q('#morphSplit').checked, minDistance: num('#morphSeed', 8), excludeBorder: q('#morphBorder').checked }])
        : await studio.task('Segmenting…', 'segmentWith', [planeOf(c), s.width, s.height, methodOptions()]);
      if (!out) return;
      try { finish({ ...out, parameters: { ...out.parameters, channel: c, seconds: +((performance.now() - t0) / 1000).toFixed(2) } }, 'classical segmentation (not machine learning)'); } catch (e) { studio.message(`Segmentation failed: ${e.message}`, 'error'); return; }
      if (out.warnings?.length) studio.message(`${plural(out.count, 'object')}. ${out.warnings.join(' ')}`, 'error');
    }
  }

  // Labels made elsewhere (the local runtime in Studio 2.0) go through the same measurement
  // engine, table and exports as every other method.
  studio.loadLabels = (labels, parameters, source) => {
    const s = studio.stack;
    if (!s || labels.length !== s.width * s.height) throw new StudioError('The label image does not match the open image size.');
    const r = relabel(Int32Array.from(labels, v => Math.max(0, Math.round(v))));
    finish({ labels: r.labels, count: r.count, parameters }, source);
    return r.count;
  };

  async function loadFile(file) {
    const s = studio.stack;
    try {
      const m = await readTiff(await file.arrayBuffer(), { UTIF: window.UTIF, name: file.name });
      if (m.width !== s.width || m.height !== s.height) throw new StudioError(`The label image is ${m.width} × ${m.height} but the image is ${s.width} × ${s.height}.`, 'Use the mask made from this image, before any crop.');
      const p = getPlane(m, { c: 0, z: 0, t: 0 }), vals = new Set();
      for (let i = 0; i < p.length && vals.size < 3; i++) vals.add(p[i]);
      let out;
      if (vals.size <= 2) { const b = Uint8Array.from(p, v => v > 0 ? 1 : 0); out = label(b, s.width, s.height); }
      else out = relabel(Int32Array.from(p, v => Math.max(0, Math.round(v))));
      finish({ ...out, parameters: { method: 'loaded label image', file: file.name, interpreted_as: vals.size <= 2 ? 'binary mask split into 8-connected objects' : 'label image' } }, file.name);
    } catch (e) { studio.message(e.advice ? `${e.message} ${e.advice}` : `The label image could not be read: ${e.message}`, 'error'); }
  }

  // ---------- results ----------
  // Columns for the table: shape measures, plus physical units when the image is calibrated.
  // Columns with no values in any row are left out.
  function tableColumns() {
    const has = k => st.rows.some(r => r[k] != null);
    const base = st.is3d
      ? [['object_id', 'Object'], ['volume_voxels', 'Voxels'], ['volume_um3', 'Volume µm³'], ['equivalent_sphere_diameter_um', 'Diameter µm'], ['sphericity_from_faces', 'Sphericity'], ['centroid_x', 'x'], ['centroid_y', 'y'], ['centroid_z', 'z']]
      : [['object_id', 'Object'], ['area_px', 'Area px'], ['area_um2', 'Area µm²'], ['perimeter_px', 'Perimeter px'], ['perimeter_um', 'Perimeter µm'],
        ['equivalent_diameter_px', 'Diameter px'], ['equivalent_diameter_um', 'Diameter µm'], ['major_axis_length_px', 'Major axis px'], ['minor_axis_length_px', 'Minor axis px'],
        ['circularity', 'Circularity'], ['solidity', 'Solidity'], ['aspect_ratio', 'Aspect'], ['eccentricity', 'Eccentricity'], ['orientation_deg', 'Orientation °'],
        ['touching_neighbours', 'Neighbours'], ['centroid_x', 'x'], ['centroid_y', 'y']];
    return base.filter(([k]) => k === 'object_id' || has(k));
  }
  function render() {
    q('#morphResults').hidden = !st.labels; q('#morphTableWrap').hidden = !st.labels;
    if (!st.labels) return;
    const med = k => { const v = st.rows.map(r => r[k]).filter(x => x != null).sort((a, b) => a - b); if (!v.length) return 'n/a'; const m = (v.length - 1) / 2; return fmt((v[Math.floor(m)] + v[Math.ceil(m)]) / 2); };
    const items = st.is3d ? [
      ['Objects', st.count], ['Source', st.source], ['Median volume (voxels)', med('volume_voxels')], ['Median volume (µm³)', med('volume_um3')], ['Median sphere diameter (µm)', med('equivalent_sphere_diameter_um')],
    ] : [
      ['Objects', st.count], ['Source', st.source], ['Median area (px)', med('area_px')], ['Median area (µm²)', med('area_um2')], ['Median circularity', med('circularity')], ['Median solidity', med('solidity')], ['Median aspect ratio', med('aspect_ratio')], ['Touching the edge', st.rows.filter(r => r.touches_border).length], ['Edits by hand', st.edits.length],
    ];
    q('#morphSummary').innerHTML = items.map(([k, v]) => `<dt>${k}</dt><dd>${esc(fmt(v))}</dd>`).join('');
    const all = tableColumns();
    const cols = all.filter(([k]) => k === 'object_id' || !st.hidden.has(k));
    const parsed = parseFilter(st.filter, all);
    q('#morphFilterErr').hidden = parsed.ok; q('#morphFilterErr').textContent = parsed.ok ? '' : parsed.error;
    const kept = parsed.ok ? st.rows.filter(parsed.test) : st.rows;
    const ordered = sortRows(kept, st.sortKey, st.sortDir);
    st.shownRows = ordered;
    const shown = ordered.slice(0, 200);
    q('#morphCount').textContent = kept.length === st.rows.length ? `${st.rows.length} objects` : `${kept.length} of ${st.rows.length} objects`;
    q('#morphCols').innerHTML = all.filter(([k]) => k !== 'object_id').map(([k, l]) => `<label><input type="checkbox" data-col="${k}"${st.hidden.has(k) ? '' : ' checked'}> ${esc(l)}</label>`).join('');
    const sortAttr = k => k === st.sortKey ? (st.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
    q('#morphTable').innerHTML = `<thead><tr>${cols.map(([k, l]) => `<th aria-sort="${sortAttr(k)}"><button type="button" class="st-sort" data-sort="${k}">${esc(l)}</button></th>`).join('')}</tr></thead><tbody>${shown.map(r => `<tr data-id="${r.object_id}"${r.object_id === st.selected ? ' class="is-selected"' : ''}>${cols.map(([k]) => `<td>${esc(fmt(r[k]))}</td>`).join('')}</tr>`).join('')}</tbody>${ordered.length > 200 ? `<caption>First 200 of ${ordered.length} shown. The CSV has all of them.</caption>` : ''}`;
    const selRow = q('#morphTable tr.is-selected');
    if (selRow) {
      const wrap = selRow.closest('.st-table-wrap');
      if (selRow.offsetTop < wrap.scrollTop + 30 || selRow.offsetTop > wrap.scrollTop + wrap.clientHeight - 30) wrap.scrollTop = Math.max(0, selRow.offsetTop - wrap.clientHeight / 2);
    }
    q('#morphEditRow').hidden = st.is3d;
    q('#morphStale').hidden = !st.stale;
    const sel = st.rows.find(r => r.object_id === st.selected);
    q('#morphSelInfo').textContent = st.is3d ? 'Editing by hand works on 2-D segmentations.' : sel ? `Object ${sel.object_id}: area ${sel.area_px} px, circularity ${fmt(sel.circularity)}, solidity ${fmt(sel.solidity)}.${st.merging ? ' Click the object to merge it with.' : ''}` : '';
    ['#morphDelete', '#morphMerge', '#morphSplitOne'].forEach(id => { q(id).disabled = !sel; });
  }

  function edit(action, fn, detail) {
    const out = fn(); if (!out) { studio.message(action === 'split' ? 'Nothing to split. The object has one centre at this setting.' : 'No change.', 'error'); return; }
    remember();
    st.labels = out.labels; st.count = out.count; st.selected = null; st.merging = false;
    st.edits.push({ action, ...detail, at: new Date().toISOString() });
    measure();
  }

  // ---------- painting (Layers panel) ----------
  // Every edit by hand can be undone, up to 20 steps. The image history has its own undo.
  function remember() { st.undo.push({ labels: st.labels, count: st.count, edits: st.edits.length, active: st.active }); if (st.undo.length > 20) st.undo.shift(); }
  function undoEdit() {
    const u = st.undo.pop(); if (!u) return false;
    st.labels = u.labels; st.count = u.count; st.edits.length = u.edits; st.active = u.active; st.selected = null; measure();
    return true;
  }
  const paintable = () => st.labels && !st.is3d && !st.stale;
  function newLayer() {
    const s = studio.stack; if (!s) return;
    finish({ labels: new Int32Array(s.width * s.height), count: 0, parameters: { method: 'painted by hand', channel: +q('#morphChannel').value } }, 'labels painted by hand');
    st.active = 1; setTool('paint');
    studio.message('New labels layer. Paint round a nucleus, then fill it.');
  }
  function setTool(tool) {
    if (tool && !paintable()) {
      studio.message(st.is3d ? 'Painting works on 2-D labels.' : st.stale ? 'These labels belong to another image or plane. Go back to it, or make a new labels layer.' : 'Segment first, or make a new labels layer.', 'warn'); return;
    }
    st.tool = tool; st.hover = null;
    const crop = document.getElementById('cropMode'); if (tool && crop?.getAttribute('aria-pressed') === 'true') crop.click();
    studio.claimClick(tool ? (tool === 'pick' ? 'morph' : 'paint') : null);
    studio.canvas().parentElement.classList.toggle('is-painting', !!tool && tool !== 'pick');
    studio.redraw();
  }
  // Ids stay 1 to n without gaps. The label being painted keeps its colour when it is renumbered.
  function commit(action, pixel) {
    const r = relabel(st.labels);
    if (pixel != null && r.labels[pixel]) st.active = r.labels[pixel]; else st.active = Math.min(st.active, r.count + 1);
    st.labels = r.labels; st.count = r.count; st.selected = null;
    st.edits.push({ action, ...(action === 'fill' ? {} : { brush_px: st.brush }), at: new Date().toISOString() });
    measure();
  }
  let stroke = null, frame = 0;
  const repaint = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; studio.redraw(); }); };
  const canvas = studio.canvas();
  canvas.addEventListener('pointerdown', ev => {
    if (studio.clickOwner !== 'paint' || !st.tool || ev.button) return;
    if (!paintable()) { setTool(null); return; }
    ev.preventDefault();
    const { x, y } = studio.canvasToImage(ev), s = studio.stack;
    remember(); st.labels = Int32Array.from(st.labels);
    if (st.tool === 'fill') {
      const out = fillAt(st.labels, s.width, s.height, x, y, st.active);
      if (!out.changed) { undoQuietly(); if (out.reason === 'open') studio.message('The outline is open, so the fill would run out. Close the gap with the brush.', 'warn'); return; }
      commit('fill', y * s.width + x); return;
    }
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* the pointer is already gone */ }
    stroke = { x, y, changed: paintLine(st.labels, s.width, s.height, x, y, x, y, st.brush, st.tool === 'erase' ? 0 : st.active), pixel: null };
    if (st.tool === 'paint' && st.labels[y * s.width + x] === st.active) stroke.pixel = y * s.width + x;
    repaint();
  });
  function undoQuietly() { const u = st.undo.pop(); st.labels = u.labels; }
  canvas.addEventListener('pointermove', ev => {
    if (studio.clickOwner !== 'paint' || !st.tool) return;
    const p = studio.canvasToImage(ev), s = studio.stack; st.hover = p;
    if (stroke) {
      stroke.changed += paintLine(st.labels, s.width, s.height, stroke.x, stroke.y, p.x, p.y, st.brush, st.tool === 'erase' ? 0 : st.active);
      stroke.x = p.x; stroke.y = p.y;
      if (st.tool === 'paint' && st.labels[p.y * s.width + p.x] === st.active) stroke.pixel = p.y * s.width + p.x;
    }
    repaint();
  });
  const end = () => {
    if (!stroke) return;
    const s = stroke; stroke = null;
    if (!s.changed) { undoQuietly(); studio.redraw(); return; }
    commit(st.tool === 'erase' ? 'erase' : 'paint', s.pixel);
  };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => { if (st.hover) { st.hover = null; repaint(); } });
  // While a label tool is on, Ctrl+Z takes back the last stroke instead of the last image step.
  document.addEventListener('keydown', ev => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.key.toLowerCase() !== 'z' || !st.tool || /^(input|textarea|select)$/i.test(ev.target?.tagName || '') && ev.target.type !== 'range') return;
    if (undoEdit()) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  }, true);
  studio.labelLayer = {
    get state() { return { exists: !!st.labels, count: st.count, source: st.source, stale: st.stale, is3d: st.is3d, visible: st.showOutlines, filled: st.filled, opacity: st.opacity, tool: st.tool, brush: st.brush, active: st.active, canUndo: st.undo.length > 0, selected: st.selected }; },
    newLayer, setTool, undo: undoEdit,
    set(patch) { // filled, opacity, brush, visible
      if ('visible' in patch) { st.showOutlines = patch.visible; q('#morphShowOutlines').checked = patch.visible; }
      for (const k of ['filled', 'opacity', 'brush']) if (k in patch) st[k] = patch[k];
      studio.redraw();
    },
    newLabel() { st.active = st.count + 1; studio.redraw(); },
  };

  function onClick(ev) {
    if (studio.clickOwner !== 'morph' || !st.labels || st.is3d) return;
    const { x, y } = studio.canvasToImage(ev), id = st.labels[Math.floor(y) * studio.stack.width + Math.floor(x)] || null;
    if (st.merging && id && st.selected && id !== st.selected) { const a = st.selected; edit('merge', () => mergeObjects(st.labels, a, id), { objects: [a, id] }); return; }
    st.selected = id; st.merging = false; render(); studio.redraw(); studio.phenotype?.redraw();
  }

  studio.overlays.push(ctx => {
    const s = studio.stack;
    if (!st.labels || !s || st.stale && st.at?.stack !== s) return;
    const L = st.is3d ? st.labels[Math.min(studio.z, st.labels.length - 1)] : st.labels, w = s.width, h = s.height;
    if (!L || L.length !== w * h) return;
    if (st.showOutlines) {
      const img = ctx.createImageData(w, h), d = img.data, ring = st.ring?.length === L.length ? st.ring : null;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, l = L[i];
        if (!l) { // the outer edge of the ring, faint
          const q = ring && ring[i]; if (q && [i - 1, i + 1, i - w, i + w].some(j => ring[j] !== q && L[j] !== q)) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; d[i * 4 + 3] = 110; } continue;
        }
        if (st.filled || x === 0 || y === 0 || x === w - 1 || y === h - 1 || L[i - 1] !== l || L[i + 1] !== l || L[i - w] !== l || L[i + w] !== l) {
          const sel = l === st.selected, hue = (l * 137.508) % 360, k = 1 - Math.abs(((hue / 60) % 2) - 1);
          const [r, g, b] = sel ? [255, 255, 255] : hue < 60 ? [255, 255 * k, 80] : hue < 120 ? [255 * k, 255, 80] : hue < 180 ? [80, 255, 255 * k] : hue < 240 ? [80, 255 * k, 255] : hue < 300 ? [255 * k, 80, 255] : [255, 80, 255 * k];
          d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
        }
      }
      const tmp = new OffscreenCanvas(w, h); tmp.getContext('2d').putImageData(img, 0, 0);
      ctx.save(); ctx.globalAlpha = st.opacity * (st.filled ? 0.6 : 1); ctx.drawImage(tmp, 0, 0); ctx.restore();
    }
    if (st.hover && (st.tool === 'paint' || st.tool === 'erase')) {
      ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, 1.5 / (studio.scale || 1));
      ctx.beginPath(); ctx.arc(st.hover.x + 0.5, st.hover.y + 0.5, Math.max(1, st.brush / 2), 0, 2 * Math.PI); ctx.stroke(); ctx.restore();
    }
    if (st.showIds && !st.is3d && st.rows.length <= 400) {
      ctx.save(); ctx.font = `600 ${Math.max(9, Math.round(w / 70))}px Inter, Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.fillStyle = '#fff';
      for (const r of st.rows) { ctx.strokeText(r.object_id, r.centroid_x, r.centroid_y); ctx.fillText(r.object_id, r.centroid_x, r.centroid_y); }
      ctx.restore();
    }
  });

  // ---------- exports ----------
  const guard = () => { if (!st.labels) return false; if (st.stale) { studio.message('The image or plane changed after segmentation. Segment again before exporting.', 'error'); return false; } return true; };
  q('#morphCsv').addEventListener('click', () => {
    if (!guard()) return;
    const cols = Object.keys(st.rows[0] || { object_id: 0 });
    studio.download(`${base()}_objects${st.is3d ? '_3d' : ''}.csv`, toCsv(st.rows, cols), 'text/csv');
  });
  q('#morphMask').addEventListener('click', () => {
    if (!guard()) return;
    const s = studio.stack, planes = st.is3d ? st.labels.map(p => Uint16Array.from(p)) : [Uint16Array.from(st.labels)];
    if (st.count > 65535) { studio.message('More than 65535 objects do not fit a 16-bit label image.', 'error'); return; }
    const m = makeStack({ width: s.width, height: s.height, sizeZ: planes.length, dtype: 'uint16', planes, calibration: s.calibration, channels: [{ name: 'labels' }] });
    studio.download(`${base()}_labels${st.is3d ? '_3d' : ''}.tif`, writeTiff(m), 'image/tiff');
  });
  q('#morphJson').addEventListener('click', () => {
    if (!guard()) return;
    const s = studio.stack;
    studio.download(`${base()}_morphology.json`, JSON.stringify({
      software: SOFTWARE, kind: 'segmentation', created: new Date().toISOString(),
      image: { name: s.source?.name, sha256: s.source?.sha256, width: s.width, height: s.height, calibration: s.calibration, processing_steps: s.history.map(h => h.operation) },
      plane: st.is3d ? { channel: st.at.channel, z: 'all', t: st.at.t } : { channel: st.at.channel, z: st.at.z, t: st.at.t },
      source: st.source, parameters: st.params, objects: st.count, manual_edits: st.edits, definitions: SHAPE_DEFINITIONS,
      limitations: [
        /classical/.test(st.source) ? 'Classical segmentation is a threshold method, not machine learning.' : null,
        /trained/.test(st.source) ? 'The trained model was trained on fluorescent nuclear stains. Check the outlines on other images.' : null,
        st.is3d ? 'Surface area counts exposed voxel faces and overestimates a smooth surface by up to about 50%.' : null,
      ].filter(Boolean),
    }, null, 2) + '\n', 'application/json');
  });

  // ---------- for the assistant (Studio 2.0) ----------
  // It presses the same controls a person would, so a run looks and exports the same either way.
  studio.nucleiTool = {
    get result() { return st.labels && !st.stale && !st.is3d ? { count: st.count, rows: st.rows, shown: st.shownRows.length, filter: st.filter, source: st.source, parameters: st.params, edits: st.edits.length, channel: st.at.channel } : null; },
    async run({ model: m = 'classical', channel = null, minArea = null, excludeBorder = null, consent = false } = {}) {
      q('#morphModel').value = m; if (channel != null) q('#morphChannel').value = String(channel);
      if (minArea != null) q(m === 'small-net' ? '#netMin' : '#morphMinArea').value = String(minArea); st.netBorder = m === 'small-net' && excludeBorder === true;
      if (excludeBorder != null) q('#morphBorder').checked = excludeBorder;
      q('#morph3d').checked = false;
      await showModel();
      if (m === 'bionuclei-unet') {
        if (!st.server?.available) throw new StudioError(st.server?.reason || 'The server is not available.');
        q('#morphConsent').checked = consent;
      }
      const before = st.labels; await run();
      return st.labels !== before ? this.result : null;
    },
    select(id) { st.selected = id; st.merging = false; render(); studio.redraw(); studio.phenotype?.redraw(); },
    filter(text) { q('#morphFilter').value = text; st.filter = text; render(); return { shown: st.shownRows.length, of: st.rows.length, error: q('#morphFilterErr').textContent }; },
    save(shownOnly) { q(shownOnly ? '#morphCsvShown' : '#morphCsv').click(); },
  };

  // ---------- wiring ----------
  mountReview(studio, q('#rvMount'));
  q('#morphModel').addEventListener('change', showModel);
  q('#morphThr').addEventListener('change', () => { q('#morphLocalRow').hidden = !q('#morphThr').value.startsWith('local:'); });
  q('#morphTerrRun').addEventListener('click', territories);
  for (const id of ['#ringOn', '#ringWidth', '#ringGap']) q(id).addEventListener('change', () => { if (st.labels && !st.is3d && !st.stale) measure(); });
  q('#morphRun').addEventListener('click', run);
  q('#morphFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) loadFile(f); e.target.value = ''; });
  q('#morphShowOutlines').addEventListener('change', e => { st.showOutlines = e.target.checked; studio.redraw(); });
  q('#morphShowIds').addEventListener('change', e => { st.showIds = e.target.checked; studio.redraw(); });
  q('#morphSelect').addEventListener('click', () => studio.claimClick(studio.clickOwner === 'morph' ? null : 'morph'));
  document.addEventListener('studio-click-owner', e => {
    const on = e.detail === 'morph';
    if (e.detail !== 'paint' && !(on && st.tool === 'pick')) { st.tool = null; studio.canvas().parentElement.classList.remove('is-painting'); }
    q('#morphSelect').setAttribute('aria-pressed', String(on));
    q('#morphSelect').textContent = on ? 'Stop selecting' : 'Select objects by clicking';
    if (!on) { st.selected = null; st.merging = false; if (st.labels) render(); }
    studio.canvas().parentElement.classList.toggle('is-reviewing', !!e.detail);
  });
  q('#morphTable').addEventListener('click', e => {
    const sortBtn = e.target.closest('button[data-sort]');
    if (sortBtn) {
      const k = sortBtn.dataset.sort;
      if (st.sortKey === k) st.sortDir = st.sortDir === 'asc' ? 'desc' : 'asc'; else { st.sortKey = k; st.sortDir = 'asc'; }
      render(); q(`#morphTable button[data-sort="${k}"]`)?.focus(); return;
    }
    const tr = e.target.closest('tr[data-id]'); if (!tr || st.is3d) return; st.selected = +tr.dataset.id; render(); studio.redraw(); studio.phenotype?.redraw();
  });
  q('#morphFilter').addEventListener('input', e => { st.filter = e.target.value; render(); });
  q('#morphCols').addEventListener('change', e => { const k = e.target.dataset.col; if (!k) return; if (e.target.checked) st.hidden.delete(k); else st.hidden.add(k); render(); });
  q('#morphCsvShown').addEventListener('click', () => {
    const cols = tableColumns().filter(([k]) => k === 'object_id' || !st.hidden.has(k));
    studio.download(`${(studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '')}_objects_shown.csv`, rowsToCsv(st.shownRows, cols), 'text/csv');
  });
  q('#morphDelete').addEventListener('click', () => { const id = st.selected; edit('delete', () => deleteObject(st.labels, id), { objects: [id] }); });
  q('#morphMerge').addEventListener('click', () => { if (studio.clickOwner !== 'morph') studio.claimClick('morph'); st.merging = true; render(); });
  q('#morphSplitOne').addEventListener('click', () => { const id = st.selected; edit('split', () => splitObject(st.labels, studio.stack.width, studio.stack.height, id, Math.max(3, Math.round(num('#morphSeed', 8) / 2))), { objects: [id] }); });
  studio.canvas().addEventListener('click', onClick);

  let last = null;
  studio.onChange(stack => {
    q('#morphEmpty').hidden = !!stack; q('#morphBody').hidden = !stack;
    if (!stack) return;
    if (stack !== last) { fillChannels(); if (!last) showModel(); else q('#morph3dRow').hidden = stack.sizeZ < 2; last = stack; }
    if (st.labels) {
      const moved = st.at.stack !== stack || st.at.t !== studio.t || (!st.is3d && st.at.z !== studio.z);
      if (moved !== st.stale) { st.stale = moved; if (moved && st.tool) setTool(null); render(); }
      if (st.at.stack !== stack && (stack.width !== st.at.stack.width || stack.height !== st.at.stack.height)) studio.setObjects(null);
    }
  });
}
