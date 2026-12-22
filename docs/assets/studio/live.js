// Live: follow a folder that the microscope's acquisition software writes into, one TIFF per time point.
// Works with any software that can save each frame as a TIFF (Micro-Manager, NIS-Elements, ZEN, LAS X
// and others). Studio does not talk to the microscope. It reads the files as they appear, on this computer.

export const LIVE_LIMITS = [
  'Studio reads the folder your acquisition software saves to. It does not control or connect to the microscope.',
  'One TIFF per time point, read in name order. A file is read once its size has stopped changing between two looks. A file that cannot be read yet is tried again, up to five looks, before it is skipped.',
  'Tested by replaying a real HeLa movie into a folder frame by frame. Not yet run beside a microscope.',
  'Folder access needs Chrome or Edge on a computer. Nothing is uploaded.',
];

// Name order that puts frame_2 before frame_10.
export const naturalOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
export const isTiff = name => /\.tiff?$/i.test(name) && !name.startsWith('.');

// Which files are ready to read. listing: [{ name, size }] as seen now. seen: names already read.
// sizes: Map of name -> size at the previous look; it is updated. A file is ready when it is not empty
// and has the same size as last time, so a frame that is still being written is left for the next look.
// Files are returned in name order and only up to the first one that is not ready, so frames are never
// read out of order.
export function readyFrames(listing, seen, sizes) {
  const files = listing.filter(f => isTiff(f.name) && !seen.has(f.name)).sort((a, b) => naturalOrder(a.name, b.name));
  const stable = files.map(f => { const before = sizes.get(f.name); sizes.set(f.name, f.size); return f.size > 0 && before === f.size; });
  const ready = [];
  for (let i = 0; i < files.length && stable[i]; i++) ready.push(files[i].name);
  return ready;
}
