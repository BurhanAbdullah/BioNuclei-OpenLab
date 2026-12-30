// One-minute guided tour of Image Studio. Opens only when the user asks for it.
// A small non-modal panel points at one area at a time. Back, Next and Close are buttons,
// Escape closes, and focus moves to the panel so keyboard and screen-reader users can follow.

export const STEPS = [
  { target: '#openCard', title: 'Open an image', text: 'Drop a TIFF or OME-TIFF here, or use the sample. The file is read in this tab and is not uploaded.' },
  { target: '#viewerCard', title: 'Look at it', text: 'Zoom, pan, choose the Z plane and time point, and set the display range per channel. Display settings never change the pixel values.' },
  { target: '#procCard', title: 'Preprocess', text: 'Crop, project or subtract background. Every step is recorded with its parameters. Undo, Redo, Compare and Save session are below the steps.' },
  { target: '#morphCard', title: 'Measure', text: 'Segmentation, spot counting and chromatin measures are marked Experimental: they are validated on synthetic data only. Open "What this result does and does not mean" in each one.' },
  { target: '#view3dCard', title: '3-D', text: 'For Z stacks: volume view, slices and recordings. Drawing uses your graphics card. Measurements stay on the CPU.' },
  { target: '#exportCard', title: 'Export', text: 'Export images, tables and a provenance file that lists every step. Exports are new files. Your original file is never changed.' },
];

export function mountTour(button, { steps = STEPS, doc = document, openSample = null } = {}) {
  let index = -1, panel = null, lastTarget = null;

  function close() {
    if (lastTarget) lastTarget.classList.remove('st-tour-target');
    panel?.remove(); panel = null; index = -1;
    doc.removeEventListener('keydown', onKey);
    button.focus();
  }
  function onKey(e) { if (e.key === 'Escape') close(); }

  function show(i) {
    const visible = el => !!el && !el.closest('[hidden]');
    const available = steps.filter(s => visible(doc.querySelector(s.target)));
    const hiddenLater = steps.length - available.length;
    if (!available.length) return;
    index = Math.max(0, Math.min(i, available.length - 1));
    const step = available[index];
    const target = doc.querySelector(step.target);
    if (lastTarget) lastTarget.classList.remove('st-tour-target');
    doc.dispatchEvent(new CustomEvent('studio-show-tool', { detail: step.target.slice(1) }));
    target.classList.add('st-tour-target');
    lastTarget = target;
    target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (!panel) {
      panel = doc.createElement('div');
      panel.className = 'st-tour';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'false');
      panel.setAttribute('aria-labelledby', 'tourTitle');
      panel.tabIndex = -1;
      doc.body.appendChild(panel);
      doc.addEventListener('keydown', onKey);
    }
    const last = index === available.length - 1;
    const needImage = last && hiddenLater > 0 && openSample;
    panel.innerHTML = '';
    const counter = doc.createElement('p'); counter.className = 'ws-label'; counter.textContent = `Tour ${index + 1} of ${available.length + (needImage ? hiddenLater : 0)}`;
    const h = doc.createElement('h2'); h.id = 'tourTitle'; h.textContent = step.title;
    const p = doc.createElement('p'); p.textContent = needImage ? `${step.text} The other ${hiddenLater} areas appear once an image is open.` : step.text;
    const row = doc.createElement('div'); row.className = 'st-row';
    const mk = (label, cls, fn, disabled = false) => { const b = doc.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.disabled = disabled; b.addEventListener('click', fn); row.appendChild(b); return b; };
    mk('Back', 'ws-btn ghost small', () => show(index - 1), index === 0);
    const next = needImage
      ? mk('Open the sample and continue', 'ws-btn primary small', async () => { next.disabled = true; await openSample(); show(index + 1); })
      : mk(last ? 'Finish' : 'Next', 'ws-btn primary small', () => (last ? close() : show(index + 1)));
    mk('Close tour', 'ws-btn ghost small', close);
    panel.append(counter, h, p, row);
    next.focus({ preventScroll: true });
  }

  button.addEventListener('click', () => show(0));
  return { show, close, get index() { return index; } };
}
