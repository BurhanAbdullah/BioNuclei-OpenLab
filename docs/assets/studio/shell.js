// The workstation shell: one tool panel at a time, setting presets, the Object and Project tabs
// beside the image, the minimap and the image-only view. It moves nothing and renames nothing.
// Every control keeps its id, and choosing "All tools" shows the long list as before.

import { nice } from './phenotype.js?v=d23bb34623';

const TOOLS_KEY = 'bionuclei.studio.tools.v1', PRESET_KEY = 'bionuclei.studio.presets.v1';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

// Starting points, not validated settings. Each only fills in fields that are on the page.
export const PRESETS = [
  { name: 'Nuclei', card: 'morphCard', set: { morphModel: 'classical', morphSmooth: 1, morphMinArea: 80, morphSplit: true, morphSeed: 8 }, hint: 'DAPI or Hoechst, about 20 to 40 px across' },
  { name: 'Large nuclei', card: 'morphCard', set: { morphModel: 'classical', morphSmooth: 2, morphMinArea: 400, morphSplit: true, morphSeed: 18 }, hint: 'Nuclei over about 50 px across' },
  { name: 'Small nuclei', card: 'morphCard', set: { morphModel: 'classical', morphSmooth: 0.7, morphMinArea: 25, morphSplit: true, morphSeed: 4 }, hint: 'Nuclei under about 15 px across' },
  { name: 'Fine spots', card: 'fociCard', set: { fociMethod: 'log', fociDiam: 3, fociSens: 6 }, hint: 'Single-molecule FISH and other spots near the resolution limit' },
  { name: 'Repair foci', card: 'fociCard', set: { fociMethod: 'log', fociDiam: 7, fociSens: 5 }, hint: '53BP1 or γH2AX, several pixels across' },
];
const SAVED = { morphCard: ['morphModel', 'morphSmooth', 'morphMinArea', 'morphSplit', 'morphSeed', 'morphBorder'], fociCard: ['fociMethod', 'fociDiam', 'fociSens', 'fociDist'] };

