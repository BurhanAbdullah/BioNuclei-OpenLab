// Channels by dye: find the dye in a file name (DAPI, FITC, TRITC, Cy5, DIC and others), group the
// files of one field into one multi-channel image in wavelength order, and name or recolour channels.
// Names only: the pixels are never changed here.

import { derive, StudioError, sha256 } from './stack.js?v=d332d25910';
import { record } from './history.js?v=e0836bd16c';
import { mergeChannels } from './ops.js?v=f2ec1e681d';

// Colours as ImageJ shows them by default. Order is the usual emission order; transmitted light last.
export const BANDS = {
  blue: { order: 1, color: '#0000ff', kind: 'fluorescence' },
  green: { order: 2, color: '#00ff00', kind: 'fluorescence' },
  red: { order: 3, color: '#ff0000', kind: 'fluorescence' },
  farred: { order: 4, color: '#ff00ff', kind: 'fluorescence' },
  transmitted: { order: 5, color: '#ffffff', kind: 'transmitted' },
};

// Whole words in a file name (case ignored). Each maps to the name shown and its band.
const WORDS = {
  dapi: ['DAPI', 'blue'], hoechst: ['Hoechst', 'blue'], h33342: ['Hoechst', 'blue'], bfp: ['BFP', 'blue'], af405: ['AF405', 'blue'],
  fitc: ['FITC', 'green'], gfp: ['GFP', 'green'], egfp: ['GFP', 'green'], af488: ['AF488', 'green'], alexa488: ['AF488', 'green'], yfp: ['YFP', 'green'],
  tritc: ['TRITC', 'red'], cy3: ['Cy3', 'red'], rfp: ['RFP', 'red'], mcherry: ['mCherry', 'red'], af555: ['AF555', 'red'], af568: ['AF568', 'red'],
  af594: ['AF594', 'red'], alexa555: ['AF555', 'red'], alexa568: ['AF568', 'red'], alexa594: ['AF594', 'red'], texasred: ['Texas Red', 'red'],
  cy5: ['Cy5', 'farred'], af647: ['AF647', 'farred'], alexa647: ['AF647', 'farred'], draq5: ['DRAQ5', 'farred'],
  dic: ['DIC', 'transmitted'], bf: ['Bright-field', 'transmitted'], brightfield: ['Bright-field', 'transmitted'],
  phasecontrast: ['Phase contrast', 'transmitted'], transmitted: ['Transmitted', 'transmitted'],
  // Not "phase", "trans" or "tl": in file names they often mean something else (an experiment phase, transfected).
};
// Laser lines written as a bare number ("_488_" or "_488nm").
const LINES = { 405: ['405 nm', 'blue'], 488: ['488 nm', 'green'], 561: ['561 nm', 'red'], 640: ['640 nm', 'farred'], 647: ['647 nm', 'farred'] };

export const STANDARD_FOUR = ['DAPI', 'FITC', 'TRITC', 'Cy5'];

function bandInfo(name, band) { return { name, band, ...BANDS[band] }; }

// The dye named by a token, or null. MetaMorph and similar writers prefix the wavelength index ("w1DAPI", "c2FITC").
function tokenDye(token) {
  const t = token.toLowerCase().replace(/^(?:w|c|ch)\d+(?=[a-z])/, '');
  if (WORDS[t]) return bandInfo(...WORDS[t]);
  const m = /^(\d{3})(?:nm)?$/.exec(t);
  return m && LINES[m[1]] ? bandInfo(...LINES[m[1]]) : null;
}

// Find the one dye in a file name. Returns { dye, stem } where stem is the name with the dye removed
// (the key that groups a field's files), or null when there is no dye or more than one.
export function detectDye(fileName) {
  const slash = fileName.lastIndexOf('/');
  const dir = fileName.slice(0, slash + 1), base = fileName.slice(slash + 1).replace(/\.(ome\.)?tiff?$|\.(nd2|czi|lif)$/i, '');
  const hits = [];
  for (const m of base.matchAll(/[A-Za-z0-9]+/g)) {
    let dye = tokenDye(m[0]), end = m.index + m[0].length;
    if (!dye) {
      // Two-word names: "bright field", "Texas Red", "phase contrast".
      const next = /^[^A-Za-z0-9]+([A-Za-z0-9]+)/.exec(base.slice(end));
      const pair = next && (m[0] + next[1]).toLowerCase();
      if (pair === 'brightfield' || pair === 'texasred' || pair === 'phasecontrast') { dye = bandInfo(...WORDS[pair]); end += next[0].length; }
    }
    if (dye) hits.push({ dye, start: m.index, end });
  }
  const names = new Set(hits.map(h => h.dye.name));
  if (names.size !== 1) return null;
  const h = hits[0];
  const stem = (base.slice(0, h.start) + '\u0000' + base.slice(h.end)).replace(/[\s_.-]*\u0000[\s_.-]*/, '_').replace(/^_|_$/g, '');
  return { dye: h.dye, stem: dir + stem };
}

