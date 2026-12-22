// Workstation shell for Image Studio: the top bar (image name, undo, redo, export), the
// bottom status bar, the tool rail that follows the tool in view, and keyboard shortcuts.
// It only mirrors and forwards to the existing controls, so every tool keeps one source of truth.

export function mountWorkstation(studio, doc = document) {
  const $ = id => doc.getElementById(id);
  const forward = (bar, target) => {
    const b = $(bar), t = $(target); if (!b || !t) return;
    b.addEventListener('click', () => { if (!t.disabled) t.click(); });
    const sync = () => { b.disabled = t.disabled; };
    new MutationObserver(sync).observe(t, { attributes: true, attributeFilter: ['disabled'] }); sync();
  };
  forward('barUndo', 'undoBtn');
  forward('barRedo', 'redoBtn');

  // Current image in the top bar.
  studio.onChange(s => {
    doc.body.classList.toggle('has-image', !!s);
    const name = $('barImage'); if (!name) return;
    if (!s) { name.textContent = 'No image open'; name.removeAttribute('title'); return; }
    const dims = [`${s.width} × ${s.height}`, s.sizeC > 1 ? `${s.sizeC} channels` : null, s.sizeZ > 1 ? `${s.sizeZ} Z` : null, s.sizeT > 1 ? `${s.sizeT} time points` : null, s.dtype].filter(Boolean).join(' · ');
    name.textContent = `${s.source?.name || 'Image'} · ${dims}`;
    name.title = name.textContent;
  });

  // Status bar: "Ready" when there is no message, history length always.
  const msg = $('studioMsg'), idle = $('statusIdle');
  if (msg && idle) { const sync = () => { idle.hidden = !msg.hidden; }; new MutationObserver(sync).observe(msg, { attributes: true, attributeFilter: ['hidden'] }); sync(); }
  const list = $('historyList'), hist = $('barHistory');
  if (list && hist) {
    const sync = () => { const n = list.querySelectorAll('li:not(.ws-muted)').length; hist.textContent = n ? `History: ${n} operation${n === 1 ? '' : 's'}` : 'History: original image'; };
    new MutationObserver(sync).observe(list, { childList: true, subtree: true }); sync();
  }

  // Tool rail: highlight the tool in view, and briefly mark a tool reached from the rail.
  const links = [...doc.querySelectorAll('#studioSteps a[href^="#"]')];
  const byTarget = new Map(links.map(a => [a.getAttribute('href').slice(1), a.closest('li')]));
  // With one tool open at a time, the shell marks the open tool, not the scroll position.
  const oneTool = () => doc.body.classList.contains('one-tool') && doc.body.classList.contains('has-image') && matchMedia('(min-width:1200px)').matches;
  const setCurrent = id => { if (!oneTool()) byTarget.forEach((li, key) => li.classList.toggle('is-current', key === id)); };
  // The current tool is the last one whose heading has passed under the top bar. After a click
  // on the rail, scrolling stays with the clicked tool for a moment.
  let pinnedUntil = 0;
  const pickCurrent = () => {
    if (Date.now() < pinnedUntil) return;
    let best = null, bestTop = -Infinity, first = null, firstTop = Infinity;
    byTarget.forEach((_, id) => {
      const el = $(id); if (!el || el.closest('[hidden]') || getComputedStyle(el).position === 'sticky') return;
      const r = el.getBoundingClientRect(); if (r.bottom < 70 || r.top > innerHeight) return;
      if (r.top <= innerHeight * 0.4 && r.top > bestTop) { bestTop = r.top; best = id; }
      if (r.top < firstTop) { firstTop = r.top; first = id; }
    });
    if (best || first) setCurrent(best || first);
  };
  studio.onChange(() => requestAnimationFrame(pickCurrent)); pickCurrent();
  let ticking = false;
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; pickCurrent(); }); } }, { passive: true });
  links.forEach(a => a.addEventListener('click', ev => {
    const id = a.getAttribute('href').slice(1), el = $(id);
    if (!el || el.closest('[hidden]')) { ev.preventDefault(); studio.message('Open an image first. The tools appear once an image is open.', 'warn'); return; }
    setCurrent(id); pinnedUntil = Date.now() + 900;
    el.classList.remove('st-flash'); void el.offsetWidth; el.classList.add('st-flash');
    const focusable = el.querySelector('h1, h2'); if (focusable) { focusable.tabIndex = -1; setTimeout(() => focusable.focus({ preventScroll: true }), 0); }
  }));

  // Keyboard: Ctrl or Cmd + Z to undo, with Shift to redo, outside text fields.
  doc.addEventListener('keydown', ev => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== 'z' || ev.altKey) return;
    const t = ev.target; if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
    const btn = $(ev.shiftKey ? 'redoBtn' : 'undoBtn'); if (!btn || btn.disabled) return;
    ev.preventDefault(); btn.click();
  });

  mountProfessionalShell(studio, doc, { setCurrent, byTarget });
}

