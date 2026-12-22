// The home page viewer. It runs the same code as Image Studio on the public sample image,
// in this tab. The count is whatever the code finds. Nothing is precomputed.
import { readTiff } from '../studio/tiff.js?v=4f5f8abe2b';
import { getPlane } from '../studio/stack.js?v=80ede77285';
import { runTask } from '../studio/offload.js?v=28f56dbbc5';
import { frameObjects } from '../studio/nuclei-track.js?v=0299deb6a1';

const btn = document.getElementById('tryRun'), msg = document.getElementById('tryMsg'), cv = document.getElementById('tryCanvas');
btn.addEventListener('click', async () => {
  btn.disabled = true; msg.textContent = 'Loading the 16-bit image and finding nuclei.';
  try {
    const t0 = performance.now(), r = await fetch('../assets/showcase/sample_bbbc039.tif');
    const s = await readTiff(await r.arrayBuffer(), { UTIF: window.UTIF, name: 'sample.tif' }), p = getPlane(s, { c: 0, z: 0, t: 0 }), w = s.width, h = s.height, t1 = performance.now();
    const out = await runTask('segmentClassical', [p, w, h, { smooth: 1, minArea: 80, split: true, minDistance: 8 }]), ms = performance.now() - t1, L = out.labels;
    const area = frameObjects(L, out.count, p, w, h).map(o => o.size).sort((a, b) => a - b), med = area[Math.floor(area.length / 2)];
    cv.width = w; cv.height = h; const x = cv.getContext('2d'), img = x.createImageData(w, h);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { const i = yy * w + xx, l = L[i]; if (l && (xx === 0 || yy === 0 || xx === w - 1 || yy === h - 1 || L[i - 1] !== l || L[i + 1] !== l || L[i - w] !== l || L[i + w] !== l)) img.data.set([255, 210, 61, 255], i * 4); }
    x.putImageData(img, 0, 0);
    msg.innerHTML = `<b>${out.count} objects</b>, median area ${med} px², in ${Math.round(ms)} ms. Classical method, not machine learning. Experts outlined 142 nuclei here.`;
    btn.hidden = true; document.getElementById('tryOpen').hidden = false; document.documentElement.dataset.try = `${out.count}/${Math.round(t1 - t0)}`;
  } catch (e) { msg.textContent = `The image could not be analysed: ${e.message}`; btn.disabled = false; }
});
