// Classify nuclei by example: a random forest (the one Studio's pixel classifier uses) learns from the
// measurements of nuclei a person marked, then sorts every nucleus. Position and identity columns are left
// out, so it learns what nuclei look like, not where they are. Deterministic for the same examples.

import { StudioError } from './stack.js?v=d332d25910';
import { trainForest, predictForest } from './classifier.js?v=934791e211';
import { numericColumns } from './phenotype.js?v=d23bb34623';

const SKIP = /^(object_id|label|id|track_id|centroid_[xyz]|bbox_|x$|y$|z$|touches_)/;

export function featureColumns(rows) { return numericColumns(rows).filter(k => !SKIP.test(k)); }

// rows: measurement rows (object_id plus numeric columns). examples: Map object_id -> class 0..k-1.
export function learnClasses(rows, examples, classes, { trees = 60, seed = 7 } = {}) {
  const cols = featureColumns(rows);
  if (cols.length < 1) throw new StudioError('These nuclei have no measurements to learn from.');
  const index = new Map(rows.map((r, i) => [r.object_id, i]));
  const train = [], y = [];
  for (const [id, c] of examples) { const i = index.get(id); if (i != null && c >= 0 && c < classes) { train.push(i); y.push(c); } }
  const per = Array.from({ length: classes }, (_, c) => y.filter(v => v === c).length), used = per.filter(n => n > 0).length;
  if (used < 2) throw new StudioError('Mark nuclei of at least two classes first.', 'Choose a class, select a nucleus, and press Add; then do the same for another class.');
  const thin = per.map((n, c) => [n, c]).filter(([n]) => n > 0 && n < 3);
  if (thin.length) throw new StudioError(`Mark at least 3 nuclei of each class you use (class ${thin.map(([, c]) => c + 1).join(', ')} has fewer).`);
  // Missing values become the column's median, so a nucleus with one empty measurement is still sorted.
  const columns = cols.map(k => {
    const v = rows.map(r => r[k]), ok = v.filter(Number.isFinite).sort((a, b) => a - b), med = ok.length ? ok[ok.length >> 1] : 0;
    return Float64Array.from(v, x => (Number.isFinite(x) ? x : med));
  });
  const model = trainForest(columns, train, y, classes, { trees, seed, minLeaf: 1, maxDepth: 12 });
  const prob = predictForest(model, columns);
  const out = new Int16Array(rows.length), confidence = new Float32Array(rows.length);
  for (let i = 0; i < rows.length; i++) { let b = 0; for (let c = 1; c < classes; c++) if (prob[c][i] > prob[b][i]) b = c; out[i] = b; confidence[i] = prob[b][i]; }
  for (let k = 0; k < train.length; k++) { out[train[k]] = y[k]; confidence[train[k]] = 1; } // a marked nucleus keeps the class it was given
  const counts = Array.from({ length: classes }, (_, c) => out.reduce((n, v) => n + (v === c), 0));
  const importance = cols.map((k, i) => ({ column: k, weight: +model.importance[i].toFixed(4) })).sort((a, b) => b.weight - a.weight);
  return { classes: out, confidence, counts, examples: per, oob_error: model.oob_error == null ? null : +model.oob_error.toFixed(4), importance, columns: cols, trees, seed,
    uncertain: Array.from(confidence).filter(v => v < 0.6).length };
}
