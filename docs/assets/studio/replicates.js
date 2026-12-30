// Experiments with biological replicates: condition -> replicate -> (technical replicate) -> image -> nucleus.
//
// Technical replicates (wells, coverslips or repeated stainings of the same biological sample) are optional.
// When present, each technical replicate is first reduced to its own mean, and the biological replicate's
// value is the mean of its technical means, so a sample imaged in more wells does not weigh more. Tests still
// use biological replicates only: technical replicates are not independent samples.
//
// The statistical unit is the biological replicate, not the nucleus or the image. Each replicate's value is
// the mean over all its nuclei (or images, for per-image measures); conditions are compared on those
// replicate values, as SuperPlots (Lord et al. 2020, J Cell Biol 219:e202001064) recommend. Treating 3,000
// nuclei from three replicates as n = 3,000 inflates significance; here n = 3.
// Nothing here touches the page. Status: Experimental.

import { describe, welchT, studentTTwoSided, incompleteBeta, hedgesG } from './stats.js?v=da3c4c30c6';

const finite = a => a.filter(Number.isFinite);
const meanOf = a => { const v = finite(a); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };

// ---------- the design ----------
// From folders: .../<condition>/<replicate>/<image>, or with technical: .../<condition>/<replicate>/<technical>/<image>.
// path is the file's relative path (webkitRelativePath).
export function fromFolders(path, { technical = false } = {}) {
  const parts = String(path).split(/[\\/]/).filter(Boolean);
  if (technical) return parts.length >= 4 ? { condition: parts.at(-4), replicate: parts.at(-3), technical: parts.at(-2) } : null;
  return parts.length >= 3 ? { condition: parts.at(-3), replicate: parts.at(-2) } : null;
}

// From file names, with a pattern that has named groups condition and replicate.
// Default: <condition>_<replicate>_<anything>, e.g. control_rep1_field03.tif.
export const DEFAULT_PATTERN = '^(?<condition>[^_]+)_(?<replicate>[^_]+)_';
export function fromName(name, pattern = DEFAULT_PATTERN) {
  let rx; try { rx = new RegExp(pattern, 'i'); } catch { throw new Error('The file-name pattern is not a valid regular expression.'); }
  const m = rx.exec(String(name).split(/[\\/]/).pop());
  // An optional named group "technical" adds the technical replicate.
  return m?.groups?.condition && m.groups.replicate ? { condition: m.groups.condition, replicate: m.groups.replicate, ...(m.groups.technical ? { technical: m.groups.technical } : {}) } : null;
}

// From a sample sheet: CSV with columns file, condition, replicate (any order, header required), and optionally
// technical_replicate (or technical).
export function parseSheet(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) throw new Error('The sample sheet is empty.');
  const split = l => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; } else cur += ch; } out.push(cur.trim()); return out; };
  const head = split(lines[0]).map(s => s.toLowerCase()), fi = head.indexOf('file'), ci = head.indexOf('condition'), ri = head.indexOf('replicate');
  const ti = Math.max(head.indexOf('technical_replicate'), head.indexOf('technical'));
  if (fi < 0 || ci < 0 || ri < 0) throw new Error('The sample sheet needs the columns file, condition and replicate.');
  // Keyed by the path as written and by the bare file name. A bare name listed twice with different
  // designs is ambiguous, so it is left out rather than guessed; the full path still matches.
  const map = new Map(), clash = new Set();
  for (const l of lines.slice(1)) {
    const c = split(l); if (!c[fi]) continue;
    const d = { condition: c[ci], replicate: c[ri], ...(ti >= 0 && c[ti] ? { technical: c[ti] } : {}) }, full = c[fi].replace(/\\/g, '/').toLowerCase(), base = full.split('/').pop();
    map.set(full, d);
    if (base !== full) { const had = map.get(base); if (had && (had.condition !== d.condition || had.replicate !== d.replicate || had.technical !== d.technical)) clash.add(base); else if (!had) map.set(base, d); }
  }
  for (const b of clash) map.delete(b);
  return map;
}

