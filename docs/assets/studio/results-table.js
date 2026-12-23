// Results tables: sorting and filtering of measurement rows. Pure functions, no DOM.
// A filter is an object id ("12"), a list of ids ("3, 7, 12"), or conditions joined by
// "and", such as "area > 500 and circularity < 0.8". A column is named by its key or
// its label, without case and spaces. Rows are never changed, only selected and ordered.

const OPS = { '>': (a, b) => a > b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '=': (a, b) => a === b, '==': (a, b) => a === b, '!=': (a, b) => a !== b };
const norm = s => String(s).toLowerCase().replace(/[\s_()µ²³]/g, '');

export function resolveColumn(name, columns) {
  const n = norm(name);
  const hit = columns.find(([key, label]) => norm(key) === n || norm(label) === n)
    || columns.find(([key, label]) => norm(key).startsWith(n) || norm(label).startsWith(n));
  return hit ? hit[0] : null;
}

// Returns { ok, test, error }. An empty filter keeps every row.
export function parseFilter(text, columns) {
  const t = String(text || '').trim();
  if (!t) return { ok: true, test: () => true };
  if (/^\d+(\s*,\s*\d+)*$/.test(t)) {
    const ids = new Set(t.split(',').map(x => +x.trim()));
    return { ok: true, test: r => ids.has(r.object_id) };
  }
  const tests = [];
  for (const part of t.split(/\s+and\s+/i)) {
    const m = part.match(/^\s*(.+?)\s*(>=|<=|!=|==|=|>|<)\s*(-?\d*\.?\d+(?:e-?\d+)?)\s*$/i);
    if (!m) return { ok: false, error: `Could not read "${part.trim()}". Use a column, a comparison and a number, for example area > 500.` };
    const key = resolveColumn(m[1], columns);
    if (!key) return { ok: false, error: `No column named "${m[1].trim()}".` };
    const op = OPS[m[2]], v = +m[3];
    tests.push(r => r[key] != null && Number.isFinite(+r[key]) && op(+r[key], v));
  }
  return { ok: true, test: r => tests.every(f => f(r)) };
}

// Stable sort. Missing values go last in both directions.
export function sortRows(rows, key, dir = 'asc') {
  if (!key) return rows.slice();
  const s = dir === 'desc' ? -1 : 1;
  return rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => {
    const x = a[key], y = b[key];
    const xm = x == null || x === '', ym = y == null || y === '';
    if (xm || ym) return xm === ym ? i - j : xm ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return c ? c * s : i - j;
  }).map(([r]) => r);
}

export function toCsv(rows, columns) {
  const cell = v => { if (v == null) return ''; const s = String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [columns.map(([k]) => cell(k)).join(','), ...rows.map(r => columns.map(([k]) => cell(r[k])).join(','))].join('\n') + '\n';
}
