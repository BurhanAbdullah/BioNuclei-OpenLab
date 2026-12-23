// Layers panel: one list of everything drawn in the viewer, with the controls of the selected
// layer above it. The arrangement (controls, list, viewer buttons beside the canvas) follows
// the convention of desktop viewers such as napari. The code and the drawing are our own.
// The panel owns no data. It reads and changes the same settings as the tool panels.

const KEY = 'bionuclei.studio.layers.v1';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ } };

// Results drawn over the image by the tool panels: [id, name, checkbox, "has results" element, tool].
const OVERLAYS = [
  ['spots', 'Spots', 'showSpots', 'fociResults', 'fociCard'],
  ['domains', 'Chromatin domains', 'chShow', 'chResults', 'chromatinCard'],
  ['lysosome', 'Lysosomes', 'show-lysosome', 'orgResults', 'organelleCard'],
  ['mito', 'Mitochondria', 'show-mito', 'orgResults', 'organelleCard'],
  ['cristae', 'Cristae', 'show-cristae', 'orgResults', 'organelleCard'],
  ['er', 'ER', 'show-er', 'orgResults', 'organelleCard'],
  ['golgi', 'Golgi', 'show-golgi', 'orgResults', 'organelleCard'],
  ['cyto', 'Cytoskeleton', 'show-cyto', 'orgResults', 'organelleCard'],
  ['tracks', 'Tracks', 'trkShow', 'trkResults', 'trackCard'],
  ['molecules', 'Molecules', 'molShow', 'molResults', 'moleculeCard'],
];
const TOOLS = [['pick', 'Pick', 'Select a label by clicking'], ['paint', 'Paint', 'Paint the active label (P)'], ['erase', 'Erase', 'Erase any label (E)'], ['fill', 'Fill', 'Fill a closed outline (G)']];

