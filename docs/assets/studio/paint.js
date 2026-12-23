// Label painting: a round brush, a flood fill and a colour pick on an integer label image.
// Pure functions on Int32Array labels, so they are tested without a browser.

// Draw a round brush along a line. With value > 0 only background and the same label are
// painted, so neighbouring nuclei keep their shape. With value 0 the brush erases any label.
// Returns the number of pixels that changed.
export function paintLine(labels, w, h, x0, y0, x1, y1, diameter, value) {
  const r = Math.max(0.5, diameter / 2), r2 = r * r, steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  let changed = 0;
  for (let s = 0; s <= steps; s++) {
    const cx = x0 + (x1 - x0) * s / steps, cy = y0 + (y1 - y0) * s / steps;
    for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(h - 1, Math.floor(cy + r)); y++) {
      for (let x = Math.max(0, Math.ceil(cx - r)); x <= Math.min(w - 1, Math.floor(cx + r)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > r2) continue;
        const i = y * w + x, l = labels[i];
        if (l === value || (value > 0 && l !== 0)) continue;
        labels[i] = value; changed++;
      }
    }
  }
  return changed;
}

// The 4-connected region with the same label as the start pixel. A diagonal gap does not leak.
export function regionAt(labels, w, h, x, y) {
  const start = y * w + x, from = labels[start], seen = new Uint8Array(labels.length), stack = [start], pixels = [];
  let touchesEdge = false;
  seen[start] = 1;
  while (stack.length) {
    const i = stack.pop(), px = i % w, py = (i - px) / w;
    pixels.push(i);
    if (px === 0 || py === 0 || px === w - 1 || py === h - 1) touchesEdge = true;
    if (px > 0 && !seen[i - 1] && labels[i - 1] === from) { seen[i - 1] = 1; stack.push(i - 1); }
    if (px < w - 1 && !seen[i + 1] && labels[i + 1] === from) { seen[i + 1] = 1; stack.push(i + 1); }
    if (py > 0 && !seen[i - w] && labels[i - w] === from) { seen[i - w] = 1; stack.push(i - w); }
    if (py < h - 1 && !seen[i + w] && labels[i + w] === from) { seen[i + w] = 1; stack.push(i + w); }
  }
  return { pixels, touchesEdge, from };
}

// Fill the region under the pointer. A background region that reaches the image edge is the
// space around the nuclei, not the inside of an outline, so it is refused.
export function fillAt(labels, w, h, x, y, value) {
  const region = regionAt(labels, w, h, x, y);
  if (region.from === value) return { changed: 0, reason: 'same' };
  if (region.from === 0 && region.touchesEdge) return { changed: 0, reason: 'open' };
  for (const i of region.pixels) labels[i] = value;
  return { changed: region.pixels.length, reason: null };
}
