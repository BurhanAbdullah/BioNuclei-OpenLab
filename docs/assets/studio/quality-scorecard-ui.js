// Inspect step: the image quality scorecard, before any analysis.
import { scorecard } from './quality-scorecard.js?v=d80a7f9090';
import { getPlane, SOFTWARE } from './stack.js?v=d332d25910';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, d = 2) => (v == null || !Number.isFinite(v) ? 'n/a' : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(d));
const AUTO_PIXELS = 4e6; // check by itself up to this size; larger images wait for the button
const BADGE = { ready: 'Ready', caution: 'Caution', 'not suitable': 'Not suitable' };

export function mountScorecard(studio, doc = document) {
  const host = doc.getElementById('metaNotes'); if (!host) return;
  const box = doc.createElement('section'); box.id = 'qsBox'; box.className = 'qs'; box.setAttribute('aria-labelledby', 'qsTitle');
  box.innerHTML = `<div class="qs-head"><h3 id="qsTitle">Quality scorecard</h3><button class="ws-btn ghost small" type="button" id="qsRun">Check this image</button></div>
    <p class="ws-fine" id="qsSay">Checks the plane on screen for problems that affect each analysis.</p><div id="qsOut" hidden></div>`;
  host.after(box);
  const q = s => box.querySelector(s);
  let last = null, seen = null;

  function run() {
    const s = studio.stack; if (!s) return null;
    const planes = s.channels.map((_, c) => getPlane(s, { c, z: studio.z, t: studio.t }));
    const o = studio.objects && studio.objects.width === s.width && studio.objects.height === s.height ? studio.objects : null;
    last = scorecard(s, planes, { objects: o ? { labels: o.labels, count: o.count } : null, z: studio.z, t: studio.t });
    render(); return last;
  }

  function render() {
    const r = last; q('#qsOut').hidden = !r; if (!r) return;
    const a = r.acquisition, px = a.pixel_size ? `${num(a.pixel_size.x, 4)} × ${num(a.pixel_size.y, 4)} ${esc(a.pixel_size.unit)}` : 'not in the file';
    const obj = [a.objective.magnification && `${a.objective.magnification}×`, a.objective.numerical_aperture && `NA ${a.objective.numerical_aperture}`, a.objective.immersion].filter(Boolean).join(', ') || 'not recorded';
    q('#qsOut').innerHTML = `
      <ul class="qs-list">${r.analyses.map(x => `<li class="qs-${x.verdict.replace(' ', '-')}"><span class="qs-badge">${BADGE[x.verdict]}</span><span>${esc(x.text)}</span></li>`).join('')}</ul>
      ${r.checks.length ? `<ul class="qs-checks">${r.checks.map(c => `<li class="qs-${c.level}">${esc(c.text)}</li>`).join('')}</ul>` : ''}
      <details><summary>The numbers behind it</summary>
        <dl class="st-meta"><dt>Pixel size</dt><dd>${px}</dd>${a.z_step !== undefined ? `<dt>Z step</dt><dd>${a.z_step == null ? 'not in the file' : num(a.z_step, 4)}</dd>` : ''}${a.time_step_s !== undefined ? `<dt>Time step</dt><dd>${a.time_step_s == null ? 'not in the file' : `${num(a.time_step_s, 3)} s`}</dd>` : ''}
          <dt>Bit depth</dt><dd>${a.bit_depth ?? 'n/a'}</dd><dt>Objective</dt><dd>${esc(obj)}</dd><dt>Detector</dt><dd>${esc(a.detector || 'not recorded')}</dd>
          ${r.crowding ? `<dt>Nuclei touching another</dt><dd>${num(r.crowding.touching_percent, 1)}% of ${r.crowding.nuclei}</dd><dt>Area covered by nuclei</dt><dd>${num(r.crowding.coverage_percent, 1)}%</dd>` : '<dt>Crowding</dt><dd>outline nuclei to check</dd>'}</dl>
        <div class="st-table-wrap" tabindex="0" role="region" aria-label="Quality per channel"><table class="st-table"><thead><tr><th scope="col">Channel</th><th>Saturated</th><th>Zero</th><th>Signal to noise</th><th>Uneven background</th><th>Sharpness</th></tr></thead>
          <tbody>${r.channels.map(c => `<tr><th scope="row">${esc(c.channel)}</th><td>${num(c.saturated_percent, 3)}%</td><td>${num(c.zero_percent, 2)}%</td><td>${num(c.signal_to_noise, 1)}</td><td>${num(c.uneven_background_percent, 0)}%</td><td>${num(c.sharpness)}</td></tr>`).join('')}</tbody></table></div>
        <p class="ws-fine">Sharpness is the fine detail above the noise: about 1 means none (out of focus, or empty). ${esc(r.note)}</p>
        <div class="st-row"><button class="ws-btn ghost small" type="button" id="qsJson">Scorecard (JSON)</button></div>
      </details>`;
    const cautions = r.analyses.filter(x => x.verdict !== 'ready' && !/needs a (Z-stack|time-lapse)/.test(x.text)).length;
    q('#qsSay').textContent = cautions ? `${cautions} ${cautions === 1 ? 'analysis needs' : 'analyses need'} care on this image (Z ${r.image.z + 1}, time ${r.image.t + 1}).` : `No problems found for the analyses this image supports (Z ${r.image.z + 1}, time ${r.image.t + 1}).`;
  }

  q('#qsRun').addEventListener('click', run);
  box.addEventListener('click', e => {
    if (e.target.id !== 'qsJson' || !last) return;
    const name = (studio.stack?.source?.name || 'image').replace(/\.[^.]+$/, '');
    studio.download(`${name}_quality_scorecard.json`, JSON.stringify({ software: SOFTWARE, kind: 'Image quality scorecard', created: new Date().toISOString(), ...last }, null, 2) + '\n', 'application/json');
  });
  const refresh = () => {
    const s = studio.stack; if (!s) { q('#qsOut').hidden = true; return; }
    // Any new version of the image (a step such as setting the pixel size), another plane or new outlines.
    const key = [s, studio.z, studio.t, studio.objects];
    if (seen && key.every((v, i) => v === seen[i])) return; seen = key; last = null; q('#qsOut').hidden = true;
    if (s.width * s.height * s.sizeC <= AUTO_PIXELS) run();
    else q('#qsSay').textContent = 'Large image: press Check this image to run the checks on the plane on screen.';
  };
  studio.onChange(refresh); studio.onObjects(refresh); refresh();
  studio.qualityTool = { run, get result() { return last; } };
}
