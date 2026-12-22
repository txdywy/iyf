import assert from 'node:assert/strict';
import test from 'node:test';
import { applyVerifiedKoreanDrama, buildKoreanHotList, findNetflixTmdbIds, koreanPlayIdentity, loadKoreanDramaEvidence, netflixDiscoveryQueue, netflixTmdbCandidates, readNetflixCountryCharts, refreshKoreanDramaSignals, resolveNetflixCharts, resolveNetflixTmdbIds, updateKoreanPlayObservations } from './korean-drama-sources.mjs';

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
  const previous = { weekEnd: netflixWeek, matcher: 3, rows: netflixRows({ 1: { tmdbIds: [11] } }) };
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

const COUNTRY_HEADER = 'country_name\tcountry_iso2\tweek\tcategory\tweekly_rank\tshow_title\tseason_title\tcumulative_weeks_in_top_10';
const NAMES = { AR: 'Argentina', HK: 'Hong Kong', KR: 'South Korea', TW: 'Taiwan' };
function countryTsv({ weeks = [netflixWeek, '2026-12-06'], codes = ['AR', 'HK', 'KR', 'TW'], header = COUNTRY_HEADER, short = '' } = {}) {
  const lines = [header];
  for (const code of codes) for (const week of weeks) for (const category of ['Films', 'TV']) {
    for (let rank = 1; rank <= (code === short ? 9 : 10); rank++) {
      lines.push([NAMES[code], code, week, category, rank, `${code} 剧 ${week} ${category} ${rank}`, rank === 1 ? 'Limited Series' : `X: Season ${rank}`, 1].join('\t'));
    }
  }
  return `${lines.join('\n')}\n`;
}
// 每 7 字节切一块，中文字符和行都会被切断。
async function* pieces(body, size = 7) {
  const bytes = Buffer.from(body);
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

test('the country chart reader keeps only the wanted week and regions from a chunked stream', async () => {
  const charts = await readNetflixCountryCharts(pieces(countryTsv()), netflixWeek);
  assert.deepEqual(Object.keys(charts).sort(), ['HK', 'KR', 'TW']);
  assert.equal(charts.KR.weekEnd, netflixWeek);
  assert.deepEqual(charts.KR.rows.slice(0, 2), [
    { title: `KR 剧 ${netflixWeek} TV 1`, rank: 1, season: 1 }, { title: `KR 剧 ${netflixWeek} TV 2`, rank: 2, season: 2 }]);
  // 缺台湾榜只少一张榜；缺韩国榜、表头变了、超出大小都算失败。
  assert.deepEqual(Object.keys(await readNetflixCountryCharts(pieces(countryTsv({ short: 'TW' })), netflixWeek)).sort(), ['HK', 'KR']);
  await assert.rejects(readNetflixCountryCharts(pieces(countryTsv({ short: 'KR' })), netflixWeek), /Incomplete/u);
  await assert.rejects(readNetflixCountryCharts(pieces(countryTsv()), '2026-12-20'), /Incomplete/u);
  await assert.rejects(readNetflixCountryCharts(pieces('<html>'), netflixWeek), /columns/u);
  await assert.rejects(readNetflixCountryCharts(pieces(countryTsv()), netflixWeek, 500), /Oversized/u);
});

function globalTsv(week) {
  return ['week\tcategory\tweekly_rank\tshow_title\tseason_title',
    ...Array.from({ length: 10 }, (_, i) => `${week}\tTV (Non-English)\t${i + 1}\tGlobal ${i + 1}\tX: Season 1`)].join('\n');
}
function netflixFetch({ week, countries }, requested = []) {
  return async url => {
    requested.push(url);
    if (url.endsWith('all-weeks-global.tsv')) return new Response(globalTsv(week));
    if (url.endsWith('all-weeks-countries.tsv')) return countries ? new Response(countries) : new Response('no', { status: 503 });
    return new Response('[]');
  };
}

test('country charts are downloaded only when the global chart moves to a new week, and both change week together', async () => {
  const run = async (previous, at, source) => {
    const requested = [];
    const signals = await refreshKoreanDramaSignals(previous, { fetchImpl: netflixFetch(source, requested), now: Date.parse(at), log() {} });
    return { signals, country: requested.filter(url => url.endsWith('all-weeks-countries.tsv')).length };
  };
  const first = await run({}, '2026-12-16T04:00:00Z', { week: netflixWeek, countries: countryTsv() });
  assert.equal(first.country, 1);
  assert.equal(first.signals.netflixCountries.KR.weekEnd, netflixWeek);
  const sameWeek = await run(first.signals, '2026-12-17T04:00:00Z', { week: netflixWeek });
  assert.equal(sameWeek.country, 0);
  assert.deepEqual(sameWeek.signals.netflixCountries, first.signals.netflixCountries);

  // 新一周的地区榜没取到：全球榜先不换周，也不记为今天已查，下一轮再试。
  const failed = await run(first.signals, '2026-12-23T04:00:00Z', { week: '2026-12-20' });
  assert.equal(failed.signals.netflix.weekEnd, netflixWeek);
  assert.equal(failed.signals.netflixCheckedOn, first.signals.netflixCheckedOn);
  const recovered = await run(failed.signals, '2026-12-23T08:00:00Z', { week: '2026-12-20', countries: countryTsv({ weeks: ['2026-12-20', netflixWeek] }) });
  assert.equal(recovered.signals.netflix.weekEnd, '2026-12-20');
  assert.equal(recovered.signals.netflixCountries.TW.weekEnd, '2026-12-20');
  // 连续两周取不到就不再等，全球榜照常更新。
  const givenUp = await run(failed.signals, '2026-12-30T04:00:00Z', { week: '2026-12-27' });
  assert.equal(givenUp.signals.netflix.weekEnd, '2026-12-27');
  assert.equal(givenUp.signals.netflixCountries.KR.weekEnd, netflixWeek);
  // 缺香港榜时当天不再重复下载，第二天补上。
  const partial = await run({}, '2026-12-16T04:00:00Z', { week: netflixWeek, countries: countryTsv({ short: 'HK' }) });
  assert.deepEqual(Object.keys(partial.signals.netflixCountries), ['KR', 'TW']);
  assert.equal((await run(partial.signals, '2026-12-16T08:00:00Z', { week: netflixWeek, countries: countryTsv() })).country, 0);
  const filled = await run(partial.signals, '2026-12-17T04:00:00Z', { week: netflixWeek, countries: countryTsv() });
  assert.deepEqual(Object.keys(filled.signals.netflixCountries).sort(), ['HK', 'KR', 'TW']);
  const stillMissing = await run(partial.signals, '2026-12-17T04:00:00Z', { week: netflixWeek });
  assert.deepEqual(Object.keys(stillMissing.signals.netflixCountries), ['KR', 'TW']);
  assert.equal(stillMissing.signals.netflixCheckedOn, '2026-12-17');
  // 从没取到过地区榜时，全球榜不受影响。
  const none = await run({}, '2026-12-16T04:00:00Z', { week: netflixWeek });
  assert.equal(none.signals.netflix.weekEnd, netflixWeek);
  assert.equal(none.signals.netflixCountries, undefined);
});

test('a Netflix title that differs from the TMDB name matches by loose spelling or a registered alternative title', async () => {
  const korean = (id, name, first_air_date = '2026-11-20') => ({ id, name, original_name: '드라마', original_language: 'ko', origin_country: ['KR'], first_air_date });
  const foreign = (id, name, first_air_date) => ({ id, name, original_language: 'ja', origin_country: ['JP'], first_air_date });
  const looked = [];
  const alternatives = async id => {
    looked.push(id);
    return { id, results: id === 2 ? [{ iso_3166_1: 'US', title: 'Sacred Jewel' }] : [{ iso_3166_1: 'US', title: 'Other' }] };
  };
  const find = (title, results, season = 1) => findNetflixTmdbIds({ title, season }, { results }, netflixWeek, alternatives);
  assert.deepEqual(await find('The Judge & Me', [korean(1, 'Judge and Me')]), [1]);
  assert.deepEqual(looked, []);
  assert.deepEqual(await find('Sacred Jewel', [korean(1, 'Beads'), korean(2, "God's Beads"), foreign(3, 'Jewels', '2026-01-01')]), [2]);
  assert.deepEqual(looked, [1, 2, 3]);
  // 近期外国剧也用同一译名时不认。
  assert.deepEqual(await findNetflixTmdbIds({ title: 'Love You', season: 1 }, { results: [korean(2, 'My Dear'), foreign(3, '愛你', '2026-12-01')] },
    netflixWeek, async () => ({ results: [{ title: 'Love You' }] })), []);
  // 近年的外国同名剧、已过期的老韩剧和未开播的韩剧都不靠译名放行。
  assert.deepEqual(await find('Sacred Jewel', [korean(2, "God's Beads"), foreign(3, 'Sacred Jewel', '2026-01-01')]), []);
  assert.deepEqual(await find('Sacred Jewel', [korean(2, "God's Beads"), foreign(3, 'The Sacred Jewel', '2026-01-01')]), []);
  assert.deepEqual(await find('Sacred Jewel', [korean(2, "God's Beads", '2020-01-01')]), []);
  assert.deepEqual(await find('Sacred Jewel', [korean(2, "God's Beads", '2026-12-20')]), []);
  assert.deepEqual(await find('Sacred Jewel', [korean(2, "God's Beads", '2025-06-01'), foreign(3, 'Sacred Jewel', '2001-01-01')]), []);
  assert.deepEqual(await find('!!!', [korean(2, '???')]), []);
  await assert.rejects(findNetflixTmdbIds({ title: 'Sacred Jewel', season: 1 }, { results: [korean(2, "God's Beads")] }, netflixWeek,
    async () => { throw new Error('timeout'); }));
});

test('charts share TMDB lookups, recheck rows matched by the older rule and keep them when the search fails', async () => {
  const searched = [];
  const searchTmdb = async title => {
    searched.push(title);
    if (title === 'Fixture 9') throw new Error('timeout');
    return { results: [] };
  };
  const chart = overrides => ({ weekEnd: netflixWeek, rows: netflixRows(overrides) });
  const old = { netflix: chart({ 9: { tmdbIds: [99] }, 1: { tmdbIds: [] } }) };
  const signals = { ...old, netflixCountries: { KR: chart({ 1: { title: 'Only KR' } }), TW: chart(), HK: chart({ 2: { title: 'Only HK' } }) } };
  const resolved = await resolveNetflixCharts(signals, old, { searchTmdb, log() {} });
  assert.equal(searched.filter(title => title !== 'Fixture 9').length, 11);
  assert.equal(new Set(searched).size, 12);
  assert.deepEqual(resolved.netflix.rows[8].tmdbIds, [99]);
  assert.deepEqual(resolved.netflixCountries.TW.rows[0].tmdbIds, []);
  searched.length = 0;
  await resolveNetflixCharts(resolved, resolved, { searchTmdb, log() {} });
  assert.deepEqual([...new Set(searched)], ['Fixture 9']);
  assert.deepEqual(await resolveNetflixCharts({ airings: [] }, undefined, { searchTmdb, log() {} }), { airings: [] });
});

test('regional Netflix charts join the weekly list with their own rank links', () => {
  const row = (title, id) => ({ title, tmdbIds: [id] });
  const chart = overrides => ({ weekEnd: netflixWeek, rows: netflixRows(overrides) });
  const catalog = [koreanCard('one', 1), koreanCard('two', 2), koreanCard('three', 3)];
  const signals = {
    netflix: chart({ 6: row('One', 1) }),
    netflixCountries: { KR: chart({ 1: row('Two', 2), 2: row('One', 1) }), TW: chart({ 1: row('Three', 3), 4: row('Two', 2) }), HK: chart({ 5: row('One', 1) }) },
  };
  const hot = buildKoreanHotList(catalog, noEvidence(), signals, '2026-12-14T00:00:00Z');
  // 同为第 1 名时，登上更多榜单的在前。
  assert.deepEqual(hot.shows.map(show => show.id), ['two', 'three', 'one']);
  assert.deepEqual(hot.shows[2].hotEvidence, [
    { source: 'Netflix 韩国榜', rank: 2, url: `https://www.netflix.com/tudum/top10/south-korea/tv?week=${netflixWeek}` },
    { source: 'Netflix 香港榜', rank: 5, url: `https://www.netflix.com/tudum/top10/hong-kong/tv?week=${netflixWeek}` },
    { source: 'Netflix 全球非英语榜', rank: 6, url: `https://www.netflix.com/tudum/top10/tv-non-english?week=${netflixWeek}` },
  ]);
  // 地区榜周期不一致时整组不用。
  const mixed = { ...signals, netflixCountries: { ...signals.netflixCountries, TW: { ...signals.netflixCountries.TW, weekEnd: '2026-12-06' } } };
  assert.deepEqual(buildKoreanHotList(catalog, noEvidence(), mixed, '2026-12-14T00:00:00Z').shows.map(show => show.id), ['one']);
});

test('the weekly list never publishes more chart links than the page accepts', () => {
  const evidence = loadKoreanDramaEvidence();
  const weekEnd = '2026-11-01';
  const rows = Array.from({ length: 10 }, (_, index) => ({ rank: index + 1, season: 1, title: index ? `Fixture ${index}` : '100 Days of Deception',
    ...(index ? {} : { tmdbIds: [293607] }) }));
  const signals = { netflix: { weekEnd, rows }, netflixCountries: { KR: { weekEnd, rows }, TW: { weekEnd, rows }, HK: { weekEnd, rows } } };
  const show = { id: 'series', title: '百日谎言', year: 2026, tmdbUrl: 'https://www.themoviedb.org/tv/293607' };
  assert.equal(buildKoreanHotList([show], evidence, signals, '2026-11-02T00:00:00Z').shows[0].hotEvidence.length, 4);
});

test('charting Korean dramas missing from the catalogue become source-search candidates under their Chinese names', async () => {
  const chart = overrides => ({ weekEnd: netflixWeek, rows: netflixRows(overrides) });
  const signals = { netflix: chart({ 1: { tmdbIds: [1] }, 2: { tmdbIds: [2] }, 3: { tmdbIds: [3] },
    5: { tmdbIds: [5, 6] }, 6: { tmdbIds: [7] }, 7: { tmdbIds: [8] }, 8: { tmdbIds: [9] }, 9: { tmdbIds: [10] }, 4: { tmdbIds: [12] }, 10: { title: 'Scary', tmdbIds: [11] } }),
    netflixCountries: { KR: chart({ 1: { tmdbIds: [4], season: 2 } }) } };
  const evidence = { titles: { x: { excluded: 'horror', tmdbId: 7, title: 'x', aliases: [], year: 2026 },
    y: { excluded: 'horror', title: '惊悚', aliases: ['Scary'], year: 2026 } }, charts: [] };
  const now = Date.parse('2026-12-22T00:00:00Z');
  const asked = [];
  const attempts = { 'tmdb:3:1': now - 3_600_000 };
  const queue = await netflixDiscoveryQueue(signals, evidence, [koreanCard('one', 1)], attempts, async id => {
    asked.push(id);
    if (id === 8) throw new Error('timeout');
    if (id === 12) return null;
    if (id === 10) return { id, name: 'Reality', original_name: '예능', first_air_date: '2026-12-01', genres: [{ id: 10764 }] };
    return { id, name: `中文剧${id}`, original_name: '드라마', first_air_date: '2026-12-01' };
  }, now);
  assert.deepEqual(asked, [2, 12, 8, 9, 10]);
  assert.equal(attempts['tmdb:12:1'], now);
  // 收不进来的综艺记下时间，不再占名额；临时失败的下一轮还会再查。
  assert.equal(attempts['tmdb:10:1'], now);
  assert.equal(attempts['tmdb:8:1'], undefined);
  assert.deepEqual(queue.map(item => item.id), ['tmdb:2:1', 'tmdb:9:1']);
  assert.deepEqual(queue[0], { id: 'tmdb:2:1', title: '中文剧2', titleAliases: ['中文剧2', '드라마'], year: 2026, season: 1,
    premiereDate: '2026-12-01', sourceUrl: 'https://www.themoviedb.org/tv/2', state: 'pending' });
});

test('a same-name foreign show on a regional chart is never credited to a verified Korean drama', () => {
  const evidence = { titles: { liar: { title: '谎言', aliases: ['Liar'], year: 2026, tmdbId: 700,
    broadcast: { status: 'airing', checkedOn: '2026-12-01', sourceUrl: 'https://example.com/a' } } }, charts: [] };
  const catalog = [koreanCard('liar', 700)];
  const list = (kind, tmdbIds) => {
    const chart = { weekEnd: netflixWeek, rows: netflixRows({ 3: { title: 'Liar', ...(tmdbIds ? { tmdbIds } : {}) } }) };
    const signals = kind === 'global' ? { netflix: chart } : { netflixCountries: { KR: chart } };
    return buildKoreanHotList(catalog, evidence, signals, '2026-12-14T00:00:00Z').shows.map(show => show.id);
  };
  assert.deepEqual(list('KR', []), []);
  assert.deepEqual(list('KR'), []);
  assert.deepEqual(list('KR', [701]), []);
  assert.deepEqual(list('KR', [700]), ['liar']);
  assert.deepEqual(list('global', []), ['liar']);
  assert.deepEqual(list('global', [701]), []);
  // 条目没写 TMDB ID 时，用目录卡片的 ID 核对。
  delete evidence.titles.liar.tmdbId;
  evidence.titles.liar.card = {};
  catalog[0].title = '谎言';
  assert.deepEqual(list('KR', [701]), []);
  assert.deepEqual(list('KR', [700]), ['liar']);
  // TMDB 查不到、但同周也在全球非英语榜上的，两张榜都算。
  const chart = { weekEnd: netflixWeek, rows: netflixRows({ 3: { title: 'Liar', tmdbIds: [] } }) };
  assert.equal(buildKoreanHotList(catalog, evidence, { netflix: chart, netflixCountries: { KR: chart } }, '2026-12-14T00:00:00Z')
    .shows[0].hotEvidence.length, 2);
});

test('charts of different weeks do not share TMDB answers', async () => {
  const chart = weekEnd => ({ weekEnd, rows: netflixRows({ 1: { title: 'Gift' } }) });
  const searchTmdb = async title => ({ results: title === 'Gift' ? [{ id: 5, name: 'Gift', original_language: 'ko', first_air_date: '2026-12-18' }] : [] });
  const resolved = await resolveNetflixCharts({ netflix: chart('2026-12-27'), netflixCountries: { KR: chart(netflixWeek) } }, {}, { searchTmdb, log() {} });
  assert.deepEqual(resolved.netflixCountries.KR.rows[0].tmdbIds, []);
  assert.deepEqual(resolved.netflix.rows[0].tmdbIds, [5]);
});

test('a Korean drama on the South Korea chart wins over its foreign namesakes on every chart of that week', async () => {
  const series = (id, name, lang, first_air_date) => ({ id, name, original_language: lang, first_air_date });
  const results = {
    Gift: [series(314647, 'GIFT', 'ja', '2026-04-12'), series(302987, 'Gift', 'ko', '2026-12-05')],
    'Good Partner': [series(243761, 'Good Partner', 'ko', '2024-07-12'), series(84257, 'Good Partner', 'ja', '2016-04-21')],
    Remake: [series(1, 'Remake', 'ko', '2026-01-05'), series(2, 'Remake', 'ja', '2026-11-20')],
    'Only TW': [series(3, 'Only TW', 'ko', '2026-12-01'), series(4, 'Only TW', 'ja', '2026-11-20')],
  };
  const searchTmdb = async title => ({ results: results[title] || [] });
  const chart = overrides => ({ weekEnd: netflixWeek, rows: netflixRows(overrides) });
  const signals = {
    netflix: chart({ 4: { title: 'Gift' } }),
    netflixCountries: {
      KR: chart({ 2: { title: 'Good Partner', season: 2 }, 3: { title: 'Gift' }, 5: { title: 'Remake' }, 10: { title: 'Good Partner' } }),
      TW: chart({ 1: { title: 'Only TW' }, 2: { title: 'Gift' } }),
    },
  };
  const resolved = await resolveNetflixCharts(signals, undefined, { searchTmdb, log() {} });
  const ids = (rows, rank) => rows[rank - 1].tmdbIds;
  const { KR, TW } = resolved.netflixCountries;
  assert.deepEqual([ids(KR.rows, 2), ids(KR.rows, 3), ids(TW.rows, 2), ids(resolved.netflix.rows, 4)], [[243761], [302987], [302987], [302987]]);
  // 开播快一年的韩剧和刚开播的外国剧同名、没上韩国榜的同名剧、两年前的第一季都仍然不认。
  assert.deepEqual([ids(KR.rows, 5), ids(TW.rows, 1), ids(KR.rows, 10)], [[], [], []]);

  const catalog = [koreanCard('gift', 302987), koreanCard('partner2', 243761, { title: '好搭档2', tmdbSeriesId: 243761, tmdbSeasonNumber: 2,
    tmdbUrl: 'https://www.themoviedb.org/tv/243761/season/2' })];
  const hot = buildKoreanHotList(catalog, noEvidence(), resolved, '2026-12-22T12:00:00Z');
  assert.deepEqual(hot.shows.map(show => [show.id, show.hotEvidence.map(item => item.rank)]), [['gift', [2, 3, 4]], ['partner2', [2]]]);
  // 目录里只有第一季时，第二季的名次不会算给它。
  assert.deepEqual(buildKoreanHotList([koreanCard('partner1', 243761)], noEvidence(), resolved, '2026-12-22T12:00:00Z').shows, []);

  // 韩国榜晚到时，其他榜单先前留下的空结果会被更新。
  const early = await resolveNetflixCharts({ netflix: signals.netflix }, undefined, { searchTmdb, log() {} });
  assert.deepEqual(ids(early.netflix.rows, 4), []);
  const later = await resolveNetflixCharts({ ...early, netflixCountries: signals.netflixCountries }, early, { searchTmdb, log() {} });
  assert.deepEqual(ids(later.netflix.rows, 4), [302987]);
});
