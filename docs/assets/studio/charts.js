// Small SVG charts for tracking results, in Studio. Colour never carries meaning alone.
export function colourOf(id) { const h = (id * 137.508) % 360, f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (0.64 - 0.32 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; }
const nice = v => { const p = 10 ** Math.floor(Math.log10(v || 1)), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
export function lineChart({ title, values, from0 = false, xLabel = '' }) {
  const W = 420, H = 190, L = 46, R = 12, T = 12, B = 34, ok = values.filter(Number.isFinite), hi0 = Math.max(...ok), lo0 = from0 ? 0 : Math.min(...ok);
  const step = nice((hi0 - lo0 || 1) / 4), lo = Math.floor(lo0 / step) * step, hi = Math.max(lo + step, Math.ceil(hi0 / step) * step), n = values.length, dx = (W - L - R) / Math.max(1, n - 1);
  const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo)), ticks = []; for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toPrecision(6));
  return `<figure class="ch"><figcaption>${title}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}. First frame ${values[0]}, last frame ${values.at(-1)}.">
    ${ticks.map(v => `<line class="ch-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    <text x="${L}" y="${H - 16}" text-anchor="middle">1</text><text x="${W - R}" y="${H - 16}" text-anchor="end">${n}</text><text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">${xLabel}</text>
    <line class="ch-now" data-x0="${L}" data-dx="${dx}" x1="0" x2="0" y1="${T}" y2="${H - B}"/>
    <polyline class="ch-line" points="${values.map((v, i) => Number.isFinite(v) ? `${(L + i * dx).toFixed(1)},${y(v).toFixed(1)}` : '').join(' ')}"/></svg></figure>`;
}
// One row per track, time left to right, daughters joined to their parent.
export function lineageSvg(tracks, frames) {
  const fam = [], kids = new Map(); tracks.forEach(t => { if (t.parent) kids.set(t.parent, [...(kids.get(t.parent) || []), t]); });
  const add = t => { const k = kids.get(t.id) || []; if (k[0]) add(k[0]); fam.push(t); k.slice(1).forEach(add); };
  const roots = tracks.filter(t => !t.parent).sort((a, b) => (kids.has(b.id) - kids.has(a.id)) || a.id - b.id); roots.forEach(add);
  const shown = fam.slice(0, 60), row = new Map(shown.map((t, i) => [t.id, i])), W = 900, RH = 15, L = 44, T = 22, H = T + shown.length * RH + 8, x = f => L + (W - L - 12) * f / Math.max(1, frames - 1), y = t => T + row.get(t.id) * RH + 6;
  return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Lineage, ${tracks.length} tracks"><text x="${L}" y="12">Frame 1</text><text x="${W - 12}" y="12" text-anchor="end">Frame ${frames}</text>${shown.map(t => {
    const c = `rgb(${colourOf(t.id).join()})`, a = x(t.points[0].t), b = x(t.points.at(-1).t), p = t.parent && tracks.find(u => u.id === t.parent);
    return `<g data-id="${t.id}">${p && row.has(p.id) ? `<path class="ln-join" d="M${x(p.points.at(-1).t)} ${y(p)}V${y(t)}H${a}"/>` : ''}<rect x="${a}" y="${y(t) - 2.5}" width="${Math.max(3, b - a)}" height="5" rx="2" fill="${c}"/><rect class="ln-hit" x="${L}" y="${y(t) - RH / 2}" width="${W - L - 12}" height="${RH}"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${t.id}</text></g>`;
  }).join('')}</svg>${fam.length > 60 ? `<p class="fine">First 60 of ${fam.length} tracks shown. The CSV has all of them.</p>` : ''}`;
}
