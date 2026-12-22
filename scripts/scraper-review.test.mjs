import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import { YFSP_SITE_DOMAINS, yfspDomainOfHost, yfspPlayKey } from './korean-drama-sources.mjs';
import { chooseTmdbPoster, isTmdbPosterPath } from './tmdb-poster-quality.mjs';
import * as posterMaintenance from './tmdb-poster-maintenance.mjs';
import { scrapeModuleGlobals } from './scrape-test-support.mjs';
import { findVerifiedKoreanSeason, applyVerifiedKoreanDrama, koreanDiscoveryQueue, koreanPlayIdentity, netflixDiscoveryQueue, resolveNetflixCharts, updateKoreanPlayObservations } from './korean-drama-sources.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'scripts/scrape.mjs'), 'utf8');
const dataDir = '/tmp/iyf-scraper-review/data';

function loadHelpers({
  env = {}, fetchImpl = async () => { throw new Error('unexpected fetch'); },
  date = '2026-09-30T04:00:00Z', initialFiles = {},
  koreanEvidence = { titles: {}, charts: [] }, refreshKoreanDramaSignals = async () => ({ airings: [] }),
  setTimeoutImpl = (fn, delay) => { if (delay <= 1000) fn(); return 0; },
  clearTimeoutImpl = () => {},
} = {}) {
  let now = Date.parse(date);
  const files = new Map(Object.entries(initialFiles));
  const writes = [];
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = {
    ...posterMaintenance, chooseTmdbPoster, isTmdbPosterPath, ...scrapeModuleGlobals(),
    console: { log() {}, warn() {}, error() {} },
    process: { env }, fetch: fetchImpl, URL, AbortController, Date: FixedDate, Buffer,
    setTimeout: setTimeoutImpl, clearTimeout: clearTimeoutImpl,
    existsSync: path => files.has(path), readFileSync: path => files.get(path),
    writeFileSync: (path, value) => { files.set(path, value); writes.push(path); },
    renameSync: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    mkdirSync() {}, join,
    YFSP_SITE_DOMAINS, yfspDomainOfHost, yfspPlayKey, findVerifiedKoreanSeason, applyVerifiedKoreanDrama, koreanDiscoveryQueue, koreanPlayIdentity, updateKoreanPlayObservations, refreshKoreanDramaSignals, resolveNetflixCharts, netflixDiscoveryQueue,
    loadKoreanDramaEvidence: () => koreanEvidence,
  };
  const executable = source
    .replace(/^import .*$/gm, '')
    .replace(/const __dirname = dirname\(fileURLToPath\(import\.meta\.url\)\);/, "const __dirname = '/tmp/iyf-scraper-review/scripts';")
    .replace(/const run = process\.argv[\s\S]*$/m, '') + `
      globalThis.helpers = {
        scoreKDrama, scoreVariety, isEligibleKDrama, removeHardExcludedKDrama,
        aiEnhanceDescriptions, findLiveTitleMatch, scoreYfspCandidate,
        searchYfspTitle, verifyYfspUrl, searchDoubanSubject, searchTMDBImage,
        enrichMissingYfspLinks, restorePreviousCategory, normalizeItem, normalizeCatalogRows, retireOutdatedVariety, admitsVariety,
        applyLiveFields, applyYfspSearchFields, mergePreviousShowState, sameShowIdentity, main, loadPreviousShows, recalculateExistingData,
        enrichDescriptions, enrichCoversFromTMDB, enrichDoubanLinks, isReusableTMDBCoverCache, SEED_VARIETY,
        discoverNewKDramas, discoverNewVariety, assertOutputContinuity, normalizeOutputShow, isRenderableShow, SEED_KDRAMAS,
        aiScoreInputHash, isFreshAIScore, AI_SCORE_CACHE_VERSION,
        saveHistory, recordDiscoveryHistory,
        setEnrichmentDeadline: deadline => { _optionalEnrichmentDeadline = deadline; },
        titleMatches, dedupByTitle, findReusableTMDBCache, fetchPage, fetchSearchSnapshot, yfspPlayKey, noteYfspKeySpace, migrateYfspPlayUrl, confirmYfspDomain, discoverIndependentYfspCandidates,
        discoverKDramasFromTMDB, passesKDramaDiscoveryThreshold, calculateYfspHotness, loadImageCache,
        aiEvaluateDiscovery, aiScoreShows,
        refreshKDramaTMDBStats, kdramaAiringBonus,
        discoverVarietyFromTMDB, scoreVariety,
        applyAIRecommendationAdjustment, addDiscoveredShows, pruneImageCache, normalizeDiscoveryRejections,
        getHomepageCategoryCoverage, isHomepageHealthy,
        seedSeasonOf, findLiveTitleMatch, sameSeedShowIdentity, isTruncatedDescription, isWikipediaBroadcastLede,
        seedDescriptionOf, previousAdoptedSeasons, clearUnverifiedVarietySeasonMetadata,
        isUsableAIScore, clearStaleAIScore, blendAIScore, rememberFirstPublishTime, TMDB_VARIETY_DISCOVERY,
      };
    `;
  vm.createContext(context);
  vm.runInContext(executable, context, { timeout: 1000 });
  return { helpers: context.helpers, files, writes, setNow: iso => { now = Date.parse(iso); } };
}

function response(json, { status = 200, html = '' } = {}) {
  return {
    ok: status >= 200 && status < 300, status,
    json: async () => json, text: async () => html,
    body: { cancel: async () => {} },
  };
}

// 新发现韩剧必须通过 AI 收录门；关注其他行为的端到端用例用这个桩批准所有候选。
// 其余 AI 请求（评分、文案）按不可用处理，保持与旧的无 key 运行相同的输出。
const DISCOVERY_AI_ENV = { OPENROUTER_API_KEY: 'test-key' };
function approvingDiscoveryAI(fetchImpl) {
  return async (url, options) => {
    if (!String(url).includes('openrouter.ai')) return fetchImpl(url, options);
    const schema = JSON.parse(options.body).response_format?.json_schema?.schema;
    const itemSchema = schema?.properties?.results?.items;
    if (!itemSchema?.properties?.ok) return response(null, { status: 503 });
    const results = itemSchema.properties.id.enum.map(id => ({
      id, ok: true, recommendationScore100: 80, recommendationLevel: 'strong', r: '测试通过',
    }));
    return response({ model: 'vendor/test:free', choices: [{ message: { content: JSON.stringify({ results }) } }] });
  };
}

test('homepage health requires live coverage in both recommendation categories', () => {
  const { helpers } = loadHelpers();
  const shows = new Map(Array.from({ length: 30 }, (_, index) => [String(index), {
    mediaType: '综艺', regional: '大陆',
  }]));
  const baseline = {
    shows, successfulPages: 18, meaningfulPages: 9, minimumPages: 18, minimumItems: 30,
  };

  const coverage = helpers.getHomepageCategoryCoverage(shows);
  assert.equal(coverage.koreanDramas, 0);
  assert.equal(coverage.chineseVariety, 30);
  assert.equal(helpers.isHomepageHealthy(baseline), false, 'one well-populated category cannot hide a missing category');

  shows.set('k1', { mediaType: '电视剧', regional: '韩国' });
  shows.set('k2', { mediaType: '电视剧', regional: '韩国' });
  shows.set('k3', { mediaType: '电视剧', regional: '韩国' });
  assert.equal(helpers.isHomepageHealthy(baseline), true, 'three observations from each category satisfy the category floor');
});

test('BTS Variety Chronicle cannot fall back to Run BTS and its published link stays on YFSP', async () => {
  // 内联夹具：不依赖已提交数据里是否仍保留这张旧卡片；已提交数据的错误链接由 validate-data.mjs 拦截。
  const { helpers } = loadHelpers({ fetchImpl: async () => response([
    { id: '26954787', title: '奔跑吧，防弹！', sub_title: 'Run BTS!', year: '2019' },
  ]) });
  assert.equal(helpers.titleMatches('BTS综艺年代记', 'Run BTS!'), false);
  assert.equal(helpers.titleMatches('BTS综艺年代记', '奔跑吧，防弹！'), false);
  const fixture = {
    id: 'gME4Wj46fvE', title: 'BTS综艺年代记', year: 2019, mediaType: '综艺', regional: '韩国', category: 'variety',
    yfspUrl: 'https://www.yfsp.tv/play/gME4Wj46fvE', coverImg: 'https://static.yfsp.tv/upload/video/bts.gif',
  };
  assert.equal(await helpers.searchDoubanSubject({ ...fixture }), null, 'Run BTS must not become this show\'s Douban subject');
  const show = helpers.normalizeOutputShow({ ...fixture });
  assert.equal(show.primaryUrl, show.yfspUrl);
  assert.equal(show.url, show.yfspUrl);
  assert.equal(show.primaryUrlSource, 'yfsp');
  assert.equal(Object.hasOwn(show, 'doubanId'), false);
  assert.equal(Object.hasOwn(show, 'doubanMatchedTitle'), false);
});

test('a published seasonal seed alias survives an outage without merging another season', () => {
  const { helpers } = loadHelpers();
  const currentSeed = {
    id: 'seed_kd_c13', seedId: 'seed_kd_c13', title: '酒鬼都市男女', year: 2022,
    mediaType: '电视剧', regional: '韩国', category: 'korean_drama', isLive: false,
    coverImg: 'https://static.yfsp.tv/seed.jpg', coverSource: 'seed',
  };
  const previousSeason = {
    id: 'live-season-1', seedId: 'seed_kd_c13', title: '酒鬼都市女人们第1季', year: 2021,
    mediaType: '电视剧', regional: '韩国', category: 'korean_drama', scrapedAt: '2026-09-29T04:00:00Z',
    lastLiveAt: '2026-09-29T04:00:00Z', coverImg: 'https://image.tmdb.org/t/p/original/season-1.jpg',
    coverSource: 'tmdb', tmdbUrl: 'https://www.themoviedb.org/tv/133744/season/1',
  };
  const map = new Map([[currentSeed.id, currentSeed]]);
  helpers.restorePreviousCategory(map, [previousSeason], 'korean_drama', '电视剧', () => 10, 'disc_kd');
  assert.deepEqual(Array.from(map.keys()), [previousSeason.id]);
  assert.equal(map.get(previousSeason.id).title, previousSeason.title);
  assert.equal(map.get(previousSeason.id).coverImg, previousSeason.coverImg);
  assert.equal(map.get(previousSeason.id).tmdbUrl, previousSeason.tmdbUrl);

  const otherSeason = { ...previousSeason, id: 'live-season-2', title: '酒鬼都市女人们第2季', year: 2022 };
  const otherMap = new Map([[currentSeed.id, { ...currentSeed }]]);
  helpers.restorePreviousCategory(otherMap, [otherSeason], 'korean_drama', '电视剧', () => 10, 'disc_kd');
  assert.deepEqual(Array.from(otherMap.keys()), [currentSeed.id], 'only the explicitly listed first-season alias may reuse this seed');
});

test('auxiliary JSON files recover malformed roots and preserve valid existing records', async t => {
  const today = '2026-09-30';
  const oldDate = '2026-09-29';
  const show = { id: 'new-cache-entry', title: '新增节目', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/new.jpg' };
  for (const value of [null, [], ['invalid row'], 'text', 42, true, { [oldDate]: { preserved: true } }]) {
    const contents = JSON.stringify(value);
    const validRoot = value && typeof value === 'object' && !Array.isArray(value);
    await t.test(`image cache root ${contents}`, async () => {
      const path = join(dataDir, 'image_cache.json');
      const { helpers, files } = loadHelpers({ initialFiles: { [path]: contents }, env: { TMDB_TOKEN: 'test' },
        fetchImpl: async url => {
          const target = new URL(url);
          if (target.pathname === '/3/search/tv') return response({ results: [{ id: 999001, name: show.title,
            first_air_date: '2026-01-01', origin_country: ['KR'], poster_path: '/new-cache.jpg' }] });
          if (target.pathname === '/3/tv/999001/external_ids') return response({ id: 999001 });
          throw new Error(`unexpected request ${url}`);
        },
      });
      await helpers.enrichCoversFromTMDB([{ ...show }]);
      const saved = JSON.parse(files.get(path));
      assert.equal(Array.isArray(saved), false);
      assert.equal(saved[show.id].tmdbId, 999001, 'a recovered cache must persist subsequent successful lookups');
      if (validRoot) assert.deepEqual(saved[oldDate], value[oldDate]);
    });
    for (const filename of ['history.json', 'discovery.json']) await t.test(`${filename} root ${contents}`, () => {
      const path = join(dataDir, filename);
      const { helpers, files } = loadHelpers({ initialFiles: { [path]: contents } });
      if (filename === 'history.json') helpers.saveHistory({ stats: { koreanDramas: 1, chineseVariety: 0 }, koreanDramas: [show], chineseVariety: [] });
      else helpers.recordDiscoveryHistory([show]);
      const saved = JSON.parse(files.get(path));
      assert.equal(Array.isArray(saved), false);
      assert.equal(saved[today][filename === 'history.json' ? 'koreanDramasCount' : 'totalFound'], 1);
      if (validRoot) assert.deepEqual(saved[oldDate], value[oldDate]);
    });
  }
});

test('YFSP search refresh respects explicit serial flags without reviving stale status text', () => {
  const { helpers } = loadHelpers();
  const cases = [
    { previous: { updateStatus: '更新到08', isSerial: true, isComplete: false }, found: { isSerial: false }, expected: ['', false, true] },
    { previous: { updateStatus: '16集全', isSerial: false, isComplete: true }, found: { isSerial: true }, expected: ['', true, false] },
    { previous: { updateStatus: '更新到08', isSerial: true, isComplete: false }, found: { updateStatus: '敬请期待', isSerial: false }, expected: ['敬请期待', false, true] },
    { previous: { updateStatus: '更新到08', isSerial: true, isComplete: false }, found: {}, expected: ['更新到08', true, false] },
    { previous: { updateStatus: '更新到08', isSerial: true, isComplete: false }, found: { updateStatus: '16集全', isSerial: true }, expected: ['16集全', false, true] },
    { previous: { updateStatus: '16集全', isSerial: false, isComplete: true }, found: { updateStatus: '更新到09', isSerial: false }, expected: ['更新到09', true, false] },
  ];
  for (const { previous, found, expected } of cases) {
    const show = { title: '状态测试剧', ...previous };
    helpers.applyYfspSearchFields(show, { url: 'https://www.yfsp.tv/play/status', ...found });
    assert.deepEqual([show.updateStatus, show.isSerial, show.isComplete], expected, JSON.stringify(found));
    assert.ok(show.lastLiveAt);
  }
});

test('TMDB search caches the name that actually proved the match', async () => {
  const show = { id: 'matched-original', title: '真实匹配的节目', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.jpg' };
  const requests = [];
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    const target = new URL(url); requests.push(target.pathname);
    if (target.pathname === '/3/search/tv') return response({ results: [{
      id: 730001, name: '另一种译名', original_name: show.title, first_air_date: '2026-01-01',
      origin_country: ['KR'], poster_path: '/matched-original.jpg',
    }] });
    if (target.pathname === '/3/tv/730001/external_ids') return response({ id: 730001 });
    throw new Error(`unexpected request ${target.pathname}`);
  } });
  await helpers.enrichCoversFromTMDB([show]);
  const cached = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.equal(cached.matchedTitle, '真实匹配的节目');
  assert.equal(helpers.isReusableTMDBCoverCache(cached, show), true);
  assert.ok(!helpers.isReusableTMDBCoverCache({ ...cached, tmdbUrl: 'https://www.themoviedb.org/movie/730001' }, show),
    'a movie link must not validate a TV poster cache');
  const requestCount = requests.length;
  await helpers.enrichCoversFromTMDB([{ ...show, coverImg: 'https://static.yfsp.tv/poster.jpg' }]);
  assert.equal(requests.length, requestCount, 'the next scrape should reuse the verified poster');
});

test('TMDB negative cache only suppresses the same lookup with a valid non-future timestamp', async t => {
  const show = { id: 'changed-lookup', title: '旅行节目的新篇章', year: 2026, mediaType: '综艺', regional: '大陆',
    category: 'variety', coverImg: 'https://static.yfsp.tv/poster.jpg' };
  const negative = { title: show.title, year: show.year, mediaType: show.mediaType, regional: show.regional,
    source: 'tmdb', version: 16, negativeLookupVersion: 2, notFound: true, cachedAt: '2026-09-30T03:00:00.000Z' };
  for (const [name, patch, shouldRetry] of [
    ['unchanged lookup', {}, false], ['legacy region omitted', { regional: undefined }, false],
    ['same source ID with a new year', { year: 2025 }, true], ['changed title', { title: '旧节目' }, true],
    ['changed media type', { mediaType: '电影' }, true], ['changed region', { regional: '韩国' }, true],
    ['invalid date', { cachedAt: 'invalid' }, true], ['structured date', { cachedAt: { toString: 'broken' } }, true],
    ['future date', { cachedAt: '2027-01-01T00:00:00Z' }, true],
  ]) await t.test(name, async () => {
    let requests = 0;
    const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [show.id]: { ...negative, ...patch } }) },
      fetchImpl: async () => { requests++; return response({ results: [] }); },
    });
    await helpers.enrichCoversFromTMDB([{ ...show }]);
    assert.equal(requests > 0, shouldRetry);
    if (shouldRetry) assert.equal(JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id].regional, '大陆');
  });
});

test('TMDB English search mappings remain valid when reusing a verified poster', async () => {
  const show = { id: 'mapped-english', title: '理事长和我的秘密关系', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.jpg' };
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    const target = new URL(url);
    if (target.pathname === '/3/search/tv') return response({ results: target.searchParams.get('query') === 'Positively Yours' ? [{
      id: 730002, name: 'Positively Yours', original_name: '당신과 나', first_air_date: '2026-01-01',
      origin_country: ['KR'], poster_path: '/mapped-english.jpg',
    }] : [] });
    if (target.pathname === '/3/tv/730002/external_ids') return response({ id: 730002 });
    throw new Error(`unexpected request ${target.pathname}`);
  } });
  await helpers.enrichCoversFromTMDB([show]);
  const cached = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/mapped-english.jpg');
  assert.equal(helpers.isReusableTMDBCoverCache(cached, show), true);
});

test('a verified direct TMDB ID remains reusable when its localized name differs', async () => {
  const show = { id: 'mapped-direct', title: '明天也要上班！', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.jpg' };
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    const target = new URL(url);
    if (target.pathname === '/3/tv/289763') return response({ id: 289763, name: '另一个译名', poster_path: '/direct-poster.jpg' });
    if (target.pathname === '/3/tv/289763/external_ids') return response({ id: 289763 });
    throw new Error(`unexpected request ${target.href}`);
  } });
  await helpers.enrichCoversFromTMDB([show]);
  const cached = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.equal(helpers.isReusableTMDBCoverCache(cached, show), true);
  for (const altered of [
    { query: 'unverified search' }, { tmdbId: 999 }, { tmdbUrl: 'https://www.themoviedb.org/tv/999' },
  ]) assert.ok(!helpers.isReusableTMDBCoverCache({ ...cached, ...altered }, show), JSON.stringify(altered));
});

test('a verified Douban original title upgrades a new Korean drama and survives later scrapes', async () => {
  const show = { id: 'douban-original', title: '一部新韩剧', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.jpg',
    doubanId: '40000001', doubanUrl: 'https://movie.douban.com/subject/40000001/', doubanMatchedTitle: '一部新韩剧' };
  const negative = { title: show.title, year: show.year, mediaType: show.mediaType, source: 'tmdb', version: 16,
    negativeLookupVersion: 2, notFound: true, cachedAt: '2026-09-30T04:00:00.000Z' };
  const requests = [];
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [show.id]: negative }) },
    fetchImpl: async url => {
      const target = new URL(url); requests.push(target.href);
      if (target.hostname === 'movie.douban.com') return response([{
        id: '40000001', title: '一部新韩剧', year: '2026', sub_title: '여름방학',
      }]);
      if (target.pathname === '/3/search/tv') return response({ total_pages: 1,
        results: target.searchParams.get('query') === '여름방학' ? [{ id: 730003, name: '夏日假期',
          original_name: '여름방학', origin_country: ['KR'], first_air_date: '2026-10-26', poster_path: '/new-drama.jpg' }] : [] });
      if (target.pathname === '/3/tv/730003/external_ids') return response({ id: 730003 });
      throw new Error(`unexpected request ${target.href}`);
    },
  });
  await helpers.enrichCoversFromTMDB([show]);
  const cached = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/new-drama.jpg');
  assert.equal(show.doubanUrl, 'https://movie.douban.com/subject/40000001/');
  assert.equal(cached.matchedTitle, '여름방학');
  assert.equal(helpers.isReusableTMDBCoverCache(cached, show), true);
  for (const altered of [
    { regional: '大陆' }, { year: 2025 }, { doubanId: '40000002' },
    { doubanUrl: 'https://movie.douban.com/subject/40000002/' },
    { doubanMatchedTitle: '另一部剧' }, { doubanMatchedSeasonNumber: 2 },
  ]) assert.ok(!helpers.isReusableTMDBCoverCache(cached, { ...show, ...altered }), JSON.stringify(altered));
  for (const altered of [
    { id: '40000002' }, { year: 2025 }, { title: '另一部剧' }, { originalTitle: '다른 드라마' },
  ]) assert.ok(!helpers.isReusableTMDBCoverCache({ ...cached,
    doubanMatchEvidence: { ...cached.doubanMatchEvidence, ...altered } }, show), JSON.stringify(altered));
  assert.ok(!helpers.isReusableTMDBCoverCache({ ...cached, tmdbUrl: 'https://www.themoviedb.org/movie/730003' }, show));
  const requestCount = requests.length;
  const refreshed = { ...show, coverImg: 'https://static.yfsp.tv/new-source.jpg' };
  await helpers.enrichCoversFromTMDB([refreshed]);
  assert.equal(refreshed.coverImg, show.coverImg);
  assert.equal(requests.length, requestCount, 'verified alternate-title evidence should make the cache reusable');
});

test('Douban alternate-title lookup rejects unverified identities and ambiguous TMDB results', async t => {
  const baseShow = { id: 'identity-test', title: '一部新韩剧', year: 2026, mediaType: '电视剧', regional: '韩国',
    doubanId: '40000001', doubanUrl: 'https://movie.douban.com/subject/40000001/', doubanMatchedTitle: '一部新韩剧' };
  const suggestion = { id: '40000001', title: '一部新韩剧', year: '2026', sub_title: '여름방학' };
  const candidate = { id: 730003, name: '夏日假期', original_name: '여름방학', origin_country: ['KR'],
    first_air_date: '2026-10-26', poster_path: '/new-drama.jpg' };
  const cases = [
    { name: 'unverified title', show: { doubanMatchedTitle: '别的剧' }, noDouban: true },
    { name: 'wrong linked subject', show: { doubanUrl: 'https://movie.douban.com/subject/40000002/' }, noDouban: true },
    { name: 'unknown year', show: { year: 0 }, noDouban: true },
    { name: 'wrong region', show: { regional: '大陆' }, noDouban: true },
    { name: 'wrong media type', show: { mediaType: '综艺' }, noDouban: true },
    { name: 'season identity', show: { doubanMatchedSeasonNumber: 2 }, noDouban: true },
    { name: 'invalid season identity', show: { doubanMatchedSeasonNumber: 'unknown' }, noDouban: true },
    { name: 'season title', show: { title: '一部新韩剧第2季', doubanMatchedTitle: '一部新韩剧第2季' }, noDouban: true },
    { name: 'different Douban subject', suggestion: { id: '40000002' }, noAlternate: true },
    { name: 'different Douban title', suggestion: { title: '别的剧' }, noAlternate: true },
    { name: 'different Douban year', suggestion: { year: '2025' }, noAlternate: true },
    { name: 'non-Korean subtitle', suggestion: { sub_title: 'Summer Vacation' }, noAlternate: true },
    { name: 'missing TMDB country', candidate: { origin_country: [] } },
    { name: 'wrong TMDB country', candidate: { origin_country: ['CN'] } },
    { name: 'missing TMDB year', candidate: { first_air_date: '' } },
    { name: 'wrong TMDB year', candidate: { first_air_date: '2025-10-26' } },
    { name: 'different TMDB original', candidate: { original_name: '다른 드라마' } },
    { name: 'multiple TMDB results', extra: { ...candidate, id: 730004 } },
    { name: 'ambiguous result without a poster', extra: { ...candidate, id: 730004, poster_path: null } },
    { name: 'additional TMDB results page', pages: 2 },
  ];
  for (const item of cases) await t.test(item.name, async () => {
    const requests = [];
    const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
      const target = new URL(url); requests.push(target);
      if (target.hostname === 'movie.douban.com') return response([{ ...suggestion, ...item.suggestion }]);
      if (target.pathname === '/3/search/tv') return response({ total_pages: item.pages ?? 1,
        results: target.searchParams.get('query') === '여름방학' ? [{ ...candidate, ...item.candidate }, ...(item.extra ? [item.extra] : [])] : [] });
      throw new Error(`unexpected request ${target.href}`);
    } });
    const result = await helpers.searchTMDBImage({ ...baseShow, ...item.show });
    assert.equal(result.url, undefined);
    assert.equal(result.lookupState, 'not_found');
    if (item.noDouban) assert.equal(requests.some(url => url.hostname === 'movie.douban.com'), false);
    if (item.noAlternate) assert.equal(requests.some(url => url.searchParams.get('query') === '여름방학'), false);
  });
});

test('an unsuccessful verified alternate-title search is cached until the normal retry', async () => {
  const show = { id: 'douban-miss', title: '一部新韩剧', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.jpg',
    doubanId: '40000001', doubanUrl: 'https://movie.douban.com/subject/40000001/', doubanMatchedTitle: '一部新韩剧' };
  const requests = [];
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    const target = new URL(url); requests.push(target.href);
    if (target.hostname === 'movie.douban.com') return response([{ id: show.doubanId, title: show.title, year: '2026', sub_title: '여름방학' }]);
    if (target.pathname === '/3/search/tv') return response({ total_pages: 1, results: [] });
    throw new Error(`unexpected request ${target.href}`);
  } });
  await helpers.enrichCoversFromTMDB([show]);
  const cached = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.equal(cached.notFound, true);
  assert.equal(cached.doubanLookupId, show.doubanId);
  const requestCount = requests.length;
  await helpers.enrichCoversFromTMDB([{ ...show }]);
  assert.equal(requests.length, requestCount);
});

test('a failed Douban original-title lookup never becomes a negative cache entry', async () => {
  const show = { id: 'douban-outage', title: '一部新韩剧', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.jpg',
    doubanId: '40000001', doubanUrl: 'https://movie.douban.com/subject/40000001/', doubanMatchedTitle: '一部新韩剧' };
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    const target = new URL(url);
    if (target.hostname === 'movie.douban.com') return response({}, { status: 503 });
    if (target.pathname === '/3/search/tv') return response({ total_pages: 1, results: [] });
    throw new Error(`unexpected request ${target.href}`);
  } });
  await helpers.enrichCoversFromTMDB([show]);
  const cached = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.notEqual(cached?.notFound, true);
  assert.equal(show.tmdbCoverPending, true);
});

test('malformed alternate-title results and late metadata do not replace the fallback cover', async t => {
  for (const mode of ['malformed-douban', 'malformed-result', 'malformed-identity', 'malformed-pagination', 'late-external-metadata']) await t.test(mode, async () => {
    const show = { id: 'douban-invalid', title: '一部新韩剧', year: 2026, mediaType: '电视剧', regional: '韩国',
      category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.jpg',
      doubanId: '40000001', doubanUrl: 'https://movie.douban.com/subject/40000001/', doubanMatchedTitle: '一部新韩剧' };
    const candidate = { id: 730003, name: '夏日假期', original_name: '여름방학', origin_country: ['KR'],
      first_air_date: '2026-10-26', poster_path: '/new-drama.jpg' };
    let advanceTime;
    const { helpers, files, setNow } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
      const target = new URL(url);
      if (target.hostname === 'movie.douban.com') return response(mode === 'malformed-douban' ? [null] : [{ id: show.doubanId, title: show.title, year: '2026', sub_title: '여름방학' }]);
      if (target.pathname === '/3/search/tv') {
        if (target.searchParams.get('query') !== '여름방학') return response({ total_pages: 1, results: [] });
        if (mode === 'malformed-result') return response({ total_pages: 1, results: [null] });
        if (mode === 'malformed-identity') return response({ total_pages: 1, results: [{ ...candidate, origin_country: {} }] });
        if (mode === 'malformed-pagination') return response({ total_pages: 'invalid', results: [candidate] });
        return response({ total_pages: 1, results: [candidate] });
      }
      if (target.pathname === '/3/tv/730003/external_ids') {
        advanceTime();
        return response({ id: 730003 });
      }
      throw new Error(`unexpected request ${target.href}`);
    } });
    advanceTime = () => setNow('2026-09-30T04:00:10.000Z');
    helpers.setEnrichmentDeadline(Date.parse('2026-09-30T04:00:10.000Z'));
    await helpers.enrichCoversFromTMDB([show]);
    const cached = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
    assert.notEqual(cached?.notFound, true);
    assert.equal(show.coverImg, 'https://static.yfsp.tv/poster.jpg');
    assert.equal(show.tmdbCoverPending, true);
  });
});

function tmdbPosterFixture(source, poster, { laterValid = false } = {}) {
  const direct = source.startsWith('direct');
  const season = source.startsWith('season');
  const id = direct ? 289763 : 6200;
  const title = direct ? '明天也要上班！' : `海报校验测试${season ? '第2季' : ''}`;
  const show = {
    id: 'poster-validation', title, year: 2026, mediaType: '电视剧', regional: '韩国',
    ...(season ? { tmdbSeriesId: id, tmdbUrl: `https://www.themoviedb.org/tv/${id}/season/2` } : {}),
  };
  const imageRows = [{ file_path: poster }, ...(laterValid ? [null, { file_path: '/verified-poster.jpg' }] : [])];
  const searchRow = path => ({ id, name: title, poster_path: path, first_air_date: '2026-01-01', origin_country: ['KR'] });
  return {
    show,
    fetchImpl: async url => {
      const path = new URL(url).pathname;
      if (path.endsWith('/external_ids')) return response({ id });
      if (path.includes('/search/')) return response({ results: source === 'search'
        ? [searchRow(poster), ...(laterValid ? [searchRow('/verified-poster.jpg')] : [])] : [] });
      if (path.endsWith('/images')) return response({ posters: imageRows });
      if (path.endsWith('/season/2')) return response({ season_number: 2, air_date: '2026-01-01',
        poster_path: source === 'season-detail' ? poster : null });
      if (path.endsWith(`/tv/${id}`)) return response({ id, name: direct ? title : '海报校验测试',
        poster_path: source === 'direct-detail' ? poster : null, origin_country: ['KR'] });
      throw new Error(`unexpected TMDB test URL: ${url}`);
    },
  };
}

test('TMDB direct detail IDs must match the requested entity before accepting its poster or external links', async () => {
  for (const invalidId of [777, '289763', { value: 289763 }]) {
    const externalIds = [];
    const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
      if (url.includes('/external_ids')) {
        const id = Number(new URL(url).pathname.split('/')[3]);
        externalIds.push(id);
        return response({ id });
      }
      if (url.includes('/search/')) return response({ results: [{ id: 289763, name: '明天也要上班！',
        poster_path: '/verified-poster.jpg', first_air_date: '2026-01-01', origin_country: ['KR'] }] });
      return response({ id: invalidId, name: '明天也要上班！', poster_path: '/wrong-entity.jpg' });
    } });
    const result = await helpers.searchTMDBImage({ title: '明天也要上班！', year: 2026, mediaType: '电视剧', regional: '韩国' });
    assert.equal(result.tmdbId, 289763);
    assert.equal(result.url, 'https://image.tmdb.org/t/p/original/verified-poster.jpg');
    assert.deepEqual(externalIds, [289763], 'only the verified entity may supply external IDs');
  }
});

test('malformed successful TMDB roots cannot establish a not-found cache or replace verified content', async () => {
  for (const payload of [null, false, 0, '', [], ['invalid']]) {
    const show = { id: 'malformed-tmdb-root', title: '明天也要上班！', year: 2026,
      mediaType: '电视剧', regional: '韩国',
      coverImg: 'https://image.tmdb.org/t/p/original/known-good.jpg', coverSource: 'tmdb' };
    const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
      fetchImpl: async () => response(payload),
    });
    assert.equal((await helpers.searchTMDBImage(show)).lookupState, 'unknown', JSON.stringify(payload));
    await helpers.enrichCoversFromTMDB([show]);
    assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/known-good.jpg');
    const cache = JSON.parse(files.get(join(dataDir, 'image_cache.json')));
    assert.equal(Object.hasOwn(cache, show.id), false, 'malformed success is not evidence for a negative cache');
  }
});

test('malformed TMDB identity fields stay retryable and cannot win a cover match', async t => {
  for (const malformedName of [true, false]) await t.test(malformedName ? 'object title' : 'object country and date', async () => {
    const show = { id: 'malformed-identity', title: '元数据测试韩剧', year: 2026, mediaType: '电视剧', regional: '韩国',
      category: 'korean_drama', coverImg: 'https://static.yfsp.tv/fallback.jpg' };
    let repaired = false;
    let searchRequests = 0;
    const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
      const target = new URL(url);
      if (target.pathname === '/3/search/tv') {
        searchRequests++;
        if (malformedName && !repaired) return response({ results: [{
          id: 730100, name: { malformed: true }, poster_path: '/wrong.jpg',
          origin_country: ['KR'], first_air_date: '2026-01-01',
        }] });
        if (!malformedName && !repaired) return response({ results: [
          { id: 730100, name: show.title, poster_path: '/wrong.jpg',
            origin_country: { country: 'US' }, first_air_date: { date: '1990-01-01' } },
          { id: 730101, name: show.title, poster_path: '/right.jpg',
            origin_country: ['KR'], first_air_date: '2026-01-01' },
        ] });
        return response({ results: [{ id: 730101, name: show.title, poster_path: '/right.jpg',
          origin_country: ['KR'], first_air_date: '2026-01-01' }] });
      }
      if (target.pathname === '/3/tv/730101/external_ids') return response({ id: 730101 });
      throw new Error(`unexpected TMDB request ${target.href}`);
    } });

    await helpers.enrichCoversFromTMDB([show]);
    const cachePath = join(dataDir, 'image_cache.json');
    let cache = JSON.parse(files.get(cachePath));
    if (malformedName) {
      assert.notEqual(cache[show.id]?.notFound, true, 'a malformed title cannot be treated as a reliable miss');
      const beforeRepair = searchRequests;
      repaired = true;
      await helpers.enrichCoversFromTMDB([show]);
      assert.ok(searchRequests > beforeRepair, 'the next run retries instead of being suppressed by a negative cache');
      cache = JSON.parse(files.get(cachePath));
    }
    assert.equal(cache[show.id].tmdbId, 730101);
    assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/right.jpg');
  });
});

test('TMDB HTTP 404 remains a confirmed miss rather than a malformed successful response', async () => {
  const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
    fetchImpl: async () => response(null, { status: 404 }),
  });
  const result = await helpers.searchTMDBImage({ title: '明天也要上班！', year: 2026, mediaType: '电视剧' });
  assert.equal(result.lookupState, 'not_found');
});

for (const source of ['direct-detail', 'direct-images', 'season-detail', 'season-images', 'search']) {
  test(`TMDB ${source} treats malformed poster paths as transient errors and retains a verified cover`, async () => {
    for (const poster of [{ bad: 'path' }, ['/coerced-poster.jpg'], 42, 'poster.jpg',
      'https://image.tmdb.org/poster.jpg', '/poster.jpg?size=1', '/bad\nposter.jpg', '/../poster.jpg']) {
      const fixture = tmdbPosterFixture(source, poster);
      const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: fixture.fetchImpl });
      const result = await helpers.searchTMDBImage(fixture.show);
      assert.equal(result.lookupState, 'unknown', `${source}: ${JSON.stringify(poster)}`);
      const coverImg = 'https://image.tmdb.org/t/p/original/known-good.jpg';
      const show = { ...fixture.show, coverImg, coverSource: 'tmdb' };
      await helpers.enrichCoversFromTMDB([show]);
      helpers.normalizeOutputShow(show);
      assert.equal(show.coverImg, coverImg, 'a malformed optional response must preserve the verified cover');
      const cache = JSON.parse(files.get(join(dataDir, 'image_cache.json')));
      assert.equal(Object.hasOwn(cache, show.id), false, 'malformed data must establish neither a positive nor negative cache');
    }
  });
}

for (const source of ['direct-images', 'season-images', 'search']) {
  test(`TMDB ${source} skips malformed poster rows before a valid later result`, async () => {
    const fixture = tmdbPosterFixture(source, 'not-a-relative-path', { laterValid: true });
    const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: fixture.fetchImpl });
    const result = await helpers.searchTMDBImage(fixture.show);
    assert.equal(result.url, 'https://image.tmdb.org/t/p/original/verified-poster.jpg');
  });
}

test('an empty TMDB images response remains a confirmed miss rather than malformed data', async () => {
  const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
    if (url.includes('/search/')) return response({ results: [] });
    if (url.includes('/images')) return response({ posters: [] });
    return response({ id: 289763, name: '明天也要上班！', poster_path: null });
  } });
  const result = await helpers.searchTMDBImage({ title: '明天也要上班！', year: 2026, mediaType: '电视剧' });
  assert.equal(result.lookupState, 'not_found');
});

test('non-season TMDB caches reject inconsistent entity pairs while preserving compatible legacy entries', async () => {
  const show = { id: 'direct-cache', title: '明天也要上班！', year: 2026, mediaType: '电视剧', regional: '韩国' };
  const cached = {
    ...show, matchedTitle: show.title, source: 'tmdb', version: 16,
    url: 'https://image.tmdb.org/t/p/original/cached.jpg',
    tmdbId: 289763, tmdbUrl: 'https://www.themoviedb.org/tv/289763',
    externalMetadataState: 'complete', externalMetadataCheckedAt: '2026-09-30T04:00:00Z',
  };
  const { helpers } = loadHelpers();
  assert.ok(helpers.isReusableTMDBCoverCache(cached, show));
  for (const tmdbId of [777, '289763', { value: 289763 }, 0, -1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(Boolean(helpers.isReusableTMDBCoverCache({ ...cached, tmdbId }, show)), false);
  }
  for (const field of ['tmdbId', 'tmdbUrl']) {
    const legacy = { ...cached };
    delete legacy[field];
    assert.ok(helpers.isReusableTMDBCoverCache(legacy, show), 'an absent legacy field alone must not invalidate a verified cover');
  }
  for (const consistent of [true, false]) {
    let detailCalls = 0;
    const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [show.id]: { ...cached, tmdbId: consistent ? 289763 : 777 } }) },
      fetchImpl: async url => {
        if (url.includes('/external_ids')) return response({ id: 289763 });
        detailCalls++;
        return response({ id: 289763, name: show.title, poster_path: '/refetched.jpg' });
      },
    });
    const actual = { ...show };
    await helpers.enrichCoversFromTMDB([actual]);
    assert.equal(detailCalls, consistent ? 0 : 1);
    assert.equal(actual.coverImg, consistent ? cached.url : 'https://image.tmdb.org/t/p/original/refetched.jpg');
    assert.equal(JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id].tmdbId, 289763);
  }
});

for (const source of ['Douban', 'Wikipedia']) {
  test(`${source} metadata arriving after the global deadline cannot replace verified content`, async () => {
    for (const phase of ['headers', 'json', 'within-budget']) {
      const show = {
        id: 'late-metadata', title: '预算校验测试剧', year: 2026, mediaType: '电视剧', regional: '韩国',
        coverImg: 'https://image.tmdb.org/t/p/original/verified.jpg',
        description: '来源确认的原有简介。', descriptionSource: 'yfsp',
        ...(source === 'Wikipedia' ? { wikipediaUrl: 'https://zh.wikipedia.org/wiki/预算校验测试剧' } : {}),
      };
      const before = { ...show };
      const data = source === 'Douban' ? [{ id: '1234567', title: show.title, year: '2026' }]
        : { extract: '本次接口返回的可靠新简介，正常预算内可以用于补充已有资料。' };
      let jsonCalls = 0;
      let cancelled = 0;
      const { helpers, setNow } = loadHelpers({
        date: '2026-09-30T04:00:00Z', setTimeoutImpl: (fn, delay) => { if (delay < 1000) fn(); return 0; },
        fetchImpl: async () => {
          if (phase === 'headers') setNow('2026-09-30T04:00:02Z');
          return {
            ...response(data), body: { cancel: async () => { cancelled++; } },
            json: async () => {
              jsonCalls++;
              if (phase === 'json') setNow('2026-09-30T04:00:02Z');
              return data;
            },
          };
        },
      });
      helpers.setEnrichmentDeadline(Date.parse('2026-09-30T04:00:01Z'));
      if (source === 'Douban') await helpers.enrichDoubanLinks([show]);
      else await helpers.enrichDescriptions([show]);
      if (phase === 'within-budget') {
        if (source === 'Douban') assert.equal(show.doubanUrl, 'https://movie.douban.com/subject/1234567/');
        else assert.equal(show.descriptionSource, 'wikipedia');
      } else assert.deepEqual(show, before, 'expired metadata must leave the verified snapshot unchanged');
      if (phase === 'headers') {
        assert.equal(jsonCalls, 0, 'an expired response body must not be read');
        assert.equal(cancelled, 1, 'the unread body must be released');
      }
    }
  });
}

function tmdbDescriptionFixture(season = false) {
  const title = `来源简介测试${season ? '第2季' : ''}`;
  return {
    show: { id: 'description-proof', title, year: 2026, mediaType: '电视剧', regional: '韩国',
      description: '此前来源确认的可靠简介。', descriptionSource: 'yfsp' },
    cached: {
      title, matchedTitle: title, year: 2026, mediaType: '电视剧', source: 'tmdb', version: 16,
      url: 'https://image.tmdb.org/t/p/original/description.jpg', tmdbId: 123,
      tmdbUrl: `https://www.themoviedb.org/tv/123${season ? '/season/2' : ''}`,
      ...(season ? { matchedSeriesTitle: '来源简介测试', tmdbSeriesId: 123, tmdbSeasonNumber: 2, tmdbSeasonId: 456 } : {}),
    },
  };
}

for (const season of [false, true]) {
  test(`TMDB ${season ? 'season' : 'series'} synopsis identity must match the requested subject`, async () => {
    const goodId = season ? 456 : 123;
    for (const id of [999, String(goodId), undefined, goodId]) {
      const { show, cached } = tmdbDescriptionFixture(season);
      const before = { ...show };
      const overview = id === goodId ? '经过主体核验的新剧情简介，保留节目本身的故事和人物信息。' : '错误实体的血腥丧尸剧情，不应进入已有节目。';
      const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
        initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [show.id]: cached }) },
        fetchImpl: async () => response({ id, ...(season ? { season_number: 2 } : {}), overview }),
      });
      await helpers.enrichDescriptions([show]);
      if (id === goodId) {
        assert.equal(show.description, overview);
        assert.equal(show.descriptionSource, 'tmdb');
        if (season) assert.equal(show.descriptionTmdbSeasonUrl, cached.tmdbUrl);
      } else {
        assert.deepEqual(show, before);
        assert.equal(helpers.isEligibleKDrama(show), true, 'wrong-entity prose must not establish a hard content exclusion');
      }
    }
  });
}

test('malformed season overviews cannot certify an empty synopsis or erase legacy content', async () => {
  for (const payload of [{ overview: {} }, {}]) {
    const { show, cached } = tmdbDescriptionFixture(true);
    show.description = '此前保留的历史剧情简介，只有取得正确且完整的季响应后才可以迁移。'.repeat(4);
    show.descriptionSource = 'tmdb';
    const before = { ...show };
    const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [show.id]: cached }) },
      fetchImpl: async () => response({ id: 456, season_number: 2, ...payload }),
    });
    await helpers.enrichDescriptions([show]);
    assert.deepEqual(show, before);
  }
});

function homepageFixture(id = 'mirror-show') {
  return { data: { list: [{ name: '电视剧', list: [{
    mediaKey: id, title: '备用源测试剧', mediaType: '电视剧', regional: '韩国',
    score: 8, playCount: 100000, publishTime: '2026-10-29T00:00:00Z',
    coverImgUrl: 'https://static.yfsp.tv/mirror.jpg',
  }] }] } };
}

function healthyHomepageFixture(id) {
  const data = homepageFixture(id);
  data.data.list.push({ name: '综艺', list: [{
    mediaKey: `${id}-variety`, title: '备用源测试综艺', mediaType: '综艺', regional: '大陆',
    score: 8, playCount: 100000, publishTime: '2026-10-29T00:00:00Z',
    contentType: '真人秀·喜剧', coverImgUrl: 'https://static.yfsp.tv/mirror-variety.jpg',
  }] });
  return data;
}

test('homepage scraping switches from a blocked API to the official mirror and reuses it', async () => {
  const requests = [];
  const { helpers } = loadHelpers({ fetchImpl: async (url, options) => {
    requests.push({ url: new URL(url), headers: options.headers });
    return ['api.kubb.tv', 'api.yfsp.tv'].includes(new URL(url).hostname)
      ? response(null, { status: 403 }) : response(homepageFixture());
  } });
  assert.ok(await helpers.fetchPage(1, 0));
  assert.ok(await helpers.fetchPage(2, 1));
  assert.deepEqual(requests.map(request => request.url.hostname), ['api.kubb.tv', 'api.yfsp.tv', 'api.iyf.tv', 'api.iyf.tv']);
  assert.equal(requests[0].headers.Referer, 'https://www.kubb.tv/');
  assert.equal(requests[2].headers.Referer, 'https://www.iyf.tv/');
  assert.equal(requests[3].url.pathname, '/api/list/index');
  assert.equal(requests[3].url.searchParams.get('page'), '2');
  assert.equal(requests[3].url.searchParams.get('isn'), '1');
});

test('homepage scraping falls back on malformed responses and can return to a recovered primary', async () => {
  for (const bad of [null, { data: { code: 1, info: [] } }, { data: { list: [] } }]) {
    const requests = [];
    const { helpers } = loadHelpers({ fetchImpl: async url => {
      const host = new URL(url).hostname;
      requests.push(host);
      if (requests.length === 1) return response(bad);
      if (requests.length === 3) return response(null, { status: 503 });
      return response(homepageFixture());
    } });
    assert.ok(await helpers.fetchPage(1));
    assert.ok(await helpers.fetchPage(2));
    assert.ok(await helpers.fetchPage(3));
    assert.deepEqual(requests, ['api.kubb.tv', 'api.yfsp.tv', 'api.yfsp.tv', 'api.kubb.tv', 'api.kubb.tv']);
  }
});

test('homepage failover shares the original page deadline and rejects late success', async () => {
  for (const elapsed of [9000, 15001]) {
    const timers = [];
    let calls = 0;
    const date = '2026-10-29T00:00:00Z';
    const { helpers, setNow } = loadHelpers({
      date,
      setTimeoutImpl: (fn, delay) => { timers.push(delay); return 0; },
      fetchImpl: async () => {
        if (++calls === 1) {
          setNow(new Date(Date.parse(date) + elapsed).toISOString());
          return response(null, { status: 503 });
        }
        return response(homepageFixture());
      },
    });
    const result = await helpers.fetchPage(1);
    assert.equal(Boolean(result), elapsed < 15000);
    assert.deepEqual(timers, elapsed < 15000 ? [7500, 6000] : [7500]);
    assert.equal(calls, elapsed < 15000 ? 2 : 1);
  }
  const { helpers, setNow } = loadHelpers({
    date: '2026-10-29T00:00:00Z',
    fetchImpl: async () => {
      setNow('2026-10-29T00:00:16Z');
      return response(homepageFixture());
    },
  });
  assert.equal(await helpers.fetchPage(1), null);
});

test('a blocked primary with a healthy mirror produces fresh data while total failure stays degraded', async () => {
  for (const mirrorHealthy of [true, false]) {
    const previous = {
      lastUpdated: '2026-10-21T00:00:00Z', stats: { totalScraped: 30 },
      koreanDramas: [], chineseVariety: [], otherDramas: [],
    };
    let mirrorCalls = 0;
    const date = '2026-10-29T00:00:00.000Z';
    const { helpers, files } = loadHelpers({
      date, initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
      fetchImpl: async url => {
        const parsed = new URL(url);
        if (mirrorHealthy && parsed.hostname === 'api.iyf.tv') {
          if (parsed.pathname.includes('/index')) mirrorCalls++;
          return response(healthyHomepageFixture(`mirror-${parsed.searchParams.get('isn')}-${parsed.searchParams.get('page')}`));
        }
        return response(null, { status: 403 });
      },
    });
    await helpers.main();
    const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
    assert.equal(published.sourceStatus, mirrorHealthy ? 'healthy' : 'degraded');
    assert.equal(published.lastUpdated, mirrorHealthy ? date : previous.lastUpdated);
    assert.equal(published.sourcePagesSucceeded, mirrorHealthy ? 30 : 0);
    assert.equal(mirrorCalls, mirrorHealthy ? 30 : 0);
    assert.equal(published.generatedAt, date);
  }
});

test('homepage scraping stops after the first pages are rejected by both hosts', async () => {
  const previous = { lastUpdated: '2026-10-21T00:00:00Z', stats: { totalScraped: 30 }, koreanDramas: [], chineseVariety: [], otherDramas: [] };
  let homepageCalls = 0;
  const { helpers, files } = loadHelpers({
    date: '2026-10-29T00:00:00.000Z',
    initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    fetchImpl: async url => {
      if (new URL(url).pathname.includes('/index')) homepageCalls++;
      return response(null, { status: 403 });
    },
  });
  await helpers.main();
  assert.equal(homepageCalls, 12, 'four blocked pages on every official host are enough evidence to skip the remaining 26 pages');
  assert.equal(JSON.parse(files.get(join(dataDir, 'shows.json'))).sourceStatus, 'degraded');
});

test('a runner blocked by both homepage hosts refreshes from verified title searches without losing other dramas', async () => {
  const previous = { lastUpdated: '2026-10-21T00:00:00Z', stats: { totalScraped: 38 } };
  for (const [category, count, mediaType, regional] of [
    ['koreanDramas', 12, '电视剧', '韩国'], ['chineseVariety', 30, '综艺', '大陆'], ['otherDramas', 1, '电视剧', '欧美'],
  ]) {
    previous[category] = Array.from({ length: count }, (_, index) => ({
      id: `${category}-${index}`, title: `${category}搜索回退节目${index}`, year: 2026,
      mediaType, regional, score: 8, playCount: 100000, isSerial: true, isComplete: false,
      scrapedAt: previous.lastUpdated, publishTime: '2026-09-01', updateStatus: '更新到03',
      description: '保留此前经来源确认的节目简介。喜剧、搞笑、爆笑、旅行、美食、真人秀、治愈、轻松。', descriptionSource: 'tmdb',
      coverImg: 'https://image.tmdb.org/t/p/original/retained.jpg',
      yfspUrl: `https://www.yfsp.tv/play/${category}-${index}`,
      primaryUrl: `https://www.yfsp.tv/play/${category}-${index}`,
    }));
  }
  const targets = new Map([...previous.koreanDramas, ...previous.chineseVariety].map(show => [show.title, show]));
  const date = '2026-10-29T00:00:00.000Z';
  const { helpers, files } = loadHelpers({
    date, initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    fetchImpl: async url => {
      const title = new URL(url).searchParams.get('tags');
      const show = targets.get(title);
      if (!show) return response(null, { status: 403 });
      return response({ data: { info: [{ result: [{
        contxt: show.id, title: show.title, atypeName: show.mediaType, regional: show.regional,
        score: '8.1', hot: 200000, postTime: '2026-09-01', lastName: '更新到05',
        imgPath: 'https://static.yfsp.tv/search.jpg', isSerial: true,
      }] }] } });
    },
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.equal(published.sourceStatus, 'healthy');
  assert.equal(published.sourceKind, 'search');
  assert.equal(published.sourcePagesSucceeded, 0);
  assert.equal(published.sourceSearchMatched, 42);
  assert.equal(published.lastUpdated, date);
  assert.equal(published.otherDramas[0].id, previous.otherDramas[0].id);
  const refreshed = published.koreanDramas.find(show => show.id === previous.koreanDramas[0].id);
  assert.equal(refreshed.playCount, 200000);
  assert.equal(refreshed.currentEpisode, 5);
  assert.equal(refreshed.description, previous.koreanDramas[0].description);
  assert.equal(refreshed.coverImg, previous.koreanDramas[0].coverImg);
  assert.equal(refreshed.scrapedAt, date);
  assert.equal(refreshed.sourceSearchCheckedAt, date, 'the search attempt is remembered so later runs can rotate targets');
});

test('the last free model that produced valid AI scores is reused by the next run and kept private', async () => {
  const previous = { lastUpdated: '2026-10-21T00:00:00Z', stats: { totalScraped: 38 }, aiPreferredModel: 'vendor/kept:free' };
  for (const [category, count, mediaType, regional] of [
    ['koreanDramas', 12, '电视剧', '韩国'], ['chineseVariety', 30, '综艺', '大陆'], ['otherDramas', 1, '电视剧', '欧美'],
  ]) {
    previous[category] = Array.from({ length: count }, (_, index) => ({
      id: `${category}-${index}`, title: `${category}模型粘滞节目${index}`, year: 2026,
      mediaType, regional, score: 8, playCount: 100000, isSerial: true, isComplete: false,
      scrapedAt: previous.lastUpdated, publishTime: '2026-09-01', updateStatus: '更新到03',
      description: '保留此前经来源确认的节目简介。喜剧、搞笑、爆笑、旅行、美食、真人秀、治愈、轻松。', descriptionSource: 'tmdb',
      coverImg: 'https://image.tmdb.org/t/p/original/retained.jpg',
      yfspUrl: `https://www.yfsp.tv/play/${category}-${index}`,
      primaryUrl: `https://www.yfsp.tv/play/${category}-${index}`,
    }));
  }
  const targets = new Map([...previous.koreanDramas, ...previous.chineseVariety].map(show => [show.title, show]));
  const aiModels = [];
  const { helpers, files } = loadHelpers({
    date: '2026-10-29T00:00:00.000Z',
    env: { OPENROUTER_API_KEY: 'or-test-key' },
    initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    fetchImpl: async (url, options) => {
      if (String(url).startsWith('https://openrouter.ai/')) {
        const body = JSON.parse(options.body);
        aiModels.push(body.model);
        const ids = body.response_format.json_schema.schema.properties.results.items.properties.id.enum;
        return response({ model: body.model, choices: [{ message: { content: JSON.stringify({
          results: ids.map(id => ({ id, recommendationScore100: 80, recommendationLevel: 'strong', r: '沿用模型' })),
        }) } }] });
      }
      const title = new URL(url).searchParams.get('tags');
      const show = targets.get(title);
      if (!show) return response(null, { status: 403 });
      return response({ data: { info: [{ result: [{
        contxt: show.id, title: show.title, atypeName: show.mediaType, regional: show.regional,
        score: '8.1', hot: 200000, postTime: '2026-09-01', lastName: '更新到05',
        imgPath: 'https://static.yfsp.tv/search.jpg', isSerial: true,
      }] }] } });
    },
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.ok(aiModels.length > 0);
  assert.ok(aiModels.every(model => model === 'vendor/kept:free'), 'a run should start with the previously successful free model instead of a random router pick');
  assert.equal(published.aiPreferredModel, 'vendor/kept:free');
});

function searchSnapshotFixture(count = 30) {
  return Object.fromEntries(['koreanDramas', 'chineseVariety'].map((category, group) => [category,
    Array.from({ length: count }, (_, index) => ({
      id: `${category}-${index}`, title: `${category}独立验证${index}`, year: 2026,
      mediaType: group ? '综艺' : '电视剧', regional: group ? '大陆' : '韩国',
      yfspUrl: `https://www.yfsp.tv/play/${category}-${index}`,
    })),
  ]));
}

function searchSnapshotResponse(show, extra = {}) {
  return response({ data: { info: [{ result: show ? [{
    contxt: show.id, title: show.title, atypeName: show.mediaType, regional: show.regional,
    postTime: '2026-01-01', imgPath: 'https://static.yfsp.tv/fallback.jpg', ...extra,
  }] : [] }] } });
}

test('search snapshot caps each category, bounds concurrency, and requires both category and total coverage', async () => {
  for (const [count, onlyKorean, expectedHealthy] of [[45, false, true], [30, true, false], [10, false, false]]) {
    const previous = searchSnapshotFixture(count);
    const byTitle = new Map(Object.values(previous).flat().map(show => [show.title, show]));
    let active = 0;
    let peak = 0;
    const requested = new Set();
    const { helpers } = loadHelpers({ fetchImpl: async url => {
      const show = byTitle.get(new URL(url).searchParams.get('tags'));
      requested.add(show?.id);
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return searchSnapshotResponse(onlyKorean && show?.regional !== '韩国' ? null : show);
    } });
    const result = await helpers.fetchSearchSnapshot(previous);
    assert.equal(result.healthy, expectedHealthy);
    assert.equal(result.targetCount, Math.min(30, count) * 2);
    assert.equal(result.shows.size, Math.min(30, count) * (onlyKorean ? 1 : 2));
    assert.ok(peak <= 3, `peak concurrency ${peak}`);
    assert.ok(requested.size <= 60);
  }
});

test('search snapshot rejects late results and does not launch more work after its deadline', async () => {
  const previous = searchSnapshotFixture();
  const byTitle = new Map(Object.values(previous).flat().map(show => [show.title, show]));
  const date = '2026-10-29T00:00:00Z';
  let calls = 0;
  const { helpers, setNow } = loadHelpers({ date, fetchImpl: async url => {
    calls++;
    setNow('2026-10-29T00:00:03Z');
    return searchSnapshotResponse(byTitle.get(new URL(url).searchParams.get('tags')));
  } });
  const result = await helpers.fetchSearchSnapshot(previous, { deadline: Date.parse(date) + 2000 });
  assert.equal(result.healthy, false);
  assert.equal(result.shows.size, 0);
  assert.ok(calls <= 3);
});

test('search snapshot preserves absent numeric fields and retains explicit source zero', async () => {
  const previous = searchSnapshotFixture(1);
  const byTitle = new Map(Object.values(previous).flat().map(show => [show.title, show]));
  for (const numeric of [{}, { score: 0, hot: 0 }, { score: {}, hot: [] }]) {
    const { helpers } = loadHelpers({ fetchImpl: async url =>
      searchSnapshotResponse(byTitle.get(new URL(url).searchParams.get('tags')), { cid: '剧情', ...numeric }) });
    const result = await helpers.fetchSearchSnapshot(previous);
    const observed = [...result.shows.values()][0];
    const merged = helpers.mergePreviousShowState(observed, { ...observed, score: 8.5, playCount: 12345, contentType: '喜剧·爱情' });
    assert.equal(merged.score, numeric.score === 0 ? 0 : 8.5);
    assert.equal(merged.playCount, numeric.hot === 0 ? 0 : 12345);
    assert.equal(merged.contentType, '喜剧·爱情', 'a broad catalog category must not replace missing detailed genres');
  }
});

test('first-seen dates follow show identity and expire after their own first observation', async () => {
  const observedAt = '2026-10-13T04:00:00.000Z';
  const oldFirstSeen = '2026-08-01T04:00:00.000Z';
  const changedIdFirstSeen = '2026-10-01T04:00:00.000Z';
  const previousShow = (id, title, extra = {}) => ({
    id, title, mediaType: '电视剧', category: 'korean_drama', regional: '韩国', year: 2026,
    score: 8, playCount: 100000, coverImg: 'https://image.tmdb.org/t/p/original/identity.jpg',
    primaryUrl: `https://www.yfsp.tv/play/${id}`, yfspUrl: `https://www.yfsp.tv/play/${id}`,
    firstSeenAt: oldFirstSeen, scrapedAt: '2026-10-12T04:00:00.000Z', ...extra,
  });
  const previous = {
    lastUpdated: '2026-10-12T04:00:00.000Z', stats: { totalScraped: 30 },
    koreanDramas: [
      previousShow('old-remake', '跨年翻拍测试剧', { year: 2023 }),
      previousShow('same-id', '旧名称测试剧'),
      previousShow('old-id', '换源身份测试剧', { firstSeenAt: changedIdFirstSeen }),
      previousShow('invalid-date', '无效日期测试剧', { firstSeenAt: 'invalid-date' }),
      previousShow('future-date', '未来日期测试剧', { firstSeenAt: '2027-01-01T00:00:00.000Z' }),
      previousShow('same-id-new-season', '季身份测试剧第1季', { description: '上一季可靠简介', descriptionSource: 'tmdb' }),
    ],
    chineseVariety: [previousShow('old-variety', '同名类型测试剧', { mediaType: '综艺', category: 'variety' })],
    otherDramas: [previousShow('old-region', '同名地区测试剧', { regional: '大陆', category: 'other_drama' })],
  };
  const current = [
    ['new-region', '同名地区测试剧'], ['new-type', '同名类型测试剧'], ['new-remake', '跨年翻拍测试剧'],
    ['same-id', '新名称测试剧'], ['new-id', '换源身份测试剧！'],
    ['invalid-date', '无效日期测试剧'], ['future-date', '未来日期测试剧'],
    ['same-id-new-season', '季身份测试剧第2季'],
  ].map(([mediaKey, title]) => ({
    mediaKey, title, mediaType: '电视剧', regional: '韩国', publishTime: '2026-10-12T00:00:00Z',
    score: 8, playCount: 100000, coverImgUrl: 'https://static.yfsp.tv/identity.jpg',
  }));
  let homepageCalls = 0;
  const { helpers, files, setNow } = loadHelpers({
    date: observedAt,
    initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    env: DISCOVERY_AI_ENV, fetchImpl: approvingDiscoveryAI(async url => {
      if (url.includes('api.yfsp.tv/api/list/index') && ++homepageCalls === 1) {
        return response({ data: { list: [{ name: '电视剧', list: current }] } });
      }
      return response(null, { status: 503 });
    }),
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  const byId = new Map(published.koreanDramas.map(show => [show.id, show]));
  for (const id of ['new-region', 'new-type', 'new-remake', 'invalid-date', 'future-date', 'same-id-new-season']) {
    assert.equal(byId.get(id)?.firstSeenAt, observedAt, id);
    assert.equal(byId.get(id)?.isNew, true, id);
  }
  assert.equal(byId.get('same-id')?.firstSeenAt, oldFirstSeen);
  assert.equal(byId.get('same-id')?.isNew, false);
  assert.equal(byId.get('new-id')?.firstSeenAt, changedIdFirstSeen);
  assert.equal(byId.get('new-id')?.isNew, true);
  assert.equal(byId.get('same-id-new-season')?.title, '季身份测试剧第2季');
  assert.notEqual(byId.get('same-id-new-season')?.description, '上一季可靠简介');

  setNow('2026-11-13T04:00:00.000Z');
  await helpers.main();
  const later = JSON.parse(files.get(join(dataDir, 'shows.json')));
  for (const id of ['invalid-date', 'future-date']) {
    const show = later.koreanDramas.find(show => show.id === id);
    assert.equal(show?.firstSeenAt, observedAt, id);
    assert.equal(show?.isNew, false, `${id}: a repaired timestamp must expire normally`);
  }
});

test('the same source ID cannot transfer old metadata across explicit identity conflicts', () => {
  const { helpers } = loadHelpers();
  const previous = { id: 'reused-id', title: '季身份测试剧第1季', mediaType: '电视剧', regional: '韩国', year: 2025,
    description: '上一季简介', descriptionSource: 'tmdb', coverImg: 'https://image.tmdb.org/t/p/original/old.jpg',
    tmdbUrl: 'https://www.themoviedb.org/tv/123/season/1', scrapedAt: '2026-09-29T00:00:00Z' };
  for (const patch of [{ title: '季身份测试剧第2季' }, { regional: '大陆' }, { mediaType: '综艺' }]) {
    const current = helpers.normalizeItem({ mediaKey: previous.id, title: previous.title, mediaType: '电视剧', regional: '韩国',
      publishTime: '2026-01-01', coverImgUrl: 'https://static.yfsp.tv/new.jpg', ...patch });
    assert.equal(helpers.sameShowIdentity(previous, current), false);
    const retained = new Map([[current.id, current]]);
    helpers.restorePreviousCategory(retained, [previous], 'korean_drama', '电视剧', helpers.scoreKDrama, 'disc_kd');
    assert.equal(retained.get(current.id).title, current.title);
    assert.equal(retained.get(current.id).coverImg, current.coverImg);
    assert.equal(retained.get(current.id).tmdbUrl, undefined);
    assert.notEqual(retained.get(current.id).description, previous.description);
  }
  assert.equal(helpers.sameShowIdentity(previous, { ...previous, title: '来源新译名' }), true);
  assert.equal(helpers.sameShowIdentity({ ...previous, mediaType: '综艺' }, { ...previous, mediaType: '综艺', year: 2026 }), true);
});

test('malformed discovery and metadata rows cannot hide later valid results', async () => {
  const variety = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [
    { title: {}, atypeName: '电视剧', regional: '韩国' },
    { title: '容错旅行测试剧', atypeName: '电视剧', regional: '韩国', postTime: '2026-08-01', score: 8, hot: 100000, contxt: 'valid-drama' },
  ] }] } }) });
  const discovered = await variety.helpers.discoverNewKDramas(new Map(), new Map());
  assert.deepEqual(Array.from(discovered, show => show.id), ['valid-drama']);

  const douban = loadHelpers({ fetchImpl: async () => response([null,
    { id: '123450', title: '容错元数据测试剧', year: { toString: 'invalid' } },
    { id: { toString: 'invalid' }, title: '容错元数据测试剧', year: '2026' },
    { id: '123456', title: '容错元数据测试剧', year: '2026' },
  ]) });
  assert.equal((await douban.helpers.searchDoubanSubject({ title: '容错元数据测试剧', year: 2026, mediaType: '电视剧' }))?.doubanId, '123456');

  const tmdb = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
    if (url.includes('/search/tv?')) return response({ results: [null,
      { id: { toString: 'invalid' }, name: '容错元数据测试剧', poster_path: '/bad.jpg' },
      { id: 123455, name: '容错元数据测试剧', poster_path: { toString: 'invalid' } },
      { id: 123456, name: '容错元数据测试剧', first_air_date: '2026-08-01', origin_country: ['KR'], poster_path: '/valid.jpg' },
    ] });
    if (url.includes('/tv/123456/external_ids')) return response({});
    assert.fail(`unexpected URL: ${url}`);
  } });
  assert.equal((await tmdb.helpers.searchTMDBImage({ title: '容错元数据测试剧', year: 2026, mediaType: '电视剧', regional: '韩国' }))?.tmdbId, 123456);

  const malformedOnly = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async () => response({ results: [null, { id: { toString: 'invalid' } }] }) });
  assert.equal((await malformedOnly.helpers.searchTMDBImage({ title: '错误响应测试剧', year: 2026, mediaType: '电视剧' })).lookupState, 'unknown', 'invalid rows cannot establish a negative cache entry');
});

test('YFSP search skips incomplete and malformed matching rows before ranking usable pages', async () => {
  const show = { title: '搜索坏行测试剧', year: 2026, mediaType: '电视剧', regional: '韩国' };
  const candidate = { title: show.title, atypeName: show.mediaType, regional: show.regional, postTime: '2026-08-01' };
  for (const badKey of [undefined, {}, 'bad\ud800']) {
    const { helpers } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [
      { ...candidate, hot: 9000000, contxt: badKey },
      { ...candidate, hot: 100000, contxt: 'valid-search-row' },
    ] }] } }) });
    const found = await helpers.searchYfspTitle(show);
    assert.equal(found.url, 'https://www.kubb.tv/play/valid-search-row', `invalid content key: ${typeof badKey}`);
  }
});

test('malformed-only YFSP responses remain retryable while a real empty search is negative-cached', async () => {
  const show = { id: 'bad-search', title: '搜索错误响应测试剧', year: 2026, mediaType: '电视剧', regional: '韩国', isComplete: true };
  let malformed = true;
  let searches = 0;
  const { helpers, setNow } = loadHelpers({ fetchImpl: async () => {
    searches++;
    return response({ data: { info: [{ result: malformed ? [null, { title: {}, contxt: 'bad-title' }] : [] }] } });
  } });
  await helpers.enrichMissingYfspLinks([show]);
  assert.equal(show.yfspLookupState, 'unknown', 'invalid rows cannot prove that the show does not exist');
  malformed = false;
  setNow('2026-10-01T04:00:00Z');
  await helpers.enrichMissingYfspLinks([show]);
  assert.equal(searches, 2, 'a recovered response must be retried after the shorter unknown TTL');
  assert.equal(show.yfspLookupState, 'not_found', 'a valid empty result still establishes a negative lookup');
});

test('Unicode text limits preserve complete characters and malformed titles cannot abort YFSP searches', async () => {
  const queries = [];
  const { helpers } = loadHelpers({ fetchImpl: async url => {
    queries.push(new URL(url).searchParams.get('tags'));
    return response({ data: { info: [{ result: [] }] } });
  } });
  const show = helpers.normalizeItem({
    mediaKey: 'unicode-title', title: `${'剧'.repeat(199)}🎬`, mediaType: '电视剧', regional: '韩国',
    description: `${'介'.repeat(1999)}🎬`,
  });
  assert.equal(show.title.isWellFormed(), true, 'a 200-unit title limit cannot leave half an emoji');
  assert.equal(show.description.isWellFormed(), true, 'synopsis truncation must also preserve complete characters');
  await helpers.searchYfspTitle(show);
  await helpers.searchYfspTitle({ ...show, title: '坏编码\ud800标题' });
  assert.equal(queries.length, 2);
  assert.ok(queries.every(query => query.isWellFormed()), 'free text must be repaired before it reaches URI encoding');
});

test('a malformed discovery identifier cannot hide later valid rows', async () => {
  const candidate = { atypeName: '电视剧', regional: '韩国', postTime: '2026-08-01', score: 8, hot: 100000 };
  const { helpers } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [
    { ...candidate, title: '损坏编码剧', contxt: 'bad\ud800' },
    { ...candidate, title: '正常节目剧', contxt: 'valid' },
  ] }] } }) });
  assert.deepEqual(Array.from(await helpers.discoverNewKDramas(new Map(), new Map()), show => show.id), ['valid']);
  const rows = helpers.normalizeCatalogRows([
    catalogRow('bad\ud800', '损坏编码综艺', '综艺', '大陆'), catalogRow('valid', '正常综艺', '综艺', '大陆'),
  ], { mediaType: '综艺', regional: '大陆' });
  assert.deepEqual(Array.from(rows, show => show.id), ['valid']);
});

for (const withAI of [false, true]) {
  test(`sourced hard exclusions survive longer TMDB descriptions ${withAI ? 'before AI discovery' : 'without AI'}`, async () => {
    const item = {
      mediaKey: 'sourced-risk', title: '来源风险测试剧', mediaType: '电视剧', regional: '韩国',
      publishTime: '2026-09-01', contentType: '悬疑', description: '血腥丧尸题材。',
      score: 8, playCount: 100000, coverImgUrl: 'https://static.yfsp.tv/risk.jpg',
    };
    const cached = {
      title: item.title, year: 2026, mediaType: '电视剧', source: 'tmdb', version: 16,
      url: 'https://image.tmdb.org/t/p/original/risk.jpg', matchedTitle: item.title,
      tmdbId: 123456, tmdbUrl: 'https://www.themoviedb.org/tv/123456',
    };
    let pages = 0;
    const discoveryIds = [];
    const { helpers, files } = loadHelpers({
      env: { TMDB_TOKEN: 'test-token', ...(withAI ? { OPENROUTER_API_KEY: 'test-token' } : {}) },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [item.mediaKey]: cached }) },
      fetchImpl: async (url, options) => {
        if (url.includes('api.yfsp.tv/api/list/index') && ++pages === 1) return response({ data: { list: [{ name: '电视剧', list: [item] }] } });
        if (url.includes('/tv/123456?language=')) return response({ id: 123456, overview: '一群昔日的好友在城市相遇，开始寻找失散已久的同伴。他们齐心协力破解难题，在冒险中重建信任，也经历了许多意想不到的转折。' });
        if (url.includes('/play/sourced-risk')) return response({}, { html: `<title>${item.title}-免费在线观看</title>` });
        if (url.includes('openrouter.ai')) {
          const request = JSON.parse(options.body);
          const schema = request.response_format.json_schema;
          const ids = schema.schema.properties.results.items.properties.id.enum;
          if (schema.name === 'iyf_discovery') discoveryIds.push(...ids);
          return response({ choices: [{ message: { content: JSON.stringify({ results: ids.map(id => ({
            id, ok: true, recommendationScore100: 80, recommendationLevel: 'strong', r: '适合', d: '更多资料待补充。',
          })) }) } }] });
        }
        return response(null, { status: 503 });
      },
    });
    await helpers.main();
    const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
    assert.equal(published.koreanDramas.some(show => show.id === item.mediaKey), false, 'metadata prose cannot erase a sourced exclusion');
    assert.equal(discoveryIds.includes(item.mediaKey), false, 'a hard source rejection must not be delegated to AI');
  });
}

test('description upgrades retain sourced exclusion evidence without treating AI copy as facts', async () => {
  const sourceDescription = '血腥丧尸题材。';
  const sourceOverview = '几位好友踏上寻找旧日同伴的旅途，在城市间往返并解决许多难题，逐渐重建信任和友谊。';
  const wikiOverview = sourceOverview.repeat(3);
  const cached = id => ({
    title: `简介升级测试${id}`, year: 2026, mediaType: '电视剧', source: 'tmdb', version: 16,
    url: `https://image.tmdb.org/t/p/original/${id}.jpg`, matchedTitle: `简介升级测试${id}`,
    tmdbId: id, tmdbUrl: `https://www.themoviedb.org/tv/${id}`,
  });
  const { helpers } = loadHelpers({
    env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({
      yfsp: cached(123451), tmdb: cached(123452), ai: cached(123453),
    }) },
    fetchImpl: async url => url.includes('wikipedia.org')
      ? response({ extract: wikiOverview })
      : response({ id: Number(new URL(url).pathname.split('/').pop()), overview: url.includes('/123452?') ? sourceDescription : sourceOverview }),
  });
  const shows = ['yfsp', 'tmdb', 'ai'].map((descriptionSource, index) => ({
    id: descriptionSource, title: `简介升级测试${123451 + index}`, year: 2026, mediaType: '电视剧', regional: '韩国',
    description: descriptionSource === 'tmdb' ? '' : sourceDescription, descriptionSource,
    ...(descriptionSource === 'tmdb' ? { wikipediaUrl: 'https://zh.wikipedia.org/wiki/简介升级' } : {}),
  }));
  await helpers.enrichDescriptions(shows);
  assert.equal(shows[0].description, sourceOverview, 'a longer sourced synopsis may still improve display copy');
  assert.equal(shows[1].description, wikiOverview, 'Wikipedia may still replace a shorter TMDB synopsis');
  assert.equal(helpers.isEligibleKDrama(shows[0]), false, 'the original YFSP exclusion remains authoritative');
  assert.equal(helpers.isEligibleKDrama(shows[1]), false, 'a newly fetched TMDB exclusion survives the later Wikipedia upgrade');
  assert.equal(helpers.isEligibleKDrama(shows[2]), true, 'discarded AI copy must not create source exclusion evidence');
  assert.equal(JSON.stringify(shows).includes('_sourcedHardExclusion'), false, 'derived review evidence stays out of published records');
});

test('retiring an unverified series synopsis does not preserve its content as season evidence', async () => {
  for (const overview of ['第二季讲述伙伴重逢后的轻松日常。', '']) {
    const { helpers } = loadHelpers({
      env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: seasonCache() }) },
      fetchImpl: async () => response({ season_number: 2, overview }),
    });
    const show = {
      id: 'show', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国',
      description: '错误系列的血腥丧尸简介。', descriptionSource: 'tmdb',
    };
    await helpers.enrichDescriptions([show]);
    assert.equal(show.description, overview);
    assert.equal(helpers.isEligibleKDrama(show), true, 'retired text did not prove facts about the requested season');
  }
});

test('malformed numeric homepage fields cannot abort publication or replace previous source facts', async () => {
  const previous = {
    lastUpdated: '2026-10-12T04:00:00.000Z', stats: { totalScraped: 30 }, chineseVariety: [], otherDramas: [],
    koreanDramas: [{
      id: 'malformed-score', title: '坏分值测试韩剧', mediaType: '电视剧', category: 'korean_drama', regional: '韩国',
      year: 2026, score: 8.5, playCount: 200000, scrapedAt: '2026-10-12T04:00:00.000Z',
      coverImg: 'https://image.tmdb.org/t/p/original/numeric.jpg', primaryUrl: 'https://www.yfsp.tv/play/malformed-score',
    }],
  };
  const item = (mediaKey, title, extra) => ({
    mediaKey, title, mediaType: '电视剧', regional: '韩国', publishTime: '2026-10-12',
    score: 8, playCount: 100000, type: 4, coverImgUrl: 'https://static.yfsp.tv/numeric.jpg', ...extra,
  });
  const current = [
    item('bad\ud800', '无效编码标识测试韩剧', {}),
    item('malformed-score', '坏分值测试韩剧', { score: { toString: 'invalid' }, playCount: {} }),
    item('malformed-type', '坏类型测试韩剧', { type: { toString: 'invalid' } }),
    item('array-score', '数组分值测试韩剧', { score: [9], type: true }),
    item('valid-numbers', '正常数值测试韩剧', { score: '8.2', playCount: '120000', type: '4' }),
  ];
  let pages = 0;
  const { helpers, files } = loadHelpers({
    date: '2026-10-13T04:00:00.000Z', initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    env: DISCOVERY_AI_ENV, fetchImpl: approvingDiscoveryAI(async url => {
      if (url.includes('api.yfsp.tv/api/list/index') && ++pages === 1) {
        return response({ data: { list: [{ name: '电视剧', list: current }] } });
      }
      return response(null, { status: 503 });
    }),
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  const byId = new Map(published.koreanDramas.map(show => [show.id, show]));
  assert.equal(byId.has('bad\ud800'), false, 'a malformed encoded identifier must be isolated to its row');
  assert.equal(byId.get('malformed-score')?.score, 8.5, 'invalid numbers are missing observations, not explicit zeroes');
  assert.equal(byId.get('malformed-score')?.playCount, 200000);
  assert.equal(byId.get('malformed-type')?.type, 0);
  assert.equal(byId.get('array-score')?.score, 0);
  assert.equal(byId.get('array-score')?.type, 0);
  assert.equal(byId.get('valid-numbers')?.score, 8.2, 'later valid rows and numeric strings remain usable');
  assert.equal(byId.get('valid-numbers')?.playCount, 120000);
  assert.equal(byId.get('valid-numbers')?.type, 4);
});

for (const operation of ['search', 'verify']) {
  for (const boundary of ['global', 'stage']) {
  test(`YFSP ${operation} ${boundary} deadlines constrain requests and discard late successful results`, async () => {
    const start = Date.parse('2026-09-30T04:00:00Z');
    const timers = [];
    let signal;
    const { helpers, setNow } = loadHelpers({
      setTimeoutImpl(fn, delay) { const timer = { fn, delay }; timers.push(timer); if (delay === 150 || delay === 0) fn(); return timer; },
      fetchImpl: async (_url, options) => {
        signal = options.signal;
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('budget exhausted')), { once: true }));
      },
    });
    const globalDeadline = start + (boundary === 'global' ? 50 : 500);
    const stageDeadline = start + (boundary === 'stage' ? 50 : 500);
    helpers.setEnrichmentDeadline(globalDeadline);
    const show = { title: '预算测试节目', mediaType: '电视剧', regional: '韩国', year: 2026 };
    const pending = operation === 'search'
      ? helpers.searchYfspTitle(show, { deadline: stageDeadline })
      : helpers.verifyYfspUrl(show, 'https://www.yfsp.tv/play/budget', { deadline: stageDeadline });
    assert.ok(signal, 'the test must observe the active request');
    const requestTimeout = timers[0].delay;
    setNow(new Date(start + 50).toISOString());
    timers[0].fn();
    const result = await pending;
    assert.equal(requestTimeout, 50, `the request timeout must fit the remaining ${boundary} budget`);
    assert.equal(operation === 'search' ? result.lookupState : result, 'unknown');

    let late;
    late = loadHelpers({ fetchImpl: async () => {
      late.setNow(new Date(start + 51).toISOString());
      return response({ data: { info: [{ result: [{ title: show.title, atypeName: '电视剧', regional: '韩国', contxt: 'late' }] }] } }, { html: `<title>${show.title}-免费在线观看</title>` });
    } });
    late.helpers.setEnrichmentDeadline(globalDeadline);
    const afterDeadline = operation === 'search'
      ? await late.helpers.searchYfspTitle(show, { deadline: stageDeadline })
      : await late.helpers.verifyYfspUrl(show, 'https://www.yfsp.tv/play/budget', { deadline: stageDeadline });
    assert.equal(operation === 'search' ? afterDeadline.lookupState : afterDeadline, 'unknown', 'late success cannot renew source continuity');
  });
  }
}

for (const explicit of [false, true]) {
  test(`partial other-drama homepage observations ${explicit ? 'apply explicit zeroes and status' : 'preserve missing source fields'}`, async () => {
    const old = {
      id: 'other-partial', title: '部分响应测试剧', mediaType: '电视剧', category: 'other_drama', regional: '大陆',
      year: 2026, score: 6.5, playCount: 2062086, actor: '来源演员', publishTime: '2026-08-01',
      description: '上一轮真实来源确认的节目简介，需要在来源暂时未返回该字段时保留。', descriptionSource: 'yfsp',
      updateStatus: '23集全', currentEpisode: 23, totalEpisodes: 23, isComplete: true, isSerial: false,
      coverImg: 'https://image.tmdb.org/t/p/original/other-poster.jpg', coverSource: 'tmdb',
      yfspCoverImg: 'https://static.yfsp.tv/other-poster.jpg', yfspUrl: 'https://www.yfsp.tv/play/other-partial',
      primaryUrl: 'https://www.yfsp.tv/play/other-partial', primaryUrlSource: 'yfsp', scrapedAt: '2026-10-03T00:00:00Z',
    };
    const previous = { lastUpdated: '2026-10-03T00:00:00Z', stats: { totalScraped: 30 }, koreanDramas: [], chineseVariety: [], otherDramas: [old] };
    const initialFiles = {
      [join(dataDir, 'shows.json')]: JSON.stringify(previous),
      [join(dataDir, 'image_cache.json')]: '{}', [join(dataDir, 'discovery.json')]: '{}',
    };
    let pages = 0;
    const { helpers, files } = loadHelpers({
      initialFiles, date: new Date(Date.parse(previous.lastUpdated) + 60000).toISOString(),
      env: { TMDB_TOKEN: 'test-token' },
      fetchImpl: async url => {
        if (url.includes('api.yfsp.tv/api/list/index') && ++pages === 1) return response({ data: { list: [{ name: '电视剧', list: [{
          mediaKey: old.id, title: old.title, mediaType: old.mediaType, regional: old.regional, coverImgUrl: old.yfspCoverImg,
          ...(explicit ? { score: 0, playCount: 0, isSerial: true, updateStatus: '更新到02' } : {}),
        }] }] } });
        return response(null, { status: 503 });
      },
    });
    await helpers.main();
    const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
    const current = published.otherDramas.find(show => show.id === old.id);
    assert.equal(published.sourceStatus, 'degraded');
    assert.equal(published.lastUpdated, previous.lastUpdated);
    for (const field of ['description', 'descriptionSource', 'actor', 'publishTime', 'year', 'totalEpisodes']) assert.equal(current[field], old[field], field);
    if (explicit) {
      assert.equal(current.score, 0);
      assert.equal(current.playCount, 0);
      assert.equal(current.isComplete, false);
      assert.equal(current.isSerial, true);
      assert.equal(current.currentEpisode, 2);
      assert.equal(current.updateStatus, '更新到02');
    } else {
      for (const field of ['score', 'playCount', 'updateStatus', 'currentEpisode', 'isComplete', 'isSerial']) assert.equal(current[field], old[field], field);
    }
  });
}

test('variety seeds and title-based snapshot identity cannot combine different regions', () => {
  const { helpers } = loadHelpers();
  const seed = helpers.SEED_VARIETY.find(show => show.title === '大侦探');
  assert.equal(seed.regional, '大陆');
  const foreign = { id: 'foreign', title: seed.title, year: seed.year, mediaType: '综艺', regional: '韩国', score: 10, actor: '其他地区演员' };
  assert.equal(helpers.findLiveTitleMatch(seed, new Map([[foreign.id, foreign]]), '综艺', show => ['大陆', '韩国'].includes(show.regional)), null);
  assert.equal(helpers.sameShowIdentity({ ...seed, mediaType: '综艺' }, foreign), false);
  const local = { ...foreign, id: 'local', regional: '大陆', score: 5, actor: '本地演员' };
  const found = helpers.findLiveTitleMatch(seed, new Map([[foreign.id, foreign], [local.id, local]]), '综艺', show => ['大陆', '韩国'].includes(show.regional));
  assert.equal(found.id, local.id);
  assert.equal(helpers.applyLiveFields(seed, found).actor, local.actor);
});

for (const withAI of [false, true]) {
  test(`offline recalculation excludes blacklisted variety before ${withAI ? 'fresh AI blending' : 'publication'}`, async () => {
    const show = {
      id: 'excluded', title: '乘风', year: 2026, category: 'variety', mediaType: '综艺', regional: '大陆',
      coverImg: 'https://image.tmdb.org/t/p/original/source.jpg', primaryUrl: 'https://www.yfsp.tv/play/excluded', score: 8, playCount: 100,
    };
    const safe = { ...show, id: 'safe', title: '普通搞笑综艺', primaryUrl: 'https://www.yfsp.tv/play/safe' };
    const { helpers, files } = loadHelpers();
    if (withAI) {
      show.aiScore = 100;
      show.aiScoreVersion = helpers.AI_SCORE_CACHE_VERSION;
      show.aiScoredAt = '2026-09-30T04:00:00Z';
      show.aiScoreInputHash = helpers.aiScoreInputHash(show);
      assert.equal(helpers.isFreshAIScore(show), true);
    }
    files.set(join(dataDir, 'shows.json'), JSON.stringify({ lastUpdated: '2026-09-30T04:00:00Z', stats: {}, koreanDramas: [], chineseVariety: [show, safe], otherDramas: [] }));
    await helpers.recalculateExistingData();
    const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
    assert.deepEqual(published.chineseVariety.map(entry => entry.id), ['safe']);
    assert.equal(published.stats.chineseVariety, 1);
    assert.ok(published.chineseVariety[0].recommendScore >= 0);
  });
}

test('a series without a poster can still provide the matching season poster', async () => {
  const requests = [];
  const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
    requests.push(url);
    if (url.includes('/search/tv?')) return response({ results: [{ id: 220074, name: '财阀X刑警', first_air_date: '2024-01-26', origin_country: ['KR'], poster_path: null }] });
    if (url.includes('/tv/220074/season/2?')) return response({ id: 401234, name: '第2季', season_number: 2, air_date: '2026-08-01', poster_path: '/season-only.jpg' });
    if (url.includes('/tv/220074/external_ids')) return response({});
    assert.fail(`unexpected URL: ${url}`);
  } });
  const found = await helpers.searchTMDBImage({ title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国' });
  assert.equal(found.url, 'https://image.tmdb.org/t/p/original/season-only.jpg');
  assert.equal(found.tmdbUrl, 'https://www.themoviedb.org/tv/220074/season/2');
  assert.ok(requests.some(url => url.includes('/season/2?')));
});

test('generated descriptions cannot alter rule scores or source content eligibility', () => {
  const { helpers } = loadHelpers();
  const show = { id: 'facts', title: '普通节目', year: 2026, score: 8, contentType: '剧情', description: '' };
  const generated = { ...show, descriptionSource: 'ai', description: '温馨治愈的浪漫喜剧，欢乐爆笑、轻松下饭。' };
  const sourced = { ...generated, descriptionSource: 'yfsp' };
  for (const scoreFn of [helpers.scoreKDrama, helpers.scoreVariety]) {
    assert.equal(scoreFn({ ...generated }), scoreFn({ ...show }));
    assert.ok(scoreFn({ ...sourced }) > scoreFn({ ...show }), 'trusted source facts must still affect scoring');
  }
  const riskCopy = { ...show, descriptionSource: 'ai', description: '适合不喜欢恐怖和血腥的观众。' };
  assert.equal(helpers.isEligibleKDrama(riskCopy), true);
  assert.equal(helpers.isEligibleKDrama({ ...riskCopy, descriptionSource: 'tmdb' }), false);
  const accepted = new Map([[riskCopy.id, riskCopy]]);
  assert.equal(helpers.removeHardExcludedKDrama(accepted), 0);
  assert.equal(accepted.size, 1);
});

test('unsafe AI copy is rejected without deleting a previously accepted show', async () => {
  const { helpers } = loadHelpers({
    env: { OPENROUTER_API_KEY: 'test-token' },
    fetchImpl: async () => response({ choices: [{ message: { content: JSON.stringify({ results: [
      { id: 'unsafe', d: '这是一部充满恐怖、血腥场面的剧集，值得体验。' },
      { id: 'safe', d: '资料有限，喜欢轻松喜剧的观众可以关注后续来源简介。' },
    ] }) } }] }),
  });
  const shows = [
    { id: 'unsafe', title: '可靠节目', description: '来源短简介', descriptionSource: 'yfsp' },
    { id: 'safe', title: '另一部节目', description: '' },
  ];
  assert.equal(await helpers.aiEnhanceDescriptions(shows), 1);
  assert.equal(shows[0].description, '来源短简介');
  assert.equal(shows[0].descriptionSource, 'yfsp');
  assert.equal(shows[1].descriptionSource, 'ai');
  const accepted = new Map(shows.map(show => [show.id, show]));
  assert.equal(helpers.removeHardExcludedKDrama(accepted), 0);
  assert.equal(accepted.size, 2);
});

test('short source descriptions retain scoring facts while AI fills only missing or generated copy', async () => {
  const requestedIds = [];
  const { helpers } = loadHelpers({
    env: { OPENROUTER_API_KEY: 'test-token' },
    fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      const ids = request.response_format.json_schema.schema.properties.results.items.properties.id.enum;
      requestedIds.push(...ids);
      return response({ choices: [{ message: { content: JSON.stringify({ results: ids.map(id => ({
        id, d: '喜欢轻松节奏的观众可以关注这部节目，更多可靠资料待后续来源补充。',
      })) }) } }] });
    },
  });
  const sourced = ['yfsp', 'tmdb', 'wikipedia', 'douban', 'seed', undefined].map((descriptionSource, index) => ({
    id: `sourced-${index}`, title: '普通韩剧', year: 2026, score: 8, contentType: '剧情',
    description: '律师职场喜剧', ...(descriptionSource ? { descriptionSource } : {}),
  }));
  for (const show of sourced) {
    show.aiScore = 80;
    show.aiScoreVersion = helpers.AI_SCORE_CACHE_VERSION;
    show.aiScoredAt = '2026-09-30T04:00:00Z';
    show.aiScoreInputHash = helpers.aiScoreInputHash(show);
  }
  const before = sourced.map(show => ({
    descriptionSource: show.descriptionSource, ruleScore: helpers.scoreKDrama({ ...show }), hash: helpers.aiScoreInputHash(show),
  }));
  const missing = { id: 'missing', title: '缺少简介', description: '' };
  const generated = { id: 'generated', title: '已有文案', description: '资料待补充', descriptionSource: 'ai' };
  assert.equal(await helpers.aiEnhanceDescriptions([...sourced, missing, generated]), 2);
  assert.deepEqual(requestedIds, ['missing', 'generated']);
  for (const [index, show] of sourced.entries()) {
    assert.equal(show.description, '律师职场喜剧');
    assert.equal(show.descriptionSource, before[index].descriptionSource);
    assert.equal(helpers.scoreKDrama({ ...show }), before[index].ruleScore);
    assert.equal(helpers.aiScoreInputHash(show), before[index].hash);
    assert.equal(helpers.isFreshAIScore(show), true);
  }
  assert.equal(missing.descriptionSource, 'ai');
  assert.equal(generated.descriptionSource, 'ai');
});

test('YFSP live matching rejects a higher scoring different season and retains aliases', () => {
  const { helpers } = loadHelpers();
  const seed = { title: '欢乐喜剧人第4季', year: 2018, mediaType: '综艺', regional: '大陆' };
  const wrong = { id: 'wrong', title: '欢乐喜剧人第5季', year: 2019, score: 9, mediaType: '综艺', regional: '大陆' };
  const same = { ...wrong, id: 'same', title: '欢乐喜剧人第四季', year: 2018, score: 7 };
  assert.equal(helpers.findLiveTitleMatch(seed, new Map([['wrong', wrong]]), '综艺'), null);
  assert.equal(helpers.findLiveTitleMatch(seed, new Map([['wrong', wrong], ['same', same]]), '综艺')?.id, 'same');
  const alias = { id: 'alias', title: '菜鸟炊事兵', year: 2026, mediaType: '电视剧', regional: '韩国' };
  assert.equal(helpers.findLiveTitleMatch({ title: '菜鸟伙房兵', year: 2026 }, new Map([['alias', alias]]), '电视剧')?.id, 'alias');
});

test('YFSP search skips an incompatible season before applying hotness ranking', async () => {
  const show = { title: '欢乐喜剧人第4季', year: 2018, mediaType: '综艺', regional: '大陆' };
  const wrong = { title: '欢乐喜剧人第5季', atypeName: '综艺', regional: '大陆', postTime: '2019-01-01', contxt: 'wrong', hot: 9999999 };
  const { helpers } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [
    wrong, { ...wrong, title: '欢乐喜剧人第四季', postTime: '2018-01-01', contxt: 'same', hot: 10000 },
  ] }] } }) });
  assert.equal(helpers.scoreYfspCandidate(show, wrong), -1);
  assert.equal((await helpers.searchYfspTitle(show))?.url, 'https://www.kubb.tv/play/same');
});

test('YFSP page verification rejects a different explicit season', async () => {
  let title = '欢乐喜剧人第5季';
  const { helpers } = loadHelpers({ fetchImpl: async () => response(null, { html: `<title>${title}-免费在线观看-爱壹帆国际版</title>` }) });
  const show = { title: '欢乐喜剧人第4季' };
  assert.equal(await helpers.verifyYfspUrl(show, 'https://www.yfsp.tv/play/show'), 'invalid');
  title = '欢乐喜剧人第四季';
  assert.equal(await helpers.verifyYfspUrl(show, 'https://www.yfsp.tv/play/show'), 'valid');
});

test('Douban Korean drama matching excludes another season despite a nearby year', async () => {
  const { helpers } = loadHelpers({ fetchImpl: async () => response([
    { id: '123455', title: '酒鬼都市女人们第1季', year: '2021' },
    { id: '123456', title: '酒鬼都市女人们第二季', year: '2022' },
  ]) });
  const found = await helpers.searchDoubanSubject({ title: '酒鬼都市女人们第2季', year: 2022, mediaType: '电视剧' });
  assert.equal(found?.doubanId, '123456');
  const unknownYear = await helpers.searchDoubanSubject({ title: '酒鬼都市女人们第2季', year: 0, mediaType: '电视剧' });
  assert.equal(unknownYear?.doubanId, '123456', 'unknown-year fallback must enforce the same season boundary');
});

test('Douban season identity also checks an explicit English subtitle', async () => {
  const { helpers } = loadHelpers({ fetchImpl: async () => response([
    { id: '123455', title: '杀人者的购物中心', sub_title: 'A Shop for Killers Season 1', year: '2024' },
    { id: '123456', title: '杀人者的购物中心2', sub_title: 'A Shop for Killers Season 2', year: '2026' },
  ]) });
  const found = await helpers.searchDoubanSubject({ title: '杀人者的购物中心2', year: 0, mediaType: '电视剧' });
  assert.equal(found?.doubanId, '123456');
});

test('TMDB can still find a base series and resolve the requested season', async () => {
  const { helpers } = loadHelpers({
    env: { TMDB_TOKEN: 'test-token' },
    fetchImpl: async url => {
      if (url.includes('/search/tv?')) return response({ results: [{ id: 220074, name: '财阀X刑警', poster_path: '/base.jpg', origin_country: ['KR'] }] });
      if (url.includes('/tv/220074/season/2?')) return response({ id: 401234, name: '第2季', season_number: 2, air_date: '2026-08-01', poster_path: '/season.jpg' });
      if (url.includes('/tv/220074/external_ids')) return response({});
      throw new Error(`unexpected URL: ${url}`);
    },
  });
  const found = await helpers.searchTMDBImage({ title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国' });
  assert.equal(found?.tmdbUrl, 'https://www.themoviedb.org/tv/220074/season/2');
  assert.equal(found?.url, 'https://image.tmdb.org/t/p/original/season.jpg');
});

function previouslySeenShow() {
  return {
    id: 'ongoing', title: '持续更新测试', year: 2026, mediaType: '综艺', regional: '大陆',
    score: 7, isSerial: true, isComplete: false, updateStatus: '更新到08',
    scrapedAt: '2026-08-18T00:00:00Z', yfspUrl: 'https://www.yfsp.tv/play/ongoing',
    yfspLookupState: 'valid', yfspLookupUrl: 'https://www.yfsp.tv/play/ongoing',
    yfspLookupCheckedAt: '2026-09-30T04:00:00Z',
  };
}

test('a successful partial YFSP search renews continuity beyond the old homepage timestamp', async () => {
  const { helpers, setNow } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [{
    title: '持续更新测试', contxt: 'ongoing', atypeName: '综艺', regional: '大陆', postTime: '2026-08-01', hot: 100000,
  }] }] } }) });
  const show = previouslySeenShow();
  await helpers.enrichMissingYfspLinks([show]);
  assert.equal(show.lastLiveAt, '2026-09-30T04:00:00.000Z');
  assert.equal(show.updateStatus, '更新到08', 'a partial result must not erase previous episode status');
  setNow('2026-10-03T04:00:00Z');
  const retained = new Map();
  const result = helpers.restorePreviousCategory(retained, [show], 'variety', '综艺', () => 100, 'disc_var');
  assert.equal(retained.size, 1);
  assert.equal(result.expired, 0);
});

test('a newer homepage observation takes precedence over an older successful search', () => {
  const { helpers, setNow } = loadHelpers();
  setNow('2026-10-03T04:00:00Z');
  const retained = new Map();
  const show = { ...previouslySeenShow(), lastLiveAt: '2026-08-18T00:00:00Z', scrapedAt: '2026-10-02T04:00:00Z' };
  helpers.restorePreviousCategory(retained, [show], 'variety', '综艺', () => 100, 'disc_var');
  assert.equal(retained.size, 1);
});

test('failed YFSP searches do not renew source continuity', async () => {
  const { helpers, setNow } = loadHelpers({ fetchImpl: async () => response(null, { status: 503 }) });
  const show = previouslySeenShow();
  await helpers.enrichMissingYfspLinks([show]);
  assert.equal(show.lastLiveAt, undefined);
  assert.equal(show.scrapedAt, '2026-08-18T00:00:00Z');
  setNow('2026-10-03T04:00:00Z');
  const retained = new Map();
  const result = helpers.restorePreviousCategory(retained, [show], 'variety', '综艺', () => 100, 'disc_var');
  assert.equal(retained.size, 0);
  assert.equal(result.expired, 1);
});

test('seed fallbacks preserve sourced descriptions and dynamic facts until the source returns them', () => {
  const { helpers } = loadHelpers();
  const seed = helpers.SEED_KDRAMAS.find(show => show.title === '善意的竞争');
  const previous = {
    ...seed, id: 'published-live', seedId: seed.id,
    description: '来源确认的精英学校学生故事。', descriptionSource: 'tmdb',
    score: 8.4, playCount: 1971145, totalEpisodes: 10, currentEpisode: 10,
    isSerial: false, isComplete: true, publishTime: '2025-02-10',
    scrapedAt: '2026-09-29T00:00:00Z',
  };
  const fallback = helpers.applyLiveFields({ ...seed, seedId: seed.id, scrapedAt: '' }, null);
  const retained = helpers.mergePreviousShowState(fallback, previous);
  for (const field of ['description', 'descriptionSource', 'score', 'playCount', 'totalEpisodes', 'currentEpisode', 'isSerial', 'isComplete', 'publishTime', 'scrapedAt']) {
    assert.equal(retained[field], previous[field], `${field} must survive a source-less seed fallback`);
  }
  assert.equal(fallback.descriptionSource, 'seed');
  assert.equal(fallback._sourceFields.size, 0);

  const live = helpers.normalizeItem({
    mediaKey: 'published-live', title: seed.title, mediaType: '电视剧', regional: '韩国',
    score: 0, playCount: 0, isSerial: false,
  });
  const partial = helpers.applyLiveFields({ ...seed, seedId: seed.id }, live);
  assert.equal(partial._sourceFields.has('description'), false, 'curated seed copy is not a live source description');
  const updated = helpers.mergePreviousShowState(partial, previous);
  assert.equal(updated.description, previous.description);
  assert.equal(updated.descriptionSource, 'tmdb');
  assert.equal(updated.score, 0);
  assert.equal(updated.playCount, 0);
  assert.equal(updated.isSerial, false);
  assert.equal(updated.scrapedAt, '2026-09-30T04:00:00.000Z');

  const fresh = helpers.applyLiveFields({ ...seed, seedId: seed.id }, helpers.normalizeItem({
    mediaKey: 'published-live', title: seed.title, mediaType: '电视剧', regional: '韩国',
    description: '本轮来源确认的新简介。',
  }));
  const kept = helpers.mergePreviousShowState(fresh, previous);
  assert.equal(kept.description, previous.description,
    'a short source synopsis must not undo last run\'s longer TMDB upgrade, or it is refetched every run');
  assert.equal(kept.descriptionSource, 'tmdb');

  const longDescription = '本轮来源确认的完整新简介。'.repeat(8);
  const full = helpers.applyLiveFields({ ...seed, seedId: seed.id }, helpers.normalizeItem({
    mediaKey: 'published-live', title: seed.title, mediaType: '电视剧', regional: '韩国', description: longDescription,
  }));
  const replaced = helpers.mergePreviousShowState(full, previous);
  assert.equal(replaced.description, longDescription, 'a complete source synopsis still replaces the previous one');
  assert.equal(replaced.descriptionSource, 'yfsp');

  const excluded = helpers.mergePreviousShowState(helpers.normalizeItem({
    mediaKey: 'published-live', title: seed.title, mediaType: '电视剧', regional: '韩国', description: '血腥复仇故事。',
  }), { ...previous, description: '一段不含排除词但更长的上一轮来源简介文案。' });
  assert.equal(excluded.descriptionSource, 'tmdb');
  assert.equal(helpers.isEligibleKDrama(excluded), false, 'hard exclusion evidence in the source synopsis survives the kept upgrade');
});

test('a complete all-503 run preserves published source descriptions and dynamic facts', async () => {
  const initialFiles = Object.fromEntries(['shows.json', 'image_cache.json', 'discovery.json', 'history.json']
    .map(file => [join(dataDir, file), readFileSync(join(root, 'data', file), 'utf8')]));
  const previous = JSON.parse(initialFiles[join(dataDir, 'shows.json')]);
  const date = new Date(Date.parse(previous.lastUpdated) + 60000).toISOString();
  const { helpers, files } = loadHelpers({ initialFiles, date, fetchImpl: async () => response(null, { status: 503 }) });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.equal(published.sourceStatus, 'degraded');
  assert.equal(published.lastUpdated, previous.lastUpdated);
  let checked = 0;
  for (const category of ['koreanDramas', 'chineseVariety']) {
    for (const old of previous[category]) {
      // 上一轮仍是两张卡、但已被别名认定为同一部剧的，合并后只保留其中一张的文案。
      if (previous[category].some(other => other !== old && helpers.sameShowIdentity(other, old))) continue;
      const current = published[category].find(show => helpers.sameShowIdentity(show, old));
      if (!current) continue; // The existing retirement window still applies to old non-seed recommendations.
      if (old.description && ['yfsp', 'tmdb', 'wikipedia'].includes(old.descriptionSource)) {
        assert.equal(current.description, old.description, `${old.title}: preserve the sourced description`);
        // 与种子原文逐字相同的“来源简介”是早期误标，合并时改回 seed；其余来源标签必须保留。
        const seedCopy = helpers.seedDescriptionOf(old.seedId);
        const expectedSource = seedCopy && old.description === seedCopy ? 'seed' : old.descriptionSource;
        assert.equal(current.descriptionSource, expectedSource, `${old.title}: preserve provenance`);
        checked++;
      }
      for (const field of ['score', 'playCount', 'totalEpisodes', 'currentEpisode', 'isComplete', 'isSerial', 'updateStatus', 'updateMsg', 'publishTime', 'scrapedAt']) {
        if (Object.hasOwn(old, field)) assert.equal(current[field], old[field], `${old.title}: preserve ${field}`);
      }
    }
  }
  assert.ok(checked >= 20, 'the full pipeline fixture must exercise many real sourced descriptions');
});

test('known legacy seed metadata is repaired before snapshot merging and recommendation scoring', async () => {
  const old = {
    id: 'seed_kd_2025_07', seedId: 'seed_kd_2025_07', title: '善意的竞争', year: 2025,
    mediaType: '电视剧', regional: '韩国', category: 'korean_drama',
    contentType: '剧情·喜剧·职场', description: '来源确认的精英学校悬疑故事。', descriptionSource: 'tmdb',
    score: 8.4, playCount: 1971145, totalEpisodes: 16, currentEpisode: 16,
    isComplete: true, isSerial: false, scrapedAt: '',
    coverImg: 'https://image.tmdb.org/t/p/original/verified.jpg',
    tmdbUrl: 'https://www.themoviedb.org/tv/259288', primaryUrl: 'https://www.themoviedb.org/tv/259288',
  };
  const snapshot = { lastUpdated: '2026-09-30T04:00:00Z', stats: {}, koreanDramas: [old], chineseVariety: [], otherDramas: [] };
  const { helpers, files } = loadHelpers({ initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(snapshot) } });
  const previous = helpers.loadPreviousShows().koreanDramas[0];
  const seed = helpers.SEED_KDRAMAS.find(show => show.id === old.seedId);
  const merged = helpers.mergePreviousShowState(helpers.applyLiveFields({ ...seed, seedId: seed.id }, null), previous);
  assert.equal(merged.contentType, seed.contentType, 'the known bad historical genre must not override its correction');
  for (const field of ['score', 'playCount', 'description', 'descriptionSource']) assert.equal(merged[field], old[field]);
  assert.ok(helpers.scoreKDrama(merged) < helpers.scoreKDrama({ ...merged, contentType: old.contentType }));
  await helpers.recalculateExistingData();
  const recalculated = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.equal(recalculated.koreanDramas[0].contentType, seed.contentType);
  assert.equal(recalculated.lastUpdated, snapshot.lastUpdated);
});

test('valid completed YFSP pages renew continuity while invalid and unknown pages do not', async () => {
  const shows = ['valid', 'invalid', 'unknown'].map(id => ({
    ...previouslySeenShow(), id, title: `完结节目 ${id}`, isComplete: true, isSerial: false,
    updateStatus: '10集全', yfspUrl: `https://www.yfsp.tv/play/${id}`,
    yfspLookupCheckedAt: '2026-09-01T00:00:00Z', yfspLookupUrl: `https://www.yfsp.tv/play/${id}`,
  }));
  const { helpers, setNow } = loadHelpers({ fetchImpl: async url => {
    const id = url.split('/').at(-1);
    if (id === 'valid') return response(null, { html: '<title>完结节目 valid-免费在线观看-爱壹帆国际版</title>' });
    return response(null, { status: id === 'invalid' ? 404 : 503 });
  } });
  await helpers.enrichMissingYfspLinks(shows);
  assert.equal(shows[0].lastLiveAt, '2026-09-30T04:00:00.000Z');
  assert.equal(shows[1].lastLiveAt, undefined);
  assert.equal(shows[2].lastLiveAt, undefined);
  assert.equal(shows[2].yfspUrl, 'https://www.yfsp.tv/play/unknown');
  setNow('2026-10-03T04:00:00Z');
  const retained = new Map();
  helpers.restorePreviousCategory(retained, shows, 'variety', '综艺', () => 100, 'disc_var');
  assert.deepEqual([...retained.keys()], ['valid']);
});

test('an admitted current-year edition replaces its higher-scored namesake before title and external deduplication', () => {
  const { helpers } = loadHelpers();
  const previous = { id: 'previous-edition', title: '欢乐旅行', year: 2025, regional: '大陆', mediaType: '综艺', recommendScore: 228 };
  const current = { ...previous, id: 'current-edition', year: 2026, recommendScore: 116 };
  const other = { ...previous, id: 'other', title: '其他节目', recommendScore: 180 };
  const byRank = (a, b) => b.recommendScore - a.recommendScore;
  for (const sharedLink of [false, true]) {
    const oldShow = { ...previous, ...(sharedLink ? { tmdbUrl: 'https://www.themoviedb.org/tv/123' } : {}) };
    const newShow = { ...current, ...(sharedLink ? { tmdbUrl: oldShow.tmdbUrl } : {}) };
    for (const input of [[oldShow, newShow], [newShow, oldShow]]) {
      assert.deepEqual(Array.from(helpers.dedupByTitle(input), show => show.id), ['current-edition']);
      assert.deepEqual(Array.from(helpers.dedupByTitle([...input, other].sort(byRank)), show => show.id), ['other', 'current-edition']);
    }
  }
  for (const patch of [{ year: 2024 }, { year: 2025 }, { regional: '韩国' }, { mediaType: '电视剧' }, { regional: '' }]) {
    const result = helpers.dedupByTitle([previous, { ...current, ...patch }].sort(byRank));
    assert.equal(result[0].id, 'previous-edition', `do not replace another identity or an older edition: ${JSON.stringify(patch)}`);
  }
});

function seasonCache(overrides = {}) {
  return {
    title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧',
    source: 'tmdb', version: 16, matchedTitle: '财阀X刑警第2季', matchedSeriesTitle: '财阀X刑警',
    url: 'https://image.tmdb.org/t/p/original/season.jpg',
    tmdbId: 220074, tmdbSeriesId: 220074, tmdbSeasonNumber: 2,
    tmdbUrl: 'https://www.themoviedb.org/tv/220074/season/2',
    ...overrides,
  };
}

test('real same-season title spellings retain one identity and reusable cache without merging other identities', () => {
  // 内联取自真实卡片与封面缓存的身份字段，避免测试依赖已提交数据仍发布这一季。
  const original = {
    id: 'mTmMCoTFAX1', title: '只要有空第5季', mediaType: '综艺', regional: '韩国', year: 2026,
    category: 'variety', yfspUrl: 'https://www.kubb.tv/play/mTmMCoTFAX1',
    coverImg: 'https://image.tmdb.org/t/p/original/4dtjaMd4BLRVh6b1VrrhLNFwd8t.jpg', coverSource: 'tmdb',
    tmdbUrl: 'https://www.themoviedb.org/tv/247805/season/5', tmdbId: 247805, tmdbSeriesId: 247805, tmdbSeasonNumber: 5,
    doubanUrl: 'https://movie.douban.com/subject/38556429/', imdbUrl: 'https://www.imdb.com/title/tt34460456/',
  };
  const cache = { [original.id]: {
    title: '只要有空第5季', year: 2026, mediaType: '综艺',
    url: 'https://image.tmdb.org/t/p/original/4dtjaMd4BLRVh6b1VrrhLNFwd8t.jpg', source: 'tmdb', version: 16,
    query: 'season-direct:247805:5', matchedTitle: '只要有空第 5 季', matchedSeriesTitle: '只要有空',
    tmdbId: 247805, tmdbUrl: 'https://www.themoviedb.org/tv/247805/season/5', tmdbSeriesId: 247805,
    tmdbSeasonId: 531901, tmdbSeasonNumber: 5,
    doubanUrl: 'https://movie.douban.com/subject/38556429/', wikipediaUrl: '', imdbUrl: 'https://www.imdb.com/title/tt34460456/',
    wikidataId: 'Q137916151', cachedAt: '2026-09-01T14:32:37.938Z',
    doubanId: '38556429', doubanMatchedTitle: '只要有空 第五季', doubanMatchedSeasonNumber: 5,
  } };
  const variant = { ...original, id: 'changed-source-id', title: '只要有空5' };
  const { helpers } = loadHelpers();
  assert.equal(helpers.sameShowIdentity(original, variant), true);
  assert.equal(helpers.sameShowIdentity(original, { ...variant, title: '只要有空第 5 季' }), true);
  assert.equal(helpers.dedupByTitle([original, variant]).length, 1);
  assert.ok(helpers.findReusableTMDBCache(cache, variant), 'same verified season cache survives title spelling and source ID changes');
  for (const extra of [{ title: '只要有空6' }, { regional: '大陆' }, { mediaType: '电视剧' }, { year: original.year - 2 }]) {
    const different = { ...variant, ...extra };
    assert.equal(helpers.sameShowIdentity(original, different), false, JSON.stringify(extra));
    assert.equal(helpers.dedupByTitle([original, different]).length, 2, `external dedup must preserve ${JSON.stringify(extra)}`);
  }
  assert.equal(helpers.titleMatches('酒鬼都市男女第1季', '酒鬼都市女人们1'), true, 'season normalization retains explicit base-title aliases');
});

for (const source of ['tmdb', 'wikipedia']) {
  test(`long AI copy can be replaced by ${source} source facts without retaining AI exclusions`, async () => {
    const overview = '几位好友在旅途中共同成长，逐渐找到生活的方向。';
    const cached = { title: '长AI文案测试剧', year: 2026, mediaType: '电视剧', source: 'tmdb', version: 16,
      url: 'https://image.tmdb.org/t/p/original/copy.jpg', matchedTitle: '长AI文案测试剧', tmdbId: 123456,
      tmdbUrl: 'https://www.themoviedb.org/tv/123456' };
    const show = { id: 'copy', title: cached.title, year: 2026, mediaType: '电视剧',
      description: '这是一段带有血腥丧尸等错误内容的旧生成文案。'.repeat(5), descriptionSource: 'ai',
      ...(source === 'wikipedia' ? { wikipediaUrl: 'https://zh.wikipedia.org/wiki/长AI文案测试剧' } : {}) };
    const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ copy: cached }) },
      fetchImpl: async url => url.includes('wikipedia.org') ? response({ extract: overview }) : response({ id: 123456, overview: source === 'tmdb' ? overview : '' }),
    });
    assert.ok(show.description.length > 80);
    await helpers.enrichDescriptions([show]);
    assert.equal(show.description, overview);
    assert.equal(show.descriptionSource, source);
    assert.equal(helpers.isEligibleKDrama(show), true, 'old generated risk words are never sourced exclusion evidence');

    const oldCopy = '已有较长的AI展示文案，可靠来源资料尚待后续补充。'.repeat(5);
    const malformed = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ copy: cached }) },
      fetchImpl: async () => response({ id: 123456, overview: {}, extract: {} }),
    });
    const retained = { ...show, description: oldCopy, descriptionSource: 'ai' };
    await malformed.helpers.enrichDescriptions([retained]);
    assert.equal(retained.description, oldCopy, 'malformed source prose cannot erase existing display copy');
    assert.equal(retained.descriptionSource, 'ai');
  });
}

function externalMetadataCache(id, extra = {}) {
  return { title: `外链恢复节目${id}`, year: 2026, mediaType: '电视剧', source: 'tmdb', version: 16,
    url: `https://image.tmdb.org/t/p/original/${id}.jpg`, matchedTitle: `外链恢复节目${id}`, tmdbId: id,
    tmdbUrl: `https://www.themoviedb.org/tv/${id}`, cachedAt: '2026-08-01T00:00:00Z', ...extra };
}

test('external metadata recovers after a transient failure across processes while keeping the positive cover', async () => {
  const show = { id: 'metadata', title: '外链恢复测试剧', year: 2026, mediaType: '电视剧', regional: '韩国', coverImg: 'https://static.yfsp.tv/metadata.jpg' };
  const first = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
    if (url.includes('/search/tv?')) return response({ results: [{ id: 123456, name: show.title, first_air_date: '2026-01-01', origin_country: ['KR'], poster_path: '/metadata.jpg' }] });
    return response(null, { status: 503 });
  } });
  await first.helpers.enrichCoversFromTMDB([show]);
  const cached = JSON.parse(first.files.get(join(dataDir, 'image_cache.json'))).metadata;
  assert.equal(cached.externalMetadataState, 'unknown');
  assert.equal(cached.url, show.coverImg);
  let calls = 0;
  const recovered = loadHelpers({ date: '2026-10-01T04:00:00Z', env: { TMDB_TOKEN: 'test-token' },
    initialFiles: Object.fromEntries(first.files), fetchImpl: async url => {
      calls++;
      assert.ok(url.includes('/tv/123456/external_ids'));
      return response({ imdb_id: 'tt123456', wikidata_id: null });
    } });
  await recovered.helpers.enrichCoversFromTMDB([show]);
  assert.equal(calls, 1);
  assert.equal(show.imdbUrl, 'https://www.imdb.com/title/tt123456/');
  assert.equal(show.coverImg, cached.url);
  assert.equal(JSON.parse(recovered.files.get(join(dataDir, 'image_cache.json'))).metadata.externalMetadataState, 'complete');
});

test('reliably empty external metadata is cached and temporary or malformed responses stay retryable', async () => {
  for (const outcome of ['empty', '503', '404', 'null', 'wrong-type', 'wikidata-503', 'wikidata-wrong-type']) {
    const cached = externalMetadataCache(123456);
    let requests = 0;
    const { helpers, files, setNow } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) },
      fetchImpl: async url => {
        requests++;
        if (outcome === '503' || outcome === '404') return response(null, { status: Number(outcome) });
        if (url.includes('wikidata.org')) return outcome === 'wikidata-wrong-type'
          ? response({ entities: { Q123456: { claims: { P4529: {} } } } }) : response(null, { status: 503 });
        return response(outcome === 'null' ? null : outcome === 'wrong-type' ? { imdb_id: {} } : outcome.startsWith('wikidata-') ? { wikidata_id: 'Q123456' } : {});
      },
    });
    const show = { id: 'show', title: cached.title, year: 2026, mediaType: '电视剧' };
    await helpers.enrichCoversFromTMDB([show]);
    const saved = () => JSON.parse(files.get(join(dataDir, 'image_cache.json'))).show;
    assert.equal(saved().externalMetadataState, outcome === 'empty' ? 'complete' : 'unknown', outcome);
    const afterFirst = requests;
    setNow('2026-09-30T16:00:00Z');
    await helpers.enrichCoversFromTMDB([show]);
    assert.equal(requests, afterFirst, `${outcome}: every 12-hour run must not repeat the same lookup`);
    setNow(outcome === 'empty' ? '2026-10-31T04:00:00Z' : '2026-10-01T04:00:00Z');
    await helpers.enrichCoversFromTMDB([show]);
    assert.ok(requests > afterFirst, `${outcome}: expired results eventually retry`);
  }
});

test('legacy external metadata refreshes gradually and fairly with entity deduplication and bounded concurrency', async () => {
  const cache = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`show-${i}`, externalMetadataCache(123450 + i)]));
  cache.alias = { ...cache['show-0'] };
  const shows = Object.entries(cache).map(([id, entry]) => ({ id, title: entry.title, year: entry.year, mediaType: entry.mediaType }));
  let active = 0;
  let peak = 0;
  const requested = [];
  const { helpers, setNow } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify(cache) }, fetchImpl: async url => {
      requested.push(url);
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return response({});
    },
  });
  await helpers.enrichCoversFromTMDB(shows);
  assert.equal(requested.length, 6, 'old caches are migrated through a fixed per-run quota');
  assert.equal(new Set(requested).size, 6, 'aliases of one mediaKind+tmdbId use a single request');
  assert.ok(peak <= 3);
  setNow('2026-09-30T16:00:00Z');
  await helpers.enrichCoversFromTMDB(shows);
  assert.equal(requested.length, 10, 'unchecked entities get their turn before fresh metadata repeats');
  assert.equal(new Set(requested).size, 10);
});

test('external metadata recovery respects the global budget and preserves independent season subjects', async () => {
  const cached = seasonCache({ cachedAt: '2026-08-01T00:00:00Z' });
  const show = { id: 'show', title: cached.title, year: cached.year, mediaType: cached.mediaType,
    doubanUrl: 'https://movie.douban.com/subject/222222/', doubanId: '222222', doubanMatchedTitle: cached.title,
    wikipediaUrl: 'https://zh.wikipedia.org/wiki/独立来源' };
  const requests = [];
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached, rejected: { ...cached, version: 14 } }) },
    fetchImpl: async url => {
      requests.push(url);
      if (url.includes('/external_ids')) return response({ wikidata_id: 'Q123456' });
      return response({ entities: { Q123456: { claims: { P4529: [{ mainsnak: { datavalue: { value: '999999' } } }] } } } });
    },
  });
  helpers.setEnrichmentDeadline(Date.parse('2026-09-30T04:00:00Z'));
  await helpers.enrichCoversFromTMDB([show]);
  assert.equal(requests.length, 0);
  helpers.setEnrichmentDeadline(0);
  await helpers.enrichCoversFromTMDB([show]);
  assert.equal(requests.length, 2);
  assert.equal(show.doubanUrl, 'https://movie.douban.com/subject/222222/');
  assert.equal(show.wikipediaUrl, new URL('https://zh.wikipedia.org/wiki/独立来源').href);
  assert.equal(JSON.parse(files.get(join(dataDir, 'image_cache.json'))).rejected.version, 14, 'metadata recovery cannot recertify rejected cover identities');
});

test('external metadata deduplicates by media kind and enforces stage and remaining global deadlines', async () => {
  for (const scope of ['stage', 'global']) {
    const cache = {
      tv: externalMetadataCache(123456),
      movie: externalMetadataCache(123456, { mediaType: '电影', tmdbUrl: 'https://www.themoviedb.org/movie/123456' }),
    };
    const shows = Object.entries(cache).map(([id, entry]) => ({ id, title: entry.title, year: entry.year, mediaType: entry.mediaType }));
    const requested = [];
    const delays = [];
    let advance;
    const { helpers, setNow, files } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify(cache) },
      setTimeoutImpl: (_fn, delay) => { delays.push(delay); return 0; },
      fetchImpl: async url => {
        requested.push(url);
        await Promise.resolve();
        advance();
        return response({ imdb_id: 'tt123456' });
      },
    });
    advance = () => setNow(scope === 'stage' ? '2026-09-30T04:00:41Z' : '2026-09-30T04:00:01Z');
    if (scope === 'global') helpers.setEnrichmentDeadline(Date.parse('2026-09-30T04:00:00.500Z'));
    await helpers.enrichCoversFromTMDB(shows);
    assert.equal(requested.length, 2, 'TV and movie IDs are independent entities');
    assert.ok(requested.some(url => url.includes('/tv/123456/')));
    assert.ok(requested.some(url => url.includes('/movie/123456/')));
    assert.ok(delays.every(delay => delay <= (scope === 'global' ? 500 : 12000)));
    for (const entry of Object.values(JSON.parse(files.get(join(dataDir, 'image_cache.json'))))) {
      assert.equal(entry.externalMetadataState, 'unknown', 'late results cannot establish complete metadata');
      assert.equal(entry.imdbUrl || '', '');
    }
  }
});

for (const verified of [false, true]) {
  test(`TMDB series metadata ${verified ? 'preserves an independently verified season subject' : 'cannot certify a season Douban subject'}`, async () => {
    const requests = [];
    const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
      requests.push(url);
      if (url.includes('/tv/220074?')) return response({ id: 220074, name: '财阀X刑警', origin_country: ['KR'] });
      if (url.includes('/tv/220074/season/2?')) return response({ id: 401234, season_number: 2, name: '第2季', air_date: '2026-08-01', poster_path: '/correct.jpg' });
      if (url.includes('/tv/220074/external_ids')) return response({ wikidata_id: 'Q123456' });
      if (url.includes('Special:EntityData/Q123456.json')) return response({ entities: { Q123456: { claims: { P4529: [{ mainsnak: { datavalue: { value: '999999' } } }] } } } });
      if (url.includes('movie.douban.com/j/subject_suggest')) return response([{ id: '222222', title: '财阀X刑警', sub_title: '财阀X刑警第2季', year: '2026' }]);
      assert.fail(`unexpected URL: ${url}`);
    } });
    const show = {
      id: 'show', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国', tmdbSeriesId: 220074,
      coverImg: 'https://static.yfsp.tv/source.jpg',
      ...(verified ? { doubanUrl: 'https://movie.douban.com/subject/123456/', doubanId: '123456', doubanMatchedTitle: '财阀X刑警第2季' } : {}),
    };
    await helpers.enrichCoversFromTMDB([show]);
    assert.equal(show.doubanUrl, verified ? 'https://movie.douban.com/subject/123456/' : '');
    await helpers.enrichDoubanLinks([show]);
    assert.equal(show.doubanUrl, `https://movie.douban.com/subject/${verified ? '123456' : '222222'}/`);
    assert.equal(show.doubanMatchedTitle, show.title, 'season evidence in a subtitle must survive lookup and caching');
    const saved = JSON.parse(files.get(join(dataDir, 'image_cache.json'))).show;
    for (const field of ['doubanUrl', 'doubanId', 'doubanMatchedTitle']) assert.equal(saved[field], show[field], field);
    const count = requests.length;
    await helpers.enrichCoversFromTMDB([show]);
    assert.equal(requests.length, count, 'verified subject evidence should survive the next reusable-cache pass');
    assert.equal(show.doubanMatchedTitle, show.title);
  });
}

test('reusable TMDB season caches cannot overwrite independent subject evidence', async () => {
  const cached = seasonCache({ doubanUrl: 'https://movie.douban.com/subject/999999/' });
  const { helpers, files } = loadHelpers({ initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) } });
  const show = {
    id: 'show', title: cached.title, year: 2026, mediaType: '电视剧', regional: '韩国', coverImg: cached.url,
    doubanUrl: 'https://movie.douban.com/subject/123456/', doubanId: '123456', doubanMatchedTitle: cached.title,
  };
  await helpers.enrichCoversFromTMDB([show]);
  assert.equal(show.doubanUrl, 'https://movie.douban.com/subject/123456/');
  assert.equal(show.doubanId, '123456');
  assert.equal(show.doubanMatchedTitle, show.title);
  const saved = JSON.parse(files.get(join(dataDir, 'image_cache.json'))).show;
  assert.equal(saved.doubanUrl, show.doubanUrl);
  assert.equal(saved.doubanId, show.doubanId);
});

test('season caches clear mismatched subject IDs and retain consistent cached verification', async () => {
  for (const consistent of [false, true]) {
    const cached = seasonCache({ doubanUrl: 'https://movie.douban.com/subject/123456/', doubanId: consistent ? '123456' : '999999', doubanMatchedTitle: '财阀X刑警第2季' });
    const { helpers, files } = loadHelpers({ initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) } });
    const show = { id: 'show', title: cached.title, year: 2026, mediaType: '电视剧', regional: '韩国', coverImg: cached.url };
    await helpers.enrichCoversFromTMDB([show]);
    const saved = JSON.parse(files.get(join(dataDir, 'image_cache.json'))).show;
    if (consistent) {
      assert.equal(show.doubanUrl, cached.doubanUrl);
      assert.equal(show.doubanId, cached.doubanId);
      assert.equal(show.doubanMatchedTitle, cached.doubanMatchedTitle);
    } else {
      for (const entry of [show, saved]) {
        assert.equal(entry.doubanUrl, '');
        assert.equal(Object.hasOwn(entry, 'doubanId'), false);
        assert.equal(Object.hasOwn(entry, 'doubanMatchedTitle'), false);
      }
    }
  }
});

test('Douban season evidence from an English subtitle survives the next TMDB cache pass', async () => {
  const cached = seasonCache({ title: '酒鬼都市女人们第1季', matchedTitle: '酒鬼都市女人们第1季', matchedSeriesTitle: '酒鬼都市女人们', year: 2021, tmdbSeasonNumber: 1, tmdbUrl: 'https://www.themoviedb.org/tv/220074/season/1' });
  let requests = 0;
  const { helpers, files } = loadHelpers({
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) },
    fetchImpl: async url => {
      requests++;
      assert.ok(url.includes('movie.douban.com/j/subject_suggest'));
      return response([{ id: '34849938', title: '酒鬼都市女人们', sub_title: 'Work Later Drink Now Season 1', year: '2021' }]);
    },
  });
  const show = { id: 'show', title: cached.title, year: 2021, mediaType: '电视剧', regional: '韩国', coverImg: cached.url };
  await helpers.enrichDoubanLinks([show]);
  assert.equal(show.doubanUrl, 'https://movie.douban.com/subject/34849938/');
  assert.equal(show.doubanMatchedTitle, 'Work Later Drink Now Season 1');
  assert.equal(show.doubanMatchedSeasonNumber, 1);
  const count = requests;
  await helpers.enrichCoversFromTMDB([show]);
  assert.equal(requests, count);
  assert.equal(show.doubanUrl, 'https://movie.douban.com/subject/34849938/');
  assert.equal(JSON.parse(files.get(join(dataDir, 'image_cache.json'))).show.doubanMatchedSeasonNumber, 1);
});

test('season descriptions use the confirmed season endpoint and never a series Wikipedia fallback', async () => {
  for (const returnedSeason of [2, 1, null]) {
    const requests = [];
    const { helpers } = loadHelpers({
      env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: seasonCache() }) },
      fetchImpl: async url => {
        requests.push(url);
        if (returnedSeason === null) return response(null, { status: 503 });
        return response({ season_number: returnedSeason, overview: '第二季独立的可靠剧情介绍，保留本季的故事和人物。' });
      },
    });
    const show = {
      id: 'show', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国',
      description: '本季短简介', descriptionSource: 'yfsp', wikipediaUrl: 'https://zh.wikipedia.org/wiki/Series',
    };
    await helpers.enrichDescriptions([show]);
    assert.deepEqual(requests, ['https://api.themoviedb.org/3/tv/220074/season/2?language=zh-CN']);
    assert.equal(show.descriptionSource, returnedSeason === 2 ? 'tmdb' : 'yfsp');
    assert.equal(show.description, returnedSeason === 2 ? '第二季独立的可靠剧情介绍，保留本季的故事和人物。' : '本季短简介');
  }
  const { helpers } = loadHelpers({
    env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: seasonCache({ version: 14, tmdbUrl: 'https://www.themoviedb.org/tv/220074' }) }) },
    fetchImpl: async () => { assert.fail('an unconfirmed series cache must not supply a season description'); },
  });
  const unconfirmed = { id: 'show', title: '财阀X刑警第2季', description: '已有本季介绍', wikipediaUrl: 'https://zh.wikipedia.org/wiki/Series' };
  await helpers.enrichDescriptions([unconfirmed]);
  assert.equal(unconfirmed.description, '已有本季介绍');
});

test('an unverified historical season link cannot supply a synopsis without entity evidence', async () => {
  for (const cache of [{}, { show: seasonCache({ matchedSeriesTitle: undefined }) }]) {
    const requests = [];
    const { helpers } = loadHelpers({
      env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify(cache) },
      fetchImpl: async url => { requests.push(url); return response({ season_number: 2, overview: '错误系列的很长简介，不应进入该节目的来源事实。' }); },
    });
    const show = {
      id: 'show', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国',
      description: '已有本季可靠介绍', descriptionSource: 'yfsp',
      tmdbUrl: 'https://www.themoviedb.org/tv/220074/season/2',
      wikipediaUrl: 'https://zh.wikipedia.org/wiki/Series',
    };
    await helpers.enrichDescriptions([show]);
    assert.deepEqual(requests, []);
    assert.equal(show.description, '已有本季可靠介绍');
    assert.equal(show.descriptionSource, 'yfsp');
  }
});

test('legacy long series synopses migrate to the real shorter season synopsis once', async () => {
  // Freeze the published 239-character first-season text so future data repairs cannot invalidate this regression.
  const previous = {
    id: 'historical-comedian-season4', title: '欢乐喜剧人第4季', year: 2018, mediaType: '综艺', regional: '大陆',
    description: '2015年4月，一档有东方卫视与欢乐传媒联合打造的明星喜剧经验真人秀节目《欢乐喜剧人》正式与全国观众界面。节目延请国内各界极具代表性的喜剧明星加盟，如在时尚都市男女中知名度颇高的开心麻花、东北军后起之秀宋小宝、心宽体胖的女汉子贾玲、相声领域的李菁和曹云金、邓超做老板的白眉工作室、爱笑兄弟乔杉、修睿，此外更有高晓攀、九孔、刘仪伟、吴君如等人的乱入，让节目精彩纷呈，笑果不断。除此之外，被万千女性视为男神的吴秀波担当主持，使这档节目平添了更多的看点。。最强喜剧人大混战，不容错过。',
    descriptionSource: 'tmdb', tmdbUrl: 'https://www.themoviedb.org/tv/104552/season/4',
  };
  assert.equal(previous.description.length, 239);
  const cache = seasonCache({
    title: previous.title, year: previous.year, mediaType: previous.mediaType, matchedTitle: '欢乐喜剧人第4季',
    matchedSeriesTitle: undefined, tmdbId: 104552, tmdbSeriesId: 104552, tmdbSeasonNumber: 4, tmdbUrl: previous.tmdbUrl,
  });
  const verified = { ...cache, matchedSeriesTitle: '欢乐喜剧人' };
  const requests = [];
  const { helpers } = loadHelpers({
    env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [previous.id]: verified }) },
    fetchImpl: async url => { requests.push(url); return response({ season_number: 4, overview: '第四季由郭德纲主持，新喜剧团队登上竞演舞台。' }); },
  });
  const show = { ...previous };
  await helpers.enrichDescriptions([show]);
  assert.equal(show.description, '第四季由郭德纲主持，新喜剧团队登上竞演舞台。');
  assert.equal(show.descriptionSource, 'tmdb');
  assert.equal(show.descriptionTmdbSeasonUrl, cache.tmdbUrl);
  assert.deepEqual(requests, ['https://api.themoviedb.org/3/tv/104552/season/4?language=zh-CN']);
  await helpers.enrichDescriptions([show]);
  assert.equal(requests.length, 1, 'a confirmed short season synopsis must not fetch again solely because it is short');
  const restored = helpers.mergePreviousShowState(helpers.applyLiveFields({ title: show.title, description: '本季种子兜底简介' }, null), show);
  await helpers.enrichDescriptions([restored]);
  assert.equal(restored.description, show.description);
  assert.equal(restored.descriptionTmdbSeasonUrl, show.descriptionTmdbSeasonUrl);
  assert.equal(requests.length, 1, 'description evidence must survive next-run seed merging');
});

test('empty confirmed season synopses retire legacy series text but transient failures preserve it', async () => {
  for (const scenario of ['empty', 'seed-fallback', 'failed', 'other-season']) {
    const previous = { id: 'show', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国', description: '旧系列简介，只有第一季的剧情，不能冒充第二季的事实。'.repeat(5), descriptionSource: 'wikipedia' };
    const { helpers } = loadHelpers({
      env: { TMDB_TOKEN: 'test-token' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: seasonCache() }) },
      fetchImpl: async () => scenario === 'failed'
        ? response(null, { status: 503 })
        : response({ season_number: scenario === 'other-season' ? 1 : 2, overview: '' }),
    });
    const show = scenario === 'seed-fallback'
      ? helpers.mergePreviousShowState(helpers.applyLiveFields({ ...previous, description: '本季种子兜底简介', descriptionSource: 'seed' }, null), previous)
      : { ...previous };
    await helpers.enrichDescriptions([show]);
    if (scenario === 'empty') {
      assert.equal(show.description, '');
      assert.equal(show.descriptionSource, undefined);
    } else if (scenario === 'seed-fallback') {
      assert.equal(show.description, '本季种子兜底简介');
      assert.equal(show.descriptionSource, 'seed');
      assert.equal(JSON.stringify(show).includes('_seasonDescriptionFallback'), false, 'fallback bookkeeping must stay private');
    } else {
      assert.equal(show.description, previous.description);
      assert.equal(show.descriptionSource, previous.descriptionSource);
    }
    assert.equal(show.descriptionTmdbSeasonUrl, undefined);
  }
});

test('same-day discoveries accumulate by identity and survive later empty or failed scans', async () => {
  let searchResults = [{ title: '新韩剧第2季', regional: '韩国', atypeName: '电视剧', postTime: '2026-01-01', score: 8, hot: 100000, contxt: 'new2' }];
  let failed = false;
  const { helpers, files } = loadHelpers({ fetchImpl: async () => failed
    ? response(null, { status: 503 })
    : response({ data: { info: [{ result: searchResults }] } }) });
  const first = await helpers.discoverNewKDramas(new Map(), new Map());
  const readDay = () => JSON.parse(files.get(join(dataDir, 'discovery.json')))['2026-09-30'];
  assert.equal(readDay().totalFound, 1);
  searchResults = [searchResults[0], { ...searchResults[0], title: '新韩剧第3季', contxt: 'new3' }];
  const second = await helpers.discoverNewKDramas(new Map(), new Map(first.map(show => [show.id, show])));
  assert.equal(readDay().totalFound, 2);
  const known = new Map([...first, ...second].map(show => [show.id, show]));
  await helpers.discoverNewKDramas(new Map(), known);
  assert.equal(readDay().totalFound, 2);
  failed = true;
  await helpers.discoverNewKDramas(new Map(), known);
  assert.deepEqual(readDay().shows.map(show => show.title), ['新韩剧第2季', '新韩剧第3季']);
  assert.equal(readDay().totalFound, 2);
});

test('homepage discoveries persist by category, retain rejected observations, and accumulate within a day', async () => {
  const previousShow = (id, title, mediaType, regional) => ({
    id, title, mediaType, regional, year: 2026, score: 8, playCount: 100000,
    category: mediaType === '综艺' ? 'variety' : 'korean_drama',
    scrapedAt: '2026-09-29T04:00:00Z', firstSeenAt: '2026-09-01T04:00:00Z',
    coverImg: 'https://static.yfsp.tv/discovery.jpg', yfspUrl: `https://www.yfsp.tv/play/${id}`,
  });
  const knownDrama = previousShow('known-drama', '既有发现测试剧', '电视剧', '韩国');
  const knownVariety = previousShow('known-variety', '既有发现测试综艺', '综艺', '大陆');
  const previous = { lastUpdated: '2026-09-29T04:00:00Z', stats: { totalScraped: 30 }, koreanDramas: [knownDrama], chineseVariety: [knownVariety], otherDramas: [] };
  const item = (mediaKey, title, mediaType = '电视剧', extra = {}) => ({
    mediaKey, title, mediaType, regional: mediaType === '综艺' ? '大陆' : '韩国',
    score: 8, playCount: 100000, publishTime: '2026-09-01',
    coverImgUrl: 'https://static.yfsp.tv/discovery.jpg', ...extra,
  });
  let current = [
    item(knownDrama.id, knownDrama.title), item(knownVariety.id, knownVariety.title, '综艺'),
    item('new-drama', '跨分类首次发现'), item('new-variety', '跨分类首次发现', '综艺'),
    item('unrated-drama', '未评分首次发现剧', '电视剧', { score: 0 }),
    item('rule-rejected', '规则拒绝首次发现剧', '电视剧', { description: '血腥丧尸题材。' }),
  ];
  const { helpers, files } = loadHelpers({
    initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    env: DISCOVERY_AI_ENV, fetchImpl: approvingDiscoveryAI(async url => {
      if (url.includes('api.yfsp.tv/api/list/index')) return response({ data: { list: [{ name: '电视剧', list: current }] } });
      return response(null, { status: 503 });
    }),
  });
  const today = () => JSON.parse(files.get(join(dataDir, 'discovery.json')))['2026-09-30'];
  await helpers.main();
  assert.equal(today().totalFound, 4, 'both homepage categories and rejected observations must be monitored');
  assert.deepEqual(today().shows.filter(show => show.title === '跨分类首次发现').map(show => show.mediaType).sort(), ['电视剧', '综艺']);
  assert.equal(today().shows.some(show => show.title.startsWith('既有')), false);
  assert.equal(today().shows.every(show => show.source === 'api_index'), true);
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.equal(published.koreanDramas.some(show => show.id === 'rule-rejected'), false);
  assert.equal(published.koreanDramas.some(show => show.id === 'unrated-drama'), true);

  current = [...current, item('later-drama', '同日稍后首次发现剧')];
  await helpers.main();
  assert.equal(today().totalFound, 5, 'later runs append discoveries without losing earlier observations');
  await helpers.main();
  assert.equal(today().totalFound, 5, 'repeated observations must not inflate the daily count');
});

test('a homepage candidate rejected by AI remains in discovery monitoring', async () => {
  const item = {
    mediaKey: 'ai-rejected-homepage', title: '智能拒绝首次发现剧', mediaType: '电视剧', regional: '韩国',
    publishTime: '2026-09-01', score: 8, playCount: 100000, coverImgUrl: 'https://static.yfsp.tv/discovery.jpg',
  };
  const { helpers, files } = loadHelpers({
    env: { OPENROUTER_API_KEY: 'test-token' },
    fetchImpl: async (url, options) => {
      if (url.includes('api.yfsp.tv/api/list/index')) return response({ data: { list: [{ name: '电视剧', list: [item] }] } });
      if (url.includes('openrouter.ai')) {
        const schema = JSON.parse(options.body).response_format.json_schema;
        const ids = schema.schema.properties.results.items.properties.id.enum;
        return response({ choices: [{ message: { content: JSON.stringify({ results: ids.map(id => ({
          id, ok: id !== item.mediaKey, recommendationScore100: 80, recommendationLevel: 'strong', r: '筛选结果', d: '资料待补充。',
        })) }) } }] });
      }
      return response(null, { status: 503 });
    },
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.equal(published.koreanDramas.some(show => show.id === item.mediaKey), false);
  const discovered = JSON.parse(files.get(join(dataDir, 'discovery.json')))['2026-09-30'];
  assert.equal(discovered.shows.some(show => show.title === item.title), true, 'discovery means first observation, independently of recommendation acceptance');
});

test('shared discovery monitoring preserves legacy drama entries and distinct source regions', async () => {
  const legacy = { title: '跨地区发现测试', year: 2026, score: 7, source: 'search' };
  const oldDay = { timestamp: '2026-09-29T04:00:00Z', totalFound: 1, shows: [{ title: '旧日发现记录', year: 2026 }] };
  const { helpers, files } = loadHelpers({
    initialFiles: { [join(dataDir, 'discovery.json')]: JSON.stringify({
      '2026-09-29': oldDay,
      '2026-09-30': { timestamp: '2026-09-30T00:00:00Z', totalFound: 1, shows: [legacy] },
    }) },
  });
  const live = ['大陆', '韩国'].map((regional, index) => helpers.normalizeItem(catalogRow(`regional-${index}`, legacy.title, '综艺', regional,
    { publishTime: '2026-08-01T00:00:00Z', score: '8', playCount: 100000 })));
  const candidates = helpers.discoverNewVariety(new Map(live.map(show => [show.id, show])), new Map());
  assert.equal(candidates.length, 2, 'same-title variety shows from different regions retain separate identities');
  const history = JSON.parse(files.get(join(dataDir, 'discovery.json')));
  assert.equal(history['2026-09-30'].totalFound, 3, 'legacy Korean drama and both regional varieties remain separate');
  assert.deepEqual(history['2026-09-30'].shows.find(show => !show.mediaType), legacy);
  assert.deepEqual(history['2026-09-29'], oldDay);
});

test('KDrama discovery preserves existing aliases and deduplicates candidates by media identity', async () => {
  const existing = {
    id: 'same-live-id', title: '菜鸟炊事兵', year: 2026, mediaType: '电视剧', seedId: 'seed_kd_2026_15',
    description: '先前可靠来源的军营成长剧情简介。', descriptionSource: 'tmdb',
    coverImg: 'https://image.tmdb.org/t/p/original/reliable.jpg', firstSeenAt: '2026-01-01T00:00:00Z',
  };
  const known = new Map([[existing.id, existing]]);
  const raw = { title: '菜鸟伙房兵', regional: '韩国', atypeName: '电视剧', postTime: '2026-05-11', score: 8.9, hot: 50000, contxt: existing.id };
  const newSeason = { ...raw, title: '菜鸟炊事兵第2季', contxt: 'new-season' };
  const { helpers, files } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [
    raw, { ...raw, contxt: 'same-alias-other-id' }, newSeason, { ...newSeason, title: '菜鸟炊事兵第二季' },
  ] }] } }) });
  const live = new Map([['live-alias', { ...existing, id: 'live-alias', title: raw.title, score: 8.9, regional: '韩国' }]]);
  const discovered = await helpers.discoverNewKDramas(live, known);
  for (const show of discovered) known.set(show.id, show);
  assert.equal(known.get(existing.id), existing, 'search discovery must not replace the already merged object');
  assert.deepEqual(Array.from(discovered, show => show.id), ['new-season']);
  assert.equal(JSON.parse(files.get(join(dataDir, 'discovery.json')))['2026-09-30'].totalFound, 1);
});

test('variety discovery cannot overwrite a current-year seed with the same media premiere year', async () => {
  const existing = {
    id: 'hello-live-id', title: '你好星期六', year: 2026, mediaType: '综艺', seedId: 'seed_var_2026_07',
    description: '上轮可靠来源节目简介。', descriptionSource: 'tmdb', isSerial: true,
  };
  const known = new Map([[existing.id, existing]]);
  const { helpers } = loadHelpers();
  const live = new Map([
    catalogRow('hello-other-id', existing.title, '综艺', '大陆', { date: '2022-01-01T00:00:00', updateStatus: '更新到20260926', playCount: 200000 }),
    catalogRow('new-season', '新综艺第2季', '综艺', '大陆', { playCount: 200000 }),
    catalogRow('new-season-copy', '新综艺第二季', '综艺', '大陆', { playCount: 200000 }),
  ].map(row => [row.mediaKey, helpers.normalizeItem(row)]));
  const discovered = helpers.discoverNewVariety(live, known);
  for (const show of discovered) known.set(show.id, show);
  assert.equal(known.get(existing.id), existing);
  assert.equal(known.get(existing.id).year, 2026);
  assert.deepEqual(Array.from(discovered, show => show.id), ['new-season']);
});

test('other-drama anomalies are reported without blocking published categories, which stay guarded', () => {
  const { helpers } = loadHelpers();
  const previous = Array.from({ length: 20 }, (_, index) => ({ id: `same-${index}`, title: `剧目 ${index}` }));
  const reordered = previous.slice(10).concat(previous.slice(0, 10));
  const dataset = (shows, category = 'otherDramas') => ({ koreanDramas: [], chineseVariety: [], otherDramas: [], [category]: shows });
  assert.equal(helpers.assertOutputContinuity(dataset(reordered), dataset(previous)).length, 0);
  // 未公开的其他电视剧骤降或换血只告警，不能阻止韩剧和综艺推荐发布。
  assert.match(helpers.assertOutputContinuity(dataset(previous.slice(0, 9)), dataset(previous))[0], /数量.*骤降/u);
  const replacement = previous.map((show, index) => ({ id: `new-${index}`, title: `替换 ${index}` }));
  assert.match(helpers.assertOutputContinuity(dataset(replacement), dataset(previous))[0], /身份重合度异常/u);
  for (const category of ['koreanDramas', 'chineseVariety']) {
    assert.throws(() => helpers.assertOutputContinuity(dataset(previous.slice(0, 9), category), dataset(previous, category)), /DATA_GUARD.*数量.*骤降/u);
    assert.throws(() => helpers.assertOutputContinuity(dataset(replacement, category), dataset(previous, category)), /DATA_GUARD.*身份重合度异常/u);
  }
  assert.throws(() => helpers.assertOutputContinuity(dataset(reordered, 'koreanDramas'), dataset(previous, 'koreanDramas')), /头部推荐.*重合度异常/u);
});

test('rejected cache IDs copied into show links must prove the series title and region before season lookup', async () => {
  for (const invalidSeries of [
    { id: 203694, name: '另一部电视剧', origin_country: ['KR'] },
    { id: 203694, name: '财阀X刑警', origin_country: ['CN'] },
  ]) {
    const requests = [];
    const cached = seasonCache({ version: 14, tmdbId: 203694, tmdbSeriesId: 203694, matchedTitle: '另一部电视剧', tmdbUrl: 'https://www.themoviedb.org/tv/203694' });
    const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
      requests.push(url);
      if (url.includes('/tv/203694?')) return response(invalidSeries);
      if (url.includes('/search/tv?')) return response({ results: [] });
      assert.fail(`an unverified entity must not query its season: ${url}`);
    } });
    const rejectedUrl = 'https://www.themoviedb.org/tv/203694/season/2';
    const show = {
      id: 'show', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国',
      tmdbId: 203694, tmdbSeriesId: 203694, tmdbSeasonNumber: 2, tmdbUrl: rejectedUrl,
      primaryUrl: rejectedUrl, url: rejectedUrl, descriptionTmdbSeasonUrl: rejectedUrl,
      yfspUrl: 'https://www.yfsp.tv/play/show',
    };
    const found = await helpers.searchTMDBImage(show, { cacheEntry: cached });
    assert.equal(found.lookupState, 'not_found');
    assert.equal(requests[0], 'https://api.themoviedb.org/3/tv/203694?language=zh-CN');
    assert.equal(requests.some(url => url.includes('/season/')), false);
    for (const field of ['tmdbId', 'tmdbSeriesId', 'tmdbSeasonNumber', 'tmdbUrl', 'descriptionTmdbSeasonUrl']) assert.equal(show[field], undefined, `remove the explicitly disproved ${field}`);
    helpers.normalizeOutputShow(show);
    assert.equal(show.primaryUrl, show.yfspUrl);
    assert.equal(show.primaryUrlSource, 'yfsp');
  }
});

test('revalidated legacy caches retain an observed series title and become reusable', async () => {
  const cached = seasonCache({ version: 14, matchedTitle: '错误旧标题' });
  const requests = [];
  const { helpers, files } = loadHelpers({
    env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) },
    fetchImpl: async url => {
      requests.push(url);
      if (url.includes('/tv/220074?')) return response({ id: 220074, name: 'Flex X Cop', origin_country: ['KR'] });
      if (url.includes('/tv/220074/season/2?')) return response({ id: 401234, season_number: 2, name: '第2季', air_date: '2026-08-01', poster_path: '/confirmed.jpg' });
      if (url.includes('/tv/220074/external_ids')) return response({});
      assert.fail(`unexpected URL: ${url}`);
    },
  });
  const show = { id: 'show', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama', coverImg: 'https://static.yfsp.tv/source.jpg', tmdbSeriesId: 220074, tmdbUrl: 'https://www.themoviedb.org/tv/220074/season/2' };
  await helpers.enrichCoversFromTMDB([show]);
  const saved = JSON.parse(files.get(join(dataDir, 'image_cache.json'))).show;
  assert.equal(requests[0], 'https://api.themoviedb.org/3/tv/220074?language=zh-CN');
  assert.equal(saved.matchedSeriesTitle, 'Flex X Cop');
  assert.equal(saved.matchedTitle, 'Flex X Cop第2季');
  assert.equal(helpers.isReusableTMDBCoverCache(saved, show), true);
});

test('unverified series links require entity evidence once and verified caches keep the season fast path', async () => {
  const requests = [];
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
    requests.push(url);
    if (url.includes('/tv/220074?')) return response({ id: 220074, name: '财阀X刑警', origin_country: ['KR'] });
    if (url.includes('/tv/220074/season/2?')) return response({ id: 401234, season_number: 2, name: '第2季', air_date: '2026-08-01', poster_path: '/confirmed.jpg' });
    if (url.includes('/tv/220074/external_ids')) return response({});
    assert.fail(`unexpected URL: ${url}`);
  } });
  const found = await helpers.searchTMDBImage({ title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国', tmdbUrl: 'https://www.themoviedb.org/tv/220074' });
  assert.equal(found.tmdbId, 220074);
  assert.equal(requests[0], 'https://api.themoviedb.org/3/tv/220074?language=zh-CN');
  assert.equal(found.matchedSeriesTitle, '财阀X刑警');
  assert.equal(files.has(join(dataDir, 'image_cache.json')), false);

  requests.length = 0;
  const verified = await helpers.searchTMDBImage({ title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国', tmdbUrl: 'https://www.themoviedb.org/tv/220074' }, { cacheEntry: seasonCache() });
  assert.equal(verified.tmdbId, 220074);
  assert.equal(requests[0], 'https://api.themoviedb.org/3/tv/220074/season/2?language=zh-CN');
  assert.equal(requests.some(url => url.includes('/tv/220074?')), false);

  const cached = seasonCache();
  const reliable = { id: 'show', title: cached.title, year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama', coverImg: cached.url, tmdbUrl: cached.tmdbUrl, yfspUrl: 'https://www.yfsp.tv/play/show' };
  const failed = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) }, fetchImpl: async () => response(null, { status: 503 }) });
  await failed.helpers.enrichCoversFromTMDB([reliable]);
  assert.equal(reliable.coverImg, cached.url);
  assert.equal(reliable.tmdbUrl, cached.tmdbUrl);
  assert.equal(reliable.yfspUrl, 'https://www.yfsp.tv/play/show');
  assert.equal(JSON.parse(failed.files.get(join(dataDir, 'image_cache.json'))).show.notFound, undefined);
});

test('a disproved series is removed before publication and cannot return after a negative-cache retry', async () => {
  const requests = [];
  const fetchImpl = async url => {
    requests.push(url);
    if (url.includes('/tv/215072?')) return response({ id: 215072, name: '完全无关剧', origin_country: ['KR'] });
    if (url.includes('/search/tv?')) return response({ results: [] });
    if (url.includes('/tv/215072/season/2?')) return response({ id: 123, name: '第2季', season_number: 2, air_date: '2026-08-01', poster_path: '/wrong.jpg' });
    if (url.includes('/tv/215072/external_ids')) return response({});
    assert.fail(`unexpected URL: ${url}`);
  };
  const cached = seasonCache({
    version: 15, tmdbId: 215072, tmdbSeriesId: 215072, matchedTitle: '完全无关剧第2季', matchedSeriesTitle: undefined,
    tmdbUrl: 'https://www.themoviedb.org/tv/215072/season/2',
  });
  const show = {
    id: 'show', title: cached.title, year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama',
    coverImg: cached.url, yfspCoverImg: 'https://static.yfsp.tv/fallback.jpg', tmdbId: 215072, tmdbSeriesId: 215072,
    tmdbUrl: cached.tmdbUrl, primaryUrl: cached.tmdbUrl, url: cached.tmdbUrl,
    yfspUrl: 'https://www.yfsp.tv/play/show', descriptionTmdbSeasonUrl: cached.tmdbUrl,
  };
  const first = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl, initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) } });
  await first.helpers.enrichCoversFromTMDB([show]);
  assert.equal(JSON.parse(first.files.get(join(dataDir, 'image_cache.json'))).show.notFound, true);
  assert.equal(show.coverImg, 'https://static.yfsp.tv/fallback.jpg');
  first.helpers.normalizeOutputShow(show);
  assert.equal(show.tmdbUrl, undefined);
  assert.equal(show.tmdbId, undefined);
  assert.equal(show.tmdbSeriesId, undefined);
  assert.equal(show.descriptionTmdbSeasonUrl, undefined);
  assert.equal(show.primaryUrl, show.yfspUrl);
  const second = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl, initialFiles: Object.fromEntries(first.files), date: '2026-09-30T17:00:00Z' });
  await second.helpers.enrichCoversFromTMDB([show]);
  assert.equal(requests.filter(url => url.includes('/tv/215072?')).length, 1, 'the disproved ID must be absent from the next published snapshot');
  assert.equal(requests.some(url => url.includes('/season/')), false, 'a wrong series must never reach its season even when the prior cache lost its ID');
  assert.equal(show.coverImg, 'https://static.yfsp.tv/fallback.jpg');
  assert.equal(JSON.parse(second.files.get(join(dataDir, 'image_cache.json'))).show.notFound, true);
  second.helpers.normalizeOutputShow(show);
  assert.equal(show.primaryUrl, show.yfspUrl);
});

test('disproved series posters without a fallback cannot survive normalization or a process restart', async () => {
  for (const fallback of ['', 'https://static.yfsp.tv/fallback.jpg']) {
    const cached = seasonCache({
      tmdbId: 215072, tmdbSeriesId: 215072, matchedSeriesTitle: undefined,
      url: 'https://image.tmdb.org/t/p/original/wrong-entity.jpg',
      tmdbUrl: 'https://www.themoviedb.org/tv/215072/season/2',
    });
    const fetchImpl = async url => {
      if (url.includes('/tv/215072?')) return response({ id: 215072, name: '完全无关剧', origin_country: ['KR'] });
      if (url.includes('/search/tv?')) return response({ results: [] });
      assert.fail(`an explicitly rejected entity cannot supply its poster: ${url}`);
    };
    const first = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl, initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) } });
    const show = {
      id: 'show', title: cached.title, year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama',
      coverImg: cached.url, coverSource: 'tmdb', ...(fallback ? { yfspCoverImg: fallback } : {}),
      tmdbId: 215072, tmdbSeriesId: 215072, tmdbUrl: cached.tmdbUrl, yfspUrl: 'https://www.yfsp.tv/play/show',
    };
    await first.helpers.enrichCoversFromTMDB([show]);
    first.helpers.normalizeOutputShow(show);
    assert.equal(show.coverImg, fallback);
    assert.notEqual(show.coverSource, 'tmdb');
    assert.equal(show.primaryUrl, show.yfspUrl);
    assert.equal(first.helpers.isRenderableShow(show), Boolean(fallback), 'a confirmed wrong poster must be replaced or withheld');
    const second = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl, initialFiles: Object.fromEntries(first.files), date: '2026-09-30T17:00:00Z' });
    await second.helpers.enrichCoversFromTMDB([show]);
    second.helpers.normalizeOutputShow(show);
    assert.equal(show.coverImg, fallback);
    assert.equal(second.helpers.isRenderableShow(show), Boolean(fallback));
  }
});

test('a verified replacement series supersedes explicitly disproved historical links', async () => {
  const cached = seasonCache({ version: 15, tmdbId: 215072, tmdbSeriesId: 215072, matchedSeriesTitle: undefined, tmdbUrl: 'https://www.themoviedb.org/tv/215072/season/2' });
  const { helpers, files } = loadHelpers({
    env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) },
    fetchImpl: async url => {
      if (url.includes('/tv/215072?')) return response({ id: 215072, name: '完全无关剧', origin_country: ['KR'] });
      if (url.includes('/search/tv?')) return response({ results: [{ id: 220074, name: '财阀X刑警', origin_country: ['KR'], poster_path: '/series.jpg' }] });
      if (url.includes('/tv/220074/season/2?')) return response({ id: 401234, season_number: 2, name: '第2季', air_date: '2026-08-01', poster_path: '/correct.jpg' });
      if (url.includes('/tv/220074/external_ids')) return response({});
      assert.fail(`unexpected URL: ${url}`);
    },
  });
  const show = { id: 'show', title: cached.title, year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama', coverImg: cached.url, tmdbId: 215072, tmdbSeriesId: 215072, tmdbUrl: cached.tmdbUrl, primaryUrl: cached.tmdbUrl, yfspUrl: 'https://www.yfsp.tv/play/show' };
  await helpers.enrichCoversFromTMDB([show]);
  helpers.normalizeOutputShow(show);
  assert.equal(show.primaryUrl, 'https://www.themoviedb.org/tv/220074/season/2');
  assert.equal(show.tmdbId, 220074);
  assert.equal(show.tmdbSeriesId, 220074);
  assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/correct.jpg');
  assert.equal(JSON.parse(files.get(join(dataDir, 'image_cache.json'))).show.matchedSeriesTitle, '财阀X刑警');
});

test('disproved TMDB entities lose associated external links and sourced facts before publication', async () => {
  for (const descriptionSource of ['tmdb', 'wikipedia', 'douban']) {
    const cached = seasonCache({
      version: 15, tmdbId: 215072, tmdbSeriesId: 215072, matchedSeriesTitle: undefined,
      tmdbUrl: 'https://www.themoviedb.org/tv/215072/season/2',
      doubanUrl: 'https://movie.douban.com/subject/999999/', imdbUrl: 'https://www.imdb.com/title/tt999999/',
      wikipediaUrl: 'https://zh.wikipedia.org/wiki/Wrong_series', wikidataId: 'Q999999',
    });
    const show = {
      ...cached, id: 'show', category: 'korean_drama', regional: '韩国', coverImg: cached.url,
      yfspCoverImg: 'https://static.yfsp.tv/correct.jpg', yfspUrl: 'https://www.yfsp.tv/play/correct',
      primaryUrl: cached.doubanUrl, url: cached.doubanUrl, primaryUrlSource: 'douban',
      description: '无关剧的爱情、温馨、治愈、喜剧剧情。', descriptionSource,
    };
    const fetchImpl = async url => {
      if (url.includes('/tv/215072?')) return response({ id: 215072, name: '完全不同的剧', origin_country: ['KR'] });
      if (url.includes('/search/tv?')) return response({ results: [] });
      assert.fail(`a rejected entity must not supply other metadata: ${url}`);
    };
    const first = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) }, fetchImpl });
    await first.helpers.enrichCoversFromTMDB([show]);
    await first.helpers.enrichDescriptions([show]);
    first.helpers.normalizeOutputShow(show);
    for (const field of ['tmdbId', 'tmdbUrl', 'doubanUrl', 'imdbUrl', 'wikipediaUrl', 'wikidataId']) {
      assert.ok(!show[field], `${descriptionSource}: discard ${field} tied to the rejected cache entity`);
    }
    assert.equal(show.description, '');
    assert.equal(show.descriptionSource, undefined);
    assert.equal(show.primaryUrl, show.yfspUrl);
    assert.equal(first.helpers.scoreKDrama({ ...show }), first.helpers.scoreKDrama({ ...show, description: '' }));
    const second = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, initialFiles: Object.fromEntries(first.files), fetchImpl, date: '2026-09-30T17:00:00Z' });
    await second.helpers.enrichCoversFromTMDB([show]);
    await second.helpers.enrichDescriptions([show]);
    second.helpers.normalizeOutputShow(show);
    assert.equal(show.primaryUrl, show.yfspUrl);
    assert.equal(show.description, '');
  }
});

test('rejecting a TMDB entity preserves independent source facts and Douban verification', async () => {
  for (const replacement of [false, true]) {
    for (const descriptionSource of ['yfsp', 'douban', 'wikipedia']) {
      const cached = seasonCache({
        version: 15, tmdbId: 215072, tmdbSeriesId: 215072, matchedSeriesTitle: undefined,
        tmdbUrl: 'https://www.themoviedb.org/tv/215072/season/2',
        doubanUrl: 'https://movie.douban.com/subject/999999/', wikipediaUrl: 'https://zh.wikipedia.org/wiki/Wrong_series',
      });
      const show = {
        ...cached, id: 'show', category: 'korean_drama', regional: '韩国', coverImg: cached.url,
        yfspCoverImg: 'https://static.yfsp.tv/correct.jpg', yfspUrl: 'https://www.yfsp.tv/play/correct',
        doubanUrl: 'https://movie.douban.com/subject/123456/', doubanId: '123456', doubanMatchedTitle: cached.title,
        wikipediaUrl: 'https://zh.wikipedia.org/wiki/Correct_series',
        description: '来自独立来源的职场喜剧简介。', descriptionSource,
      };
      // enrichDoubanLinks also records an independently searched subject on an existing TMDB cache.
      if (descriptionSource === 'douban') Object.assign(cached, { doubanUrl: show.doubanUrl, doubanId: show.doubanId, doubanMatchedTitle: show.doubanMatchedTitle });
      const { helpers } = loadHelpers({
        env: { TMDB_TOKEN: 'test-token' }, initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) },
        fetchImpl: async url => {
          if (url.includes('/tv/215072?')) return response({ id: 215072, name: '完全不同的剧', origin_country: ['KR'] });
          if (url.includes('/search/tv?')) return response({ results: replacement ? [{ id: 220074, name: '财阀X刑警', origin_country: ['KR'], poster_path: '/series.jpg' }] : [] });
          if (url.includes('/tv/220074/season/2?')) return response({ id: 401234, season_number: 2, name: '第2季', air_date: '2026-08-01', poster_path: '/correct.jpg' });
          if (url.includes('/tv/220074/external_ids')) return response({});
          assert.fail(`unexpected URL: ${url}`);
        },
      });
      await helpers.enrichCoversFromTMDB([show]);
      helpers.normalizeOutputShow(show);
      assert.equal(show.description, '来自独立来源的职场喜剧简介。');
      assert.equal(show.descriptionSource, descriptionSource);
      assert.equal(show.doubanUrl, 'https://movie.douban.com/subject/123456/');
      assert.equal(show.doubanMatchedTitle, cached.title);
      assert.equal(show.wikipediaUrl, 'https://zh.wikipedia.org/wiki/Correct_series');
      assert.equal(show.yfspUrl, 'https://www.yfsp.tv/play/correct');
    }
  }
});

test('transient series failures preserve historical links, IDs, cover and description evidence', async () => {
  const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async () => response(null, { status: 503 }) });
  const seasonUrl = 'https://www.themoviedb.org/tv/220074/season/2';
  const show = {
    id: 'show', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧', regional: '韩国',
    tmdbId: 220074, tmdbSeriesId: 220074, tmdbSeasonNumber: 2, tmdbUrl: seasonUrl, primaryUrl: seasonUrl,
    coverImg: 'https://image.tmdb.org/t/p/original/reliable.jpg', description: '已有本季可靠简介', descriptionSource: 'tmdb',
    descriptionTmdbSeasonUrl: seasonUrl,
    doubanUrl: 'https://movie.douban.com/subject/123456/', imdbUrl: 'https://www.imdb.com/title/tt123456/',
    wikipediaUrl: 'https://zh.wikipedia.org/wiki/Correct_series', wikidataId: 'Q123456',
  };
  const snapshot = { ...show };
  assert.equal((await helpers.searchTMDBImage(show, { cacheEntry: { ...show, source: 'tmdb', version: 15 } })).lookupState, 'unknown');
  for (const field of Object.keys(snapshot)) assert.equal(show[field], snapshot[field], `preserve ${field} during a temporary outage`);
  helpers.normalizeOutputShow(show);
  assert.equal(show.primaryUrl, seasonUrl);
});

test('old current-version season caches without an observed series title cannot certify themselves', async () => {
  const requests = [];
  const cached = seasonCache({ tmdbId: 215072, tmdbSeriesId: 215072, matchedSeriesTitle: undefined, tmdbUrl: 'https://www.themoviedb.org/tv/215072/season/2' });
  const { helpers, files } = loadHelpers({
    env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) },
    fetchImpl: async url => {
      requests.push(url);
      if (url.includes('/tv/215072?')) return response({ id: 215072, name: '完全无关剧', origin_country: ['KR'] });
      if (url.includes('/search/tv?')) return response({ results: [] });
      assert.fail(`a manufactured matchedTitle must not reach its season: ${url}`);
    },
  });
  const show = { id: 'show', title: cached.title, year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama', coverImg: cached.url, yfspCoverImg: 'https://static.yfsp.tv/fallback.jpg', tmdbId: 215072, tmdbUrl: cached.tmdbUrl };
  assert.equal(helpers.isReusableTMDBCoverCache(cached, show), false);
  await helpers.enrichCoversFromTMDB([show]);
  assert.equal(requests[0], 'https://api.themoviedb.org/3/tv/215072?language=zh-CN');
  assert.equal(requests.some(url => url.includes('/season/')), false);
  assert.equal(show.coverImg, 'https://static.yfsp.tv/fallback.jpg');
  assert.equal(JSON.parse(files.get(join(dataDir, 'image_cache.json'))).show.notFound, true);
});

test('an exhausted optional-enrichment budget cannot query or alter reliable media and descriptions', async () => {
  const requests = [];
  const cached = seasonCache();
  const { helpers } = loadHelpers({
    env: { TMDB_TOKEN: 'test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ show: cached }) },
    fetchImpl: async url => { requests.push(url); return response(null, { status: 503 }); },
  });
  helpers.setEnrichmentDeadline(Date.parse('2026-09-30T03:59:59Z'));
  const show = { id: 'show', title: cached.title, year: 2026, mediaType: '电视剧', regional: '韩国', coverImg: cached.url, tmdbUrl: cached.tmdbUrl, description: '已有本季可靠介绍', descriptionSource: 'yfsp' };
  assert.equal((await helpers.searchTMDBImage(show)).lookupState, 'unknown');
  await helpers.enrichCoversFromTMDB([show]);
  await helpers.enrichDescriptions([show]);
  assert.deepEqual(requests, []);
  assert.equal(show.coverImg, cached.url);
  assert.equal(show.tmdbUrl, cached.tmdbUrl);
  assert.equal(show.description, '已有本季可靠介绍');
  assert.equal(show.descriptionSource, 'yfsp');
});

test('dead YFSP search thumbnails are published as their full-size originals', () => {
  const { helpers } = loadHelpers();
  const show = helpers.normalizeOutputShow({
    id: 'thumb', title: '缩略图封面', year: 2021, mediaType: '综艺', regional: '大陆',
    coverImg: 'https://static.yfsp.tv/upload/video/202102211656175652868s.gif',
    yfspCoverImg: 'https://static.yfsp.tv/upload/video/202102211656175652868s.gif',
    yfspUrl: 'https://www.yfsp.tv/play/thumb',
  });
  assert.equal(show.coverImg, 'https://static.yfsp.tv/upload/video/202102211656175652868.gif');
  assert.equal(show.yfspCoverImg, 'https://static.yfsp.tv/upload/video/202102211656175652868.gif');
  for (const kept of [
    'https://static.yfsp.tv/upload/video/202609221854045416180.gif',
    'https://static.yfsp.tv/upload/video/833771c7518940a79e96f55a52f91640.gif',
    'https://image.tmdb.org/t/p/original/poster.jpg',
  ]) {
    assert.equal(helpers.normalizeOutputShow({ id: 'kept', title: '原图', coverImg: kept }).coverImg, kept, 'only timestamped search thumbnails are rewritten');
  }
});

test('a GIF fallback cover respects the TMDB negative cache instead of searching every run', async () => {
  let tmdbCalls = 0;
  const { helpers } = loadHelpers({
    env: { TMDB_TOKEN: 'tmdb-test-token' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ gif: {
      title: '动图兜底', year: 2021, mediaType: '综艺', source: 'tmdb', version: 16,
      negativeLookupVersion: 2, notFound: true, cachedAt: '2026-09-29T04:00:00Z',
    } }) },
    fetchImpl: async () => { tmdbCalls++; return response({ results: [] }); },
  });
  const show = {
    id: 'gif', title: '动图兜底', year: 2021, mediaType: '综艺', regional: '大陆', category: 'variety',
    coverImg: 'https://static.yfsp.tv/upload/video/202102211656175652868.gif',
    yfspUrl: 'https://www.yfsp.tv/play/gif',
  };
  await helpers.enrichCoversFromTMDB([show]);
  assert.equal(tmdbCalls, 0, 'an unchanged query cannot succeed one run after a confirmed miss');
  assert.equal(show.coverImg, 'https://static.yfsp.tv/upload/video/202102211656175652868.gif');
});

test('a season-specific alias cannot match a different season by edit distance', () => {
  const { helpers } = loadHelpers();
  const seed = helpers.SEED_KDRAMAS.find(show => show.title === '酒鬼都市男女');
  const live = title => ({ id: title, title, mediaType: '电视剧', regional: '韩国', year: 2022, score: 8, playCount: 1000 });
  assert.equal(helpers.titleMatches(seed.title, '酒鬼都市女人们第2季'), false);
  assert.equal(helpers.findLiveTitleMatch(seed, new Map([['s2', live('酒鬼都市女人们第2季')]]), '电视剧', show => show.regional === '韩国'), null);
  for (const title of ['酒鬼都市女人们', '酒鬼都市女人们第1季']) {
    assert.equal(helpers.titleMatches(seed.title, title), true, title);
    assert.equal(helpers.findLiveTitleMatch(seed, new Map([[title, live(title)]]), '电视剧', show => show.regional === '韩国')?.title, title);
  }
});

test('seeds duplicated by real season cards stay retired', () => {
  const { helpers } = loadHelpers();
  for (const id of ['seed_var_2026_20', 'seed_var_2026_10', 'seed_var_2026_05', 'seed_var_2026_28']) {
    assert.equal(helpers.SEED_VARIETY.some(show => show.id === id), false, id);
  }
});

test('search fallback rotates past repeated misses and gives ongoing shows a one-day lead', async () => {
  const previous = searchSnapshotFixture(45);
  const date = '2026-10-29T00:00:00.000Z';
  const requested = [];
  const byTitle = new Map(Object.values(previous).flat().map(show => [show.title, show]));
  const { helpers, setNow } = loadHelpers({ date, fetchImpl: async url => {
    const show = byTitle.get(new URL(url).searchParams.get('tags'));
    if (show) requested.push(show.id);
    return searchSnapshotResponse(null);
  } });
  await helpers.fetchSearchSnapshot(previous);
  const first = new Set(requested);
  assert.equal(first.size, 60);
  assert.ok(Object.values(previous).flat().filter(show => first.has(show.id)).every(show => show.sourceSearchCheckedAt === date));

  requested.length = 0;
  setNow('2026-10-29T12:00:00.000Z');
  await helpers.fetchSearchSnapshot(previous);
  const untried = Object.values(previous).flat().filter(show => !first.has(show.id)).map(show => show.id);
  assert.equal(untried.length, 30);
  assert.ok(untried.every(id => requested.includes(id)), 'cards that were never tried must precede repeated misses');

  const variety = Array.from({ length: 31 }, (_, index) => ({
    ...previous.chineseVariety[index], isSerial: false, sourceSearchCheckedAt: '2026-10-29T02:00:00.000Z',
  }));
  variety[30] = { ...variety[30], isSerial: true, sourceSearchCheckedAt: '2026-10-29T10:00:00.000Z' };
  requested.length = 0;
  await helpers.fetchSearchSnapshot({ koreanDramas: [], chineseVariety: variety });
  assert.ok(requested.includes(variety[30].id), 'an ongoing show refreshed more recently still precedes completed shows within one day');
  assert.equal(new Set(requested).size, 30);
});

test('KDrama discovery renews an exact source ID and ignores older same-title editions', async () => {
  const mediaType = '电视剧';
  const regional = '韩国';
  const existing = { id: 'known-id', title: '同名老节目', year: 2018, mediaType, regional, lastLiveAt: '2026-08-01T00:00:00Z' };
  const aliasOnly = { id: 'alias-only', title: '另一档节目', year: 2024, mediaType, regional, lastLiveAt: '2026-08-01T00:00:00Z' };
  const row = { title: existing.title, regional, atypeName: mediaType, postTime: '2018-03-01', score: 8.5, hot: 200000, contxt: existing.id };
  const { helpers, files } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [
    row,
    { ...row, contxt: 'older-edition', postTime: '2021-01-01' },
    { ...row, contxt: 'current-edition', postTime: '2026-08-01' },
    { ...row, title: aliasOnly.title, contxt: 'alias-other-id', postTime: '2024-01-01' },
  ] }] } }) });
  const known = new Map([[existing.id, existing], [aliasOnly.id, aliasOnly]]);
  const discovered = await helpers.discoverNewKDramas(new Map(), known);
  assert.equal(existing.lastLiveAt, '2026-09-30T04:00:00.000Z', 'the same source ID proves the card is still live');
  assert.equal(aliasOnly.lastLiveAt, '2026-08-01T00:00:00Z', 'a different source ID with a matching title is not proof');
  assert.deepEqual(Array.from(discovered, show => show.id), ['current-edition']);
  const history = JSON.parse(files.get(join(dataDir, 'discovery.json')))['2026-09-30'];
  assert.deepEqual(history.shows.map(show => show.year), [2026], 'an older same-title edition is not rediscovered every run');
});

test('a reused source ID in a new season does not renew the old season card', async () => {
  const existing = { id: 'reused-season-id', title: '续期测试第1季', year: 2024, mediaType: '电视剧',
    regional: '韩国', lastLiveAt: '2026-08-16T04:00:00.000Z' };
  const row = { title: '续期测试第2季', regional: '韩国', atypeName: '电视剧', postTime: '2026-01-01',
    score: 0, hot: 0, contxt: existing.id };
  const { helpers } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [row] }] } }) });
  const known = new Map([[existing.id, existing]]);
  const discovered = await helpers.discoverNewKDramas(new Map(), known);
  assert.equal(existing.lastLiveAt, '2026-08-16T04:00:00.000Z');
  assert.equal(discovered.length, 0);
});

test('YFSP page verification decodes title entities and keeps apostrophes inside quoted attributes', async () => {
  let html = '';
  const { helpers } = loadHelpers({ fetchImpl: async () => response(null, { html }) });
  html = '<title>好&amp;坏的东载-免费在线观看-爱壹帆国际版</title>';
  assert.equal(await helpers.verifyYfspUrl({ title: '好&坏的东载' }, 'https://www.yfsp.tv/play/entity'), 'valid');
  html = '<meta name="title" content="OK! Let&#39;s Get Divorced-免费在线观看">';
  assert.equal(await helpers.verifyYfspUrl({ title: "OK! Let's Get Divorced" }, 'https://www.yfsp.tv/play/quoted'), 'valid');
  html = '<meta property="og:title" content="Kick Kick Kick Kick">';
  assert.equal(await helpers.verifyYfspUrl({ title: 'Let\'s Get Divorced' }, 'https://www.yfsp.tv/play/other'), 'invalid');
});

test('search refresh and keyword discovery ignore unparseable publish times', async () => {
  const row = { title: '新发现韩剧', atypeName: '电视剧', regional: '韩国', postTime: '未知', contxt: 'bad-date', score: 8, hot: 500000 };
  const { helpers } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [row] }] } }) });
  const found = await helpers.searchYfspTitle({ title: row.title, mediaType: '电视剧', regional: '韩国' });
  assert.equal(found.publishTime, '');
  const show = { title: row.title, publishTime: '2026-03-01' };
  helpers.applyYfspSearchFields(show, found);
  assert.equal(show.publishTime, '2026-03-01', 'a malformed search date cannot replace a reliable one');
  const discovered = await helpers.discoverNewKDramas(new Map(), new Map());
  assert.equal(discovered.find(item => item.id === 'bad-date')?.publishTime, '');
});

test('an unparseable discovery date cannot supply the current year or its lower admission threshold', async () => {
  const row = { title: '日期测试韩剧', atypeName: '电视剧', regional: '韩国', postTime: 'bad 2026 date',
    contxt: 'bad-date-year', score: 4, hot: 0 };
  const { helpers, files } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [row] }] } }) });
  const discovered = await helpers.discoverNewKDramas(new Map(), new Map());
  assert.equal(discovered.some(show => show.id === row.contxt), false);
  const history = JSON.parse(files.get(join(dataDir, 'discovery.json')));
  assert.equal(history['2026-09-30'].totalFound, 0);
});

test('Korean-drama AI adjustment never ranks a worse AI verdict above a better one', () => {
  const { helpers } = loadHelpers();
  let previous = -Infinity;
  for (let ai = 0; ai <= 100; ai++) {
    const adjusted = helpers.applyAIRecommendationAdjustment({ category: 'korean_drama', recommendScore: 100, aiScore: ai });
    assert.ok(adjusted >= previous, `AI ${ai} adjusted to ${adjusted}, below ${previous}`);
    previous = adjusted;
  }
});

test('a discovered season sharing a source ID cannot replace the admitted card', () => {
  const { helpers } = loadHelpers();
  const existing = { id: 'shared', title: '季冲突测试剧第1季', mediaType: '电视剧', regional: '韩国' };
  const map = new Map([['shared', existing]]);
  const added = helpers.addDiscoveredShows(map, [
    { id: 'shared', title: '季冲突测试剧第2季', mediaType: '电视剧', regional: '韩国' },
    { id: 'fresh', title: '全新测试剧', mediaType: '电视剧', regional: '韩国' },
  ]);
  assert.equal(added, 1);
  assert.equal(map.get('shared'), existing);
  assert.ok(map.has('fresh'));
});

test('image cache pruning keeps referenced and recent entries only', () => {
  const { helpers } = loadHelpers();
  const now = Date.parse('2026-11-01T00:00:00Z');
  const cache = {
    referenced: { cachedAt: '2025-01-01T00:00:00Z' },
    recent: { cachedAt: '2026-10-01T00:00:00Z' },
    stale: { cachedAt: '2026-07-01T00:00:00Z' },
    undated: { notFound: true },
  };
  assert.equal(helpers.pruneImageCache(cache, ['referenced', undefined], now), 2);
  assert.deepEqual(Object.keys(cache).sort(), ['recent', 'referenced']);
});

test('discovery rejections expire by reason and drop malformed records', () => {
  const { helpers } = loadHelpers({ date: '2026-11-01T00:00:00Z' });
  const at = days => new Date(Date.parse('2026-11-01T00:00:00Z') - days * 86400000).toISOString();
  const version = 2;
  const kept = helpers.normalizeDiscoveryRejections({
    'a': { title: 'A', reason: 'rules', rejectedAt: at(2), version },
    'b': { title: 'B', reason: 'rules', rejectedAt: at(4), version },
    'c': { title: 'C', reason: 'ai', rejectedAt: at(9), version, detail: '题材偏恐怖' },
    'd': { title: 'D', reason: 'ai', rejectedAt: at(11), version },
    'e': { title: 'E', reason: 'other', rejectedAt: at(1), version },
    'f': { title: 'F', reason: 'ai', rejectedAt: 'invalid', version },
    'g': { title: 'G', reason: 'ai', rejectedAt: at(1) },
  });
  assert.deepEqual(Object.keys(kept).sort(), ['a', 'c'], 'records from an older admission rule version are reviewed again');
  assert.equal(kept.c.detail, '题材偏恐怖', 'the AI reason is kept for diagnosis');
});

test('keyword discovery stops after consecutive search failures', async () => {
  let searches = 0;
  const { helpers } = loadHelpers({
    fetchImpl: async url => {
      if (url.includes('briefsearch')) searches++;
      throw new Error('offline');
    },
  });
  await helpers.discoverNewKDramas(new Map(), new Map());
  assert.equal(searches, 5, 'an unreachable search host must not consume the full keyword list; failed mirrors are not retried per keyword');
});

test('rejected homepage discoveries cool down instead of being re-sent to AI every run', async () => {
  const previous = { lastUpdated: '2026-10-12T04:00:00.000Z', stats: { totalScraped: 1 }, koreanDramas: [], chineseVariety: [], otherDramas: [] };
  const current = [{
    mediaKey: 'rejected-new', title: '收录门拒绝测试剧', mediaType: '电视剧', regional: '韩国', publishTime: '2026-10-12',
    score: 8, playCount: 100000, coverImgUrl: 'https://static.yfsp.tv/rejected.jpg',
  }];
  let discoveryRequests = 0;
  const fetchImpl = async (url, options) => {
    if (String(url).includes('openrouter.ai')) {
      const itemSchema = JSON.parse(options.body).response_format?.json_schema?.schema?.properties?.results?.items;
      if (!itemSchema?.properties?.ok) return response(null, { status: 503 });
      discoveryRequests++;
      const results = itemSchema.properties.id.enum.map(id => ({
        id, ok: false, recommendationScore100: 20, recommendationLevel: 'weak', r: '不符合偏好',
      }));
      return response({ model: 'vendor/test:free', choices: [{ message: { content: JSON.stringify({ results }) } }] });
    }
    if (url.includes('api.yfsp.tv/api/list/index')) return response({ data: { list: [{ name: '电视剧', list: current }] } });
    return response(null, { status: 503 });
  };
  const run = async (date, snapshot) => {
    // 每轮使用新的模块实例，与真实运行一致（AI 预算等运行状态不会跨进程保留）。
    const { helpers, files } = loadHelpers({
      date, env: DISCOVERY_AI_ENV, fetchImpl,
      initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(snapshot) },
    });
    await helpers.main();
    return JSON.parse(files.get(join(dataDir, 'shows.json')));
  };
  const first = await run('2026-10-13T04:00:00.000Z', previous);
  assert.equal(discoveryRequests, 1);
  assert.equal(first.koreanDramas.some(show => show.id === 'rejected-new'), false);
  assert.equal(Object.values(first.discoveryRejections || {})[0]?.reason, 'ai');

  const second = await run('2026-10-13T16:00:00.000Z', first);
  assert.equal(discoveryRequests, 1, 'a recent explicit rejection must not spend another AI request');
  assert.ok(second.discoveryRejections, 'the cooldown record survives until it expires');

  await run('2026-10-24T04:00:00.000Z', second);
  assert.equal(discoveryRequests, 2, 'an expired cooldown lets the candidate be evaluated again');
});

test('Hong Kong and Taiwan variety shows receive live homepage observations', async () => {
  const previous = {
    lastUpdated: '2026-10-12T04:00:00.000Z', stats: { totalScraped: 1 }, koreanDramas: [], otherDramas: [],
    chineseVariety: [{
      id: 'hk-variety', title: '港台综艺测试', mediaType: '综艺', category: 'variety', regional: '香港', year: 2026,
      score: 8, playCount: 1000, scrapedAt: '2026-10-01T04:00:00.000Z', firstSeenAt: '2026-10-01T04:00:00.000Z',
      coverImg: 'https://image.tmdb.org/t/p/original/hk.jpg', primaryUrl: 'https://www.yfsp.tv/play/hk-variety',
      yfspUrl: 'https://www.yfsp.tv/play/hk-variety',
    }],
  };
  const current = [{
    mediaKey: 'hk-variety', title: '港台综艺测试', mediaType: '综艺', regional: '香港', publishTime: '2026-10-01',
    score: 8, playCount: 500000, coverImgUrl: 'https://static.yfsp.tv/hk.jpg',
  }, {
    mediaKey: 'tw-obscure', title: '冷门台湾节目测试', mediaType: '综艺', regional: '台湾', publishTime: '2026-10-01',
    score: 0, playCount: 300, coverImgUrl: 'https://static.yfsp.tv/tw.jpg',
  }];
  const { helpers, files } = loadHelpers({
    date: '2026-10-13T04:00:00.000Z', initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    fetchImpl: async url => {
      if (url.includes('api.yfsp.tv/api/list/index')) return response({ data: { list: [{ name: '综艺', list: current }] } });
      return response(null, { status: 503 });
    },
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  const show = published.chineseVariety.find(item => item.id === 'hk-variety');
  assert.equal(show?.playCount, 500000, 'the live play count must replace the stale snapshot value');
  assert.equal(published.chineseVariety.some(item => item.id === 'tw-obscure'), false,
    'a new Taiwan/Hong Kong homepage show must still pass the discovery thresholds');
});

test('TMDB discovery proposes recent Korean dramas independently of YFSP and refreshes matching cards', async () => {
  const requests = [];
  const row = (id, extra) => ({
    id, name: `新剧${id}`, original_name: `원제${id}`, origin_country: ['KR'], original_language: 'ko',
    first_air_date: '2026-09-12', popularity: 80, vote_average: 8.2, vote_count: 50, genre_ids: [35, 18],
    poster_path: `/p${id}.jpg`, overview: `第${id}部新剧的剧情简介`, ...extra,
  });
  const results = [
    row(1001),
    row(1002, { name: '已收录译名', first_air_date: '2026-09-10', popularity: 120 }),
    row(1003, { name: '원제1003' }),
    row(1004, { popularity: 3 }),
    row(1005, { name: '同名旧卡', first_air_date: '2026-08-01' }),
    row(1006, { name: '新剧1006第2季' }),
    row(1007, { poster_path: null }),
    { id: 'broken' },
  ];
  const { helpers } = loadHelpers({
    env: { TMDB_TOKEN: 'test' },
    fetchImpl: async url => {
      requests.push(url);
      if (url.includes('/discover/tv?')) return response({ results, total_pages: 1 });
      if (url.includes('/tv/1001?')) {
        return response({ id: 1001, status: 'Returning Series', in_production: true, number_of_episodes: 12,
          last_episode_to_air: { season_number: 1, episode_number: 4 }, next_episode_to_air: { season_number: 1, episode_number: 5 } });
      }
      throw new Error(`unexpected fetch ${url}`);
    },
  });
  const matched = { id: 'yfsp-key', title: '不同的中文名', year: 2026, mediaType: '电视剧', regional: '韩国', tmdbId: 1002,
    tmdbUrl: 'https://www.themoviedb.org/tv/1002', publishTime: '2026-01-01T00:00:00', playCount: 1000 };
  const sameTitle = { id: 'old-card', title: '同名旧卡', year: 2026, mediaType: '电视剧', regional: '韩国' };
  const known = new Map([[matched.id, matched], [sameTitle.id, sameTitle]]);
  const discovered = await helpers.discoverKDramasFromTMDB(known, known);

  const discover = requests.find(url => url.includes('/discover/tv?'));
  assert.match(discover, /with_origin_country=KR/u);
  assert.match(discover, /first_air_date\.gte=2026-06-02/u, 'the window covers the last 120 days');
  assert.match(discover, /without_genres=16,99,10762,10763,10764,10767/u, 'animation, reality and talk shows are excluded');
  assert.deepEqual(Array.from(discovered, show => show.id), ['tmdb_tv_1001'],
    'Hangul-only, unpopular, already-known, season and posterless rows are not proposed');
  const show = discovered[0];
  assert.equal(show.title, '新剧1001');
  assert.equal(show.publishTime, '2026-09-12');
  assert.equal(show.year, 2026);
  assert.equal(show.tmdbRating, 8.2);
  assert.equal(show.score, 0, 'a TMDB rating is not presented as the YFSP source score');
  assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/p1001.jpg');
  assert.equal(show.primaryUrl, 'https://www.themoviedb.org/tv/1001');
  assert.equal(show.contentType, '喜剧·剧情');
  assert.equal(show.descriptionSource, 'tmdb');
  assert.equal(show.updateStatus, '更新到04');
  assert.equal(show.currentEpisode, 4);
  assert.equal(show.isSerial, true);
  assert.equal(show.isAutoDiscovered, true);
  assert.equal(helpers.passesKDramaDiscoveryThreshold(show), true);
  assert.ok(show.recommendScore > 0);
  const cached = helpers.loadImageCache()[show.id];
  assert.ok(helpers.isReusableTMDBCoverCache(cached, show), 'later cover enrichment reuses the verified discover poster');

  assert.equal(matched.publishTime, '2026-09-10', 'an exact TMDB premiere replaces the search year placeholder');
  assert.equal(matched.tmdbPopularity, 120);
  assert.equal(known.size, 2, 'matching cards are refreshed in place rather than duplicated');
});

test('TMDB discovery is skipped without a token and tolerates a failed listing', async () => {
  const none = loadHelpers();
  assert.equal((await none.helpers.discoverKDramasFromTMDB(new Map())).length, 0);
  const failing = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async () => response(null, { status: 503 }) });
  assert.equal((await failing.helpers.discoverKDramasFromTMDB(new Map())).length, 0);
});

test('a search year placeholder is treated as a year-only release date', () => {
  const { helpers } = loadHelpers();
  const base = { playCount: 300000, year: 2026 };
  assert.equal(helpers.calculateYfspHotness({ ...base, publishTime: '2026-01-01T00:00:00' }).releaseDateSource, 'year');
  assert.equal(helpers.calculateYfspHotness({ ...base, year: 0, publishTime: '2026-01-01T00:00:00' }).releaseDateSource, 'year');
  assert.equal(helpers.calculateYfspHotness({ ...base, publishTime: '2026-09-01' }).releaseDateSource, 'publishTime');
});

test('Chinese Wikipedia summaries are requested in Simplified Chinese and legacy variants migrate once', async () => {
  const SIMPLIFIED = '《泪之女王》是韩国tvN于2024年3月9日起播出的周末连续剧，由《来自星星的你》《蓝色大海的传说》的编剧朴智恩执笔，讲述财阀家族第三代女继承人与超市王子之间的婚姻危机。';
  const requests = [];
  const { helpers } = loadHelpers({
    fetchImpl: async (url, options) => {
      requests.push({ url, language: options?.headers?.['Accept-Language'] });
      return { ...response({ extract: SIMPLIFIED }),
        headers: { get: name => name.toLowerCase() === 'content-language' ? 'zh-cn' : null } };
    },
  });
  const show = { id: 'tears', title: '泪之女王', year: 2024, mediaType: '电视剧', regional: '韩国',
    wikipediaUrl: 'https://zh.wikipedia.org/wiki/%E6%B7%9A%E4%B9%8B%E5%A5%B3%E7%8E%8B',
    description: '《淚之女王》，是韓國tvN於2024年3月9日起播出的週末連續劇，由《來自星星的你》、《藍色海洋的傳說》的編劇朴智恩執筆，講述財閥家族第三代女繼承人與超市王子的婚姻危機故事。',
    descriptionSource: 'wikipedia' };
  await helpers.enrichDescriptions([show]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].language, 'zh-cn');
  assert.equal(show.description, SIMPLIFIED, 'the Simplified summary replaces legacy Traditional text of similar length');
  assert.equal(show.descriptionWikipediaVariant, 'zh-cn');
  await helpers.enrichDescriptions([show]);
  assert.equal(requests.length, 1, 'a migrated description is not fetched again');
});

test('AI discovery uses the scoring profile, keeps reasons short and records the admitted score once', async () => {
  const requests = [];
  const { helpers } = loadHelpers({
    env: { OPENROUTER_API_KEY: 'test' },
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      const ids = body.response_format.json_schema.schema.properties.results.items.properties.id.enum;
      const results = ids.map(id => ({ id, ok: id === 'good', recommendationScore100: id === 'good' ? 86 : 20,
        recommendationLevel: id === 'good' ? 'strong' : 'weak', r: '浪漫喜剧口碑好'.repeat(15) }));
      return response({ model: 'test/model:free', choices: [{ message: { content: JSON.stringify({ results }) }, finish_reason: 'stop' }] });
    },
  });
  const show = id => ({ id, title: `剧${id}`, year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama',
    contentType: '喜剧·爱情', description: '一部轻松的浪漫喜剧。', score: 0, tmdbRating: 8.1, playCount: 0 });
  const good = show('good');
  const accepted = await helpers.aiEvaluateDiscovery([good, show('weak')]);
  assert.deepEqual(Array.from(accepted, item => item.id), ['good']);
  const [request] = requests;
  assert.match(request.messages[0].content, /观众画像/u, 'admission uses the detailed K-drama scoring profile');
  assert.match(request.messages[0].content, /收录判断/u);
  assert.equal((request.messages[0].content.match(/返回 JSON 对象/gu) || []).length, 1, 'only one output format is specified');
  assert.equal(request.response_format.json_schema.schema.properties.results.items.properties.r.maxLength, 60);
  assert.match(request.messages[1].content, /"desc":"一部轻松的浪漫喜剧。"/u, 'inputs use the scoring field names');
  assert.match(request.messages[1].content, /"sourceRating10":8\.1/u, 'a TMDB rating is the source rating when YFSP has none');
  assert.equal(good.aiScore, 86);
  assert.equal([...good.aiReason].length, 60, 'reasons are clipped to the display length');
  assert.ok(helpers.isFreshAIScore(good), 'the admission score is a current-version AI score');
  const scored = await helpers.aiScoreShows([good]);
  assert.equal(scored.size, 0);
  assert.equal(requests.length, 1, 'an admitted show is not scored again in the same run');
});

for (const aiMode of ['unavailable', 'rejects', 'rejectsHot']) {
  const names = {
    unavailable: 'covers dramas the AI could not judge',
    rejects: 'never overrides an explicit AI rejection of a non-trending drama',
    rejectsHot: 'keeps a trending drama the AI rejects, ranked by its low AI score',
  };
  test(`TMDB rule admission ${names[aiMode]}`, async () => {
    const previous = { lastUpdated: '2026-10-29T00:00:00Z', stats: { totalScraped: 30 }, koreanDramas: [], chineseVariety: [], otherDramas: [] };
    const row = (id, extra) => ({ id, name: `规则剧${id}`, original_name: `원제${id}`, origin_country: ['KR'], original_language: 'ko',
      first_air_date: '2026-09-20', popularity: aiMode === 'rejectsHot' ? 120 : 30, vote_average: 8.0, vote_count: 50, genre_ids: [35], poster_path: `/r${id}.jpg`,
      overview: '一部轻松温馨的职场爱情喜剧。', ...extra });
    const { helpers, files } = loadHelpers({
      date: '2026-09-30T04:00:00Z',
      env: { TMDB_TOKEN: 'test', OPENROUTER_API_KEY: 'test' },
      initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
      fetchImpl: async (url, options) => {
        const parsed = new URL(url);
        if (parsed.hostname === 'api.themoviedb.org') {
          const path = parsed.pathname.replace('/3/', '');
          if (path === 'discover/tv') return response({ total_pages: 1, results: [row(501), row(502, { vote_average: 7.0 })] });
          const details = path.match(/^tv\/(50[12])$/u);
          if (details) return response({ id: Number(details[1]), status: 'Ended', number_of_episodes: 12 });
          return response(null, { status: 404 });
        }
        if (parsed.hostname === 'openrouter.ai') {
          const body = JSON.parse(options.body);
          const ids = body.response_format.json_schema.schema.properties.results.items.properties.id.enum;
          if (aiMode === 'unavailable') {
            return response({ model: 'test/model:free', choices: [{ message: { content: '' }, finish_reason: 'length' }] });
          }
          const results = ids.map(id => ({ id, ok: false, recommendationScore100: 20, recommendationLevel: 'weak', r: '不符合偏好' }));
          return response({ model: 'test/model:free', choices: [{ message: { content: JSON.stringify({ results }) }, finish_reason: 'stop' }] });
        }
        return response(null, { status: 403 });
      },
    });
    await helpers.main();
    const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
    const ids = published.koreanDramas.map(show => show.id);
    if (aiMode === 'unavailable') {
      assert.ok(ids.includes('tmdb_tv_501'), 'a well-rated popular TMDB drama is admitted when the AI gives no answer');
      assert.equal(published.koreanDramas.find(show => show.id === 'tmdb_tv_501').admissionSource, 'tmdb_rules');
      assert.ok(!ids.includes('tmdb_tv_502'), 'a rating below the rule threshold still waits for the AI');
      assert.ok(!published.discoveryRejections, 'an unanswered review is not recorded as a rejection');
    } else if (aiMode === 'rejects') {
      assert.ok(!ids.some(id => id.startsWith('tmdb_tv_')), 'an explicit AI rejection is never overridden by the rules');
      const rejections = Object.values(published.discoveryRejections);
      assert.equal(rejections.length, 2);
      assert.ok(rejections.every(entry => entry.detail === '不符合偏好' && entry.version === 2), 'rejections keep the AI reason and rule version');
    } else {
      const hot = published.koreanDramas.find(show => show.id === 'tmdb_tv_501');
      assert.equal(hot?.admissionSource, 'tmdb_hot');
      assert.equal(hot.aiScore, 20, 'the low AI score is kept so the trending drama ranks lower');
      assert.ok(!published.discoveryRejections, 'a kept trending drama is not recorded as rejected');
    }
  });
}

test('recently premiered and ongoing K-dramas get an airing bonus only from exact premiere dates', () => {
  const { helpers } = loadHelpers({ date: '2026-11-07T00:00:00Z' });
  const now = Date.parse('2026-11-07T00:00:00Z');
  const base = { title: '热播剧', year: 2026, score: 8, playCount: 100000, contentType: '爱情', isSerial: true, isComplete: false };
  assert.equal(helpers.kdramaAiringBonus({ ...base, publishTime: '2026-10-25' }, now), 8 + 15, 'within 30 days and ongoing');
  assert.equal(helpers.kdramaAiringBonus({ ...base, publishTime: '2026-09-01' }, now), 8 + 8, 'within 90 days');
  assert.equal(helpers.kdramaAiringBonus({ ...base, publishTime: '2026-01-01T00:00:00' }, now), 8, 'a year placeholder is not a premiere date');
  assert.equal(helpers.kdramaAiringBonus({ ...base, publishTime: '2026-12-01' }, now), 8, 'an upcoming premiere gets no recency bonus');
  assert.equal(helpers.kdramaAiringBonus({ ...base, isSerial: false, isComplete: true, publishTime: '2026-03-01' }, now), 0);
  assert.equal(helpers.scoreKDrama({ ...base, publishTime: '2026-10-25' }, now) - helpers.scoreKDrama({ ...base, publishTime: '' }, now) >= 15, true);
});

test('stale YFSP play counts give way to current TMDB popularity in K-drama hotness', () => {
  const { helpers } = loadHelpers({ date: '2026-11-07T00:00:00Z' });
  const now = Date.parse('2026-11-07T00:00:00Z');
  const seed = { title: '旧种子', year: 2024, score: 8.5, playCount: 2000000, contentType: '剧情' };
  const frozen = helpers.scoreKDrama({ ...seed, scrapedAt: '' }, now);
  const withTMDB = helpers.scoreKDrama({ ...seed, scrapedAt: '', tmdbPopularity: 5 }, now);
  assert.ok(withTMDB < frozen, 'a frozen seed play count no longer outranks its current low TMDB popularity');
  const live = helpers.scoreKDrama({ ...seed, scrapedAt: '2026-11-06T00:00:00Z', tmdbPopularity: 5 }, now);
  assert.equal(live, frozen, 'a recent YFSP observation keeps the YFSP play-count hotness');
});

test('existing K-drama cards refresh TMDB rating and popularity oldest-first within a quota', async () => {
  const requested = [];
  const { helpers } = loadHelpers({
    date: '2026-11-07T00:00:00Z', env: { TMDB_TOKEN: 'test' },
    fetchImpl: async url => {
      const id = Number(new URL(url).pathname.match(/tv\/(\d+)$/u)?.[1]);
      requested.push(id);
      if (id === 3) return response({ id: 999, popularity: 80, vote_average: 9, vote_count: 99 });
      return response({ id, popularity: 40 + id, vote_average: 7.5, vote_count: id === 2 ? 5 : 60 });
    },
  });
  const card = (id, checkedAt, extra = {}) => ({ id: `card-${id}`, title: `卡片${id}`, tmdbId: id, tmdbUrl: `https://www.themoviedb.org/tv/${id}`,
    ...(checkedAt ? { tmdbStatsCheckedAt: checkedAt } : {}), ...extra });
  const shows = [
    card(1, ''), card(2, '2026-10-01T00:00:00Z', { tmdbRating: 8 }), card(3, '2026-10-02T00:00:00Z'),
    card(4, '2026-11-06T00:00:00Z'),
    { id: 'season', title: '续季第2季', tmdbId: 5, tmdbUrl: 'https://www.themoviedb.org/tv/5/season/2' },
    ...Array.from({ length: 25 }, (_, index) => card(100 + index, `2026-10-${String(3 + (index % 9)).padStart(2, '0')}T00:00:00Z`)),
  ];
  await helpers.refreshKDramaTMDBStats(new Map(shows.map(show => [show.id, show])));
  assert.equal(requested.length, 20, 'the refresh is bounded per run');
  assert.ok(!requested.includes(4), 'a card refreshed within three days is skipped');
  assert.ok(!requested.includes(5), 'a season card has no series stats to refresh');
  assert.deepEqual(requested.slice(0, 3).sort(), [1, 2, 3], 'never-checked and oldest cards go first');
  assert.equal(shows[0].tmdbPopularity, 41);
  assert.equal(shows[0].tmdbRating, 7.5);
  assert.equal(shows[1].tmdbRating, undefined, 'a rating with too few votes is dropped');
  assert.equal(shows[2].tmdbPopularity, undefined, 'a response for another entity is ignored');
  assert.equal(shows[2].tmdbStatsCheckedAt, '2026-10-02T00:00:00Z');
});

test('partial TMDB stats preserve the old rating and leave the card due for retry', async () => {
  const previousCheck = '2026-11-01T00:00:00Z';
  const now = '2026-11-07T00:00:00Z';
  const show = { id: 'partial', title: '部分响应', tmdbId: 321, tmdbRating: 8.1, tmdbStatsCheckedAt: previousCheck };
  let details;
  const { helpers } = loadHelpers({
    date: now, env: { TMDB_TOKEN: 'test' }, fetchImpl: async () => response({ id: 321, ...details }),
  });
  const shows = new Map([[show.id, show]]);
  for (details of [{}, { vote_count: ' ' }, { vote_count: -2 }, { vote_count: 30 }, { vote_count: 30, vote_average: true }]) {
    assert.equal(await helpers.refreshKDramaTMDBStats(shows), 0);
    assert.equal(show.tmdbRating, 8.1);
    assert.equal(show.tmdbStatsCheckedAt, previousCheck);
  }
  details = { vote_count: 15 };
  assert.equal(await helpers.refreshKDramaTMDBStats(shows), 1);
  assert.equal(show.tmdbRating, undefined);
  assert.equal(show.tmdbStatsCheckedAt, new Date(now).toISOString());
});

test('an unrated current-year K-drama gets a neutral quality prior instead of zero', () => {
  const { helpers } = loadHelpers({ date: '2026-11-07T00:00:00Z' });
  const now = Date.parse('2026-11-07T00:00:00Z');
  const show = { title: '新剧', contentType: '剧情', playCount: 0, score: 0 };
  assert.equal(helpers.scoreKDrama({ ...show, year: 2026 }, now) - helpers.scoreKDrama({ ...show, year: 2026, score: 7 }, now), 34 - (56 - 20),
    'the prior equals 60% of a 7.0 rating without the low-score penalty');
  assert.equal(helpers.scoreKDrama({ ...show, year: 2024 }, now) - helpers.scoreKDrama({ ...show, year: 2024, tmdbRating: 0 }, now), 0,
    'an old show without a rating gets no prior');
});

test('TMDB stats refresh also updates episode status for single-season cards without live YFSP data', async () => {
  const details = {
    701: { id: 701, number_of_seasons: 1, status: 'Returning Series', in_production: true, number_of_episodes: 16,
      last_episode_to_air: { season_number: 1, episode_number: 8 }, next_episode_to_air: { episode_number: 9 }, popularity: 150 },
    702: { id: 702, number_of_seasons: 1, status: 'Ended', number_of_episodes: 12, popularity: 40 },
    703: { id: 703, number_of_seasons: 2, status: 'Ended', number_of_episodes: 24, popularity: 30 },
    704: { id: 704, number_of_seasons: 1, status: 'Ended', number_of_episodes: 10, popularity: 30 },
  };
  const { helpers } = loadHelpers({
    date: '2026-11-08T00:00:00Z', env: { TMDB_TOKEN: 'test' },
    fetchImpl: async url => response(details[Number(new URL(url).pathname.match(/tv\/(\d+)$/u)[1])]),
  });
  const card = (id, extra) => ({ id: `c${id}`, title: `剧${id}`, tmdbId: id, tmdbUrl: `https://www.themoviedb.org/tv/${id}`, ...extra });
  const ongoing = card(701, { source: 'tmdb_discover', scrapedAt: '2026-11-07T23:00:00Z', updateStatus: '更新到04', currentEpisode: 4, isSerial: true, isComplete: false,
    tmdbStatsCheckedAt: '2026-11-06T20:00:00Z' });
  const finished = card(702, { scrapedAt: '2026-09-01T00:00:00Z', updateStatus: '更新到06', currentEpisode: 6, isSerial: true, isComplete: false });
  const multiSeason = card(703, { updateStatus: '12集全', totalEpisodes: 12, currentEpisode: 12, isComplete: true, isSerial: false });
  const live = card(704, { source: 'tmdb_discover', isLive: true, yfspUrl: 'https://www.kubb.tv/play/test704', scrapedAt: '2026-11-07T00:00:00Z', updateStatus: '更新到05', currentEpisode: 5, isSerial: true, isComplete: false });
  await helpers.refreshKDramaTMDBStats(new Map([ongoing, finished, multiSeason, live].map(show => [show.id, show])));
  assert.equal(ongoing.updateStatus, '更新到08', 'a TMDB-only card renewed by discovery still gets newer episodes (ongoing cards refresh daily)');
  assert.equal(ongoing.currentEpisode, 8);
  assert.equal(finished.isComplete, true, 'a stale YFSP card picks up the TMDB completion');
  assert.equal(finished.updateStatus, '12集全');
  assert.equal(multiSeason.totalEpisodes, 12, 'series-level totals never overwrite a multi-season card');
  assert.equal(live.updateStatus, '更新到05', 'a recent YFSP observation keeps the source status');
  assert.equal(live.tmdbPopularity, 30, 'popularity is still refreshed');
});

test('an unreachable YFSP host opens a circuit breaker instead of failing every lookup', async () => {
  let yfspRequests = 0;
  const { helpers } = loadHelpers({
    date: '2026-11-08T00:00:00Z',
    fetchImpl: async url => {
      if (/yfsp\.tv|iyf\.tv/u.test(new URL(url).hostname)) {
        yfspRequests++;
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      }
      throw new Error(`unexpected ${url}`);
    },
  });
  const show = id => ({ id: `s${id}`, title: `节目${id}号`, mediaType: '综艺', regional: '大陆', year: 2026,
    yfspUrl: `https://www.yfsp.tv/play/s${id}` });
  const previous = { koreanDramas: [], chineseVariety: Array.from({ length: 30 }, (_, index) => show(index)) };
  await helpers.fetchSearchSnapshot(previous);
  assert.ok(yfspRequests <= 6 + 2, `the search fallback stops after the breaker opens (${yfspRequests} requests)`);
  assert.equal(previous.chineseVariety.filter(item => item.sourceSearchCheckedAt).length <= 8, true,
    'skipped targets keep their rotation position');
  const before = yfspRequests;
  assert.equal((await helpers.searchYfspTitle(show(99))).lookupState, 'unknown');
  assert.equal(await helpers.verifyYfspUrl(show(99), 'https://www.yfsp.tv/play/s99'), 'unknown');
  await helpers.enrichMissingYfspLinks(previous.chineseVariety);
  assert.equal(yfspRequests, before, 'later stages send no requests while the breaker is open');
  assert.ok(previous.chineseVariety.every(item => !item.yfspLookupCheckedAt), 'skipped lookups do not start a negative-cache window');
});

test('YFSP responses, even 403s, keep the breaker closed', async () => {
  let requests = 0;
  const { helpers } = loadHelpers({ fetchImpl: async () => { requests++; return response(null, { status: 403 }); } });
  for (let index = 0; index < 10; index++) await helpers.searchYfspTitle({ title: `节目${index}号`, mediaType: '综艺' });
  assert.equal(requests, 12, 'HTTP errors prove the host is reachable; failed mirrors are tried once per run');
});

test('TMDB variety discovery proposes light new CN/KR reality shows and keeps genres apart from dramas', async () => {
  const requests = [];
  const row = (id, extra) => ({ id, name: `新综艺${id}号`, original_name: `新综艺${id}号`, origin_country: ['CN'], original_language: 'zh',
    first_air_date: '2026-10-01', popularity: 12, vote_average: 0, vote_count: 0, genre_ids: [10764], poster_path: `/v${id}.jpg`,
    overview: '明星嘉宾结伴旅行，一路搞笑不断。', ...extra });
  const { helpers } = loadHelpers({
    date: '2026-11-08T00:00:00Z', env: { TMDB_TOKEN: 'test' },
    fetchImpl: async url => {
      requests.push(url);
      if (url.includes('/discover/tv?')) {
        return response({ total_pages: 1, results: [
          row(801), row(802, { origin_country: ['KR'], name: '韩国新综艺', original_name: '새 예능', genre_ids: [10767] }),
          row(803, { genre_ids: [18], overview: '一部轻松的家庭剧。' }), row(804, { name: '乘风2026' }),
          row(805, { overview: '严肃的历史文化纪实访谈。', genre_ids: [10764] }), row(806, { popularity: 1 }),
        ] });
      }
      const id = Number(new URL(url).pathname.match(/tv\/(\d+)$/u)?.[1]);
      return response({ id, status: 'Returning Series', in_production: true, number_of_seasons: 1, number_of_episodes: 12,
        last_episode_to_air: { season_number: 1, episode_number: 5 }, next_episode_to_air: { episode_number: 6 } });
    },
  });
  const discovered = await helpers.discoverVarietyFromTMDB(new Map());
  const discover = requests.find(url => url.includes('/discover/tv?'));
  assert.match(discover, /with_origin_country=CN%7CKR/u);
  assert.match(discover, /with_genres=10764%7C10767/u);
  assert.deepEqual(Array.from(discovered, show => show.id).sort(), ['tmdb_tv_801', 'tmdb_tv_802'],
    'drama genres, blacklisted titles, non-light shows without a rating and unpopular rows are skipped');
  const [mainland] = discovered.filter(show => show.id === 'tmdb_tv_801');
  assert.equal(mainland.mediaType, '综艺');
  assert.equal(mainland.regional, '大陆');
  assert.equal(mainland.lang, '国语');
  assert.equal(mainland.category, 'variety');
  assert.equal(mainland.contentType, '真人秀');
  assert.equal(mainland.updateStatus, '更新到05');
  assert.equal(discovered.find(show => show.id === 'tmdb_tv_802').regional, '韩国');
  assert.ok(mainland.recommendScore > 0);
});

test('unrated new variety gets a neutral prior and TMDB ratings fill a missing source score', () => {
  const { helpers } = loadHelpers({ date: '2026-11-08T00:00:00Z' });
  const now = Date.parse('2026-11-08T00:00:00Z');
  const base = { title: '旅行综艺', contentType: '真人秀', playCount: 100000, score: 0 };
  assert.equal(helpers.scoreVariety({ ...base, year: 2026 }, now) - helpers.scoreVariety({ ...base, year: 2026, score: 0.0001 }, now) > 15, true);
  assert.equal(helpers.scoreVariety({ ...base, year: 2026, tmdbRating: 8 }, now), helpers.scoreVariety({ ...base, year: 2026, score: 8 }, now));
  assert.equal(helpers.scoreVariety({ ...base, year: 2024 }, now), helpers.scoreVariety({ ...base, year: 2024, score: 0 }, now));
});

test('a completed Douban miss is not looked up again for 7 days, while request failures retry next run', async () => {
  let requests = 0;
  let fail = false;
  const { helpers, setNow } = loadHelpers({
    date: '2026-11-08T00:00:00Z',
    fetchImpl: async () => { requests++; if (fail) throw new Error('offline'); return response([]); },
  });
  const miss = { id: 'miss', title: '查无此剧', year: 2026, mediaType: '电视剧' };
  await helpers.enrichDoubanLinks([miss]);
  assert.equal(miss.doubanMissTitle, '查无此剧');
  const afterFirst = requests;
  await helpers.enrichDoubanLinks([miss]);
  assert.equal(requests, afterFirst, 'a confirmed miss is skipped');
  miss.title = '查无此剧第2季';
  await helpers.enrichDoubanLinks([miss]);
  assert.ok(requests > afterFirst, 'a changed title is looked up again');
  const failing = { id: 'fail', title: '网络失败剧', year: 2026, mediaType: '电视剧' };
  fail = true;
  await helpers.enrichDoubanLinks([failing]);
  assert.equal(failing.doubanMissCheckedAt, undefined, 'a failed request is not recorded as a miss');
  fail = false;
  setNow('2026-11-16T00:00:00Z');
  const beforeExpiry = requests;
  miss.title = '查无此剧';
  miss.doubanMissTitle = '查无此剧';
  miss.doubanMissCheckedAt = '2026-11-08T00:00:00Z';
  await helpers.enrichDoubanLinks([miss]);
  assert.ok(requests > beforeExpiry, 'the miss expires after 7 days');
});

test('a TMDB synopsis lookup without a better result is not repeated for 7 days', async () => {
  let requests = 0;
  const { helpers } = loadHelpers({
    date: '2026-11-08T00:00:00Z', env: { TMDB_TOKEN: 'test' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ short: {
      title: '短简介剧', year: 2026, mediaType: '电视剧', regional: '韩国', url: 'https://image.tmdb.org/t/p/original/s.jpg',
      source: 'tmdb', version: 16, query: '短简介剧', matchedTitle: '短简介剧', tmdbId: 901, tmdbUrl: 'https://www.themoviedb.org/tv/901',
    } }) },
    fetchImpl: async () => { requests++; return response({ id: 901, overview: '' }); },
  });
  const show = { id: 'short', title: '短简介剧', year: 2026, mediaType: '电视剧', regional: '韩国', description: '很短', descriptionSource: 'yfsp' };
  await helpers.enrichDescriptions([show]);
  assert.equal(requests, 1);
  assert.equal(show.descriptionTmdbCheckedPath, 'tv/901');
  await helpers.enrichDescriptions([show]);
  assert.equal(requests, 1, 'the empty TMDB synopsis is not requested again');
  assert.equal(show.description, '很短');
});

test('YFSP search fails over to the next site domain and mints play links on the confirmed domain', async () => {
  const hosts = [];
  const { helpers } = loadHelpers({ fetchImpl: async url => {
    const host = new URL(url).hostname;
    hosts.push(host);
    if (host === 'rankv21.kubb.tv') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    return response({ data: { info: [{ result: [{ title: '域名切换测试剧', atypeName: '电视剧', regional: '韩国', postTime: '2026-08-01', contxt: 'k1' }] }] } });
  } });
  const show = { title: '域名切换测试剧', year: 2026, mediaType: '电视剧', regional: '韩国' };
  assert.equal((await helpers.searchYfspTitle(show)).url, 'https://www.yfsp.tv/play/k1');
  assert.equal((await helpers.searchYfspTitle(show)).url, 'https://www.yfsp.tv/play/k1');
  assert.deepEqual(hosts, ['rankv21.kubb.tv', 'rankv21.yfsp.tv', 'rankv21.yfsp.tv'], 'the working mirror becomes preferred');
});

test('existing play links migrate to a new YFSP domain only after a shared media key is observed', async () => {
  const { helpers } = loadHelpers({ fetchImpl: async () => response(homepageFixture()) });
  assert.equal(helpers.yfspPlayKey('https://www.yfsp.tv/play/abc'), 'abc');
  assert.equal(helpers.yfspPlayKey('https://www.kubb.tv/play/abc'), 'abc');
  assert.equal(helpers.yfspPlayKey('https://evil.example/play/abc'), '');
  assert.equal(helpers.yfspPlayKey('https://static.kubb.tv/play/abc'), '');
  await helpers.fetchPage(1);
  const previous = { koreanDramas: [{ id: 'old', yfspUrl: 'https://www.yfsp.tv/play/old-only' }], chineseVariety: [] };
  assert.equal(helpers.noteYfspKeySpace(previous), false, 'an unrelated key proves nothing');
  assert.equal(helpers.migrateYfspPlayUrl('https://www.yfsp.tv/play/old-only'), 'https://www.yfsp.tv/play/old-only');
  const observed = helpers.normalizeItem(homepageFixture().data.list[0].list[0]);
  assert.match(observed.yfspUrl, /^https:\/\/www\.kubb\.tv\/play\//u);
  previous.koreanDramas.push({ id: 'shared', yfspUrl: observed.yfspUrl.replace('www.kubb.tv', 'www.yfsp.tv') });
  assert.equal(helpers.noteYfspKeySpace(previous), true);
  assert.equal(helpers.migrateYfspPlayUrl('https://www.yfsp.tv/play/old-only'), 'https://www.kubb.tv/play/old-only');
  assert.equal(helpers.migrateYfspPlayUrl('https://www.themoviedb.org/tv/1'), 'https://www.themoviedb.org/tv/1');
});

test('YFSP page verification accepts play pages on every known site domain', async () => {
  const { helpers } = loadHelpers({ fetchImpl: async () => response(null, { html: '<title>多域名验证剧-免费在线观看</title>' }) });
  const show = { title: '多域名验证剧', mediaType: '电视剧', regional: '韩国', year: 2026 };
  assert.equal(await helpers.verifyYfspUrl(show, 'https://www.kubb.tv/play/x'), 'valid');
  assert.equal(await helpers.verifyYfspUrl(show, 'https://www.iyf.tv/play/x'), 'valid');
  assert.equal(await helpers.verifyYfspUrl(show, 'https://api.kubb.tv/play/x'), 'invalid');
  assert.equal(await helpers.verifyYfspUrl(show, 'https://www.kubb.tv.evil.example/play/x'), 'invalid');
});

test('kubb.tv template play pages stay unknown instead of deleting valid links', async () => {
  const html = '<meta name="title" content="酷播-海量高清视频免费在线观看" /><title>酷播-海量高清视频免费在线观看</title>';
  const { helpers } = loadHelpers({ fetchImpl: async () => response(null, { html }) });
  const show = { title: '我的有罪之人', mediaType: '电视剧', regional: '韩国', year: 2026 };
  assert.equal(await helpers.verifyYfspUrl(show, 'https://www.kubb.tv/play/vyuZhUcuRiM'), 'unknown');
  const titled = loadHelpers({ fetchImpl: async () => response(null, { html: '<title>我的有罪之人-免费在线观看-酷播</title>' }) });
  assert.equal(await titled.helpers.verifyYfspUrl(show, 'https://www.kubb.tv/play/vyuZhUcuRiM'), 'valid');
});

test('kubb.tv search matches fill missing links without fetching unverifiable play pages', async () => {
  const urls = [];
  const { helpers } = loadHelpers({ fetchImpl: async url => {
    urls.push(url);
    if (url.includes('briefsearch')) {
      return response({ data: { info: [{ result: [{ title: '补链测试剧', atypeName: '电视剧', regional: '韩国', postTime: '2026-08-01', contxt: 'fill1' }] }] } });
    }
    return response(null, { html: '<title>酷播-海量高清视频免费在线观看</title>' });
  } });
  const missing = { id: 'm1', title: '补链测试剧', year: 2026, mediaType: '电视剧', regional: '韩国', yfspUrl: '' };
  const existing = { id: 'e1', title: '已有链接剧', year: 2026, mediaType: '电视剧', regional: '韩国', yfspUrl: 'https://www.kubb.tv/play/e1' };
  await helpers.enrichMissingYfspLinks([missing, existing]);
  assert.equal(missing.yfspUrl, 'https://www.kubb.tv/play/fill1');
  assert.equal(missing.yfspLookupState, 'valid');
  assert.equal(existing.yfspUrl, 'https://www.kubb.tv/play/e1', 'unverifiable pages keep their links');
  assert.ok(urls.every(url => !url.includes('/play/')), 'no play-page requests are spent on kubb.tv');
});

test('invalid lookups recorded against unverifiable kubb.tv pages restore their links', async () => {
  const { helpers } = loadHelpers({ fetchImpl: async () => response(null, { status: 503 }) });
  const show = { id: 'r1', title: '误删恢复剧', year: 2026, mediaType: '电视剧', regional: '韩国', yfspUrl: '',
    yfspLookupState: 'invalid', yfspLookupCheckedAt: new Date().toISOString(), yfspLookupUrl: 'https://www.kubb.tv/play/r1' };
  const legacy = { id: 'r2', title: '旧域名无效剧', year: 2026, mediaType: '电视剧', regional: '韩国', yfspUrl: '',
    yfspLookupState: 'invalid', yfspLookupCheckedAt: new Date().toISOString(), yfspLookupUrl: 'https://www.yfsp.tv/play/r2' };
  await helpers.enrichMissingYfspLinks([show, legacy]);
  assert.equal(show.yfspUrl, 'https://www.kubb.tv/play/r1');
  assert.equal(show.primaryUrl, 'https://www.kubb.tv/play/r1');
  assert.equal(legacy.yfspUrl, '', 'verifiable domains keep their negative cache');
});

test('TMDB discovery refreshes title-matched cards, skips rejected candidates and leaves stats refresh due', async () => {
  const requests = [];
  const row = (id, extra) => ({
    id, name: `新剧${id}`, origin_country: ['KR'], original_language: 'ko', first_air_date: '2026-09-12',
    popularity: 80, vote_average: 8.2, vote_count: 50, genre_ids: [18], poster_path: `/p${id}.jpg`, ...extra,
  });
  const results = [row(2001, { popularity: 200 }), row(2002, { name: '标题命中卡', popularity: 66 }), row(2003)];
  const { helpers } = loadHelpers({
    env: { TMDB_TOKEN: 'test' },
    fetchImpl: async url => {
      requests.push(url);
      if (url.includes('/discover/tv?')) return response({ results, total_pages: 1 });
      if (url.includes('/tv/2003?')) return response({ id: 2003, status: 'Returning Series', in_production: true });
      throw new Error(`unexpected fetch ${url}`);
    },
  });
  const byId = { id: 'yfsp-x', title: '另一个译名', year: 2026, mediaType: '电视剧', regional: '韩国', tmdbId: 2001,
    tmdbUrl: 'https://www.themoviedb.org/tv/2001', tmdbStatsCheckedAt: '2026-01-01T00:00:00Z' };
  const byTitle = { id: 'yfsp-y', title: '标题命中卡', year: 2026, mediaType: '电视剧', regional: '韩国' };
  const known = new Map([[byId.id, byId], [byTitle.id, byTitle]]);
  const discovered = await helpers.discoverKDramasFromTMDB(known, known, {
    isRejected: show => show.title === '新剧2003',
  });
  assert.equal(discovered.length, 0, 'a recently rejected candidate is not proposed again');
  assert.equal(requests.some(url => url.includes('/tv/2003?')), false, 'rejected candidates do not spend a details request');
  assert.equal(byId.tmdbPopularity, 200);
  assert.equal(byId.tmdbStatsCheckedAt, '2026-01-01T00:00:00Z',
    'discovery rows lack episode status, so they must not postpone the TMDB details refresh');
  assert.equal(byTitle.tmdbPopularity, 66, 'a title-identity match refreshes popularity like an ID match');
  assert.equal(byTitle.tmdbId, undefined, 'a title match does not establish a TMDB entity');
});

test('YFSP transport failures do not negative-cache missing links and unpublished shows spend no lookups', async () => {
  let fail = true;
  const searched = [];
  const { helpers } = loadHelpers({ fetchImpl: async url => {
    if (fail) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } });
    searched.push(new URL(url).searchParams.get('tags'));
    return response({ data: { info: [{ result: [{ title: '恢复补链剧', atypeName: '电视剧', regional: '韩国', postTime: '2026-08-01', contxt: 'rec1' }] }] } });
  } });
  const show = { id: 'n1', title: '恢复补链剧', year: 2026, mediaType: '电视剧', regional: '韩国', yfspUrl: '', category: 'korean_drama' };
  const other = { id: 'o1', title: '不发布的剧', year: 2026, mediaType: '电视剧', regional: '泰国', yfspUrl: '', category: 'other_drama' };
  await helpers.enrichMissingYfspLinks([show, other]);
  assert.equal(show.yfspLookupState, undefined, 'a lookup with no completed query cannot record a state');
  assert.ok(show.yfspLookupAttemptAt, 'the attempt is still recorded for fair rotation');
  fail = false;
  await helpers.enrichMissingYfspLinks([show, other]);
  assert.equal(show.yfspUrl, 'https://www.kubb.tv/play/rec1', 'the next run retries immediately once search recovers');
  assert.deepEqual(searched.filter(query => query === '不发布的剧'), [], 'otherDramas never consume lookup quota');
});

function catalogRow(key, title, mediaType, regional, extra = {}) {
  return { mediaKey: key, title, mediaType, regional, score: '8.5', playCount: 200000,
    publishTime: '2026-10-28T00:00:00Z', updateStatus: '更新到04', isSerial: true,
    contentType: '爱情·喜剧', coverImgUrl: `https://static.kubb.tv/${key}.jpg`, ...extra };
}

test('the paginated catalog is the primary source, fills known cards and stops repeated homepage pages', async () => {
  const previous = {
    lastUpdated: '2026-10-21T00:00:00Z', stats: { totalScraped: 71 },
    koreanDramas: [{ id: 'tmdb_tv_77', title: '目录补链剧', year: 2026, mediaType: '电视剧', regional: '韩国',
      category: 'korean_drama', score: 0, playCount: 0, tmdbRating: 8, coverImg: 'https://image.tmdb.org/t/p/original/x.jpg',
      tmdbUrl: 'https://www.themoviedb.org/tv/77', primaryUrl: 'https://www.themoviedb.org/tv/77', yfspUrl: '',
      publishTime: '2026-10-20', scrapedAt: '2026-10-20T00:00:00Z', lastLiveAt: '2026-10-20T00:00:00Z' }],
    chineseVariety: [], otherDramas: [],
  };
  const requests = [];
  const { helpers, files } = loadHelpers({
    date: '2026-10-29T00:00:00.000Z',
    initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    fetchImpl: async url => {
      const parsed = new URL(url);
      requests.push(parsed);
      if (parsed.pathname.endsWith('/getconditionfilterdata')) {
        const region = parsed.searchParams.get('ids').split(',')[2];
        const drama = parsed.searchParams.get('titleid') === 'drama';
        const page = parsed.searchParams.get('page');
        if (!drama && (page !== '1' || !parsed.searchParams.get('ids').startsWith('0,'))) return response({ ret: 200, data: { list: [] } });
        if (drama && region === '5') {
          const rows = Array.from({ length: 20 }, (_, i) => catalogRow(`kd${page}-${i}`, `目录韩剧${page}-${i}`, '电视剧', '韩国'));
          if (page === '1') rows.push(catalogRow('fill77', '目录补链剧', '电视剧', '韩国'));
          return response({ ret: 200, data: { list: rows } });
        }
        if (!drama && region === '1') {
          return response({ ret: 200, data: { list: Array.from({ length: 20 }, (_, i) =>
            catalogRow(`va${i}`, `目录综艺${i}`, '综艺', '大陆', { contentType: '真人秀·喜剧' })) } });
        }
        // 地区参数失效时返回其他地区：整页弃用。
        return response({ ret: 200, data: { list: [catalogRow('wrong', '错误地区剧', '电视剧', '泰国')] } });
      }
      if (parsed.pathname.endsWith('/index')) return response(healthyHomepageFixture('same-every-page'));
      return response(null, { status: 404 });
    },
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.equal(published.sourceStatus, 'healthy');
  assert.equal(published.sourceKind, 'catalog');
  assert.equal(published.sourceCatalogPages, 2, 'only pages with matching-region rows count as catalog successes');
  assert.deepEqual(published.aiRunStatus, { stopReason: '', requested: 0, scored: 0, due: 0, missed: 0 }, 'AI run status is always recorded');
  assert.equal(published.lastUpdated, '2026-10-29T00:00:00.000Z');
  const filled = published.koreanDramas.find(show => show.title === '目录补链剧');
  assert.equal(filled?.yfspUrl, 'https://www.kubb.tv/play/fill77', 'a catalog observation supplies the missing play link');
  assert.equal(published.otherDramas.some(show => show.title === '错误地区剧'), false, 'a mismatched-region page is discarded');
  const homepageRequests = requests.filter(url => url.pathname.endsWith('/index'));
  assert.ok(homepageRequests.length <= 6, `repeated homepage pages stop early (made ${homepageRequests.length} requests)`);
});

test('new variety comes from recent, well received catalog rows, one edition per series', () => {
  const { helpers } = loadHelpers({ date: '2026-12-22T00:00:00Z' });
  const finished = { updateStatus: '全集', isSerial: false, date: '2026-01-01T00:00:00', publishTime: '2026-05-13T04:00:00Z', contentType: '真人秀' };
  const airing = { publishTime: '2026-12-20T04:00:00Z', updateStatus: '更新到20261220', contentType: '真人秀' };
  const live = new Map([
    catalogRow('evergreen', '常青综艺', '综艺', '韩国', airing),
    catalogRow('unrated-new', '刚开播综艺', '综艺', '大陆', { ...airing, score: '', playCount: 600 }),
    catalogRow('hit', '热门综艺第4季', '综艺', '大陆', finished),
    catalogRow('hit-old', '热门综艺第3季', '综艺', '大陆', finished),
    catalogRow('known-old', '已有综艺第2季', '综艺', '大陆', finished),
    catalogRow('same-year-first', '同年综艺', '综艺', '大陆', finished),
    catalogRow('same-year-second', '同年综艺第2季', '综艺', '大陆', finished),
    catalogRow('unrated-finished', '没人评分的综艺', '综艺', '大陆', { ...finished, score: '' }),
    catalogRow('weak', '低分综艺', '综艺', '大陆', { ...airing, score: '6.1', playCount: 7000000 }),
    catalogRow('gala', '春节晚会', '综艺', '大陆', { ...airing, contentType: '晚会' }),
    catalogRow('cut', '热门综艺纯享版', '综艺', '大陆', airing),
    catalogRow('early-last-year', '去年初播完的综艺', '综艺', '韩国', { ...finished, date: '2025-01-01T00:00:00', publishTime: '2025-02-13T00:00:00Z' }),
    catalogRow('old', '前年综艺', '综艺', '大陆', { ...finished, date: '2024-01-01T00:00:00', publishTime: '2024-08-01T00:00:00Z' }),
  ].map(row => [row.mediaKey, helpers.normalizeItem(row)]));
  const known = new Map([['k', { id: 'k', title: '已有综艺第3季', year: 2026, mediaType: '综艺', regional: '大陆' }]]);
  const ids = Array.from(helpers.discoverNewVariety(live, known), show => show.id).sort();
  assert.deepEqual(ids, ['evergreen', 'hit', 'same-year-second', 'unrated-new']);
});

test('new variety is added at most 40 at a time, best first', () => {
  const { helpers } = loadHelpers({ date: '2026-12-22T00:00:00Z' });
  const rows = Array.from({ length: 50 }, (_, i) => helpers.normalizeItem(catalogRow(`v${i}`, `节目${'甲乙丙丁戊己庚辛壬癸'[i % 10]}${'子丑寅卯辰'[Math.floor(i / 10)]}`, '综艺', '大陆',
    { publishTime: '2026-12-20T04:00:00Z', score: i < 10 ? '7.5' : '9' })));
  const added = helpers.discoverNewVariety(new Map(rows.map(show => [show.id, show])), new Map());
  assert.equal(added.length, 40);
  assert.ok(added.every(show => show.score === 9), 'the ten weakest wait for the next run');
});

test('long finished variety retires while classics, acclaimed and still running shows stay', () => {
  const { helpers } = loadHelpers({ date: '2026-12-22T00:00:00Z' });
  const base = { mediaType: '综艺', regional: '大陆', score: 7.5, playCount: 1000000, isComplete: true, lastLiveAt: '2026-12-21T00:00:00Z' };
  const shows = new Map([
    ['old', { ...base, title: '老综艺', year: 2022, updateStatus: '20221130集全', publishTime: '2022-01-01T00:00:00' }],
    ['reuploaded', { ...base, title: '重新上架的老综艺', year: 2019, updateStatus: '20190601集全', publishTime: '2026-12-20T04:00:00Z' }],
    ['last-year', { ...base, title: '去年综艺', year: 2025, updateStatus: '全集', publishTime: '2025-01-01T00:00:00' }],
    ['early-last-year', { ...base, title: '去年初播完的综艺', year: 2025, updateStatus: '全集', publishTime: '2025-02-13T04:00:00Z' }],
    ['long-running', { ...base, title: '播了十年的综艺', year: 2014, updateStatus: '20250829集全' }],
    ['airing', { ...base, title: '仍在更新', year: 2015, isComplete: false, isSerial: true, updateStatus: '更新到20261220' }],
    ['classic', { ...base, title: '经典', year: 2015, isClassic: true }],
    ['acclaimed', { ...base, title: '口碑综艺', year: 2022, score: 9.6, updateStatus: '20230408集全' }],
    ['no-year', { ...base, title: '年份未知', year: 0 }],
  ]);
  helpers.retireOutdatedVariety(shows);
  assert.deepEqual([...shows.keys()], ['last-year', 'long-running', 'airing', 'classic', 'acclaimed', 'no-year']);
});

test('old variety stays while the catalog is unavailable, so an outage never leaves the list without replacements', async () => {
  const old = { id: 'old', title: '老综艺', year: 2022, mediaType: '综艺', regional: '大陆', category: 'variety', score: 7.5, playCount: 1000000,
    isComplete: true, updateStatus: '20221130集全', yfspUrl: 'https://www.kubb.tv/play/old', coverImg: 'https://static.kubb.tv/old.jpg',
    scrapedAt: '2026-12-21T00:00:00Z', lastLiveAt: '2026-12-21T00:00:00Z' };
  const previous = { lastUpdated: '2026-12-21T00:00:00Z', stats: { totalScraped: 30 }, koreanDramas: [], chineseVariety: [old], otherDramas: [] };
  for (const healthy of [false, true]) {
    const { helpers, files } = loadHelpers({
      date: '2026-12-22T00:00:00Z', initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
      fetchImpl: async url => {
        const parsed = new URL(url);
        if (!healthy || !parsed.pathname.endsWith('/getconditionfilterdata')) return response(null, { status: 503 });
        const drama = parsed.searchParams.get('titleid') === 'drama';
        if (parsed.searchParams.get('page') !== '1' || (!drama && parsed.searchParams.get('ids').split(',')[2] !== '1')) return response({ data: { list: [] } });
        return response({ data: { list: Array.from({ length: 20 }, (_, i) => catalogRow(`${drama ? 'd' : 'v'}${i}`, `${drama ? '韩剧' : '综艺'}甲${i}乙`,
          drama ? '电视剧' : '综艺', drama ? '韩国' : '大陆', { publishTime: '2026-12-20T00:00:00Z' })) } });
      },
    });
    await helpers.main();
    const ids = JSON.parse(files.get(join(dataDir, 'shows.json'))).chineseVariety.map(show => show.id);
    assert.equal(ids.includes('old'), !healthy);
  }
});

test('an older same-title listing does not take over a known card whose own listing is still live', async () => {
  const previous = { lastUpdated: '2026-12-21T00:00:00Z', stats: { totalScraped: 30 }, koreanDramas: [], otherDramas: [],
    chineseVariety: [{ id: 'current', title: '唱将', year: 2026, mediaType: '综艺', regional: '大陆', category: 'variety', score: 0, playCount: 60000,
      isSerial: true, updateStatus: '更新到20261211', publishTime: '2026-12-11T00:00:00Z', yfspUrl: 'https://www.kubb.tv/play/current',
      coverImg: 'https://static.kubb.tv/current.jpg', scrapedAt: '2026-12-21T00:00:00Z', lastLiveAt: '2026-12-21T00:00:00Z' }] };
  const { helpers, files } = loadHelpers({
    date: '2026-12-22T00:00:00Z', initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    fetchImpl: async url => {
      const parsed = new URL(url);
      if (!parsed.pathname.endsWith('/getconditionfilterdata')) return response(null, { status: 404 });
      const [, , region] = parsed.searchParams.get('ids').split(',');
      if (parsed.searchParams.get('titleid') !== 'variety' || region !== '1' || parsed.searchParams.get('page') !== '1') return response({ data: { list: [] } });
      return response({ data: { list: [
        catalogRow('older', '唱将', '综艺', '大陆', { date: '2025-01-01T00:00:00', publishTime: '2026-01-25T00:00:00Z', updateStatus: '全集', score: '8.7', playCount: 450000 }),
        catalogRow('current', '唱将2026', '综艺', '大陆', { date: '2026-01-01T00:00:00', publishTime: '2026-12-18T00:00:00Z', updateStatus: '更新到20261218', score: '', playCount: 63000 }),
      ] } });
    },
  });
  await helpers.main();
  const cards = JSON.parse(files.get(join(dataDir, 'shows.json'))).chineseVariety.filter(show => show.title === '唱将');
  assert.deepEqual(cards.map(show => [show.id, show.updateStatus]), [['current', '更新到20261218']]);
});

test('homepage health cannot borrow Korean dramas from catalogue rows with reused IDs', async () => {
  const homepageRows = Array.from({ length: 30 }, (_, index) =>
    catalogRow(`shared-${index}`, `首页综艺${index}`, '综艺', '大陆'));
  const catalogueRows = homepageRows.slice(0, 3).map((show, index) =>
    catalogRow(show.mediaKey, `目录韩剧${index}`, '电视剧', '韩国'));
  const { helpers, files } = loadHelpers({
    date: '2026-10-29T00:00:00Z',
    fetchImpl: async url => {
      const target = new URL(url);
      if (target.pathname.endsWith('/getconditionfilterdata')) {
        return response({ data: { list: target.searchParams.get('ids').split(',')[2] === '5' ? catalogueRows : [] } });
      }
      if (target.pathname.endsWith('/index')) {
        return response({ data: { list: [{ name: '综艺', list: homepageRows }] } });
      }
      return response(null, { status: 404 });
    },
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.equal(published.sourceStatus, 'degraded');
  assert.equal(published.sourceKind, 'degraded');
});

test('a domain migration never turns a confirmed old-domain invalid lookup into a restored link', async () => {
  const { helpers } = loadHelpers({ fetchImpl: async () => response(homepageFixture()) });
  await helpers.fetchPage(1);
  const observed = helpers.normalizeItem(homepageFixture().data.list[0].list[0]);
  const previous = { koreanDramas: [{ id: 'shared', yfspUrl: observed.yfspUrl.replace('www.kubb.tv', 'www.yfsp.tv') }], chineseVariety: [] };
  assert.equal(helpers.noteYfspKeySpace(previous), true);
  const show = { id: 'bad', title: '旧域名确认无效剧', year: 2026, mediaType: '电视剧', regional: '韩国', yfspUrl: '',
    category: 'korean_drama', yfspLookupState: 'invalid', yfspLookupCheckedAt: new Date().toISOString(),
    yfspLookupUrl: 'https://www.yfsp.tv/play/bad' };
  for (let run = 0; run < 2; run++) {
    await helpers.enrichMissingYfspLinks([show]);
    assert.equal(show.yfspUrl, '', `run ${run + 1} must keep the invalid link unpublished`);
    assert.equal(show.yfspLookupUrl, 'https://www.yfsp.tv/play/bad', 'the invalid evidence keeps its original domain');
  }
});

test('figurative horror wording in a synopsis does not hard-exclude a romantic comedy', () => {
  const { helpers } = loadHelpers();
  const romcom = { title: '隐秘的监察', contentType: '喜剧', cidMapper: '喜剧·爱情', descriptionSource: 'tmdb',
    description: '在金碧辉煌的海雾集团里，流传着一个恐怖传说：只要被稽核室长盯上，你就死定了。这对欢喜冤家产生了秘恋关系。' };
  assert.equal(helpers.isEligibleKDrama(romcom), true);
  assert.equal(helpers.isEligibleKDrama({ ...romcom, description: '一部血腥的恐怖故事。' }), false, 'genuine horror wording still excludes');
  assert.equal(helpers.isEligibleKDrama({ ...romcom, description: '恐怖分子袭击后，幸存者在废弃医院遭遇恐怖事件。' }), false,
    'a benign phrase does not hide another real keyword');
  assert.equal(helpers.isEligibleKDrama({ ...romcom, cidMapper: '恐怖·爱情' }), false, 'genre tags are never relaxed');
  assert.equal(helpers.isEligibleKDrama({ ...romcom, title: '恐怖传说' }), false, 'titles are never relaxed');
});

test('a seed without a live match this run keeps its previously published source ID and title', () => {
  const { helpers } = loadHelpers();
  const seed = helpers.SEED_KDRAMAS.find(show => show.title === '善意的竞争');
  const fallback = helpers.applyLiveFields({ ...seed, mediaType: '电视剧', seedId: seed.id, scrapedAt: '', isLive: false }, null);
  const previous = { ...seed, id: 'live-key-1', seedId: seed.id, title: seed.title, mediaType: '电视剧', regional: '韩国',
    yfspUrl: 'https://www.kubb.tv/play/live-key-1', playCount: 123456, score: 8.4,
    scrapedAt: new Date().toISOString(), lastLiveAt: new Date().toISOString() };
  const target = new Map([[seed.id, fallback]]);
  helpers.restorePreviousCategory(target, [previous], 'korean_drama', '电视剧', () => 100, 'disc_kd');
  assert.deepEqual([...target.keys()], ['live-key-1'], 'the card must not flip back to its seed ID between runs');
  assert.equal(target.get('live-key-1').id, 'live-key-1');
  assert.equal(target.get('live-key-1').yfspUrl, previous.yfspUrl);
  assert.equal(target.get('live-key-1').playCount, 123456);

  // 另一张卡已占用该来源 ID 时不抢占。
  const occupied = new Map([[seed.id, helpers.applyLiveFields({ ...seed, mediaType: '电视剧', seedId: seed.id, scrapedAt: '', isLive: false }, null)],
    ['live-key-1', { id: 'live-key-1', title: '另一部剧', mediaType: '电视剧', regional: '韩国' }]]);
  helpers.restorePreviousCategory(occupied, [previous], 'korean_drama', '电视剧', () => 100, 'disc_kd');
  assert.equal(occupied.get('live-key-1').title, '另一部剧');
  assert.ok(occupied.has(seed.id));
});

test('an unnumbered variety seed adopts the latest source season and keeps it on later runs', async () => {
  const season = (n, year) => ({ title: `测试综艺第${n}季`, atypeName: '综艺', regional: '大陆', postTime: `${year}-05-01`, contxt: `s${n}`,
    imgPath: `https://static.kubb.tv/s${n}.jpg`, lastName: '12集全' });
  const { helpers } = loadHelpers({ fetchImpl: async url => response({ data: { info: [{ result: [
    { title: '测试综艺', atypeName: '综艺', regional: '大陆', postTime: '2020-01-01', contxt: 'old' },
    season(2, 2021), season(3, 2024), { ...season(9, 2025), title: '测试综艺第3季Plus版' },
    { ...season(8, 2026), atypeName: '电视剧' },
  ] }] } }) });
  const seed = { id: 'seed_var_2026_99', seedId: 'seed_var_2026_99', title: '测试综艺', year: 2026, mediaType: '综艺', regional: '大陆',
    category: 'variety', yfspUrl: '', tmdbUrl: 'https://www.themoviedb.org/tv/1', coverImg: 'https://image.tmdb.org/t/p/original/a.jpg',
    doubanUrl: 'https://movie.douban.com/subject/12345/', doubanMatchedSeasonNumber: 0,
    doubanMatchedTitle: '测试综艺', description: '系列简介', descriptionSource: 'tmdb' };
  assert.equal(helpers.seedSeasonOf(seed, '测试综艺第3季'), 3);
  assert.equal(helpers.seedSeasonOf(seed, '测试综艺第3季Plus版'), 0, 'derivative editions are not a season of the seed');
  assert.equal(helpers.seedSeasonOf({ ...seed, mediaType: '电视剧' }, '测试综艺第3季'), 0, 'an unnumbered drama seed is its first season');
  assert.equal(helpers.seedSeasonOf({ ...seed, isClassic: true }, '测试综艺第3季'), 0);
  await helpers.enrichMissingYfspLinks([seed]);
  assert.equal(seed.title, '测试综艺第3季', 'the same-name 2020 entry is year-incompatible, so the highest real season wins');
  assert.equal(seed.year, 2024, 'the card takes the adopted season year instead of the guessed seed year');
  assert.equal(seed.yfspUrl, 'https://www.kubb.tv/play/s3');
  assert.equal(seed.tmdbUrl, undefined, 'a series-level TMDB link cannot describe the season card');
  assert.equal(seed.coverImg, 'https://static.kubb.tv/s3.jpg');
  assert.equal(seed.doubanUrl, '');
  assert.equal(seed.description, '');
  assert.deepEqual(Array.from(seed.legacyMarkKeys), ['测试综艺|2026']);
  assert.equal(helpers.isRenderableShow(seed), true);

  const fallback = { id: 'seed_var_2026_99', seedId: 'seed_var_2026_99', title: '测试综艺', year: 2026, mediaType: '综艺', regional: '大陆', isLive: false };
  assert.equal(helpers.sameSeedShowIdentity(seed, fallback), true);
  const target = new Map([[fallback.id, fallback]]);
  helpers.restorePreviousCategory(target, [{ ...seed, lastLiveAt: new Date().toISOString() }], 'variety', '综艺', () => 50, 'disc_var');
  const kept = target.get('seed_var_2026_99');
  assert.equal(kept.title, '测试综艺第3季', 'the next run keeps the season title while the seed is only a fallback');
  assert.equal(kept.yfspUrl, 'https://www.kubb.tv/play/s3');
});

test('a live catalog season is matched to its unnumbered variety seed, and unverified seeds get no freshness bonus', () => {
  const { helpers } = loadHelpers();
  const live = new Map([
    ['a', { id: 'a', title: '测试综艺第3季', mediaType: '综艺', regional: '大陆', year: 2025 }],
    ['b', { id: 'b', title: '测试综艺第4季', mediaType: '综艺', regional: '大陆', year: 2026 }],
    ['c', { id: 'c', title: '测试综艺第5季', mediaType: '电视剧', regional: '大陆', year: 2026 }],
  ]);
  const seed = { id: 'seed_var_2026_98', title: '测试综艺', year: 2026, regional: '大陆' };
  assert.equal(helpers.findLiveTitleMatch(seed, live, '综艺')?.id, 'b');
  assert.equal(helpers.findLiveTitleMatch({ ...seed, title: '测试剧' }, live, '综艺'), null);

  const card = { seedId: 'seed_var_2026_98', title: '测试综艺', year: 2026, score: 7.5, playCount: 0, isSerial: true, contentType: '真人秀', actor: '' };
  const observed = { ...card, yfspUrl: 'https://www.kubb.tv/play/x', lastLiveAt: '2026-10-01T00:00:00Z' };
  assert.equal(helpers.scoreVariety(observed) - helpers.scoreVariety(card), 40,
    'a seed never observed on the source gets neither the current-year nor the ongoing bonus');
});

test('truncated source synopses and Wikipedia broadcast ledes are recognised as incomplete', () => {
  const { helpers } = loadHelpers();
  assert.equal(helpers.isTruncatedDescription('任时完饰演虽然是温室里...'), true);
  assert.equal(helpers.isTruncatedDescription('故事讲到一半……'), true);
  assert.equal(helpers.isTruncatedDescription('一个完整的句子。'), false);
  assert.equal(helpers.isWikipediaBroadcastLede('《泪之女王》，是韩国tvN于2024年3月9日起播出的周末连续剧，由金秀贤主演。'), true);
  assert.equal(helpers.isWikipediaBroadcastLede('《我的完美秘书》 为韩国SBS自2025年1月3日起播出的金土电视剧。'), true);
  assert.equal(helpers.isWikipediaBroadcastLede('财阀三世与女秘书之间的浪漫喜剧。'), false);

  const previous = { id: 'k', title: '截断测试剧', mediaType: '电视剧', regional: '韩国', descriptionSource: 'tmdb', description: '一段完整的剧情简介。' };
  const truncated = `${'很长的源站简介'.repeat(14)}...`;
  const merged = helpers.mergePreviousShowState(helpers.normalizeItem({
    mediaKey: 'k', title: '截断测试剧', mediaType: '电视剧', regional: '韩国', description: truncated }), previous);
  assert.equal(merged.description, previous.description, 'a longer but truncated source synopsis does not undo the complete TMDB one');
  const lede = { ...previous, descriptionSource: 'wikipedia', description: '《截断测试剧》是韩国tvN自2026年起播出的电视剧，由某某主演，共十六集，每周末播出两集。' };
  const replaced = helpers.mergePreviousShowState(helpers.normalizeItem({
    mediaKey: 'k', title: '截断测试剧', mediaType: '电视剧', regional: '韩国', description: '一句真实但很短的源站剧情。' }), lede);
  assert.equal(replaced.descriptionSource, 'yfsp', 'a real source synopsis beats a Wikipedia broadcast lede');
});

function seedVarietyCard(helpers, liveMatch) {
  const seed = { id: 'seed_var_t', title: '回归综艺', year: 2026, score: 8, playCount: 300000, contentType: '真人秀',
    regional: '大陆', lang: '国语', description: '种子文案', isSerial: true };
  const base = { ...seed, mediaType: '综艺', type: 5, coverImg: '', scrapedAt: '', isLive: false, isClassic: false, seedId: seed.id };
  const card = helpers.applyLiveFields(base, liveMatch);
  card.category = 'variety';
  return { seed, card };
}

function liveVarietyRow(helpers, key, title, year) {
  return helpers.normalizeItem({ mediaKey: key, title, mediaType: '综艺', regional: '大陆', publishTime: `${year}-05-01T00:00:00`,
    updateStatus: '全集', score: 7.5, playCount: 1000, coverImgUrl: `https://static.kubb.tv/${key}.jpg` });
}

test('a season adopted from the live catalog survives the snapshot restore with season-level metadata only', () => {
  const { helpers } = loadHelpers();
  const live = new Map([['L4', liveVarietyRow(helpers, 'L4', '回归综艺第4季', 2025)]]);
  const { seed } = seedVarietyCard(helpers, null);
  const match = helpers.findLiveTitleMatch(seed, live, '综艺');
  assert.equal(match?.id, 'L4');
  const { card } = seedVarietyCard(helpers, match);
  const map = new Map([[match.id, card]]);
  const previous = [{ id: 'seed_var_t', seedId: 'seed_var_t', title: '回归综艺', year: 2026, mediaType: '综艺', regional: '大陆',
    category: 'variety', coverImg: 'https://image.tmdb.org/t/p/original/series.jpg', coverSource: 'tmdb',
    tmdbUrl: 'https://www.themoviedb.org/tv/123', tmdbId: 123, primaryUrl: 'https://www.themoviedb.org/tv/123',
    description: '种子文案', descriptionSource: 'tmdb', lastLiveAt: '2026-11-01T00:00:00Z',
    publishTime: '2024-05-10T00:00:00Z', firstPublishTime: '2024-05-01T00:00:00Z' }];
  helpers.restorePreviousCategory(map, previous, 'variety', '综艺', helpers.scoreVariety, 'disc_var');
  const out = [...map.values()][0];
  assert.equal(map.size, 1);
  assert.equal(out.title, '回归综艺第4季', 'the restore step must not revert the adopted season title');
  assert.equal(out.year, 2025);
  assert.equal(out.id, 'L4');
  assert.equal(out.tmdbUrl, undefined, 'a series-level TMDB link cannot describe the season card');
  assert.equal(out.coverImg, 'https://static.kubb.tv/L4.jpg');
  assert.match(out.yfspUrl, /\/play\/L4$/u);
  assert.equal(helpers.rememberFirstPublishTime(out).firstPublishTime, new Date(match.publishTime).toISOString());
});

test('live adoption never steps back to an older season or picks a stale season for an unadopted seed', () => {
  const { helpers } = loadHelpers();
  const { seed } = seedVarietyCard(helpers, null);
  const older = new Map([['L2', liveVarietyRow(helpers, 'L2', '回归综艺第2季', 2023)]]);
  assert.equal(helpers.findLiveTitleMatch(seed, older, '综艺', null, { minSeason: 4 }), null,
    'a re-uploaded older season cannot replace the season adopted last run');
  assert.equal(helpers.findLiveTitleMatch(seed, older, '综艺'), null,
    'an unadopted 2026 seed leaves a 2023 season to the full-listing search instead of adopting it from the catalog');
  const same = new Map([['L4', liveVarietyRow(helpers, 'L4', '回归综艺第4季', 2022)]]);
  assert.equal(helpers.findLiveTitleMatch(seed, same, '综艺', null, { minSeason: 4 })?.id, 'L4',
    'the season adopted last run keeps matching regardless of its year');
  same.set('series', liveVarietyRow(helpers, 'series', '回归综艺', 2026));
  assert.equal(helpers.findLiveTitleMatch(seed, same, '综艺', null, { minSeason: 4 })?.id, 'L4');
  const seasons = helpers.previousAdoptedSeasons([
    { seedId: 'seed_var_t', title: '回归综艺第4季' }, { seedId: 'seed_var_u', title: '另一档' }, { title: '无种子第9季' }]);
  assert.equal(seasons.get('seed_var_t'), 4);
  assert.equal(seasons.has('seed_var_u'), false);

  // 上一轮第4季卡片 + 本轮无来源观测：保持第4季，不回到种子。
  const { card: fallback } = seedVarietyCard(helpers, null);
  const map = new Map([[fallback.id, fallback]]);
  helpers.restorePreviousCategory(map, [{ id: 'L4', seedId: 'seed_var_t', title: '回归综艺第4季', year: 2025, mediaType: '综艺',
    regional: '大陆', category: 'variety', yfspUrl: 'https://www.kubb.tv/play/L4', coverImg: 'https://static.kubb.tv/L4.jpg',
    primaryUrl: 'https://www.kubb.tv/play/L4', lastLiveAt: '2026-11-11T00:00:00Z' }], 'variety', '综艺', helpers.scoreVariety, 'disc_var');
  assert.deepEqual([...map.values()].map(show => `${show.id}|${show.title}|${show.year}`), ['L4|回归综艺第4季|2025']);
});

test('the broadcast-lede rule only matches 《X》是…播出 sentences and only retires Wikipedia text', () => {
  const { helpers } = loadHelpers();
  for (const plot of ['《鱿鱼游戏》讲述了数百名为钱所困的人接受邀请参加儿童游戏的故事。',
    '《请回答1988》以1988年首尔双门洞为背景，讲述五家人的故事，是一部温情喜剧。']) {
    assert.equal(helpers.isWikipediaBroadcastLede(plot), false, plot);
  }
  for (const lede of ['《种地吧》是浙江卫视自2023年起播出的劳作纪实节目。',
    '《泪之女王》，是韩国tvN于2024年3月9日起播出的周末连续剧。',
    '《机智牢房》（韩语：슬기로운 감빵생활）是韩国tvN于2017年播出的电视剧。']) {
    assert.equal(helpers.isWikipediaBroadcastLede(lede), true, lede);
  }
  const tmdbIntro = `《风华合伙人》是由浙江卫视推出的一档经营快乐的实验真人秀。${'节目以一家青春潮饮生活店为背景。'.repeat(4)}`;
  const merged = helpers.mergePreviousShowState(helpers.normalizeItem({ mediaKey: 'f', title: '风华合伙人', mediaType: '综艺',
    regional: '大陆', description: '一档经营快乐的实验真人秀...' }),
  { id: 'f', title: '风华合伙人', mediaType: '综艺', regional: '大陆', description: tmdbIntro, descriptionSource: 'tmdb' });
  assert.equal(merged.descriptionSource, 'tmdb', 'a TMDB synopsis that opens with 《X》是 is not undone by a truncated source line');
});

test('seed copy carried under a TMDB label is relabelled as seed and is not keyword-scored for variety', () => {
  const { helpers } = loadHelpers();
  const seed = helpers.SEED_VARIETY.find(show => show.description && !show.isClassic);
  const copy = helpers.seedDescriptionOf(seed.id);
  assert.ok(copy);
  const fallback = helpers.applyLiveFields({ ...seed, mediaType: '综艺', seedId: seed.id, scrapedAt: '', isLive: false }, null);
  const merged = helpers.mergePreviousShowState(fallback, { ...fallback, description: copy, descriptionSource: 'tmdb' });
  assert.equal(merged.descriptionSource, 'seed');
  const card = { title: '计分测试', contentType: '真人秀', score: 7, playCount: 0, year: 2020, actor: '',
    description: '爆笑搞笑欢乐治愈游戏综艺', descriptionSource: 'seed' };
  assert.equal(helpers.scoreVariety(card), helpers.scoreVariety({ ...card, description: '' }),
    'curated seed copy adds no keyword points');
  assert.ok(helpers.scoreVariety({ ...card, descriptionSource: 'yfsp' }) > helpers.scoreVariety(card), 'source copy still counts');
});

test('an English title mapping is verified against English TMDB names and the poster comes from the Chinese details', async () => {
  const requests = [];
  const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
    const parsed = new URL(url);
    requests.push(`${parsed.pathname}?language=${parsed.searchParams.get('language') || ''}`);
    if (url.includes('/external_ids')) return response({ id: 286360 });
    if (parsed.pathname.endsWith('/search/tv')) {
      // 中文结果没有英文名，只有英文结果能核对映射名。
      const english = parsed.searchParams.get('language') === 'en-US';
      return response({ results: [{ id: 286360, name: english ? 'Notes from the Last Row' : '末行手记',
        original_name: '맨 끝줄 소년', poster_path: english ? '/english-poster.jpg' : '/zh-poster.jpg',
        first_air_date: '2026-06-26', origin_country: ['KR'] }] });
    }
    if (parsed.pathname.endsWith('/tv/286360')) {
      return response({ id: 286360, name: '末行手记', original_name: '맨 끝줄 소년', poster_path: '/zh-poster.jpg',
        first_air_date: '2026-06-26', origin_country: ['KR'] });
    }
    return response(null, { status: 404 });
  } });
  const show = { id: 'last-row', title: '最后一排的男孩', year: 2026, mediaType: '电视剧', regional: '韩国' };
  const result = await helpers.searchTMDBImage(show);
  assert.equal(result.tmdbId, 286360);
  assert.equal(result.url, 'https://image.tmdb.org/t/p/original/zh-poster.jpg', 'the poster is taken from the Chinese details');
  assert.equal(result.matchedTitle, 'Notes from the Last Row');
  assert.ok(requests.some(entry => entry.startsWith('/3/search/tv?language=en-US')), JSON.stringify(requests));
  const cache = { title: show.title, year: 2026, mediaType: '电视剧', regional: '韩国', url: result.url, source: 'tmdb',
    version: 16, matchedTitle: result.matchedTitle, tmdbId: 286360, tmdbUrl: result.tmdbUrl, query: result.query };
  assert.equal(helpers.isReusableTMDBCoverCache(cache, show), true,
    'a cover matched through the English mapping must be reusable, or it is searched again every run');
});

test('a Korean co-production registered in Japan is reached through its direct TMDB mapping', async () => {
  const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test-token' }, fetchImpl: async url => {
    if (url.includes('/external_ids')) return response({ id: 305551 });
    if (new URL(url).pathname.endsWith('/tv/305551')) {
      return response({ id: 305551, name: '莓好遇见你', original_name: 'メリーベリーラブ', poster_path: '/berry.jpg',
        first_air_date: '2026-10-07', origin_country: ['JP'] });
    }
    return response({ results: [] });
  } });
  const result = await helpers.searchTMDBImage({ title: '爱上草莓的季节', year: 2026, mediaType: '电视剧', regional: '韩国' });
  assert.equal(result.tmdbId, 305551);
  assert.equal(result.url, 'https://image.tmdb.org/t/p/original/berry.jpg');
});

test('when two cards share a TMDB entity the playable source card survives de-duplication', () => {
  const { helpers } = loadHelpers();
  const tmdbUrl = 'https://www.themoviedb.org/tv/326975';
  const deduped = helpers.dedupByTitle([
    { title: 'BOSS的甜蜜诱惑', id: 'tmdb_tv_326975', mediaType: '电视剧', regional: '韩国', year: 2026, tmdbUrl, recommendScore: 162 },
    { title: '其他剧', id: 'x', mediaType: '电视剧', regional: '韩国', year: 2026, recommendScore: 150 },
    { title: '老板的露骨取向', id: 'Em4yTTn4IcB', mediaType: '电视剧', regional: '韩国', year: 2026, tmdbUrl,
      yfspUrl: 'https://www.kubb.tv/play/Em4yTTn4IcB', recommendScore: 140 },
  ]);
  assert.deepEqual(deduped.map(show => show.title), ['其他剧', '老板的露骨取向'],
    'a higher-scored card without a play link must not push out the playable card for the same show');
  assert.deepEqual(Array.from(deduped[1].legacyIds), ['tmdb_tv_326975']);
  assert.deepEqual(Array.from(deduped[1].legacyMarkKeys), ['BOSS的甜蜜诱惑|2026']);
  const sameTitle = deduped.map(show => ({ ...show }));
  const source = sameTitle[1];
  const metadata = { ...source, id: 'old-same-title', yfspUrl: '' };
  assert.equal(helpers.dedupByTitle([metadata, source])[0].id, source.id);
  const bothPlayable = helpers.dedupByTitle([
    { title: '甲', tmdbUrl, yfspUrl: 'https://www.kubb.tv/play/a', recommendScore: 9 },
    { title: '乙', tmdbUrl, yfspUrl: 'https://www.kubb.tv/play/b', recommendScore: 5 },
  ]);
  assert.deepEqual(bothPlayable.map(show => show.title), ['甲'], 'otherwise the higher-scored card is kept');
});

test('mixed host responses cannot authorize migration from another domain’s observations', () => {
  const { helpers } = loadHelpers();
  const row = homepageFixture().data.list[0].list[0];
  helpers.confirmYfspDomain('https://api.kubb.tv');
  const current = helpers.normalizeItem({ ...row, mediaKey: 'only-kubb' });
  helpers.confirmYfspDomain('https://api.yfsp.tv');
  helpers.normalizeItem({ ...row, mediaKey: 'only-yfsp' });
  assert.equal(helpers.noteYfspKeySpace({ koreanDramas: [current] }), false);
  assert.equal(helpers.migrateYfspPlayUrl(current.yfspUrl), current.yfspUrl);
});

test('independent discovery rotates failed lookups before retrying them', async () => {
  const { helpers } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [] }] } }) });
  const queue = Array.from({ length: 6 }, (_, i) => ({
    id: `fixture-${i}`, title: `排期剧${i}`, titleAliases: [], season: 1, year: 2026, state: 'pending',
  }));
  const attempts = {};
  await helpers.discoverIndependentYfspCandidates(queue, new Map(), attempts);
  assert.equal(Object.keys(attempts).length, 4);
  await helpers.discoverIndependentYfspCandidates(queue, new Map(), attempts);
  assert.equal(Object.keys(attempts).length, 6);
});

test('a degraded homepage keeps the new observation when a private season reuses an ID', async () => {
  const id = 'private-shared';
  const now = '2026-10-04T00:00:00Z';
  const old = { id, title: '私有剧第1季', mediaType: '电视剧', category: 'other_drama', regional: '欧美',
    year: 2026, scrapedAt: '2026-10-03T00:00:00Z',
    coverImg: 'https://static.kubb.tv/old.jpg', yfspUrl: `https://www.kubb.tv/play/${id}` };
  const previous = { lastUpdated: old.scrapedAt, stats: { totalScraped: 30 },
    koreanDramas: [], chineseVariety: [], otherDramas: [old] };
  let fetched = false;
  const { helpers, files } = loadHelpers({
    date: now, initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    fetchImpl: async url => {
      if (!fetched && url.includes('api.kubb.tv/api/list/index')) {
        fetched = true;
        return response({ data: { list: [{ name: '电视剧', list: [{
          mediaKey: id, title: '私有剧第2季', mediaType: old.mediaType, regional: old.regional, coverImgUrl: old.coverImg,
        }] }] } });
      }
      return response(null, { status: 503 });
    },
  });
  await helpers.main();
  const output = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.equal(output.sourceStatus, 'degraded');
  assert.deepEqual(output.otherDramas.map(show => [show.id, show.title]), [[id, '私有剧第2季']]);
});

test('Twisted Tie aliases publish one playable card without breaking either title or old ID', () => {
  const { helpers } = loadHelpers();
  const metadata = { id: 'tmdb_tv_318634', title: '扭曲的领带', year: 2026, mediaType: '电视剧', regional: '韩国',
    tmdbUrl: 'https://www.themoviedb.org/tv/318634' };
  const source = { id: 'AHtJxIrqyaJ', title: '解不开的我们', year: 2026, mediaType: '电视剧', regional: '韩国',
    yfspUrl: 'https://www.kubb.tv/play/AHtJxIrqyaJ' };
  const result = helpers.dedupByTitle([{ ...metadata }, { ...source }]);
  assert.deepEqual(Array.from(result, show => show.id), [source.id]);
  assert.deepEqual(Array.from(result[0].legacyIds), [metadata.id]);
  assert.ok(result[0].titleAliases.includes(metadata.title));
  assert.equal(helpers.titleMatches(source.title, '비틀린 넥타이'), true);
  assert.equal(helpers.dedupByTitle([{ ...metadata }, { ...source, year: 2027 }]).length, 2);
  assert.equal(helpers.dedupByTitle([{ ...metadata }, { ...source, title: '解不开的我们第2季' }]).length, 2);
  assert.equal(helpers.dedupByTitle([{ ...metadata }, { ...source, tmdbUrl: 'https://www.themoviedb.org/tv/42' }]).length, 2);
});

test('an unverified playable alias cannot merge groups with conflicting TMDB identities', () => {
  const { helpers } = loadHelpers();
  const base = { year: 2026, mediaType: '电视剧', regional: '韩国' };
  const first = { ...base, id: 'known-1', title: '扭曲的领带', tmdbUrl: 'https://www.themoviedb.org/tv/318634' };
  const second = { ...base, id: 'known-2', title: '解不开的我们', tmdbUrl: 'https://www.themoviedb.org/tv/42' };
  const bridge = { ...base, id: 'unverified', title: '비틀린 넥타이', yfspUrl: 'https://www.kubb.tv/play/unverified' };
  const input = [first, second, bridge];
  const result = helpers.dedupByTitle(input.map(show => ({ ...show })));
  assert.deepEqual(Array.from(result, show => show.id), input.map(show => show.id));
  assert.ok(result.every(show => !show.legacyIds));

  for (const order of [[first, bridge, second], [bridge, second, first]]) {
    const retained = helpers.dedupByTitle(order.map(show => ({ ...show })));
    assert.deepEqual(Array.from(retained, show => show.id), order.map(show => show.id), 'known conflicting identities are considered before ambiguous aliases');
  }
  const merged = helpers.dedupByTitle([{ ...first }, { ...bridge }]);
  assert.equal(merged[0].id, bridge.id);
  assert.equal(merged[0].tmdbSeriesId, 318634);
  const afterReload = helpers.dedupByTitle([...JSON.parse(JSON.stringify(merged)), { ...second }]);
  assert.deepEqual(Array.from(afterReload, show => show.id), [bridge.id, second.id], 'identity survives the published snapshot');
});

test('snapshot restore keeps distinct TMDB cards and each card’s own public identity', () => {
  const { helpers } = loadHelpers({ date: '2026-11-21T00:00:00Z' });
  const base = { year: 2026, mediaType: '电视剧', regional: '韩国', lastLiveAt: '2026-11-20T00:00:00Z' };
  const first = { ...base, id: 'known-1', title: '扭曲的领带', tmdbUrl: 'https://www.themoviedb.org/tv/318634' };
  const second = { ...base, id: 'known-2', title: '解不开的我们', tmdbUrl: 'https://www.themoviedb.org/tv/42', publicId: 'second-public-id' };
  const map = new Map([[second.id, { ...second }]]);
  helpers.restorePreviousCategory(map, [first, second], 'korean_drama', '电视剧', () => 100, 'disc_kd');
  assert.equal(map.get(second.id).publicId, second.publicId);
  assert.equal(map.get(first.id)?.tmdbUrl, first.tmdbUrl);
  assert.ok(!(map.get(second.id).legacyIds || []).includes(first.id));
});

test('an expired but unchanged AI score keeps ranking until a refresh succeeds, and is dropped after 30 days or on input change', () => {
  const { helpers, setNow } = loadHelpers();
  setNow('2026-11-19T00:00:00Z');
  const show = { id: 'ai-keep', title: '保留旧分测试', year: 2026, contentType: '爱情', description: '一段来源简介。', aiScore: 90,
    aiReason: '旧理由', aiScoreVersion: helpers.AI_SCORE_CACHE_VERSION, aiScoredAt: '2026-10-22T00:00:00Z' };
  show.aiScoreInputHash = helpers.aiScoreInputHash(show);
  assert.equal(helpers.isFreshAIScore({ ...show, aiScoredAt: '2026-11-06T00:00:00Z' }), true, 'an unchanged input is not re-scored within two weeks');
  assert.equal(helpers.isFreshAIScore(show), false, 'four weeks old is due for a refresh');
  assert.equal(helpers.isUsableAIScore(show), true, 'but still usable for ranking if the refresh fails');
  assert.equal(helpers.clearStaleAIScore(show), false);
  assert.equal(show.aiScore, 90);
  assert.equal(helpers.isUsableAIScore({ ...show, aiScoredAt: '2026-10-19T00:00:00Z' }), false, 'older than 30 days is no longer used');
  assert.equal(helpers.isUsableAIScore({ ...show, description: '简介变了。' }), false, 'a changed input invalidates it immediately');
});

test('premiere-based scoring uses the earliest known release, not the latest episode upload time', () => {
  const { helpers, setNow } = loadHelpers();
  setNow('2026-11-19T00:00:00Z');
  const now = Date.parse('2026-11-19T00:00:00Z');
  const ongoing = { title: '连载测试剧', year: 2026, isSerial: true, isComplete: false, playCount: 3000000,
    publishTime: '2026-11-18T19:41:00Z', firstSeenAt: '2026-08-15T00:00:00Z' };
  const fresh = { ...ongoing, firstSeenAt: '2026-11-18T20:00:00Z' };
  assert.equal(helpers.kdramaAiringBonus(fresh, now) > helpers.kdramaAiringBonus(ongoing, now), true,
    'a show seen since August cannot claim a premiere bonus from its newest episode upload');
  assert.ok(helpers.calculateYfspHotness(ongoing, now).playsPerDay < 50000,
    'velocity is measured from the first appearance, not from yesterday');
  const withPremiere = { ...ongoing, broadcast: { premiereDate: '2026-10-10' }, firstSeenAt: '2026-10-11T00:00:00Z' };
  assert.equal(helpers.kdramaAiringBonus(withPremiere, now), helpers.kdramaAiringBonus({ ...withPremiere, publishTime: '2026-10-10' }, now),
    'a known premiere date wins over the latest upload time');
  const remembered = helpers.rememberFirstPublishTime({ publishTime: '2026-11-18T19:41:00Z', firstPublishTime: '2026-09-01T00:00:00Z' }, now);
  assert.equal(remembered.firstPublishTime, '2026-09-01T00:00:00.000Z', 'the earliest observed upload time is kept');
  assert.equal(helpers.rememberFirstPublishTime({ publishTime: '2026-01-01T00:00:00' }, now).firstPublishTime, undefined,
    'a year placeholder is not a release date');
});

test('The Table aliases collapse the TMDB-named card into the playable source card', () => {
  const { helpers } = loadHelpers();
  const metadata = { id: 'tmdb_tv_316702', title: '最后的餐桌', year: 2026, mediaType: '电视剧', regional: '韩国',
    tmdbUrl: 'https://www.themoviedb.org/tv/316702', recommendScore: 98 };
  const source = { id: 'zdCuQmsq2YC', title: '最后一桌', year: 2026, mediaType: '电视剧', regional: '韩国',
    yfspUrl: 'https://www.kubb.tv/play/zdCuQmsq2YC', recommendScore: 80 };
  const result = helpers.dedupByTitle([{ ...metadata }, { ...source }]);
  assert.deepEqual(Array.from(result, show => show.id), [source.id]);
  assert.ok(result[0].titleAliases.includes(metadata.title));
  assert.ok(Array.from(result[0].legacyIds).includes(metadata.id), 'old share links and marks of the TMDB card keep working');
});

test('the search fallback credits verified observations from both categories without requerying them', async () => {
  const previous = searchSnapshotFixture(16);
  const observedShows = new Map(Object.values(previous).flatMap(group => group.slice(0, 10).map(show => [show.id, show])));
  const byTitle = new Map(Object.values(previous).flat().map(show => [show.title, show]));
  const searched = new Set();
  const { helpers } = loadHelpers({ fetchImpl: async url => {
    const show = byTitle.get(new URL(url).searchParams.get('tags'));
    searched.add(show.id);
    return searchSnapshotResponse(show);
  } });
  const result = await helpers.fetchSearchSnapshot(previous, { observedShows });
  assert.equal(result.healthy, true);
  assert.equal(result.coveredItems, 32);
  assert.equal(result.shows.size, 12);
  assert.deepEqual(Array.from(result.categoryCoverage, group => group.matched), [16, 16]);
  assert.equal(searched.size, 12);
  assert.ok([...searched].every(id => !observedShows.has(id)));

  const [id, show] = [...observedShows][0];
  observedShows.set(id, { ...show, regional: '大陆' });
  const mismatch = await helpers.fetchSearchSnapshot(previous, { observedShows });
  assert.equal(mismatch.shows.size, 12, 'a conflicting search hit with no accurate date must not replace the known observation');
  assert.equal(mismatch.categoryCoverage[0].matched, 15);
  assert.ok(searched.has(id));
});

test('search fallback rejects a reused source ID at the health threshold', async () => {
  const previous = searchSnapshotFixture(15);
  const observedShows = new Map(Object.values(previous).flat().map(show => [show.id, show]));
  const show = previous.koreanDramas[0];
  observedShows.set(show.id, { ...show, title: '完全无关的旧剧', year: 2022 });
  let searches = 0;
  const { helpers } = loadHelpers({ fetchImpl: async () => {
    searches++;
    return searchSnapshotResponse(null);
  } });
  const result = await helpers.fetchSearchSnapshot(previous, { observedShows });
  assert.equal(result.healthy, false);
  assert.equal(result.coveredItems, 29);
  assert.ok(searches > 0);
});

test('search coverage only credits the retained identity of a reused source ID', async () => {
  const previous = searchSnapshotFixture(20);
  const [drama] = previous.koreanDramas;
  const variety = previous.chineseVariety[0];
  const observedShows = new Map(Object.values(previous).flat().map(show => [show.id, show]));
  for (const show of previous.chineseVariety.slice(0, 9)) observedShows.delete(show.id);
  const { helpers } = loadHelpers({ fetchImpl: async url =>
    searchSnapshotResponse(new URL(url).searchParams.get('tags') === variety.title ? variety : null, { contxt: drama.id }),
  });
  const result = await helpers.fetchSearchSnapshot(previous, { observedShows });
  assert.equal(result.healthy, false);
  assert.equal(result.shows.size, 0);
  assert.deepEqual(Array.from(result.categoryCoverage, group => group.matched), [20, 11]);
});

test('crediting observed shows does not raise the previous per-category coverage threshold', async () => {
  const previous = searchSnapshotFixture(50);
  const observedShows = new Map(Object.values(previous).flatMap(group => group.slice(0, 20).map(show => [show.id, show])));
  const { helpers } = loadHelpers({ fetchImpl: async () => searchSnapshotResponse(null) });
  const result = await helpers.fetchSearchSnapshot(previous, { minimumItems: 100, observedShows });
  assert.equal(result.healthy, true);
  assert.equal(result.coveredItems, 40);
  assert.equal(result.requiredItems, 36);
  assert.deepEqual(Array.from(result.categoryCoverage, group => group.required), [18, 18]);
});

test('a healthy catalogue renews only absent titles whose last reliable check is due', async () => {
  const date = '2026-12-10T03:00:00Z';
  const previous = searchSnapshotFixture(5);
  for (const group of Object.values(previous)) {
    Object.assign(group[0], { isSerial: true, lastLiveAt: '2026-12-09T05:00:00Z' });
    Object.assign(group[1], { isSerial: true, lastLiveAt: '2026-12-09T01:00:00Z' });
    group[2].sourceSearchCheckedAt = '2026-12-08T03:00:00Z';
    group[3].scrapedAt = '2026-12-06T03:00:00Z';
    group[4].lastLiveAt = '2026-12-11T03:00:00Z';
  }
  const available = Object.values(previous).flat();
  const observedShows = new Map([[previous.koreanDramas[3].id, previous.koreanDramas[3]]]);
  const searched = new Set();
  const { helpers } = loadHelpers({ date, fetchImpl: async url => {
    const title = new URL(url).searchParams.get('tags');
    searched.add(title);
    return searchSnapshotResponse(available.find(show => show.title === title));
  } });
  const result = await helpers.fetchSearchSnapshot(previous, { observedShows, renewOnly: true });
  assert.equal(result.targetCount, 5);
  assert.equal(result.shows.size, 5);
  assert.deepEqual([...searched].sort(), [previous.koreanDramas[1], previous.koreanDramas[4],
    previous.chineseVariety[1], previous.chineseVariety[3], previous.chineseVariety[4]].map(show => show.title).sort());
});

test('TMDB variety discovery rejects derivative compilations and does not count TMDB genre names as light evidence', () => {
  const { helpers } = loadHelpers();
  const accept = helpers.TMDB_VARIETY_DISCOVERY.accept;
  const base = { title: '新综艺', mediaType: '综艺', regional: '大陆', year: 2026, contentType: '脱口秀·喜剧', description: '', score: 0, playCount: 0 };
  assert.equal(accept({ ...base, title: 'sketch合集·纯享版' }), false);
  assert.equal(accept(base), false, 'genre names generated from TMDB categories are not evidence of a light show');
  assert.equal(accept({ ...base, description: '爆笑游戏真人秀' }), true);
  assert.equal(accept({ ...base, tmdbRating: 7.5 }), true);
});

test('re-indexing a known older drama does not make its lifetime plays look like today’s velocity', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const { helpers } = loadHelpers();
  const old = { year: 2025, isSerial: true, playCount: 50000, publishTime: '2026-11-30T10:00:00Z',
    firstSeenAt: '2026-11-29T12:00:00Z' };
  const metrics = helpers.calculateYfspHotness(old, now);
  assert.equal(metrics.releaseDateSource, 'year');
  assert.ok(metrics.playsPerDay < 200);
  assert.equal(helpers.kdramaAiringBonus(old, now), helpers.kdramaAiringBonus({ isSerial: true }, now));
  const confirmed = { ...old, broadcast: { premiereDate: '2025-11-30' } };
  assert.equal(helpers.calculateYfspHotness(confirmed, now).releaseDateSource, 'publishTime');
  assert.equal(helpers.kdramaAiringBonus({ ...old, year: 2026, broadcast: { premiereDate: '2026-12-20' } }, now), 8);
});

test('official localized season aliases resolve exact season and allow reusing its poster', async t => {
  for (const [title, name, premiere] of [
    ['旗安84的奇趣民宿第2季', "Kian's Bizarre B&B", '2026-09-22'],
    ['黑白厨师：料理阶级战争第2季', 'Culinary Class Wars', '2025-12-16'],
  ]) await t.test(title, async () => {
    const requests = [];
    const show = { id: 'verified-season-test', title, year: 2026, mediaType: '综艺', regional: '韩国', coverImg: 'https://static.kubb.tv/poster.jpg' };
    const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
      const target = new URL(url); requests.push(target);
      if (target.pathname === '/3/search/tv') {
        assert.equal(target.searchParams.get('query'), name);
        assert.equal(target.searchParams.get('language'), 'en-US');
        assert.equal(target.searchParams.get('first_air_date_year'), null);
        return response({ total_pages: 1, results: [{ id: 8123, name, origin_country: ['KR'], first_air_date: '2024-10-01' }] });
      }
      if (target.pathname === '/3/tv/8123/season/2') return response({ id: 5501, name: 'Season 2',
        season_number: 2, air_date: premiere, poster_path: '/s2.jpg' });
      if (target.pathname === '/3/tv/8123/external_ids') return response({});
      throw new Error(`unexpected URL: ${url}`);
    } });
    await helpers.enrichCoversFromTMDB([show]);
    assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/s2.jpg');
    assert.equal(show.tmdbUrl, 'https://www.themoviedb.org/tv/8123/season/2');
    const cache = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
    assert.ok(helpers.isReusableTMDBCoverCache(cache, show));
    assert.equal(requests.filter(url => url.pathname.includes('/search/')).length, 1);
    assert.ok(!helpers.isReusableTMDBCoverCache(cache, { ...show, regional: '台湾' }));
  });
});

test('verified series aliases reject ambiguous or mismatched identities and season data', async t => {
  const name = 'Culinary Class Wars';
  const match = { id: 8123, name, origin_country: ['KR'], first_air_date: '2024-10-01' };
  for (const [label, changes, expectedDetail] of [
    ['multiple matches', { results: [match, { ...match, id: 8124 }] }, false],
    ['unseen results page', { total_pages: 2 }, false],
    ['wrong country', { results: [{ ...match, origin_country: ['CN'] }] }, false],
    ['wrong media', { results: [{ ...match, media_type: 'movie' }] }, false],
    ['first season', { season_number: 1 }, true],
    ['wrong premiere year', { air_date: '2026-10-01' }, true],
  ]) await t.test(label, async () => {
    const detail = [];
    const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
      const target = new URL(url);
      if (target.pathname === '/3/search/tv') {
        return target.searchParams.get('query') === name ? response({ total_pages: 1, results: [match], ...changes }) :
          response({ total_pages: 0, results: [] });
      }
      if (target.pathname === '/3/tv/8123/season/2') {
        detail.push(target);
        return response({ id: 5501, name: 'Season 2', season_number: 2, air_date: '2025-12-16', poster_path: '/s2.jpg', ...changes });
      }
      throw new Error(`unexpected URL: ${url}`);
    } });
    const result = await helpers.searchTMDBImage({ title: '黑白厨师：料理阶级战争第2季', year: 2026, mediaType: '综艺', regional: '韩国' });
    assert.equal(result?.url, undefined);
    assert.equal(detail.length > 0, expectedDetail);
  });
});

test('independent airing evidence verifies a Korean seed through its original title without searches', async () => {
  const show = { id: 'different-source-id', seedId: 'seed-kitchen', title: '菜鸟炊事兵', year: 2026, mediaType: '电视剧', regional: '韩国' };
  const item = { seedId: show.seedId, title: show.title, year: 2026, tmdbId: 295509, aliases: ['취사병 전설이 되다'] };
  const requests = [];
  const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, koreanEvidence: { titles: { kitchen: item }, charts: [] },
    fetchImpl: async url => {
      const target = new URL(url); requests.push(target.pathname);
      if (target.pathname === '/3/tv/295509') return response({ id: 295509, name: '未收录的新译名',
        original_name: '취사병 전설이 되다', first_air_date: '2026-05-11', origin_country: ['KR'], poster_path: '/kitchen.jpg' });
      if (target.pathname === '/3/tv/295509/external_ids') return response({});
      throw new Error(`unexpected URL: ${url}`);
    } });
  const result = await helpers.searchTMDBImage(show);
  assert.equal(result?.query, 'verified:295509');
  assert.equal(result?.matchedTitle, '취사병 전설이 되다');
  assert.deepEqual(requests, ['/3/tv/295509', '/3/tv/295509/external_ids']);
  assert.ok(helpers.isReusableTMDBCoverCache({ ...result, title: show.title,
    year: show.year, regional: show.regional, mediaType: show.mediaType, source: 'tmdb', version: 16 }, show));
  assert.ok(!helpers.isReusableTMDBCoverCache({ ...result, title: show.title,
    year: show.year, regional: show.regional, mediaType: show.mediaType, source: 'tmdb', version: 16 }, { ...show, seedId: 'wrong' }));
});

test('first TMDB match upgrades a real low-res default poster from the same gallery', async () => {
  const show = { id: 'native-poster', title: '测试剧优先高清海报', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/fallback.gif' };
  let galleries = 0;
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    const path = new URL(url).pathname;
    if (path === '/3/search/tv') return response({ results: [{ id: 810001, name: show.title, first_air_date: '2026-01-01',
      origin_country: ['KR'], poster_path: '/low.jpg' }] });
    if (path === '/3/tv/810001/external_ids') return response({ id: 810001 });
    if (path === '/3/tv/810001/images') {
      galleries++;
      return response({ id: 810001, posters: [
        { file_path: '/low.jpg', width: 500, height: 750, iso_639_1: 'zh' },
        { file_path: '/hd.jpg', width: 1400, height: 2100, iso_639_1: 'ko' },
      ] });
    }
    throw Error('unexpected lookup ' + path);
  } });
  await helpers.enrichCoversFromTMDB([show], { auditPosters: true });
  const entry = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.equal(galleries, 1);
  assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/hd.jpg');
  assert.equal(show.coverQuality, 'hd');
  assert.equal(entry.posterInspection.width, 1400);
  assert.equal(entry.posterInspection.url, show.coverImg);
  assert.equal(show.yfspCoverImg, 'https://static.yfsp.tv/fallback.gif');
});

test('scheduled cover maintenance revisits only due verified caches and does not re-search identities', async () => {
  const base = { title: '定时补海报测试剧', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/fallback.gif', id: 'refresh-poster' };
  const existing = {
    title: base.title, matchedTitle: base.title, year: base.year, regional: base.regional, mediaType: base.mediaType,
    tmdbId: 810002, tmdbUrl: 'https://www.themoviedb.org/tv/810002', version: 16, source: 'tmdb',
    url: 'https://image.tmdb.org/t/p/original/old.jpg',
    externalMetadataState: 'complete', externalMetadataCheckedAt: '2026-09-29T00:00:00Z',
  };
  const run = async (entry, date, withHD) => {
    const paths = [];
    const { helpers, files } = loadHelpers({ date, env: { TMDB_TOKEN: 'test' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [base.id]: entry }) },
      fetchImpl: async url => {
        const path = new URL(url).pathname; paths.push(path);
        const posters = [{ file_path: '/old.jpg', width: 576, height: 865 }];
        if (withHD) posters.push({ file_path: '/new.jpg', width: 1400, height: 2100 });
        return response({ id: 810002, posters });
      },
    });
    const show = { ...base };
    await helpers.enrichCoversFromTMDB([show], { auditPosters: true });
    const saved = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[base.id];
    return { show, saved, paths };
  };
  const old = await run(existing, '2026-09-30T00:00:00Z', false);
  assert.equal(old.show.coverQuality, 'low');
  assert.equal(old.show.coverImg, existing.url);
  assert.deepEqual(old.paths, ['/3/tv/810002/images']);
  const notDue = await run(old.saved, '2026-10-01T00:00:00Z', true);
  assert.equal(notDue.show.coverQuality, 'low');
  assert.deepEqual(notDue.paths, []);
  const upgraded = await run(old.saved, '2026-10-03T00:00:00Z', true);
  assert.equal(upgraded.show.coverQuality, 'hd');
  assert.match(upgraded.show.coverImg, /new\.jpg$/);
  assert.deepEqual(upgraded.paths, ['/3/tv/810002/images']);
});

test('cover audit replaces an omitted original only when the exact CDN path returns 404 or 410', async t => {
  for (const status of [200, 301, 403, 404, 405, 410, 429, 503, 'timeout']) await t.test(String(status), async () => {
    const show = { id: 'public-poster', category: 'korean_drama', title: '可复查海报测试韩剧', year: 2026, mediaType: '电视剧', regional: '韩国' };
    const url = 'https://image.tmdb.org/t/p/original/omitted.jpg';
    const entry = {
      title: show.title, matchedTitle: show.title, year: 2026, regional: '韩国', mediaType: '电视剧', source: 'tmdb', version: 16,
      url, tmdbId: 1875, tmdbUrl: 'https://www.themoviedb.org/tv/1875', externalMetadataState: 'complete',
      externalMetadataCheckedAt: '2026-09-29T00:00:00Z',
      posterInspection: { version: 1, url, width: 500, height: 750, nextAt: Date.parse('2026-09-29T00:00:00Z') },
    };
    const calls = [];
    const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' },
      initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [show.id]: entry }) },
      fetchImpl: async (requestUrl, options) => {
        calls.push([requestUrl, options]);
        if (requestUrl === 'https://api.themoviedb.org/3/tv/1875/images') return response({
          id: 1875, posters: [{ file_path: '/replacement.jpg', width: 1400, height: 2100 }],
        });
        assert.equal(requestUrl, url);
        assert.equal(options.method, 'HEAD');
        assert.equal(options.redirect, 'error');
        assert.equal(options.headers, undefined);
        if (status === 'timeout') throw new Error('timeout');
        return response({}, { status });
      },
    });
    await helpers.enrichCoversFromTMDB([show], { auditPosters: true });
    const recovered = [404, 410].includes(status);
    assert.deepEqual(calls.map(([requestUrl]) => requestUrl), ['https://api.themoviedb.org/3/tv/1875/images', url]);
    assert.equal(show.coverImg, recovered ? 'https://image.tmdb.org/t/p/original/replacement.jpg' : url);
    assert.equal(show.coverQuality, recovered ? 'hd' : 'low');
    const saved = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
    assert.equal(saved.posterInspection.url, show.coverImg);
    assert.equal(saved.posterInspection.failures, status === 200 || recovered ? undefined : 1);
  });
});

test('unpublished shows hydrate cached data without spending TMDB matching, metadata, gallery, or probe bandwidth', async () => {
  const uncached = { id: 'private-uncached', title: '月下远洋航船', category: 'other_drama', mediaType: '电影',
    year: 2026, regional: '美国', coverImg: 'https://static.kubb.tv/retained.jpg' };
  const cached = { ...uncached, id: 'private-cached', title: '太空谜题纪录专题' };
  const url = 'https://image.tmdb.org/t/p/original/offline.jpg';
  const entry = { title: cached.title, matchedTitle: cached.title, year: 2026, regional: '美国', mediaType: '电影',
    source: 'tmdb', version: 16, url, tmdbId: 1876, tmdbUrl: 'https://www.themoviedb.org/movie/1876',
    externalMetadataState: 'unknown', externalMetadataCheckedAt: '2026-08-01T00:00:00Z' };
  const calls = [];
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify({ [cached.id]: entry }) },
    fetchImpl: async (requestUrl) => { calls.push(requestUrl); throw new Error('unexpected network call'); },
  });
  await helpers.enrichCoversFromTMDB([uncached, cached], { auditPosters: true });
  assert.deepEqual(calls, []);
  assert.equal(uncached.coverImg, 'https://static.kubb.tv/retained.jpg');
  assert.equal(cached.coverImg, url);
  assert.equal(JSON.parse(files.get(join(dataDir, 'image_cache.json')))[uncached.id], undefined);
});

test('missing-original HEAD probes are globally capped and deferred originals keep their measured quality', async () => {
  const originals = new Map();
  const shows = Array.from({ length: 9 }, (_, i) => ({
    id: `poster-quota-${i}`, category: 'variety', title: `独立海报预算测试节目 ${i} 分组`, regional: '大陆', mediaType: '综艺', year: 2026,
  }));
  const cache = Object.fromEntries(shows.map((show, i) => {
    const id = 18000 + i;
    const url = `https://image.tmdb.org/t/p/original/older-${i}.jpg`;
    originals.set(show.id, url);
    return [show.id, { title: show.title, matchedTitle: show.title, mediaType: '综艺', year: 2026, regional: '大陆', source: 'tmdb',
      version: 16, url, tmdbId: id, tmdbUrl: `https://www.themoviedb.org/tv/${id}`,
      externalMetadataState: 'complete', externalMetadataCheckedAt: '2026-09-29T00:00:00Z',
      posterInspection: { version: 1, url, width: 1400, height: 2100, nextAt: Date.parse('2026-09-29T00:00:00Z') },
    }];
  }));
  const probes = [];
  const { helpers, files } = loadHelpers({ env: { TMDB_TOKEN: 'test' },
    initialFiles: { [join(dataDir, 'image_cache.json')]: JSON.stringify(cache) },
    fetchImpl: async (url, options) => {
      if (options.method === 'HEAD') { probes.push(url); return response({}, { status: 410 }); }
      const id = Number(new URL(url).pathname.split('/')[3]);
      return response({ id, posters: [{ file_path: `/new-${id}.jpg`, width: 1600, height: 2400 }] });
    },
  });
  await helpers.enrichCoversFromTMDB(shows, { auditPosters: true });
  assert.equal(probes.length, 8);
  const pending = shows.filter(show => show.coverImg === originals.get(show.id));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].coverQuality, 'hd');
  const saved = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[pending[0].id];
  assert.equal(saved.posterInspection.nextAt, Date.parse('2026-09-30T15:00:00Z'));
});

test('verified second-season cover retries a cached miss and uses only measured native-HD season artwork', async () => {
  const evidence = JSON.parse(readFileSync(join(root, 'data/korean-drama-evidence.json'), 'utf8'));
  const id = 'signal-test';
  const show = { id, title: '第二个信号', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.gif' };
  const path = join(dataDir, 'image_cache.json');
  const requests = [];
  const seasonPath = '/3/tv/64840/season/2';
  let includeHd = true;
  const { helpers, files } = loadHelpers({ date: '2026-12-09T04:00:00Z', koreanEvidence: evidence,
    env: { TMDB_TOKEN: 'test' }, initialFiles: { [path]: JSON.stringify({
      [id]: { title: show.title, year: 2026, mediaType: show.mediaType, regional: show.regional,
        version: 16, negativeLookupVersion: 2, notFound: true, cachedAt: '2026-12-09T03:00:00Z' }
    }) }, fetchImpl: async url => {
      const { pathname } = new URL(url);
      requests.push(pathname);
      if (pathname === seasonPath) return response({ id: 5900, season_number: 2, air_date: '2026-12-07', poster_path: '/low.jpg' });
      if (pathname === seasonPath + '/images') return response({ id: 5900, posters: [
        { file_path: '/low.jpg', width: 500, height: 750 },
        ...(includeHd ? [{ file_path: '/hd.jpg', width: 2000, height: 3000 }] : []),
      ] });
      throw new Error('must not search or use the series poster');
    } });
  const lookupShow = { ...show };
  await helpers.enrichCoversFromTMDB([lookupShow], { auditPosters: true });
  assert.deepEqual(requests, [seasonPath, seasonPath + '/images']);
  assert.match(lookupShow.coverImg, /\/original\/hd\.jpg$/u);
  assert.equal(lookupShow.coverQuality, 'hd');
  assert.equal(lookupShow.tmdbSeasonNumber, 2);
  const stored = JSON.parse(files.get(path))[id];
  assert.equal(helpers.isReusableTMDBCoverCache(stored, show), true);
  assert.equal(helpers.isReusableTMDBCoverCache({ ...stored, tmdbUrl: 'https://www.themoviedb.org/tv/64840' }, show), false);
  includeHd = false;
  assert.equal((await helpers.searchTMDBImage(show)).lookupState, 'not_found');
});

// ── 原“源码文本检查”改写成的行为测试 ──
// 这些规则以前靠正则匹配 scrape.mjs 源码来守护；改成直接检查行为，代码重构不会误报，改坏行为一定会报。

test('a season cover cache is reusable only when its matched title, stored season and season page all agree', () => {
  const { helpers } = loadHelpers();
  const show = { id: 'season-guard', title: '财阀X刑警第2季', year: 2026, mediaType: '电视剧' };
  assert.equal(helpers.isReusableTMDBCoverCache(seasonCache(), show), true);
  for (const altered of [
    { matchedTitle: '财阀X刑警第3季' },
    { tmdbSeasonNumber: 3 },
    { tmdbUrl: 'https://www.themoviedb.org/tv/220074/season/3' },
  ]) assert.equal(helpers.isReusableTMDBCoverCache(seasonCache(altered), show), false, JSON.stringify(altered));
});

test('status refresh searches only ongoing published shows and leaves completed ones alone', async () => {
  const searched = [];
  const { helpers } = loadHelpers({ fetchImpl: async url => {
    const title = new URL(url).searchParams.get('tags');
    searched.push(title);
    return response({ data: { info: [{ result: [{
      contxt: title === '连载刷新测试剧' ? 'ongoing-key' : 'complete-key', title, atypeName: '电视剧', regional: '韩国',
      postTime: '2026-09-01', lastName: '更新到06', hot: 1000, imgPath: 'https://static.yfsp.tv/poster.jpg',
    }] }] } });
  } });
  const shows = [
    { id: 'ongoing', title: '连载刷新测试剧', year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama',
      isComplete: false, isSerial: true, yfspUrl: 'https://www.kubb.tv/play/ongoing-key' },
    { id: 'complete', title: '完结不刷新测试剧', year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama',
      isComplete: true, isSerial: false, yfspUrl: 'https://www.kubb.tv/play/complete-key' },
  ];
  await helpers.enrichMissingYfspLinks(shows);
  assert.ok(searched.includes('连载刷新测试剧'), 'an ongoing show refreshes its episode status');
  assert.ok(!searched.includes('完结不刷新测试剧'), 'a completed show is not searched again');
});

test('source rows without media IDs get distinct title-based IDs that stay stable between runs', () => {
  const { helpers } = loadHelpers();
  const row = title => ({ title, mediaType: '综艺', regional: '大陆', postTime: '2026-09-01', imgPath: 'https://static.yfsp.tv/a.jpg' });
  const first = helpers.normalizeItem(row('无编号节目甲'));
  const again = helpers.normalizeItem(row('无编号节目甲'));
  const other = helpers.normalizeItem(row('无编号节目乙'));
  assert.match(first.id, /^disc_var_/u);
  assert.equal(first.id, again.id, 'the same row keeps its ID across runs');
  assert.notEqual(first.id, other.id, 'different rows never collapse into one card key');
});

test('without a TMDB token no TMDB request is made', async () => {
  let requests = 0;
  const { helpers } = loadHelpers({ env: {}, fetchImpl: async () => { requests++; return response({ results: [] }); } });
  await helpers.searchTMDBImage({ id: 'no-token', title: '无令牌测试剧', year: 2026, mediaType: '电视剧', regional: '韩国' });
  await helpers.enrichCoversFromTMDB([{ id: 'no-token', title: '无令牌测试剧', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.yfsp.tv/poster.jpg' }]);
  assert.equal(requests, 0);
});

test('a full run publishes each drama once and drops hard-excluded content even when restored from the last snapshot', async () => {
  const card = (id, title, extra = {}) => ({
    id, title, year: 2026, mediaType: '电视剧', regional: '韩国', score: 8, playCount: 100000,
    isSerial: true, isComplete: false, scrapedAt: '2026-10-21T00:00:00Z', publishTime: '2026-09-01', updateStatus: '更新到03',
    description: '一部轻松的爱情喜剧，讲述两位主角在职场相遇后的温暖故事。', descriptionSource: 'tmdb', contentType: '爱情·喜剧',
    coverImg: 'https://image.tmdb.org/t/p/original/retained.jpg',
    yfspUrl: `https://www.yfsp.tv/play/${id}`, primaryUrl: `https://www.yfsp.tv/play/${id}`, ...extra,
  });
  const previous = {
    lastUpdated: '2026-10-21T00:00:00Z', stats: { totalScraped: 30 },
    koreanDramas: [
      card('dup-a', '重复卡片测试剧'), card('dup-b', '重复卡片测试剧', { playCount: 90000 }),
      card('same-entity-a', '同一主体测试剧', { tmdbUrl: 'https://www.themoviedb.org/tv/777001' }),
      card('same-entity-b', '同一主体测试剧来源译名', { tmdbUrl: 'https://www.themoviedb.org/tv/777001', playCount: 90000 }),
      card('horror', '恐怖排除测试剧', { contentType: '恐怖·惊悚', description: '恐怖惊悚的血腥故事。' }),
      card('keep', '正常保留测试剧'),
    ],
    chineseVariety: [], otherDramas: [],
  };
  const { helpers, files } = loadHelpers({
    date: '2026-10-29T00:00:00.000Z',
    initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify(previous) },
    fetchImpl: async () => response(null, { status: 403 }),
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  const titles = published.koreanDramas.map(show => show.title);
  assert.equal(titles.filter(title => title === '重复卡片测试剧').length, 1, 'duplicate cards collapse into one');
  assert.equal(published.koreanDramas.filter(show => show.tmdbUrl === 'https://www.themoviedb.org/tv/777001').length, 1,
    'cards that resolve to the same external entity collapse into one');
  assert.ok(!titles.includes('恐怖排除测试剧'), 'hard-excluded content never reaches the published list');
  assert.ok(titles.includes('正常保留测试剧'));
});

// ── 续作标题首次抓取就按原系列的第 N 季取 TMDB 海报 ──

test('sequel titles name the original series and the season they continue', async () => {
  const { sequelSeasonOf } = await import('./scrape-titles.mjs');
  assert.deepEqual(sequelSeasonOf('第二个信号'), { seriesTitle: '信号', seasonNumber: 2 });
  assert.deepEqual(sequelSeasonOf('第3个信号'), { seriesTitle: '信号', seasonNumber: 3 });
  assert.deepEqual(sequelSeasonOf('信号：第二部'), { seriesTitle: '信号', seasonNumber: 2 });
  assert.deepEqual(sequelSeasonOf('Signal Part 2'), { seriesTitle: 'Signal', seasonNumber: 2 });
  for (const title of ['第一个信号', '第二个', '信号第2季', '杀人者的购物中心2', '我的第二个春天', '第二部']) {
    assert.equal(sequelSeasonOf(title), null, title);
  }
});

function sequelFixture({ seasonStatus = 200, seasonAirDate = '2026-12-07', standalone = null } = {}) {
  const requests = [];
  const fetchImpl = async url => {
    const target = new URL(url);
    requests.push(target.pathname + (target.searchParams.get('query') ? `?${target.searchParams.get('query')}` : ''));
    if (target.pathname === '/3/search/tv' && target.searchParams.get('query') === '回声') {
      return response({ page: 1, total_pages: 1, results: [
        { id: 7001, name: '回声', original_name: '에코', origin_country: ['KR'], first_air_date: '2016-01-22', poster_path: '/series.jpg' },
      ] });
    }
    if (target.pathname === '/3/search/tv' && standalone && target.searchParams.get('query') === standalone.name) {
      return response({ page: 1, total_pages: 1, results: [standalone] });
    }
    if (target.pathname === '/3/search/tv') return response({ page: 1, total_pages: 0, results: [] });
    if (target.pathname === '/3/tv/7001/season/2') {
      return seasonStatus === 200 ? response({ id: 8802, name: '第 2 季', season_number: 2, air_date: seasonAirDate, poster_path: '/echo-2.jpg' })
        : response({}, { status: seasonStatus });
    }
    if (target.pathname === '/3/tv/7001/season/2/images') {
      return response({ id: 8802, posters: [{ file_path: '/echo-2.jpg', width: 2000, height: 3000 }] });
    }
    if (target.pathname.endsWith('/external_ids')) return response({});
    throw new Error(`unexpected URL: ${url}`);
  };
  return { requests, fetchImpl };
}

function sequelShow(title = '第二个回声') {
  return { id: 'sequel-test', title, year: 2026, mediaType: '电视剧', regional: '韩国', category: 'korean_drama',
    coverImg: 'https://static.kubb.tv/upload/video/sequel.gif' };
}

test('a sequel title gets its own season poster from TMDB the first time it is scraped', async () => {
  const { requests, fetchImpl } = sequelFixture();
  const show = sequelShow();
  const { helpers, files } = loadHelpers({ date: '2026-12-09T12:00:00Z', env: { TMDB_TOKEN: 'test' }, fetchImpl });
  await helpers.enrichCoversFromTMDB([show]);
  assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/echo-2.jpg', 'the season poster, not the series poster');
  assert.equal(show.tmdbUrl, 'https://www.themoviedb.org/tv/7001/season/2');
  assert.equal(show.tmdbSeasonNumber, 2);
  assert.ok(requests.includes('/3/search/tv?回声'));
  const cache = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.equal(helpers.isReusableTMDBCoverCache(cache, show), true, 'the next run reuses it without searching again');
  const seriesPoster = { ...cache, url: 'https://image.tmdb.org/t/p/original/series.jpg', tmdbUrl: 'https://www.themoviedb.org/tv/7001',
    matchedTitle: '回声', tmdbSeasonNumber: undefined };
  assert.ok(!helpers.isReusableTMDBCoverCache(seriesPoster, show), 'the series poster never stands in for the sequel');
  assert.ok(!helpers.isReusableTMDBCoverCache({ ...cache, tmdbSeasonNumber: 3, tmdbUrl: 'https://www.themoviedb.org/tv/7001/season/3' }, show));
  // The synopsis comes from the same season, not from the first season's series page.
  requests.length = 0;
  Object.assign(show, { description: '', descriptionSource: 'ai' });
  await helpers.enrichDescriptions([show]);
  assert.ok(requests.includes('/3/tv/7001/season/2'), JSON.stringify(requests));
  assert.ok(!requests.includes('/3/tv/7001'), 'never the series synopsis');
});

test('a sequel whose season is not on TMDB yet keeps the source cover and never uses the series poster', async t => {
  for (const [label, options] of [['season missing', { seasonStatus: 404 }], ['season from another year', { seasonAirDate: '2019-05-01' }],
    ['season without a date', { seasonAirDate: '' }]]) await t.test(label, async () => {
    const { fetchImpl } = sequelFixture(options);
    const show = sequelShow();
    const { helpers, files } = loadHelpers({ date: '2026-12-09T12:00:00Z', env: { TMDB_TOKEN: 'test' }, fetchImpl });
    await helpers.enrichCoversFromTMDB([show]);
    assert.equal(show.coverImg, 'https://static.kubb.tv/upload/video/sequel.gif');
    assert.equal(JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id].notFound, true);
  });
});

test('a standalone show named like a sequel prioritizes its own TMDB entry even without a source year', async () => {
  const standalone = { id: 9100, name: '第二个回声', original_name: '두번째 에코', origin_country: ['KR'], first_air_date: '2026-11-02', poster_path: '/own.jpg' };
  for (const year of [2026, 0]) {
    const { requests, fetchImpl } = sequelFixture({ standalone });
    const show = { ...sequelShow(), year };
    const { helpers, files } = loadHelpers({ date: '2026-12-09T12:00:00Z', env: { TMDB_TOKEN: 'test' }, fetchImpl });
    await helpers.enrichCoversFromTMDB([show]);
    assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original/own.jpg');
    assert.equal(show.tmdbUrl, 'https://www.themoviedb.org/tv/9100');
    assert.ok(!requests.includes('/3/tv/7001/season/2'), 'the exact independent title takes priority even if the inferred season exists');
    const cache = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
    assert.equal(helpers.isReusableTMDBCoverCache(cache, show), true);
  }
});

test('an undated sequel-like title does not pick between independent namesakes', async () => {
  const candidate = { id: 9100, name: '第二个回声', origin_country: ['KR'], first_air_date: '2026-11-02', poster_path: '/own.jpg' };
  const { helpers } = loadHelpers({ env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    assert.equal(new URL(url).pathname, '/3/search/tv');
    return response({ total_pages: 1, results: [candidate, { ...candidate, id: 9200, first_air_date: '2024-11-02' }] });
  } });
  const result = await helpers.searchTMDBImage({ ...sequelShow(), year: 0 });
  assert.equal(result.lookupState, 'not_found');
});

test('the poster quality check of a sequel looks at its season gallery', async () => {
  const { requests, fetchImpl } = sequelFixture();
  const show = sequelShow();
  const { helpers } = loadHelpers({ date: '2026-12-09T12:00:00Z', env: { TMDB_TOKEN: 'test' }, fetchImpl });
  await helpers.enrichCoversFromTMDB([show], { auditPosters: true });
  assert.ok(requests.includes('/3/tv/7001/season/2/images'), JSON.stringify(requests));
  assert.ok(!requests.includes('/3/tv/7001/images'));
  assert.equal(show.coverQuality, 'hd');
});

test('a sequel season never takes the original series synopsis from Wikipedia', async () => {
  const { requests, fetchImpl } = sequelFixture();
  const show = sequelShow();
  const wiki = [];
  const { helpers } = loadHelpers({ date: '2026-12-09T12:00:00Z', env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    if (new URL(url).hostname.endsWith('wikipedia.org')) {
      wiki.push(url);
      return response({ type: 'standard', extract: '第一季的剧情简介，讲述两位刑警通过无线电跨越时空联手侦破悬案，这一段文字足够长，用来确认它不会被写进续作的简介里。' });
    }
    return fetchImpl(url);
  } });
  await helpers.enrichCoversFromTMDB([show]);
  assert.equal(show.tmdbSeasonNumber, 2);
  Object.assign(show, { description: '短简介', descriptionSource: 'yfsp', wikipediaUrl: 'https://zh.wikipedia.org/wiki/%E5%9B%9E%E5%A3%B0' });
  await helpers.enrichDescriptions([show]);
  assert.deepEqual(wiki, []);
  assert.equal(show.description, '短简介');
  assert.ok(requests.includes('/3/tv/7001/season/2'));
});

test('a verified season uses the identified season synopsis even before a cover exists', async t => {
  const evidence = JSON.parse(readFileSync(join(root, 'data/korean-drama-evidence.json'), 'utf8'));
  for (const sameDate of [true, false]) await t.test(sameDate ? 'confirmed premiere' : 'wrong premiere', async () => {
    const requests = [];
    const show = { id: 'signal-test', title: '第二个信号', year: 2026, mediaType: '电视剧', regional: '韩国',
      description: '旧系列剧情。'.repeat(20), descriptionSource: 'tmdb', wikipediaUrl: 'https://zh.wikipedia.org/wiki/Series' };
    const old = show.description;
    const { helpers } = loadHelpers({ date: '2026-12-09T04:00:00Z', koreanEvidence: evidence,
      env: { TMDB_TOKEN: 'test' },
      fetchImpl: async url => {
        requests.push(new URL(url).pathname);
        return response({ id: 525714, season_number: 2, air_date: sameDate ? '2026-12-07' : '2025-12-07', overview: '实际第二季的新案' });
      } });
    await helpers.enrichDescriptions([show]);
    assert.deepEqual(requests, ['/3/tv/64840/season/2']);
    assert.equal(show.description, sameDate ? '实际第二季的新案' : old);
    assert.equal(show.descriptionTmdbSeasonUrl, sameDate ? 'https://www.themoviedb.org/tv/64840/season/2' : undefined);
  });
});

test('a verified mainland season takes its synopsis when TMDB reports the same premiere', async () => {
  const requests = [];
  const show = { id: 'detective', title: '大侦探第9季', regional: '大陆', mediaType: '综艺', year: 2024,
    category: 'variety', description: '短简介', descriptionSource: 'yfsp', doubanId: '36613769' };
  const { helpers } = loadHelpers({ date: '2026-12-11T01:00:00Z', env: { TMDB_TOKEN: 'test' },
    fetchImpl: async url => {
      requests.push(new URL(url).pathname);
      return response({ id: 4567, season_number: 9, air_date: '2024-01-18', overview: '第九季的推理新案' });
    } });
  await helpers.enrichDescriptions([show]);
  assert.deepEqual(requests, ['/3/tv/74561/season/9']);
  assert.equal(show.description, '第九季的推理新案');
  assert.equal(show.descriptionTmdbSeasonUrl, 'https://www.themoviedb.org/tv/74561/season/9');
});

test('a verified named sequel keeps its independent Douban subject across cover cache refreshes', async () => {
  const requests = [];
  const koreanEvidence = JSON.parse(readFileSync(join(root, 'data/korean-drama-evidence.json'), 'utf8'));
  const show = { id: 'signal-test', title: '第二个信号', year: 2026, mediaType: '电视剧', regional: '韩国',
    category: 'korean_drama', coverImg: 'https://static.kubb.tv/fallback.jpg' };
  const { helpers, files } = loadHelpers({ date: '2026-12-09T04:00:00Z', koreanEvidence, env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    const path = new URL(url).pathname;
    requests.push(path);
    if (path === '/3/tv/64840/season/2') return response({ id: 525714, season_number: 2, air_date: '2026-12-07' });
    if (path === '/3/tv/64840/season/2/images') return response({ id: 525714, posters: [{ file_path: '/s2.jpg', width: 1200, height: 1800 }] });
    throw Error('unexpected series metadata lookup');
  } });
  await helpers.enrichCoversFromTMDB([show]);
  const cachePath = join(dataDir, 'image_cache.json');
  const cache = JSON.parse(files.get(cachePath));
  Object.assign(cache[show.id], { externalMetadataState: 'unknown', externalMetadataCheckedAt: '2026-10-01T00:00:00Z' });
  const original = structuredClone(show);
  for (const previous of [{}, { doubanUrl: 'https://movie.douban.com/subject/26310143/', doubanId: '26310143', doubanMatchedTitle: '信号' }]) {
    const previousShow = { ...original };
    const previousCache = structuredClone(cache);
    for (const field of ['doubanUrl', 'doubanId', 'doubanMatchedTitle', 'doubanMatchedSeasonNumber']) {
      delete previousShow[field];
      delete previousCache[show.id][field];
    }
    Object.assign(previousShow, previous);
    Object.assign(previousCache[show.id], previous);
    files.set(cachePath, JSON.stringify(previousCache));
    requests.length = 0;
    await helpers.enrichCoversFromTMDB([previousShow]);
    assert.equal(previousShow.doubanUrl, 'https://movie.douban.com/subject/34607563/');
    assert.equal(previousShow.tmdbUrl, 'https://www.themoviedb.org/tv/64840/season/2');
    assert.equal(previousShow.coverImg, 'https://image.tmdb.org/t/p/original/s2.jpg');
    assert.deepEqual(requests, []);
    assert.equal(helpers.isReusableTMDBCoverCache(JSON.parse(files.get(cachePath))[show.id], previousShow), true);
  }
});

test('a second season inferred from a common series title does not guess at ambiguous results', async t => {
  const series = { id: 7001, name: '回声', original_name: '에코', origin_country: ['KR'], first_air_date: '2016-01-22' };
  for (const [label, pages, rows] of [
    ['two eligible series', 1, [series, { ...series, id: 7200, first_air_date: '2017-10-20' }]],
    ['incomplete candidate list', 2, [series]],
    ['unverified original series date', 1, [{ ...series, first_air_date: '' }]],
  ]) await t.test(label, async () => {
    const requests = [];
    const { helpers } = loadHelpers({ date: '2026-12-09T04:00:00Z', env: { TMDB_TOKEN: 'test' },
      fetchImpl: async url => {
        const target = new URL(url);
        requests.push(target.pathname);
        if (target.pathname !== '/3/search/tv') throw new Error('must not probe an ambiguous season');
        return response(target.searchParams.get('query') === '回声'
          ? { page: 1, total_pages: pages, results: rows } : { page: 1, total_pages: 0, results: [] });
      } });
    const result = await helpers.searchTMDBImage(sequelShow());
    assert.ok(requests.length > 0);
    assert.ok(requests.every(path => path === '/3/search/tv'));
    assert.equal(result.lookupState, 'not_found');
  });
});

test('an exact domestic season mapping never treats catalog numbering as TMDB numbering', async () => {
  const show = { id: 'keep-running-2026', title: '奔跑吧第10季', mediaType: '综艺', regional: '大陆', year: 2026,
    category: 'variety', coverImg: 'https://static.kubb.tv/fallback.jpg', doubanId: '38363866' };
  const requests = [];
  const { helpers, files } = loadHelpers({ date: '2026-12-09T19:00:00Z', env: { TMDB_TOKEN: 'test' },
    fetchImpl: async url => {
      const path = new URL(url).pathname; requests.push(path);
      if (path === '/3/tv/98031/season/14') return response({ id: 40814, season_number: 14, air_date: '2026-04-24' });
      if (path === '/3/tv/98031/season/14/images') return response({ id: 40814, posters: [{ file_path: '/low.jpg', width: 960, height: 1280 }] });
      throw Error('wrong query');
    } });
  await helpers.enrichCoversFromTMDB([show]);
  assert.deepEqual(requests, ['/3/tv/98031/season/14', '/3/tv/98031/season/14/images']);
  assert.equal(show.coverImg, 'https://static.kubb.tv/fallback.jpg');
  const entry = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
  assert.equal(entry.coverEvidenceKey, 'tv-season:98031:14:2026-04-24');
  assert.equal(entry.notFound, true);
});

test('an HD poster for a verified domestic season passes final publication checks', async () => {
  const show = { id: 'keep-running-2026', title: '奔跑吧第10季', mediaType: '综艺', regional: '大陆', year: 2026,
    category: 'variety', coverImg: 'https://static.kubb.tv/fallback.jpg' };
  const { helpers } = loadHelpers({ date: '2026-12-09T19:00:00Z', env: { TMDB_TOKEN: 'test' }, fetchImpl: async url => {
    const path = new URL(url).pathname;
    if (path === '/3/tv/98031/season/14') return response({ id: 40814, season_number: 14, air_date: '2026-04-24' });
    if (path === '/3/tv/98031/season/14/images') return response({ id: 40814, posters: [{ file_path: '/hd.jpg', width: 1500, height: 2250 }] });
    throw Error('wrong query');
  } });
  await helpers.enrichCoversFromTMDB([show]);
  helpers.normalizeOutputShow(show);
  assert.equal(show.tmdbUrl, 'https://www.themoviedb.org/tv/98031/season/14');
  assert.equal(show.doubanUrl, 'https://movie.douban.com/subject/38363866/');
  for (const title of [show.title, '奔跑吧第十季', '奔跑吧10']) {
    assert.equal(helpers.isRenderableShow({ ...show, title }), true, title);
  }
  assert.equal(helpers.isRenderableShow({ ...show, tmdbUrl: 'https://www.themoviedb.org/tv/98031/season/10' }), false);
});

test('numbered and named editions of the same TMDB season retain both share IDs', () => {
  const { helpers } = loadHelpers();
  const base = { id: 'named', title: '第二个信号', tmdbUrl: 'https://www.themoviedb.org/tv/64840/season/2',
    year: 2026, mediaType: '电视剧', regional: '韩国' };
  const numbered = { ...base, id: 'numbered', title: '信号第2季', yfspUrl: 'https://www.kubb.tv/play/numbered' };
  assert.equal(helpers.sameShowIdentity(base, numbered), true);
  const result = helpers.dedupByTitle([base, numbered]);
  assert.deepEqual(Array.from(result, show => show.id), ['numbered']);
  assert.ok(numbered.legacyIds.includes('named'));
  const otherSeason = { ...base, id: 'first', tmdbUrl: 'https://www.themoviedb.org/tv/64840/season/1' };
  assert.equal(helpers.sameShowIdentity(base, otherSeason), false);
  assert.equal(helpers.dedupByTitle([base, otherSeason]).length, 2);
});

test('a measured same-season default can fill an incomplete gallery without accepting conflicts', async t => {
  const path = '/3/tv/74561/season/9';
  const poster = '/oxeRq9DWgybCRjgceLab2iqd9ID.jpg';
  for (const [label, seasonDiff, galleryDiff, accepted] of [
    ['empty gallery', {}, {}, true],
    ['default changed', { poster_path: '/different.jpg' }, {}, false],
    ['wrong premiere', { air_date: '2024-02-14' }, {}, false],
    ['wrong gallery identity', {}, { id: 77 }, false],
    ['gallery explicitly reports smaller current original', {}, { posters: [{ file_path: poster, width: 800, height: 1200 }] }, false],
  ]) await t.test(label, async () => {
    const requests = [];
    const show = { id: 'detective', title: '大侦探第9季', regional: '大陆', mediaType: '综艺', year: 2024,
      category: 'variety', coverImg: 'https://static.kubb.tv/fallback.jpg', doubanId: '36613769' };
    const { helpers, files } = loadHelpers({ date: '2026-12-09T19:00:00Z', env: { TMDB_TOKEN: 'test' },
      fetchImpl: async url => {
        const target = new URL(url).pathname; requests.push(target);
        if (target === path) return response({ id: 4567, season_number: 9, air_date: '2024-01-18', poster_path: poster, ...seasonDiff });
        if (target === path + '/images') return response({ id: 4567, posters: [], ...galleryDiff });
        throw Error('wrong query');
      } });
    await helpers.enrichCoversFromTMDB([show], { auditPosters: true });
    assert.ok(requests.length && requests.every(x => x === path || x === path + '/images'));
    if (accepted) {
      assert.equal(show.coverQuality, 'hd');
      assert.equal(show.coverImg, 'https://image.tmdb.org/t/p/original' + poster);
      const entry = JSON.parse(files.get(join(dataDir, 'image_cache.json')))[show.id];
      assert.equal(entry.posterInspection.width, 1000);
      assert.equal(entry.posterInspection.height, 1500);
      assert.equal(helpers.isReusableTMDBCoverCache(entry, show), true);
      assert.equal(helpers.isReusableTMDBCoverCache({ ...entry, tmdbSeasonNumber: 8 }, show), false);
    } else {
      assert.equal(show.coverImg, 'https://static.kubb.tv/fallback.jpg');
      assert.equal(show.coverQuality, 'fallback');
    }
  });
});

test('search genre codes never replace known genre names', () => {
  const { helpers } = loadHelpers();
  const previous = { id: 'g', title: '类型剧', mediaType: '电视剧', regional: '韩国', year: 2026, score: 8.8, cidMapper: '剧情·喜剧·爱情' };
  const observe = cidMapper => helpers.normalizeItem({ mediaKey: 'g', title: '类型剧', mediaType: '电视剧', regional: '韩国', cidMapper }, 'kubb.tv');
  assert.equal(helpers.mergePreviousShowState(observe('0,1,4,152|0,1,4,146'), previous).cidMapper, '剧情·爱情');
  assert.equal(helpers.mergePreviousShowState(observe('0,1,9,999'), previous).cidMapper, '剧情·喜剧·爱情', 'an unknown code counts as missing');
  assert.equal(helpers.scoreKDrama({ ...observe('0,1,4,133'), score: 8 }), helpers.scoreKDrama({ ...observe('喜剧'), score: 8 }));
});

test('a year placeholder does not erase the last known episode date', () => {
  const { helpers } = loadHelpers();
  const show = { id: 'p', title: '占位', publishTime: '2026-08-18T14:45:00Z' };
  helpers.applyYfspSearchFields(show, { publishTime: '2026-01-01T00:00:00' });
  assert.equal(show.publishTime, '2026-08-18T14:45:00Z');
  helpers.applyYfspSearchFields(show, { publishTime: '2026-09-01T14:45:00Z' });
  assert.equal(show.publishTime, '2026-09-01T14:45:00Z');
});

test('keyword renewal refreshes the numbers of the card it renews', async () => {
  const existing = { id: 'old-drama', title: '老韩剧', year: 2019, mediaType: '电视剧', regional: '韩国',
    score: 7, playCount: 100, lastLiveAt: '2026-08-16T04:00:00.000Z' };
  const row = { title: '老韩剧', regional: '韩国', atypeName: '电视剧', postTime: '2019-01-01T00:00:00',
    score: 7.6, hot: 2500, contxt: existing.id, lastName: '16', cidMapper: '0,1,4,133' };
  const { helpers } = loadHelpers({ fetchImpl: async () => response({ data: { info: [{ result: [row] }] } }) });
  await helpers.discoverNewKDramas(new Map(), new Map([[existing.id, existing]]));
  assert.equal(existing.lastLiveAt, '2026-09-30T04:00:00.000Z');
  assert.deepEqual([existing.score, existing.playCount, existing.cidMapper], [7.6, 2500, '喜剧']);
});

test('variety keywords are capped and a poorly rated show cannot outrank a well rated one on synopsis alone', () => {
  const { helpers } = loadHelpers();
  const wordy = { title: '老喜剧', mediaType: '综艺', year: 2018, score: 6.1, descriptionSource: 'yfsp', contentType: '真人秀',
    description: '搞笑喜剧幽默欢乐爆笑脱口秀相声小品游戏旅行生活美食户外露营做饭轻松下饭田园农场搭档治愈温馨' };
  const plain = { title: '好综艺', mediaType: '综艺', year: 2026, score: 9.2, descriptionSource: 'yfsp', contentType: '真人秀', description: '几位朋友一起完成挑战。' };
  assert.ok(helpers.scoreVariety(plain) > helpers.scoreVariety(wordy));
  assert.equal(helpers.scoreVariety(wordy), helpers.scoreVariety({ ...wordy, description: wordy.description + '竞技音乐舞台' }));
});

test('a serial with no new episode for a month loses the ongoing bonus', () => {
  const { helpers } = loadHelpers();
  const base = { title: '连载', mediaType: '电视剧', regional: '韩国', year: 2026, score: 8, isSerial: true, updateStatus: '更新到12', lastLiveAt: '2026-09-29T10:00:00Z' };
  assert.equal(helpers.kdramaAiringBonus({ ...base, publishTime: '2026-06-01T10:00:00Z' }), 0);
  assert.ok(helpers.kdramaAiringBonus({ ...base, publishTime: '2026-09-28T10:00:00Z', firstPublishTime: '2026-06-01T10:00:00Z' }) > 0);
});

test('a show first seen before its first recorded upload is not scored below one known only by year', () => {
  const { helpers } = loadHelpers();
  const known = { year: 2026, playCount: 6000000, publishTime: '2026-09-20T10:00:00Z', firstSeenAt: '2026-08-20T10:00:00Z' };
  const yearOnly = { year: 2026, playCount: 6000000, publishTime: '2026-01-01T00:00:00' };
  assert.ok(helpers.calculateYfspHotness(known).hotnessScore >= helpers.calculateYfspHotness(yearOnly).hotnessScore);
});

test('re-scoring an unchanged input averages with the previous score instead of jumping', () => {
  const { helpers, setNow } = loadHelpers();
  setNow('2026-11-19T00:00:00Z');
  const show = { id: 'blend', title: '平均', year: 2026, contentType: '爱情', aiScore: 90,
    aiScoreVersion: helpers.AI_SCORE_CACHE_VERSION, aiScoredAt: '2026-10-22T00:00:00Z' };
  show.aiScoreInputHash = helpers.aiScoreInputHash(show);
  assert.equal(helpers.blendAIScore(show, { score: 40, inputHash: show.aiScoreInputHash }), 65);
  assert.equal(helpers.blendAIScore(show, { score: 40, inputHash: 'changed' }), 40);
  assert.equal(helpers.blendAIScore({ ...show, aiScoredAt: '2026-10-01T00:00:00Z' }, { score: 40, inputHash: show.aiScoreInputHash }), 40);
});

test('a charting Korean drama missing from the catalogue is looked up at the source under its Chinese title', async () => {
  const card = { id: 'keep', title: '正常保留测试剧', year: 2026, mediaType: '电视剧', regional: '韩国', score: 8, playCount: 100000,
    isSerial: true, isComplete: false, scrapedAt: '2026-12-15T00:00:00Z', publishTime: '2026-09-01', updateStatus: '更新到03',
    description: '一部轻松的爱情喜剧，讲述两位主角在职场相遇后的温暖故事。', descriptionSource: 'tmdb', contentType: '爱情·喜剧',
    coverImg: 'https://image.tmdb.org/t/p/original/retained.jpg', tmdbUrl: 'https://www.themoviedb.org/tv/901',
    yfspUrl: 'https://www.kubb.tv/play/keep', primaryUrl: 'https://www.kubb.tv/play/keep' };
  const rows = title => Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, season: 1, title: i ? `Foreign ${i}` : title }));
  const weekEnd = '2026-12-13';
  const searched = [];
  const hit = (title, contxt) => ({ title, contxt, atypeName: '电视剧', regional: '韩国', lang: '韩语', postTime: '2026-12-05T00:00:00',
    imgPath: 'https://static.kubb.tv/upload/video/a.jpg', lastName: '更新到03' });
  const { helpers, files } = loadHelpers({
    date: '2026-12-16T04:00:00.000Z', env: { TMDB_TOKEN: 'test' },
    initialFiles: { [join(dataDir, 'shows.json')]: JSON.stringify({ lastUpdated: card.scrapedAt, stats: { totalScraped: 30 },
      koreanDramas: [card], chineseVariety: [], otherDramas: [] }) },
    refreshKoreanDramaSignals: async () => ({ airings: [], netflix: { weekEnd, rows: rows('Foreign 0') },
      netflixCountries: { KR: { weekEnd, rows: rows('Chart Drama') } } }),
    fetchImpl: async url => {
      const target = new URL(url);
      if (target.pathname.endsWith('/briefsearch')) {
        const title = target.searchParams.get('tags');
        searched.push(title);
        const result = title === card.title ? [{ ...hit(title, 'keep'), postTime: '2026-09-01T00:00:00' }] : title === '上榜新剧' ? [hit(title, 'charted')] : [];
        return response({ data: { info: [{ result }] } });
      }
      if (target.pathname === '/3/search/tv') return response({ page: 1, total_pages: 1, results: target.searchParams.get('query') ===
        'Chart Drama' ? [{ id: 555, name: 'Official Name', original_name: '새 드라마', original_language: 'ko',
          origin_country: ['KR'], first_air_date: '2026-12-05' }] : [] });
      if (target.pathname === '/3/tv/555/alternative_titles') return response({ id: 555, results: [{ iso_3166_1: 'US', title: 'Chart Drama' }] });
      if (target.pathname === '/3/tv/555' && target.searchParams.get('language') === 'zh-CN') {
        return response({ id: 555, name: '上榜新剧', original_name: '새 드라마', first_air_date: '2026-12-05' });
      }
      return response(null, { status: 403 });
    },
  });
  await helpers.main();
  const published = JSON.parse(files.get(join(dataDir, 'shows.json')));
  assert.deepEqual(published.koreanSignals.netflixCountries.KR.rows[0].tmdbIds, [555]);
  assert.ok(searched.includes('上榜新剧'), JSON.stringify(searched));
  assert.ok(published.koreanSignals.discoveryAttempts['tmdb:555:1']);
  // 找到片源只是候选：没有配置 AI 时照常暂缓收录。
  assert.deepEqual(published.koreanDramas.map(show => show.title), [card.title]);
});
