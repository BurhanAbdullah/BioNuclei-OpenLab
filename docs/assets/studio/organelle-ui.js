// Organelles panel: lysosome tracking, mitochondria and cristae, ER, Golgi, actin and
// tubulin, on several channels at once. Each module has an on/off switch and its own
// channel. Switches set 3-D (whole Z-stack) and all time points for every module, and an
// optional proximity analysis between the organelles that are switched on. All work stays
// in this browser tab.

import { makeVolume, round, trends, proximity } from './organelle-core.js?v=6456c7674d';
import { analyseLysosomes, LYSOSOME_DEFINITIONS } from './lysosome.js?v=3817f0228c';
import { analyseMitochondria, mitoDynamics, analyseCristae, cristaeDynamics, MITO_SEGMENTATION, MITO_DEFINITIONS, MITO_CLASSES, CRISTAE_DEFINITIONS } from './mitochondria.js?v=34f22f362d';
import { analyseER, analyseGolgi, ER_DEFINITIONS, GOLGI_DEFINITIONS } from './ergolgi.js?v=4bad9847cc';
import { analyseCytoskeleton, CYTO_PRESETS, CYTO_DEFINITIONS } from './cytoskeleton.js?v=2c4db7b4ae';
import { getPlane, SOFTWARE, plural } from './stack.js?v=80ede77285';
import { readTiff } from './tiff.js?v=25e6e06082';
import { toCsv } from './export.js?v=489f05db26';

const html = String.raw;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = v => v == null || (typeof v === 'number' && !Number.isFinite(v)) ? 'n/a' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : Math.abs(v) < 1e-3 && v !== 0 ? v.toExponential(2) : v.toPrecision(4)) : String(v);
const pause = () => new Promise(r => setTimeout(r, 0));

// guess: channel names that suggest the module (markers and dyes in common use)
export const MODULES = {
  lysosome: { name: 'Lysosomes', label: 'tracking, speed and shape over time', needsTime: true, defs: LYSOSOME_DEFINITIONS, guess: /lamp|lyso|cd63|rab7|lamtor|dextran|lysotracker/i },
  mito: { name: 'Mitochondria', label: 'shape classes, networks, donuts, fission and fusion', defs: { ...MITO_DEFINITIONS, ...Object.fromEntries(Object.entries(MITO_CLASSES).map(([k, v]) => [`class ${k}`, v])) }, guess: /mito|tom20|tomm20|tmrm|tmre|cox|hsp60|mtdna|mitotracker/i },
  cristae: { name: 'Cristae', label: 'inside mitochondria (EM or super-resolution)', defs: CRISTAE_DEFINITIONS, guess: /crist|mic60|mic10|atp5|inner membrane/i },
  er: { name: 'ER', label: 'sheets, tubules, junctions, polygons', defs: ER_DEFINITIONS, guess: /\ber\b|sec61|kdel|calnexin|calreticulin|reep|rtn4|climp|er-tracker/i },
  golgi: { name: 'Golgi', label: 'compact, fragmented or dispersed', defs: GOLGI_DEFINITIONS, guess: /golgi|gm130|giantin|tgn46|galt|b4galt|grasp|golph/i },
  cyto: { name: 'Actin and microtubules', label: 'orientation, filaments, asters', defs: CYTO_DEFINITIONS, guess: /actin|phalloidin|lifeact|tubulin|microtub|\beb[13]\b|map4|sir-?tub/i },
};

// Modules whose result is a mask usable for proximity (lysosomes contribute spot centres).
const MASK_OF = { mito: c => (c > 0 && c < 20 ? 1 : 0), er: c => (c >= 30 && c < 40 ? 1 : 0), golgi: c => (c === 40 ? 1 : 0), cyto: c => (c === 50 || c === 51 ? 1 : 0) };
const CLASS_COLOURS = { punctate: [255, 210, 61], large_round: [255, 140, 0], rod: [46, 230, 107], network: [61, 123, 255], donut: [255, 61, 245] };
const MOTION_COLOURS = { directed: '#ff3b3b', diffusive: '#3df2ff', confined: '#ffd23d', 'too short': '#bbbbbb' };

