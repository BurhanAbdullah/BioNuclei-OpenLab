// Heavy Image Studio operations that can run off the page's main thread.
// The worker (worker.js) and the inline fallback (offload.js) share this table,
// so both paths run exactly the same code and give exactly the same pixels.

import { subtractBackground, align } from './ops.js?v=278433bc63';
import { detect } from './foci.js?v=03caeac824';
import { detect3d } from './foci3d.js?v=227d4adbe3';
import { segmentClassical, segment3d } from './morphology.js?v=7299faa9c0';

import { localiseFrames } from './molecule.js?v=97238e1424';

import { classifyPixels } from './classifier.js?v=4425c6ba1b';

import { segmentSmall } from './smallnet.js?v=cdfa2565fd';

export const TASKS = {
  segmentSmall: (plane, width, height, options) => segmentSmall(plane, width, height, options),
  align: (stack, options) => align(stack, options),
  classifyPixels: (plane, width, height, marks, classes, options) => classifyPixels(plane, width, height, marks, classes, options),
  localiseFrames: (planes, width, height, options) => localiseFrames(planes, width, height, options),
  subtractBackground: (stack, options) => subtractBackground(stack, options),
  detect: (plane, width, height, options) => detect(plane, width, height, options),
  detect3d: (planes, width, height, options) => detect3d(planes, width, height, options),
  segmentClassical: (plane, width, height, options) => segmentClassical(plane, width, height, options),
  segment3d: (planes, width, height, options) => segment3d(planes, width, height, options),
};
