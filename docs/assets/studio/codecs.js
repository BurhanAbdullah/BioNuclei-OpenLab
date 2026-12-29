// Decoders for zarr chunks, written for Studio: Blosc 1 frames (byte shuffle, bit shuffle, LZ4, LZ4HC, zstd,
// zlib inside), LZ4 blocks, zstd (vendored fzstd, MIT) and gzip/zlib (the browser's DecompressionStream).
// Checked against chunks written by numcodecs and zarr (tests/test_ome_zarr_reader.py).

import { StudioError } from './stack.js?v=d332d25910';
import { decompress as zstdDecode } from '../vendor/fzstd-0.1.1.mjs';

export async function inflate(bytes, format) { // format: 'gzip' | 'deflate' (zlib)
  if (typeof DecompressionStream === 'undefined') throw new StudioError('This browser cannot decompress gzip or zlib data.', 'Use a current version of Chrome, Edge, Firefox or Safari.');
  const out = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export const zstd = bytes => zstdDecode(bytes);

// LZ4 block format (no frame). `size` is the decompressed size, known from the container.
export function lz4Block(src, size) {
  const out = new Uint8Array(size); let i = 0, o = 0;
  const fail = () => { throw new StudioError('An LZ4-compressed block is damaged.'); };
  while (i < src.length) {
    const token = src[i++];
    let lit = token >> 4;
    if (lit === 15) { let b; do { if (i >= src.length) fail(); b = src[i++]; lit += b; } while (b === 255); }
    if (o + lit > size || i + lit > src.length) fail();
    out.set(src.subarray(i, i + lit), o); i += lit; o += lit;
    if (i >= src.length) break; // the last sequence has literals only
    const off = src[i] | (src[i + 1] << 8); i += 2;
    if (off === 0 || off > o) fail();
    let len = (token & 15) + 4;
    if ((token & 15) === 15) { let b; do { if (i >= src.length) fail(); b = src[i++]; len += b; } while (b === 255); }
    if (o + len > size) fail();
    for (let k = 0; k < len; k++, o++) out[o] = out[o - off]; // byte by byte: matches may overlap
  }
  if (o !== size) fail();
  return out;
}

const CNAMES = ['blosclz', 'lz4', 'snappy', 'zlib', 'zstd'];

// Undo Blosc's byte shuffle within one block: bytes were grouped by their position in each element.
function unshuffle(src, typesize, size) {
  const out = new Uint8Array(size), n = Math.floor(size / typesize);
  for (let b = 0; b < typesize; b++) for (let e = 0; e < n; e++) out[e * typesize + b] = src[b * n + e];
  out.set(src.subarray(n * typesize, size), n * typesize);
  return out;
}

// Undo bitshuffle within one block: bit k of byte b of every element was packed into its own row of bits.
// Only whole groups of 8 elements are shuffled; the remainder is stored as it is.
function unbitshuffle(src, typesize, size) {
  const out = new Uint8Array(size), n = Math.floor(size / typesize) & ~7, rowBytes = n >> 3;
  for (let b = 0; b < typesize; b++) for (let k = 0; k < 8; k++) {
    const row = (b * 8 + k) * rowBytes, bit = 1 << k;
    for (let e = 0; e < n; e++) if (src[row + (e >> 3)] & (1 << (e & 7))) out[e * typesize + b] |= bit;
  }
  out.set(src.subarray(n * typesize, size), n * typesize);
  return out;
}

export async function blosc(src) {
  if (src.length < 16) throw new StudioError('A Blosc chunk is too short.');
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const version = src[0], flags = src[2], typesize = src[3] || 1;
  const nbytes = dv.getUint32(4, true), blocksize = dv.getUint32(8, true), cbytes = dv.getUint32(12, true);
  if (version < 1 || version > 2) throw new StudioError(`Blosc format version ${version} is not supported.`, 'Rewrite the data with zstd compression.');
  if (cbytes > src.length) throw new StudioError('A Blosc chunk is shorter than its header says.');
  if (flags & 0x2) return src.slice(16, 16 + nbytes); // stored without compression
  const shuffle = flags & 0x1, bitshuffle = flags & 0x4, dontSplit = (flags & 0x10) >> 4;
  const cname = CNAMES[(flags >> 5) & 0x7];
  if (!['lz4', 'zlib', 'zstd'].includes(cname)) throw new StudioError(`This dataset uses Blosc with the ${cname || 'unknown'} compressor, which Studio cannot decode yet.`, 'Rewrite it with Blosc zstd or lz4, or plain zstd (the ome-zarr and bioformats2raw defaults).');
  const nblocks = Math.ceil(nbytes / blocksize), out = new Uint8Array(nbytes);
  for (let k = 0; k < nblocks; k++) {
    const start = dv.getUint32(16 + 4 * k, true), bsize = Math.min(blocksize, nbytes - k * blocksize);
    const leftover = bsize < blocksize;
    const nstreams = !dontSplit && !leftover ? typesize : 1, neblock = bsize / nstreams;
    let p = start; const block = new Uint8Array(bsize);
    for (let j = 0; j < nstreams; j++) {
      const cb = dv.getInt32(p, true); p += 4;
      const part = src.subarray(p, p + cb); p += cb;
      let dec;
      if (cb === neblock) dec = part;
      else if (cname === 'lz4') dec = lz4Block(part, neblock);
      else if (cname === 'zstd') dec = zstd(part);
      else dec = await inflate(part, 'deflate');
      if (dec.length !== neblock) throw new StudioError('A Blosc block decoded to the wrong size.');
      block.set(dec, j * neblock);
    }
    const plain = shuffle && typesize > 1 ? unshuffle(block, typesize, bsize) : bitshuffle && !(shuffle) ? unbitshuffle(block, typesize, bsize) : block;
    out.set(plain, k * blocksize);
  }
  return out;
}
