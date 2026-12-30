// How much do foci counts depend on the detection threshold? Detect at a lower, the chosen and a higher
// sensitivity (everything else unchanged), and compare the counts per nucleus.
//
// sensitivity_index = (mean foci per nucleus at the low threshold − at the high one) / at the chosen one.
// Counts always move with the threshold; what matters is how much, and whether the nuclei keep their order
// (Spearman rank correlation of per-nucleus counts between the low and high thresholds). The labels "stable",
// "moderate" and "sensitive" use fixed cut-offs (0.25 and 0.5 for the index) chosen for this tool; they are a
// convention, not a validated standard.

import { detect, assign, perNucleus } from './foci.js?v=0464e292fc';

export const FACTORS = [2 / 3, 1, 1.5];

function ranks(x) {
  const idx = x.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), r = new Array(x.length);
  for (let i = 0; i < idx.length;) {
    let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = avg; i = j + 1;
  }
  return r;
}

// Spearman's rho with average ranks for ties (as scipy.stats.spearmanr); null when either side is constant.
export function spearman(a, b) {
  if (a.length !== b.length || a.length < 3) return null;
  const ra = ranks(a), rb = ranks(b), n = a.length, ma = ra.reduce((s, v) => s + v, 0) / n, mb = rb.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = ra[i] - ma, db = rb[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

const median = v => { const s = [...v].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

// levels: [{ sensitivity, spots }] with spots from detect(); labels: nucleus label image or null.
export function summariseSweep(levels, labels, w, h, calibration = null) {
  const rows = levels.map(({ sensitivity, spots }) => {
    const copy = spots.map(s => ({ ...s }));
    if (labels) assign(copy, labels, w);
    const per = labels ? perNucleus(copy, labels, w, h, calibration) : [];
    const counts = per.map(n => n.spot_count);
    return {
      sensitivity, spots: spots.length, nuclei: per.length,
      foci_per_nucleus_mean: counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : null,
      foci_per_nucleus_median: counts.length ? median(counts) : null,
      nuclei_with_foci_percent: counts.length ? (100 * counts.filter(c => c > 0).length) / counts.length : null,
      counts: Object.fromEntries(per.map(n => [n.nucleus_id, n.spot_count])),
    };
  });
  const [low, mid, high] = [rows[0], rows[Math.floor(rows.length / 2)], rows[rows.length - 1]];
  const base = mid.foci_per_nucleus_mean ?? (mid.spots || null);
  const lo = low.foci_per_nucleus_mean ?? low.spots, hi = high.foci_per_nucleus_mean ?? high.spots;
  const index = base ? (lo - hi) / base : null;
  const ids = Object.keys(mid.counts);
  const rho = ids.length >= 3 ? spearman(ids.map(i => low.counts[i]), ids.map(i => high.counts[i])) : null;
  const verdict = index == null ? 'unknown' : index <= 0.25 ? 'stable' : index <= 0.5 ? 'moderate' : 'sensitive';
  const words = {
    stable: 'Foci counts change little across these thresholds.',
    moderate: 'Foci counts change noticeably with the threshold. Keep the threshold fixed across conditions and report it.',
    sensitive: 'Foci count is sensitive to the detection threshold. Interpret group differences cautiously, keep the threshold fixed across conditions, and check that conclusions hold at the low and high thresholds.',
    unknown: 'No foci were found at the chosen threshold, so the sensitivity cannot be measured.',
  };
  const order = rho == null ? '' : rho >= 0.8 ? ' Nuclei keep their order (rank correlation between low and high thresholds ' : ' Nuclei change order between the low and high thresholds (rank correlation ';
  return {
    levels: rows.map(({ counts, ...r }) => r), counts: rows.map(r => r.counts),
    sensitivity_index: index, rank_correlation_low_high: rho, verdict,
    message: words[verdict] + (rho == null ? '' : `${order}${rho.toFixed(2)}).`),
    convention: 'stable ≤ 0.25 < moderate ≤ 0.5 < sensitive, for the index (low − high) / chosen; cut-offs chosen for this tool, not a validated standard.',
  };
}

// The whole sweep in one call (tests and the assistant). opts are detect()'s options.
export function sensitivitySweep(plane, w, h, opts, labels = null, { factors = FACTORS } = {}) {
  const levels = factors.map(f => ({ sensitivity: +(opts.sensitivity * f).toPrecision(4), spots: detect(plane, w, h, { ...opts, sensitivity: opts.sensitivity * f }).spots }));
  return summariseSweep(levels, labels, w, h, opts.calibration || null);
}
