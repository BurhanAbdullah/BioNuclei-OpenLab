// Module worker for Image Studio. Runs one task from tasks.js and posts the result back.
// The page terminates the worker when the user presses Cancel, which stops the work at once.

import { TASKS } from './tasks.js?v=a0b9ed6701';

self.onmessage = async (event) => {
  const { op, args } = event.data;
  try {
    const task = TASKS[op];
    if (!task) throw new Error(`Unknown task ${op}`);
    const result = await task(...args);
    self.postMessage({ ok: true, result });
  } catch (e) {
    self.postMessage({ ok: false, message: e.message, advice: e.advice || '', studio: e.name === 'StudioError' });
  }
};
