// Studio's zarr chunk decoders (docs/assets/studio/codecs.js): LZ4 block edge cases and damaged input.
// Real Blosc, LZ4, zstd and gzip chunks are checked in tests/test_ome_zarr_reader.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lz4Block, blosc } from '../../docs/assets/studio/codecs.js';

test('LZ4: literals only, and an overlapping match (run-length)', () => {
  assert.deepEqual(Array.from(lz4Block(Uint8Array.from([0x30, 1, 2, 3]), 3)), [1, 2, 3]);
  // 1 literal "A", then a match at offset 1 of length 4 + 3 = 7 → 8 x "A", then an empty last literal run.
  assert.deepEqual(Array.from(lz4Block(Uint8Array.from([0x13, 65, 1, 0, 0x00]), 8)), Array(8).fill(65));
});

test('LZ4: damaged blocks are refused, never read past their ends', () => {
  assert.throws(() => lz4Block(Uint8Array.from([0x13, 65, 5, 0]), 8), /damaged/); // offset beyond the output
  assert.throws(() => lz4Block(Uint8Array.from([0x50, 1, 2]), 5), /damaged/); // literals run past the input
  assert.throws(() => lz4Block(Uint8Array.from([0x30, 1, 2, 3]), 4), /damaged/); // wrong decoded size
});

test('Blosc: short and over-long headers are refused', async () => {
  await assert.rejects(blosc(new Uint8Array(8)), /too short/);
  const h = new Uint8Array(16); h[0] = 2; h[3] = 2; new DataView(h.buffer).setUint32(12, 999, true);
  await assert.rejects(blosc(h), /shorter than its header/);
});