// Group file names into fields. Returns { fields: [{ key, members: [{ index, name, dye }] }], singles: [index],
// incomplete: [{ index, key, dye }], problems: [text] }. Members are in wavelength order. A field with two
// files of one dye is not merged. When other fields have several channel files, a field with only one
// (field03_FITC.tif alone) is incomplete, not an image of its own: measured alone, its one channel
// would be taken for the nuclear stain.
export function groupChannelFiles(names) {
  const byKey = new Map(), singles = [], problems = [];
  names.forEach((name, index) => {
    const d = detectDye(name);
    if (!d) { singles.push(index); return; }
    if (!byKey.has(d.stem)) byKey.set(d.stem, []);
    byKey.get(d.stem).push({ index, name, dye: d.dye });
  });
  const fields = [], lone = [];
  for (const [key, members] of byKey) {
    const seen = new Map();
    const dup = members.find(m => { const had = seen.has(m.dye.name); seen.set(m.dye.name, true); return had; });
    if (dup) { problems.push(`${key}: two files are named ${dup.dye.name}; they were not combined.`); members.forEach(m => singles.push(m.index)); continue; }
    if (members.length === 1) { lone.push({ index: members[0].index, key, dye: members[0].dye }); continue; }
    members.sort((a, b) => a.dye.order - b.dye.order || a.name.localeCompare(b.name));
    fields.push({ key, members });
  }
  const incomplete = [];
  if (fields.length) {
    const common = commonChannels(fields).join(', ');
    for (const l of lone) { incomplete.push(l); problems.push(`${l.key} has only ${l.dye.name}, but most fields have ${common}.`); }
  } else lone.forEach(l => singles.push(l.index));
  singles.sort((a, b) => a - b);
  // Fields must hold the same channels, in the same order, or channel numbers would mean different dyes.
  if (fields.length > 1) {
    const sig = f => f.members.map(m => m.dye.name).join(', ');
    const counts = new Map(); fields.forEach(f => counts.set(sig(f), (counts.get(sig(f)) || 0) + 1));
    if (counts.size > 1) {
      const common = [...counts].sort((a, b) => b[1] - a[1])[0][0];
      for (const f of fields) if (sig(f) !== common) problems.push(`${f.key} has ${sig(f)}, but most fields have ${common}.`);
    }
  }
  return { fields, singles, incomplete, problems };
}

// The channel set most fields share, so a batch can refuse fields that differ.
export function commonChannels(fields) {
  const counts = new Map();
  for (const f of fields) { const s = f.members.map(m => m.dye.name).join('|'); counts.set(s, (counts.get(s) || 0) + 1); }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0].split('|') : [];
}

// Merge one field's stacks (already read, in members order) into one image named and coloured by dye.
// The result is a new starting image: its source lists every file, and its digest covers all of them,
// so a saved session reopens only on the same set of files.
export async function mergeField(stacks, members, name = null) {
  if (stacks.length !== members.length) throw new StudioError('Each channel file must be read before merging.');
  const named = stacks.map((s, i) => s.sizeC === 1
    ? derive(s, { channels: [{ name: members[i].dye.name, color: members[i].dye.color }] })
    : s);
  const merged = await mergeChannels(named);
  const files = members.map((m, i) => ({ name: m.name, sha256: stacks[i].source?.sha256 || null, bytes: stacks[i].source?.bytes || 0 }));
  const digest = await sha256(new TextEncoder().encode(files.map(f => `${f.sha256}  ${f.name.slice(f.name.lastIndexOf('/') + 1)}`).join('\n')));
  const source = { ...(stacks[0].source || {}), name: name || stacks[0].source?.name || 'channels', bytes: files.reduce((n, f) => n + f.bytes, 0), sha256: digest, files };
  const short = files.map(f => f.name.slice(f.name.lastIndexOf('/') + 1));
  return derive(merged, { source, notes: [...(merged.notes || []), `Channels combined from ${short.join(', ')}.`] });
}

// Rename or recolour channels. Recorded in the history, with the pixels unchanged.
export async function renameChannels(stack, changes) {
  if (!Array.isArray(changes) || changes.length !== stack.sizeC) throw new StudioError(`Give a name for each of the ${stack.sizeC} channels.`);
  const channels = stack.channels.map((ch, i) => {
    const name = String(changes[i]?.name ?? ch.name).trim().slice(0, 60);
    if (!name) throw new StudioError(`Channel ${i + 1} needs a name.`);
    const color = /^#[0-9a-f]{6}$/i.test(changes[i]?.color || '') ? changes[i].color : ch.color;
    return { name, color };
  });
  if (new Set(channels.map(c => c.name.toLowerCase())).size !== channels.length) throw new StudioError('Two channels have the same name.', 'Give each channel its own name.');
  return record(stack, derive(stack, { channels }), 'rename_channels', { names: channels.map(c => c.name), colors: channels.map(c => c.color) });
}

// Names and colours for the usual four-colour set, for files that only say "Channel 1" to "Channel 4".
export function standardFour(stack) {
  if (stack.sizeC !== 4) throw new StudioError('The DAPI, FITC, TRITC, Cy5 names need an image with exactly four channels.', `This image has ${stack.sizeC}.`);
  return STANDARD_FOUR.map(n => { const d = tokenDye(n); return { name: d.name, color: d.color }; });
}

// Dye of a channel name typed or read from metadata, for the colour and kind (fluorescence or transmitted).
export function dyeOfName(name) {
  for (const m of String(name).matchAll(/[A-Za-z0-9]+/g)) { const d = tokenDye(m[0]); if (d) return d; }
  return /bright\W*field/i.test(name) ? bandInfo('Bright-field', 'transmitted') : null;
}