// files: [{ name, path }]. source: 'folders' | 'names' | 'sheet'. Returns { assigned: [{file, condition, replicate}], unassigned: [names], warnings }.
export function buildDesign(files, { source = 'folders', pattern = DEFAULT_PATTERN, sheet = null, technical = false } = {}) {
  const assigned = [], unassigned = [];
  for (const f of files) {
    const norm = v => String(v || '').replace(/\\/g, '/').toLowerCase(), keys = [norm(f.path), norm(f.name), norm(f.name).split('/').pop()].filter(Boolean);
    const d = source === 'folders' ? fromFolders(f.path || f.name, { technical }) : source === 'names' ? fromName(f.name, pattern) : (sheet && keys.map(k => sheet.get(k)).find(Boolean)) || null;
    if (d && d.condition && d.replicate) assigned.push({ file: f.name, path: f.path || f.name, condition: String(d.condition), replicate: String(d.replicate), ...(d.technical ? { technical: String(d.technical) } : {}) });
    else unassigned.push(f.name);
  }
  const warnings = [], byCond = groupBy(assigned, r => r.condition);
  for (const [c, rows] of byCond) {
    const reps = new Set(rows.map(r => r.replicate)).size;
    if (reps < 3) warnings.push(`${c} has ${reps} biological replicate${reps === 1 ? '' : 's'}. At least three are needed for a test; with fewer, results are shown without p-values.`);
  }
  if (byCond.size < 2) warnings.push('Only one condition was found, so there is nothing to compare.');
  const withTech = assigned.filter(a => a.technical).length;
  if (withTech && withTech < assigned.length) warnings.push(`${assigned.length - withTech} file${assigned.length - withTech === 1 ? ' has' : 's have'} no technical replicate while others do; each is treated as its own technical replicate.`);
  if (withTech) {
    for (const [c, rows] of byCond) for (const [rep, rs] of groupBy(rows, r => r.replicate)) {
      const n = new Set(rs.map(r => r.technical ?? r.file)).size;
      if (n < 2) warnings.push(`${c}, replicate ${rep}, has one technical replicate, so it is not averaged over any.`);
    }
    warnings.push('Technical replicates are averaged within each biological replicate. The tests use biological replicates only.');
  }
  if (unassigned.length) warnings.push(`${unassigned.length} file${unassigned.length === 1 ? '' : 's'} could not be placed in the design and will not be compared.`);
  return { assigned, unassigned, warnings };
}

function groupBy(rows, key) { const m = new Map(); for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; }

// ---------- summaries ----------
// nuclei: per-nucleus rows with .file; images: per-file summaries with .file. measures: nucleus-level keys.
// imageMeasures: image-level keys (such as 'nuclei', the count per image).
export function summarise(design, nuclei, images, { measures = [], imageMeasures = ['nuclei'], fociAtLeast = null } = {}) {
  const where = new Map(design.assigned.map(d => [d.file, d]));
  const hasTech = design.assigned.some(d => d.technical);
  const SEP = '\u0000', techOf = d => (hasTech ? d.technical ?? `file:${d.file}` : '');
  const nucBy = groupBy(nuclei.filter(r => where.has(r.file)), r => { const d = where.get(r.file); return [d.condition, d.replicate, techOf(d)].join(SEP); });
  const imgBy = groupBy(images.filter(r => where.has(r.file)), r => { const d = where.get(r.file); return [d.condition, d.replicate, techOf(d)].join(SEP); });
  const valueKeys = [...measures, ...imageMeasures.map(m => `per_image_${m}`), ...(fociAtLeast != null ? [`fraction_nuclei_with_${fociAtLeast}_or_more_spots`] : [])];
  // One row per technical replicate (or per biological replicate when there is no technical level).
  const units = [...new Set([...nucBy.keys(), ...imgBy.keys()])].sort().map(k => {
    const [condition, replicate, technical] = k.split(SEP), ns = nucBy.get(k) || [], is = imgBy.get(k) || [];
    const row = { condition, replicate, ...(hasTech ? { technical } : {}), images: is.length, nuclei: ns.length };
    for (const m of measures) row[m] = meanOf(ns.map(r => r[m]));
    for (const m of imageMeasures) row[`per_image_${m}`] = meanOf(is.map(r => r[m]));
    if (fociAtLeast != null) row[`fraction_nuclei_with_${fociAtLeast}_or_more_spots`] = ns.length ? ns.filter(r => (r.spot_count ?? 0) >= fociAtLeast).length / ns.length : null;
    return row;
  });
  // A biological replicate's value is the mean of its technical replicates' values (equal weight each).
  const replicates = hasTech ? [...groupBy(units, u => `${u.condition}${SEP}${u.replicate}`)].map(([, us]) => {
    const row = { condition: us[0].condition, replicate: us[0].replicate, technical_replicates: us.length, images: us.reduce((a, u) => a + u.images, 0), nuclei: us.reduce((a, u) => a + u.nuclei, 0) };
    for (const k of valueKeys) row[k] = meanOf(us.map(u => u[k]));
    return row;
  }) : units;
  const conditions = [...groupBy(replicates, r => r.condition)].map(([condition, rs]) => {
    const row = { condition, replicates: rs.length, images: rs.reduce((a, r) => a + r.images, 0), nuclei: rs.reduce((a, r) => a + r.nuclei, 0) };
    for (const k of valueKeys) {
      const v = finite(rs.map(r => r[k])), d = v.length ? describe(v) : null;
      row[`${k}_mean`] = d ? d.mean : null; row[`${k}_sd`] = d && v.length > 1 ? d.sd : null; row[`${k}_sem`] = d && v.length > 1 ? d.sd / Math.sqrt(v.length) : null;
    }
    return row;
  });
  return { replicates, conditions, valueKeys, ...(hasTech ? { technical: units } : {}) };
}

