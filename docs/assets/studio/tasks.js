// Heavy Image Studio operations that can run off the page's main thread.
// The worker (worker.js) and the inline fallback (offload.js) share this table,
// so both paths run exactly the same code and give exactly the same pixels.

import { subtractBackground, align } from './ops.js?v=6f50852205';
import { detect } from './foci.js?v=f6296a4d71';
import { detect3d } from './foci3d.js?v=b6c2f27ae1';
import { segmentClassical, segment3d } from './morphology.js?v=ca087d5b5f';

import { localiseFrames } from './molecule.js?v=5b644b4703';

import { classifyPixels } from './classifier.js?v=025227c2c0';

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