function paramsHtml(k) {
  const id = s => `${k}-${s}`;
  return {
    lysosome: html`
      <div class="st-row"><label>Spot diameter (px) <input id="${id('diam')}" type="number" min="1" step="0.5" value="4"></label>
      <label data-only3d>Spot diameter in Z (planes) <input id="${id('zdiam')}" type="number" min="1" step="0.5" value="4"></label>
      <label>Sensitivity <input id="${id('sens')}" type="number" min="1" step="0.5" value="5"></label></div>
      <div class="st-row"><label title="Largest displacement between frames, in µm when calibrated, otherwise px">Max displacement <input id="${id('maxd')}" type="number" min="0" step="any" placeholder="3 x diameter"></label>
      <label>Gap frames <input id="${id('gap')}" type="number" min="0" max="5" step="1" value="1"></label>
      <label>Min track points <input id="${id('mint')}" type="number" min="2" step="1" value="5"></label></div>
      <div class="st-row"><label title="Steps at or above this speed count as a fast run (µm/s with calibration and interval)">Run speed <input id="${id('run')}" type="number" min="0" step="any" placeholder="off"></label>
      <label>Min run steps <input id="${id('runn')}" type="number" min="1" step="1" value="3"></label></div>`,
    mito: html`
      <div class="st-row"><label>Segmentation <select id="${id('seg')}">${Object.entries(MITO_SEGMENTATION).map(([v, o]) => `<option value="${v}"${v === 'local' ? ' selected' : ''}>${o.label}</option>`).join('')}</select></label></div>
      <div class="st-row"><label>Smoothing (px) <input id="${id('sig')}" type="number" min="0" step="0.1" value="1"></label>
      <label>Min size (voxels) <input id="${id('min')}" type="number" min="1" step="1" value="4"></label>
      <label title="Objects with a shorter skeleton and elongation below 2 are punctate (µm when calibrated)">Punctate length <input id="${id('punct')}" type="number" min="0" step="any" placeholder="6 px"></label>
      <label title="Punctate objects wider than this are large round (swollen)">Swollen diameter <input id="${id('swol')}" type="number" min="0" step="any" placeholder="8 px"></label>
      <label title="Fraction of the smaller object two objects must share to be linked between frames">Event overlap <input id="${id('ov')}" type="number" min="0.05" max="1" step="0.05" value="0.2"></label></div>`,
    cristae: html`
      <div class="st-row"><label>Cristae look <select id="${id('pol')}"><option value="dark">Dark on a bright matrix (TEM, FIB-SEM)</option><option value="bright">Bright on a dark matrix (STED, SIM, membrane dye)</option></select></label>
      <label>Mitochondria <select id="${id('mito')}"><option value="auto-bright">Find them: brighter than the cytoplasm</option><option value="auto-dark">Find them: darker than the cytoplasm</option><option value="objects">Use the Segmentation objects (2-D)</option></select></label></div>
      <div class="st-row"><label>Crista width scale (px) <input id="${id('cs')}" type="number" min="0.5" step="0.25" value="1"></label>
      <label>Edge margin (px) <input id="${id('edge')}" type="number" min="0" step="0.5" value="2"></label>
      <label>Min crista size (voxels) <input id="${id('cmin')}" type="number" min="1" step="1" value="4" data-3d-value="20"></label>
      <label><input type="checkbox" class="st-switch" id="${id('par')}" checked> Drop pieces parallel to the edge</label></div>`,
    er: html`
      <div class="st-row"><label>Smoothing (px) <input id="${id('sig')}" type="number" min="0" step="0.1" value="1"></label>
      <label data-only2d title="Parts wider than about twice this radius are sheets">Sheet radius (px) <input id="${id('sheet')}" type="number" min="1" step="0.5" value="2.5"></label>
      <label>Min polygon size (px) <input id="${id('poly')}" type="number" min="1" step="1" value="6"></label></div>`,
    golgi: html`
      <div class="st-row"><label>Smoothing (px) <input id="${id('sig')}" type="number" min="0" step="0.1" value="1"></label>
      <label>Min element size (voxels) <input id="${id('min')}" type="number" min="1" step="1" value="4"></label>
      <label title="Dispersed when the RMS radius of the Golgi signal is above this (µm when calibrated)">Dispersed radius <input id="${id('disp')}" type="number" min="0" step="any" placeholder="4 µm or 20 px"></label>
      <label>Fragmented from (elements) <input id="${id('frag')}" type="number" min="2" step="1" value="6"></label></div>
      <div class="st-row"><label><input type="checkbox" class="st-switch" id="${id('cells')}"> Per cell, Segmentation objects as nuclei (2-D)</label>
      <label>Cell radius around nuclei (px) <input id="${id('exp')}" type="number" min="0" step="1" value="40"></label></div>`,
    cyto: html`
      <div class="st-row"><label>Preset <select id="${id('preset')}">${Object.entries(CYTO_PRESETS).map(([v, o]) => `<option value="${v}">${o.label}</option>`).join('')}</select></label>
      <label>Filament scale (px) <input id="${id('fs')}" type="number" min="0.5" step="0.25" value="1"></label>
      <label>Cortical width (px) <input id="${id('cort')}" type="number" min="1" step="1" value="3"></label>
      <label>Cell region <select id="${id('region')}"><option value="auto">Find the cell automatically</option><option value="objects">Use the Segmentation objects (2-D)</option><option value="all">Whole image</option></select></label></div>`,
  }[k];
}

