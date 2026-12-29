// Segmentation panel: the review queue. Studio flags the outlines most likely to be wrong, the person looks
// at only those, corrects them with the existing Split, Merge and Delete, and the record keeps the
// statistics from before and after the corrections.
import { reviewQueue, stats, FLAG_TEXT } from './review.js?v=618fce49d3';
import { getPlane, SOFTWARE } from './stack.js?v=d332d25910';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const NAMES = { merged: 'possibly merged', fragment: 'possible fragments', border: 'cut by the edge', irregular: 'irregular', weak_edge: 'weak boundary' };
const f1 = v => (v == null ? 'n/a' : Number.isInteger(v) ? String(v) : v.toFixed(1));

export function mountReview(studio, root) {
  root.innerHTML = `<details class="rv" id="rvBox"><summary>Review flagged nuclei <span id="rvBadge" class="rv-badge"></span></summary>
    <p class="ws-muted">Studio checks every outline for signs that it is wrong: possibly two nuclei merged, a fragment, cut by the image edge, an irregular shape, or a weak boundary. Look at only the flagged ones; correct them with Split, Merge or Delete above, or mark them as right.</p>
    <p id="rvSay" role="status"></p>
    <div class="rv-item" id="rvItem" hidden><p id="rvWhat"></p>
      <div class="st-row"><button class="ws-btn ghost small" type="button" id="rvPrev">Previous</button><button class="ws-btn small" type="button" id="rvNext">Next flagged nucleus</button><button class="ws-btn ghost small" type="button" id="rvOk">Looks right</button></div></div>
    <div class="st-table-wrap" tabindex="0" role="region" aria-label="Segmentation before and after review"><table class="st-table" id="rvTable"></table></div>
    <p class="ws-fine" id="rvConv"></p>
    <div class="st-row"><button class="ws-btn ghost small" type="button" id="rvJson">Review record (JSON)</button></div></details>`;
  const q = s => root.querySelector(s);
  const st = { queue: null, initial: null, reviewed: new Map(), at: -1, objects: null };

  const remaining = () => (st.queue ? st.queue.items.filter(i => !st.reviewed.has(i.object_id)) : []);

  function refresh() {
    const r = studio.nucleiTool?.result, s = studio.stack, o = studio.objects;
    if (!r || !s || !o || o.width !== s.width) { st.queue = null; q('#rvBox').hidden = true; return; }
    q('#rvBox').hidden = false;
    const plane = getPlane(s, { c: r.channel ?? 0, z: studio.z, t: studio.t });
    st.queue = reviewQueue(r.rows, o.labels, plane, s.width, s.height);
    // A fresh outline (no hand edits) starts a new review; edits keep the "before" figures.
    if (r.edits === 0 && st.objects !== o) { st.initial = { ...stats(r.rows, st.queue.items.length), counts: st.queue.counts, source: r.source }; st.reviewed = new Map(); st.at = -1; }
    st.objects = o;
    const ids = new Set(r.rows.map(x => x.object_id));
    for (const id of [...st.reviewed.keys()]) if (!ids.has(id)) st.reviewed.delete(id); // merged or deleted since
    render(r);
  }

  function render(r = studio.nucleiTool?.result) {
    const qu = st.queue; if (!qu || !r) return;
    const left = remaining(), c = qu.counts;
    q('#rvBadge').textContent = left.length ? `${left.length} to look at` : 'done';
    q('#rvSay').textContent = qu.items.length
      ? `${qu.items.length} of ${qu.nuclei} nuclei flagged: ${Object.entries(c).filter(([, n]) => n).map(([k, n]) => `${n} ${NAMES[k]}`).join(', ')}. ${st.reviewed.size} marked right so far.`
      : `No outline of the ${qu.nuclei} was flagged by these checks.`;
    const now = stats(r.rows, qu.items.length), a = st.initial || now;
    q('#rvTable').innerHTML = `<thead><tr><th></th><th>When first outlined</th><th>Now</th></tr></thead><tbody>
      <tr><th scope="row">Nuclei</th><td>${a.nuclei}</td><td>${now.nuclei}</td></tr>
      <tr><th scope="row">Median area (px)</th><td>${f1(a.median_area_px)}</td><td>${f1(now.median_area_px)}</td></tr>
      <tr><th scope="row">Mean area (px)</th><td>${f1(a.mean_area_px)}</td><td>${f1(now.mean_area_px)}</td></tr>
      <tr><th scope="row">Flagged</th><td>${a.flagged}</td><td>${now.flagged}</td></tr>
      <tr><th scope="row">Hand edits</th><td>0</td><td>${r.edits}</td></tr>
      <tr><th scope="row">Marked right</th><td>0</td><td>${st.reviewed.size}</td></tr></tbody>`;
    q('#rvConv').textContent = `Cut-offs (conventions chosen for this tool, not validated standards): merged if area above ${qu.cutoffs.merged_area_alone_above_median_x}× the median, or solidity below ${qu.cutoffs.merged_solidity_below} and area above ${qu.cutoffs.merged_area_above_median_x}× the median; fragment if area below ${qu.cutoffs.fragment_area_below_median_x}× the median; irregular if circularity below ${qu.cutoffs.irregular_circularity_below}; weak boundary if edge contrast below ${qu.cutoffs.weak_edge_contrast_below}.`;
    q('#rvItem').hidden = !left.length && st.at < 0;
  }

  function show(item) {
    if (!item) { q('#rvWhat').textContent = remaining().length ? '' : 'Every flagged nucleus has been looked at.'; return; }
    studio.nucleiTool.select(item.object_id);
    studio.centreOn(item.x, item.y, 1);
    const pos = remaining().findIndex(i => i.object_id === item.object_id) + 1;
    q('#rvWhat').innerHTML = `<strong>Nucleus ${item.object_id}</strong> (${pos} of ${remaining().length} left) ${esc(item.why.join('; '))}.`;
  }
  function step(dir) {
    const left = remaining(); if (!left.length) { st.at = -1; show(null); render(); return; }
    const cur = studio.labelLayer?.state?.selected, i = left.findIndex(x => x.object_id === cur);
    const next = left[(i < 0 ? (dir > 0 ? 0 : left.length - 1) : (i + dir + left.length) % left.length)];
    st.at = next.object_id; q('#rvItem').hidden = false; show(next);
  }
  q('#rvNext').addEventListener('click', () => step(1));
  q('#rvPrev').addEventListener('click', () => step(-1));
  q('#rvOk').addEventListener('click', () => {
    const id = studio.labelLayer?.state?.selected, item = st.queue?.items.find(i => i.object_id === id);
    if (!item) { studio.message('Select a flagged nucleus first (Next flagged nucleus).', 'error'); return; }
    st.reviewed.set(id, { decision: 'looks right', flags: item.flags.map(f => f.kind), at: new Date().toISOString() });
    render(); step(1);
  });
  q('#rvJson').addEventListener('click', () => {
    const r = studio.nucleiTool?.result; if (!st.queue || !r) return;
    const s = studio.stack, name = (s.source?.name || 'image').replace(/\.[^.]+$/, '');
    studio.download(`${name}_segmentation_review.json`, JSON.stringify({ software: SOFTWARE, kind: 'Segmentation review', status: 'Experimental', created: new Date().toISOString(),
      image: { name: s.source?.name, sha256: s.source?.sha256 || null }, before: st.initial, after: { ...stats(r.rows, st.queue.items.length), counts: st.queue.counts, hand_edits: r.edits },
      marked_right: [...st.reviewed].map(([object_id, v]) => ({ object_id, ...v })), still_flagged: remaining().map(({ object_id, flags, why }) => ({ object_id, flags: flags.map(f => f.kind), why })),
      flags_meaning: FLAG_TEXT, cutoffs: st.queue.cutoffs }, null, 2) + '\n', 'application/json');
  });
  studio.onObjects(refresh); studio.onChange(() => { if (!studio.nucleiTool?.result) { st.queue = null; q('#rvBox').hidden = true; } });
  q('#rvBox').hidden = true;
  studio.reviewTool = { refresh() { refresh(); return st.queue; }, get queue() { return st.queue; }, next: () => step(1), lookedRight: () => q('#rvOk').click(), get reviewed() { return st.reviewed; } };
}
