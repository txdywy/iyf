import assert from 'node:assert/strict';
import test from 'node:test';
import { applyVerifiedKoreanDrama, buildKoreanHotList, koreanPlayIdentity, loadKoreanDramaEvidence, netflixTmdbCandidates, resolveNetflixTmdbIds, updateKoreanPlayObservations } from './korean-drama-sources.mjs';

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

const netflixWeek = '2026-12-13';
const netflixRows = (overrides = {}) => Array.from({ length: 10 }, (_, index) => ({
  rank: index + 1, season: 1, title: `Fixture ${index + 1}`, ...(overrides[index + 1] || {}),
}));
const koreanCard = (id, tmdbId, extra = {}) => ({ id, title: `剧${id}`, year: 2026, regional: '韩国', mediaType: '电视剧',
  tmdbId, tmdbUrl: `https://www.themoviedb.org/tv/${tmdbId}`, ...extra });
const noEvidence = () => ({ titles: {}, charts: [] });

test('TMDB search keeps only same-name Korean series that had premiered by the chart week', () => {
  const results = [
    { id: 1, name: 'Tantara', original_name: '탄타라', original_language: 'ko', origin_country: ['KR'], first_air_date: '2026-12-05' },
    { id: 2, name: 'Tantara', original_name: 'タンタラ', original_language: 'ja', origin_country: ['JP'], first_air_date: '2027-01-01' },
    { id: 3, name: 'Tantara Returns', original_language: 'ko', origin_country: ['KR'], first_air_date: '2026-01-01' },
    { id: 4, name: 'TANTARA!', original_language: 'ko', origin_country: ['KR'], first_air_date: '2027-01-01' },
    { id: 5, name: 'Something else', original_name: 'tantara', original_language: 'ko', first_air_date: '2025-05-01' },
    { id: 7, name: 'Tantara', original_language: 'ko', origin_country: ['KR'], first_air_date: '2016-05-01' },
    { id: 6, name: 'Tantara', original_language: 'ko', origin_country: ['KR'] },
    { id: 1, name: 'Tantara', original_language: 'ko', first_air_date: '2026-12-05' },
  ];
  assert.deepEqual(netflixTmdbCandidates({ title: 'Tantara', season: 1 }, { results }, netflixWeek), [1, 5]);
  assert.deepEqual(netflixTmdbCandidates({ title: 'Tantara', season: 1 }, null, netflixWeek), []);
  // 同名的日本翻拍版已开播时无法判断 Netflix 指的是哪一部，老韩剧不能借它上榜。
  const remake = [
    { id: 64840, name: 'Signal', original_language: 'ko', origin_country: ['KR'], first_air_date: '2016-01-22' },
    { id: 77000, name: 'Signal', original_language: 'ja', origin_country: ['JP'], first_air_date: '2018-04-10' },
  ];
  assert.deepEqual(netflixTmdbCandidates({ title: 'Signal', season: 2 }, { results: remake }, netflixWeek), []);
  assert.deepEqual(netflixTmdbCandidates({ title: 'Signal', season: 2 }, { results: remake.slice(0, 1) }, netflixWeek), [64840]);
  assert.deepEqual(netflixTmdbCandidates({ title: 'Signal', season: 1 }, { results: remake.slice(0, 1) }, netflixWeek), []);
  assert.deepEqual(netflixTmdbCandidates({ title: 'Signal', season: null }, { results: remake.slice(0, 1) }, netflixWeek), []);
  // 刚开播的韩剧不会因为一部二十多年前的外国同名剧而漏掉；两年内开播的外国同名剧仍算有歧义。
  const day = offset => new Date(Date.parse(netflixWeek) + offset * 86_400_000).toISOString().slice(0, 10);
  const korean = { id: 302987, name: 'Gift', original_language: 'ko', origin_country: ['KR'], first_air_date: day(-8) };
  const foreign = first_air_date => ({ id: 9, name: 'Gift', original_language: 'ja', origin_country: ['JP'], first_air_date });
  assert.deepEqual(netflixTmdbCandidates({ title: 'Gift', season: 1 }, { results: [foreign('1997-04-16'), korean] }, netflixWeek), [302987]);
  assert.deepEqual(netflixTmdbCandidates({ title: 'Gift', season: 1 }, { results: [korean, foreign(day(-300))] }, netflixWeek), []);
  assert.deepEqual(netflixTmdbCandidates({ title: 'Gift', season: null }, { results: [foreign('1997-04-16'), korean] }, netflixWeek), []);
  assert.deepEqual(netflixTmdbCandidates({ title: 'Gift', season: 1 }, { results: [foreign('1997-04-16'), { ...korean, first_air_date: day(-400) }] }, netflixWeek), []);
  assert.throws(() => netflixTmdbCandidates({ title: 'Tantara', season: 1 }, { results: 'bad' }, netflixWeek));
});

