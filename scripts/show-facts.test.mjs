import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeYfspGenres, isStalledSerial, keepExactPublishTime, latestEpisodeMs, publicShowFacts, rememberStatusChange, showGenres } from './show-facts.mjs';

const NOW = Date.parse('2026-12-22T00:00:00Z');

test('genre codes decode by their last two numbers and unknown codes are dropped', () => {
  assert.equal(decodeYfspGenres('0,1,4,152|0,1,4,133|0,1,4,146'), '剧情·喜剧·爱情');
  assert.equal(decodeYfspGenres('0,1,5,40'), '');
  assert.equal(decodeYfspGenres('0,1,5,40|0,1,5,39'), '真人秀');
  assert.equal(decodeYfspGenres('剧情·喜剧'), '剧情·喜剧');
  assert.equal(decodeYfspGenres(undefined), '');
});

test('published genres combine the first tag with the full list and hide uninformative ones', () => {
  assert.deepEqual(showGenres({ contentType: '剧情', cidMapper: '剧情·喜剧·爱情' }), ['剧情', '喜剧', '爱情']);
  assert.deepEqual(showGenres({ contentType: '', cidMapper: '0,1,5,39' }), ['真人秀']);
  assert.deepEqual(showGenres({ contentType: '韩剧', cidMapper: '爱情' }), ['爱情']);
  assert.deepEqual(showGenres({ contentType: '其它' }), ['其它'], 'the only label is kept');
});

test('the latest episode date ignores placeholders and TMDB premiere dates', () => {
  assert.equal(latestEpisodeMs({ updateStatus: '更新到20261024(陪看第1期)' }, NOW), Date.parse('2026-10-24'));
  assert.equal(latestEpisodeMs({ updateStatus: '08', publishTime: '2026-01-01T00:00:00' }, NOW), NaN);
  assert.equal(latestEpisodeMs({ updateStatus: '更新到04', publishTime: '2026-10-06' }, NOW), NaN);
  assert.equal(latestEpisodeMs({ updateStatus: '更新到12', publishTime: '2026-08-18T14:45:00Z', statusChangedAt: '2026-12-01T00:00:00Z' }, NOW), Date.parse('2026-12-01T00:00:00Z'));
});

test('a serial stalls only on dated evidence older than thirty days', () => {
  const serial = { isSerial: true, updateStatus: '更新到12', publishTime: '2026-08-18T14:45:00Z', lastLiveAt: '2026-12-21T00:00:00Z' };
  assert.equal(isStalledSerial(serial, NOW), true);
  assert.equal(isStalledSerial({ ...serial, publishTime: '2026-12-01T14:45:00Z' }, NOW), false);
  assert.equal(isStalledSerial({ ...serial, publishTime: '2026-01-01T00:00:00' }, NOW), false, 'no evidence is not evidence of a stop');
  assert.equal(isStalledSerial({ ...serial, lastLiveAt: '2026-09-10T00:00:00Z' }, NOW), false, 'an unobserved source is not a silent one');
  assert.equal(isStalledSerial({ ...serial, broadcast: { status: 'airing', checkedOn: '2026-12-15' } }, NOW), false);
  assert.equal(isStalledSerial({ ...serial, broadcast: { status: 'airing', checkedOn: '2026-08-01' } }, NOW), true, 'an old check expires');
  assert.equal(isStalledSerial({ ...serial, isComplete: true }, NOW), false);
});

test('progress changes are noticed across the two status notations', () => {
  const same = rememberStatusChange({ updateStatus: '06' }, { updateStatus: '更新到06' }, NOW);
  assert.equal(same.statusChangedAt, undefined);
  assert.equal(rememberStatusChange({ updateStatus: '20261220' }, { updateStatus: '更新到20261220(加更版)' }, NOW).statusChangedAt, undefined);
  assert.equal(rememberStatusChange({ updateStatus: '07' }, { updateStatus: '更新到06' }, NOW).statusChangedAt, '2026-12-22T00:00:00.000Z');
  assert.equal(rememberStatusChange({ updateStatus: '01' }, undefined, NOW).statusChangedAt, undefined);
});

test('a placeholder date gives way only to a known date of the same or a later year', () => {
  assert.equal(keepExactPublishTime('2026-01-01T00:00:00', '2026-08-18T14:45:00Z'), '2026-08-18T14:45:00Z');
  assert.equal(keepExactPublishTime('2026-01-01T00:00:00', '2025-08-18T14:45:00Z'), '2026-01-01T00:00:00');
  assert.equal(keepExactPublishTime('2026-12-18T14:45:00Z', '2026-08-18T14:45:00Z'), '2026-12-18T14:45:00Z');
});

test('public facts drop the guessed ongoing state of an unobserved variety seed but keep progress confirmed by TMDB', () => {
  const seed = { seedId: 'seed_var', mediaType: '综艺', contentType: '真人秀', isSerial: true };
  assert.equal(publicShowFacts(seed, NOW).isSerial, false);
  const confirmed = publicShowFacts({ ...seed, updateStatus: '20集全', totalEpisodes: 20, isComplete: true, isSerial: false }, NOW);
  assert.deepEqual([confirmed.updateStatus, confirmed.totalEpisodes, confirmed.isComplete], ['20集全', 20, true]);
  assert.equal(publicShowFacts({ ...seed, scrapedAt: '2026-12-21T00:00:00Z' }, NOW).isSerial, true);
});