export function mountShell(studio, doc = document) {
  const $ = id => doc.getElementById(id), body = doc.body;
  const cards = [...doc.querySelectorAll('#studioMain .ws-card')].filter(c => c.id && c.id !== 'viewerCard');
  const wide = matchMedia('(min-width:1200px)');

  // ---------- one tool at a time ----------
  let mode = load(TOOLS_KEY, 'one') === 'all' ? 'all' : 'one', open = null;
  const toggle = doc.createElement('button');
  toggle.type = 'button'; toggle.id = 'toolsMode'; toggle.className = 'st-ribbon-mode';
  $('studioSteps').after(toggle);
  function showTool(id, scroll = true) {
    const card = $(id); if (!card || !cards.includes(card)) return;
    doc.dispatchEvent(new CustomEvent('studio-tool-shown', { detail: id }));
    open = id; cards.forEach(c => c.classList.toggle('is-open-tool', c === card));
    if (mode === 'one' && wide.matches) {
      card._stExpand?.();
      doc.querySelectorAll('#studioSteps li').forEach(li => li.classList.toggle('is-current', li.querySelector('a')?.getAttribute('href') === `#${id}`));
      const li = doc.querySelector('#studioSteps li.is-current'), nav = $('studioSteps'); if (li && (li.offsetLeft < nav.scrollLeft || li.offsetLeft + li.offsetWidth > nav.scrollLeft + nav.clientWidth)) nav.scrollLeft = li.offsetLeft - 60;
      if (scroll) scrollTo({ top: 0 });
      dispatchEvent(new Event('resize')); // a panel that was hidden has no size until now
    }
  }
  function setMode(m, remember) {
    mode = m; body.classList.toggle('one-tool', m === 'one');
    toggle.textContent = m === 'one' ? 'All tools' : 'One tool'; toggle.title = m === 'one' ? 'Show every tool panel in one long list' : 'Show only the tool you choose';
    if (remember) save(TOOLS_KEY, m);
    dispatchEvent(new Event('resize'));
  }
  toggle.addEventListener('click', () => setMode(mode === 'one' ? 'all' : 'one', true));
  setMode(mode, false); showTool($('assistantCard') ? 'assistantCard' : 'morphCard', false);
  // Any link to a tool panel opens it, wherever the link is.
  doc.addEventListener('click', ev => { const a = ev.target.closest?.('a[href^="#"]'), id = a?.getAttribute('href').slice(1); if (id && studio.stack && cards.some(c => c.id === id)) { if (mode === 'one' && wide.matches) ev.preventDefault(); showTool(id); } });
  doc.addEventListener('studio-show-tool', ev => showTool(ev.detail, false));
  studio.showTool = showTool;

  // ---------- presets ----------
  const bar = $('presetBar');
  function field(id, v) { const e = $(id); if (!e) return; if (e.type === 'checkbox') e.checked = !!v; else e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }
  function drawPresets() {
    const mine = load(PRESET_KEY, []);
    bar.innerHTML = `<span class="st-preset-label">Presets</span>${PRESETS.map((p, i) => `<button type="button" class="st-preset" data-p="${i}" title="${esc(p.hint)}. A starting point, not a validated setting.">${esc(p.name)}</button>`).join('')}${mine.map((p, i) => `<span class="st-preset is-mine"><button type="button" data-m="${i}" title="Your preset">${esc(p.name)}</button><button type="button" data-x="${i}" aria-label="Remove the preset ${esc(p.name)}" title="Remove">×</button></span>`).join('')}
      <form id="presetForm" hidden><input id="presetName" type="text" maxlength="30" aria-label="Name of the preset" placeholder="Name"><button type="submit">Save</button></form><button type="button" class="st-preset" id="presetAdd" title="Save the settings of Segmentation and Foci on this computer">+ Save current</button>`;
  }
  function apply(p) { for (const [id, v] of Object.entries(p.set)) field(id, v); showTool(p.card); studio.message(`${p.name}: settings filled in. Check them, then run the tool.`); }
  bar.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.p) apply(PRESETS[+b.dataset.p]);
    else if (b.dataset.m) apply(load(PRESET_KEY, [])[+b.dataset.m]);
    else if (b.dataset.x) { const m = load(PRESET_KEY, []); m.splice(+b.dataset.x, 1); save(PRESET_KEY, m); drawPresets(); }
    else if (b.id === 'presetAdd') { $('presetForm').hidden = false; b.hidden = true; $('presetName').focus(); }
  });
  bar.addEventListener('submit', ev => {
    ev.preventDefault(); const name = $('presetName').value.trim(); if (!name) return;
    const card = open === 'fociCard' ? 'fociCard' : 'morphCard', set = {};
    for (const id of SAVED[card]) { const e = $(id); if (e && (e.type === 'checkbox' || e.value !== '')) set[id] = e.type === 'checkbox' ? e.checked : e.value; }
    save(PRESET_KEY, [...load(PRESET_KEY, []), { name, card, set }].slice(-12)); drawPresets();
  });
  drawPresets();

  // ---------- Layers, Object and Project beside the image ----------
  const dock = $('layersDock');
  const group = doc.createElement('div'); group.id = 'dkLayers'; group.append(...dock.childNodes);
  const tabs = doc.createElement('div'); tabs.className = 'dk-tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Beside the image');
  const TABS = [['dkLayers', 'Layers'], ['dkObject', 'Object'], ['dkProject', 'Project']];
  tabs.innerHTML = TABS.map(([id, t], i) => `<button type="button" role="tab" id="${id}Tab" aria-controls="${id}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${t}</button>`).join('');
  const object = doc.createElement('div'), project = doc.createElement('div'); object.id = 'dkObject'; project.id = 'dkProject'; object.hidden = project.hidden = true;
  for (const [id] of TABS) { const el = { dkLayers: group, dkObject: object, dkProject: project }[id]; el.setAttribute('role', 'tabpanel'); el.setAttribute('aria-labelledby', `${id}Tab`); }
  dock.append(tabs, group, object, project); dock.setAttribute('aria-label', 'Layers, object and project');
  let tab = 'dkLayers';
  function setTab(id, focus) { tab = id; for (const [k] of TABS) { const on = k === id, b = $(`${k}Tab`); $(k).hidden = !on; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); } drawObject(); drawProject(); }
  tabs.addEventListener('click', ev => { const b = ev.target.closest('[role=tab]'); if (b) setTab(b.getAttribute('aria-controls')); });
  tabs.addEventListener('keydown', ev => { const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]; if (!d) return; ev.preventDefault(); const i = TABS.findIndex(([k]) => k === tab); setTab(TABS[(i + d + TABS.length) % TABS.length][0], true); });

  let lastSel = null;
  function drawObject() {
    const r = studio.nucleiTool?.result, id = studio.labelLayer?.state.selected, row = id && r?.rows.find(x => x.object_id === id);
    if (id && id !== lastSel && row && tab === 'dkLayers' && !studio.labelLayer.state.tool && !dock.hidden) { lastSel = id; setTab('dkObject'); return; }
    lastSel = id; if (object.hidden) return;
    if (!row) { object.innerHTML = `<section><p class="ly-note">${r ? 'Click a nucleus on the image, in the table or on the plot.' : 'Outline the nuclei first. Then click one to see its measurements.'}</p>${r?.rows.length ? '<button type="button" class="st-tool" data-go="1">First nucleus</button>' : ''}</section>`; return; }
    const at = r.rows.indexOf(row), cls = studio.phenotype?.classOf(id), num = v => typeof v === 'boolean' ? (v ? 'yes' : 'no') : typeof v === 'number' ? String(+v.toPrecision(4)) : esc(v);
    const show = Object.entries(row).filter(([k, v]) => !/^(object_id|neighbour_ids|bbox)/.test(k) && v !== null && v !== '');
    const had = object.contains(doc.activeElement) ? doc.activeElement.dataset.go : null;
    object.innerHTML = `<section><div class="ly-head"><h3>Nucleus ${id}</h3><span class="ob-nav"><button type="button" class="st-tool" data-go="-1" aria-label="Previous nucleus"${at ? '' : ' disabled'}>‹</button><button type="button" class="st-tool" data-go="1" aria-label="Next nucleus"${at < r.rows.length - 1 ? '' : ' disabled'}>›</button></span></div>
      <canvas id="obCrop" width="212" height="150" role="img" aria-label="Nucleus ${id}, enlarged"></canvas>
      ${cls ? `<p class="ob-class"><i style="background:${cls.colour}"></i>${esc(cls.name)}</p>` : ''}<dl class="ob-list">${show.map(([k, v]) => `<dt>${esc(nice(k))}</dt><dd>${num(v)}</dd>`).join('')}</dl></section>`;
    if (had) object.querySelector(`[data-go="${had}"]:not(:disabled)`)?.focus({ preventScroll: true });
    const size = Math.max(30, (row.major_axis_length_px || 30) * 1.6), w = size * 212 / 150, x = row.centroid_x - w / 2, y = row.centroid_y - size / 2, c = $('obCrop').getContext('2d');
    c.imageSmoothingEnabled = false; c.fillStyle = '#000'; c.fillRect(0, 0, 212, 150); c.drawImage($('studioCanvas'), x, y, w, size, 0, 0, 212, 150); c.drawImage($('overlayCanvas'), x, y, w, size, 0, 0, 212, 150);
  }
  object.addEventListener('click', ev => { const d = +ev.target.closest('[data-go]')?.dataset.go; if (!d) return; const rows = studio.nucleiTool.result.rows, i = rows.findIndex(x => x.object_id === studio.labelLayer.state.selected); studio.nucleiTool.select(rows[i < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, i + d))].object_id); });

  function drawProject() {
    if (project.hidden) return; const s = studio.stack; if (!s) { project.innerHTML = '<section><p class="ly-note">Open an image to start.</p></section>'; return; }
    const steps = (s.history || []).map(h => h.operation.replace(/_/g, ' ')), L = studio.labelLayer?.state, N = studio.nucleiTool?.result, F = studio.fociTool?.result, C = studio.chromatinTool?.result, T = studio.trackTool?.result;
    const item = (card, name, value, exp, kids = '') => `<li><button type="button" data-card="${card}"><b>${esc(name)}</b>${exp ? ' <em>Experimental</em>' : ''}<span>${esc(value)}</span></button>${kids ? `<ol>${kids}</ol>` : ''}</li>`, sub = (card, name, value) => `<li><button type="button" data-card="${card}">${esc(name)}<span>${esc(value)}</span></button></li>`, P = N?.parameters;
    project.innerHTML = `<section><h3>${esc(s.source?.name || 'Image')}</h3><ol class="pj">${item('inspCard', 'Image', `${s.width} × ${s.height}, ${s.dtype}${s.sizeC > 1 ? `, ${s.sizeC} channels` : ''}`, false, s.channels.map((ch, c) => sub('channelsCard', ch.name || `Channel ${c + 1}`, studio.display[c]?.visible === false ? 'hidden' : 'shown')).join(''))}${item('procCard', 'Preprocessing', steps.length ? `${steps.length} step${steps.length === 1 ? '' : 's'}` : 'None. This is the original', false, steps.map((t, i) => sub('procCard', `${i + 1}. ${t[0].toUpperCase()}${t.slice(1)}`, '')).join(''))}
      ${item('morphCard', 'Nuclei', L?.exists ? `${L.count} ${L.stale ? 'on another plane or image' : 'outlined'}` : 'Not outlined yet', true, N ? sub('morphCard', 'Detection', P?.method || '') + sub('morphCard', 'Correction by hand', N.edits ? `${N.edits} edit${N.edits === 1 ? '' : 's'}` : 'None') + sub('phenoCard', 'Classes', studio.phenotype ? `${studio.phenotype.state.x?.replace(/_/g, ' ')} and ${studio.phenotype.state.y?.replace(/_/g, ' ')}` : '') + sub('morphCard', 'Measurements', `${Object.keys(N.rows[0] || {}).length} for each nucleus`) : '')}
      ${item('fociCard', 'Spots', F ? `${F.summary.total_spots} found` : 'Not run', true)}${item('chromatinCard', 'Chromatin', C ? `${C.domainCount} domains` : 'Not run', true)}${s.sizeT > 1 ? item('trackCard', 'Tracks', T ? `${T.summary.tracks} tracks` : 'Not run', true) + item('moleculeCard', 'Molecules', studio.moleculeTool?.result ? `${studio.moleculeTool.result.summary.tracks} tracks` : 'Not run', true) : ''}</ol><p class="ly-note">Save session keeps these steps. The image stays where it is.</p></section>`;
  }
  project.addEventListener('click', ev => { const b = ev.target.closest('[data-card]'); if (b) { showTool(b.dataset.card); if (mode === 'all') $(b.dataset.card).scrollIntoView({ block: 'start' }); } });

  // ---------- minimap ----------
  const wrap = $('canvasWrap'), map = doc.createElement('canvas'); map.id = 'miniMap'; map.width = 150; map.hidden = true; map.setAttribute('aria-hidden', 'true'); $('viewerCard').append(map);
  function drawMap() {
    const c = $('studioCanvas'), more = wrap.scrollWidth > wrap.clientWidth + 4 || wrap.scrollHeight > wrap.clientHeight + 4;
    map.hidden = !studio.stack || !more || !wide.matches; if (map.hidden) return;
    map.height = Math.max(20, Math.min(150, Math.round(150 * c.height / c.width))); map.style.bottom = `${$('viewerCard').clientHeight - wrap.offsetTop - wrap.offsetHeight + 14}px`; map.style.left = `${wrap.offsetLeft + 12}px`;
    const g = map.getContext('2d'); g.drawImage(c, 0, 0, map.width, map.height);
    const r = c.getBoundingClientRect(), v = wrap.getBoundingClientRect(), k = map.width / r.width, j = map.height / r.height; g.strokeStyle = '#ffd23d'; g.lineWidth = 2;
    const x = Math.max(0, (v.left - r.left) * k), y = Math.max(0, (v.top - r.top) * j); g.strokeRect(x + 1, y + 1, Math.min(map.width - x, wrap.clientWidth * k) - 2, Math.min(map.height - y, wrap.clientHeight * j) - 2);
  }
  const jump = ev => { const b = map.getBoundingClientRect(), c = $('studioCanvas'); wrap.scrollLeft = (ev.clientX - b.left) / b.width * c.offsetWidth - wrap.clientWidth / 2; wrap.scrollTop = (ev.clientY - b.top) / b.height * c.offsetHeight - wrap.clientHeight / 2; };
  map.addEventListener('pointerdown', ev => { map.setPointerCapture(ev.pointerId); jump(ev); map.onpointermove = jump; }); map.addEventListener('pointerup', () => { map.onpointermove = null; });
  wrap.addEventListener('scroll', drawMap, { passive: true }); addEventListener('resize', () => requestAnimationFrame(drawMap));

  // ---------- image only ----------
  const only = $('imageOnly');
  const setOnly = on => { body.classList.toggle('image-only', on); only.setAttribute('aria-pressed', String(on)); dispatchEvent(new Event('resize')); };
  only.addEventListener('click', () => setOnly(!body.classList.contains('image-only')));
  doc.addEventListener('keydown', ev => { if (ev.ctrlKey || ev.metaKey || ev.altKey || /^(input|textarea|select)$/i.test(ev.target?.tagName || '') || doc.querySelector('dialog[open]') || !studio.stack) return; if (ev.key === 'i' || ev.key === 'I') { ev.preventDefault(); setOnly(!body.classList.contains('image-only')); } else if (ev.key === 'Escape' && body.classList.contains('image-only')) setOnly(false); });

  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; drawObject(); drawProject(); drawMap(); }); } };
  studio.onDraw(later); studio.onObjects(later); studio.onZoom(later); doc.addEventListener('studio-classes', later);
  studio.onChange(s => { bar.hidden = !s; later(); });
}
