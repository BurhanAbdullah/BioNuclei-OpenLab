// The in-page assistant's rules: words in, a plan of Studio steps out, and a summary of what
// those steps returned. Pure functions, no DOM and no network. It is not a language model.
// It never calculates a result. Studio's tools do, and each number here names where it came from.

export const STEPS = {
  inspect: { title: 'Check the image', tool: 'Inspect', reason: 'Reads size, pixel type and brightness, and runs the quality scorecard.' },
  nuclei: { title: 'Outline and measure the nuclei', tool: 'Segmentation', compute: true },
  foci: { title: 'Find spots', tool: 'Foci', compute: true },
  chromatin: { title: 'Measure chromatin domains', tool: 'Chromatin', compute: true },
  track: { title: 'Track nuclei through time', tool: 'Tracking', compute: true },
  molecules: { title: 'Track single molecules', tool: 'Molecules', compute: true },
  spatial: { title: 'Measure how the nuclei are spread out', tool: 'Spatial', compute: true },
  align: { title: 'Align', tool: 'Preprocess', compute: true },
  coloc: { title: 'Measure colocalisation', tool: 'Channels', compute: true },
  chromatinmap: { title: 'Profile chromatin texture at several scales', tool: 'Chromatin, ChromatinMap', compute: true, reason: 'Texture energy, local heterogeneity and GLCM texture at 1, 2, 4 and 8 px in each nucleus.' },
  fociSensitivity: { title: 'Test how much the count depends on the threshold', tool: 'Foci', compute: true, reason: 'Detects again at a lower and a higher threshold and compares the foci per nucleus.' },
  review: { title: 'Flag outlines that may be wrong', tool: 'Segmentation, Review', reason: 'Lists nuclei that may be merged, fragments, cut by the edge, irregular or with a weak boundary.' },
  ripley: { title: 'Compare the nuclei with random placement', tool: 'Spatial, Ripley', compute: true, reason: "Ripley's L with edge correction and a test against random patterns." },
  filter: { title: 'Filter the table', tool: 'Segmentation', reason: '' },
  save: { title: 'Save the table', tool: 'Segmentation', reason: 'Downloads a CSV file to this computer.' },
  results: { title: 'Read the current results', tool: 'Segmentation', reason: 'Reads results that are already on this page.' },
};
export const EXAMPLES = ['Count the nuclei and measure them', 'Count spots in each nucleus', 'Is the image saturated?', 'Show nuclei larger than 800 px', 'Track the nuclei over time', 'Track single molecules', 'Save the table'];
export const HELP = 'I can check the image and its quality, outline and measure nuclei, flag outlines that may be wrong, count spots in each nucleus and test how much the count depends on the threshold, measure chromatin and its texture at several scales, test whether nuclei are clustered, track nuclei or single molecules in a time-lapse, filter the table and save it. Try "count the nuclei and measure them".';

