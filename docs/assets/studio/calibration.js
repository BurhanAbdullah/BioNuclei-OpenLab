// Set the pixel size, Z step and time step by hand, for files that do not record them (or record them wrongly).
// A recorded step like any other: the history keeps the values given and the calibration they replaced.
import { derive, StudioError } from './stack.js?v=d332d25910';
import { record } from './history.js?v=e0836bd16c';

const positive = (v, what) => { if (v == null || v === '') return null; const n = +v; if (!(n > 0) || !Number.isFinite(n)) throw new StudioError(`${what} must be a number above zero.`); return n; };

// values: { x (µm, required), y (µm, default x), z (µm), t (s) }.
export async function setCalibration(stack, { x, y = null, z = null, t = null } = {}) {
  const px = positive(x, 'The pixel size');
  if (px == null) throw new StudioError('Type the pixel size in µm.', 'It is usually in the microscope software, or the camera pixel size divided by the total magnification.');
  if (px < 0.001 || px > 1000) throw new StudioError(`A pixel size of ${px} µm is outside what Studio accepts (0.001 to 1000 µm).`);
  const py = positive(y, 'The pixel height') ?? px, pz = positive(z, 'The Z step'), pt = positive(t, 'The time step');
  const calibration = { x: px, y: py, z: stack.sizeZ > 1 ? pz : null, unit: 'µm', ...(stack.sizeT > 1 && pt ? { t: pt } : {}) };
  return record(stack, derive(stack, { calibration }), 'set_calibration',
    { x: px, y: py, z: calibration.z, t: calibration.t ?? null, unit: 'µm', replaced: stack.calibration ?? null }, 'Pixel size set by hand.');
}