export function mountLayers(studio, doc = document) {
  const $ = id => doc.getElementById(id);
  const viewer = $('viewerCard'), dock = $('layersDock'), toggle = $('layersToggle');
  if (!viewer || !dock) return;
  let selected = 'ch0', hadLabels = false;

  dock.innerHTML = `
    <section aria-labelledby="lyCtlTitle"><h3 id="lyCtlTitle">Layer controls</h3><div id="lyControls"></div></section>
    <section class="ly-listwrap" aria-labelledby="lyListTitle">
      <div class="ly-head"><h3 id="lyListTitle">Layers</h3><button type="button" class="st-tool" id="lyNew" title="New labels layer, to outline nuclei by hand">+ Labels</button></div>
      <ul id="lyList" class="ly-list"></ul>
    </section>`;

  const shown = el => el && !el.closest('[hidden]');
  function layers() {
    const s = studio.stack; if (!s) return [];
    const out = [], L = studio.labelLayer?.state;
    for (const [id, name, box, has, tool] of OVERLAYS) {
      const b = $(box), on = $(`on-${id}`);
      if (b && shown($(has)) && (has !== 'orgResults' || on?.checked)) out.push({ id, name, kind: 'points', visible: b.checked, set: v => { if (b.checked !== v) b.click(); }, tool });
    }
    if (L?.exists) out.push({ id: 'labels', name: 'Nuclei labels', kind: 'labels', note: L.stale ? 'other plane' : String(L.count), visible: L.visible, set: v => studio.labelLayer.set({ visible: v }) });
    s.channels.forEach((ch, c) => { const d = studio.display[c]; out.push({ id: `ch${c}`, name: ch.name || `Channel ${c + 1}`, kind: 'image', colour: d.color, visible: d.visible, c, set: v => studio.setDisplay(c, { visible: v }) }); });
    return out;
  }

  const slider = (k, label, min, max, step, v, text) => `<label class="ly-row"><span>${label}</span><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}"><output>${text}</output></label>`;
  const num = v => Math.abs(v) >= 100 || Number.isInteger(v) ? String(Math.round(v)) : v.toPrecision(3);

  function controls(list) {
    const box = $('lyControls'), l = list.find(x => x.id === selected);
    if (box.contains(doc.activeElement) && doc.activeElement.type === 'range' && box.dataset.for === selected) { // keep the slider that is being dragged
      box.querySelectorAll('input[type=range]').forEach(i => { if (i !== doc.activeElement) refreshValue(i, l); else i.nextElementSibling.textContent = valueText(i.dataset.k, +i.value); }); return;
    }
    const focus = box.contains(doc.activeElement) ? doc.activeElement.dataset.f : null;
    box.dataset.for = selected;
    if (!l) { box.innerHTML = '<p class="ly-note">Open an image to see its layers.</p>'; return; }
    if (l.kind === 'image') {
      const d = studio.display[l.c], range = rangeOf(l.c);
      box.innerHTML = slider('opacity', 'Opacity', 0, 1, 0.05, d.opacity ?? 1, valueText('opacity', d.opacity ?? 1))
        + slider('min', 'Min', range[0], range[1], range[2], d.min, num(d.min)) + slider('max', 'Max', range[0], range[1], range[2], d.max, num(d.max))
        + slider('gamma', 'Gamma', 0.2, 3, 0.05, d.gamma, valueText('gamma', d.gamma))
        + `<div class="ly-row"><label>Colour <input type="color" data-k="color" data-f="color" value="${esc(d.color)}"></label><button type="button" class="st-tool" data-act="auto" data-f="auto">Auto contrast</button></div>
        <p class="ly-note">Display only. Pixel values do not change.</p>`;
    } else if (l.kind === 'labels') {
      const s = studio.labelLayer.state;
      box.innerHTML = `<div class="ly-tools" role="group" aria-label="Label tools">${TOOLS.map(([k, t, title]) => `<button type="button" class="st-tool" data-tool="${k}" data-f="${k}" aria-pressed="${s.tool === k}" title="${title}">${t}</button>`).join('')}</div>
        ${slider('brush', 'Brush', 1, 60, 1, s.brush, `${s.brush} px`)}${slider('opacity', 'Opacity', 0.1, 1, 0.05, s.opacity, valueText('opacity', s.opacity))}
        <div class="ly-row"><label><input type="checkbox" data-k="filled" data-f="filled"${s.filled ? ' checked' : ''}> Filled</label>
          <button type="button" class="st-tool" data-act="new" data-f="new" title="Start the next nucleus (M)">New nucleus</button>
          <button type="button" class="st-tool" data-act="undo" data-f="undo"${s.canUndo ? '' : ' disabled'} title="Undo the last edit by hand">Undo edit</button></div>
        <p class="ly-note">${s.stale ? 'These labels belong to another image or plane.' : s.is3d ? '3-D labels cannot be painted.' : s.tool && s.tool !== 'pick' ? `Painting nucleus ${s.active}. Paint does not change its neighbours.` : `${s.count} nuclei. Source: ${esc(s.source)}.`}</p>`;
    } else {
      box.innerHTML = `<p class="ly-note">Result of an analysis tool.</p><div class="ly-row"><button type="button" class="st-tool" data-act="tool" data-f="tool">Open its tool panel</button></div>`;
    }
    if (focus) box.querySelector(`[data-f="${focus}"]`)?.focus({ preventScroll: true });
  }
  const valueText = (k, v) => k === 'opacity' ? `${Math.round(v * 100)}%` : k === 'gamma' ? (+v).toFixed(2) : k === 'brush' ? `${v} px` : num(+v);
  function refreshValue(i, l) {
    if (!l) return; const k = i.dataset.k, v = l.kind === 'image' ? studio.display[l.c][k] : studio.labelLayer.state[k];
    if (v != null) { i.value = v; i.nextElementSibling.textContent = valueText(k, v); }
  }
  // Slider limits come from the Channels panel, which already knows the data range.
  function rangeOf(c) { const i = doc.querySelectorAll('#channelList .st-ch')[c]?.querySelector('[data-k=max]'); return i ? [+i.min, +i.max, +i.step || 1] : [0, 65535, 1]; }

  let last = '';
  function render(force) {
    const list = layers(), hasLabels = list.some(l => l.id === 'labels');
    if (hasLabels && !hadLabels) selected = 'labels';
    hadLabels = hasLabels;
    if (list.length && !list.some(l => l.id === selected)) selected = list.find(l => l.kind === 'image').id;
    if (dock.hidden) return;
    const key = JSON.stringify([selected, list.map(l => [l.id, l.name, l.visible, l.colour, l.note]), list.length && studio.display, studio.labelLayer?.state]);
    if (!force && key === last) return;
    last = key;
    const ul = $('lyList'), active = ul.contains(doc.activeElement) ? doc.activeElement.dataset.f : null;
    ul.innerHTML = list.map(l => `<li class="ly-item${l.id === selected ? ' is-selected' : ''}" data-id="${l.id}">
      <button type="button" class="ly-eye" data-f="eye-${l.id}" aria-pressed="${l.visible}" aria-label="Show ${esc(l.name)}" title="${l.visible ? 'Hide' : 'Show'}"><svg class="st-ic" aria-hidden="true"><use href="#i-eye"/></svg></button>
      <button type="button" class="ly-name" data-f="sel-${l.id}" aria-current="${l.id === selected}"><i class="ly-kind is-${l.kind}"${l.colour ? ` style="background:${esc(l.colour)}"` : ''}></i><span>${esc(l.name)}</span>${l.note ? `<small>${esc(l.note)}</small>` : ''}</button></li>`).join('');
    if (active) ul.querySelector(`[data-f="${active}"]`)?.focus({ preventScroll: true });
    controls(list);
  }

  $('lyList').addEventListener('click', e => {
    const li = e.target.closest('li'); if (!li) return;
    const l = layers().find(x => x.id === li.dataset.id); if (!l) return;
    if (e.target.closest('.ly-eye')) l.set(!l.visible); else { selected = l.id; if (l.kind !== 'labels' && studio.labelLayer?.state.tool) studio.labelLayer.setTool(null); }
    render(true);
  });
  $('lyNew').addEventListener('click', () => {
    const s = studio.labelLayer?.state; if (!studio.stack || !s) return;
    if (s.exists && s.count && !doc.defaultView.confirm('Replace the current nuclei labels with an empty layer? Save the label image first if you need it.')) return;
    studio.labelLayer.newLayer(); selected = 'labels'; render(true);
  });
  const box = $('lyControls');
  box.addEventListener('input', e => {
    const k = e.target.dataset.k, l = layers().find(x => x.id === selected); if (!k || !l) return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' ? +e.target.value : e.target.value;
    if (l.kind === 'image') studio.setDisplay(l.c, { [k]: v }); else studio.labelLayer.set({ [k]: v });
  });
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const l = layers().find(x => x.id === selected);
    if (b.dataset.tool) { const cur = studio.labelLayer.state.tool; studio.labelLayer.setTool(cur === b.dataset.tool ? null : b.dataset.tool); }
    if (b.dataset.act === 'auto') studio.autoDisplay(l.c);
    if (b.dataset.act === 'new') { studio.labelLayer.newLabel(); if (!['paint', 'fill'].includes(studio.labelLayer.state.tool)) studio.labelLayer.setTool('paint'); }
    if (b.dataset.act === 'undo') studio.labelLayer.undo();
    if (b.dataset.act === 'tool') doc.querySelector(`#studioSteps a[href="#${l.tool}"]`)?.click();
    render(true);
  });

  // Open or close the panel, remembered. Closed by default where the viewer would get too small.
  const wide = () => innerWidth >= 1400;
  const setOpen = (open, save) => {
    dock.hidden = !open; viewer.classList.toggle('has-dock', open);
    toggle?.setAttribute('aria-pressed', String(open));
    if (save) write({ open });
    render(true); dispatchEvent(new Event('resize'));
  };
  toggle?.addEventListener('click', () => setOpen(dock.hidden, true));
  setOpen(read().open ?? wide(), false);

  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; render(); }); } };
  studio.onDraw(later); studio.onChange(later); studio.onObjects(later);
  doc.addEventListener('studio-click-owner', later);
  doc.addEventListener('change', later);

  doc.addEventListener('keydown', ev => {
    const t = ev.target;
    if (ev.ctrlKey || ev.metaKey || ev.altKey || t?.isContentEditable || (/^(input|textarea|select)$/i.test(t?.tagName || '') && t.type !== 'range' && t.type !== 'checkbox') || doc.querySelector('dialog[open]')) return;
    const k = ev.key.toLowerCase(), L = studio.labelLayer;
    if (k === 'l') { toggle?.click(); ev.preventDefault(); return; }
    if (!studio.stack || !L) return;
    const tool = { p: 'paint', e: 'erase', g: 'fill' }[k];
    if (tool) { selected = 'labels'; L.setTool(L.state.tool === tool ? null : tool); }
    else if (k === 'm' && L.state.exists) { L.newLabel(); L.setTool('paint'); }
    else if (k === 'escape' && L.state.tool) L.setTool(null);
    else return;
    ev.preventDefault(); later();
  });

  mountPlayback(studio, doc);
}

// Play buttons for the Z and time sliders. Each frame waits for the previous one to be drawn.
function mountPlayback(studio, doc) {
  const $ = id => doc.getElementById(id);
  for (const [btn, slider, what] of [['zPlay', 'zSlider', 'Z planes'], ['tPlay', 'tSlider', 'time points']]) {
    const b = $(btn), s = $(slider); if (!b || !s) continue;
    let timer = 0, stack = null;
    const label = on => { b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '❚❚' : '▶'; b.setAttribute('aria-label', `${on ? 'Stop' : 'Play'} ${what}`); b.title = `${on ? 'Stop' : 'Play'} ${what}`; };
    const stop = () => { clearTimeout(timer); timer = 0; label(false); };
    const step = () => {
      if (studio.stack !== stack || +s.max < 1) { stop(); return; }
      s.value = +s.value >= +s.max ? 0 : +s.value + 1; s.dispatchEvent(new Event('input', { bubbles: true }));
      timer = setTimeout(step, 160);
    };
    b.addEventListener('click', () => { if (timer) stop(); else { stack = studio.stack; label(true); timer = setTimeout(step, 0); } });
    s.addEventListener('pointerdown', stop);
    label(false);
  }
}
