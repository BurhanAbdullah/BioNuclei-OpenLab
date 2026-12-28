// OME-TIFF writer (docs/assets/studio/export.js): metadata text and the 4 GiB limit. SYNTHETIC stacks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStack } from '../../docs/assets/studio/stack.js';
import { omeXml, writeOmeTiff, writeTiff } from '../../docs/assets/studio/export.js';

test('a file over 4 GiB is refused with a reason, before memory is allocated', () => {
  // Studio's own pixel limit (LIMITS.maxTotalPixels) keeps images well under 4 GiB today; this guards the writer
  // if that limit is ever raised. A plain object, because makeStack would refuse the size first.
  const plane = new Uint16Array(256 * 256), planes = Array(33000).fill(plane); // 33000 × 128 KiB ≈ 4.3 GB
  const s = { width: 256, height: 256, sizeC: 1, sizeZ: 1, sizeT: planes.length, dtype: 'uint16', planes, calibration: null, channels: [{ name: 'Channel 1' }], history: [] };
  assert.throws(() => writeOmeTiff(s), /larger than 4 GiB/);
  assert.throws(() => writeTiff(s), /larger than 4 GiB/);
});

test('names are escaped, unknown sizes are left out, and processing steps are noted', () => {
  const s = makeStack({ width: 2, height: 2, sizeC: 2, dtype: 'uint8', planes: [new Uint8Array(4), new Uint8Array(4)], history: [{ operation: 'background_subtraction' }] });
  s.channels[0].name = 'A&B<"x">';
  const x = omeXml(s, { name: 'my <file>' });
  assert.match(x, /Name="A&amp;B&lt;&quot;x&quot;&gt;"/);
  assert.match(x, /Name="my &lt;file&gt;"/);
  assert.doesNotMatch(x, /PhysicalSize|TimeIncrement/);
  assert.match(x, /Steps applied: background_subtraction/);
});

test('Z step and time step are written only when the image has those axes', () => {
  const s = makeStack({ width: 2, height: 2, dtype: 'uint16', planes: [new Uint16Array(4)], calibration: { x: 0.5, y: 0.5, z: 2, unit: 'µm', t: 10 } });
  const x = omeXml(s);
  assert.match(x, /PhysicalSizeX="0.5"/);
  assert.doesNotMatch(x, /PhysicalSizeZ|TimeIncrement/);
});
