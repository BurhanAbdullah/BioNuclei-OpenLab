// Image Studio page controller. Wires the interface to the tested engine
// modules. All processing happens in this browser tab.

import { readImage, IMAGE_NAME } from './formats.js?v=20f6b35f5d';
import { readZarr, storeFromFiles } from './zarr.js?v=87900c4da4';
import { getPlane, planeStats, describe, StudioError, typeRange, SOFTWARE, plural, derive, DEFAULT_COLORS } from './stack.js?v=d332d25910';
import { groupChannelFiles, mergeField, renameChannels, standardFour, dyeOfName, detectDye } from './channels.js?v=089ddd369c';
import { adjustPlane } from './transmitted.js?v=b4de9652b8';
import { mountTour } from './tour.js?v=682f8f082e';
import { mountLayers } from './layers.js?v=ac3b2478cc';
import { mountPalette } from './palette.js?v=7771d3f5e8';
import { mountLayout } from './layout.js?v=8edaafd093';
import { mountShell } from './shell.js?v=ed5c1ab650';
import { mountBench } from './bench.js?v=81657ae999';
import { setCalibration } from './calibration.js?v=38cd72df6e';
import { mountWorkstation } from './workstation.js?v=aa04ce41c3';
import { buildSession, parseSession, replaySession } from './session.js?v=302631ab1a';
import { runTask } from './offload.js?v=70500ee1ed';
import { crop, cropZT, splitChannel, mergeChannels, reinterpretPages, project, backgroundPreview, BACKGROUND_METHODS, estimateSeconds } from './ops.js?v=f2ec1e681d';
import { renderComposite, histogram, autoRange, windowFromBC, bcFromWindow } from './display.js?v=62d025bec9';
import { renderFigure } from './figure.js?v=e120c97f7a';
import { writeTiff, writeOmeTiff, provenanceJson } from './export.js?v=4455f3011c';

const $ = id => document.getElementById(id);
const state = { original: null, current: null, versions: [], redo: [], compare: false, compareDisplay: null, display: [], z: 0, t: 0, zoom: null, cropping: false, sel: null, bgPreview: false, tlPreview: false, previewCache: null, listeners: [] };
export const studio = {
  get stack() { return state.current; },
  get z() { return state.z; },
  get t() { return state.t; },
  get display() { return state.display; },
  // A module that loads after an image was opened learns about it straight away.
  onChange(fn) { state.listeners.push(fn); if (state.current) fn(state.current); },
  redraw: () => draw(),
  // Display zoom: null means fit to the viewer. Listeners hear every change (scale bar).
  get scale() { return state.current ? currentScale() : null; },
  setZoom(z) { state.zoom = z; applyZoom(); },
  zoomListeners: [],
  onZoom(fn) { this.zoomListeners.push(fn); },
  // Scroll the viewer so image pixel (x, y) is in the middle, zooming in first if the view is smaller than minScale.
  centreOn(x, y, minScale = null) {
    if (!state.current) return;
    if (minScale && currentScale() < minScale) { state.zoom = minScale; applyZoom(); }
    const wrap = $('canvasWrap'), canvas = $('studioCanvas'), sc = currentScale();
    wrap.scrollTo({ left: canvas.offsetLeft + x * sc - wrap.clientWidth / 2, top: canvas.offsetTop + y * sc - wrap.clientHeight / 2 });
    syncOverlay();
  },
  // Apply a recorded operation to the current image, with undo, history and status messages.
  apply: (label, fn, options) => applyOp(label, fn, options),
  // Run a heavy task from tasks.js in a Web Worker with a Cancel button. Resolves to the
  // result, or to null after a cancel or an error (the status line then says which).
  task: (label, op, args) => busy(label, signal => runTask(op, args, { signal }), { cancellable: true }),
  overlay: null, // set by the foci module to draw on top of the image
  overlays: [], // further drawing functions, in order (the morphology module adds one)
  // Segmented objects shared between modules: { labels, count, width, height, source }.
  objects: null,
  // Display settings of one channel, changed from outside the Channels panel (the Layers panel).
  setDisplay(c, patch) { const d = state.display[c]; if (!d) return; Object.assign(d, patch); if (d.min >= d.max) d.max = d.min + 1; buildChannels(); draw(); },
  autoDisplay(c) { const s = state.current; if (!s) return; const [min, max] = autoRange(getPlane(s, { c, z: state.z, t: state.t })); this.setDisplay(c, { min, max }); },
  drawListeners: [], // called after every redraw
  onDraw(fn) { this.drawListeners.push(fn); },
  objectListeners: [],
  setObjects(o) { this.objects = o; this.objectListeners.forEach(fn => fn(o)); },
  onObjects(fn) { this.objectListeners.push(fn); },
  // Only one module acts on image clicks at a time.
  clickOwner: null,
  claimClick(name) { this.clickOwner = name; document.dispatchEvent(new CustomEvent('studio-click-owner', { detail: name })); },
  message: (text, kind) => message(text, kind),
  openStack: stack => setOriginal(stack),
  download: (name, data, type) => download(name, data, type),
  canvasToImage: (ev) => canvasToImage(ev),
  canvas: () => $('studioCanvas'),
};
window.BioNucleiStudio = studio;

function message(text, kind = '') {
  const el = $('studioMsg');
  el.hidden = !text;
  el.className = 'st-msg' + (kind ? ` is-${kind}` : '');
  el.textContent = text || '';
}

// The operation that the Cancel button stops, if any.
let activeCancel = null;

async function busy(label, work, { cancellable = false } = {}) {
  message(label, 'busy');
  document.body.setAttribute('aria-busy', 'true');
  const controller = cancellable ? new AbortController() : null;
  const cancelBtn = $('studioCancel');
  if (controller) { activeCancel = controller; if (cancelBtn) cancelBtn.hidden = false; }
  await new Promise(r => setTimeout(r, 30));
  try {
    const out = await work(controller?.signal);
    message('');
    return out;
  } catch (e) {
    if (e.name === 'CancelledError') { message(e.message, 'warn'); return null; }
    message(e instanceof StudioError ? `${e.message}${e.advice ? ' ' + e.advice : ''}` : `Something went wrong: ${e.message}`, 'error');
    if (!(e instanceof StudioError)) console.error(e);
    return null;
  } finally {
    if (controller) { activeCancel = null; if (cancelBtn) cancelBtn.hidden = true; }
    document.body.removeAttribute('aria-busy');
  }
}

function setStep(step) {
  document.querySelectorAll('#studioSteps li').forEach(li => {
    const order = ['open', 'inspect', 'process', 'regions', 'morph', 'foci', 'chromatin', 'organelles', 'tracking', 'molecules', 'phenotype', 'spatial', 'view3d', 'batch', 'export'];
    li.classList.toggle('is-active', li.dataset.step === step);
    const at = order.indexOf(li.dataset.step); // tools outside the step order are never "done"
    li.classList.toggle('is-done', at >= 0 && at < order.indexOf(step));
  });
}

// ---------- opening ----------

