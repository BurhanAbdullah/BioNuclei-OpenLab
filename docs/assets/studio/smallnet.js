// A small neural network that runs in the page: 66,723 weights, trained on open images (experiment E11,
// docs/validation/browser_model.md). Nothing is uploaded and no library is needed. CPU only.
// It is not the released BioNuclei model, which is larger and runs on the server or through the runtime.

import { label, watershed } from './labels.js?v=069e3be880';

// Chosen on validation images, configs/browser/e11.json.
export const CUT = { inside: 0.6, background: 0.4 };
export const SMALL_MODEL = 'nuclei-small-e11';
function half(u) { const s = u & 0x8000 ? -1 : 1, e = (u >> 10) & 31, f = u & 1023; return e === 0 ? s * f * 2 ** -24 : e === 31 ? (f ? NaN : s * Infinity) : s * (1 + f / 1024) * 2 ** (e - 15); }

// info: the JSON description, buffer: the weights. The SHA-256 is checked before anything is used.
export async function readModel(info, buffer) {
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hash !== info.sha256) throw new Error('The model file is damaged: its checksum does not match. Reload the page.');
  const u = new Uint16Array(buffer); return info.layers.map(({ shape, at }) => { const [o, i, k] = shape, n = o * i * k * k; return { o, i, k, w: Float32Array.from(u.subarray(at, at + n), half), b: Float32Array.from(u.subarray(at + n, at + n + o), half) }; });
}

// 3 x 3 convolution with zero padding and a ReLU, on planes stored one after the other.
function conv3(x, w, h, { o, i: n, w: W, b }) {
  const P = w * h, out = new Float32Array(o * P);
  for (let c = 0; c < o; c++) {
    const y = out.subarray(c * P, (c + 1) * P).fill(b[c]);
    for (let d = 0; d < n; d++) {
      const s = d * P, q = (c * n + d) * 9, a0 = W[q], a1 = W[q + 1], a2 = W[q + 2], b0 = W[q + 3], b1 = W[q + 4], b2 = W[q + 5], c0 = W[q + 6], c1 = W[q + 7], c2 = W[q + 8];
      for (let r = 0; r < h; r++) {
        const m = s + r * w, u = r > 0 ? m - w : -1, l = r < h - 1 ? m + w : -1, t = r * w;
        for (let k = 0; k < w; k++) {
          const L = k > 0, R = k < w - 1; let v = b1 * x[m + k]; if (L) v += b0 * x[m + k - 1]; if (R) v += b2 * x[m + k + 1];
          if (u >= 0) { v += a1 * x[u + k]; if (L) v += a0 * x[u + k - 1]; if (R) v += a2 * x[u + k + 1]; } if (l >= 0) { v += c1 * x[l + k]; if (L) v += c0 * x[l + k - 1]; if (R) v += c2 * x[l + k + 1]; }
          y[t + k] += v;
        }
      }
    }
    for (let k = 0; k < P; k++) if (y[k] < 0) y[k] = 0;
  }
  return out;
}
const pool = (x, w, h, n) => { const W = w >> 1, H = h >> 1, y = new Float32Array(n * W * H); for (let c = 0; c < n; c++) for (let r = 0; r < H; r++) for (let k = 0; k < W; k++) { const i = c * w * h + 2 * r * w + 2 * k; y[c * W * H + r * W + k] = Math.max(x[i], x[i + 1], x[i + w], x[i + w + 1]); } return y; };
// Twice the size, followed by the planes of the level above.
const join = (x, w, h, n, skip) => { const W = 2 * w, H = 2 * h, y = new Float32Array(n * W * H + skip.length); for (let c = 0; c < n; c++) for (let r = 0; r < H; r++) { const a = c * w * h + (r >> 1) * w, b = c * W * H + r * W; for (let k = 0; k < W; k++) y[b + k] = x[a + (k >> 1)]; } y.set(skip, n * W * H); return y; };

// x: one normalised plane whose sides divide by 4. Returns the three class probabilities.
export function forward(net, x, w, h) {
  const [, a2, , b2, , c2, , d2, , , last] = net, run = (v, W, H, k) => conv3(conv3(v, W, H, net[k]), W, H, net[k + 1]);
  const p = run(x, w, h, 0), q = run(pool(p, w, h, a2.o), w >> 1, h >> 1, 2), r = run(pool(q, w >> 1, h >> 1, b2.o), w >> 2, h >> 2, 4), s = run(join(r, w >> 2, h >> 2, c2.o, q), w >> 1, h >> 1, 6), t = run(join(s, w >> 1, h >> 1, d2.o, p), w, h, 8);
  const P = w * h, out = [0, 1, 2].map(() => new Float32Array(P)), z = new Float64Array(3);
  for (let k = 0; k < P; k++) { let m = -Infinity; for (let c = 0; c < 3; c++) { let v = last.b[c]; for (let d = 0; d < last.i; d++) v += last.w[c * last.i + d] * t[d * P + k]; z[c] = v; if (v > m) m = v; } let s = 0; for (let c = 0; c < 3; c++) s += z[c] = Math.exp(z[c] - m); for (let c = 0; c < 3; c++) out[c][k] = z[c] / s; }
  return out;
}

