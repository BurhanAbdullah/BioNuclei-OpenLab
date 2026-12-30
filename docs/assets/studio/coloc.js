// Colocalisation of two channels, in the whole plane or under a mask. Pure functions. Status: Tested.
// Numbers describe overlap of signal at the resolution of the microscope. They do not show binding.

export function colocalise(a, b, { mask = null, thresholdA = null, thresholdB = null } = {}) {
  const A = [], B = []; for (let i = 0; i < a.length; i++) if (!mask || mask[i]) { A.push(a[i]); B.push(b[i]); }
  const n = A.length; if (n < 10) return null; let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += A[i]; mb += B[i]; } ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0, same = 0, ab = 0, aa = 0, bb = 0; for (let i = 0; i < n; i++) { const x = A[i] - ma, y = B[i] - mb, p = x * y; sab += p; saa += x * x; sbb += y * y; if (p > 0) same++; ab += A[i] * B[i]; aa += A[i] * A[i]; bb += B[i] * B[i]; }
  const pearson = saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null, costes = thresholdA == null || thresholdB == null ? costesThresholds(A, B, ma, mb, saa, sbb, sab) : null, ta = thresholdA ?? costes?.a ?? null, tb = thresholdB ?? costes?.b ?? null;
  let sa = 0, sb = 0, ca = 0, cb = 0; if (ta != null && tb != null) for (let i = 0; i < n; i++) { if (A[i] > ta) { sa += A[i]; if (B[i] > tb) ca += A[i]; } if (B[i] > tb) { sb += B[i]; if (A[i] > ta) cb += B[i]; } }
  return { pixels: n, pearson, overlap: aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : null, icq: same / n - 0.5, threshold_a: ta, threshold_b: tb, thresholds: costes ? 'Costes' : 'typed', m1: sa > 0 ? ca / sa : null, m2: sb > 0 ? cb / sb : null };
}

// Costes et al. 2004: walk down the orthogonal regression line until the pixels below it no longer correlate.
export function costesThresholds(A, B, ma, mb, saa, sbb, sab) {
  if (!(sab > 0)) return null; const d = sbb - saa, slope = (d + Math.sqrt(d * d + 4 * sab * sab)) / (2 * sab), cut = mb - slope * ma, hi = A.reduce((x, v) => Math.max(x, v), -Infinity), lo = A.reduce((x, v) => Math.min(x, v), Infinity);
  const below = t => { const u = slope * t + cut; let n = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0; for (let i = 0; i < A.length; i++) if (A[i] <= t || B[i] <= u) { n++; x += A[i]; y += B[i]; xx += A[i] * A[i]; yy += B[i] * B[i]; xy += A[i] * B[i]; } const c = n * xy - x * y, q = (n * xx - x * x) * (n * yy - y * y); return n > 2 && q > 0 ? c / Math.sqrt(q) : 0; };
  let a = lo, b = hi; for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (below(m) > 0) b = m; else a = m; } return { a, b: slope * a + cut };
}

// The same numbers after one channel is cut in blocks and shuffled: what overlap by chance looks like.
export function shuffled(a, b, w, h, { block = 8, rounds = 100, seed = 1, mask = null } = {}) {
  let s = seed >>> 0; const r = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const X = Math.floor(w / block), Y = Math.floor(h / block), tiles = []; for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) { let inside = true; if (mask) for (let y = 0; y < block && inside; y++) for (let x = 0; x < block; x++) if (!mask[(j * block + y) * w + i * block + x]) { inside = false; break; } if (inside) tiles.push((j * block) * w + i * block); }
  const take = (p, o) => { const v = []; for (const t of o) for (let y = 0; y < block; y++) for (let x = 0; x < block; x++) v.push(p[t + y * w + x]); return Float64Array.from(v); };
  if (tiles.length < 4) return null; const A = take(a, tiles), n = A.length, corr = B => { let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += A[i]; mb += B[i]; } ma /= n; mb /= n; let p = 0, q = 0, o = 0; for (let i = 0; i < n; i++) { const x = A[i] - ma, y = B[i] - mb; p += x * y; q += x * x; o += y * y; } return q > 0 && o > 0 ? p / Math.sqrt(q * o) : 0; };
  const real = corr(take(b, tiles)), got = []; for (let k = 0; k < rounds; k++) { const o = [...tiles]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } got.push(corr(take(b, o))); }
  const m = got.reduce((x, y) => x + y, 0) / rounds; return { pearson: real, mean: m, sd: Math.sqrt(got.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, rounds - 1)), above: got.filter(v => v >= real).length, rounds, block };
}
