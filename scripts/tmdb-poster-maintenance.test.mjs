import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPosterGallery, getPosterAuditTarget, isPosterAuditDue, notePosterAuditFailure, posterCoverQuality } from './tmdb-poster-maintenance.mjs';

const current = 'https://image.tmdb.org/t/p/original/current.jpg';
const now = Date.parse('2026-12-04T08:30:00Z');
const low = { file_path: '/current.jpg', width: 500, height: 750, iso_639_1: 'zh' };
const hd = { file_path: '/real-hd.jpg', width: 1600, height: 2400, iso_639_1: 'ko' };
const series = () => ({ tmdbUrl: 'https://www.themoviedb.org/tv/123', tmdbId: 123, url: current });

test('a season can only use its own gallery and cannot accept another season payload', () => {
  const entry = { ...series(), tmdbUrl: 'https://www.themoviedb.org/tv/123/season/2', tmdbSeasonNumber: 2, tmdbSeasonId: 456 };
  const target = getPosterAuditTarget(entry, { mediaType: '综艺', seasonNumber: 2 });
  assert.deepEqual(target, { path: 'tv/123/season/2/images', expectedId: 456 });
  for (const bad of [series(), { ...entry, tmdbId: 999 }, { ...entry, tmdbSeasonNumber: 1 }, { ...entry, tmdbUrl: 'https://wrong.test/tv/123/season/2' }]) {
    assert.equal(getPosterAuditTarget(bad, { mediaType: '综艺', seasonNumber: 2 }), null);
  }
  assert.equal(applyPosterGallery(entry, target, { id: 123, posters: [low, hd] }, { now }), false);
  assert.equal(entry.url, current);
  assert.ok(applyPosterGallery(entry, target, { id: 456, posters: [low, hd] }, { now }));
  assert.match(entry.url, /real-hd/);
});

test('an original URL is unknown until measured, then low is revisited and upgraded without downgrading', () => {
  const entry = series();
  const target = getPosterAuditTarget(entry, { mediaType: '电视剧' });
  assert.ok(isPosterAuditDue(entry, now));
  assert.equal(posterCoverQuality(entry), 'unknown');
  assert.ok(applyPosterGallery(entry, target, { id: 123, posters: [low] }, { now }));
  assert.equal(posterCoverQuality(entry), 'low');
  assert.equal(entry.url, current);
  const due = now + 3 * 86_400_000;
  assert.equal(isPosterAuditDue(entry, due - 1), false);
  assert.ok(isPosterAuditDue(entry, due));
  assert.ok(applyPosterGallery(entry, target, { id: 123, posters: [low, hd], backdrops: [{ file_path: '/landscape.jpg', width: 3840, height: 2160 }] }, { now: due }));
  assert.equal(posterCoverQuality(entry), 'hd');
  assert.match(entry.url, /real-hd/);
  notePosterAuditFailure(entry, due);
  assert.equal(posterCoverQuality(entry), 'hd');
  assert.equal(isPosterAuditDue(entry, due), false);
  assert.ok(applyPosterGallery(entry, target, { id: 123, posters: [low] }, { now: due }));
  assert.equal(posterCoverQuality(entry), 'hd');
  assert.match(entry.url, /real-hd/);
});
