// The workbench around the image on wide screens: view buttons with the channel colours, the name of the view
// on the image, and the side tabs Tool, Diagrams, Images and Raw data. It reads the results and the display
// settings of the other modules and adds no measurement of its own.

import { numericColumns, classify, median, nice, CLASS_COLOURS } from './phenotype.js?v=d23bb34623';
import { getPlane } from './stack.js?v=80ede77285';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = v => v == null || !Number.isFinite(v) ? '' : Number.isInteger(v) ? String(v) : String(+v.toPrecision(4));

export function mountBench(studio, doc = document) {
  const $ = id => doc.getElementById(id), main = $('studioMain'), make = (tag, id, cls) => { const e = doc.createElement(tag); if (id) e.id = id; if (cls) e.className = cls; return e; };

  // ---------- second row: views on the left, presets on the right ----------
  const row = make('div', 'viewRow', 'bn-viewrow'), views = make('div', 'viewBar', 'bn-views'); views.setAttribute('role', 'group'); views.setAttribute('aria-label', 'Views'); $('presetBar').before(row); row.append(views, $('presetBar'));
  const only = $('imageOnly'); doc.querySelector('.ws-bar-end').prepend(only); only.classList.add('bn-switch');
  const tag = make('div', 'viewLabel', 'bn-label'); tag.setAttribute('aria-hidden', 'true'); $('viewerCard').append(tag);
  const on = c => studio.display[c]?.visible !== false, shownAs = () => { const s = studio.stack, v = s.channels.map((_, c) => c).filter(on); return v.length === s.sizeC ? -1 : v.length === 1 ? v[0] : null; };
  const name = c => studio.stack.channels[c].name || `Channel ${c + 1}`;
  let before = '';
  function drawViews() {
    const s = studio.stack; row.hidden = !s; if (!s) return; const at = shownAs(), classes = $('phPaint'), lab = studio.labelLayer?.state, key = JSON.stringify([s.channels.map((_, c) => [name(c), studio.display[c]?.color]), at, lab?.exists, lab?.visible, classes?.checked]);
    tag.textContent = at === -1 ? (s.sizeC > 1 ? 'Overlay' : name(0)) : at == null ? 'Several channels' : name(at); if (key === before) return; before = key;
    const held = views.contains(doc.activeElement) ? doc.activeElement.dataset.v : null, b = (v, t, colour, pressed, title) => `<button type="button" data-v="${v}" aria-pressed="${pressed}" title="${esc(title)}" style="--c:${esc(colour)}">${esc(t)}</button>`;
    views.innerHTML = (s.sizeC > 1 ? b('all', 'Overlay', 'var(--st-muted)', at === -1, 'Show every channel') : '') + s.channels.map((_, c) => b(`c${c}`, name(c), studio.display[c]?.color || '#888', at === c || s.sizeC === 1, `Show only ${name(c)}`)).join('') + (lab?.exists ? b('lab', 'Outlines', '#ffd23d', !!lab.visible, 'Show or hide the outlines') + b('cls', 'Classes', 'rgb(0,158,115)', !!classes?.checked, 'Colour the nuclei by the classes of Phenotype') : '');
    if (held) views.querySelector(`[data-v="${held}"]`)?.focus({ preventScroll: true });
  }
  const solo = c => studio.stack.channels.forEach((_, i) => studio.setDisplay(i, { visible: c < 0 || i === c }));
  views.addEventListener('click', ev => { const v = ev.target.closest('button')?.dataset.v; if (!v) return; if (v === 'all') solo(-1); else if (v[0] === 'c' && v !== 'cls') solo(+v.slice(1)); else if (v === 'lab') studio.labelLayer.set({ visible: !studio.labelLayer.state.visible }); else $('phPaint').click(); later(); });

  // ---------- side tabs ----------
  const TABS = [['tool', 'Tool'], ['diagrams', 'Diagrams'], ['images', 'Images'], ['raw', 'Raw data']], tabs = make('div', 'sideTabs', 'bn-tabs'), side = make('section', 'sidePanel', 'bn-side'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Beside the image'); side.setAttribute('role', 'tabpanel');
  tabs.innerHTML = TABS.map(([k, t], i) => `<button type="button" role="tab" id="side-${k}" data-k="${k}" aria-controls="${i ? 'sidePanel' : 'studioMain'}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${t}</button>`).join(''); main.prepend(tabs, side); side.hidden = true;
  let tab = 'tool'; const wide = matchMedia('(min-width:1200px)');
  function setTab(k, focus) { tab = k; doc.body.classList.toggle('bn-aside', k !== 'tool'); side.hidden = k === 'tool'; side.setAttribute('aria-labelledby', `side-${k}`); side.dataset.k = ''; for (const b of tabs.children) { const me = b.dataset.k === k; b.setAttribute('aria-selected', String(me)); b.tabIndex = me ? 0 : -1; if (me && focus) b.focus(); } drawSide(); }
  tabs.addEventListener('click', ev => { const b = ev.target.closest('[role=tab]'); if (b) { setTab(b.dataset.k); scrollTo({ top: 0 }); } });
  tabs.addEventListener('keydown', ev => { const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]; if (!d) return; ev.preventDefault(); const i = TABS.findIndex(t => t[0] === tab); setTab(TABS[(i + d + TABS.length) % TABS.length][0], true); });
  doc.addEventListener('studio-tool-shown', () => { if (tab !== 'tool') setTab('tool'); }); wide.addEventListener('change', () => { if (!wide.matches) setTab('tool'); });
  const rows = () => studio.nucleiTool?.result?.rows || [], pick = id => { studio.nucleiTool.select(id); };

  // ---------- diagrams: one card per pair of measurements, each with its own two lines ----------
  const diagrams = { list: null, columns: '' };
  function defaults(cols) { const m = cols.find(c => /^mean_/.test(c)), a = cols.includes('area_um2') ? 'area_um2' : 'area_px'; return [{ x: a, y: m || 'circularity' }, { x: 'circularity', y: a }].filter(d => cols.includes(d.x) && cols.includes(d.y)); }
  const W = 360, H = 270, M = { l: 50, r: 34, t: 20, b: 36 };
  function scatter(d, r) {
    const ext = k => { let a = Infinity, b = -Infinity; for (const v of r) if (Number.isFinite(v[k])) { a = Math.min(a, v[k]); b = Math.max(b, v[k]); } return b > a ? [a, b] : [a - 1, a + 1]; }, [x0, x1] = ext(d.x), [y0, y1] = ext(d.y); d.gx ??= +median(r.map(v => v[d.x])).toPrecision(4); d.gy ??= +median(r.map(v => v[d.y])).toPrecision(4); d.box = [x0, x1, y0, y1];
    const X = v => M.l + 4 + Math.max(0, Math.min(1, (v - x0) / (x1 - x0))) * (W - M.l - M.r - 8), Y = v => H - M.b - 4 - Math.max(0, Math.min(1, (v - y0) / (y1 - y0))) * (H - M.t - M.b - 8), c = classify(r, { x: d.x, y: d.y, gateX: d.gx, gateY: d.gy }), sel = studio.labelLayer?.state.selected, pc = [[W - M.r - 4, M.t + 12, 'end'], [M.l + 5, M.t + 12, 'start'], [M.l + 5, H - M.b - 6, 'start'], [W - M.r - 4, H - M.b - 6, 'end']], mid = (a, b) => (a + b) / 2;
    return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(nice(d.y))} against ${esc(nice(d.x))}, ${c.used} nuclei"><rect class="ph-frame" x="${M.l}" y="${M.t}" width="${W - M.l - M.r}" height="${H - M.t - M.b}"/>
      ${['x', 'y'].map(k => { const v = k === 'x' ? d.gx : d.gy, g = k === 'x' ? `x1="${X(v)}" x2="${X(v)}" y1="${M.t}" y2="${H - M.b}"` : `x1="${M.l}" x2="${W - M.r}" y1="${Y(v)}" y2="${Y(v)}"`; return `<g class="ph-gate" data-line="${k}" tabindex="0" role="slider" aria-label="${k === 'x' ? 'Upright' : 'Level'} line" aria-valuenow="${v}" aria-valuemin="${k === 'x' ? x0 : y0}" aria-valuemax="${k === 'x' ? x1 : y1}"><line class="hit" ${g}/><line ${g}/><text ${k === 'x' ? `x="${X(v)}" y="${M.t - 6}" text-anchor="middle"` : `x="${W - M.r + 3}" y="${Y(v) + 4}"`}>${fmt(v)}</text></g>`; }).join('')}
      ${r.map((v, i) => c.classes[i] < 0 ? '' : `<circle data-id="${v.object_id}" cx="${X(v[d.x]).toFixed(1)}" cy="${Y(v[d.y]).toFixed(1)}" r="${v.object_id === sel ? 5 : 2.2}" fill="rgb(${CLASS_COLOURS[c.classes[i]].join()})"${v.object_id === sel ? ' class="is-sel"' : ''}/>`).join('')}
      ${pc.map(([x, y, a], i) => `<text class="ph-pc" x="${x}" y="${y}" text-anchor="${a}">${c.percent[i].toFixed(1)}%</text>`).join('')}
      ${[x0, mid(x0, x1), x1].map(v => `<text x="${X(v)}" y="${H - M.b + 14}" text-anchor="middle">${fmt(+v.toPrecision(3))}</text>`).join('')}${[y0, mid(y0, y1), y1].map(v => `<text x="${M.l - 4}" y="${Y(v) + 4}" text-anchor="end">${fmt(+v.toPrecision(3))}</text>`).join('')}
      <text x="${(M.l + W - M.r) / 2}" y="${H - 5}" text-anchor="middle">${esc(nice(d.x))}</text><text transform="translate(10 ${(M.t + H - M.b) / 2}) rotate(-90)" text-anchor="middle">${esc(nice(d.y))}</text></svg>`;
  }
  function drawDiagrams() {
    const r = rows(), cols = numericColumns(r); if (cols.length < 2) { side.innerHTML = '<p class="st-note">Outline the nuclei first. Every nucleus then appears here as a point.</p>'; return; }
    if (!diagrams.list) diagrams.list = defaults(cols); const sig = cols.join(); if (diagrams.rows !== r) { diagrams.rows = r; diagrams.list.forEach(d => { d.gx = d.gy = null; }); } diagrams.columns = sig; diagrams.list = diagrams.list.filter(d => cols.includes(d.x) && cols.includes(d.y));
    const held = side.contains(doc.activeElement) ? [doc.activeElement.closest('[data-i]')?.dataset.i, doc.activeElement.dataset.line] : null, opt = (v, a) => cols.map(c => `<option value="${esc(c)}"${c === v ? ' selected' : ''}>${esc(nice(c))}</option>`).join('');
    side.innerHTML = `<div class="bn-sidebar"><button type="button" class="ws-btn ghost small" id="dgAdd">Add diagram</button><span class="ws-muted">Click a point to find its nucleus. Drag the lines.</span></div>${diagrams.list.map((d, i) => `<article class="bn-card${d.big ? ' is-big' : ''}" data-i="${i}"><header><select data-ax="y" aria-label="Upward axis of diagram ${i + 1}">${opt(d.y)}</select><span>by</span><select data-ax="x" aria-label="Level axis of diagram ${i + 1}">${opt(d.x)}</select><button type="button" data-do="big" aria-label="${d.big ? 'Smaller' : 'Larger'}" title="${d.big ? 'Smaller' : 'Larger'}">⤢</button><button type="button" data-do="remove" aria-label="Remove diagram ${i + 1}" title="Remove">×</button></header><div class="ph-plot">${scatter(d, r)}</div></article>`).join('')}`;
    if (held?.[1]) side.querySelector(`[data-i="${held[0]}"] [data-line="${held[1]}"]`)?.focus({ preventScroll: true });
  }
  side.addEventListener('change', ev => { const a = ev.target.dataset.ax, i = ev.target.closest('[data-i]')?.dataset.i; if (!a) return; const d = diagrams.list[i]; d[a] = ev.target.value; d[a === 'x' ? 'gx' : 'gy'] = null; drawDiagrams(); });
  const move = (d, k, v) => { if (Number.isFinite(v)) { d[k === 'x' ? 'gx' : 'gy'] = +v.toPrecision(4); drawDiagrams(); } };
  side.addEventListener('pointerdown', ev => {
    const c = ev.target.closest('circle[data-id]'), l = ev.target.closest('[data-line]'), i = ev.target.closest('[data-i]')?.dataset.i; if (c) { pick(+c.dataset.id); return; } if (!l) return; ev.preventDefault(); const d = diagrams.list[i], k = l.dataset.line; l.focus({ preventScroll: true });
    const go = e => { const b = side.querySelector(`[data-i="${i}"] svg`).getBoundingClientRect(), s = W / b.width, [x0, x1, y0, y1] = d.box, u = v => Math.max(0, Math.min(1, v)); move(d, k, k === 'x' ? x0 + u(((e.clientX - b.left) * s - M.l - 4) / (W - M.l - M.r - 8)) * (x1 - x0) : y0 + u((H - M.b - 4 - (e.clientY - b.top) * s) / (H - M.t - M.b - 8)) * (y1 - y0)); }, stop = () => { removeEventListener('pointermove', go); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop); }; addEventListener('pointermove', go); addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
  });
  side.addEventListener('keydown', ev => { const k = ev.target.dataset?.line, d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[ev.key]; if (!k || !d) return; ev.preventDefault(); const g = diagrams.list[ev.target.closest('[data-i]').dataset.i], [x0, x1, y0, y1] = g.box; move(g, k, k === 'x' ? g.gx + d * (x1 - x0) / 100 : g.gy + d * (y1 - y0) / 100); });
  side.addEventListener('click', ev => {
    if (ev.target.id === 'dgAdd') { const c = numericColumns(rows()); diagrams.list.push({ x: c[0], y: c[Math.min(c.length - 1, diagrams.list.length + 1)] }); drawDiagrams(); side.lastElementChild.scrollIntoView({ block: 'nearest' }); return; }
    const act = ev.target.closest('[data-do]')?.dataset.do, i = ev.target.closest('[data-i]')?.dataset.i; if (act === 'remove') { diagrams.list.splice(i, 1); drawDiagrams(); } else if (act === 'big') { diagrams.list[i].big = !diagrams.list[i].big; drawDiagrams(); }
    const im = ev.target.closest('[data-solo]'); if (im) solo(+im.dataset.solo); const tr = ev.target.closest('tr[data-id]'); if (tr) pick(+tr.dataset.id); if (ev.target.id === 'rawCsv') studio.nucleiTool.save(false);
  });

  // ---------- images: every channel side by side ----------
  function drawImages() {
    const s = studio.stack, at = shownAs(), k = Math.min(1, 320 / Math.max(s.width, s.height)), w = Math.max(1, Math.round(s.width * k)), h = Math.max(1, Math.round(s.height * k));
    side.innerHTML = `<div class="bn-grid">${s.channels.map((_, c) => `<button type="button" data-solo="${c}" aria-pressed="${at === c}"><canvas width="${w}" height="${h}"></canvas><span>${esc(name(c))}</span></button>`).join('')}${s.sizeC > 1 ? `<button type="button" data-solo="-1" aria-pressed="${at === -1}"><canvas width="${w}" height="${h}" data-all></canvas><span>Overlay</span></button>` : ''}</div>`;
    side.querySelectorAll('canvas').forEach((cv, c) => { const g = cv.getContext('2d'), im = g.createImageData(w, h), use = cv.dataset.all != null ? s.channels.map((_, i) => i) : [c], P = use.map(i => { const d = studio.display[i], hex = /^#(..)(..)(..)$/.exec(d?.color || '#ffffff'); return { p: getPlane(s, { c: i, z: studio.z, t: studio.t }), lo: d?.min ?? 0, hi: d?.max ?? 1, rgb: hex ? hex.slice(1).map(v => parseInt(v, 16)) : [255, 255, 255] }; }); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = Math.min(s.height - 1, Math.floor(y / k)) * s.width + Math.min(s.width - 1, Math.floor(x / k)), i = (y * w + x) * 4; for (const q of P) { const v = Math.max(0, Math.min(1, (q.p[j] - q.lo) / (q.hi - q.lo || 1))); for (let a = 0; a < 3; a++) im.data[i + a] = Math.min(255, im.data[i + a] + v * q.rgb[a]); } im.data[i + 3] = 255; } g.putImageData(im, 0, 0); });
  }

  // ---------- raw data ----------
  function drawRaw() {
    const r = rows(); if (!r.length) { side.innerHTML = '<p class="st-note">Outline the nuclei first. Their measurements appear here.</p>'; return; } const keys = Object.keys(r[0]).filter(k => !/^(?:bbox|neighbour_ids)/.test(k) && r.some(v => v[k] != null && v[k] !== '')), sel = studio.labelLayer?.state.selected;
    side.innerHTML = `<div class="bn-sidebar"><button type="button" class="ws-btn small" id="rawCsv">Save CSV</button><span class="ws-muted">${r.length.toLocaleString('en')} nuclei${r.length > 500 ? ', first 500 shown' : ''}</span></div><div class="st-table-wrap bn-raw" tabindex="0" role="region" aria-label="Every measurement"><table class="st-table"><thead><tr>${keys.map(k => `<th scope="col">${esc(nice(k))}</th>`).join('')}</tr></thead><tbody>${r.slice(0, 500).map(v => `<tr data-id="${v.object_id}"${v.object_id === sel ? ' class="is-selected"' : ''}>${keys.map(k => `<td>${typeof v[k] === 'number' ? fmt(v[k]) : esc(v[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function drawSide() {
    if (tab === 'tool' || !studio.stack) return; const s = studio.stack, key = [tab, studio.z, studio.t, rows().length, studio.labelLayer?.state.selected, JSON.stringify(studio.display)].join('|'); if (side.dataset.k === key && side.stack === s && side.rows === rows()) return; side.dataset.k = key; side.stack = s; side.rows = rows();
    if (tab === 'diagrams') drawDiagrams(); else if (tab === 'images') drawImages(); else { const t = side.querySelector('.bn-raw'), at = t ? [t.scrollLeft, t.scrollTop] : null; drawRaw(); if (at) { const n = side.querySelector('.bn-raw'); if (n) [n.scrollLeft, n.scrollTop] = at; } }
  }
  let queued = false; const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; drawViews(); drawSide(); }); } };
  studio.onDraw(later); studio.onObjects(later); studio.onChange(later); doc.addEventListener('studio-classes', later); drawViews();
}
