// Layout: arrange the workstation for how you work, and keep it. Panel side, panel width, density,
// which tools show in the tool bar, and the rail. Saved in this browser (layout only, never image data),
// and as a file to share one lab's setup. Nothing here changes an analysis.

const KEY = 'bionuclei.studio.userlayout.v1';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const DEFAULTS = { side: 'right', width: 440, density: 'comfortable', rail: 'labels', hidden: [] };
const WIDTH = [320, 720];
const KEEP = new Set(['open']); // the way in is never hidden

export function cleanLayout(x) {
  const o = { ...DEFAULTS };
  if (!x || typeof x !== 'object') return o;
  if (x.side === 'left' || x.side === 'right') o.side = x.side;
  const w = Math.round(Number(x.width)); if (w >= WIDTH[0] && w <= WIDTH[1]) o.width = w;
  if (x.density === 'compact' || x.density === 'comfortable') o.density = x.density;
  if (x.rail === 'icons' || x.rail === 'labels') o.rail = x.rail;
  if (Array.isArray(x.hidden)) o.hidden = [...new Set(x.hidden.filter(s => typeof s === 'string' && /^[a-z0-9]{1,20}$/.test(s) && !KEEP.has(s)))];
  return o;
}

const read = () => { try { return cleanLayout(JSON.parse(localStorage.getItem(KEY))); } catch { return { ...DEFAULTS }; } };
const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode: this visit only */ } };

export function applyLayout(doc, l) {
  const b = doc.body;
  b.classList.toggle('ly-panel-left', l.side === 'left');
  b.classList.toggle('ly-compact', l.density === 'compact');
  b.classList.toggle('ly-rail-icons', l.rail === 'icons');
  b.style.setProperty('--st-insp-w', `${l.width}px`);
  doc.querySelectorAll('#studioSteps li[data-step]').forEach(li => { li.classList.toggle('ly-hidden', l.hidden.includes(li.dataset.step)); });
  // A group whose tools are all hidden hides its heading too.
  doc.querySelectorAll('#studioSteps .st-group').forEach(p => {
    const ul = p.nextElementSibling; if (!ul) return;
    p.classList.toggle('ly-hidden', ![...ul.querySelectorAll('li[data-step]')].some(li => !li.classList.contains('ly-hidden')));
  });
  dispatchEvent(new Event('resize'));
}

export function mountLayout(studio, doc = document) {
  const $ = id => doc.getElementById(id);
  let layout = read();
  applyLayout(doc, layout);
  const tools = [...doc.querySelectorAll('#studioSteps li[data-step]')].map(li => ({ id: li.dataset.step, name: li.querySelector('span')?.textContent.trim() || li.dataset.step, group: li.closest('ul')?.previousElementSibling?.textContent.trim() || '' }));

  const btn = doc.createElement('button');
  btn.type = 'button'; btn.id = 'barLayout'; btn.className = 'ws-btn ghost small'; btn.textContent = 'Layout';
  btn.title = 'Arrange the workstation: panel side and width, density, which tools show'; btn.setAttribute('aria-haspopup', 'dialog');
  const anchor = $('barUpdates') || $('barHelp'); anchor?.before(btn);

  const dlg = doc.createElement('dialog');
  dlg.id = 'layoutDialog'; dlg.className = 'st-dialog ly-dialog'; dlg.setAttribute('aria-labelledby', 'lyTitle');
  dlg.innerHTML = `<form method="dialog">
    <h2 id="lyTitle">Layout</h2>
    <p class="ws-muted">How the workstation looks on this browser. Analyses are not affected. Saved here, or as a file to share.</p>
    <fieldset><legend>Tool panel</legend>
      <label><input type="radio" name="lySide" value="right"> Right of the image</label>
      <label><input type="radio" name="lySide" value="left"> Left of the image</label>
      <label class="ly-width">Width <input type="range" id="lyWidth" min="${WIDTH[0]}" max="${WIDTH[1]}" step="10"> <output id="lyWidthOut"></output></label>
    </fieldset>
    <fieldset><legend>Density</legend>
      <label><input type="radio" name="lyDensity" value="comfortable"> Comfortable</label>
      <label><input type="radio" name="lyDensity" value="compact"> Compact</label>
    </fieldset>
    <fieldset><legend>Tool bar</legend>
      <label><input type="radio" name="lyRail" value="labels"> Icons and names</label>
      <label><input type="radio" name="lyRail" value="icons"> Icons only</label>
    </fieldset>
    <fieldset><legend>Tools shown</legend>
      <div class="ly-toolgrid" id="lyTools">${tools.map(t => `<label title="${esc(t.group)}"><input type="checkbox" value="${esc(t.id)}"${KEEP.has(t.id) ? ' disabled' : ''}> ${esc(t.name)}</label>`).join('')}</div>
    </fieldset>
    <div class="st-row">
      <button class="ws-btn ghost small" type="button" id="lySaveFile">Save layout as a file</button>
      <label class="ws-btn ghost small st-file">Load a layout file <input type="file" id="lyLoadFile" accept=".json,application/json"></label>
      <button class="ws-btn ghost small" type="button" id="lyReset">Reset</button>
      <button class="ws-btn small" value="close">Done</button>
    </div>
    <p class="ws-fine" id="lyMsg" role="status"></p>
  </form>`;
  doc.body.appendChild(dlg);

  const q = s => dlg.querySelector(s);
  function fill() {
    q(`input[name=lySide][value=${layout.side}]`).checked = true;
    q(`input[name=lyDensity][value=${layout.density}]`).checked = true;
    q(`input[name=lyRail][value=${layout.rail}]`).checked = true;
    q('#lyWidth').value = layout.width; q('#lyWidthOut').textContent = `${layout.width} px`;
    dlg.querySelectorAll('#lyTools input').forEach(i => { i.checked = !layout.hidden.includes(i.value); });
  }
  function set(patch) { layout = cleanLayout({ ...layout, ...patch }); write(layout); applyLayout(doc, layout); fill(); }
  dlg.addEventListener('change', e => {
    const t = e.target;
    if (t.name === 'lySide') set({ side: t.value });
    else if (t.name === 'lyDensity') set({ density: t.value });
    else if (t.name === 'lyRail') set({ rail: t.value });
    else if (t.closest('#lyTools')) set({ hidden: [...dlg.querySelectorAll('#lyTools input')].filter(i => !i.checked).map(i => i.value) });
  });
  q('#lyWidth').addEventListener('input', e => set({ width: +e.target.value }));
  q('#lyReset').addEventListener('click', () => { set({ ...DEFAULTS }); q('#lyMsg').textContent = 'Back to the standard layout.'; });
  q('#lySaveFile').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ bionuclei_layout: 1, ...layout }, null, 2) + '\n'], { type: 'application/json' });
    const a = doc.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'bionuclei-layout.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    q('#lyMsg').textContent = 'Saved bionuclei-layout.json. Load it on another computer to get the same layout.';
  });
  q('#lyLoadFile').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      if (f.size > 64 * 1024) throw new Error('too large');
      const data = JSON.parse(await f.text());
      if (!data || data.bionuclei_layout !== 1) throw new Error('not a layout');
      set(data); q('#lyMsg').textContent = `Loaded ${f.name}.`;
    } catch { q('#lyMsg').textContent = 'That is not a BioNuclei layout file. Nothing changed.'; }
  });
  btn.addEventListener('click', () => { fill(); q('#lyMsg').textContent = ''; dlg.showModal(); });
  studio.layout = { get: () => ({ ...layout }), set };
}
