// Three small panels inside existing tools: Align (Preprocess), Colocalisation (Channels) and
// Teach by painting (Segmentation).

import { colocalise, shuffled } from './coloc.js?v=a4120d0e2a';
import { label, cleanMask } from './labels.js?v=069e3be880';
import { splitTouching, dropSmall } from './morphology.js?v=ca087d5b5f';
import { getPlane, makeStack, SOFTWARE } from './stack.js?v=80ede77285';
import { runTask } from './offload.js?v=fea0b42838';
import { writeTiff, toCsv } from './export.js?v=489f05db26';

const fmt = v => v == null || !Number.isFinite(v) ? 'n/a' : String(+v.toPrecision(3));
const options = (sel, s) => { const old = sel.value; sel.replaceChildren(...s.channels.map((ch, i) => new Option(`${i + 1}. ${ch.name || `Channel ${i + 1}`}`, i))); if (old !== '' && +old < s.sizeC) sel.value = old; };
const base = s => (s.source?.name || 'image').replace(/\.[^.]+$/, '');

// ---------- align ----------
export function mountAlign(studio, doc = document) {
  const $ = id => doc.getElementById(id); let touched = false, waiting = false; $('alWhat').addEventListener('change', () => { touched = true; });
  const run = async () => {
    const o = { what: $('alWhat').value, reference: +$('alRef').value, maxShift: Math.max(1, +$('alMax').value || 50) }, before = studio.stack; if (!before || waiting) return null;
    waiting = true; try { await studio.apply('Aligning…', signal => runTask('align', [before, o], { signal }), { cancellable: true }); } finally { waiting = false; }
    const h = studio.stack?.history?.at(-1); if (studio.stack === before || h?.operation !== 'align') return null;
    const far = h.parameters.shifts_px.map(s => Math.hypot(s.dx, s.dy)), most = Math.max(...far); $('alSay').textContent = o.what === 'time' ? `Largest shift ${most.toFixed(1)} px over ${far.length} time points.` : h.parameters.shifts_px.map((s, i) => (s.left_alone ? `Channel ${i + 1}: not moved` : `Channel ${i + 1}: ${s.dx}, ${s.dy} px`)).join('. ') + '.';
    if (h.parameters.shifts_px.some(s => s.left_alone)) studio.message('A channel was not moved, because it does not show the same structures as the reference. Align with images of beads, or choose another reference channel.', 'warn');
    else if (most > 0.9 * o.maxShift) studio.message('A shift is close to the largest one allowed. Check the result, or allow a larger shift.', 'warn'); return { what: o.what, largest: most, shifts: h.parameters.shifts_px };
  };
  $('alApply').addEventListener('click', run); studio.alignTool = { run };
  studio.onChange(s => { if (!s) return; options($('alRef'), s); if (!touched) $('alWhat').value = s.sizeC < 2 && s.sizeT > 1 ? 'time' : 'channels'; $('alApply').disabled = s.sizeC < 2 && s.sizeT < 2; });
}

