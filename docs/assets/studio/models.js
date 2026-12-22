// Segmentation models available to Image Studio, and the client for the
// trained BioNuclei model on the BioNuclei server.
//
// Only models that are installed and tested are marked available. The trained
// model runs on the server, so using it uploads one plane. That never happens
// without the user's explicit opt-in for that run.

import { writeTiff } from './export.js?v=489f05db26';
import { readTiff } from './tiff.js?v=25e6e06082';
import { makeStack, StudioError } from './stack.js?v=80ede77285';

export const MODELS = [
  {
    id: 'classical', name: 'Classical: threshold and watershed', kind: 'classical image processing',
    runs: 'In this browser', available: true,
    note: 'Gaussian smoothing, Otsu threshold, holes filled, small objects removed, touching objects split on the distance transform. Not machine learning.',
  },
  {
    id: 'small-net', name: 'Small network: learned, in this page', kind: 'small trained neural network',
    runs: 'In this browser, offline', available: true,
    note: 'Trained on 402 open fluorescence images with expert outlines (BBBC038). Nothing is uploaded. It is smaller than the BioNuclei model on the server. For fluorescent nuclei only.',
  },
  {
    id: 'bionuclei-unet', name: 'BioNuclei trained nuclei model', kind: 'trained deep learning model',
    runs: 'BioNuclei server, CPU', available: 'check', upload: true,
    note: 'The domain-robust U-Net used by the Lab. Trained for fluorescent nuclear stains such as DAPI and Hoechst. Not for cytoplasm, membranes or bright-field.',
  },
  {
    id: 'cellpose', name: 'Cellpose', kind: 'trained deep learning model',
    runs: 'Not installed', available: false,
    note: 'Needs a Python server with Cellpose and PyTorch, ideally with a GPU. The BioNuclei server does not have it installed, so it cannot be run here.',
  },
  {
    id: 'stardist', name: 'StarDist', kind: 'trained deep learning model',
    runs: 'Not installed', available: false,
    note: 'Needs a Python server with StarDist and TensorFlow. Not installed on the BioNuclei server.',
  },
];

export function serverBase() {
  const cfg = (typeof window !== 'undefined' && window.BIONUCLEI_CONFIG) || {};
  return String(cfg.apiBase || '').replace(/\/$/, '');
}

// Ask the server whether the trained model is loaded. No image is sent.
export async function checkServer({ base = serverBase(), fetchImpl = fetch, timeoutMs = 60000 } = {}) {
  if (!base) return { available: false, reason: 'No BioNuclei server is configured for this site.' };
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(`${base}/health`, { cache: 'no-store', signal: ctrl.signal });
    const h = await r.json();
    if (!h.checkpoint_available) return { available: false, reason: 'The server is online but its model checkpoint is not loaded.', health: h };
    return { available: true, health: h, maxUploadBytes: h.max_upload_bytes, retentionHours: h.result_retention_hours, inputRetention: h.input_retention, commit: h.render_git_commit };
  } catch (e) {
    return { available: false, reason: e.name === 'AbortError' ? 'The server did not answer within a minute. It may be starting up. Try again shortly.' : `The server could not be reached (${e.message}).` };
  } finally { clearTimeout(timer); }
}

// Send one 2-D plane to the trained model and return its label image.
// The job is deleted on the server afterwards, whether it succeeded or not.
export async function runServerModel(plane, width, height, { dtype = 'uint16', name = 'plane.tif', base = serverBase(), fetchImpl = fetch, UTIF, onStatus = () => {}, pollMs = 2000, timeoutMs = 600000, signal } = {}) {
  if (!base) throw new StudioError('No BioNuclei server is configured for this site.');
  const stack = makeStack({ width, height, dtype, planes: [plane] });
  const body = writeTiff(stack);
  const req = async (path, opts = {}, kind = 'json') => {
    const r = await fetchImpl(base + path, { ...opts, cache: 'no-store', signal, headers: { ...(opts.headers || {}), ...(token ? { 'X-BioNuclei-Guest-Token': token } : {}) } });
    if (!r.ok) { let d = ''; try { d = (await r.json()).detail; } catch (_) {} throw new StudioError(`Server request failed (${r.status})${d ? `: ${d}` : ''}.`); }
    return kind === 'json' ? r.json() : r.arrayBuffer();
  };
  let token = null, jobId = null;
  const started = Date.now();
  try {
    onStatus('Starting a guest session on the server.');
    token = (await req('/guest-session', { method: 'POST' })).guest_token;
    if (!token) throw new StudioError('The server did not create a guest session.');
    const fd = new FormData();
    fd.append('image', new Blob([body], { type: 'image/tiff' }), name);
    fd.append('research_consent', 'false');
    fd.append('algorithm_profile', 'auto');
    fd.append('analysis_modules', 'nuclei,morphology,intensity');
    onStatus(`Uploading one ${width} × ${height} plane (${(body.byteLength / 2 ** 20).toFixed(1)} MiB).`);
    jobId = (await req('/analyze', { method: 'POST', body: fd })).job_id;
    let job;
    for (;;) {
      if (Date.now() - started > timeoutMs) throw new StudioError('The model did not finish within 10 minutes.');
      job = await req(`/jobs/${encodeURIComponent(jobId)}`);
      if (job.status === 'completed') break;
      if (job.status === 'failed') throw new StudioError(`The model run failed on the server: ${job.error || 'no reason given'}.`);
      onStatus(`Model ${job.status || 'running'} on the server, ${Math.round((Date.now() - started) / 1000)} s.`);
      await new Promise(r => setTimeout(r, pollMs));
    }
    onStatus('Downloading the label image.');
    const mask = await readTiff(await req(`/jobs/${encodeURIComponent(jobId)}/files/segmentation_mask.tif`, {}, 'buffer'), { UTIF, name: 'segmentation_mask.tif' });
    if (mask.width !== width || mask.height !== height) throw new StudioError(`The model returned a ${mask.width} x ${mask.height} mask for a ${width} x ${height} plane.`);
    let prov = {};
    try { prov = await req(`/jobs/${encodeURIComponent(jobId)}/files/provenance.json`); } catch (_) { /* provenance is optional */ }
    const find = (o, key) => { if (!o || typeof o !== 'object') return null; if (key in o && typeof o[key] !== 'object') return o[key]; for (const v of Object.values(o)) { const f = find(v, key); if (f != null) return f; } return null; };
    const src = mask.planes[0], labels = new Int32Array(src.length);
    for (let i = 0; i < src.length; i++) labels[i] = Math.round(src[i]);
    return {
      labels, count: job.result?.n_instances ?? null,
      parameters: {
        method: 'bionuclei-unet', model: 'BioNuclei domain-robust U-Net', checkpoint: String(find(prov, 'checkpoint') || 'bionuclei.pt').split('/').pop(),
        device: find(prov, 'device') || 'cpu', decoder: job.result?.decoder || find(prov, 'decoder'), server_commit: null,
        server_job_seconds: Math.round((Date.now() - started) / 1000), uploaded: `one ${width} x ${height} ${dtype} plane`, input_sha256_on_server: job.input_sha256,
      },
    };
  } finally {
    if (jobId && token) { try { await fetchImpl(`${base}/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE', headers: { 'X-BioNuclei-Guest-Token': token } }); } catch (_) { /* the server also expires it */ } }
  }
}