// ---------- tests on replicate values ----------
export function fTestP(F, df1, df2) { return F > 0 && Number.isFinite(F) ? incompleteBeta(df2 / 2, df1 / 2, df2 / (df2 + df1 * F)) : 1; }

export function oneWayAnova(groups) {
  const all = groups.flat(), k = groups.length, n = all.length, grand = all.reduce((a, b) => a + b, 0) / n;
  let ssb = 0, ssw = 0;
  for (const g of groups) { const m = g.reduce((a, b) => a + b, 0) / g.length; ssb += g.length * (m - grand) ** 2; for (const v of g) ssw += (v - m) ** 2; }
  const df1 = k - 1, df2 = n - k, F = ssw > 0 ? (ssb / df1) / (ssw / df2) : Infinity;
  return { F, df1, df2, p: ssw > 0 ? fTestP(F, df1, df2) : (ssb > 0 ? 0 : 1) };
}

export function pairedT(a, b) {
  const d = a.map((v, i) => v - b[i]), n = d.length, m = d.reduce((x, y) => x + y, 0) / n;
  const sd = Math.sqrt(d.reduce((x, y) => x + (y - m) ** 2, 0) / (n - 1)), t = m / (sd / Math.sqrt(n));
  return { t, df: n - 1, p: sd > 0 ? studentTTwoSided(t, n - 1) : (m === 0 ? 1 : 0), mean_difference: m };
}

export function holm(ps) {
  const order = ps.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]), out = new Array(ps.length);
  let run = 0;
  order.forEach(([p, i], r) => { run = Math.max(run, Math.min(1, p * (ps.length - r))); out[i] = run; });
  return out;
}

// Compare conditions on one value. reference: the control condition. paired: replicates with the same name
// in two conditions come from the same experiment (for example, the same day) and are compared as pairs.
export function compare(summary, key, { reference = null, paired = false } = {}) {
  const byCond = groupBy(summary.replicates, r => r.condition), names = [...byCond.keys()];
  const ref = reference && byCond.has(reference) ? reference : names[0];
  const vals = c => finite(byCond.get(c).map(r => r[key]));
  const enough = names.every(c => vals(c).length >= 3);
  const out = { measure: key, reference: ref, unit: 'biological replicate', conditions: names.map(c => ({ condition: c, n: vals(c).length, mean: meanOf(vals(c)) })), tested: enough };
  if (!enough) { out.note = 'Fewer than three replicates in a condition, so no test was run.'; return out; }
  if (names.length > 2) out.anova = oneWayAnova(names.map(vals));
  const others = names.filter(c => c !== ref), rows = others.map(c => {
    let test;
    if (paired) {
      const a = new Map(byCond.get(c).filter(r => Number.isFinite(r[key])).map(r => [r.replicate, r[key]]));
      const b = new Map(byCond.get(ref).filter(r => Number.isFinite(r[key])).map(r => [r.replicate, r[key]]));
      const common = [...a.keys()].filter(k => b.has(k)).sort();
      test = common.length >= 3 ? { kind: 'paired t', pairs: common.length, ...pairedT(common.map(k => a.get(k)), common.map(k => b.get(k))) } : { kind: 'paired t', pairs: common.length, p: null, note: 'Fewer than three replicates are shared by name, so they cannot be paired.' };
    } else { const w = welchT(vals(c), vals(ref)); test = { kind: 'Welch t', t: w.t, df: w.df, p: w.p, mean_difference: meanOf(vals(c)) - meanOf(vals(ref)) }; }
    return { condition: c, against: ref, hedges_g: hedgesG(vals(c), vals(ref)), ...test };
  });
  const adj = holm(rows.map(r => (r.p == null ? 1 : r.p)));
  rows.forEach((r, i) => { r.p_holm = r.p == null ? null : adj[i]; });
  out.comparisons = rows;
  return out;
}

