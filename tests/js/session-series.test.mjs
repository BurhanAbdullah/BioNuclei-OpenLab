// A session saved from one series of a LIF file must not replay onto another series of the same file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStack } from '../../docs/assets/studio/stack.js';
import { buildSession, parseSession, replaySession } from '../../docs/assets/studio/session.js';

const stack = (series) => makeStack({ width: 2, height: 2, dtype: 'uint8', planes: [new Uint8Array(4)],
  source: series == null ? { name: 'a.tif', sha256: 'abc', bytes: 10 } : { name: 'p.lif', sha256: 'abc', bytes: 10, seriesIndex: series, seriesName: `S${series}` } });

test('the series is recorded and checked', async () => {
  const s = parseSession(JSON.stringify(buildSession({ original: stack(2), current: stack(2) })));
  assert.equal(s.source.series, 2); assert.equal(s.source.series_name, 'S2');
  await assert.rejects(replaySession(stack(0), s), /saved from series 3 \("S2"\)/);
  const ok = await replaySession(stack(2), s); assert.equal(ok.versions.length, 1);
});

test('sessions of single-image files and older sessions are unaffected', async () => {
  const s = parseSession(JSON.stringify(buildSession({ original: stack(null), current: stack(null) })));
  assert.equal('series' in s.source, false);
  assert.equal((await replaySession(stack(null), s)).versions.length, 1);
  assert.equal((await replaySession(stack(1), s)).versions.length, 1); // an old session has no series to check
});