async function openBuffer(buffer, name, series = 0) {
  return readImage(buffer, { UTIF: window.UTIF, name, series }); // TIFF, OME-TIFF, ND2, CZI or LIF, by the file's first bytes
}

async function openFile(file, series = 0) {
  const stack = await busy(`Reading ${file.name}…`, async () => openBuffer(await file.arrayBuffer(), file.name, series));
  if (stack) { state.nextFile = file; setOriginal(stack); }
}

// A LIF file holds several series; the picker reopens the same file with another one.
function showSeries(stack) {
  const names = stack.source?.seriesNames || [], box = $('seriesBox'); if (!box) return;
  box.hidden = names.length < 2 || !state.file;
  if (box.hidden) return;
  $('seriesPick').replaceChildren(...names.map((n, i) => new Option(`${i + 1}. ${n}`, i)));
  $('seriesPick').value = String(stack.source.seriesIndex ?? 0);
  $('seriesSay').textContent = `${names.length} series. Choosing another starts again from that series; save a session first to keep your steps.`;
}

// Several files at once: the channel files of one field (field01_DAPI.tif, field01_FITC.tif, ...),
// merged into one image in wavelength order and named by dye.
// OME-Zarr is a folder: a list of files with their paths inside it.
async function openZarr(files, series = 0) {
  const stack = await busy('Reading the OME-Zarr folder…', async () => readZarr(storeFromFiles(files), { series }));
  if (stack) { state.nextFile = { zarr: files }; setOriginal(stack); }
}