// ---------- colocalisation ----------
export function mountColoc(studio, root) {
  root.innerHTML = `<details class="st-details" id="clBox"><summary>Colocalisation of two channels</summary>
    <p class="st-status-line"><span class="ws-badge st-tested">Tested</span> <span class="ws-muted">Checked against SciPy and scikit-image.</span></p>
    <div class="st-row"><label>Channel A <select id="clA"></select></label><label>Channel B <select id="clB"></select></label><label>Where <select id="clWhere"><option value="all">Whole plane</option><option value="nuclei">Inside the outlined nuclei</option></select></label></div>
    <div class="st-row"><label title="Empty uses the method of Costes">Threshold A <input id="clTa" type="number" step="any" placeholder="automatic"></label><label>Threshold B <input id="clTb" type="number" step="any" placeholder="automatic"></label></div>
    <div class="st-row"><button class="ws-btn small" type="button" id="clRun">Measure overlap</button><button class="ws-btn ghost small" type="button" id="clCsv" hidden>Colocalisation CSV</button></div><div id="clOut"></div></details>`;
  const q = s => root.querySelector(s); let res = null;
  const run = () => {
    const s = studio.stack, A = +q('#clA').value, B = +q('#clB').value; if (!s) return null; if (A === B) { studio.message('Choose two different channels.', 'error'); return null; }
    const at = c => getPlane(s, { c, z: studio.z, t: studio.t }), inside = q('#clWhere').value === 'nuclei', lab = studio.objects?.labels, fits = lab?.length === s.width * s.height && !studio.labelLayer?.state.stale;
    if (inside && !fits) { studio.message('Outline the nuclei on this plane first, or choose the whole plane.', 'error'); return null; }
    const num = id => { const v = q(id).value.trim(); return v === '' ? null : +v; }, mask = inside ? Uint8Array.from(lab, v => (v ? 1 : 0)) : null, a = at(A), b = at(B), r = colocalise(a, b, { mask, thresholdA: num('#clTa'), thresholdB: num('#clTb') }), z = shuffled(a, b, s.width, s.height, { mask }); if (!r) { studio.message('There are too few pixels to compare.', 'error'); return null; }
    const name = c => s.channels[c].name || `Channel ${c + 1}`; res = { stack: s, row: { image: s.source?.name, channel_a: name(A), channel_b: name(B), z: studio.z + 1, time: studio.t + 1, where: inside ? 'nuclei' : 'whole plane', ...r, shuffled_mean: z?.mean ?? null, shuffled_sd: z?.sd ?? null, shuffled_rounds: z?.rounds ?? null, shuffled_at_or_above: z?.above ?? null } };
    q('#clOut').innerHTML = `<dl class="st-meta">${[['Pearson correlation', fmt(r.pearson)], ['Same after shuffling blocks', z ? `${fmt(z.mean)}, highest of ${z.rounds} ${z.above ? 'reached it' : 'stayed below'}` : 'n/a'], ['Manders M1, share of A with B', fmt(r.m1)], ['Manders M2, share of B with A', fmt(r.m2)], [`Thresholds (${r.thresholds})`, `${fmt(r.threshold_a)}, ${fmt(r.threshold_b)}`], ['Li intensity correlation quotient', fmt(r.icq)], ['Pixels', r.pixels.toLocaleString('en')]].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl><p class="ws-muted">Overlap at the resolution of your microscope is not binding. Bleed-through between channels and an unsubtracted background both raise these numbers. Align the channels first, and measure controls with one label.${s.sizeZ > 1 ? ' This is one Z plane.' : ''}</p>`;
    q('#clCsv').hidden = false; return res.row;
  };
  q('#clRun').addEventListener('click', run); studio.colocTool = { run: async () => { q('#clBox').open = true; return run(); } };
  q('#clCsv').addEventListener('click', () => { if (res.stack !== studio.stack) { studio.message('These numbers belong to another image. Measure again.', 'error'); return; } studio.download(`${base(res.stack)}_colocalisation.csv`, toCsv([res.row], Object.keys(res.row)), 'text/csv'); });
  studio.onChange(s => { if (!s) return; root.hidden = s.sizeC < 2; options(q('#clA'), s); const first = q('#clB').value === ''; options(q('#clB'), s); if ((first || q('#clA').value === q('#clB').value) && s.sizeC > 1) q('#clB').value = q('#clA').value === '1' ? '0' : '1'; if (res && res.stack !== s) { res = null; q('#clOut').innerHTML = ''; q('#clCsv').hidden = true; } });
}

