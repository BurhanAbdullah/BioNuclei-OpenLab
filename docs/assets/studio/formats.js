// One way in for every image file Studio reads, chosen by the file's own first bytes, not its name:
// TIFF and OME-TIFF, Nikon ND2, Zeiss CZI, Leica LIF.

import { StudioError } from './stack.js?v=d332d25910';
import { readTiff } from './tiff.js?v=bbf7f2ae5c';
import { readNd2, isNd2 } from './nd2.js?v=0eaa574353';
import { readCzi, isCzi } from './czi.js?v=afaaca24f9';
import { readLif, isLif } from './lif.js?v=1e93dcb63c';

export const ACCEPT = '.tif,.tiff,.ome.tif,.ome.tiff,.nd2,.czi,.lif,image/tiff';
export const IMAGE_NAME = /\.(ome\.)?tiff?$|\.nd2$|\.czi$|\.lif$/i;

export async function readImage(buffer, { name = 'image', UTIF = globalThis.UTIF, series = 0 } = {}) {
  if (isNd2(buffer)) return readNd2(buffer, { name });
  if (isCzi(buffer)) return readCzi(buffer, { name });
  if (isLif(buffer)) return readLif(buffer, { name, series });
  const h = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  const tiff = (h[0] === 0x49 && h[1] === 0x49) || (h[0] === 0x4d && h[1] === 0x4d);
  if (!tiff) throw new StudioError('This file is not an image Studio reads.', 'Studio opens TIFF, OME-TIFF, Nikon ND2, Zeiss CZI and Leica LIF. Other formats: save as OME-TIFF in Fiji.');
  if (!UTIF) throw new StudioError('The TIFF decoder did not load.', 'Reload the page.');
  return readTiff(buffer, { UTIF, name });
}
