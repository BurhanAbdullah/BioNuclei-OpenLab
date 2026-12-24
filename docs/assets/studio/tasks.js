// Heavy Image Studio operations that can run off the page's main thread.
// The worker (worker.js) and the inline fallback (offload.js) share this table,
// so both paths run exactly the same code and give exactly the same pixels.

import { subtractBackground, align } from './ops.js?v=f2ec1e681d';
import { detect } from './foci.js?v=0464e292fc';
import { detect3d } from './foci3d.js?v=3e6e2e22eb';
import { segmentClassical, segment3d } from './morphology.js?v=ad3f06b0dc';

import { localiseFrames } from './molecule.js?v=12221a190a';

import { classifyPixels } from './classifier.js?v=934791e211';

import { segmentSmall } from './smallnet.js?v=cdfa2565fd';

import { segmentWith, cellTerritories } from './segment-methods.js?v=4d16833126';
import { analyseChromatin } from './chromatin.js?v=b2970ac0be';
import { adjustTransmitted } from './transmitted.js?v=b4de9652b8';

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
  segmentWith: (plane, width, height, options) => segmentWith(plane, width, height, options),
  cellTerritories: (labels, width, height, options) => cellTerritories(labels, width, height, options),
  chromatin: (plane, labels, width, height, options) => analyseChromatin(plane, labels, width, height, options),
  adjustTransmitted: (stack, options) => adjustTransmitted(stack, options),
};
