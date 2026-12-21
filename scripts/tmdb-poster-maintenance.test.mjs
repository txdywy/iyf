import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPosterGallery, getPosterAuditTarget, isPosterAuditDue, notePosterAuditFailure, posterCoverQuality, getPosterRecoveryProbe, summarizePublishedPosterCoverage } from './tmdb-poster-maintenance.mjs';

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

test('a low cached measurement does not authorize promotion from a later gallery where the URL is omitted or unmeasured', () => {
  const entry = series();
  const target = getPosterAuditTarget(entry, { mediaType: '电视剧' });
  applyPosterGallery(entry, target, { id: 123, posters: [low] }, { now });
  const later = now + 3 * 86_400_000;
  for (const posters of [[hd], [{ file_path: '/current.jpg' }, hd]]) {
    assert.equal(getPosterRecoveryProbe(entry, target, { id: 123, posters }, {}), current);
    assert.ok(applyPosterGallery(entry, target, { id: 123, posters }, { now: later }));
    assert.equal(entry.url, current);
    assert.equal(posterCoverQuality(entry), 'low');
  }
  assert.equal(getPosterRecoveryProbe(entry, target, { id: 124, posters: [hd] }, {}), '');
  assert.equal(getPosterRecoveryProbe(entry, target, { id: 123, posters: [{ file_path: '/unmeasured.jpg' }] }, {}), '');
  assert.ok(applyPosterGallery(entry, target, { id: 123, posters: [hd] }, {
    now: later, missingOriginalUrl: 'https://image.tmdb.org/t/p/original/other.jpg',
  }));
  assert.equal(entry.url, current);
});

test('a confirmed broken original can recover with a measured same-entity portrait, even if it is low', () => {
  const entry = series();
  const target = getPosterAuditTarget(entry, { mediaType: '电视剧' });
  applyPosterGallery(entry, target, { id: 123, posters: [{ ...hd, file_path: '/current.jpg' }] }, { now });
  const replacement = { file_path: '/working.jpg', width: 600, height: 900 };
  assert.ok(applyPosterGallery(entry, target, { id: 123, posters: [replacement] }, { now, missingOriginalUrl: current }));
  assert.match(entry.url, /working/);
  assert.equal(posterCoverQuality(entry), 'low');
});

test('public cover metrics separate origin, measured native quality, missing dimensions and backup source', () => {
  const show = coverQuality => ({ coverImg: current, coverQuality });
  assert.deepEqual(summarizePublishedPosterCoverage([
    show('hd'), show('low'), show('unknown'), show(), { coverImg: 'https://static.kubb.tv/a.jpg', coverQuality: 'hd' },
  ]), { total: 5, tmdb: 4, hd: 1, low: 1, unknown: 2, fallback: 1 });
});

test('an HD poster in a foreign script gives way to a readable HD poster, and older HD records are rechecked once', () => {
  const entry = series();
  const target = getPosterAuditTarget(entry, { mediaType: '电视剧' });
  const pt = { file_path: '/current.jpg', width: 2000, height: 3000, iso_639_1: 'pt' };
  const en = { file_path: '/readable.jpg', width: 1024, height: 1536, iso_639_1: 'en' };
  // A record written before lettering was compared: HD, no lang, not yet due by date.
  entry.posterInspection = { version: 1, url: current, width: 2000, height: 3000, nextAt: now + 90 * 86_400_000 };
  assert.equal(posterCoverQuality(entry), 'hd');
  assert.ok(isPosterAuditDue(entry, now), 'one language check for legacy HD records');
  notePosterAuditFailure(entry, now);
  assert.equal(isPosterAuditDue(entry, now), false, 'a failed check keeps its backoff');
  assert.ok(applyPosterGallery(entry, target, { id: 123, posters: [pt, en] }, { now }));
  assert.match(entry.url, /readable/);
  assert.equal(entry.posterInspection.lang, 'en');
  assert.equal(isPosterAuditDue(entry, now), false);

  const kept = series();
  const zhLow = { file_path: '/zh-low.jpg', width: 800, height: 1200, iso_639_1: 'zh' };
  assert.ok(applyPosterGallery(kept, target, { id: 123, posters: [pt, zhLow] }, { now }));
  assert.equal(kept.url, current, 'never trade HD for a low readable poster');
  assert.equal(kept.posterInspection.lang, 'pt');
  assert.equal(isPosterAuditDue(kept, now + 86_400_000), false, 'checked records wait for their normal date');

  const unlisted = series();
  unlisted.posterInspection = { version: 1, url: current, width: 2000, height: 3000, nextAt: now + 90 * 86_400_000 };
  assert.ok(applyPosterGallery(unlisted, target, { id: 123, posters: [zhLow] }, { now }));
  assert.equal(unlisted.posterInspection.lang, '', 'a gallery without the current file still counts as checked');
  assert.equal(isPosterAuditDue(unlisted, now + 86_400_000), false);
});