// Preferences for the layout only (never image data). Storage may be unavailable.
const PREFS_KEY = 'bionuclei.studio.layout.v1';
function readPrefs() { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } }
function writePrefs(patch) { try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), ...patch })); } catch { /* private mode */ } }

const NICE_UM = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

// The scale bar length for a pixel size (um per image pixel) and a display scale.
export function scaleBarLength(umPerPixel, scale, minPx = 60, maxPx = 160) {
  if (!(umPerPixel > 0) || !(scale > 0)) return null;
  const pxPerUm = scale / umPerPixel;
  const fit = NICE_UM.filter(L => L * pxPerUm >= minPx && L * pxPerUm <= maxPx);
  const L = fit.length ? fit[0] : NICE_UM.reduce((a, b) => (Math.abs(b * pxPerUm - 100) < Math.abs(a * pxPerUm - 100) ? b : a));
  return { um: L, px: Math.round(L * pxPerUm) };
}

function mountProfessionalShell(studio, doc, { setCurrent, byTarget }) {
  const $ = id => doc.getElementById(id);
  const body = doc.body, prefs = readPrefs();
  const typing = t => t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));
  const press = id => { const b = $(id); if (b && !b.disabled && !b.closest('[hidden]')) { b.click(); return true; } return false; };

  // Top bar: Save session mirrors the session button and its enabled state.
  const save = $('barSave'), sessionSave = $('sessionSave');
  if (save && sessionSave) {
    save.addEventListener('click', () => { if (!sessionSave.disabled) sessionSave.click(); });
    const sync = () => { save.disabled = sessionSave.disabled; };
    new MutationObserver(sync).observe(sessionSave, { attributes: true, attributeFilter: ['disabled'] }); sync();
  }

  // Trained-model chip: it reports only what the Segmentation panel actually checked.
  const chip = $('chipModel');
  const watchModel = el => {
    const sync = () => {
      // The panel's placeholder text is not a check: only read it once the trained model was chosen.
      const panel = doc.getElementById('morphServer');
      // A check already under way still reports its answer, even if another method is chosen meanwhile.
      if (!panel || (panel.hidden && chip.dataset.state !== 'checking')) return;
      const t = el.textContent || '';
      let state = 'unchecked', text = 'Trained model: not checked';
      if (/checking/i.test(t)) { state = 'checking'; text = 'Trained model: checking'; }
      else if (/model is loaded/i.test(t)) { state = 'ok'; text = 'Trained model: available'; }
      else if (/could not|not loaded|did not answer|no bionuclei server/i.test(t)) { state = 'down'; text = 'Trained model: unavailable'; }
      chip.dataset.state = state; chip.firstElementChild.textContent = text;
    };
    new MutationObserver(sync).observe(el, { childList: true, characterData: true, subtree: true });
    const panel = doc.getElementById('morphServer');
    if (panel) new MutationObserver(sync).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    sync();
  };
  if (chip) {
    const found = $('morphServerStatus');
    if (found) watchModel(found);
    else {
      const mo = new MutationObserver(() => { const el = $('morphServerStatus'); if (el) { mo.disconnect(); watchModel(el); } });
      mo.observe(body, { childList: true, subtree: true });
    }
  }

  // Tool rail: collapse to icons, remembered.
  const railBtn = $('railToggle');
  const setRail = collapsed => {
    body.classList.toggle('st-rail-collapsed', collapsed);
    if (railBtn) { railBtn.setAttribute('aria-expanded', String(!collapsed)); railBtn.title = collapsed ? 'Show the tool names' : 'Hide the tool names'; }
  };
  setRail(!!prefs.railCollapsed);
  railBtn?.addEventListener('click', () => { const c = !body.classList.contains('st-rail-collapsed'); setRail(c); writePrefs({ railCollapsed: c }); });

  // Inspector panels: each tool panel collapses to its heading, remembered per panel.
  const collapsed = new Set(prefs.collapsed || []);
  const panels = [...doc.querySelectorAll('#studioMain .ws-card')].filter(c => c.id && c.id !== 'viewerCard' && c.id !== 'openCard');
  for (const card of panels) {
    const head = card.querySelector('h2'); if (!head) continue;
    const btn = doc.createElement('button');
    btn.type = 'button'; btn.className = 'st-collapse';
    btn.setAttribute('aria-controls', card.id);
    const label = head.textContent.trim();
    const setState = c => {
      card.classList.toggle('is-collapsed', c);
      btn.setAttribute('aria-expanded', String(!c));
      btn.setAttribute('aria-label', `${c ? 'Expand' : 'Collapse'} ${label}`);
      btn.title = c ? 'Expand' : 'Collapse';
    };
    setState(collapsed.has(card.id));
    btn.addEventListener('click', () => {
      const c = !card.classList.contains('is-collapsed'); setState(c);
      c ? collapsed.add(card.id) : collapsed.delete(card.id); writePrefs({ collapsed: [...collapsed] });
    });
    card._stExpand = () => { if (card.classList.contains('is-collapsed')) { setState(false); collapsed.delete(card.id); writePrefs({ collapsed: [...collapsed] }); } };
    card.prepend(btn);
  }
  // A tool reached from the rail opens if it was collapsed.
  doc.querySelectorAll('#studioSteps a[href^="#"]').forEach(a => a.addEventListener('click', () => {
    const el = $(a.getAttribute('href').slice(1)); if (el && el._stExpand) el._stExpand();
  }));
  // Keyboard focus moving into a collapsed panel opens it, so no control is ever unreachable.
  doc.addEventListener('focusin', ev => { const card = ev.target.closest?.('.ws-card.is-collapsed'); if (card && card._stExpand && !ev.target.classList.contains('st-collapse')) card._stExpand(); });

  // Inspector width: drag the edge of the viewer, remembered, within limits.
  const viewer = $('viewerCard');
  const clampW = w => Math.max(340, Math.min(Math.round(innerWidth * 0.5), Math.round(w)));
  const setInsp = w => { if (w) body.style.setProperty('--st-insp-w', `${clampW(w)}px`); };
  setInsp(prefs.inspectorWidth);
  if (viewer) {
    const grip = doc.createElement('div');
    grip.className = 'st-grip'; grip.setAttribute('role', 'separator'); grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-label', 'Resize the tool panels'); grip.tabIndex = 0;
    viewer.append(grip);
    const current = () => parseFloat(getComputedStyle(body).getPropertyValue('--st-insp-w')) || 440;
    const syncGrip = () => {
      grip.setAttribute('aria-valuemin', '340'); grip.setAttribute('aria-valuemax', String(Math.round(innerWidth * 0.5)));
      grip.setAttribute('aria-valuenow', String(Math.round(current()))); grip.setAttribute('aria-valuetext', `Tool panels ${Math.round(current())} pixels wide`);
    };
    syncGrip(); addEventListener('resize', syncGrip);
    grip.addEventListener('pointerdown', ev => {
      ev.preventDefault(); grip.setPointerCapture(ev.pointerId); body.classList.add('st-resizing');
      const startX = ev.clientX, startW = current();
      const move = e => setInsp(startW - (e.clientX - startX));
      const up = () => { grip.removeEventListener('pointermove', move); body.classList.remove('st-resizing'); writePrefs({ inspectorWidth: current() }); dispatchEvent(new Event('resize')); };
      grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up, { once: true });
    });
    grip.addEventListener('keydown', ev => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault(); setInsp(current() + (ev.key === 'ArrowLeft' ? 24 : -24));
      writePrefs({ inspectorWidth: current() }); dispatchEvent(new Event('resize'));
    });
  }

  // Overlays on or off (display only).
  const ovBtn = $('overlayToggle'), wrap = $('canvasWrap');
  ovBtn?.addEventListener('click', () => {
    const on = ovBtn.getAttribute('aria-pressed') !== 'true';
    ovBtn.setAttribute('aria-pressed', String(on)); wrap?.classList.toggle('st-no-overlays', !on);
  });

  // Full screen viewer, where the browser allows it.
  const full = $('viewFull');
  if (full) {
    if (!doc.fullscreenEnabled) full.hidden = true;
    full.addEventListener('click', () => { if (doc.fullscreenElement) doc.exitFullscreen(); else viewer?.requestFullscreen?.().catch(() => studio.message('Full screen is not available in this browser.', 'warn')); });
    doc.addEventListener('fullscreenchange', () => { body.classList.toggle('st-fullscreen', !!doc.fullscreenElement); dispatchEvent(new Event('resize')); });
  }

  // Scale bar from the recorded pixel size. Hidden when the file has no calibration.
  const bar = $('scaleBar');
  const drawBar = () => {
    if (!bar) return;
    const s = studio.stack, cal = s && s.calibration, scale = studio.scale;
    const unit = cal && cal.unit ? String(cal.unit).replace(/^(micron|microns|micrometer|micrometre|um|µm|μm)$/i, 'µm') : '';
    const fit = cal && unit === 'µm' ? scaleBarLength(cal.x, scale) : null;
    bar.hidden = !fit;
    if (!fit) return;
    bar.querySelector('i').style.width = `${fit.px}px`;
    bar.querySelector('span').textContent = `${fit.um} µm`;
  };
  studio.onZoom?.(drawBar); studio.onChange(() => requestAnimationFrame(drawBar));

  // Keyboard shortcuts dialog.
  const dlg = $('keysDialog');
  const openKeys = () => { if (dlg && !dlg.open) dlg.showModal(); };
  $('keysOpen')?.addEventListener('click', openKeys);
  $('keysClose')?.addEventListener('click', () => dlg?.close());

  doc.addEventListener('keydown', ev => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || typing(ev.target) || (dlg && dlg.open)) return;
    const k = ev.key;
    let done = false;
    if (k === '?') { openKeys(); done = true; }
    else if (k === '[') { railBtn?.click(); done = true; }
    else if (!studio.stack) return;
    else if (k === 'f' && !ev.shiftKey) done = press('fitView');
    else if (k === 'F' && ev.shiftKey) done = press('viewFull');
    else if (k === '1') done = press('zoomActual');
    else if (k === '+' || k === '=') done = press('zoomIn');
    else if (k === '-' || k === '_') done = press('zoomOut');
    else if (k === 'c' || k === 'C') done = press('cropMode');
    else if (k === 'o' || k === 'O') done = press('overlayToggle');
    else if (k === 'b' || k === 'B') done = press('compareBtn');
    else if (k === ',' || k === '.' || k === '<' || k === '>') {
      const slider = $(ev.shiftKey || k === '<' || k === '>' ? 'tSlider' : 'zSlider');
      if (slider && !slider.closest('[hidden]')) {
        const v = Math.max(+slider.min, Math.min(+slider.max, +slider.value + (k === ',' || k === '<' ? -1 : 1)));
        if (v !== +slider.value) { slider.value = v; slider.dispatchEvent(new Event('input', { bubbles: true })); }
        done = true;
      }
    }
    if (done) ev.preventDefault();
  });
}
