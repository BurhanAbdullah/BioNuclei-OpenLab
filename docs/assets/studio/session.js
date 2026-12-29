// Whole-session save and reopen for Image Studio.
//
// A session file holds the processing history, the display settings and the SHA-256 of the
// original file. It never holds image pixels, so it is small and safe to share. To reopen,
// the user opens the same original image (checked by SHA-256), and every step is replayed and
// checked against the pixel digest recorded when it was first applied. A session whose replay
// does not reproduce the same pixels is refused, not shown.

import { SOFTWARE, StudioError, pixelId } from './stack.js?v=d332d25910';
import { setCalibration } from './calibration.js?v=38cd72df6e';
import { crop, cropZT, splitChannel, reinterpretPages, planesAsTime, project, subtractBackground, align } from './ops.js?v=f2ec1e681d';
import { renameChannels } from './channels.js?v=089ddd369c';

export const SESSION_FORMAT = 'bionuclei-studio-session/1';
const MAX_SESSION_BYTES = 5 * 1024 * 1024;

// How each recorded operation is applied again. Parameters come from the history record.
// background_subtraction uses the runner passed in, so the app can send it to a Web Worker.
const REPLAY = {
  reinterpret_pages: (s, p) => reinterpretPages(s, { sizeC: p.sizeC, sizeZ: p.sizeZ, sizeT: p.sizeT, order: p.order_fastest_first }),
  split_channel: (s, p) => splitChannel(s, p.channel_index),
  crop_xy: (s, p) => crop(s, { x: p.x, y: p.y, width: p.width, height: p.height }),
  crop_zt: (s, p) => cropZT(s, { z0: p.z_first, z1: p.z_last, t0: p.t_first, t1: p.t_last }),
  z_projection: (s, p) => project(s, { method: p.method, z0: p.z_first, z1: p.z_last }),
  background_subtraction: (s, p, run) => run('subtractBackground', [s, {
    method: p.method,
    size: p.radius ?? p.window ?? p.sigma ?? p.size,
    channels: p.channels,
    clipNegative: p.clip_negative,
  }]),
};

REPLAY.align = (s, p, run) => run('align', [s, { what: p.what, reference: p.reference_channel, maxShift: p.max_shift_px }]);
REPLAY.planes_as_time = s => planesAsTime(s);
REPLAY.rename_channels = (s, p) => renameChannels(s, (p.names || []).map((name, i) => ({ name, color: p.colors?.[i] })));
REPLAY.set_calibration = (s, p) => setCalibration(s, { x: p.x, y: p.y, z: p.z, t: p.t });
REPLAY.transmitted_adjustment = (s, p, run) => run('adjustTransmitted', [s, {
  channels: p.channels,
  flatten: p.flat_field ? (p.flat_field_sigma ?? 1) : 0,
  flattenMethod: /surface/.test(p.flat_field || '') ? 'surface' : 'gaussian',
  invert: !!p.invert,
  localContrast: p.local_contrast_sigma ?? 0,
}]);

export const REPLAYABLE = Object.keys(REPLAY);

function startsWith(a, b) { return b.length <= a.length && b.every((e, i) => a[i]?.output_id === e.output_id); }

export function buildSession({ original, current, display = [], z = 0, t = 0 }) {
  if (!original || !current) throw new StudioError('Open an image before saving a session.');
  return {
    format: SESSION_FORMAT,
    software: SOFTWARE,
    saved_at: new Date().toISOString(),
    source: { name: original.source?.name, sha256: original.source?.sha256, bytes: original.source?.bytes,
      // Files with several series (LIF) or scenes (CZI) share one SHA-256; record which one was open.
      ...(original.source?.seriesIndex != null ? { series: original.source.seriesIndex, series_name: original.source.seriesName } : {}) },
    image: { width: current.width, height: current.height, sizeZ: current.sizeZ, sizeC: current.sizeC, sizeT: current.sizeT, dtype: current.dtype },
    // Steps after the starting image. An image opened from several channel files starts with its merge.
    history: current.history.slice(startsWith(current.history, original.history) ? original.history.length : 0),
    display: display.map(d => ({ visible: d.visible, color: d.color, min: d.min, max: d.max, gamma: d.gamma, opacity: d.opacity })),
    view: { z, t },
    not_included: 'Image pixels, and results of the analysis panels (segmentation, spots, chromatin). Run those again after reopening.',
  };
}

export function parseSession(text) {
  if (typeof text !== 'string' || text.length > MAX_SESSION_BYTES) throw new StudioError('This is not a BioNuclei session file, or it is too large.');
  let s;
  try { s = JSON.parse(text); } catch { throw new StudioError('The session file is not valid JSON.'); }
  if (!s || s.format !== SESSION_FORMAT) throw new StudioError('This is not a BioNuclei Image Studio session file.');
  if (!s.source?.sha256 || !Array.isArray(s.history)) throw new StudioError('The session file is incomplete.');
  for (const step of s.history) {
    if (!step || typeof step.operation !== 'string' || typeof step.output_id !== 'string') throw new StudioError('The session file has a damaged history.');
    if (!Object.hasOwn(REPLAY, step.operation)) {
      throw new StudioError(`The session contains "${step.operation.replace(/_/g, ' ')}", which cannot be replayed automatically.`,
        step.operation === 'merge_channels' ? 'Merging needs the other files. Merge them again, then apply the later steps by hand.' : '');
    }
  }
  return s;
}

// Replay the history on the original image. Returns every intermediate version so undo works.
export async function replaySession(original, session, { run = defaultRun, onStep = () => {} } = {}) {
  if (original.source?.sha256 !== session.source.sha256) {
    throw new StudioError(`This image is not the one the session was saved from. Open "${session.source.name}" (SHA-256 ${session.source.sha256.slice(0, 12)}…).`);
  }
  if (session.source.series != null && session.source.series !== (original.source?.seriesIndex ?? 0)) {
    throw new StudioError(`The session was saved from series ${session.source.series + 1}${session.source.series_name ? ` ("${session.source.series_name}")` : ''} of this file, but another series is open.`, 'Choose that series under Image details, then reopen the session.');
  }
  const versions = [original];
  let stack = original;
  for (let i = 0; i < session.history.length; i++) {
    const step = session.history[i];
    onStep(i + 1, session.history.length, step.operation);
    if (step.input_id && step.input_id !== await pixelId(stack)) {
      throw new StudioError(`Step ${i + 1} (${step.operation.replace(/_/g, ' ')}) does not start from the expected pixels. The session was not reopened.`);
    }
    stack = await REPLAY[step.operation](stack, step.parameters || {}, run);
    if (!stack) throw new StudioError('Reopening was cancelled. Nothing was changed.');
    if (await pixelId(stack) !== step.output_id) {
      throw new StudioError(`Step ${i + 1} (${step.operation.replace(/_/g, ' ')}) did not reproduce the saved result. The session was not reopened.`,
        'This can happen if the session was saved by a different Studio version.');
    }
    versions.push(stack);
  }
  return { stack, versions };
}

async function defaultRun(op, args) {
  const { TASKS } = await import('./tasks.js?v=b433d1b816');
  return TASKS[op](...args);
}