const percentile = (sorted, p) => { const k = p * (sorted.length - 1), a = Math.floor(k), b = Math.ceil(k); return sorted[a] + (sorted[b] - sorted[a]) * (k - a); };
// The whole plane, in overlapping tiles so that memory stays small. scale resizes the image first, for very large or small nuclei.
export function probabilities(net, plane, w, h, { tile = 512, margin = 32 } = {}) {
  const s = Float64Array.from(plane).sort(), lo = percentile(s, 0.01), hi = percentile(s, 0.998), span = Math.max(hi - lo, 1e-6), out = [0, 1, 2].map(() => new Float32Array(w * h)), step = tile - 2 * margin, small = w <= tile && h <= tile, up4 = v => Math.ceil(v / 4) * 4;
  for (let y0 = 0; y0 < h; y0 += small ? h : step) for (let x0 = 0; x0 < w; x0 += small ? w : step) {
    const ax = small ? 0 : Math.max(0, x0 - margin), ay = small ? 0 : Math.max(0, y0 - margin), bx = small ? w : Math.min(w, x0 + step + margin), by = small ? h : Math.min(h, y0 + step + margin), W = up4(bx - ax), H = up4(by - ay), x = new Float32Array(W * H);
    for (let r = 0; r < H; r++) for (let k = 0; k < W; k++) x[r * W + k] = Math.min(2, Math.max(0, (plane[Math.min(h - 1, ay + r) * w + Math.min(w - 1, ax + k)] - lo) / span));
    const p = forward(net, x, W, H); for (let y = y0; y < (small ? h : Math.min(h, y0 + step)); y++) for (let k = x0; k < (small ? w : Math.min(w, x0 + step)); k++) for (let c = 0; c < 3; c++) out[c][y * w + k] = p[c][(y - ay) * W + k - ax];
  }
  return out;
}

// Seeds are the connected insides. They grow over the rest of each nucleus, as in training.
export function outline(prob, w, h, { minArea = 20 } = {}) {
  const n = w * h, count = l => { const c = new Map(); for (const v of l) if (v) c.set(v, (c.get(v) || 0) + 1); return c; }, inside = new Uint8Array(n), mask = new Uint8Array(n); for (let i = 0; i < n; i++) { inside[i] = prob[1][i] > CUT.inside ? 1 : 0; mask[i] = prob[0][i] < CUT.background ? 1 : 0; }
  const seeds = label(inside, w, h).labels, a = count(seeds); for (let i = 0; i < n; i++) if (seeds[i] && (a.get(seeds[i]) < 6 || !mask[i])) seeds[i] = 0;
  const grown = watershed(prob[0], seeds, mask, w, h), b = count(grown), id = new Map(), out = new Int32Array(n); for (let i = 0; i < n; i++) { const v = grown[i]; if (v > 0 && b.get(v) >= minArea) { if (!id.has(v)) id.set(v, id.size + 1); out[i] = id.get(v); } }
  return { labels: out, count: id.size };
}

// Average blocks of k x k pixels, and give labels back at the full size.
export function shrinkPlane(p, w, h, k) { const W = Math.ceil(w / k), H = Math.ceil(h / k), out = new Float64Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0, n = 0; for (let b = y * k; b < Math.min(h, y * k + k); b++) for (let a = x * k; a < Math.min(w, x * k + k); a++) { s += p[b * w + a]; n++; } out[y * W + x] = s / n; } return { plane: out, w: W, h: H }; }

// For the worker: fetch, check, run. The files are on this site.
export async function segmentSmall(plane, w, h, options = {}, files = null) {
  let f = files; if (!f) { const at = k => new URL(`../models/${SMALL_MODEL}.${k}`, import.meta.url), [i, b] = await Promise.all(['json', 'bin'].map(k => fetch(at(k)))); if (!i.ok || !b.ok) throw new Error('The model file could not be loaded. Check the connection and try again.'); f = { info: await i.json(), buffer: await b.arrayBuffer() }; }
  const net = await readModel(f.info, f.buffer), t = performance.now(), k = Math.max(1, Math.round(options.shrink || 1)), small = k > 1 ? shrinkPlane(plane, w, h, k) : { plane, w, h }, p = probabilities(net, small.plane, small.w, small.h), r = outline(p, small.w, small.h, { minArea: Math.max(4, (options.minArea ?? 20) / (k * k)) }); if (k > 1) { const full = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) full[y * w + x] = r.labels[Math.floor(y / k) * small.w + Math.floor(x / k)]; r.labels = full; }
  return { ...r, parameters: { method: 'small neural network in this page', model: f.info.name, model_sha256: f.info.sha256, experiment: f.info.experiment, min_area_px: options.minArea ?? 20, shrunk_by: k, seconds_network: +((performance.now() - t) / 1000).toFixed(2) } };
}