export function mount(studio, root) {
  const st = { results: {}, proximity: null, tab: null, stale: false, running: false, at: null, meta: null };
  const q = s => root.querySelector(s);
  root.innerHTML = html`
    <p class="ws-muted">Measures organelle shape and movement in 2-D images and 3-D Z-stacks, on one time point or a whole time series. Switch on every organelle your image shows and pick its channel. All switched-on modules run together, and their results can be compared channel against channel.</p>
    <p class="st-note">Status: Experimental. These modules are checked on synthetic images with known answers and against SciPy and scikit-image. They have not been validated on annotated real images. Check results against your own images and controls.</p>
    <div id="orgEmpty" class="st-note">Open an image first.</div>
    <div id="orgBody" hidden>
      <div class="st-ops">
        <div class="st-op">
          <h3>Options for all modules</h3>
          <div class="st-row">
            <label><input type="checkbox" class="st-switch" id="org3d" role="switch"> 3-D: whole Z-stack</label>
            <label><input type="checkbox" class="st-switch" id="orgAllT" role="switch"> All time points</label>
          </div>
          <div class="st-row">
            <label title="Seconds between time points. Needed for speeds in µm/s and trends per minute.">Frame interval (s) <input id="orgDt" type="number" min="0" step="any" placeholder="unknown"></label>
            <span class="ws-muted small" id="orgCal"></span>
          </div>
          <div class="st-row">
            <label><input type="checkbox" class="st-switch" id="orgBatch" role="switch"> Batch: run on many files</label>
            <span id="orgBatchBox" hidden><input type="file" id="orgBatchFiles" multiple accept=".tif,.tiff,.ome.tif,.ome.tiff,image/tiff"> <span class="ws-muted small" id="orgBatchCount"></span></span>
          </div>
          <p class="ws-muted small" id="orgBatchHelp" hidden>Every file is analysed with the switched-on modules, the channel numbers and the settings above, one file at a time in this tab. Nothing is uploaded. Segmentation objects of the open image are not used in a batch.</p>
          <div class="st-row">
            <label><input type="checkbox" class="st-switch" id="orgProx" role="switch"> Proximity between organelles</label>
            <label title="Two organelles count as close when within this distance (µm when calibrated, otherwise px)">Within <input id="orgProxD" type="number" min="0" step="any" value="0.3"></label>
          </div>
          <h3>Organelles and channels</h3>
          <div id="orgMods">${Object.entries(MODULES).map(([k, m]) => html`
            <div class="st-mod" data-mod="${k}">
              <div class="st-mod-head">
                <input type="checkbox" class="st-switch" id="on-${k}" role="switch" aria-label="${m.name}">
                <label class="st-mod-name" for="on-${k}">${m.name} <span class="ws-muted small">· ${m.label}</span></label>
                <label>Channel <select id="ch-${k}"></select></label>
                <label><input type="checkbox" class="st-switch" id="show-${k}" checked role="switch"> Show</label>
              </div>
              <details><summary>Settings</summary>${paramsHtml(k)}</details>
            </div>`).join('')}</div>
          <div class="st-row"><button class="ws-btn small" type="button" id="orgRun">Analyse switched-on organelles</button></div>
          <p class="ws-muted small" id="orgHint"></p>
        </div>
        <div class="st-op" id="orgResults" hidden>
          <h3>Results</h3>
          <div class="st-tabs" id="orgTabs" role="tablist"></div>
          <dl class="st-meta" id="orgSummary"></dl>
          <p class="st-note" id="orgStale" hidden>The image changed after the analysis. Run it again before exporting.</p>
          <div class="st-table-wrap" id="orgTableWrap" tabindex="0" role="region" aria-label="Organelle measurements"><table class="st-table" id="orgTable"></table></div>
          <div class="st-row" id="orgExports"></div>
        </div>
      </div>
      <details class="st-defs"><summary>How each measurement is defined</summary><dl id="orgDefs"></dl></details>
    </div>`;

  const num = (s, d) => { const el = q(s); if (!el) return d; const v = el.value.trim(); return v === '' ? d : Number(v); };
  const on = k => q(`#on-${k}`).checked;
  const p = (k, s, d) => num(`#${k}-${s}`, d);
  const base = () => (studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '');
  const three = () => q('#org3d').checked && studio.stack?.sizeZ > 1;
  const allT = () => q('#orgAllT').checked && studio.stack?.sizeT > 1;

  function refresh() {
    const s = studio.stack; if (!s) return;
    const t3 = three();
    root.querySelectorAll('[data-only3d]').forEach(el => { el.hidden = !t3; });
    root.querySelectorAll('[data-only2d]').forEach(el => { el.hidden = t3; });
    const cmin = q('#cristae-cmin'); if (cmin && !cmin.dataset.touched) cmin.value = t3 ? cmin.dataset['3dValue'] : '4';
    for (const k of Object.keys(MODULES)) q(`[data-mod="${k}"]`).classList.toggle('is-on', on(k));
    const enabled = Object.keys(MODULES).filter(on);
    const batch = q('#orgBatch').checked, nFiles = q('#orgBatchFiles').files?.length || 0;
    q('#orgBatchBox').hidden = !batch; q('#orgBatchHelp').hidden = !batch;
    q('#orgBatchCount').textContent = batch ? `${nFiles} file${nFiles === 1 ? '' : 's'} chosen` : '';
    q('#orgRun').disabled = !enabled.length || st.running || (batch && !nFiles);
    q('#orgRun').textContent = !enabled.length ? 'Switch on at least one organelle' : batch ? `Analyse ${nFiles} file${nFiles === 1 ? '' : 's'} with ${enabled.length} organelle${enabled.length > 1 ? 's' : ''}` : `Analyse ${enabled.length} switched-on organelle${enabled.length > 1 ? 's' : ''}`;
    const hints = [];
    if (on('lysosome') && !allT() && !batch) hints.push(s.sizeT < 2 ? 'Lysosome tracking needs a time series. This image has one time point.' : 'Lysosome tracking uses all time points (switch on All time points).');
    if (on('cristae')) hints.push('Cristae need electron microscopy or super-resolution. Confocal images cannot resolve them.');
    const chans = enabled.map(k => +q(`#ch-${k}`).value);
    if (enabled.length > 1 && new Set(chans).size < chans.length) hints.push('Two organelles share a channel. That is expected for mitochondria and cristae, otherwise check the channels.');
    q('#orgHint').textContent = hints.join(' ');
    q('#orgProx').disabled = enabled.filter(k => k !== 'cristae').length < 2;
  }

  function fill() {
    const s = studio.stack, opts = s.channels.map((ch, c) => `<option value="${c}">${c + 1}. ${esc(ch.name || `Channel ${c + 1}`)}</option>`).join('');
    // A frame interval recorded in the file (ImageJ finterval or OME TimeIncrement) fills the
    // field for each new image. The user can still change it.
    q('#orgDt').value = s.calibration?.t ? +s.calibration.t.toPrecision(6) : '';
    const taken = new Set();
    for (const [k, m] of Object.entries(MODULES)) {
      const sel = q(`#ch-${k}`); sel.innerHTML = opts;
      // switch a module on when a channel name names its marker; unnamed channels switch nothing on
      const hit = s.channels.findIndex((ch, c) => m.guess.test(ch.name || '') && !taken.has(c));
      if (hit >= 0) { sel.value = String(hit); taken.add(hit); q(`#on-${k}`).checked = true; }
      else { sel.value = '0'; q(`#on-${k}`).checked = false; }
    }
    q('#org3d').disabled = s.sizeZ < 2; if (s.sizeZ < 2) q('#org3d').checked = false;
    q('#orgAllT').disabled = s.sizeT < 2; q('#orgAllT').checked = s.sizeT > 1;
    const cal = s.calibration;
    q('#orgCal').textContent = cal?.x ? `Pixel ${fmt(cal.x)} µm${s.sizeZ > 1 ? `, Z step ${cal.z ? fmt(cal.z) + ' µm' : 'unknown (taken as the pixel size)'}` : ''}` : 'No pixel size: results are in pixels.';
    refresh();
  }

  // The change listeners also fire when the Z or time slider moves. Refill the form only
  // when the image itself changes, so typed parameters and switches are kept.
  let filledFor = null;
  function gate() {
    const ok = !!studio.stack;
    q('#orgEmpty').hidden = ok; q('#orgBody').hidden = !ok;
    if (ok && filledFor !== studio.stack) { filledFor = studio.stack; fill(); }
  }

  function volumeAt(s, c, t, t3, z) {
    const zs = t3 ? Array.from({ length: s.sizeZ }, (_, k) => k) : [z];
    return makeVolume(zs.map(z => getPlane(s, { c, z, t })), s.width, s.height, s.calibration ? { ...s.calibration } : null);
  }

  // One time point of one module (all but lysosomes, which need the whole series).
  // objs: Segmentation objects of the open image (null in batch mode, where they do not apply).
  function analyseOne(k, vol, t3, s, objs) {
    if (k === 'mito') return analyseMitochondria(vol, { method: q('#mito-seg').value, sigma: p(k, 'sig', 1), minSize: p(k, 'min', 4), punctateLength: p(k, 'punct', null), swollenDiameter: p(k, 'swol', null) });
    if (k === 'cristae') {
      const src = q('#cristae-mito').value, fits = objs && objs.width === s.width && objs.height === s.height;
      if (src === 'objects' && (!fits || t3)) throw new Error('Cristae: Segmentation objects are 2-D and must be segmented first. Let the module find the mitochondria instead.');
      const cs = p(k, 'cs', 1);
      return analyseCristae(vol, { mitoLabels: src === 'objects' ? objs.labels : null, mitoPolarity: src === 'auto-dark' ? 'dark' : 'bright', polarity: q('#cristae-pol').value, sigmas: [cs, cs * 1.5], edgeExclusion: p(k, 'edge', 2), minCristaSize: p(k, 'cmin', 4), dropBoundaryParallel: q('#cristae-par').checked });
    }
    if (k === 'er') return analyseER(vol, { sigma: p(k, 'sig', 1), sheetRadius: p(k, 'sheet', 2.5), minPolygonSize: p(k, 'poly', 6) });
    if (k === 'golgi') {
      const per = q('#golgi-cells').checked, fits = objs && objs.width === s.width && objs.height === s.height;
      if (per && (!fits || t3)) throw new Error('Golgi: per-cell analysis needs nuclei from Segmentation and runs in 2-D.');
      return analyseGolgi(vol, { sigma: p(k, 'sig', 1), minSize: p(k, 'min', 4), dispersedRadius: p(k, 'disp', null), fragmentedElements: p(k, 'frag', 6), regions: per ? objs.labels : null, regionExpand: per ? p(k, 'exp', 40) : 0, nucleusMask: per ? Uint8Array.from(objs.labels, l => (l ? 1 : 0)) : null });
    }
    const reg = q('#cyto-region').value;
    let cellMask = null;
    if (reg === 'objects') { if (!(objs && objs.width === s.width && objs.height === s.height) || t3) throw new Error('Actin and microtubules: use the automatic cell region in 3-D, or segment cells in Segmentation first.'); cellMask = Uint8Array.from(objs.labels, l => (l ? 1 : 0)); }
    const fs = p(k, 'fs', 1);
    return analyseCytoskeleton(vol, { preset: q('#cyto-preset').value, ridgeSigmas: [fs, fs * 1.5], cellMask, autoCell: reg === 'auto', corticalWidth: p(k, 'cort', 3) * vol.spacing[0] });
  }

  function rowsOf(k, r, t) {
    if (k === 'mito') return r.objects.map(o => ({ t, ...o }));
    if (k === 'cristae') return r.mitochondria.map(x => ({ t, ...x }));
    if (k === 'golgi') return r.cells.length ? r.cells.map(x => ({ t, ...x })) : [{ t, ...r.image }];
    return [{ t, ...r.summary }];
  }

  // Analyse one opened image with every switched-on module. Used for the open image and,
  // file by file, in batch mode, so both follow exactly the same steps.
  async function analyseStack(s, { mods, t3, all, dt, z, t, objs, prox, say = m => studio.message(m, 'busy') }) {
    const ts = all ? Array.from({ length: s.sizeT }, (_, k) => k) : [t];
    const results = {}, acc = {}, lysoFrames = [];
    for (const k of mods) acc[k] = { perFrame: [], rows: [], extra: {}, overlays: new Map(), params: null, prev: null, events: [], transitions: [], changes: [] };
    for (const [n, tt] of ts.entries()) {
      const vols = new Map(), vol = c => { if (!vols.has(c)) vols.set(c, volumeAt(s, c, tt, t3, z)); return vols.get(c); };
      for (const k of mods) {
        say(`Time point ${n + 1} of ${ts.length}: ${MODULES[k].name.toLowerCase()}${t3 ? ' (3-D)' : ''}.`); await pause();
        const c = +q(`#ch-${k}`).value;
        if (k === 'lysosome') { lysoFrames.push(vol(c)); continue; }
        const r = analyseOne(k, vol(c), t3, s, objs), a = acc[k];
        a.params ||= r.parameters;
        a.rows.push(...rowsOf(k, r, tt));
        a.perFrame.push({ frame: tt, time: dt ? round(tt * dt) : null, ...r.summary });
        a.overlays.set(tt, compactOverlay(r, s, t3, k));
        if (k === 'cristae') {
          (a.extra.cristae ||= []).push(...r.cristae.map(x => ({ t: tt, ...x })));
          if (a.prev) a.changes.push(...cristaeDynamics([a.prev, r]).changes.map(x => ({ ...x, from_frame: ts[n - 1], to_frame: tt })));
          a.prev = { mitoLabels: r.mitoLabels, mitochondria: r.mitochondria, summary: r.summary };
        }
        if (k === 'cyto') (a.extra.orientation_histogram ||= []).push(...r.orientation_histogram.map(x => ({ t: tt, ...x })));
        if (k === 'mito') {
          if (a.prev) {
            const d = mitoDynamics([a.prev, r], { minOverlap: p('mito', 'ov', 0.2) });
            a.events.push(...d.events.map(e => ({ ...e, from_frame: ts[n - 1], to_frame: tt })));
            a.transitions.push(...d.transitions.map(e => ({ ...e, from_frame: ts[n - 1], to_frame: tt })));
          }
          a.prev = { labels: r.labels, count: r.count, objects: r.objects, summary: r.summary };
        }
      }
    }
    for (const k of mods) {
      const c = +q(`#ch-${k}`).value;
      if (k === 'lysosome') {
        say('Linking lysosome tracks.'); await pause();
        const out = analyseLysosomes(lysoFrames, { diameter: p(k, 'diam', 4), zDiameter: p(k, 'zdiam', 4), sensitivity: p(k, 'sens', 5), maxDistance: p(k, 'maxd', null), maxGap: p(k, 'gap', 1), minTrackLength: p(k, 'mint', 5), frameInterval: dt, runSpeed: p(k, 'run', null), minRunSteps: p(k, 'runn', 3) });
        const tracks = out.tracks.map(({ points, msd_curve, ...r }) => r);
        results[k] = { kind: k, channel: c, summary: out.summary, rows: tracks, parameters: out.parameters, spots: out.spots,
          tables: { tracks, track_points: out.tracks.flatMap(tr => tr.points.map(pt => ({ track_id: tr.track_id, ...pt }))), per_frame: out.perFrame, msd: out.tracks.flatMap(tr => tr.msd_curve.map(pt => ({ track_id: tr.track_id, ...pt }))),
            trends: Object.entries(trends(out.perFrame, ['count', 'mean_size', 'mean_elongation', 'mean_intensity'], dt)).map(([m, v]) => ({ measurement: m, ...v })) },
          overlay: { tracks: out.tracks.map(tr => ({ motion: tr.motion_class, points: tr.points })) } };
        continue;
      }
      const a = acc[k], last = a.perFrame[a.perFrame.length - 1];
      const keys = Object.keys(last).filter(x => typeof last[x] === 'number' && !['frame', 'time'].includes(x));
      let summary = last;
      if (k === 'mito' && ts.length > 1) {
        const cnt = ty => a.events.filter(e => e.type === ty).length;
        const changed = a.transitions.filter(x => x.class_changed);
        summary = { ...last, time_points: ts.length, fission_events: cnt('fission'), fusion_events: cnt('fusion'), donut_formations: cnt('donut_formation'), donut_openings: cnt('donut_opening'),
          followed_one_to_one: a.transitions.length, class_changes: changed.length, rod_to_punctate: changed.filter(x => x.from_class === 'rod' && x.to_class === 'punctate').length,
          network_to_fragments: changed.filter(x => x.from_class === 'network' && x.to_class !== 'network').length };
      }
      if (k === 'cristae' && ts.length > 1) summary = { ...last, time_points: ts.length, mitochondria_followed: a.changes.length, with_fewer_cristae: a.changes.filter(c => c.cristae_count_change < 0).length, with_more_cristae: a.changes.filter(c => c.cristae_count_change > 0).length };
      results[k] = { kind: k, channel: c, summary, rows: a.rows, parameters: a.params,
        tables: { results: a.rows, per_frame: a.perFrame, ...a.extra, ...(k === 'mito' ? { events: a.events, shape_changes: a.transitions } : {}), ...(k === 'cristae' && ts.length > 1 ? { cristae_changes: a.changes } : {}), ...(ts.length > 1 ? { trends: Object.entries(trends(a.perFrame, keys, dt)).map(([m, v]) => ({ measurement: m, ...v })) } : {}) },
        overlay: { frames: a.overlays } };
    }
    const proxRows = prox ? proximityTable(results, ts, t3, s) : null;
    return { results, proximity: proxRows, ts };
  }

  function settings() {
    const mods = Object.keys(MODULES).filter(on);
    return { mods, t3: q('#org3d').checked, all: q('#orgAllT').checked, dt: num('#orgDt', null) || null, prox: q('#orgProx').checked && !q('#orgProx').disabled };
  }

  async function run() {
    if (q('#orgBatch').checked) return runBatch();
    const s = studio.stack; if (!s || st.running) return;
    const { mods, dt, prox } = settings(); if (!mods.length) return;
    const t3 = three(), all = allT();
    if (mods.includes('lysosome') && !all) { studio.message('Lysosome tracking needs all time points of a time series. Switch on All time points, or switch lysosomes off.', 'error'); return; }
    st.running = true; refresh();
    const t0 = performance.now();
    try {
      const out = await analyseStack(s, { mods, t3, all, dt, z: studio.z, t: studio.t, objs: studio.objects, prox });
      st.batch = null;
      st.proximity = out.proximity;
      st.results = out.results; st.meta = { three: t3, times: out.ts, frameInterval: dt, ms: performance.now() - t0, z: studio.z };
      st.at = { stack: s }; st.stale = false;
      st.tab = mods[0];
      render(); studio.redraw();
      studio.message(`Analysed ${mods.length} organelle${mods.length > 1 ? 's' : ''} in ${(st.meta.ms / 1000).toFixed(1)} s.`);
    } catch (e) {
      studio.message(`Analysis failed: ${e.message}`, 'error'); console.error(e);
    } finally { st.running = false; refresh(); }
  }

  // Batch: the same switched-on modules, channels and settings on every chosen file, one file
  // at a time. Each file is read, analysed and released before the next, so memory stays at
  // one image. Per file: 3-D only when the file has a Z-stack, all time points only when it
  // has several, and the middle plane for 2-D analysis of a Z-stack.
  async function runBatch() {
    const files = [...(q('#orgBatchFiles').files || [])];
    if (st.running) return;
    if (!files.length) { studio.message('Choose the files for the batch first.', 'error'); return; }
    const { mods, t3, all, dt, prox } = settings(); if (!mods.length) return;
    st.running = true; refresh();
    const t0 = performance.now(), batch = { files: files.length, done: 0, tables: {}, proximity: [], errors: [], meta: { three: t3, all, frameInterval: dt, mods } };
    for (const k of mods) batch.tables[k] = { per_file: [], details: [] };
    try {
      for (const [i, f] of files.entries()) {
        const say = m => studio.message(`File ${i + 1} of ${files.length} (${f.name}). ${m}`, 'busy');
        say('Reading.'); await pause();
        let s;
        try { s = await readTiff(await f.arrayBuffer(), { UTIF: window.UTIF, name: f.name }); }
        catch (e) { batch.errors.push({ file: f.name, module: 'all', error: e.message }); continue; }
        const need = Math.max(...mods.map(k => +q(`#ch-${k}`).value)) + 1;
        if (s.sizeC < need) { batch.errors.push({ file: f.name, module: 'all', error: `has ${plural(s.sizeC, 'channel')}, the switched-on modules use channel ${need}` }); continue; }
        const f3 = t3 && s.sizeZ > 1, fAll = all && s.sizeT > 1;
        let use = mods;
        if (mods.includes('lysosome') && !fAll) { batch.errors.push({ file: f.name, module: 'lysosome', error: 'tracking needs a time series; skipped for this file' }); use = mods.filter(k => k !== 'lysosome'); }
        if (!use.length) continue;
        try {
          const out = await analyseStack(s, { mods: use, t3: f3, all: fAll, dt, z: Math.floor(s.sizeZ / 2), t: 0, objs: null, prox, say });
          const dims = `${f3 ? '3-D' : '2-D'}${out.ts.length > 1 ? ' + time' : ''}`;
          for (const [k, r] of Object.entries(out.results)) {
            const chName = s.channels[r.channel]?.name || `Channel ${r.channel + 1}`;
            batch.tables[k].per_file.push({ file: f.name, channel: r.channel + 1, channel_name: chName, analysed_as: dims, ...Object.fromEntries(Object.entries(r.summary).filter(([, v]) => typeof v !== 'object' || v === null)) });
            batch.tables[k].details.push(...r.rows.map(x => ({ file: f.name, ...x })));
            batch.tables[k].parameters ||= r.parameters;
          }
          if (out.proximity) batch.proximity.push(...out.proximity.map(x => ({ file: f.name, ...x })));
          batch.done++;
        } catch (e) { batch.errors.push({ file: f.name, module: use.join(' '), error: e.message }); }
      }
      batch.ms = performance.now() - t0;
      st.batch = batch; st.results = {}; st.meta = null; st.proximity = null; st.stale = false;
      st.tab = mods[0];
      render(); studio.redraw();
      studio.message(`Batch done: ${batch.done} of ${plural(files.length, 'file')} analysed in ${(batch.ms / 1000).toFixed(1)} s${batch.errors.length ? `, ${plural(batch.errors.length, 'problem')} listed under Problems` : ''}.`, batch.errors.length ? 'error' : undefined);
    } catch (e) {
      studio.message(`Batch failed: ${e.message}`, 'error'); console.error(e);
    } finally { st.running = false; refresh(); }
  }

  // Proximity for every ordered pair of switched-on organelles at every time point.
  function proximityTable(results, ts, t3, s) {
    const d = num('#orgProxD', 0.3), rows = [], cal = s.calibration;
    const unit = cal?.x ? 'um' : 'px';
    const masked = Object.keys(results).filter(k => MASK_OF[k]);
    const vol = { w: s.width, h: s.height, d: t3 ? s.sizeZ : 1, spacing: [cal?.x || 1, cal?.y || cal?.x || 1, t3 ? (cal?.z || cal?.x || 1) : (cal?.x || 1)] };
    for (const [n, t] of ts.entries()) {
      const maskOf = k => { const f = results[k].overlay.frames.get(t); return f ? Uint8Array.from(f.code, MASK_OF[k]) : null; };
      for (const b of masked) {
        const B = maskOf(b); if (!B) continue;
        let dtB = null;
        for (const a of Object.keys(results)) {
          if (a === b || a === 'cristae') continue;
          let r;
          if (a === 'lysosome') r = proximity(vol, B, { pointsA: results.lysosome.spots[n], distance: d, dtToB: dtB });
          else if (MASK_OF[a]) r = proximity(vol, B, { maskA: maskOf(a), distance: d, dtToB: dtB });
          else continue;
          dtB = r.dtToB;
          rows.push({ t, from: MODULES[a].name, to: MODULES[b].name, n: r.n, fraction_within: round(r.fraction_within), mean_distance: round(r.mean_distance), median_distance: round(r.median_distance), within_distance: d, unit });
        }
      }
    }
    return rows;
  }

  // Overlay data: in 3-D every plane of the masks (so the overlay follows the Z slider),
  // packed into one byte per voxel.
  function compactOverlay(r, s, t3, kind) {
    const n = s.width * s.height, planes = t3 ? s.sizeZ : 1, code = new Uint8Array(n * planes);
    const set = (arr, v) => { if (!arr) return; for (let i = 0; i < code.length && i < arr.length; i++) if (arr[i]) code[i] = v; };
    if (kind === 'mito') {
      const cls = new Map(r.objects.map(o => [o.object_id, o.class])), names = Object.keys(CLASS_COLOURS);
      for (let i = 0; i < r.labels.length; i++) if (r.labels[i]) code[i] = 1 + names.indexOf(cls.get(r.labels[i]));
      for (let i = 0; i < r.skeleton.length; i++) if (r.skeleton[i]) code[i] = 10;
    } else if (kind === 'cristae') { set(r.mitoLabels, 20); set(r.cristaMask, 21); }
    else if (kind === 'er') { set(r.mask, 30); set(r.sheet, 31); set(r.skeleton, 32); }
    else if (kind === 'golgi') set(r.labels, 40);
    else if (kind === 'cyto') { set(r.filamentMask, 50); set(r.skeleton, 51); }
    return { code, planes };
  }

  const PALETTE = { 10: [255, 255, 255], 20: [110, 110, 110], 21: [255, 61, 245], 30: [46, 230, 107], 31: [61, 242, 255], 32: [255, 210, 61], 40: [255, 140, 0], 50: [120, 200, 255], 51: [255, 255, 255] };
  Object.keys(CLASS_COLOURS).forEach((k, i) => { PALETTE[1 + i] = CLASS_COLOURS[k]; });

  studio.overlays.push(ctx => {
    const s = studio.stack;
    if (!s || st.stale || !st.meta) return;
    const w = s.width, h = s.height;
    let img = null;
    // 2-D results belong to the plane they were measured on
    const planeOk = st.meta.three || s.sizeZ < 2 || studio.z === st.meta.z;
    for (const [k, r] of Object.entries(st.results)) {
      if (k === 'lysosome' || !planeOk || !q(`#show-${k}`).checked) continue;
      const f = r.overlay.frames.get(studio.t) ?? (st.meta.times.length === 1 ? r.overlay.frames.get(st.meta.times[0]) : null);
      if (!f) continue;
      img ||= ctx.createImageData(w, h);
      const px = img.data, off = (st.meta.three ? Math.min(f.planes - 1, studio.z) : 0) * w * h;
      for (let i = 0; i < w * h; i++) {
        const v = f.code[off + i]; if (!v) continue;
        const fillV = v === 10 || v === 21 || v === 31 || v === 32 || v === 51;
        const edge = !fillV && ((i % w === 0) || (i % w === w - 1) || i < w || i >= w * (h - 1) || f.code[off + i - 1] !== v || f.code[off + i + 1] !== v || f.code[off + i - w] !== v || f.code[off + i + w] !== v);
        if (!fillV && !edge) continue;
        const col = PALETTE[v] || [255, 255, 255];
        px[4 * i] = col[0]; px[4 * i + 1] = col[1]; px[4 * i + 2] = col[2]; px[4 * i + 3] = v === 31 ? 120 : 255;
      }
    }
    if (img) { const tmp = new OffscreenCanvas(w, h); tmp.getContext('2d').putImageData(img, 0, 0); ctx.drawImage(tmp, 0, 0); }
    const ly = st.results.lysosome;
    if (ly && q('#show-lysosome').checked) {
      const T = studio.t;
      ctx.save(); ctx.lineWidth = Math.max(1, w / 500);
      for (const tr of ly.overlay.tracks) {
        const pts = tr.points.filter(pt => pt.t <= T); if (!pts.length) continue;
        ctx.strokeStyle = MOTION_COLOURS[tr.motion]; ctx.beginPath();
        pts.forEach((pt, k) => (k ? ctx.lineTo(pt.x + 0.5, pt.y + 0.5) : ctx.moveTo(pt.x + 0.5, pt.y + 0.5))); ctx.stroke();
        const last = pts[pts.length - 1];
        if (last.t === T && (!st.meta.three || Math.abs(last.z - studio.z) <= 1.5)) { ctx.beginPath(); ctx.arc(last.x + 0.5, last.y + 0.5, Math.max(2, w / 200), 0, 2 * Math.PI); ctx.stroke(); }
      }
      ctx.restore();
    }
  });

  function table(rows) {
    const shown = rows.slice(0, 200), cols = shown.length ? [...new Set(shown.flatMap(x => Object.keys(x)))].filter(k => typeof shown[0][k] !== 'object' || shown[0][k] === null).slice(0, 16) : [];
    q('#orgTableWrap').hidden = !shown.length;
    q('#orgTable').innerHTML = shown.length ? `<thead><tr>${cols.map(c => `<th>${esc(c.replace(/_/g, ' '))}</th>`).join('')}</tr></thead><tbody>${shown.map(x => `<tr>${cols.map(c => `<td>${esc(fmt(x[c]))}</td>`).join('')}</tr>`).join('')}</tbody>` : '';
  }

  function renderBatch() {
    const b = st.batch; q('#orgResults').hidden = false;
    const tabs = [...Object.keys(b.tables), ...(b.proximity.length ? ['proximity'] : []), ...(b.errors.length ? ['problems'] : [])];
    if (!tabs.includes(st.tab)) st.tab = tabs[0];
    const name = k => (k === 'proximity' ? 'Proximity' : k === 'problems' ? `Problems (${b.errors.length})` : MODULES[k].name);
    q('#orgTabs').innerHTML = tabs.map(k => `<button type="button" class="st-tab" role="tab" data-tab="${k}" aria-selected="${k === st.tab}">${esc(name(k))}</button>`).join('');
    const items = [['Batch', `${b.done} of ${plural(b.files, 'file')} analysed`], ['Time', `${(b.ms / 1000).toFixed(1)} s`], ['Settings', `${b.meta.three ? '3-D where the file has a Z-stack' : '2-D (middle plane of a Z-stack)'}${b.meta.all ? ', all time points' : ', first time point'}`]];
    let rows, exports;
    if (st.tab === 'proximity') { rows = b.proximity; exports = { proximity: rows }; }
    else if (st.tab === 'problems') { rows = b.errors; exports = { problems: rows }; }
    else { rows = b.tables[st.tab].per_file; exports = { per_file: rows, details: b.tables[st.tab].details }; items.push(['Rows', `${plural(rows.length, 'file')}, ${b.tables[st.tab].details.length.toLocaleString('en')} detail rows`]); }
    q('#orgSummary').innerHTML = items.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(String(v))}</dd>`).join('');
    table(rows);
    q('#orgExports').innerHTML = Object.keys(exports).filter(k => exports[k]?.length).map(k => `<button class="ws-btn ghost small" type="button" data-csv="${k}">${esc(k.replace(/_/g, ' '))} CSV</button>`).join('') + '<button class="ws-btn ghost small" type="button" id="orgJson">Settings, all modules (JSON)</button>';
    q('#orgStale').hidden = true;
    q('#orgDefs').innerHTML = MODULES[st.tab] ? Object.entries(MODULES[st.tab].defs).map(([k, v]) => `<dt>${esc(k.replace(/_/g, ' '))}</dt><dd>${esc(typeof v === 'string' ? v : JSON.stringify(v))}</dd>`).join('') : '';
  }

  function render() {
    if (st.batch) return renderBatch();
    const keys = Object.keys(st.results); q('#orgResults').hidden = !keys.length; if (!keys.length) return;
    const tabs = [...keys, ...(st.proximity ? ['proximity'] : [])];
    if (!tabs.includes(st.tab)) st.tab = tabs[0];
    q('#orgTabs').innerHTML = tabs.map(k => `<button type="button" class="st-tab" role="tab" data-tab="${k}" aria-selected="${k === st.tab}">${esc(k === 'proximity' ? 'Proximity' : MODULES[k].name)}</button>`).join('');
    const dims = `${st.meta.three ? '3-D' : '2-D'}${st.meta.times.length > 1 ? ` + time (${st.meta.times.length} points)` : ''}`;
    let summaryItems, rows, tables;
    if (st.tab === 'proximity') {
      summaryItems = [['Dimensions', dims], ['Pairs', new Set(st.proximity.map(r => `${r.from}>${r.to}`)).size], ['Close means within', `${st.proximity[0]?.within_distance ?? ''} ${st.proximity[0]?.unit ?? ''}`]];
      rows = st.proximity; tables = { proximity: st.proximity };
    } else {
      const r = st.results[st.tab], chName = studio.stack.channels[r.channel]?.name || `Channel ${r.channel + 1}`;
      const skip = new Set(['size_unit', 'length_unit', 'fragmentation_unit', 'speed_unit', 'density_unit', 'dimensions', 'frame', 'time']);
      const units = ['size_unit', 'length_unit', 'speed_unit'].filter(k => r.summary[k]).map(k => `${k.replace('_unit', '')}: ${r.summary[k]}`).join(', ');
      summaryItems = [['Channel', `${r.channel + 1}. ${chName}`], ['Dimensions', dims], ['Units', units || 'pixels'], ...Object.entries(r.summary).filter(([k, v]) => !skip.has(k) && v != null && typeof v !== 'object').map(([k, v]) => [k.replace(/_/g, ' '), fmt(v)])];
      rows = r.rows; tables = r.tables;
    }
    q('#orgSummary').innerHTML = summaryItems.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(String(v))}</dd>`).join('');
    const shown = rows.slice(0, 200), cols = shown.length ? Object.keys(shown[0]).filter(k => typeof shown[0][k] !== 'object' || shown[0][k] === null).slice(0, 14) : [];
    q('#orgTableWrap').hidden = !shown.length;
    q('#orgTable').innerHTML = shown.length ? `<thead><tr>${cols.map(c => `<th>${esc(c.replace(/_/g, ' '))}</th>`).join('')}</tr></thead><tbody>${shown.map(x => `<tr>${cols.map(c => `<td>${esc(fmt(x[c]))}</td>`).join('')}</tr>`).join('')}</tbody>` : '';
    q('#orgExports').innerHTML = Object.keys(tables).filter(k => tables[k]?.length).map(k => `<button class="ws-btn ghost small" type="button" data-csv="${k}">${esc(k.replace(/_/g, ' '))} CSV</button>`).join('') + '<button class="ws-btn ghost small" type="button" id="orgJson">Settings, all modules (JSON)</button>';
    q('#orgStale').hidden = !st.stale;
    q('#orgDefs').innerHTML = (st.tab === 'proximity'
      ? [['fraction within', 'Share of the first organelle (voxels of its mask, or lysosome centres) lying within the chosen distance of the second'], ['mean distance', 'Mean distance from the first organelle to the nearest voxel of the second. Proximity in light microscopy is not proof of a membrane contact site.']]
      : Object.entries(MODULES[st.tab].defs)).map(([k, v]) => `<dt>${esc(k.replace(/_/g, ' '))}</dt><dd>${esc(typeof v === 'string' ? v : JSON.stringify(v))}</dd>`).join('');
  }

  q('#orgTabs').addEventListener('click', ev => { const k = ev.target.dataset?.tab; if (k) { st.tab = k; render(); } });
  q('#orgExports').addEventListener('click', ev => {
    if (st.batch) {
      const b = st.batch, key = ev.target.dataset?.csv;
      if (key) {
        const rows = st.tab === 'proximity' ? b.proximity : st.tab === 'problems' ? b.errors : b.tables[st.tab][key];
        studio.download(`batch_${st.tab}_${key}.csv`, toCsv(rows, [...new Set(rows.flatMap(x => Object.keys(x)))].filter(c => rows.every(x => typeof x[c] !== 'object' || x[c] === null))), 'text/csv');
      }
      if (ev.target.id === 'orgJson') studio.download('batch_organelles.json', JSON.stringify({
        software: SOFTWARE, kind: 'organelles_batch', status: 'Experimental', created: new Date().toISOString(),
        files: b.files, analysed: b.done, problems: b.errors, settings: { ...b.meta, proximity_within: b.proximity.length ? num('#orgProxD', 0.3) : null },
        modules: Object.fromEntries(Object.entries(b.tables).map(([k, tb]) => [k, { module: `${MODULES[k].name}: ${MODULES[k].label}`, channel: +q(`#ch-${k}`).value, parameters: tb.parameters ?? null, definitions: MODULES[k].defs }])),
        limitations: ['Checked on synthetic images and against SciPy and scikit-image only. Not validated on annotated real images.', 'Every file was analysed with the same channels and settings. Check that the channels mean the same thing in every file.', 'Proximity in light microscopy is not proof of a membrane contact site.'],
      }, null, 2) + '\n', 'application/json');
      return;
    }
    if (!st.meta) return;
    if (st.stale) { studio.message('The image changed. Run the analysis again first.', 'error'); return; }
    const key = ev.target.dataset?.csv;
    if (key) {
      const r = st.results[st.tab], src = st.tab === 'proximity' ? st.proximity : r.tables[key];
      const rows = src.map(x => ({ image: studio.stack.source?.name, ...(r ? { channel: r.channel + 1 } : {}), ...x }));
      studio.download(`${base()}_${st.tab}_${key}.csv`, toCsv(rows, [...new Set(rows.flatMap(x => Object.keys(x)))].filter(c => typeof rows[0][c] !== 'object' || rows[0][c] === null)), 'text/csv');
    }
    if (ev.target.id === 'orgJson') studio.download(`${base()}_organelles.json`, JSON.stringify({
      software: SOFTWARE, kind: 'organelles', status: 'Experimental', created: new Date().toISOString(),
      image: { name: studio.stack.source?.name, sha256: studio.stack.source?.sha256, calibration: studio.stack.calibration, processing_steps: studio.stack.history.map(h => h.operation) },
      analysis: { dimensions: st.meta.three ? '3-D' : '2-D', time_points: st.meta.times, frame_interval_s: st.meta.frameInterval, z_plane: st.meta.three ? null : st.meta.z, proximity_within: st.proximity ? num('#orgProxD', 0.3) : null },
      modules: Object.fromEntries(Object.entries(st.results).map(([k, r]) => [k, { module: `${MODULES[k].name}: ${MODULES[k].label}`, channel: r.channel, channel_name: studio.stack.channels[r.channel]?.name ?? null, summary: r.summary, parameters: r.parameters, definitions: MODULES[k].defs }])),
      limitations: ['Checked on synthetic images and against SciPy and scikit-image only. Not validated on annotated real images.', 'Results depend on segmentation and on the parameters shown.', 'Skeleton lengths sum voxel steps and read about 5 % long on curved paths.', 'Proximity in light microscopy is not proof of a membrane contact site.'],
    }, null, 2) + '\n', 'application/json');
  });

  root.addEventListener('change', ev => {
    if (ev.target.id === 'cristae-cmin') ev.target.dataset.touched = '1';
    if (ev.target.id?.startsWith('show-')) { studio.redraw(); return; }
    refresh();
  });
  q('#orgRun').addEventListener('click', run);
  studio.onChange(() => { if (st.meta && st.at?.stack !== studio.stack) { st.stale = true; render(); } gate(); });
  gate();
}
