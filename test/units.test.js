import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildActivity, fitText } from '../src/activity.js';
import { LoginRequiredError } from '../src/discord.js';
import { pickTrack } from '../src/jellyfin.js';
import { createPresence } from '../src/presence.js';

const options = { clientId: '1', activityName: 'Music', publicUrl: 'https://x/jf', keepAliveMs: 60_000, pausedMs: 30_000 };
const song = (over = {}) => ({
  id: 'a', title: 'Song', artists: ['A', 'B'], album: 'Album', year: 1999,
  image: { id: 'a', tag: 't' }, paused: false, positionMs: 10_000, durationMs: 180_000, ...over,
});
const session = (over = {}, item = {}) => ({
  UserName: 'Me', LastActivityDate: '2026-01-01', PlayState: { IsPaused: false, PositionTicks: 10_000_000 },
  NowPlayingItem: { Id: 'x', Name: 'N', Type: 'Audio', RunTimeTicks: 20_000_000 }, ...over,
  ...(Object.keys(item).length && { NowPlayingItem: { Id: 'x', Name: 'N', Type: 'Audio', ...item } }),
});

test('fitText keeps Discord limits, also with emoji', () => {
  assert.equal(fitText('A').length, 2);
  assert.equal(fitText('x'.repeat(128)).length, 128);
  assert.equal(fitText('x'.repeat(300)).length, 128);
  assert.ok(fitText('😀'.repeat(100)).length <= 128);
  assert.ok(fitText('😀'.repeat(100)).isWellFormed());
});

test('activity: playing and paused', () => {
  const playing = buildActivity(song(), 1000, options);
  assert.equal(playing.state, 'By A, B · Album · 1999');
  assert.deepEqual(playing.timestamps, { start: 1000, end: 181000 });
  assert.match(playing.assets.large_image, /^https:\/\/x\/jf\/Items\/a\/Images\/Primary\?/);
  const paused = buildActivity(song({ paused: true }), 1000, options);
  assert.equal(paused.timestamps, undefined);
  assert.equal(paused.assets.small_text, 'Paused');
  assert.ok(paused.assets.large_image);
  const bare = buildActivity(song({ artists: [], album: '', year: null, image: null }), 1000, options);
  assert.equal(bare.state, undefined);
  assert.equal(bare.assets, undefined);
});

test('pickTrack: own user, audio only, playing before paused, album art fallback', () => {
  assert.equal(pickTrack([session({ UserName: 'other' })], 'me'), null);
  assert.equal(pickTrack([session({}, { Type: 'Movie' })], 'me'), null);
  assert.equal(pickTrack([{ UserName: 'me' }, { Client: 'no user' }], 'me'), null);
  const paused = session({ PlayState: { IsPaused: true }, LastActivityDate: '2026-02-02' }, { Id: 'p' });
  assert.equal(pickTrack([paused, session()], 'me').id, 'x');
  assert.deepEqual(pickTrack([session({}, { AlbumId: 'al', AlbumPrimaryImageTag: 't' })], 'me').image, { id: 'al', tag: 't' });
  assert.equal(pickTrack([session()], 'me').positionMs, 1000);
});

function harness() {
  const h = { time: 1_000_000, playing: null, sent: [], cleared: 0, failWith: null, jellyfinError: null };
  h.presence = createPresence({
    jellyfin: { currentTrack: async () => { if (h.jellyfinError) throw h.jellyfinError; return h.playing; } },
    discord: {
      setActivity: async (a) => { if (h.failWith) throw h.failWith; h.sent.push(a); },
      clearActivity: async () => { if (h.failWith) throw h.failWith; h.cleared++; },
    },
    options, log: { info() {}, error() {} }, now: () => h.time,
  });
  h.step = async (ms) => { h.time += ms; await h.presence.tick(); };
  return h;
}

test('stale positions cause no updates; seek, pause, resume and next track do', async () => {
  const h = harness();
  h.playing = song();
  await h.step(0);
  assert.equal(h.sent.length, 1);
  for (let i = 0; i < 4; i++) await h.step(2000); // position not reported again yet
  h.playing = song({ positionMs: 20_000 });
  await h.step(2000);
  assert.equal(h.sent.length, 1);
  h.playing = song({ positionMs: 90_000 });
  await h.step(2000);
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[1].timestamps.start, h.time - 90_000);
  h.playing = song({ positionMs: 90_000, paused: true });
  await h.step(5000);
  assert.equal(h.sent.length, 3);
  h.playing = song({ positionMs: 90_000 });
  await h.step(20_000);
  assert.equal(h.sent[3].timestamps.start, h.time - 90_000);
  h.playing = song({ id: 'b', title: 'Next', positionMs: 0 });
  await h.step(5000);
  assert.equal(h.sent[4].details, 'Next');
  h.playing = null;
  await h.step(5000);
  await h.step(5000);
  assert.equal(h.cleared, 1);
});

