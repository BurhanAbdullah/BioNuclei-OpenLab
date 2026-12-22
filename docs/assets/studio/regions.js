// Regions, line profiles and image quality numbers. Pure functions, read only.
// Status: Tested. Checked against NumPy and SciPy on random inputs (scripts/validate_studio_random.py).

// A region is { type, x0, y0, x1, y1 } in pixels, or { type: 'freehand', points: [[x, y], ...] }.
// A pixel belongs to a region when its centre is inside. Returns the pixel indices.
export function pixelsOf(region, w, h) {
  const out = [], put = (x, y) => out.push(y * w + x);
  if (region.type === 'freehand') {
    const p = region.points, ys = p.map(q => q[1]);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(h - 1, Math.ceil(Math.max(...ys))); y++) {
      const cuts = []; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; if ((a[1] <= y) !== (b[1] <= y)) cuts.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) for (let x = Math.max(0, Math.ceil(cuts[i])); x < cuts[i + 1] && x < w; x++) put(x, y);
    }
    return out;
  }
  const x0 = Math.min(region.x0, region.x1), x1 = Math.max(region.x0, region.x1), y0 = Math.min(region.y0, region.y1), y1 = Math.max(region.y0, region.y1), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0 + 1) / 2, ry = (y1 - y0 + 1) / 2;
  for (let y = Math.max(0, Math.ceil(y0)); y <= Math.min(h - 1, y1); y++) for (let x = Math.max(0, Math.ceil(x0)); x <= Math.min(w - 1, x1); x++) if (region.type !== 'ellipse' || ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) put(x, y);
  return out;
}

export function regionStats(plane, pixels) {
  const n = pixels.length; if (!n) return null;
  const v = new Float64Array(n); let s = 0; for (let i = 0; i < n; i++) { v[i] = plane[pixels[i]]; s += v[i]; }
  const mean = s / n; let q = 0; for (const a of v) q += (a - mean) ** 2; v.sort();
  return { pixels: n, mean, sd: n > 1 ? Math.sqrt(q / (n - 1)) : 0, min: v[0], median: (v[(n - 1) >> 1] + v[n >> 1]) / 2, max: v[n - 1], sum: s };
}

// Values along a line, one sample per pixel of length, linear between pixels, averaged across `width` parallel lines.
export function lineProfile(plane, w, h, { x0, y0, x1, y1 }, width = 1) {
  const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.round(L) + 1), dx = (x1 - x0) / (n - 1), dy = (y1 - y0) / (n - 1), nx = L ? -(y1 - y0) / L : 0, ny = L ? (x1 - x0) / L : 0, out = new Array(n), step = L / (n - 1);
  const at = (x, y) => { if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN; const a = Math.min(w - 2, Math.floor(x)), b = Math.min(h - 2, Math.floor(y)), u = x - a, v = y - b; return (plane[b * w + a] * (1 - u) + plane[b * w + a + 1] * u) * (1 - v) + (plane[(b + 1) * w + a] * (1 - u) + plane[(b + 1) * w + a + 1] * u) * v; };
  for (let i = 0; i < n; i++) { let s = 0, m = 0; for (let k = 0; k < width; k++) { const o = k - (width - 1) / 2, v = at(x0 + i * dx + o * nx, y0 + i * dy + o * ny); if (!Number.isNaN(v)) { s += v; m++; } } out[i] = { distance: i * step, value: m ? s / m : null }; }
  return out;
}

// Numbers that say whether an image is fit to measure. Thresholds for the warnings are conventions.
export function imageQuality(plane, w, h, dtype) {
  const s = Float64Array.from(plane).sort(), n = s.length, pct = p => { const k = p * (n - 1), a = Math.floor(k), b = Math.ceil(k); return s[a] + (s[b] - s[a]) * (k - a); };
  const top = s[n - 1], limit = dtype === 'uint8' ? 255 : dtype === 'uint16' ? ([1023, 4095, 16383, 65535].find(v => v === top) ?? null) : null;
  let atTop = 0, zero = 0; for (const v of plane) { if (limit != null && v >= limit) atTop++; if (v === 0) zero++; }
  // Noise after Immerkaer 1996: the mean absolute response to a mask that cancels smooth structure.
  let a = 0; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; a += Math.abs(plane[i - w - 1] - 2 * plane[i - w] + plane[i - w + 1] - 2 * plane[i - 1] + 4 * plane[i] - 2 * plane[i + 1] + plane[i + w - 1] - 2 * plane[i + w] + plane[i + w + 1]); }
  const noise = w > 2 && h > 2 ? Math.sqrt(Math.PI / 2) * a / (6 * (w - 2) * (h - 2)) : null, background = pct(0.05), signal = pct(0.995) - background;
  // Uneven background: the 5th percentile of each of 4 x 4 tiles, as a share of the signal.
  const tiles = []; if (w >= 16 && h >= 16) for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const t = []; for (let y = Math.floor(j * h / 4); y < Math.floor((j + 1) * h / 4); y++) for (let x = Math.floor(i * w / 4); x < Math.floor((i + 1) * w / 4); x++) t.push(plane[y * w + x]); t.sort((p, q) => p - q); tiles.push(t[Math.floor(0.05 * (t.length - 1))]); }
  const uneven = tiles.length && signal > 0 ? (Math.max(...tiles) - Math.min(...tiles)) / signal : null, out = { minimum: s[0], maximum: top, median: pct(0.5), background, saturated_percent: limit == null ? 0 : 100 * atTop / n, zero_percent: 100 * zero / n, noise, signal_to_noise: noise > 0 ? signal / noise : null, uneven_background_percent: uneven == null ? null : 100 * uneven, warnings: [] };
  if (out.saturated_percent > 0.01) out.warnings.push('Some pixels are at the highest value the camera can record. Their true brightness is lost, so intensities read low.');
  if (out.zero_percent > 1) out.warnings.push('Many pixels are zero. The dark level may have been cut off when the image was recorded or exported.');
  if (dtype === 'uint8') out.warnings.push('This is an 8-bit image. If it was converted from 12 or 16 bits, small differences in brightness are lost.');
  if (out.signal_to_noise != null && out.signal_to_noise < 5) out.warnings.push('The signal is weak against the noise. Outlines and spots will be unreliable.');
  if (out.uneven_background_percent > 20) out.warnings.push('The background is uneven. Subtract it in Preprocess before you compare brightness across the image.');
  return out;
}

// Kymograph: the profile along one line in every time point, one row per time point.
export function kymograph(planes, w, h, line, width = 1) { const rows = planes.map(p => lineProfile(p, w, h, line, width).map(a => a.value ?? 0)); return { width: rows[0].length, height: rows.length, data: Float32Array.from(rows.flat()) }; }
