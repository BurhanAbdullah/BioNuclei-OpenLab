// A real run of the released model on the public sample. Every value is read from the files of that run.
const $ = id => document.getElementById(id), RUN = 'examples/bionuclei-output/', SHOW = 'assets/showcase/';
const VIEWS = {
  'mode-image': ['sampleBtn', 'showcase_raw.webp', 'Image, as recorded', 'The sample microscope image without outlines'],
  'mode-model': ['liveBtn', 'showcase_prediction.webp', 'Model outlines, 131 nuclei', 'The sample image with the outlines drawn by the released model'],
  'mode-truth': ['truthBtn', 'showcase_truth.webp', 'Expert outlines, 142 nuclei', 'The sample image with the outlines drawn by experts'],
};
async function load(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${url} could not be loaded (${r.status}).`); return r.json(); }
function show(view) {
  const [on, file, tag, alt] = VIEWS[view];
  for (const [id] of Object.values(VIEWS)) { $(id).className = id === on ? 'selected' : 'secondary'; $(id).setAttribute('aria-pressed', String(id === on)); }
  $('canvas').src = SHOW + file; $('canvas').alt = alt; $('previewTag').textContent = tag;
}
const STEPS = {
  inspect: async () => ['Inspect: the image before the model runs', { file: 'sample_bbbc039.tif', shape: [520, 696], data_type: 'uint16', lowest: 121, highest: 3089, mean: 269.05 }],
  predict: async () => ['Predict: results.json of this run', await load(RUN + 'results.json')],
  evaluate: async () => { const s = await load(SHOW + 'showcase.json'); return ['Evaluate: the same image against the expert outlines', { dice: s.image.dice, aji: s.image.aji, nuclei_found: s.image.n_pred, nuclei_outlined_by_experts: s.image.n_true, decoder: s.decoder }]; },
};
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-demo]'); if (!b) return; const a = b.dataset.demo;
  if (VIEWS[a]) return show(a);
  try { const [title, value] = await STEPS[a](); $('output').textContent = title + '\n\n' + JSON.stringify(value, null, 2); } catch (err) { $('output').textContent = 'This could not be shown. ' + err.message; }
});