test('keeps the session alive, skips fast changes but shows the last one', async () => {
  const h = harness();
  h.playing = song();
  await h.step(0);
  await h.step(59_000);
  assert.equal(h.sent.length, 1);
  await h.step(1000);
  assert.equal(h.sent.length, 2);
  h.playing = song({ id: 'b', title: 'Skip' });
  await h.step(1000);
  h.playing = song({ id: 'c', title: 'Final' });
  await h.step(1000);
  assert.equal(h.sent.length, 2);
  await h.step(2000);
  assert.equal(h.sent.at(-1).details, 'Final');
});

test('Discord errors back off and recover; missing login is retried', async () => {
  const h = harness();
  h.playing = song();
  h.failWith = Object.assign(new Error('slow down'), { retryAfterMs: 30_000 });
  await h.step(0);
  h.failWith = null;
  await h.step(29_000);
  assert.equal(h.sent.length, 0);
  await h.step(1000);
  assert.equal(h.sent.length, 1);
  h.failWith = new LoginRequiredError('login');
  h.playing = song({ id: 'b' });
  await h.step(5000);
  h.failWith = null;
  await h.step(5000);
  assert.equal(h.sent.length, 2);
});

test('short Jellyfin outage keeps the status, a long one clears it', async () => {
  const h = harness();
  h.playing = song();
  await h.step(0);
  h.jellyfinError = new Error('down');
  await h.step(5000);
  await h.step(20_000);
  assert.equal(h.cleared, 0);
  await h.step(11_000);
  assert.equal(h.cleared, 1);
});

test('a new song reported as paused at 0:00 counts as playing while it loads', async () => {
  const h = harness();
  h.playing = song({ paused: true, positionMs: 0 });
  await h.step(0);
  const start = h.time;
  assert.equal(h.sent[0].timestamps.start, start);
  for (let i = 0; i < 10; i++) await h.step(4000);
  h.playing = song({ positionMs: 39_000 }); // the player finally reports it, 1 s off
  await h.step(0);
  assert.ok(h.sent.every((a) => a.timestamps.start === start));
  h.playing = song({ paused: true, positionMs: 39_000 });
  await h.step(5000);
  assert.equal(h.sent.at(-1).timestamps, undefined);
});

test('a song left paused at 0:00 becomes paused after a minute; pausing a playing one shows at once', async () => {
  const h = harness();
  h.playing = song({ paused: true, positionMs: 0 });
  await h.step(0);
  await h.step(61_000);
  assert.equal(h.sent.at(-1).timestamps, undefined);
  h.playing = song({ id: 'b', positionMs: 0 });
  await h.step(5000);
  assert.ok(h.sent.at(-1).timestamps);
  h.playing = song({ id: 'b', positionMs: 1000, paused: true });
  await h.step(5000);
  assert.equal(h.sent.at(-1).timestamps, undefined);
});

test('a paused song is cleared after a while and comes back when it plays', async () => {
  const h = harness();
  h.playing = song();
  await h.step(0);
  h.playing = song({ paused: true });
  await h.step(5000);
  assert.equal(h.sent.at(-1).assets.small_text, 'Paused');
  await h.step(29_000);
  assert.equal(h.cleared, 0);
  h.playing = song({ id: 'b', paused: true }); // another idle player doesn't start the wait again
  await h.step(5000);
  assert.equal(h.cleared, 1);
  const { length } = h.sent;
  for (let i = 0; i < 5; i++) await h.step(60_000);
  assert.equal(h.sent.length, length);
  assert.equal(h.cleared, 1);
  h.playing = song();
  await h.step(5000);
  assert.equal(h.sent.length, length + 1);
  assert.ok(h.sent.at(-1).timestamps);
});

test('an idle player that only reports a paused song never shows it', async () => {
  const h = harness();
  h.playing = song({ paused: true, positionMs: 116_000 });
  for (let i = 0; i < 3; i++) await h.step(5000);
  h.playing = null;
  await h.step(5000);
  h.playing = song({ paused: true, positionMs: 116_000 });
  await h.step(5000);
  assert.equal(h.sent.length, 0);
});