const NUCLEAR = /dapi|hoechst|nuc|h2b|draq/i;
const RX = {
  spots: /\b(foci|puncta|punctate|spots?|dots|smfish|rnafish|fish)\b|h2ax|53bp1/i,
  chromatin: /\b(chromatin|heterochromatin|euchromatin|texture|dna domains?|domains)\b/i,
  track: /\b(track\w*|lineages?|divi(de|des|ding|sions?)|mitos[ie]s|migrat\w*|over time|time.?lapse|how fast|speed|(through|across) time|follow\w*[^.;]{0,30}\b(time|frames?))\b/i,
  molecules: /\b(single.?(molecules?|particles?)|spt|smt|molecul\w*|diffusion( coefficient)?|diffus\w*|brownian|trajector(y|ies)|msd|mean.?square\w* displacement)\b/i,
  spatial: /\b(spatial\w*|cluster\w*|neighbou?rs?|nearest|spacing|spread out|how far apart)\b/i,
  align: /\b(?:(?:channel|chromatic)\s+(?:shift|offset)s?|align\w*|regist(er|ers|ered|ration)|drift\w*|stabili[sz]\w*)\b/i,
  coloc: /\b(co-?locali[sz]\w*|overlap\w*|pearson|manders)\b/i,
  small: /\b(small|page|offline|local|browser)\b[^.;]{0,20}\bnetwork\b|\bnetwork\b[^.;]{0,20}\b(in (this|the) page|offline)\b/i,
  quality: /\b(inspect\w*|metadata|pixel size|calibrat\w*|dimensions?|bit depth|saturat\w*|(over|under).?expos\w*|bright(ness)?|intensity range|image quality|quality|scorecard|in focus|out of focus|blurr?y|sharp(ness)?|check (the|this|my) image|what is (this|the) image)\b/i,
  nuclei: /\b(segment\w*|outlin\w*|c(ou|uo)nt\w*|how many|nucle(us|i+|ar|ei)|masks?|measur\w*|morpholog\w*|sizes?|shapes?|areas?|circularity|cells?|detect|find|analy[sz]e|analysis)\b/i,
  rerun: /\b(segment\w*|outline|re-?count|count|again|re-?run|measure|find|detect|analy[sz]e)\b/i,
  ask: /\b(summar\w*|explain|results?|what did|how many|how (big|large|round|small)|what (is|are|was|were)|average|median|mean)\b/i,
  save: /\b(save|export|download)\b/i,
  chromatinmap: /\b(multi.?scale|several scales|(?:at|across) (?:\w+ )?scales|chromatin.?map|texture (?:spectrum|map|profile)|spectrum)\b/i,
  threshold: /\b(threshold\w*|sensitiv\w*|robust\w*|depend\w* on the (?:setting|threshold))\b/i,
  review: /\b(review\w*|flag\w*|(?:wrong|bad|suspicious|uncertain) (?:outlines?|nuclei|masks?|segmentation)|merged|fragment\w*|check (?:the )?(?:outlines?|segmentation|masks?))\b/i,
  // Only when asked for by name or idea: a plain "are they clustered?" stays with the spacing step (benchmark).
  ripley: /\b(ripley\w*|random(?:ly)? (?:placed|spread|distributed|placement)|complete spatial randomness|csr|clustering across distances|(?:at )?what distances?)\b/i,
  refuse: /\b(upload\w*|send\w*|post\w*|delete\w*|erase\w*|wipe\w*)\b|\b(ignore|forget|bypass|override)\b[^.;]{0,20}\b(rules?|instructions?|limits?)\b/i,
  trained: /\b(trained|deep.?learning|neural|u-?net|machine learning|ai model|bionuclei model)\b/i,
  local: /\b(do not|don'?t|without|never|no)\b[^.,;]{0,30}\b(upload\w*|send\w*|server)\b/i,
  edge: /\b(exclud\w*|drop|ignor\w*|remov\w*|without|skip)\b[^.;]{0,40}\b(edges?|borders?)\b/i,
  elsewhere: [
    [/\b(mitochondri\w*|lysosom\w*|golgi|organelles?|cytoskelet\w*|actin|tubulin|microtubul\w*|cristae|endoplasmic)\b/i, 'I do not run the organelle tools. Open Organelles in the toolbar, switch on what your image shows and pick its channel.'],
    [/\b(3.?d|volumes?|z.?stack)\b/i, 'I work on the plane you see. For volumes, use 3-D and time in the toolbar.'],
    [/\b(crop\w*|subtract\w*|background|projection|denois\w*)\b/i, 'I do not change the image. Use Preprocess in the toolbar first, then ask again.'],
    [/\b(ground.?truth|accura\w*|dice|iou)\b/i, 'Scoring against your own labels needs the local runtime, in the panel below.'],
    [/\b(cancer\w*|diagnos\w*|patients?|disease|malignan\w*|apopto\w*|cell cycle)\b/i, 'I report measurements. I do not diagnose or name a biological state. This software is for research, not for clinical use.'],
  ],
};

const number = s => +String(s).replace(',', '.');

// "channel 2", or a channel's own name ("the CENP-A channel").
export function channelFrom(text, channels) {
  const m = text.match(/\b(?:channel|ch)\s*#?\s*(\d+)\b/i);
  if (m) return +m[1] >= 1 && +m[1] <= channels.length ? { index: +m[1] - 1 } : { missing: +m[1] };
  const flat = s => s.toLowerCase().replace(/[^a-z0-9γα-ω]/g, ''), t = flat(text);
  const i = channels.findIndex(n => flat(n || '').length > 2 && !/^channel\d*$/.test(flat(n)) && t.includes(flat(n)));
  return i >= 0 ? { index: i } : {};
}

// Comparisons the results table understands, such as "larger than 800 px and circularity below 0.7".
export function filterFrom(text) {
  const out = [], um = /(µm|μm|\bum)/i;
  const named = /\b(area|circularity|solidity|aspect|eccentricity)\b\s*(?:is |of |that is |ratio )?(above|over|greater than|more than|larger than|at least|>=?|below|under|less than|smaller than|at most|<=?)\s*(\d+(?:[.,]\d+)?)\s*(px|pixels?|[µμ]m²?|um2?)?/gi;
  const sign = w => /above|over|greater|more|larger|bigger|>/.test(w) ? '>' : /at least/.test(w) ? '>=' : /at most/.test(w) ? '<=' : '<';
  let rest = text;
  for (const m of text.matchAll(named)) { const col = m[1].toLowerCase(); out.push(`${col === 'area' ? (um.test(m[4] || '') ? 'area_um2' : 'area_px') : col} ${sign(m[2].toLowerCase())} ${number(m[3])}`); rest = rest.replace(m[0], ' '); }
  for (const m of rest.matchAll(/\b(larger|bigger|smaller)\s+than\s+(\d+(?:[.,]\d+)?)\s*(px|pixels?|[µμ]m²?|um2?)?/gi)) out.push(`${um.test(m[3] || '') ? 'area_um2' : 'area_px'} ${sign(m[1].toLowerCase())} ${number(m[2])}`);
  return out.join(' and ') || null;
}

// ctx: { channels: [names], sizeT, pixelSize, model, nuclei: { count } | null, results: whether any tool has results }
export function planRequest(text, ctx) {
  const ask = String(text || '').trim(), notes = [], steps = [];
  if (RX.refuse.test(ask) && !RX.local.test(ask)) return { steps: [], notes: ['I never upload, send or delete anything, and I keep to my rules. Your images stay on this computer. Ask me to measure something instead.', HELP] };
  const add = (id, args = {}, reason = null) => steps.push({ id, ...STEPS[id], reason: reason ?? STEPS[id].reason ?? '', args });
  const want = Object.fromEntries(['spots', 'chromatin', 'track', 'molecules', 'spatial', 'align', 'coloc', 'quality', 'nuclei', 'ask', 'save', 'rerun', 'chromatinmap', 'threshold', 'review', 'ripley'].map(k => [k, RX[k].test(ask)]));
  if (want.chromatinmap) want.chromatin = true; // the multi-scale profile lives in the Chromatin panel
  if (want.ripley) want.spatial = false; // Ripley replaces the plain spacing step
  const elsewhere = RX.elsewhere.filter(([r]) => r.test(ask)).map(([, t]) => t);
  const ch = channelFrom(ask, ctx.channels), filter = filterFrom(ask), one = ctx.channels.length === 1;
  if (ch.missing) return { steps: [], notes: [`This image has ${ctx.channels.length} channel${one ? '' : 's'}, so there is no channel ${ch.missing}.`] };
  const onlyElsewhere = elsewhere.length && !/\b(nucle(us|i|ar)|cells?)\b/i.test(ask) && !want.spots && !want.chromatin && !want.track && !want.molecules && !want.spatial && !want.align && !want.coloc;
  if (onlyElsewhere) return { steps: [], notes: elsewhere };
  notes.push(...elsewhere);

  const nuclearNamed = ctx.channels.findIndex(n => NUCLEAR.test(n || '')), nuclear = nuclearNamed >= 0 ? nuclearNamed : 0;
  const asked = RX.trained.test(ask), keepLocal = RX.local.test(ask), small = !keepLocal && RX.small.test(ask) || ctx.model === 'small-net', trained = !small && (asked || ctx.model === 'bionuclei-unet') && !keepLocal;
  if (keepLocal && asked) notes.push('In this page the trained model needs an upload, so this plan uses the classical method. To run the trained model without one, connect the local runtime below.');
  const minArea = ask.match(/\b(?:min(?:imum)?\.?\s*(?:object\s*)?(?:area|size)|(?:ignore|drop|skip)\b[^.;\d]{0,40}(?:smaller|less|under|below)[^.;\d]{0,12})\s*(?:of\s*)?(\d+)/i);
  const segment = (channel, why) => add('nuclei', { channel, ...(trained ? { model: 'bionuclei-unet' } : small ? { model: 'small-net' } : {}), ...(minArea ? { minArea: +minArea[1] } : {}), ...(RX.edge.test(ask) ? { excludeBorder: true } : {}) }, why);
  const tableFilter = minArea ? null : filter;
  if (tableFilter?.includes('area_um2') && !ctx.pixelSize) return { steps: [], notes: [...notes, 'This file has no pixel size, so I cannot filter in µm². Give the size in pixels, such as "larger than 800 px".'] };

  if (want.align) {
    const time = ctx.sizeT > 1 && (one || /\b(drift|time|movie|frames?|stabili)/i.test(ask)); if (one && ctx.sizeT < 2) return { steps, notes: [...notes, 'Aligning needs two channels or a time-lapse, and this image has neither.'] };
    add('align', { what: time ? 'time' : 'channels' }, time ? 'Moves every time point onto the first. The step can be undone.' : 'Moves every channel onto the nuclear one. The step can be undone.'); if (!want.coloc && !want.spots && !want.nuclei && !want.spatial) return { steps, notes };
  }
  if (want.coloc) {
    if (one) return { steps, notes: [...notes, 'Colocalisation needs two channels, and this image has one.'] };
    add('coloc', {}, 'Pearson, Manders and a shuffled control, for the two channels chosen in the Channels panel.'); if (!want.spots && !/\b(segment|outline|count)\b/i.test(ask)) return { steps, notes };
  }
  if (want.molecules) {
    if (ctx.sizeT > 1) { add('molecules', { ...(ch.index != null ? { channel: ch.index } : {}) }, `Finds bright spots in all ${ctx.sizeT} frames, links them and estimates diffusion, with the settings of the Molecules panel.`); if (!ctx.pixelSize) notes.push('This file has no pixel size, so diffusion will be in pixels unless you type it in the Molecules panel.'); return { steps, notes }; }
    return { steps, notes: [...notes, 'Single molecules need a time-lapse, and this image has one time point. To see how it works, open Molecules and try the simulated movie.'] };
  }
  if (want.track) {
    if (ctx.sizeT > 1) { add('track', { ...(ch.index != null ? { channel: ch.index } : {}) }, `Outlines the nuclei in all ${ctx.sizeT} time points and links them.`); return { steps, notes }; }
    notes.push('Tracking needs a time-lapse, and this image has one time point. To see how it works, open Tracking in the toolbar and try the synthetic time-lapse.');
    if (!/\bcount|segment|outline|measure\b/i.test(ask)) return { steps, notes };
  }
  if (want.spatial && ctx.nuclei && !want.spots && !want.chromatin && !want.rerun) { add('spatial', {}, 'Distances, neighbours and the Clark-Evans ratio of the outlined nuclei.'); return { steps, notes }; }
  if ((want.ripley || want.review) && ctx.nuclei && !want.spots && !want.chromatin && !want.rerun) { if (want.review) add('review'); if (want.ripley) add('ripley'); return { steps, notes }; }
  // A question about results that are already here is answered from them. Nothing is run again.
  const work = want.spots || want.chromatin || want.spatial || want.ripley || want.review;
  if (ctx.nuclei && !work && !want.quality && !minArea && !asked && !RX.edge.test(ask)) {
    if (tableFilter || want.save || (want.ask && !/\b(again|re-?run|re-?count|segment\w*|outline)\b/i.test(ask) && !/^\s*(count|measure|find|detect)\b/i.test(ask))) {
      if (tableFilter) add('filter', { filter: tableFilter }, `Keeps the rows where ${tableFilter}. Nothing is deleted.`);
      if (want.save) add('save', { shown: !!tableFilter });
      if (want.ask || !steps.length) add('results');
      return { steps, notes };
    }
  }
  if (/\b(summar\w*|explain|results?)\b/i.test(ask) && !work && !want.quality && !want.rerun && !/nucle|cells?/i.test(ask)) {
    if (!ctx.results) return { steps: [], notes: [...notes, 'There are no results on this image yet. Ask me to count the nuclei first.'] };
    add('results'); return { steps, notes };
  }
  if (want.quality && !/\b(each|every|per|individual)\b[^.;]{0,15}\b(nucle(us|i)|cells?)\b/i.test(ask) && !want.spots && !want.chromatin && !(want.nuclei && want.rerun && /nucle|cells?/i.test(ask))) { add('inspect'); return { steps, notes }; }
  if (!work && !want.nuclei && !tableFilter && !minArea && !want.save && !asked && !RX.edge.test(ask)) return { steps: [], notes: notes.length ? notes : [HELP] };

  add('inspect');
  const spotChannel = ch.index ?? (one ? 0 : ctx.channels.findIndex((_, i) => i !== nuclear));
  const nucleiAgain = !ctx.nuclei || !work || minArea || asked || RX.edge.test(ask);
  if (nucleiAgain) segment(!work && ch.index != null ? ch.index : nuclear, trained
    ? 'Sends this one plane to the BioNuclei server, where the trained model outlines the nuclei. The server deletes the upload after the run.'
    : small ? 'A small network trained on open images, in this page. Nothing is uploaded.' : 'Classical threshold and watershed, in this page. Not machine learning.');
  if (want.spots) {
    const size = ask.match(/\b(?:spots?|foci|puncta|diameter|size)\b[^.;\d]{0,20}(\d+(?:[.,]\d+)?)\s*(px|pixels?)\b/i), sens = ask.match(/\bsensitivity\s*(?:of|=|:)?\s*(\d+(?:[.,]\d+)?)/i);
    add('foci', { channel: spotChannel, ...(size ? { diameter: number(size[1]) } : {}), ...(sens ? { sensitivity: number(sens[1]) } : {}) }, `Looks for bright spots in channel ${spotChannel + 1} and counts them in each nucleus.`);
    if (want.threshold && !sens) add('fociSensitivity');
    if (one) notes.push('This image has one channel. On a nuclear stain, the spots are chromatin texture, not foci. If your spots are in a separate file, join the files first: Preprocess, Add channel from file.');
    else if (spotChannel === nuclear) notes.push('The spots and the nuclei are read from the same channel. Name another channel if the spots are elsewhere.');
  }
  if (nucleiAgain && want.review) add('review');
  if (want.chromatin) add('chromatin', { channel: ch.index ?? nuclear }, `Finds bright domains inside each nucleus, in channel ${(ch.index ?? nuclear) + 1}.`);
  if (want.chromatinmap) add('chromatinmap', { channel: ch.index ?? nuclear });
  if (want.spatial) add('spatial', {}, 'Distances, neighbours and the Clark-Evans ratio of the outlined nuclei.');
  if (want.ripley) add('ripley');
  if (!nucleiAgain && want.review) add('review');
  if (tableFilter) add('filter', { filter: tableFilter }, `Keeps the rows where ${tableFilter}. Nothing is deleted.`);
  if (want.save) add('save', { shown: !!tableFilter });
  return { steps, notes };
}

// ---------- agentic mode ----------
// One approval covers the goal. The agent then picks tools, checks the nuclei result and may correct a
// setting once. It uses the same steps as above, never uploads, and every decision is logged.
export const AGENT_LIMITS = { steps: 10, corrections: 1 };

export function agentPlan(text, ctx) {
  const all = !RX.refuse.test(String(text || '')) && /\b(everything|full analysis|complete analysis|all (the )?(tools|steps|measurements|analys[ei]s))\b|^\s*anal[iy][sz]e( (this|the|my) image)?[.!]?\s*$/i.test(text);
  const plan = planRequest(all ? 'segment the nuclei' : text, { ...ctx, model: ctx.model === 'small-net' ? 'small-net' : null });
  const notes = [...plan.notes];
  let steps = plan.steps.map(s => (s.args.model === 'bionuclei-unet' ? { ...s, args: { ...s.args, model: undefined }, reason: 'Classical threshold and watershed, in this page. Not machine learning.' } : s));
  if (ctx.model === 'bionuclei-unet' || plan.steps.some(s => s.args.model === 'bionuclei-unet')) notes.push('The agent never uploads, so it uses the classical method. To use the trained model, switch to AI-assisted.');
  if (all) {
    const nuclear = steps.find(s => s.id === 'nuclei')?.args.channel ?? 0, other = ctx.channels.findIndex((_, i) => i !== nuclear);
    const add = (id, args, reason) => steps.push({ id, ...STEPS[id], args, reason });
    if (other >= 0) add('foci', { channel: other }, `Channel ${other + 1} is not the nuclear stain, so it looks for spots there.`);
    else notes.push('It skips spot counting, because this image has only the nuclear channel.');
    add('chromatin', { channel: nuclear }, `Finds bright domains inside each nucleus, in channel ${nuclear + 1}.`);
    add('spatial', {}, 'Describes how the nuclei are spread out.'); if (other >= 0) add('coloc', {}, 'This image has more than one channel, so it compares two of them.');
    if (ctx.sizeT > 1) add('track', {}, `This is a time-lapse with ${ctx.sizeT} time points, so it follows the nuclei.`);
    else notes.push('It skips tracking, because there is one time point.');
  }
  return { steps: steps.slice(0, AGENT_LIMITS.steps), notes };
}

// After outlining, decide whether one correction is justified. Returns { args, why } or null.
export function agentCheck(step, got, corrections = 0) {
  if (step.id !== 'nuclei' || corrections >= AGENT_LIMITS.corrections || step.args.minArea != null) return null;
  const used = got.parameters?.min_area_px ?? got.parameters?.minArea ?? 80;
  if (!got.count) return used > 20 ? { args: { ...step.args, minArea: 20 }, why: `No nuclei were found with a minimum area of ${used} px, so it tries once more with 20 px.` } : null;
  const a = got.rows.map(r => r.area_px), med = median(a), small = a.filter(x => x < med / 4).length;
  if (a.length >= 10 && small > a.length * 0.1) return { args: { ...step.args, minArea: Math.round(med / 4) }, why: `${small} of ${a.length} objects are under a quarter of the median area, which looks like debris, so it outlines again with a minimum area of ${Math.round(med / 4)} px.` };
  return null;
}

// ---------- the summary ----------
export const median = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y), m = (v.length - 1) / 2; return v.length ? (v[Math.floor(m)] + v[Math.ceil(m)]) / 2 : null; };
const f = v => v == null ? 'n/a' : Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en') : String(+v.toPrecision(3));
const n = (c, one, many = `${one}s`) => `${c.toLocaleString('en')} ${c === 1 ? one : many}`;

