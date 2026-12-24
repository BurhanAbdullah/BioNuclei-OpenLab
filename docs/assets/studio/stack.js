// Image data model for BioNuclei Image Studio.
// A Stack holds every plane of an image as typed arrays, indexed by T, Z and C,
// plus calibration, channel names, the untouched source description and a
// processing history. Operations never modify a Stack in place.

// "1 object", "3 objects": counts in messages read as words.
export const plural = (n, one, many = `${one}s`) => `${Number(n).toLocaleString('en')} ${n === 1 ? one : many}`;
export const SOFTWARE = 'BioNuclei Image Studio 0.1.0';

export const LIMITS = {
  maxFileBytes: 512 * 1024 * 1024, // the pixel limits below still apply; a 16-bit image at the total limit needs about 800 MB of memory
  maxPlanePixels: 50_000_000,
  maxTotalPixels: 400_000_000,
};

const ARRAYS = { uint8: Uint8Array, uint16: Uint16Array, float32: Float32Array };

export const DEFAULT_COLORS = ['#3d7bff', '#2ee66b', '#ff3b3b', '#ff3df5', '#ffd23d', '#3df2ff'];

export class StudioError extends Error {
  constructor(message, advice = '') {
    super(message);
    this.name = 'StudioError';
    this.advice = advice;
  }
}

export function arrayFor(dtype, length) {
  const Kind = ARRAYS[dtype];
  if (!Kind) throw new StudioError(`Unsupported pixel type ${dtype}.`);
  return new Kind(length);
}

export function planeIndex(stack, { c = 0, z = 0, t = 0 } = {}) {
  if (c < 0 || c >= stack.sizeC || z < 0 || z >= stack.sizeZ || t < 0 || t >= stack.sizeT) {
    throw new StudioError(`Plane c=${c} z=${z} t=${t} is outside this image (C=${stack.sizeC}, Z=${stack.sizeZ}, T=${stack.sizeT}).`);
  }
  return (t * stack.sizeZ + z) * stack.sizeC + c;
}

export function getPlane(stack, where) {
  return stack.planes[planeIndex(stack, where)];
}

export function makeStack({ width, height, sizeZ = 1, sizeC = 1, sizeT = 1, dtype, planes, calibration = null,
  channels = null, source = null, axes = '', description = '', history = [], notes = [] }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new StudioError('Image width and height must be positive integers.');
  }
  if (width * height > LIMITS.maxPlanePixels) {
    throw new StudioError(`Each plane has ${(width * height).toLocaleString()} pixels, above the ${LIMITS.maxPlanePixels.toLocaleString()} pixel limit.`,
      'Crop or downsample the image in Fiji or your acquisition software first.');
  }
  const count = sizeZ * sizeC * sizeT;
  if (!Array.isArray(planes) || planes.length !== count) {
    throw new StudioError(`Expected ${count} planes (Z=${sizeZ}, C=${sizeC}, T=${sizeT}) but found ${planes ? planes.length : 0}.`);
  }
  if (count * width * height > LIMITS.maxTotalPixels) {
    throw new StudioError('This image is too large to process in the browser.', 'Open a smaller Z range or fewer time points.');
  }
  for (const plane of planes) {
    if (plane.length !== width * height || !(plane instanceof ARRAYS[dtype])) {
      throw new StudioError('A plane does not match the image size or pixel type.');
    }
  }
  const names = channels || Array.from({ length: sizeC }, (_, i) => ({ name: `Channel ${i + 1}`, color: DEFAULT_COLORS[i % DEFAULT_COLORS.length] }));
  return Object.freeze({
    width, height, sizeZ, sizeC, sizeT, dtype, planes,
    calibration: calibration ? { ...calibration } : null,
    channels: names.map((ch, i) => ({ name: ch.name || `Channel ${i + 1}`, color: ch.color || DEFAULT_COLORS[i % DEFAULT_COLORS.length] })),
    source: source ? { ...source } : null,
    axes, description, history: [...history], notes: [...notes],
  });
}

export function derive(stack, changes) {
  return makeStack({ ...stack, ...changes, history: changes.history ?? stack.history, notes: changes.notes ?? stack.notes });
}

export function typeRange(dtype) {
  if (dtype === 'uint8') return [0, 255];
  if (dtype === 'uint16') return [0, 65535];
  return [-Infinity, Infinity];
}

export function planeStats(plane) {
  let min = Infinity, max = -Infinity, sum = 0, sumSq = 0, n = 0;
  for (let i = 0; i < plane.length; i++) {
    const v = plane[i];
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v; sumSq += v * v; n++;
  }
  const mean = n ? sum / n : NaN;
  return { min, max, mean, std: n ? Math.sqrt(Math.max(0, sumSq / n - mean * mean)) : NaN, count: n };
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256(bytes) {
  const view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return toHex(await globalThis.crypto.subtle.digest('SHA-256', view));
}

// Digest of all pixel planes plus their layout. Two stacks with the same id
// hold identical pixels in the same arrangement.
export async function pixelId(stack) {
  const header = new TextEncoder().encode(`${stack.width}x${stack.height} Z${stack.sizeZ} C${stack.sizeC} T${stack.sizeT} ${stack.dtype}|`);
  let total = header.length;
  for (const p of stack.planes) total += p.byteLength;
  const all = new Uint8Array(total);
  all.set(header, 0);
  let offset = header.length;
  for (const p of stack.planes) { all.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), offset); offset += p.byteLength; }
  return sha256(all);
}

export function describe(stack) {
  const cal = stack.calibration;
  return {
    width: stack.width, height: stack.height, channels: stack.sizeC, zPlanes: stack.sizeZ, timePoints: stack.sizeT,
    dtype: stack.dtype, axes: stack.axes || 'YX',
    pixelSize: cal && cal.x ? `${cal.x} × ${cal.y ?? cal.x} ${cal.unit || ''}`.trim() : 'not recorded',
    zSpacing: cal && cal.z ? `${cal.z} ${cal.unit || ''}`.trim() : (stack.sizeZ > 1 ? 'not recorded' : 'n/a'),
    frameInterval: cal && cal.t ? `${+cal.t.toPrecision(4)} s` : (stack.sizeT > 1 ? 'not recorded' : 'n/a'),
    channelNames: stack.channels.map(c => c.name),
  };
}
