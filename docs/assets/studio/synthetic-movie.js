// A SYNTHETIC time-lapse of moving, dividing nuclei with known tracks. It is drawn by code
// for the demonstration and the tests. It is not microscopy data and not evidence.
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function syntheticMovie({ width = 320, height = 240, frames = 24, nuclei = 14, divisions = 4, speed = 2.2, radius = 11, noise = 45, signal = 1500, background = 300, gap = 1.25, seed = 7 } = {}) {
  const r = rng(seed), gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const cells = []; let nextId = 1;
  const spot = () => { for (let k = 0; k < 500; k++) { const x = 26 + r() * (width - 52), y = 26 + r() * (height - 52); if (cells.every(c => Math.hypot(c.x - x, c.y - y) > radius * 2.32 * gap)) return [x, y]; } return null; };
  for (let k = 0; k < nuclei; k++) { const p = spot(); if (!p) break; const a = r() * 6.283; cells.push({ id: nextId++, parent: 0, x: p[0], y: p[1], vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, r: radius * (0.9 + 0.25 * r()), asp: 1 + 0.35 * r(), th: r() * 3.14, born: 0 }); }
  const when = new Map(); cells.slice(0, divisions).forEach((c, i) => when.set(c.id, 4 + Math.floor((i + r()) * (frames - 9) / Math.max(1, divisions))));
  const planes = [], truth = [], divs = [];
  for (let t = 0; t < frames; t++) {
    if (t) {
      for (const c of [...cells]) {
        if (when.get(c.id) === t) {
          const ax = c.th + 1.57, sep = c.r * 1.15, kids = [1, -1].map(s => ({ id: nextId++, parent: c.id, x: c.x + s * Math.cos(ax) * sep, y: c.y + s * Math.sin(ax) * sep, vx: c.vx * 0.3 + s * Math.cos(ax) * speed * 0.9, vy: c.vy * 0.3 + s * Math.sin(ax) * speed * 0.9, r: c.r * 0.72, full: c.r * 0.95, asp: 1.1, th: c.th, born: t }));
          cells.splice(cells.indexOf(c), 1, ...kids); divs.push({ t, parent: c.id, daughters: kids.map(k => k.id) });
        }
      }
      for (const c of cells) {
        if (c.born === t) continue;
        c.vx = 0.85 * c.vx + 0.35 * speed * gauss(); c.vy = 0.85 * c.vy + 0.35 * speed * gauss();
        for (const o of cells) if (o !== c) { const d = Math.hypot(c.x - o.x, c.y - o.y) || 1, room = (c.r + o.r) * gap; if (d < room) { c.vx += (c.x - o.x) / d * (room - d) * 0.35; c.vy += (c.y - o.y) / d * (room - d) * 0.35; } }
        const v = Math.hypot(c.vx, c.vy), lim = speed * 2.2; if (v > lim) { c.vx *= lim / v; c.vy *= lim / v; }
        c.x += c.vx; c.y += c.vy;
        if (c.x < 20) { c.x = 20; c.vx = Math.abs(c.vx); } if (c.x > width - 20) { c.x = width - 20; c.vx = -Math.abs(c.vx); }
        if (c.y < 20) { c.y = 20; c.vy = Math.abs(c.vy); } if (c.y > height - 20) { c.y = height - 20; c.vy = -Math.abs(c.vy); }
        if (c.full) c.r = Math.min(c.full, c.r + c.full * 0.025); c.th += 0.05 * gauss();
      }
    }
    const f = new Float32Array(width * height).fill(background);
    for (const c of cells) {
      const a = c.r * Math.sqrt(c.asp), b = c.r / Math.sqrt(c.asp), R = Math.ceil(a + 4), co = Math.cos(c.th), si = Math.sin(c.th);
      for (let y = Math.max(0, Math.floor(c.y - R)); y <= Math.min(height - 1, c.y + R); y++) for (let x = Math.max(0, Math.floor(c.x - R)); x <= Math.min(width - 1, c.x + R); x++) {
        const dx = x - c.x, dy = y - c.y, u = (dx * co + dy * si) / a, v = (-dx * si + dy * co) / b, d = (Math.hypot(u, v) - 1) * c.r;
        const i = y * width + x; f[i] = Math.max(f[i], background + signal / (1 + Math.exp(d / 0.8)) * (1 + 0.1 * Math.sin(u * 5 + c.id) * Math.cos(v * 4)));
      }
    }
    planes.push(Uint16Array.from(f, v => Math.max(0, Math.round(v + gauss() * Math.sqrt(noise * noise + v * 0.5)))));
    truth.push(cells.map(c => ({ id: c.id, parent: c.parent, x: c.x, y: c.y })));
  }
  return { width, height, planes, truth, divisions: divs };
}
