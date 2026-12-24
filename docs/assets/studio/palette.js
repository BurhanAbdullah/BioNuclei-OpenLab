// Command palette: type to find any tool or action, then press Enter. Commands press the
// existing buttons, so each action has one implementation and stays disabled when it is.

export function rank(query, items) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.map((item, i) => {
    const text = `${item.label} ${item.words || ''}`.toLowerCase();
    if (!words.every(w => text.includes(w))) return null;
    const label = item.label.toLowerCase();
    const score = words.reduce((s, w) => s + (label.startsWith(w) ? 3 : label.includes(` ${w}`) ? 2 : label.includes(w) ? 1 : 0), 0);
    return { item, score, i };
  }).filter(Boolean).sort((a, b) => b.score - a.score || a.i - b.i).map(r => r.item);
}

export function mountPalette(studio, doc = document) {
  const $ = id => doc.getElementById(id), dlg = $('paletteDialog'); if (!dlg) return;
  const input = $('paletteInput'), list = $('paletteList'); let items = [], at = 0;
  const press = id => () => { const b = $(id), card = b?.closest('.ws-card'); if (card?.id) doc.dispatchEvent(new CustomEvent('studio-show-tool', { detail: card.id })); b?.click(); };
  const go = href => () => doc.querySelector(`#studioSteps a[href="${href}"]`)?.click();
  const B = (label, id, words = '', keys = '') => ({ label, words, keys, run: press(id), off: () => { const b = $(id); return !b || b.disabled || !!b.closest('[hidden]'); } });
  const L = (label, run, words = '', keys = '', need = () => !!studio.stack) => ({ label, words, keys, run, off: () => !need() });
  const commands = () => [
    L('Open a file', () => $('studioFile').click(), 'tiff image browse', '', () => true), B('Use the sample image', 'studioSample', 'bbbc039 example'),
    ...[...doc.querySelectorAll('#studioSteps a[href^="#"]')].map(a => ({ label: `Go to ${a.querySelector('span').textContent.trim()}`, words: a.title, run: go(a.getAttribute('href')), off: () => !studio.stack && !['#openCard', '#runtimeCard'].includes(a.getAttribute('href')) })),
    L('Layers: show or hide the panel', press('layersToggle'), '', 'L'),
    L('Labels: new layer', press('lyNew'), 'annotate draw by hand'), L('Labels: paint', () => studio.labelLayer.setTool('paint'), 'brush annotate', 'P'), L('Labels: erase', () => studio.labelLayer.setTool('erase'), 'rubber', 'E'),
    L('Labels: fill', () => studio.labelLayer.setTool('fill'), 'bucket', 'G'), L('Labels: undo last edit', () => studio.labelLayer.undo(), '', '', () => !!studio.labelLayer?.state.canUndo),
    B('Segment nuclei', 'morphRun', 'outline objects morphology'), B('Detect spots', 'fociRun', 'foci puncta'), B('Analyse chromatin', 'chRun', 'domains texture'), B('Build the 3-D view', 'v3Build', 'volume render'),
    B('Fit image to the viewer', 'fitView', 'zoom home', 'F'), B('Actual size', 'zoomActual', 'zoom 1:1', '1'), B('Zoom in', 'zoomIn', '', '+'), B('Zoom out', 'zoomOut', '', '-'), B('Full screen', 'viewFull', '', 'Shift F'),
    ...($('barInstall') && !$('barInstall').hidden ? [B('Install app', 'barInstall', 'offline desktop')] : []), B('Show or hide overlays', 'overlayToggle', 'outlines', 'O'), B('Image only', 'imageOnly', 'hide panels', 'I'), B('One tool or all tools', 'toolsMode', 'panels list'), B('Select a crop area', 'cropMode', '', 'C'), B('Compare with the previous version', 'compareBtn', '', 'B'),
    B('Play Z planes', 'zPlay', 'stop animate'), B('Play time points', 'tPlay', 'stop animate movie'),
    B('Undo image step', 'undoBtn', '', 'Ctrl Z'), B('Redo image step', 'redoBtn', '', 'Ctrl Shift Z'), B('Reset to the original image', 'resetBtn'),
    B('Save session', 'sessionSave', 'export steps'), B('Export objects table (CSV)', 'morphCsv', 'measurements'), B('Export label image (TIFF)', 'morphMask', 'mask'), B('Export current image (TIFF)', 'expTiff'), B('Export figure (PNG)', 'expFig', 'scale bar'), B('Export provenance (JSON)', 'expProv', 'history steps'),
    B('Switch light or dark theme', 'themeToggle', 'appearance'), B('Keyboard shortcuts', 'keysOpen', 'help', '?'), B('Check for updates', 'barUpdates', 'help'), B('Layout: arrange the workstation', 'barLayout', 'panel side width compact density hide tools customise'), B('Take the one-minute tour', 'tourStart', 'help'),
  ];
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function render() {
    items = rank(input.value, commands().filter(c => !c.off()));
    at = Math.min(at, Math.max(0, items.length - 1));
    list.innerHTML = items.map((c, i) => `<li role="option" id="pal-${i}" aria-selected="${i === at}"><span>${esc(c.label)}</span>${c.keys ? `<kbd>${esc(c.keys)}</kbd>` : ''}</li>`).join('') || '<li class="is-empty">No command matches.</li>';
    input.setAttribute('aria-activedescendant', items.length ? `pal-${at}` : '');
    $(`pal-${at}`)?.scrollIntoView({ block: 'nearest' });
  }
  const open = () => { if (dlg.open) return; input.value = ''; at = 0; dlg.showModal(); render(); input.focus(); };
  const run = i => { const c = items[i]; if (!c) return; dlg.close(); c.run(); };
  input.addEventListener('input', () => { at = 0; render(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) at = (at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; render(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(at); }
  });
  list.addEventListener('click', e => { const li = e.target.closest('li[role=option]'); if (li) run([...list.children].indexOf(li)); });
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  $('paletteOpen')?.addEventListener('click', open);
  doc.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if ((k === 'k' && !e.shiftKey) || (k === 'p' && e.shiftKey)) { e.preventDefault(); if (dlg.open) dlg.close(); else open(); }
  });
}