// ---------- SuperPlot ----------
// Nuclei as small dots coloured by replicate, replicate means as large outlined markers, and the condition
// mean of replicate means as a bar. Returns an SVG string. Colours: Okabe-Ito, safe for colour-blind readers.
const OKABE = ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#000000'];
export function superPlot(design, nuclei, summary, key, { width = 560, height = 320, label = key, seed = 1 } = {}) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const where = new Map(design.assigned.map(d => [d.file, d])), conds = [...new Set(summary.replicates.map(r => r.condition))];
  const reps = [...new Set(summary.replicates.map(r => r.replicate))].sort(), colour = r => OKABE[reps.indexOf(r) % OKABE.length];
  const pts = nuclei.filter(r => where.has(r.file) && Number.isFinite(r[key])).map(r => ({ ...where.get(r.file), v: r[key] }));
  const vals = [...pts.map(p => p.v), ...finite(summary.replicates.map(r => r[key]))];
  if (!vals.length) return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" role="img" aria-label="No values for ${esc(label)}"></svg>`;
  let lo = Math.min(...vals), hi = Math.max(...vals); if (hi === lo) { hi += 1; lo -= 1; } const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const L = 56, R = 12, T = 14, B = 40, cw = (width - L - R) / conds.length, y = v => T + (height - T - B) * (1 - (v - lo) / (hi - lo));
  let rnd = seed >>> 0; const jitter = () => { rnd = (rnd * 1664525 + 1013904223) >>> 0; return rnd / 4294967296 - 0.5; };
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(`SuperPlot of ${label}: nuclei as dots coloured by replicate, replicate means as large markers, bars at the mean of replicate means`)}" font-family="system-ui, sans-serif" font-size="12">`];
  for (let t = 0; t <= 4; t++) { const v = lo + (hi - lo) * t / 4, yy = y(v).toFixed(1); parts.push(`<line x1="${L}" x2="${width - R}" y1="${yy}" y2="${yy}" stroke="#8884"/><text x="${L - 6}" y="${yy}" text-anchor="end" dominant-baseline="middle" fill="currentColor">${+v.toPrecision(3)}</text>`); }
  conds.forEach((c, ci) => {
    const cx = L + cw * (ci + 0.5);
    for (const p of pts.filter(p => p.condition === c)) parts.push(`<circle cx="${(cx + jitter() * cw * 0.6).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="1.6" fill="${colour(p.replicate)}" fill-opacity="0.45"/>`);
    const rs = summary.replicates.filter(r => r.condition === c && Number.isFinite(r[key]));
    const m = meanOf(rs.map(r => r[key]));
    if (m != null) parts.push(`<line x1="${(cx - cw * 0.3).toFixed(1)}" x2="${(cx + cw * 0.3).toFixed(1)}" y1="${y(m).toFixed(1)}" y2="${y(m).toFixed(1)}" stroke="currentColor" stroke-width="2.5"/>`);
    rs.forEach((r, k) => parts.push(`<circle cx="${(cx + (k - (rs.length - 1) / 2) * Math.min(14, cw * 0.5 / Math.max(1, rs.length))).toFixed(1)}" cy="${y(r[key]).toFixed(1)}" r="6" fill="${colour(r.replicate)}" stroke="currentColor" stroke-width="1.5"><title>${esc(`${c}, replicate ${r.replicate}: ${+r[key].toPrecision(4)} (${r.nuclei} nuclei)`)}</title></circle>`));
    parts.push(`<text x="${cx.toFixed(1)}" y="${height - B + 18}" text-anchor="middle" fill="currentColor">${esc(c)}</text>`);
  });
  parts.push(`<text transform="translate(14 ${(T + (height - B)) / 2}) rotate(-90)" text-anchor="middle" fill="currentColor">${esc(label)}</text></svg>`);
  return parts.join('');
}