// ---------- teach by painting ----------
const CLASSES = [['Nucleus', [255, 209, 61]], ['Background', [86, 180, 233]]];
export function mountTeach(studio, root) {
  root.innerHTML = `<details class="st-details" id="teBox"><summary>Teach it by painting</summary>
    <p class="st-status-line"><span class="ws-badge is-plane">Experimental</span> <span class="ws-muted">Checked on 45 real images, with strokes drawn by a program.</span></p>
    <p class="ws-muted">For images where a threshold fails. Paint a few strokes on nuclei and a few on background, also near the edges, then press Learn. It learns from this plane only, in this tab.</p>
    <div class="st-row"><label>Channel <select id="teCh"></select></label><label>Brush (px) <input id="teBrush" type="number" min="1" max="60" value="6"></label></div>
    <div class="st-row" role="group" aria-label="Paint">${CLASSES.map(([n, c], i) => `<button class="ws-btn ghost small" type="button" data-te="${i + 1}" aria-pressed="false"><i style="background:rgb(${c.join()})"></i> ${n}</button>`).join('')}<button class="ws-btn ghost small" type="button" data-te="erase" aria-pressed="false">Erase</button><button class="ws-btn ghost small" type="button" id="teClear">Clear</button></div>
    <div class="st-row"><label title="Pixels above this count as nucleus">Cut-off (0 to 1) <input id="teCut" type="number" min="0.05" max="0.95" step="0.05" value="0.5"></label></div>
    <div class="st-row"><button class="ws-btn small" type="button" id="teLearn">Learn and outline</button><button class="ws-btn ghost small" type="button" id="teProb" hidden>Probability TIFF</button></div><p class="ws-muted" id="teSay">&#8203;</p></details>`;
  const q = s => root.querySelector(s), canvas = studio.canvas(), wrap = document.getElementById('canvasWrap'), st = { tool: null, marks: null, from: null, stack: null, last: null, prob: null };
  const key = s => `${studio.z},${studio.t},${q('#teCh').value}`, live = () => st.marks && st.stack === studio.stack && st.at === key();
  function setTool(t) { st.tool = st.tool === t ? null : t; st.from = null; root.querySelectorAll('[data-te]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.te === st.tool))); if (st.tool) studio.claimClick('teach'); else if (studio.clickOwner === 'teach') studio.claimClick(null); wrap.classList.toggle('is-painting', !!st.tool); }
  function dab(x, y) {
    const s = studio.stack, w = s.width, h = s.height, r = Math.max(0.5, (+q('#teBrush').value || 6) / 2), v = st.tool === 'erase' ? 0 : +st.tool, a = st.last || [x, y], n = Math.max(1, Math.ceil(Math.hypot(x - a[0], y - a[1])));
    for (let k = 0; k <= n; k++) { const cx = a[0] + (x - a[0]) * k / n, cy = a[1] + (y - a[1]) * k / n; for (let j = Math.max(0, Math.ceil(cy - r)); j <= Math.min(h - 1, cy + r); j++) for (let i = Math.max(0, Math.ceil(cx - r)); i <= Math.min(w - 1, cx + r); i++) if ((i - cx) ** 2 + (j - cy) ** 2 <= r * r) st.marks[j * w + i] = v; }
    st.last = [x, y]; studio.redraw();
  }
  canvas.addEventListener('pointerdown', ev => { if (studio.clickOwner !== 'teach' || !st.tool || ev.button || !studio.stack) return; ev.preventDefault(); try { canvas.setPointerCapture(ev.pointerId); } catch { /* already gone */ } if (!live()) { st.stack = studio.stack; st.at = key(); st.marks = new Uint8Array(studio.stack.width * studio.stack.height); } st.from = true; st.last = null; const p = studio.canvasToImage(ev); dab(p.x, p.y); });
  canvas.addEventListener('pointermove', ev => { if (!st.from) return; const p = studio.canvasToImage(ev); dab(p.x, p.y); });
  for (const e of ['pointerup', 'pointercancel']) canvas.addEventListener(e, () => { if (!st.from) return; st.from = null; st.last = null; const c = [0, 0, 0]; for (const v of st.marks) c[v]++; q('#teSay').textContent = `Painted: ${c[1].toLocaleString('en')} nucleus and ${c[2].toLocaleString('en')} background pixels.`; });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && st.tool) setTool(st.tool); }); document.addEventListener('studio-click-owner', ev => { if (ev.detail !== 'teach' && st.tool) setTool(st.tool); });
  const mark = document.createElement('canvas');
  studio.overlays.push(ctx => { if (!live() || !q('#teBox').open) return; const s = studio.stack; mark.width = s.width; mark.height = s.height; const g = mark.getContext('2d'), im = g.createImageData(s.width, s.height); for (let i = 0; i < st.marks.length; i++) if (st.marks[i]) { const c = CLASSES[st.marks[i] - 1][1]; im.data.set([...c, 150], i * 4); } g.putImageData(im, 0, 0); ctx.drawImage(mark, 0, 0); });
  root.addEventListener('click', ev => { const b = ev.target.closest('[data-te]'); if (b) setTool(b.dataset.te); }); q('#teBox').addEventListener('toggle', () => { if (!q('#teBox').open && st.tool) setTool(st.tool); studio.redraw(); });
  q('#teClear').addEventListener('click', () => { st.marks = null; q('#teSay').textContent = '​'; studio.redraw(); });
  async function learn() {
    const s = studio.stack, w = s?.width, h = s?.height; if (!live()) { studio.message('Paint some nuclei and some background first.', 'error'); return null; } const c = [0, 0, 0]; for (const v of st.marks) c[v]++; if (c[1] < 5 || c[2] < 5) { studio.message('Paint both: a few strokes on nuclei and a few on background.', 'error'); return null; }
    if (st.tool) setTool(st.tool); const ch = +q('#teCh').value, at = st.at, out = await studio.task('Learning from your strokes…', 'classifyPixels', [getPlane(s, { c: ch, z: studio.z, t: studio.t }), w, h, st.marks, 2, {}]); if (!out) return null; if (studio.stack !== s || at !== key()) { studio.message('The image changed, so nothing was outlined.', 'warn'); return null; }
    const P = out.probability[0], cut = Math.min(0.95, Math.max(0.05, +q('#teCut').value || 0.5)), val = (id, d) => { const v = document.getElementById(id)?.value; return v === '' || v == null ? d : +v; }, minArea = val('morphMinArea', 80), split = document.getElementById('morphSplit')?.checked ?? true, dist = val('morphSeed', 8);
    let r = label(Uint8Array.from(P, v => (v > cut ? 1 : 0)), w, h); r = cleanMask(r.labels, w, h, r.count, minArea); if (split && r.count) { r = splitTouching(r.labels, w, h, dist); r = dropSmall(r.labels, Math.max(1, Math.floor(minArea / 2))); }
    st.prob = { stack: s, P }; q('#teProb').hidden = false; const error = out.oob_error == null ? 'n/a' : `${(100 * out.oob_error).toFixed(1)}%`;
    if (!r.count) { studio.message('Nothing was outlined. Paint more examples, or lower the cut-off.', 'warn'); return null; }
    studio.loadLabels(r.labels, { method: 'pixel classifier', model: 'random forest trained on strokes painted on this plane', channel: ch, trees: out.trees, painted_nucleus_pixels: c[1], painted_background_pixels: c[2], pixels_used: out.used, out_of_bag_error: out.oob_error, most_used_features: out.top_features.map(f => f[0]), cut_off: cut, min_area_px: minArea, split, min_distance_px: dist, software: SOFTWARE }, 'a pixel classifier trained on your strokes');
    q('#teSay').textContent = `${r.count} outlined. Error on your own strokes ${error}, which is optimistic. Check the outlines, paint where it is wrong and learn again.`; return r.count;
  }
  q('#teLearn').addEventListener('click', learn);
  q('#teProb').addEventListener('click', () => { if (st.prob?.stack !== studio.stack) { studio.message('This map belongs to another image. Learn again.', 'error'); return; } const s = studio.stack; studio.download(`${base(s)}_probability.tif`, writeTiff(makeStack({ width: s.width, height: s.height, dtype: 'float32', planes: [st.prob.P], calibration: s.calibration, channels: [{ name: 'probability of nucleus' }] })), 'image/tiff'); });
  studio.onChange(s => { if (!s) return; options(q('#teCh'), s); if (st.prob && st.prob.stack !== s) q('#teProb').hidden = true; });
  studio.teachTool = { learn };
}
