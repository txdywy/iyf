import assert from 'node:assert/strict';
import test from 'node:test';
import { applyVerifiedKoreanDrama, buildKoreanHotList, koreanPlayIdentity, loadKoreanDramaEvidence, updateKoreanPlayObservations } from './korean-drama-sources.mjs';

test('same-week Netflix evidence appears once when the complete feed replaces a pinned chart', () => {
  const evidence = loadKoreanDramaEvidence();
  const weekEnd = '2026-11-01';
  const show = { id: 'series', title: '百日谎言', year: 2026, tmdbUrl: 'https://www.themoviedb.org/tv/293607' };
  evidence.charts.push({ source: 'netflix-global', weekEnd, ranks: { '100-days': 9 }, url: 'https://www.netflix.com/tudum/top10/' });
  const rows = Array.from({ length: 10 }, (_, index) => ({ rank: index + 1, season: 1, title: index ? `Fixture ${index}` : '100 Days of Deception' }));
  const hot = buildKoreanHotList([show], evidence, { netflix: { weekEnd, rows } }, '2026-11-02T00:00:00Z');
  const chart = hot.shows.find(item => item.id === show.id).hotEvidence;
  assert.equal(chart.length, 4);
  assert.equal(chart.find(item => item.source.includes('全球')).rank, 1);
});

test('a reused play ID resets the cumulative baseline when its season changes', () => {
  const id = 'fixture';
  const first = { id, identity: koreanPlayIdentity({ title: '节目第1季', year: 2026 }), count: 5000, at: '2026-11-01T00:00:00Z' };
  const second = { id, identity: koreanPlayIdentity({ title: '节目第2季', year: 2026 }), count: 17000, at: '2026-11-02T00:00:00Z' };
  const prior = updateKoreanPlayObservations({}, [first], Date.parse(first.at));
  const current = updateKoreanPlayObservations(prior, [second], Date.parse(second.at));
  assert.deepEqual(current[id], [{ at: second.at, count: second.count, identity: second.identity }]);
});

test('weekly charts show paired observations for a current Kubb playback link', () => {
  const evidence = loadKoreanDramaEvidence();
  const show = { id: 'series', title: '百日谎言', year: 2026, tmdbUrl: 'https://www.themoviedb.org/tv/293607',
    yfspUrl: 'https://www.kubb.tv/play/series?from=fixture' };
  const from = '2026-11-01T00:00:00Z';
  const to = '2026-11-02T00:00:00Z';
  const identity = koreanPlayIdentity(show);
  const signals = { plays: { series: [{ at: from, count: 10, identity }, { at: to, count: 40, identity }] } };
  const chart = buildKoreanHotList([show], evidence, signals, to);
  assert.deepEqual(chart.shows.find(item => item.id === show.id).recentPlays, { count: 30, from, to });
});

test('an observation timestamp stored as an array is neither retained nor published as chart metadata', () => {
  const evidence = loadKoreanDramaEvidence();
  const show = { id: 'series', title: '百日谎言', year: 2026, tmdbUrl: 'https://www.themoviedb.org/tv/293607',
    yfspUrl: 'https://www.kubb.tv/play/series' };
  const from = '2026-11-01T00:00:00Z';
  const to = '2026-11-02T00:00:00Z';
  const identity = koreanPlayIdentity(show);
  const plays = { series: [{ at: [from], count: 10, identity }, { at: to, count: 40, identity }] };
  const chart = buildKoreanHotList([show], evidence, { plays }, to);
  assert.equal(chart.shows.find(item => item.id === show.id).recentPlays, undefined);
  assert.deepEqual(updateKoreanPlayObservations(plays, [{ id: show.id, identity, count: 5, at: [to] }], Date.parse(to)), {});
});

test('Final Table keeps chart aliases and old watchlist keys in the regular catalogue after leaving the chart', () => {
  const evidence = loadKoreanDramaEvidence();
  evidence.charts = evidence.charts.map(chart => {
    const { 'final-table': removed, ...ranks } = chart.ranks;
    return { ...chart, ranks };
  });
  const row = { id: 'zdCuQmsq2YC', title: '最后一桌', year: 2026, publicId: 'tmdb_tv_316702',
    tmdbUrl: 'https://www.themoviedb.org/tv/316702', yfspUrl: 'https://www.kubb.tv/play/zdCuQmsq2YC' };
  const catalog = applyVerifiedKoreanDrama(row, evidence, {});
  assert.equal(catalog.publicId, row.publicId);
  assert.ok(catalog.titleAliases.includes('Final Table'));
  assert.ok(catalog.titleAliases.includes('最后的餐桌'));
  assert.ok(catalog.legacyIds.includes('hot:final-table'));
  assert.ok(catalog.legacyMarkKeys.includes('Final Table|2026'));
  const chart = buildKoreanHotList([catalog], evidence, {}, '2026-11-20T00:00:00Z');
  assert.ok(!chart.shows.some(show => show.id === row.id));
  const other = { ...row, tmdbUrl: 'https://www.themoviedb.org/tv/42' };
  assert.equal(applyVerifiedKoreanDrama(other, evidence, {}).legacyIds, undefined);
});

test('Signal Part 2 aliases and airing data apply only to the verified Korean season', () => {
  const evidence = loadKoreanDramaEvidence();
  const original = { title: '第二个信号', year: 2026, regional: '韩国', mediaType: '电视剧', doubanId: '34607563' };
  const enriched = applyVerifiedKoreanDrama(original, evidence, {});
  assert.ok(enriched.titleAliases.includes('信号2'));
  assert.equal(enriched.broadcast.premiereDate, '2026-12-07');
  for (const other of [{ title: '信号', year: 2016 }, { title: 'The Second Signal', year: 2020, mediaType: '电影' },
    { doubanId: '1234' }, { tmdbUrl: 'https://www.themoviedb.org/tv/64840/season/1' }, { regional: '泰国' }]) {
    const candidate = { ...original, ...other };
    assert.equal(applyVerifiedKoreanDrama(candidate, evidence, {}), candidate);
  }
});

test('a newer complete chart without mapped titles does not fall back to last month', () => {
  const evidence = loadKoreanDramaEvidence();
  const show = { id: 'test', title: '百日谎言', year: 2026, tmdbId: 293607 };
  const rows = Array.from({length: 10}, (_, i) => ({ title: `Unmapped ${i + 1}`, season: 1, rank: i + 1 }));
  const hot = buildKoreanHotList([show], evidence, {
    netflix: { weekEnd: '2026-12-13', rows },
  }, '2026-12-14T00:00:00Z');
  assert.equal(hot.weekEnd, '2026-12-13');
  assert.deepEqual(hot.shows, []);
});

test('subtitle-only Korean variety sequel is scoped to its verified season', () => {
  const evidence = loadKoreanDramaEvidence();
  const show = { title: '魔鬼的计谋：死亡重启', year: 2026, regional: '韩国', mediaType: '综艺', doubanId: '37662385' };
  assert.equal(applyVerifiedKoreanDrama(show, evidence, {}).broadcast.premiereDate, '2026-11-10');
  for (const diff of [{ mediaType: '电视剧' }, { title: '魔鬼的计谋：死亡密室' }, { doubanId: '99' },
    { tmdbSeasonNumber: 2 }, { tmdbUrl: 'https://www.themoviedb.org/tv/11/season/3' }]) {
    const other = { ...show, ...diff };
    assert.equal(applyVerifiedKoreanDrama(other, evidence, {}), other);
  }
});
