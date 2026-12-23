// Client for the BioNuclei local runtime (see docs/LOCAL_RUNTIME.md).
// The runtime runs on this computer at 127.0.0.1:47615. This page talks to it only after
// pairing with the one-time code the runtime shows. The session token is kept in this
// tab's sessionStorage, never in localStorage, and is dropped on Disconnect.

export const RUNTIME_BASE = 'http://127.0.0.1:47615';
const TOKEN_KEY = 'bionuclei.runtime.token';

export class RuntimeError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export class RuntimeClient {
  constructor({ base = RUNTIME_BASE, fetchImpl = (...a) => fetch(...a), storage = safeSession() } = {}) {
    this.base = base; this.fetch = fetchImpl; this.storage = storage;
    this.token = storage.get(TOKEN_KEY);
  }

  get paired() { return !!this.token; }

  async request(path, { method = 'GET', json, body, headers = {}, kind = 'json', signal } = {}) {
    const h = { ...headers };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    if (json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    let r;
    try {
      r = await this.fetch(this.base + path, { method, headers: h, body, cache: 'no-store', credentials: 'omit', mode: 'cors', signal });
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      if (await localAccess() === 'denied') throw new RuntimeError('Your browser is blocking this page from reaching your computer. Click the icon to the left of the address, allow access to apps on this device (local network access), then check again.', 0);
      throw new RuntimeError('The local runtime is not reachable. Start it with: bionuclei-runtime', 0);
    }
    if (r.status === 401) { this.forget(); throw new RuntimeError('Pair this browser with the runtime again.', 401); }
    if (!r.ok) {
      let msg = `The runtime answered ${r.status}.`;
      try { const d = await r.json(); if (d && d.error) msg = d.error; } catch (_) { /* not JSON */ }
      throw new RuntimeError(msg, r.status);
    }
    return kind === 'json' ? r.json() : r.arrayBuffer();
  }

  status(opts) { return this.request('/v1/status', opts); }

  async pair(code) {
    const clean = String(code || '').trim();
    if (!/^[A-Za-z0-9 -]{8,20}$/.test(clean)) throw new RuntimeError('Type the code shown in the runtime window, for example ABCD-EFGH-JKLM.');
    const out = await this.request('/v1/pair', { method: 'POST', json: { code: clean } });
    this.token = out.token; this.storage.set(TOKEN_KEY, out.token);
    return out;
  }

  async unpair() {
    try { if (this.token) await this.request('/v1/unpair', { method: 'POST' }); } finally { this.forget(); }
  }

  forget() { this.token = null; this.storage.remove(TOKEN_KEY); }

  tools() { return this.request('/v1/tools'); }

  addImage(bytes, name) {
    return this.request('/v1/images', { method: 'POST', body: bytes, headers: { 'Content-Type': 'image/tiff', 'X-Image-Name': String(name || 'image.tif').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) } });
  }

  deleteImage(id) { return this.request(`/v1/images/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  createJob(tool, args, { approved = false } = {}) {
    return this.request('/v1/jobs', { method: 'POST', json: { tool, arguments: args, approved } });
  }

  job(id) { return this.request(`/v1/jobs/${encodeURIComponent(id)}`); }

  cancel(id) { return this.request(`/v1/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }); }

  file(id, name) { return this.request(`/v1/jobs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`, { kind: 'buffer' }); }

  plan(request) { return this.request('/v1/assistant/plan', { method: 'POST', json: request }); }

  explain(jobId) { return this.request('/v1/assistant/explain', { method: 'POST', json: { job_id: jobId } }); }

  deleteJob(id) { return this.request(`/v1/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Poll a job until it ends. onUpdate hears every state. signal stops waiting, not the job.
  async waitJob(id, { onUpdate = () => {}, signal, pollMs = 800, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
    for (;;) {
      if (signal && signal.aborted) throw new DOMException('Stopped waiting', 'AbortError');
      const j = await this.job(id);
      onUpdate(j);
      if (!['queued', 'running'].includes(j.state)) return j;
      await sleep(pollMs);
    }
  }
}

// Chrome and Edge ask before a website may reach this computer. Returns granted, denied,
// prompt, or null when the browser has no such setting.
export async function localAccess() {
  for (const name of ['loopback-network', 'local-network-access']) {
    try { return (await navigator.permissions.query({ name })).state; } catch (_) { /* not known to this browser */ }
  }
  return null;
}

function safeSession() {
  try {
    const s = window.sessionStorage;
    return { get: k => s.getItem(k), set: (k, v) => s.setItem(k, v), remove: k => s.removeItem(k) };
  } catch (_) {
    const m = new Map();
    return { get: k => m.get(k) ?? null, set: (k, v) => m.set(k, v), remove: k => m.delete(k) };
  }
}