// A folder dropped on the page: walk it (the entries must be taken during the drop event itself).
function droppedFolder(e) {
  const entries = [...(e.dataTransfer?.items || [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length || !entries.some(en => en.isDirectory)) return null;
  const walk = async en => {
    if (en.isFile) {
      const f = await new Promise((ok, no) => en.file(ok, no));
      return [{ name: f.name, size: f.size, webkitRelativePath: en.fullPath.replace(/^\//, ''), arrayBuffer: () => f.arrayBuffer() }];
    }
    const reader = en.createReader(), out = [];
    for (;;) {
      const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
      if (!batch.length) break;
      for (const b of batch) out.push(...await walk(b));
    }
    return out;
  };
  return (async () => (await Promise.all(entries.map(walk))).flat())();
}

function handleDrop(e) {
  const folder = droppedFolder(e);
  if (folder) { folder.then(files => openZarr(files)).catch(err => message(`The folder could not be read: ${err.message}`, 'error')); return; }
  const files = [...e.dataTransfer.files]; if (files.length) openFiles(files);
}

async function openFiles(list) {
  const files = [...list].filter(f => IMAGE_NAME.test(f.name));
  if (!files.length) { message('Drop a TIFF, OME-TIFF, ND2, CZI or LIF file.', 'warn'); return; }
  if (files.length === 1) return openFile(files[0]);
  const result = await busy(`Reading ${files.length} files…`, async () => {
    const g = groupChannelFiles(files.map(f => f.name));
    let members, name, note = '';
    if (g.fields.length) {
      const f = g.fields[0]; members = f.members; name = f.key || files[f.members[0].index].name;
      if (g.fields.length > 1) note = ` You chose ${g.fields.length} fields; this is the first. Batch measures them all.`;
      const left = g.singles.length;
      if (left && g.fields.length === 1) note += ` ${plural(left, 'file')} without a dye in the name ${left === 1 ? 'was' : 'were'} not added.`;
    } else {
      if (files.length > 8) throw new StudioError('Choose the channel files of one field, up to eight.', 'To measure many images, use Batch.');
      // No dye in the names: combine in name order and name each channel by its file.
      members = files.map((f, index) => ({ index, name: f.name, dye: { name: f.name.replace(/\.(ome\.)?tiff?$/i, '').slice(0, 60), color: DEFAULT_COLORS[index % DEFAULT_COLORS.length] } }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
      members.forEach((m, i) => { m.dye.color = DEFAULT_COLORS[i % DEFAULT_COLORS.length]; });
      name = members[0].name;
      note = ' The file names do not say which dye each file holds, so the channels are in file-name order and named by file. Rename them under Process, Channels.';
    }
    const stacks = [];
    for (const m of members) stacks.push(await openBuffer(await files[m.index].arrayBuffer(), files[m.index].name));
    return { stack: await mergeField(stacks, members, name), note, problems: g.problems };
  });
  if (!result) return;
  setOriginal(result.stack);
  const s = result.stack;
  message(`Opened ${s.source.name}: ${plural(s.sizeC, 'channel')} (${s.channels.map(c => c.name).join(', ')}) from ${plural(s.source.files.length, 'file')}, ${s.width} × ${s.height} px.${result.note}${result.problems.length ? ' ' + result.problems.join(' ') : ''}`);
}

async function openSample() {
  const stack = await busy('Loading the sample image…', async () => {
    const r = await fetch('assets/showcase/sample_bbbc039.tif');
    if (!r.ok) throw new StudioError(`The sample image could not be downloaded (HTTP ${r.status}).`);
    return openBuffer(await r.arrayBuffer(), 'BBBC039_sample_U2OS_Hoechst.tif');
  });
  if (stack) setOriginal(stack);
}

function setOriginal(stack) {
  state.original = stack;
  state.file = state.nextFile || null; state.nextFile = null; // only a single opened file can be reopened with another series
  state.tlPreview = false; state.bgPreview = false;
  for (const id of ['tlPreview', 'bgPreview']) { $(id).setAttribute('aria-pressed', 'false'); $(id).textContent = 'Preview on this plane'; }
  state.versions = []; state.redo = [];
  $('studioWork').hidden = false; // show first so the viewer has a width to fit to
  setCurrent(stack, true);
  setStep('inspect');
  showSeries(stack);
  message(`Opened ${stack.source.name}: ${stack.width} × ${stack.height} px, ${plural(stack.sizeC, 'channel')}, ${plural(stack.sizeZ, 'Z plane')}, ${plural(stack.sizeT, 'time point')}.`);
}

function setCurrent(stack, resetDisplay = false) {
  const sameChannels = state.current && state.current.sizeC === stack.sizeC && state.current.dtype === stack.dtype;
  state.current = stack;
  state.z = Math.min(state.z, stack.sizeZ - 1);
  state.t = Math.min(state.t, stack.sizeT - 1);
  state.previewCache = null;
  if (resetDisplay || !sameChannels) state.display = stack.channels.map((ch, c) => {
    const [min, max] = autoRange(getPlane(stack, { c, z: Math.floor(stack.sizeZ / 2), t: 0 }));
    return { visible: true, color: ch.color, min, max, gamma: 1, opacity: 1 };
  });
  state.z = resetDisplay ? Math.floor(stack.sizeZ / 2) : state.z;
  buildSliders(); buildChannels(); buildMeta(); buildProcess(); buildHistory();
  $('undoBtn').disabled = !state.versions.length;
  $('redoBtn').disabled = !state.redo.length;
  setCompare(false);
  $('compareBtn').disabled = !state.versions.length;
  $('resetBtn').disabled = state.current === state.original;
  $('sessionSave').disabled = !state.current;
  draw();
  state.listeners.forEach(fn => fn(stack));
}

async function applyOp(label, fn, options) {
  const before = state.current;
  const out = await busy(label, fn, options);
  if (!out) return;
  state.versions.push(before);
  state.redo = [];
  setCurrent(out);
  if (!options?.stay) setStep('process'); // a tool that applies a step for its own use keeps its panel open
  message(`${out.history.at(-1).operation.replace(/_/g, ' ')} applied. Undo or reset to go back.`);
  return out;
}

// ---------- drawing ----------

// The stack shown in the viewer: the current version, or the previous one while comparing.
function viewStack() { return state.compare && state.versions.length ? state.versions.at(-1) : state.current; }

function currentPlanes() {
  const s = viewStack(), z = Math.min(state.z, s.sizeZ - 1), t = Math.min(state.t, s.sizeT - 1);
  return s.channels.map((_, c) => getPlane(s, { c, z, t }));
}

function setCompare(on) {
  state.compare = on && state.versions.length > 0;
  const prev = state.versions.at(-1);
  // The previous version gets its own automatic display range, so both versions are judged on equal terms.
  state.compareDisplay = state.compare ? prev.channels.map((ch, c) => {
    const [min, max] = autoRange(getPlane(prev, { c, z: Math.min(state.z, prev.sizeZ - 1), t: Math.min(state.t, prev.sizeT - 1) }));
    const d = state.display[c] || {};
    return { visible: d.visible ?? true, color: d.color || ch.color, min, max, gamma: 1, opacity: d.opacity ?? 1 };
  }) : null;
  $('compareBtn').setAttribute('aria-pressed', String(state.compare));
  $('compareBtn').textContent = state.compare ? 'Show current version' : 'Compare with previous version';
  $('canvasWrap').classList.toggle('is-comparing', state.compare);
  $('viewTitle').textContent = state.compare ? 'Image (previous version, before the last operation)' : 'Image';
}

function tlOptions() {
  const m = $('tlFlatMethod').value;
  return { flatten: m ? (m === 'surface' ? 1 : +$('tlFlatSize').value) : 0, flattenMethod: m || 'gaussian', invert: $('tlInvert').checked, localContrast: $('tlLocal').checked ? +$('tlLocalSize').value : 0 };
}

function previewPlanes() {
  const planes = currentPlanes();
  if (state.tlPreview && +$('tlChannel').value < planes.length) {
    const c = +$('tlChannel').value, o = tlOptions(), key = `tl|${c}|${JSON.stringify(o)}|${state.z}|${state.t}`;
    if (state.previewCache && state.previewCache.key === key) return state.previewCache.planes;
    const s = state.current, out = planes.slice();
    if (o.flatten || o.invert || o.localContrast) out[c] = adjustPlane(planes[c], s.width, s.height, o);
    const [min, max] = autoRange(out[c]);
    state.previewCache = { key, planes: out, tlRange: { c, min, max } };
    return out;
  }
  if (!state.bgPreview) return planes;
  const method = $('bgMethod').value, size = +$('bgSize').value;
  const chosen = selectedBgChannels();
  const key = `${method}|${size}|${state.z}|${state.t}|${chosen.join(',')}`;
  if (state.previewCache && state.previewCache.key === key) return state.previewCache.planes;
  const s = state.current;
  const out = planes.map((p, c) => {
    if (!chosen.includes(c)) return p;
    const bg = backgroundPreview(p, s.width, s.height, { method, size });
    const r = new Float32Array(p.length);
    for (let i = 0; i < p.length; i++) r[i] = Math.max(0, p[i] - bg[i]);
    return r;
  });
  state.previewCache = { key, planes: out };
  return out;
}

function draw() {
  if (!state.current) return;
  const s = viewStack();
  const canvas = $('studioCanvas'), overlay = $('overlayCanvas');
  if (canvas.width !== s.width || canvas.height !== s.height) {
    canvas.width = overlay.width = s.width; canvas.height = overlay.height = s.height;
    state.zoom = null;
  }
  applyZoom();
  const shown = previewPlanes(), tl = state.tlPreview && state.previewCache?.tlRange;
  const settings = state.compare ? state.compareDisplay : state.bgPreview ? state.display.map(d => ({ ...d, min: 0, max: Math.max(1, d.max - d.min) }))
    : tl ? state.display.map((d, c) => c === tl.c ? { ...d, min: tl.min, max: tl.max, gamma: 1 } : d) : state.display;
  const rgba = renderComposite(shown, settings, s.width, s.height);
  canvas.getContext('2d').putImageData(new ImageData(rgba, s.width, s.height), 0, 0);
  syncOverlay();
  drawOverlay();
  studio.drawListeners.forEach(fn => fn());
}

// Display scale only. Fit scales the image to the viewer, small images included.
function fitScale() {
  const s = viewStack(), wrap = $('canvasWrap');
  // On wide screens the viewer has a fixed height, so fit to it. Elsewhere the page scrolls.
  const boxed = window.matchMedia('(min-width:1200px)').matches && wrap.clientHeight > 200;
  const css = getComputedStyle(wrap), px = v => parseFloat(v) || 0, cap = px(css.maxHeight);
  const padX = px(css.paddingLeft) + px(css.paddingRight), padY = px(css.paddingTop) + px(css.paddingBottom);
  const availW = Math.max(100, wrap.clientWidth - padX);
  // Below that width the viewer grows to a maximum height. Fit stays inside it, so nothing scrolls.
  const availH = boxed ? wrap.clientHeight - padY : Math.max(200, Math.min(window.innerHeight * 0.7, (cap || Infinity) - padY));
  return Math.min(availW / s.width, availH / s.height);
}
function currentScale() { return state.zoom ?? fitScale(); }

// Refit when the viewer's width changes (first layout, window resize, sidebar
// collapse). Only in Fit mode, and only on width, so the canvas height cannot loop.
let lastWrapWidth = 0;
new ResizeObserver(entries => {
  const width = Math.round(entries[0].contentRect.width);
  if (width && width !== lastWrapWidth) { lastWrapWidth = width; if (state.current && state.zoom == null) applyZoom(); }
}).observe($('canvasWrap'));
// Zoom by a factor and keep one place still: the pointer, or the middle of the viewer.
function zoomBy(factor, at = null) {
  const wrap = $('canvasWrap'), canvas = $('studioCanvas'), w = wrap.getBoundingClientRect(), x = at ? at.x - w.left : wrap.clientWidth / 2, y = at ? at.y - w.top : wrap.clientHeight / 2;
  const a = canvas.getBoundingClientRect(), fx = (x + w.left - a.left) / a.width, fy = (y + w.top - a.top) / a.height;
  state.zoom = Math.max(0.05, Math.min(32, currentScale() * factor)); applyZoom();
  const b = canvas.getBoundingClientRect();
  wrap.scrollLeft += b.left + fx * b.width - w.left - x; wrap.scrollTop += b.top + fy * b.height - w.top - y;
}
function applyZoom() {
  if (!state.current) return;
  const scale = currentScale(), canvas = $('studioCanvas'), v = viewStack();
  canvas.style.width = `${Math.round(v.width * scale)}px`;
  canvas.style.height = `${Math.round(v.height * scale)}px`;
  $('zoomLevel').textContent = `${Math.round(scale * 100)}%`;
  syncOverlay();
  studio.zoomListeners.forEach(fn => fn(scale));
}

function syncOverlay() {
  const canvas = $('studioCanvas'), overlay = $('overlayCanvas');
  const r = canvas.getBoundingClientRect(), w = $('canvasWrap').getBoundingClientRect();
  Object.assign(overlay.style, { left: `${r.left - w.left + $('canvasWrap').scrollLeft}px`, top: `${r.top - w.top + $('canvasWrap').scrollTop}px`, width: `${r.width}px`, height: `${r.height}px` });
}

function drawOverlay() {
  const ctx = $('overlayCanvas').getContext('2d');
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (!state.compare) {
    for (const fn of studio.overlays) fn(ctx);
    if (typeof studio.overlay === 'function') studio.overlay(ctx);
  }
  if (state.sel) {
    const { x, y, width, height } = state.sel;
    ctx.save(); ctx.strokeStyle = '#ffd23d'; ctx.lineWidth = Math.max(1, state.current.width / 400); ctx.setLineDash([6, 4]);
    ctx.strokeRect(x + 0.5, y + 0.5, width, height); ctx.restore();
  }
}

function canvasToImage(ev) {
  const canvas = $('studioCanvas'), r = canvas.getBoundingClientRect();
  const x = Math.floor((ev.clientX - r.left) / r.width * canvas.width);
  const y = Math.floor((ev.clientY - r.top) / r.height * canvas.height);
  return { x: Math.max(0, Math.min(canvas.width - 1, x)), y: Math.max(0, Math.min(canvas.height - 1, y)) };
}

// ---------- panels ----------

function buildSliders() {
  const s = state.current;
  $('zWrap').hidden = s.sizeZ < 2; $('tWrap').hidden = s.sizeT < 2;
  $('zSlider').max = s.sizeZ - 1; $('zSlider').value = state.z; $('zOut').textContent = `${state.z + 1} / ${s.sizeZ}`;
  $('tSlider').max = s.sizeT - 1; $('tSlider').value = state.t; $('tOut').textContent = `${state.t + 1} / ${s.sizeT}`;
}

function fmt(v) {
  if (!Number.isFinite(v)) return 'n/a';
  return Math.abs(v) >= 100 || Number.isInteger(v) ? Math.round(v).toLocaleString() : v.toPrecision(4);
}

function buildChannels() {
  const s = state.current, list = $('channelList');
  list.innerHTML = '';
  s.channels.forEach((ch, c) => {
    const d = state.display[c];
    const plane = getPlane(s, { c, z: state.z, t: state.t });
    const st = planeStats(plane);
    const [tlo, thi] = typeRange(s.dtype);
    const lo = Number.isFinite(tlo) ? Math.min(tlo, st.min) : st.min, hi = Number.isFinite(thi) ? Math.max(st.max, Math.min(thi, st.max * 1.05 + 1)) : st.max;
    const step = s.dtype === 'float32' ? (hi - lo) / 1000 || 0.001 : 1;
    const card = document.createElement('div');
    card.className = 'st-ch';
    card.innerHTML = `
      <div class="st-ch-head">
        <input type="checkbox" ${d.visible ? 'checked' : ''} aria-label="Show ${escapeHtml(ch.name)}">
        <b>${escapeHtml(ch.name)}</b>
        <input type="color" value="${d.color}" aria-label="Display colour for ${escapeHtml(ch.name)}">
        <button class="ws-btn ghost small" type="button">Auto</button>
      </div>
      <canvas width="256" height="46" aria-label="Histogram of ${escapeHtml(ch.name)}"></canvas>
      <div class="st-ch-controls">
        <span>Min</span><input type="range" data-k="min" min="${lo}" max="${hi}" step="${step}" value="${d.min}" aria-label="Display minimum"><output>${fmt(d.min)}</output>
        <span>Max</span><input type="range" data-k="max" min="${lo}" max="${hi}" step="${step}" value="${d.max}" aria-label="Display maximum"><output>${fmt(d.max)}</output>
        <span>Gamma</span><input type="range" data-k="gamma" min="0.2" max="3" step="0.05" value="${d.gamma}" aria-label="Display gamma"><output>${d.gamma.toFixed(2)}</output>
        <span>Brightness</span><input type="range" data-bc="b" min="0" max="100" step="0.5" aria-label="Display brightness"><output></output>
        <span>Contrast</span><input type="range" data-bc="c" min="0" max="100" step="0.5" aria-label="Display contrast"><output></output>
        <span>Opacity</span><input type="range" data-k="opacity" min="0" max="1" step="0.05" value="${d.opacity ?? 1}" aria-label="Channel opacity in the composite"><output>${Math.round((d.opacity ?? 1) * 100)}%</output>
      </div>
      <div class="st-row"><button class="ws-btn ghost small" type="button" data-reset>Reset display</button><span class="ws-fine">Display only. Pixel values do not change.</span></div>
      <p class="ws-fine">Plane range ${fmt(st.min)} to ${fmt(st.max)}, mean ${fmt(st.mean)}</p>`;
    const [vis, color, auto] = [card.querySelector('input[type=checkbox]'), card.querySelector('input[type=color]'), card.querySelector('.st-ch-head button')];
    // Keep every slider in step with the display window (min and max are the source of truth).
    const sync = () => {
      const [b, k] = bcFromWindow(lo, hi, d.min, d.max);
      const set = (sel, v, text) => { const el = card.querySelector(sel); el.value = v; el.nextElementSibling.textContent = text; };
      set('[data-k=min]', d.min, fmt(d.min)); set('[data-k=max]', d.max, fmt(d.max));
      set('[data-bc=b]', b, `${Math.round(b)}`); set('[data-bc=c]', k, `${Math.round(k)}`);
    };
    card.querySelectorAll('input[data-bc]').forEach(r => {
      r.oninput = () => {
        const b = +card.querySelector('[data-bc=b]').value, k = +card.querySelector('[data-bc=c]').value;
        [d.min, d.max] = windowFromBC(lo, hi, b, k);
        sync(); drawHistogram(hcanvas, plane, d, lo, hi); draw();
      };
    });
    card.querySelector('[data-reset]').onclick = () => {
      const [a, b] = autoRange(plane); Object.assign(d, { min: a, max: b, gamma: 1, opacity: 1 }); buildChannels(); draw();
    };
    vis.onchange = () => { d.visible = vis.checked; draw(); };
    color.oninput = () => { d.color = color.value; draw(); };
    auto.onclick = () => { const [a, b] = autoRange(plane); d.min = a; d.max = b; buildChannels(); draw(); };
    card.querySelectorAll('input[data-k]').forEach(r => {
      r.oninput = () => {
        d[r.dataset.k] = +r.value;
        if (d.min >= d.max) { if (r.dataset.k === 'min') d.min = d.max - step; else d.max = d.min + step; }
        r.nextElementSibling.textContent = r.dataset.k === 'gamma' ? (+r.value).toFixed(2) : r.dataset.k === 'opacity' ? `${Math.round(+r.value * 100)}%` : fmt(+r.value);
        if (r.dataset.k === 'min' || r.dataset.k === 'max') sync();
        drawHistogram(hcanvas, plane, d, lo, hi);
        draw();
      };
    });
    const hcanvas = card.querySelector('canvas');
    sync();
    drawHistogram(hcanvas, plane, d, lo, hi);
    list.appendChild(card);
  });
}

function drawHistogram(canvas, plane, d, lo, hi) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  const h = histogram(plane, W, [lo, hi]);
  const peak = Math.max(1, ...Array.from(h.counts).sort((a, b) => b - a).slice(2, 3));
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = d.color;
  for (let i = 0; i < W; i++) { const v = Math.min(1, Math.log1p(h.counts[i]) / Math.log1p(peak * 4)); ctx.fillRect(i, H - v * H, 1, v * H); }
  const xOf = v => (v - lo) / ((hi - lo) || 1) * W;
  ctx.fillStyle = 'rgba(0,0,0,.12)';
  ctx.fillRect(0, 0, Math.max(0, xOf(d.min)), H);
  ctx.fillRect(xOf(d.max), 0, W, H);
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function buildMeta() {
  const s = state.current, d = describe(s), src = s.source || {};
  const rows = [
    ['File', src.name], ['Size', `${d.width} × ${d.height} px`], ['Channels', d.channels], ['Z planes', d.zPlanes], ['Time points', d.timePoints],
    ['Pixel type', `${s.dtype}${src.bitsPerSample ? ` (${src.bitsPerSample}-bit in file)` : ''}`], ['Pixel size', d.pixelSize], ['Z spacing', d.zSpacing], ['Frame interval', d.frameInterval],
    ['Axes', d.axes], ['Channel names', d.channelNames.join(', ')], ['Byte order', src.byteOrder || 'n/a'],
    ['File SHA-256', src.sha256 ? `${src.sha256.slice(0, 16)}…` : 'n/a'],
  ];
  $('metaList').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(String(v ?? 'n/a'))}</dd>`).join('');
  $('metaList').querySelector('dd:last-child').title = src.sha256 || '';
  // Pixel size form: the current values, and Z or time only when the image has them.
  if ($('calX')) {
    const c = s.calibration || {}, um = v => (v > 0 ? +(({ nm: v / 1000, mm: v * 1000 }[c.unit] ?? v)).toPrecision(6) : '');
    $('calX').value = um(c.x); $('calY').value = c.y && c.y !== c.x ? um(c.y) : ''; $('calZ').value = um(c.z); $('calT').value = c.t > 0 ? c.t : '';
    $('calZBox').hidden = s.sizeZ < 2; $('calTBox').hidden = s.sizeT < 2;
  }
  $('metaNotes').innerHTML = s.notes.map(n => `<p class="st-note">${escapeHtml(n)}</p>`).join('');
  const assumed = /assumed/.test(s.axes || '') && s.planes.length > 1;
  $('reinterpretBox').hidden = !assumed;
  if (assumed) { $('riC').value = 1; $('riZ').value = s.planes.length; $('riT').value = 1; }
}

function selectedBgChannels() {
  return [...document.querySelectorAll('#bgChannels input:checked')].map(i => +i.value);
}

function buildProcess() {
  const s = state.current;
  $('cropX').value = 0; $('cropY').value = 0; $('cropW').value = s.width; $('cropH').value = s.height;
  ['cropX', 'cropW'].forEach(id => $(id).max = s.width); ['cropY', 'cropH'].forEach(id => $(id).max = s.height);
  $('cropZTRow').hidden = s.sizeZ < 2 && s.sizeT < 2;
  $('cropZ0').max = $('cropZ1').max = s.sizeZ; $('cropZ0').value = 1; $('cropZ1').value = s.sizeZ;
  $('cropT0').max = $('cropT1').max = s.sizeT; $('cropT0').value = 1; $('cropT1').value = s.sizeT;
  ['cropZ0', 'cropZ1'].forEach(id => $(id).disabled = s.sizeZ < 2); ['cropT0', 'cropT1'].forEach(id => $(id).disabled = s.sizeT < 2);
  $('projZ0').max = $('projZ1').max = s.sizeZ; $('projZ0').value = 1; $('projZ1').value = s.sizeZ;
  $('opProject').querySelectorAll('input,select,button').forEach(el => el.disabled = s.sizeZ < 2);
  $('opProject').querySelector('p').textContent = s.sizeZ < 2
    ? 'This image has a single Z plane, so there is nothing to project.'
    : 'Projects a Z range for every channel and time point separately. The result is a 2-D image, not a 3-D volume.';
  $('keepChannels').innerHTML = s.channels.map((ch, c) => `<label><input type="checkbox" value="${c}" checked> ${escapeHtml(ch.name)}</label>`).join('');
  $('keepApply').disabled = s.sizeC < 2;
  $('bgChannels').innerHTML = s.channels.map((ch, c) => `<label><input type="checkbox" value="${c}" checked> ${escapeHtml(ch.name)}</label>`).join('');
  $('bgChannels').querySelectorAll('input').forEach(i => i.onchange = () => { state.previewCache = null; if (state.bgPreview) draw(); });
  updateBgHelp();
  $('chNames').innerHTML = s.channels.map((ch, c) => `<label class="st-chname">C${c + 1} <input type="text" maxlength="60" value="${escapeHtml(ch.name)}" data-c="${c}" aria-label="Name of channel ${c + 1}"><input type="color" value="${ch.color}" data-c="${c}" aria-label="Colour of channel ${c + 1}"></label>`).join('');
  $('chFour').disabled = s.sizeC !== 4;
  $('chFour').title = s.sizeC === 4 ? 'Channels 1 to 4 become DAPI, FITC, TRITC and Cy5, in that order' : `Needs exactly four channels; this image has ${s.sizeC}.`;
  // The transmitted-light channel: one named DIC, bright-field or similar, else the last channel.
  const tl = s.channels.findIndex(ch => dyeOfName(ch.name)?.kind === 'transmitted');
  $('tlChannel').innerHTML = s.channels.map((ch, c) => `<option value="${c}">${c + 1}. ${escapeHtml(ch.name)}</option>`).join('');
  $('tlChannel').value = String(tl >= 0 ? tl : s.sizeC - 1);
  updateTlNote();
}

function updateTlNote() {
  const m = $('tlFlatMethod').value;
  $('tlFlatSizeLabel').hidden = m !== 'gaussian';
  $('tlNote').textContent = m === 'gaussian' ? 'Gaussian background: choose a size well above the size of a cell. Within about twice that size of the image edge, the correction is partial.'
    : m === 'surface' ? 'Smooth surface: fits a gentle ramp or bowl over the whole image. No edge effect, but it cannot follow patchy shading.' : '';
}

function updateBgHelp() {
  const m = $('bgMethod').value, spec = BACKGROUND_METHODS[m];
  $('bgHelp').textContent = spec.help;
  $('bgSizeLabel').textContent = `${spec.param[0].toUpperCase()}${spec.param.slice(1)} (px)`;
  $('bgSize').min = spec.min; $('bgSize').max = spec.max;
  if (+$('bgSize').value < spec.min || +$('bgSize').value > spec.max) $('bgSize').value = { radius: 25, window: 51, sigma: 50 }[spec.param];
  const s = state.current;
  if (s) {
    const secs = estimateSeconds(m, +$('bgSize').value, s.width * s.height) * s.planes.length;
    $('bgEstimate').textContent = secs > 2 ? `About ${Math.ceil(secs)} s for all planes.` : '';
  }
}

function buildHistory() {
  const h = state.current.history;
  $('historyList').innerHTML = h.length
    ? h.map(e => `<li><b>${escapeHtml(e.operation.replace(/_/g, ' '))}</b> ${escapeHtml(Object.entries(e.parameters).filter(([k]) => k !== 'sources').map(([k, v]) => `${k.replace(/_/g, ' ')} ${Array.isArray(v) ? v.join(', ') : v}`).join(', '))} <code title="output pixel digest">${e.output_id.slice(0, 10)}</code>${e.notes ? `<br><span class="ws-muted">${escapeHtml(e.notes)}</span>` : ''}</li>`).join('')
    : '<li class="ws-muted">No operations applied. This is the original image.</li>';
}

// ---------- downloads ----------

function download(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function baseName() {
  return (state.current.source?.name || 'image').replace(/\.ome\.tiff?$|\.tiff?$/i, '');
}

function suffix() {
  return state.current.history.length ? `_${state.current.history.map(h => h.operation.split('_')[0]).join('-')}` : '';
}

// ---------- events ----------

function wire() {
  $('studioFile').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) openFiles(files); });
  $('seriesPick')?.addEventListener('change', e => { if (state.file?.zarr) openZarr(state.file.zarr, +e.target.value); else if (state.file) openFile(state.file, +e.target.value); });
  $('studioZarr')?.addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) openZarr(files); });
  const drop = $('studioDrop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, () => drop.classList.remove('is-over')));
  drop.addEventListener('drop', e => { e.preventDefault(); handleDrop(e); });
  $('studioSample').addEventListener('click', openSample);

  // A file handed over from the Lab page in this browser (?from=lab). The Lab tab passes the File
  // itself through postMessage, in memory: nothing is uploaded or written to browser storage. Only a
  // window of this same site that opened this one is listened to.
  if (new URLSearchParams(location.search).get('from') === 'lab' && window.opener) {
    const take = e => {
      if (e.origin !== location.origin || e.source !== window.opener || e.data?.type !== 'bionuclei-file') return;
      window.removeEventListener('message', take);
      const files = [...(e.data.files || [])].filter(f => f instanceof File);
      if (files.length) openFiles(files); else message('The Lab sent no file. Open it here instead.', 'warn');
    };
    window.addEventListener('message', take);
    try { window.opener.postMessage({ type: 'bionuclei-ready' }, location.origin); } catch { /* the Lab tab was closed */ }
  }
  mountWorkstation(studio);
  mountLayers(studio);
  mountPalette(studio);
  mountShell(studio);
  mountLayout(studio);
  mountBench(studio);
  // Loaded on demand, like the analysis panels, so a slow module never holds up the page.
  import('./quality-scorecard-ui.js?v=0faf2334d6').then(m => m.mountScorecard(studio)).catch(e => console.error(e));
  // A TIFF dropped anywhere on the page opens, as on the drop area.
  const isFile = e => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragover', e => { if (isFile(e)) e.preventDefault(); });
  addEventListener('drop', e => {
    if (!isFile(e) || e.defaultPrevented || e.target.closest?.('input[type=file]')) return;
    e.preventDefault();
    handleDrop(e);
  });
  if ($('tourStart')) mountTour($('tourStart'), { openSample: async () => { if (!state.current) await openSample(); } });
  $('studioCancel')?.addEventListener('click', () => activeCancel?.abort());

  $('zSlider').addEventListener('input', e => { state.z = +e.target.value; $('zOut').textContent = `${state.z + 1} / ${state.current.sizeZ}`; state.previewCache = null; buildChannels(); draw(); state.listeners.forEach(fn => fn(state.current)); });
  $('tSlider').addEventListener('input', e => { state.t = +e.target.value; $('tOut').textContent = `${state.t + 1} / ${state.current.sizeT}`; state.previewCache = null; buildChannels(); draw(); state.listeners.forEach(fn => fn(state.current)); });
  window.addEventListener('resize', () => { if (state.current) { applyZoom(); drawOverlay(); } });
  $('fitView').addEventListener('click', () => { state.zoom = null; applyZoom(); });
  $('zoomActual')?.addEventListener('click', () => { state.zoom = 1; applyZoom(); });
  $('zoomIn').addEventListener('click', () => zoomBy(1.5));
  $('zoomOut').addEventListener('click', () => zoomBy(1 / 1.5));
  $('canvasWrap').addEventListener('wheel', e => { if (!(e.ctrlKey || e.metaKey) || !state.current) return; e.preventDefault(); zoomBy(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 150), { x: e.clientX, y: e.clientY }); }, { passive: false });

  const canvas = $('studioCanvas');
  canvas.addEventListener('mousemove', e => {
    if (!state.current) return;
    const { x, y } = canvasToImage(e);
    const vals = state.current.channels.map((ch, c) => `${ch.name} ${fmt(getPlane(state.current, { c, z: state.z, t: state.t })[y * state.current.width + x])}`);
    const cal = state.current.calibration;
    $('cursorInfo').textContent = `x ${x}, y ${y}${cal && cal.x ? ` (${(x * cal.x).toFixed(2)}, ${(y * cal.y).toFixed(2)} µm)` : ''}: ${vals.join(', ')}`;
    if (state.cropping && state.dragFrom) {
      const a = state.dragFrom;
      state.sel = { x: Math.min(a.x, x), y: Math.min(a.y, y), width: Math.abs(x - a.x) + 1, height: Math.abs(y - a.y) + 1 };
      Object.entries({ cropX: state.sel.x, cropY: state.sel.y, cropW: state.sel.width, cropH: state.sel.height }).forEach(([k, v]) => $(k).value = v);
      drawOverlay();
    }
  });
  canvas.addEventListener('mousedown', e => { if (state.cropping) { state.dragFrom = canvasToImage(e); e.preventDefault(); } });
  window.addEventListener('mouseup', () => { state.dragFrom = null; });
  $('cropMode').addEventListener('click', () => {
    state.cropping = !state.cropping;
    $('cropMode').setAttribute('aria-pressed', String(state.cropping));
    $('canvasWrap').classList.toggle('is-cropping', state.cropping);
    if (!state.cropping) { state.sel = null; drawOverlay(); }
  });
  ['cropX', 'cropY', 'cropW', 'cropH'].forEach(id => $(id).addEventListener('input', () => {
    state.sel = { x: +$('cropX').value, y: +$('cropY').value, width: +$('cropW').value, height: +$('cropH').value }; drawOverlay();
  }));
  $('cropApply').addEventListener('click', () => applyOp('Cropping…', () => crop(state.current, { x: +$('cropX').value, y: +$('cropY').value, width: +$('cropW').value, height: +$('cropH').value })).then(() => {
    state.sel = null; state.cropping = false; $('cropMode').setAttribute('aria-pressed', 'false'); $('canvasWrap').classList.remove('is-cropping'); drawOverlay();
  }));

  $('cropZTApply').addEventListener('click', () => applyOp('Cropping Z and time…', () => cropZT(state.current, { z0: +$('cropZ0').value - 1, z1: +$('cropZ1').value - 1, t0: +$('cropT0').value - 1, t1: +$('cropT1').value - 1 })));

  $('riApply').addEventListener('click', () => applyOp('Reinterpreting pages…', () => reinterpretPages(state.current, { sizeC: +$('riC').value, sizeZ: +$('riZ').value, sizeT: +$('riT').value, order: $('riOrder').value })).then(() => setCurrent(state.current, true)));

  $('keepApply').addEventListener('click', () => {
    const keep = [...document.querySelectorAll('#keepChannels input:checked')].map(i => +i.value);
    applyOp('Updating channels…', async () => {
      if (!keep.length) throw new StudioError('Select at least one channel to keep.');
      const parts = [];
      for (const c of keep) parts.push(await splitChannel(state.current, c));
      return parts.length === 1 ? parts[0] : mergeChannels(parts);
    });
  });
  $('mergeFile').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    applyOp(`Adding channels from ${f.name}…`, async () => {
      let added = await openBuffer(await f.arrayBuffer(), f.name);
      const d = detectDye(f.name);
      if (d && added.sizeC === 1) added = derive(added, { channels: [{ name: d.dye.name, color: d.dye.color }] });
      return mergeChannels([state.current, added]);
    });
  });

  const nameChanges = () => [...$('chNames').querySelectorAll('input[type=text]')].map(i => ({ name: i.value, color: $('chNames').querySelector(`input[type=color][data-c="${i.dataset.c}"]`).value }));
  $('calApply')?.addEventListener('click', () => applyOp('Setting the pixel size…', () => setCalibration(state.current, { x: $('calX').value, y: $('calY').value, z: $('calZ').value, t: $('calT').value }), { stay: true }));
  $('chNamesApply').addEventListener('click', () => applyOp('Renaming channels…', () => renameChannels(state.current, nameChanges())));
  $('chFour').addEventListener('click', () => applyOp('Naming channels…', async () => renameChannels(state.current, standardFour(state.current))));

  const tlRedraw = () => { state.previewCache = null; if (state.tlPreview) busy('Computing preview…', async () => draw()); };
  ['tlChannel', 'tlFlatSize', 'tlInvert', 'tlLocal', 'tlLocalSize'].forEach(id => $(id).addEventListener('change', tlRedraw));
  $('tlFlatMethod').addEventListener('change', () => { updateTlNote(); tlRedraw(); });
  $('tlPreview').addEventListener('click', async () => {
    state.tlPreview = !state.tlPreview; state.bgPreview = false; state.previewCache = null;
    $('bgPreview').setAttribute('aria-pressed', 'false'); $('bgPreview').textContent = 'Preview on this plane';
    $('tlPreview').setAttribute('aria-pressed', String(state.tlPreview));
    $('tlPreview').textContent = state.tlPreview ? 'Show original' : 'Preview on this plane';
    await busy(state.tlPreview ? 'Computing preview…' : '', async () => draw());
  });
  $('tlApply').addEventListener('click', () => applyOp('Adjusting the transmitted-light channel…', signal => runTask('adjustTransmitted', [state.current, { channels: [+$('tlChannel').value], ...tlOptions() }], { signal }), { cancellable: true }).then(() => {
    state.tlPreview = false; $('tlPreview').setAttribute('aria-pressed', 'false'); $('tlPreview').textContent = 'Preview on this plane';
  }));

  $('projApply').addEventListener('click', () => applyOp('Projecting…', () => project(state.current, { method: $('projMethod').value, z0: +$('projZ0').value - 1, z1: +$('projZ1').value - 1 })));

  $('bgMethod').addEventListener('change', () => { updateBgHelp(); state.previewCache = null; if (state.bgPreview) draw(); });
  $('bgSize').addEventListener('change', () => { updateBgHelp(); state.previewCache = null; if (state.bgPreview) busy('Computing preview…', async () => draw()); });
  $('bgPreview').addEventListener('click', async () => {
    state.bgPreview = !state.bgPreview; state.tlPreview = false; state.previewCache = null;
    $('tlPreview').setAttribute('aria-pressed', 'false'); $('tlPreview').textContent = 'Preview on this plane';
    $('bgPreview').setAttribute('aria-pressed', String(state.bgPreview));
    $('bgPreview').textContent = state.bgPreview ? 'Show original' : 'Preview on this plane';
    await busy(state.bgPreview ? 'Computing preview…' : '', async () => draw());
  });
  $('bgApply').addEventListener('click', () => applyOp('Subtracting background…', signal => runTask('subtractBackground', [state.current, { method: $('bgMethod').value, size: +$('bgSize').value, channels: selectedBgChannels() }], { signal }), { cancellable: true }).then(() => {
    state.bgPreview = false; $('bgPreview').setAttribute('aria-pressed', 'false'); $('bgPreview').textContent = 'Preview on this plane';
  }));

  $('sessionSave').addEventListener('click', () => {
    try {
      const session = buildSession({ original: state.original, current: state.current, display: state.display, z: state.z, t: state.t });
      const base = (state.original.source.name || 'image').replace(/\.[^.]+$/, '');
      const url = URL.createObjectURL(new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = `${base}.bionuclei-session.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      message(`Session saved: ${plural(session.history.length, 'step')} and the display settings. The image itself is not in the file.`);
    } catch (e) { message(e.message, 'error'); }
  });
  $('sessionOpen').addEventListener('click', () => {
    if (!state.original) { message('Open the original image first, then reopen its session.', 'warn'); return; }
    $('sessionFile').value = ''; $('sessionFile').click();
  });
  $('sessionFile').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file || !state.original) return;
    const result = await busy('Reopening the session…', async signal => {
      const session = parseSession(await file.text());
      const run = (op, args) => runTask(op, args, { signal });
      const out = await replaySession(state.original, session, { run, onStep: (i, n, op) => message(`Replaying step ${i} of ${n}: ${op.replace(/_/g, ' ')}…`, 'busy') });
      return { ...out, session };
    }, { cancellable: true });
    if (!result) return;
    state.versions = result.versions.slice(0, -1); state.redo = [];
    setCurrent(result.stack);
    const d = result.session.display;
    if (Array.isArray(d) && d.length === state.display.length) { state.display = state.display.map((cur, i) => ({ ...cur, ...d[i] })); buildChannels(); }
    if (result.session.view) { state.z = Math.min(result.session.view.z | 0, result.stack.sizeZ - 1); state.t = Math.min(result.session.view.t | 0, result.stack.sizeT - 1); buildSliders(); }
    draw(); setStep('process');
    message(`Session reopened: ${plural(result.session.history.length, 'step')} replayed, and the pixels match the saved ones. Run analysis panels again if you need their results.`);
  });
  $('undoBtn').addEventListener('click', () => {
    if (!state.versions.length) return;
    state.redo.push(state.current); setCurrent(state.versions.pop()); message('Last operation undone. Redo brings it back.');
  });
  $('redoBtn').addEventListener('click', () => {
    if (!state.redo.length) return;
    state.versions.push(state.current); setCurrent(state.redo.pop()); message(`${state.current.history.at(-1).operation.replace(/_/g, ' ')} redone.`);
  });
  $('resetBtn').addEventListener('click', () => { state.versions = []; state.redo = []; setCurrent(state.original, true); message('Reset to the original image.'); });
  $('compareBtn').addEventListener('click', () => { setCompare(!state.compare); state.zoom = null; draw(); });

  $('expTiff').addEventListener('click', () => download(`${baseName()}${suffix()}.tif`, writeTiff(state.current), 'image/tiff'));
  $('expOme').addEventListener('click', () => busy('Preparing OME-TIFF…', async () => { download(`${baseName()}${suffix()}.ome.tif`, writeOmeTiff(state.current, { name: `${baseName()}${suffix()}` }), 'image/tiff'); return true; }));
  $('expChannel').addEventListener('click', () => busy('Preparing channel export…', async () => {
    const vis = state.display.map((d, c) => d.visible ? c : -1).filter(c => c >= 0);
    if (!vis.length) throw new StudioError('Turn on at least one channel to export.');
    const parts = []; for (const c of vis) parts.push(await splitChannel(state.current, c));
    const out = parts.length === 1 ? parts[0] : await mergeChannels(parts);
    download(`${baseName()}_${vis.map(c => state.current.channels[c].name.replace(/\W+/g, '')).join('-')}.tif`, writeTiff(out), 'image/tiff');
  }));
  $('expSplit').addEventListener('click', () => busy('Preparing one TIFF per channel…', async () => {
    const s = state.current;
    for (let c = 0; c < s.sizeC; c++) {
      const part = await splitChannel(s, c);
      download(`${baseName()}_C${c + 1}_${s.channels[c].name.replace(/\W+/g, '')}.tif`, writeTiff(part), 'image/tiff');
      await new Promise(r => setTimeout(r, 150)); // browsers drop rapid back-to-back downloads
    }
    return s.sizeC;
  }).then(n => { if (n) message(`Exported ${n} channel file(s), each with the full calibration and processing history.`); }));
  $('expFig').addEventListener('click', () => {
    const cal = state.current.calibration;
    const toUm = { 'µm': 1, 'μm': 1, um: 1, micron: 1, nm: 1e-3, mm: 1e3, cm: 1e4, m: 1e6 }[cal?.unit || 'µm'];
    const umPerPx = cal && cal.x && toUm ? cal.x * toUm : null;
    const { canvas, bar } = renderFigure($('studioCanvas'), { scale: +$('figScale').value, umPerPx, scaleBar: $('figBar').checked });
    $('figNote').textContent = $('figBar').checked && !bar ? 'No pixel size in this file, so no scale bar was drawn.' : bar ? `Scale bar ${bar.label}.` : '';
    canvas.toBlob(b => download(`${baseName()}_figure_${$('figScale').value}x_z${state.z + 1}.png`, b), 'image/png');
  });
  $('expPng').addEventListener('click', () => $('studioCanvas').toBlob(b => download(`${baseName()}_composite_z${state.z + 1}.png`, b), 'image/png'));
  $('expProv').addEventListener('click', () => download(`${baseName()}_provenance.json`, provenanceJson(state.current, { display_settings: state.display, viewed_plane: { z: state.z, t: state.t }, exported_at: new Date().toISOString() }), 'application/json'));
}

