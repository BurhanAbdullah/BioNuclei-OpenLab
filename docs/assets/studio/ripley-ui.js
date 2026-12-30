// Spatial panel: Ripley's K and L with edge correction, an envelope from random patterns and a global test.
import { ripleyAnalysisAsync } from './ripley.js?v=5a61a37b79';

const fmt = v => (v == null || !Number.isFinite(v) ? '—' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Ranges of consecutive radii, e.g. "4–12 µm, 30 µm".
function ranges(all, picked, u) {
  const set = new Set(picked), out = []; let start = null, prev = null;
  for (const r of all) {
    if (set.has(r)) { if (start == null) start = r; prev = r; }
    else if (start != null) { out.push(start === prev ? fmt(start) : `${fmt(start)}–${fmt(prev)}`); start = null; }
  }
  if (start != null) out.push(start === prev ? fmt(start) : `${fmt(start)}–${fmt(prev)}`);
  return out.length ? `${out.join(', ')} ${u}` : '';
}

function chart(a, u) {
  const Wd = 560, Ht = 240, m = { l: 52, r: 12, t: 10, b: 36 }, xs = a.radii, rmax = xs[xs.length - 1];
  const all = [...a.L_minus_r, ...a.envelope_low, ...a.envelope_high, 0].filter(Number.isFinite);
  let lo = Math.min(...all), hi = Math.max(...all); if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const X = r => m.l + (r / rmax) * (Wd - m.l - m.r), Y = v => m.t + (1 - (v - lo) / (hi - lo)) * (Ht - m.t - m.b);
  const line = vs => vs.map((v, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const band = `${line(a.envelope_high)}${a.envelope_low.map((v, i) => i).reverse().map(i => `L${X(xs[i]).toFixed(1)},${Y(a.envelope_low[i]).toFixed(1)}`).join('')}Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => f * rmax);
  return `<svg class="rk-chart" viewBox="0 0 ${Wd} ${Ht}" role="img" aria-label="L(r) minus r for these nuclei, with the range from ${a.sims} random patterns">
    <path d="${band}" class="rk-band"/><line x1="${m.l}" x2="${Wd - m.r}" y1="${Y(0)}" y2="${Y(0)}" class="rk-zero"/>
    <path d="${line(a.L_minus_r)}" class="rk-obs"/>
    ${ticks.map(t => `<text x="${X(t)}" y="${Ht - 18}" text-anchor="middle">${fmt(t)}</text>`).join('')}
    <text x="${(Wd + m.l) / 2}" y="${Ht - 3}" text-anchor="middle">distance r (${u})</text>
    ${[lo, 0, hi].map(v => `<text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join('')}
    <text x="12" y="${(Ht - m.b) / 2}" transform="rotate(-90 12 ${(Ht - m.b) / 2})" text-anchor="middle">L(r) − r (${u})</text>
  </svg>`;
}

export function mountRipley(studio, mount, { rows, px, name, software }) {
  mount.innerHTML = `<details class="rk" id="rkBox"><summary>Clustering across distances (Ripley's K and L)</summary>
    <p class="ws-muted">Compares the nuclei with random placement at every distance up to the largest you choose, correcting for the edges of the image. Above the grey band: more neighbours at that distance than random placement gives (clustered). Below it: fewer (evenly spaced).</p>
    <div class="st-row"><label><span>Largest distance (<span id="rkUnit">px</span>)</span> <input id="rkR" type="number" min="0" step="any" placeholder="a quarter of the shorter side"></label>
      <label><span>Random patterns</span> <select id="rkSims"><option>19</option><option selected>99</option><option>199</option><option>999</option></select></label>
      <button class="ws-btn small" type="button" id="rkRun">Compare with random</button><button class="ws-btn ghost small" type="button" id="rkStop" hidden>Stop</button></div>
    <p class="ws-fine" id="rkSay" role="status"></p><div id="rkOut" hidden></div></details>`;
  const q = s => mount.querySelector(s);
  let res = null, ctrl = null;
  const unit = () => (px() ? 'µm' : 'px');
  const sync = () => { q('#rkUnit').textContent = unit(); };

  async function run() {
    const s = studio.stack, r = rows(), k = px() || 1, u = unit();
    if (!s || r.length < 3) { studio.message('Outline at least 3 nuclei first.', 'error'); return null; }
    const W = s.width * k, H = s.height * k, typed = +q('#rkR').value;
    const rmax = q('#rkR').value === '' ? Math.min(W, H) / 4 : typed;
    if (!(rmax > 0)) { studio.message('Type a largest distance above zero, or leave it empty.', 'error'); return null; }
    const sims = +q('#rkSims').value;
    ctrl = new AbortController(); q('#rkStop').hidden = false; q('#rkRun').disabled = true; q('#rkOut').hidden = true; res = null;
    try {
      const pts = r.map(a => ({ x: a.centroid_x * k, y: a.centroid_y * k }));
      const a = await ripleyAnalysisAsync(pts, W, H, { rmax, steps: 40, sims, seed: 1 }, { signal: ctrl.signal, onProgress: f => { q('#rkSay').textContent = `Simulating random patterns: ${Math.round(100 * f)}%`; } });
      res = { ...a, unit: u, image: { name: s.source?.name, sha256: s.source?.sha256 || null, width_px: s.width, height_px: s.height, pixel_size: px() }, nuclei_used: 'all outlined nuclei, including those touching the border (the edge correction accounts for the border)' };
      const big = rmax > Math.min(W, H) / 2;
      const clus = ranges(a.radii, a.clustered_at, u), reg = ranges(a.radii, a.regular_at, u);
      const verdict = a.p_global <= 0.05 ? `Not consistent with random placement (global test p = ${a.p_global.toFixed(3)}, ${sims} random patterns).` : `Consistent with random placement (global test p = ${a.p_global.toFixed(3)}, ${sims} random patterns).`;
      q('#rkOut').innerHTML = `${chart(a, u)}
        <p><strong>${verdict}</strong></p>
        <dl class="st-meta"><dt>Nuclei</dt><dd>${a.n}</dd><dt>Above the band (clustered)</dt><dd>${esc(clus || 'nowhere')}</dd><dt>Below the band (evenly spaced)</dt><dd>${esc(reg || 'nowhere')}</dd><dt>Largest |L(r) − r|</dt><dd>${fmt(a.max_deviation)} ${u}</dd></dl>
        <p class="ws-muted">Read the band at one distance at a time: with 99 patterns, a curve crosses it somewhere by chance fairly often, which is why the global test is the one to report. Below about one nucleus diameter the curve dips because nuclei cannot overlap; that is not even spacing.${big ? ' Distances above half the shorter side of the image rest on few pairs and an edge correction that grows large.' : ''} Missed or merged nuclei change the curve. Experimental.</p>
        <div class="st-row"><button class="ws-btn ghost small" type="button" id="rkCsv">Curve CSV</button><button class="ws-btn ghost small" type="button" id="rkJson">Summary (JSON)</button></div>`;
      q('#rkOut').hidden = false; q('#rkSay').textContent = '';
      studio.message(`Compared ${a.n} nuclei with ${sims} random patterns.`);
      return res;
    } catch (e) {
      q('#rkSay').textContent = e.name === 'AbortError' ? 'Stopped.' : ''; if (e.name !== 'AbortError') studio.message(e.message, 'error');
      return null;
    } finally { q('#rkStop').hidden = true; q('#rkRun').disabled = false; ctrl = null; }
  }

  q('#rkRun').addEventListener('click', run);
  q('#rkStop').addEventListener('click', () => ctrl?.abort());
  mount.addEventListener('click', e => {
    if (!/^rk(Csv|Json)$/.test(e.target.id) || !res) return;
    const u = res.unit === 'µm' ? 'um' : 'px';
    if (e.target.id === 'rkCsv') {
      const lines = [`r_${u},L_minus_r_${u},random_low_${u},random_high_${u}`, ...res.radii.map((r, i) => [r, res.L_minus_r[i], res.envelope_low[i], res.envelope_high[i]].map(v => +v.toPrecision(8)).join(','))];
      studio.download(`${name()}_ripley_L.csv`, lines.join('\n') + '\n', 'text/csv');
    } else {
      const { clustered_at, regular_at, ...rest } = res;
      studio.download(`${name()}_ripley.json`, JSON.stringify({ software, kind: "Ripley's K and L", status: 'Experimental', created: new Date().toISOString(),
        method: "K with Ripley's isotropic edge correction for the image rectangle; L = sqrt(K/pi); pointwise envelope and global maximum-deviation test from random (CSR) patterns with the same number of nuclei, seed 1",
        ...rest, clustered_at, regular_at }, null, 2) + '\n', 'application/json');
    }
  });
  studio.ripleyTool = { run };
  return { sync, clear: () => { res = null; q('#rkOut').hidden = true; q('#rkSay').textContent = ''; } };
}