test('Netflix rows reuse same-week TMDB results, retry failed searches and stop at the search limit', async () => {
  const searched = [];
  const search = async title => {
    searched.push(title);
    if (title === 'Fixture 2') throw new Error('timeout');
    return { results: title === 'Fixture 3' ? [{ id: 33, name: title, original_language: 'ko', first_air_date: '2026-01-01' }] : [] };
  };
  const previous = { weekEnd: netflixWeek, rows: netflixRows({ 1: { tmdbIds: [11] } }) };
  const fresh = { weekEnd: netflixWeek, rows: netflixRows() };
  const first = await resolveNetflixTmdbIds(fresh, previous, search, { limit: 3, log() {} });
  assert.deepEqual(searched, ['Fixture 2', 'Fixture 3', 'Fixture 4']);
  assert.deepEqual(first.rows.map(row => row.tmdbIds), [[11], undefined, [33], [], ...Array(6).fill(undefined)]);
  assert.equal(fresh.rows[0].tmdbIds, undefined);

  searched.length = 0;
  const second = await resolveNetflixTmdbIds(first, first, search, { limit: 10, log() {} });
  assert.deepEqual(searched, ['Fixture 2', 'Fixture 5', 'Fixture 6', 'Fixture 7', 'Fixture 8', 'Fixture 9', 'Fixture 10']);
  assert.deepEqual(second.rows[2].tmdbIds, [33]);

  searched.length = 0;
  const nextWeek = { weekEnd: '2026-12-20', rows: netflixRows() };
  await resolveNetflixTmdbIds(nextWeek, second, search, { limit: 1, log() {} });
  assert.deepEqual(searched, ['Fixture 1']);
});

test('a catalogue drama without hand-verified evidence joins the weekly chart by its TMDB ID', () => {
  const tantara = koreanCard('tantara', 256726);
  const rows = netflixRows({ 6: { title: 'Tantara', tmdbIds: [256726] }, 2: { title: 'Gift', tmdbIds: [999] } });
  const hot = buildKoreanHotList([tantara, koreanCard('other', 42)], noEvidence(), { netflix: { weekEnd: netflixWeek, rows } }, '2026-12-14T00:00:00Z');
  assert.equal(hot.weekEnd, netflixWeek);
  assert.deepEqual(hot.shows.map(show => show.id), ['tantara']);
  assert.deepEqual(hot.shows[0].hotEvidence, [{ source: 'Netflix 全球非英语榜', rank: 6,
    url: `https://www.netflix.com/tudum/top10/tv-non-english?week=${netflixWeek}` }]);
});

test('TMDB chart matches respect seasons and refuse ambiguous or excluded catalogue cards', () => {
  const s1 = koreanCard('s1', 500);
  const s2 = koreanCard('s2', 500, { title: '剧第2季', tmdbSeriesId: 500, tmdbSeasonNumber: 2,
    tmdbUrl: 'https://www.themoviedb.org/tv/500/season/2' });
  const chart = (catalog, row, evidence = noEvidence()) =>
    buildKoreanHotList(catalog, evidence, { netflix: { weekEnd: netflixWeek, rows: netflixRows({ 1: row }) } }, '2026-12-14T00:00:00Z')
      .shows.map(show => show.id);
  assert.deepEqual(chart([s1, s2], { season: 2, tmdbIds: [500] }), ['s2']);
  assert.deepEqual(chart([s1, s2], { season: 1, tmdbIds: [500] }), ['s1']);
  assert.deepEqual(chart([s1, s2], { season: 3, tmdbIds: [500] }), []);
  assert.deepEqual(chart([s1], { season: null, tmdbIds: [500] }), ['s1']);
  assert.deepEqual(chart([s1, s2], { season: null, tmdbIds: [500] }), []);
  assert.deepEqual(chart([s2], { season: null, tmdbIds: [500] }), []);
  assert.deepEqual(chart([s1, koreanCard('twin', 501)], { tmdbIds: [500, 501] }), []);
  assert.deepEqual(chart([{ ...s1, regional: '日本' }], { tmdbIds: [500] }), []);
  const excluded = { titles: { horror: { title: '剧s1', year: 2026, aliases: [], tmdbId: 500, excluded: '恐怖题材' } }, charts: [] };
  assert.deepEqual(chart([s1], { tmdbIds: [500] }, excluded), []);
});

test('a TMDB chart match for a verified drama is listed once with its other chart ranks', () => {
  const evidence = loadKoreanDramaEvidence();
  const show = { id: 'series', title: '百日谎言', year: 2026, regional: '韩国', mediaType: '电视剧',
    tmdbUrl: 'https://www.themoviedb.org/tv/293607' };
  const weekEnd = '2026-11-01';
  const rows = Array.from({ length: 10 }, (_, index) => ({ rank: index + 1, season: 1,
    title: index === 3 ? 'A Different Netflix Title' : `Fixture ${index}`, ...(index === 3 ? { tmdbIds: [293607] } : {}) }));
  const hot = buildKoreanHotList([show], evidence, { netflix: { weekEnd, rows } }, '2026-11-02T00:00:00Z');
  const listed = hot.shows.filter(item => item.id === show.id);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].hotEvidence.filter(item => item.source.includes('全球')).length, 1);
  assert.equal(listed[0].hotEvidence.find(item => item.source.includes('全球')).rank, 4);
});