wire();
setStep('open');
document.documentElement.dataset.studio = SOFTWARE;
// Morphology mounts first so that its objects can feed the foci panel.
import('./morph-ui.js?v=e37e670c7f').then(m => m.mount(studio, $('morphMount'))).catch(e => {
  $('morphMount').innerHTML = '<p class="st-note">The morphology module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
}).finally(() => import('./foci-ui.js?v=964e249e29').then(m => m.mount(studio, $('fociMount'))).catch(e => {
  $('fociMount').innerHTML = '<p class="st-note">The foci module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
}));
import('./chromatin-ui.js?v=9d5b0b5aea').then(m => m.mount(studio, $('chromatinMount'))).catch(e => {
  $('chromatinMount').innerHTML = '<p class="st-note">The chromatin module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
});
import('./organelle-ui.js?v=bd26381f10').then(m => m.mount(studio, $('organelleMount'))).catch(e => {
  $('organelleMount').innerHTML = '<p class="st-note">The organelle module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
});
import('./molecule-ui.js?v=82a3c4b856').then(m => m.mount(studio, $('moleculeMount'))).catch(e => {
  $('moleculeMount').innerHTML = '<p class="st-note">The single-molecule module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
});
import('./regions-ui.js?v=adff39c72c').then(m => m.mount(studio, $('regionMount'), $('qualityMount'))).catch(e => {
  $('regionMount').innerHTML = '<p class="st-note">The region module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
});
import('./batch-ui.js?v=404d10b5fa').then(m => m.mount(studio, $('batchMount'))).catch(e => {
  $('batchMount').innerHTML = '<p class="st-note">The batch module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
});
import('./extra-ui.js?v=e33c7e1ff8').then(m => { m.mountAlign(studio); m.mountColoc(studio, $('colocMount')); m.mountTeach(studio, $('teachMount')); }).catch(console.error);
import('./track-ui.js?v=945e5db42e').then(m => m.mount(studio, $('trackMount'))).catch(e => {
  $('trackMount').innerHTML = '<p class="st-note">The tracking module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
});
import('./pheno-ui.js?v=6be04d4450').then(m => m.mountPhenotype(studio, $('phenoMount'), $('spatialMount'))).catch(e => {
  for (const id of ['phenoMount', 'spatialMount']) $(id).innerHTML = '<p class="st-note">This module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
});
import('./view3d-ui.js?v=c72c103e83').then(m => m.mount(studio, $('view3dMount'))).catch(e => {
  $('view3dMount').innerHTML = '<p class="st-note">The 3-D module could not be loaded. Reload the page to try again.</p>';
  console.error(e);
});

// Studio 2.0 modules on the same page reach the running Studio through this handle,
// instead of importing app.js a second time.
window.BioNucleiStudio = studio;
document.dispatchEvent(new CustomEvent('bionuclei-studio-ready'));
