// Setting the pixel size by hand (calibration.js): recorded, validated, replayed by sessions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStack } from '../../docs/assets/studio/stack.js';
import { setCalibration } from '../../docs/assets/studio/calibration.js';
import { buildSession, parseSession, replaySession } from '../../docs/assets/studio/session.js';

const stack = (o = {}) => makeStack({ width: 4, height: 3, dtype: 'uint16', planes: Array.from({ length: (o.sizeZ || 1) * (o.sizeT || 1) }, () => new Uint16Array(12)), source: { name: 'a.tif', sha256: 'abc', bytes: 1 }, ...o });

test('sets x, y, Z and time, and records what it replaced', async () => {
  const s = stack({ sizeZ: 3, sizeT: 2, calibration: { x: 1, y: 1, z: null, unit: 'px' } });
  const out = await setCalibration(s, { x: '0.325', y: '', z: '1.5', t: '30' });
  assert.deepEqual(out.calibration, { x: 0.325, y: 0.325, z: 1.5, unit: 'µm', t: 30 });
  const h = out.history.at(-1);
  assert.equal(h.operation, 'set_calibration'); assert.deepEqual(h.parameters.replaced, { x: 1, y: 1, z: null, unit: 'px' });
  assert.equal(out.planes[0], s.planes[0]); // pixels untouched
});

test('Z and time are ignored for images without those axes; bad values are refused', async () => {
  const out = await setCalibration(stack(), { x: 0.2, z: 5, t: 10 });
  assert.deepEqual(out.calibration, { x: 0.2, y: 0.2, z: null, unit: 'µm' });
  await assert.rejects(setCalibration(stack(), { x: '' }), /Type the pixel size/);
  await assert.rejects(setCalibration(stack(), { x: -1 }), /above zero/);
  await assert.rejects(setCalibration(stack(), { x: 5000 }), /outside what Studio accepts/);
  await assert.rejects(setCalibration(stack(), { x: 0.2, y: 'abc' }), /pixel height must be a number/);
});

test('a saved session replays the calibration', async () => {
  const s = stack({ sizeZ: 2 }), out = await setCalibration(s, { x: 0.1, z: 0.5 });
  const sess = parseSession(JSON.stringify(buildSession({ original: s, current: out })));
  const back = await replaySession(s, sess);
  assert.deepEqual(back.versions.at(-1).calibration ?? back.current?.calibration, { x: 0.1, y: 0.1, z: 0.5, unit: 'µm' });
});
