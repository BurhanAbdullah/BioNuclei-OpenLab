// Run a heavy task in a Web Worker so the page stays responsive, with cancel.
// Where workers are not available (Node tests, very old browsers) the same task
// runs on the main thread, with the same code.

import { StudioError } from './stack.js?v=80ede77285';
import { TASKS } from './tasks.js?v=a0b9ed6701';

export class CancelledError extends Error {
  constructor() { super('Cancelled. Nothing was changed.'); this.name = 'CancelledError'; }
}

export function workersAvailable() {
  return typeof Worker !== 'undefined' && typeof location !== 'undefined' && location.protocol !== 'file:';
}

export async function runTask(op, args, { signal } = {}) {
  if (signal?.aborted) throw new CancelledError();
  if (!workersAvailable()) {
    if (!TASKS[op]) throw new Error(`Unknown task ${op}`);
    return TASKS[op](...args);
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.js?v=6243f6abde', import.meta.url), { type: 'module' });
    const stop = () => { worker.terminate(); signal?.removeEventListener('abort', onAbort); };
    const onAbort = () => { stop(); reject(new CancelledError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (event) => {
      stop();
      const d = event.data;
      if (d.ok) resolve(d.result);
      else reject(d.studio ? new StudioError(d.message, d.advice) : new Error(d.message));
    };
    worker.onerror = (event) => { stop(); reject(new Error(event.message || 'The background worker failed to start.')); };
    worker.postMessage({ op, args });
  });
}