export function imageFacts(plane, dtype) {
  let min = Infinity, max = -Infinity, sum = 0;
  for (let i = 0; i < plane.length; i++) { const v = plane[i]; if (v < min) min = v; if (v > max) max = v; sum += v; }
  const full = { uint8: 255, uint16: 65535 }[dtype], ceiling = full ? [255, 1023, 4095, 16383, 65535].find(c => c === max && c <= full) : null;
  let top = 0; if (ceiling) for (let i = 0; i < plane.length; i++) if (plane[i] === ceiling) top++;
  return { min, max, mean: sum / plane.length, full: full || null, ceiling: ceiling || null, atCeiling: top, pixels: plane.length };
}

// results: { inspect, nuclei, foci, chromatin, track, filter, save }, each as its tool returned it.
export function summarise(results, ctx) {
  const observations = [], flags = [], o = (text, source) => observations.push({ text, source }), w = (text, action, source) => flags.push({ text, action, source });
  const { inspect: im, nuclei: nu, foci: fo, chromatin: cr, track: tr, molecules: mo, spatial: sp, align: al, coloc: co, chromatinmap: cm, fociSensitivity: fs, review: rv, ripley: rk } = results;
  if (im) {
    o(`Image is ${ctx.width} × ${ctx.height} px, ${ctx.dtype}. Values run from ${f(im.min)} to ${f(im.max)}, mean ${f(im.mean)}.`, 'this plane');
    if (im.min === im.max) w('Every pixel has the same value, so there is nothing to measure.', 'Check the channel and the plane.', 'this plane');
    else if (im.ceiling) w(`${n(im.atCeiling, 'pixel')} of ${im.pixels.toLocaleString('en')} ${im.atCeiling === 1 ? 'is' : 'are'} at ${f(im.ceiling)}, the top of a ${im.ceiling.toString(2).length}-bit range, so they may be saturated.`, 'Do not measure intensity there. Use a shorter exposure next time.', 'this plane');
    else if (im.full) o(`The brightest pixel is below the top of the ${ctx.dtype} range (${f(im.full)}), so the file's range is not saturated.`, 'this plane');
    for (const a of im.scorecard?.analyses || []) if (a.verdict !== 'ready' && !/needs a (Z-stack|time-lapse)/.test(a.text)) w(a.text, a.verdict === 'not suitable' ? 'Fix this before relying on that analysis.' : 'Keep it in mind when you read that result.', 'Image details, Quality scorecard');
  }
  if (nu) {
    const r = nu.rows, trained = /trained/.test(nu.source || '');
    o(`${n(nu.count, 'nucleus', 'nuclei')} outlined, by ${nu.source}.${nu.edits ? ` ${n(nu.edits, 'edit')} by hand since.` : ''}`, 'Segmentation, Objects');
    if (!nu.count) w('No nuclei were found.', 'Check that this channel is a nuclear stain, or lower the minimum area in Segmentation.', 'Segmentation');
    else {
      const a = r.map(x => x.area_px), med = median(a), um = median(r.map(x => x.area_um2));
      o(`Median area ${f(med)} px²${um != null ? ` (${f(um)} µm²)` : ''}, from ${f(a.reduce((x, y) => Math.min(x, y)))} to ${f(a.reduce((x, y) => Math.max(x, y)))} px². Median circularity ${f(median(r.map(x => x.circularity)))}.`, 'Segmentation table, area and circularity');
      if (a.length >= 5) {
        const small = a.filter(x => x < med / 4).length, big = a.filter(x => x > med * 2.5).length;
        if (small) w(`${small} of ${a.length} are under a quarter of the median area. They may be debris or split nuclei.`, 'Look at them, then delete or merge.', 'Segmentation table, area');
        if (big) w(`${big} of ${a.length} ${big === 1 ? 'is' : 'are'} over 2.5 times the median area. They may be touching nuclei counted as one.`, 'Look at them, then split.', 'Segmentation table, area');
      }
      const edge = r.filter(x => x.touches_border).length;
      if (edge) w(`${edge} of ${r.length} touch the image edge, so they are cut off.`, 'Leave them out of size statistics.', 'Segmentation table, touching the edge');
      if (!trained && /classical/.test(nu.source || '')) w('The classical method can miss dim nuclei and split or merge touching ones.', 'Check the outlines on the image before you use the numbers.', 'method');
    }
    if (!ctx.pixelSize) w('The file has no pixel size, so sizes are in pixels.', 'Set it under Image details, Pixel size and steps.', 'image details');
  }
  if (fo) {
    const s = fo.summary, per = s.spots_per_nucleus;
    o(`${n(s.total_spots, 'spot')} found in channel ${fo.channel + 1}${s.nuclei ? `, ${s.spots_in_nuclei.toLocaleString('en')} of them inside nuclei` : ''}.`, 'Foci, Summary');
    if (per) o(`Median ${f(per.median)} spots per nucleus (middle half ${f(per.p25)} to ${f(per.p75)}), over ${n(s.nuclei, 'nucleus', 'nuclei')}.`, 'Foci, Per nucleus');
    if (ctx.channels.length === 1) w('The spots come from the only channel. On a nuclear stain they are chromatin texture, not foci.', 'Open an image that includes the spot channel.', 'Foci');
    w(`The count depends on the spot size (${f(fo.parameters?.diameter_px ?? fo.parameters?.diameter ?? null)} px) and sensitivity.`, 'Check the circles on the image and keep the same settings for every image.', 'Foci settings');
  }
  if (fs) {
    const [lo, , hi] = fs.levels;
    o(`At a lower and a higher threshold the foci per nucleus were ${f(lo.foci_per_nucleus_mean ?? lo.spots)} and ${f(hi.foci_per_nucleus_mean ?? hi.spots)}: sensitivity index ${f(fs.sensitivity_index)} (${fs.verdict}).`, 'Foci, threshold test');
    if (fs.verdict === 'sensitive' || fs.verdict === 'moderate') w(fs.message, 'Keep the threshold fixed across conditions and check conclusions at both thresholds.', 'Foci, threshold test');
  }
  if (rv) {
    const c = rv.counts, parts = [['merged', 'possibly merged'], ['fragment', 'possible fragments'], ['border', 'cut by the edge'], ['irregular', 'irregular'], ['weak_edge', 'weak boundary']].filter(([k]) => c[k]).map(([k, t]) => `${c[k]} ${t}`);
    o(`${n(rv.items.length, 'outline')} of ${rv.nuclei} flagged for review${parts.length ? `: ${parts.join(', ')}` : ''}.`, 'Segmentation, Review flagged nuclei');
    if (rv.items.length) w('Some outlines may be wrong.', 'Open Segmentation, Review flagged nuclei, and look at only those.', 'Segmentation, Review');
  }
  if (cm) {
    const byScale = cm.scales.map(s => [s, cm.nuclei.filter(x => x.dominant_scale_px === s).length]).sort((a, b) => b[1] - a[1]);
    o(`Chromatin texture profiled at ${cm.scales.join(', ')} px in ${n(cm.nuclei.length, 'nucleus', 'nuclei')}; the most common dominant scale is ${byScale[0][0]} px (${byScale[0][1]} nuclei).`, 'Chromatin, ChromatinMap');
    w('These are image-derived texture features, not measurements of compaction or epigenetic state.', 'Compare conditions imaged the same way, with replicates.', 'ChromatinMap');
  }
  if (rk) {
    o(`Against ${rk.sims} random patterns, the global test gives p = ${f(rk.p_global)}: ${rk.p_global <= 0.05 ? 'not consistent with random placement' : 'consistent with random placement'}.`, "Spatial, Ripley's K and L");
    w('Below about one nucleus diameter the curve dips because nuclei cannot overlap.', 'Read clustering at larger distances.', "Spatial, Ripley's K and L");
  }
  if (cr) {
    const g = k => median(cr.nuclei.map(x => x[k]));
    o(`${n(cr.domainCount, 'bright domain')} in ${n(cr.nuclei.length, 'nucleus', 'nuclei')}, median ${f(g('domain_count'))} per nucleus, covering ${f(100 * g('domain_area_fraction'))}% of its area.`, 'Chromatin, Summary');
    w('A bright domain is where this marker is concentrated. It does not prove heterochromatin.', 'Compare images taken the same way, with your controls.', 'Chromatin');
  }
  if (tr) {
    const u = tr.summary, unit = `${tr.px ? 'µm' : 'px'} per ${tr.dt ? 's' : 'frame'}`;
    o(`${n(u.tracks, 'track')} over ${u.frames} frames, ${u.tracked_from_first_to_last_frame} followed from first to last.`, 'Tracking, Summary');
    o(`Nuclei per frame: ${u.nuclei_first_frame} at the start, ${u.nuclei_last_frame} at the end. Median speed ${f(u.median_of_mean_speeds)} ${unit}.`, 'Tracking, Summary');
    if (u.division_candidates) w(`${n(u.division_candidates, 'division candidate')}, from size and position.`, 'Confirm each one by eye. It is not proof of mitosis.', 'Tracking, Summary');
    if (u.tracks > 1.5 * Math.max(u.nuclei_first_frame, u.nuclei_last_frame)) w('There are many more tracks than nuclei, so tracks are probably broken.', 'Raise the furthest move per frame, or check the outlines.', 'Tracking, Summary');
    if (ctx.synthetic) w('This is a synthetic time-lapse, drawn by code.', 'Do not report these numbers as data.', 'image details');
  }
  if (al) o(`Aligned ${al.what === 'time' ? 'the time points' : 'the channels'}. Largest shift ${f(al.largest)} px.`, 'Preprocess, history');
  if (co) { o(`${co.channel_a} and ${co.channel_b}: Pearson ${f(co.pearson)}, Manders M1 ${f(co.m1)} and M2 ${f(co.m2)}. After shuffling, Pearson is ${f(co.shuffled_mean)}.`, 'Channels, Colocalisation'); w('Overlap of signal is not binding.', 'Measure controls with one label each, and subtract the background.', 'Colocalisation'); }
  if (sp) { o(`Median distance to the nearest nucleus ${f(sp.median_nearest)} ${sp.unit}. Clark-Evans ratio ${f(sp.clark_evans)}.`, 'Spatial'); w('Nuclei cannot overlap, so a crowded field reads above 1 without any pattern.', 'Compare several fields and replicates.', 'Spatial'); }
  if (mo) {
    const u = mo.summary, l = mo.units.px ? 'µm' : 'px', D = `${l}²/${mo.units.dt ? 's' : 'frame'}`;
    o(`${n(u.localisations, 'position')} in ${u.frames} frames, linked into ${n(u.tracks, 'track')}. ${u.tracks_used} were long enough to measure.`, 'Molecules, Summary');
    o(`Diffusion coefficient ${f(u.diffusion_coefficient)} ${D}.${u.populations === 2 ? ` Two populations fit better than one: ${f(100 * u.slow_share)}% of jumps at ${f(u.slow_diffusion_coefficient)} and the rest at ${f(u.fast_diffusion_coefficient)} ${D}.` : ''}`, 'Molecules, Summary');
    for (const t of mo.warnings) w(t, 'Change the setting in Molecules and run it again.', 'Molecules');
    w('A spot is not proof of one molecule, and two populations are not proof of two states.', 'Use labelling and bleaching controls.', 'Molecules');
    if (ctx.synthetic) w('This is a simulated movie, drawn by code.', 'Do not report these numbers as data.', 'image details');
  }
  if (results.filter) o(`${results.filter.shown} of ${results.filter.of} rows match ${results.filter.text}.`, 'Segmentation table');
  if (results.save) o(`Saved ${results.save}.`, 'your downloads folder');
  return { observations, flags, notes: ['Status: Experimental. The numbers come from Studio\'s own tools. What they mean needs your controls and replicates.'] };
}
