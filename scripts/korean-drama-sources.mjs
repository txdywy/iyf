import { readFileSync } from 'node:fs';

// 爱壹帆站点域名按优先级尝试：kubb.tv 是 2026 年 11 月起的网页版新域名；yfsp.tv 已无法解析，iyf.tv 拒绝 Runner。
// 各域名沿用同一套子域约定：api.（首页接口）、rankv21.（搜索）、www.（播放页）、static.（图片）。
export const YFSP_SITE_DOMAINS = Object.freeze(['kubb.tv', 'yfsp.tv', 'iyf.tv']);

export function yfspDomainOfHost(hostname = '') {
  const host = String(hostname).toLowerCase();
  return YFSP_SITE_DOMAINS.find(domain => host === domain || host.endsWith(`.${domain}`)) || '';
}

// 已知站点任一域名下的播放页（www.<域名>/play/<ID>）；返回 ID，非播放页返回空。
export function yfspPlayKey(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.hostname !== `www.${yfspDomainOfHost(parsed.hostname)}`) return '';
    const match = parsed.pathname.match(/^\/play\/([^/?#]+)\/?$/u);
    return match ? decodeURIComponent(match[1]) : '';
  } catch {
    return '';
  }
}

const DAY = 86_400_000;
const KOREA_OFFSET = 9 * 60 * 60 * 1000;
const MAX_AIRINGS = 80;
// 前端只接受每部剧 1–4 条榜单依据。
const MAX_HOT_EVIDENCE = 4;
const MAX_PLAYS = 120;
const MAX_RESPONSE_BYTES = 2_000_000;
const NETFLIX_TSV = 'https://www.netflix.com/tudum/top10/data/all-weeks-global.tsv';
// Netflix 官方的各国家/地区周榜，解压后几十 MB，只在换周时流式读一遍，挑出下面几个地区。
const NETFLIX_COUNTRY_TSV = 'https://www.netflix.com/tudum/top10/data/all-weeks-countries.tsv';
const MAX_COUNTRY_TSV_BYTES = 150_000_000;
const COUNTRY_TSV_TIMEOUT_MS = 60_000;
const NETFLIX_COUNTRIES = Object.freeze({
  KR: { source: 'netflix-kr', path: 'south-korea' },
  TW: { source: 'netflix-tw', path: 'taiwan' },
  HK: { source: 'netflix-hk', path: 'hong-kong' },
});
const EVIDENCE_FILE = new URL('../data/korean-drama-evidence.json', import.meta.url);
const STATUS = new Set(['airing', 'ended', 'upcoming', 'unknown']);
const CHARTS = Object.freeze({
  fundex: { label: 'FUNdex 话题榜', host: 'racoi.s3.ap-northeast-2.amazonaws.com', group: 'fundex' },
  'netflix-kr': { label: 'Netflix 韩国榜', host: 'www.netflix.com', group: 'netflix' },
  'netflix-tw': { label: 'Netflix 台湾榜', host: 'www.netflix.com', group: 'netflix' },
  'netflix-hk': { label: 'Netflix 香港榜', host: 'www.netflix.com', group: 'netflix' },
  'netflix-global': { label: 'Netflix 全球非英语榜', host: 'www.netflix.com', group: 'netflix' },
  tving: { label: 'TVING 综合榜', host: 'cjnews.cj.net', group: 'tving' },
});

const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 200) => typeof value === 'string' && value.trim() && value.length <= max &&
  value.isWellFormed() && !/[\u0000-\u001f\u007f]/u.test(value);
const positiveInt = value => Number.isSafeInteger(value) && value > 0;
const episodeNumber = value => positiveInt(value) && value <= 999;
const rankNumber = value => positiveInt(value) && value <= 10;
const keyOf = value => typeof value === 'string'
  ? value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, '') : '';
const namesOf = item => [item?.title, ...(Array.isArray(item?.aliases) ? item.aliases : [])].map(keyOf).filter(Boolean);

function dateKey(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function validDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
    Number.isFinite(Date.parse(value)) && dateKey(Date.parse(value)) === value;
}

function safeHttps(value, host) {
  if (!text(value, 1800) || /["<>]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (!host || url.hostname === host);
  } catch { return false; }
}

function validBroadcast(value) {
  return record(value) && STATUS.has(value.status) && validDay(value.checkedOn) && safeHttps(value.sourceUrl) &&
    (value.premiereDate === undefined || validDay(value.premiereDate)) &&
    (value.airedEpisodes === undefined || episodeNumber(value.airedEpisodes)) &&
    (value.totalEpisodes === undefined || episodeNumber(value.totalEpisodes)) &&
    !(value.airedEpisodes > value.totalEpisodes) &&
    (value.status !== 'ended' || value.airedEpisodes === value.totalEpisodes);
}

export function projectKoreanBroadcast(value) {
  if (!validBroadcast(value)) return null;
  return Object.fromEntries(['premiereDate', 'status', 'airedEpisodes', 'totalEpisodes', 'checkedOn', 'sourceUrl']
    .filter(field => Object.hasOwn(value, field)).map(field => [field, value[field]]));
}

export function loadKoreanDramaEvidence() {
  const data = JSON.parse(readFileSync(EVIDENCE_FILE, 'utf8'));
  if (!record(data?.titles) || !Array.isArray(data.charts)) throw new Error('Invalid Korean drama evidence file');
  for (const [id, item] of Object.entries(data.titles)) {
    if (!/^[a-z0-9-]+$/u.test(id) || !record(item) || !text(item.title) || !Number.isInteger(item.year) ||
      !Array.isArray(item.aliases) || item.aliases.length > 12 || !item.aliases.every(alias => text(alias)) ||
      (item.tmdbId !== undefined && !positiveInt(item.tmdbId)) || (item.tvmazeId !== undefined && !positiveInt(item.tvmazeId)) ||
      (item.seedId !== undefined && !text(item.seedId)) || (item.excluded !== undefined && !text(item.excluded)) ||
      (item.mediaType !== undefined && (item.mediaType !== '综艺' || !item.seasonNumber)) ||
      (item.seasonNumber !== undefined && (!positiveInt(item.seasonNumber) || item.seasonNumber < 2 ||
        item.seasonNumber > 99 || !positiveInt(item.tmdbId) || !/^\d+$/u.test(item.doubanId || '') ||
        !item.broadcast?.premiereDate?.startsWith(`${item.year}-`))) ||
      (item.broadcast !== undefined && !validBroadcast(item.broadcast)) ||
      (item.description !== undefined && !text(item.description, 1200)) ||
      (item.contentType !== undefined && !text(item.contentType)) ||
      (item.card !== undefined && (!record(item.card) || !validBroadcast(item.broadcast) ||
        !safeHttps(item.card.coverImg, 'static.tvmaze.com') || !safeHttps(item.card.primaryUrl) ||
        !text(item.card.description, 1200) || !text(item.card.contentType) ||
        (item.card.actor !== undefined && !text(item.card.actor, 500))))) {
      throw new Error(`Invalid Korean drama evidence: ${id}`);
    }
  }
  for (const chart of data.charts) {
    const ranks = record(chart?.ranks) ? Object.entries(chart.ranks) : [];
    if (!Object.hasOwn(CHARTS, chart?.source) || !validDay(chart.weekEnd) ||
      !safeHttps(chart.url, CHARTS[chart.source].host) || !ranks.length ||
      !ranks.every(([id, rank]) => Object.hasOwn(data.titles, id) && rankNumber(rank)) ||
      new Set(ranks.map(([, rank]) => rank)).size !== ranks.length) {
      throw new Error('Invalid verified Korean drama chart');
    }
  }
  return data;
}

export function isYearPlaceholder(value) {
  // 源站这个不带时区的格式曾把整年的日期填成同一天。真正的 1 月 1 日首播可由播出来源确认。
  return typeof value === 'string' && /^\d{4}-01-01T00:00:00(?:\.0+)?$/u.test(value);
}

function showSeason(show) {
  const titleSeason = /第\s*(\d+)\s*季|\bseason\s*(\d+)\b/iu.exec(show?.title || '');
  const tmdbSeason = /\/season\/(\d+)(?:[/?#]|$)/u.exec(show?.tmdbUrl || '');
  return Number(tmdbSeason?.[1] ?? show?.tmdbSeasonNumber ?? titleSeason?.[1] ?? titleSeason?.[2] ?? 1);
}

function imdbOf(show) {
  return /\/title\/(tt\d+)(?:[/?#]|$)/u.exec(show?.imdbUrl || '')?.[1];
}

function matchesSeasonReference(show, item) {
  if (!item.seasonNumber || show?.year !== item.year || show.mediaType !== (item.mediaType ?? '电视剧') ||
      show.regional !== '韩国' || !namesOf(item).includes(keyOf(show.title))) return false;
  const seriesIds = [show.tmdbId, show.tmdbSeriesId, /\/tv\/(\d+)(?:[/?#-]|$)/u.exec(show.tmdbUrl || '')?.[1]]
    .map(Number).filter(positiveInt);
  const urlSeason = /\/season\/(\d+)(?:[/?#]|$)/u.exec(show.tmdbUrl || '')?.[1];
  const explicitSeasons = [show.tmdbSeasonNumber, urlSeason].map(Number).filter(positiveInt);
  const doubanId = /\/subject\/(\d+)(?:[/?#]|$)/u.exec(show.doubanUrl || '')?.[1];
  return seriesIds.every(id => id === item.tmdbId) && explicitSeasons.every(n => n === item.seasonNumber) &&
    [show.doubanId, doubanId].filter(Boolean).every(id => String(id) === item.doubanId);
}

export function findVerifiedKoreanSeason(show, evidence) {
  const matches = Object.values(evidence.titles).filter(item => !item.excluded && matchesSeasonReference(show, item));
  return matches.length === 1 ? matches[0] : null;
}

function matchesReference(show, item) {
  if (item.seasonNumber) return matchesSeasonReference(show, item);
  if (show?.year !== item.year || showSeason(show) !== 1) return false;
  const tmdbId = Number(/\/tv\/(\d+)(?:[/?#-]|$)/u.exec(show.tmdbUrl || '')?.[1] || show.tmdbSeriesId || show.tmdbId);
  if (item.tmdbId && positiveInt(tmdbId)) return tmdbId === item.tmdbId;
  const aliases = new Set([show.title, ...(Array.isArray(show.titleAliases) ? show.titleAliases : [])].map(keyOf));
  const matchesName = namesOf(item).some(alias => aliases.has(alias));
  if (item.seedId) return matchesName && (show.seedId === item.seedId || show.id === item.seedId);
  return !!item.card && matchesName && keyOf(show.title) === keyOf(item.title);
}

function matchAiring(show, rows, item) {
  const season = item?.seasonNumber || showSeason(show);
  // An IMDb series ID alone cannot verify metadata for a curated season.
  const imdb = item?.seasonNumber ? null : imdbOf(show);
  return rows.find(row => row.season === season && (item?.tvmazeId === row.id ||
    (imdb && imdb === row.imdb && row.premiereDate?.startsWith(`${show.year}-`))));
}

function broadcastFor(item, row) {
  const verified = item?.broadcast;
  if (!row || verified?.status === 'ended' || (verified && row.airedOn <= verified.checkedOn)) return verified;
  if (verified?.airedEpisodes && row.episode < verified.airedEpisodes) return verified;
  if (verified?.totalEpisodes && row.episode > verified.totalEpisodes) return verified;
  return {
    ...(verified || {}),
    ...(row.premiereDate ? { premiereDate: verified?.premiereDate || row.premiereDate } : {}),
    // 排期证明这一集已播。只有当前仍显示 Running 且集数未达已知总数时标为连载。
    status: row.running && row.episode !== verified?.totalEpisodes ? 'airing' : 'unknown',
    airedEpisodes: row.episode, checkedOn: row.airedOn, sourceUrl: `https://www.tvmaze.com/shows/${row.id}`,
  };
}

function withHotIdentity(show, id, item) {
  if (!item.card || item.excluded) return show;
  const legacyId = `hot:${id}`;
  return {
    ...show,
    legacyIds: [...new Set([legacyId, ...(show.legacyIds || [])])].slice(0, 32),
    legacyMarkKeys: [...new Set([`id:${legacyId}`, `${item.title}|${item.year}`, ...(show.legacyMarkKeys || [])])].slice(0, 32),
  };
}

export function applyVerifiedKoreanDrama(show, evidence, signals) {
  const [id, item] = Object.entries(evidence.titles).find(([, candidate]) => matchesReference(show, candidate)) || [];
  const row = matchAiring(show, validAirings(signals?.airings), item);
  const broadcast = broadcastFor(item, row);
  if (!item && !broadcast) return show;
  return {
    ...(item ? withHotIdentity(show, id, item) : show),
    ...(item ? { titleAliases: [...new Set([item.title, ...item.aliases, ...(show.titleAliases || [])])]
      .filter(alias => alias !== show.title).slice(0, 20) } : {}),
    ...(item?.description ? { description: item.description, descriptionSource: 'verified' } : {}),
    ...(item?.contentType ? { contentType: item.contentType } : {}),
    ...(broadcast ? { broadcast } : {}),
  };
}

function validAirings(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_AIRINGS).filter(row => record(row) && positiveInt(row.id) && episodeNumber(row.season) &&
    text(row.title) && episodeNumber(row.episode) && validDay(row.airedOn) && typeof row.running === 'boolean' &&
    typeof row.horror === 'boolean' && (row.imdb === undefined || /^tt\d+$/u.test(row.imdb)) &&
    (row.premiereDate === undefined || validDay(row.premiereDate) && row.premiereDate <= row.airedOn));
}

function readAiring(entry, date, now) {
  const show = entry?.show ?? entry?._embedded?.show;
  const airstamp = typeof entry?.airstamp === 'string' ? Date.parse(entry.airstamp) : NaN;
  const country = show?.network?.country?.code || show?.webChannel?.country?.code;
  if (show?.type !== 'Scripted' || show.language !== 'Korean' || (country && country !== 'KR') ||
    !positiveInt(show.id) || !text(show.name) || !episodeNumber(entry.season) || !episodeNumber(entry.number) ||
    entry.airdate !== date || !Number.isFinite(airstamp) || airstamp > now) return null;
  const premiereDate = entry.number === 1 ? date : entry.season === 1 && validDay(show.premiered) &&
    show.premiered <= date ? show.premiered : undefined;
  const imdb = typeof show.externals?.imdb === 'string' && /^tt\d+$/u.test(show.externals.imdb) ? show.externals.imdb : undefined;
  return {
    id: show.id, season: entry.season, title: show.name, ...(imdb ? { imdb } : {}),
    episode: entry.number, airedOn: date, ...(premiereDate ? { premiereDate } : {}),
    running: show.status === 'Running', horror: Array.isArray(show.genres) && show.genres.includes('Horror'),
  };
}

function mergeAirings(previous, fresh, today) {
  const merged = new Map();
  for (const row of [...validAirings(previous), ...fresh]) {
    if (row.airedOn > today || Date.parse(today) - Date.parse(row.airedOn) > 35 * DAY) continue;
    const key = `${row.id}:${row.season}`;
    const before = merged.get(key);
    if (!before) merged.set(key, row);
    else {
      const latest = row.airedOn > before.airedOn || (row.airedOn === before.airedOn && row.episode >= before.episode) ? row : before;
      const premiereDate = [before.premiereDate, row.premiereDate].filter(Boolean).sort()[0];
      merged.set(key, { ...latest, ...(premiereDate ? { premiereDate } : {}) });
    }
  }
  return [...merged.values()].sort((a, b) => b.airedOn.localeCompare(a.airedOn) || a.id - b.id || a.season - b.season).slice(0, MAX_AIRINGS);
}

// 一条榜单可能对上几部同英文名的韩剧，由目录里的 TMDB ID 再筛到唯一一部。
const MAX_NETFLIX_TMDB_IDS = 5;
const validTmdbIds = value => value === undefined || (Array.isArray(value) && value.length <= MAX_NETFLIX_TMDB_IDS &&
  value.every(positiveInt) && new Set(value).size === value.length);

function validNetflix(value) {
  return record(value) && validDay(value.weekEnd) && Array.isArray(value.rows) && value.rows.length === 10 &&
    new Set(value.rows.map(row => row?.rank)).size === 10 && value.rows.every(row => record(row) && rankNumber(row.rank) &&
      text(row.title) && (row.season === null || episodeNumber(row.season)) && validTmdbIds(row.tmdbIds));
}

// 各地区榜单必须同属一周，且至少有韩国榜，否则整组不用。
function validNetflixCountries(value) {
  return record(value) && validNetflix(value.KR) && Object.entries(value).every(([code, chart]) =>
    Object.hasOwn(NETFLIX_COUNTRIES, code) && validNetflix(chart) && chart.weekEnd === value.KR.weekEnd);
}

const netflixRowKey = row => JSON.stringify([row.title, row.season]);

// 第一季或未标季号的行只认两年内开播的剧集，免得老韩剧借同名外国剧上榜。
const NETFLIX_FIRST_SEASON_MAX_AGE_DAYS = 730;
const NETFLIX_NEW_SERIES_MAX_AGE_DAYS = 120;
const MAX_ALTERNATIVE_TITLE_LOOKUPS = 3;
const MAX_CHART_DISCOVERIES = 4;
const UNSCRIPTED_TMDB_GENRES = new Set([10763, 10764, 10767]); // 新闻、真人秀、脱口秀
// 译名对照规则的版本；规则变了，同一周查过的行也要重查一次。
const NETFLIX_MATCHER = 3;

// 译名写法只差冠词、& 或标点时视为同名。
const looseKeyOf = value => typeof value === 'string'
  ? keyOf(value.normalize('NFKC').replace(/^\s*(?:the|an?)\s+(?=\S)/iu, '').replace(/&/gu, ' and ')) : '';

function netflixPremiereWindow(row, weekEnd) {
  return {
    earliest: row.season === 1 || row.season === null
      ? dateKey(Date.parse(weekEnd) - NETFLIX_FIRST_SEASON_MAX_AGE_DAYS * DAY) : '',
    newest: dateKey(Date.parse(weekEnd) - NETFLIX_NEW_SERIES_MAX_AGE_DAYS * DAY),
  };
}

const isTmdbSeries = result => record(result) && positiveInt(result.id) && (result.media_type === undefined || result.media_type === 'tv');
const isKoreanSeries = result => result.original_language === 'ko' ||
  (Array.isArray(result.origin_country) && result.origin_country.includes('KR'));

// onKoreanChart：同一行本周也在韩国榜上。这时同名外国剧不再让整行作废：续季认韩剧（构建时还要目录里有这一季），
// 第一季或没标季号的只认榜单周前 120 天内开播的新韩剧。
function sameNameSeries(row, data, weekEnd, normalize, onKoreanChart = false) {
  const want = normalize(row.title);
  const { earliest, newest } = netflixPremiereWindow(row, weekEnd);
  const candidates = [];
  let hasOldForeign = false;
  let ambiguous = false;
  for (const result of want ? data.results : []) {
    if (!isTmdbSeries(result) || ![result.name, result.original_name].some(name => normalize(name) === want)) continue;
    if (!validDay(result.first_air_date) || result.first_air_date > weekEnd) continue;
    if (!isKoreanSeries(result)) {
      // “Part 4”之类没标季号的行可能是老剧的新一部分，不能排除。
      if (row.season !== 1 || result.first_air_date >= earliest) ambiguous = true;
      else hasOldForeign = true;
    } else if (result.first_air_date >= earliest) candidates.push(result);
  }
  const isNew = result => result.first_air_date >= newest;
  const trusted = ambiguous && onKoreanChart ? candidates.filter(result => row.season > 1 || isNew(result))
    : ambiguous ? [] : candidates.filter(result => !hasOldForeign || isNew(result));
  if (ambiguous && !trusted.length) return { ids: [], ambiguous: true };
  const ids = trusted.map(result => result.id);
  return { ids: [...new Set(ids)].slice(0, MAX_NETFLIX_TMDB_IDS), hasOldForeign };
}

function checkTmdbResults(data) {
  if (!record(data) || !Array.isArray(data.results)) throw new Error('TMDB search returned invalid data');
}

// TMDB 英文搜索结果里，只有同名（英文名或原名完全一致）、韩国出品、榜单周前已开播的剧集算候选。
// 同名剧里若有别国剧集可能就是上榜的那部（比如日本翻拍版），这一行无法判断是哪部，整行不收；
// 只有别国同名剧都开播两年以上、而韩剧在榜单周前 120 天内刚开播时，才认定是这部新韩剧。
export function netflixTmdbCandidates(row, data, weekEnd) {
  if (data === null) return [];
  checkTmdbResults(data);
  return sameNameSeries(row, data, weekEnd, keyOf).ids;
}

// Netflix 与 TMDB 的英文译名不同时，依次放宽到只差冠词/标点的写法，再核对搜索结果里韩剧登记的其他译名。
// fetchAlternativeTitles(id) 返回 TMDB 的 alternative_titles 响应；查询失败时抛错，留到下一轮重查。
export async function findNetflixTmdbIds(row, data, weekEnd, fetchAlternativeTitles, onKoreanChart = false) {
  if (data === null) return [];
  checkTmdbResults(data);
  const exact = sameNameSeries(row, data, weekEnd, keyOf, onKoreanChart);
  if (exact.ambiguous || exact.ids.length) return exact.ids;
  const loose = sameNameSeries(row, data, weekEnd, looseKeyOf, onKoreanChart);
  if (loose.ambiguous || loose.ids.length || !fetchAlternativeTitles) return loose.ids;
  const { earliest, newest } = netflixPremiereWindow(row, weekEnd);
  const want = looseKeyOf(row.title);
  if (!want) return [];
  const idsKnownAs = async (korean, from) => {
    const ids = [...new Set(data.results.filter(result => isTmdbSeries(result) && isKoreanSeries(result) === korean &&
      validDay(result.first_air_date) && result.first_air_date <= weekEnd && result.first_air_date >= from).map(result => result.id))];
    const matched = [];
    for (const id of ids.slice(0, MAX_ALTERNATIVE_TITLE_LOOKUPS)) {
      const names = await fetchAlternativeTitles(id);
      if (names === null) continue;
      checkTmdbResults(names);
      if (names.results.some(item => looseKeyOf(item?.title) === want)) matched.push(id);
    }
    return matched;
  };
  const ids = await idsKnownAs(true, loose.hasOldForeign ? newest : earliest);
  // 近期的外国剧也登记了同一个译名时，无法判断上榜的是哪部。
  return ids.length && (await idsKnownAs(false, earliest)).length ? [] : ids;
}

// 给一期 Netflix 周榜的每一行查 TMDB 候选 ID。同一周已查过的行沿用结果，查询失败的行留到下一轮再查。
// known 在几张榜单之间共用，同一部剧只查一次。
export async function resolveNetflixTmdbIds(netflix, previous, searchTmdb,
  { limit = 10, log = console.log, label = '全球', known = new Map(), koreanChartRows = new Set(), fetchAlternativeTitles } = {}) {
  if (!validNetflix(netflix)) return netflix;
  // 候选取决于榜单周（未开播的剧不算），不同周的榜单不共用结果。
  const knownKey = row => `${netflix.weekEnd}:${netflixRowKey(row)}`;
  if (validNetflix(previous) && previous.weekEnd === netflix.weekEnd && previous.matcher === NETFLIX_MATCHER) {
    for (const row of previous.rows) {
      if (row.tmdbIds && !known.get(knownKey(row))?.length) known.set(knownKey(row), row.tmdbIds);
    }
  }
  let searched = 0;
  let failed = 0;
  const rows = [];
  for (const { tmdbIds, ...row } of netflix.rows) {
    // 韩国榜查到的韩剧优先于这张榜之前留下的空结果。
    const own = netflix.matcher === NETFLIX_MATCHER ? tmdbIds : undefined;
    const reused = own?.length ? own : known.get(knownKey(row)) ?? own;
    if (reused || searched >= limit) {
      rows.push(reused ? { ...row, tmdbIds: reused } : row);
      continue;
    }
    searched++;
    try {
      const found = await findNetflixTmdbIds(row, await searchTmdb(row.title), netflix.weekEnd, fetchAlternativeTitles,
        koreanChartRows.has(knownKey(row)));
      known.set(knownKey(row), found);
      rows.push({ ...row, tmdbIds: found });
    } catch {
      failed++;
      // 旧规则查到的候选仍然可信，这次没查成就先保留。
      rows.push(tmdbIds?.length ? { ...row, tmdbIds } : row);
    }
  }
  const result = { ...netflix, matcher: NETFLIX_MATCHER, rows };
  if (searched) {
    const matched = rows.filter(row => row.tmdbIds?.length).length;
    log(`  [韩剧独立来源] Netflix ${label} ${netflix.weekEnd} 周榜对照 TMDB：新查 ${searched} 条，失败 ${failed} 条，有韩剧候选 ${matched} 条`);
  }
  return result;
}

// 依次对照韩国、全球、台湾、香港榜；几张榜单共用查询结果。
export async function resolveNetflixCharts(signals, previous, { searchTmdb, fetchAlternativeTitles, log = console.log }) {
  const known = new Map();
  const countries = validNetflixCountries(signals?.netflixCountries) ? { ...signals.netflixCountries } : null;
  const koreanChartRows = new Set(countries?.KR.rows.map(row => `${countries.KR.weekEnd}:${netflixRowKey(row)}`));
  const resolve = (chart, before, label) => resolveNetflixTmdbIds(chart, before, searchTmdb,
    { log, label, known, koreanChartRows, fetchAlternativeTitles });
  const labels = { KR: '韩国', TW: '台湾', HK: '香港' };
  if (countries) countries.KR = await resolve(countries.KR, previous?.netflixCountries?.KR, labels.KR);
  const netflix = await resolve(signals?.netflix, previous?.netflix, '全球');
  for (const code of Object.keys(countries || {}).filter(code => code !== 'KR')) {
    countries[code] = await resolve(countries[code], previous?.netflixCountries?.[code], labels[code]);
  }
  return { ...signals, ...(netflix ? { netflix } : {}), ...(countries ? { netflixCountries: countries } : {}) };
}

function netflixCharts(signals) {
  const charts = validNetflixCountries(signals?.netflixCountries)
    ? Object.keys(NETFLIX_COUNTRIES).filter(code => signals.netflixCountries[code]).map(code => {
      const { source, path } = NETFLIX_COUNTRIES[code];
      const { weekEnd, rows } = signals.netflixCountries[code];
      return { source, weekEnd, rows, url: `https://www.netflix.com/tudum/top10/${path}/tv?week=${weekEnd}` };
    }) : [];
  if (validNetflix(signals?.netflix)) {
    const { weekEnd, rows } = signals.netflix;
    charts.push({ source: 'netflix-global', weekEnd, rows, url: `https://www.netflix.com/tudum/top10/tv-non-english?week=${weekEnd}` });
  }
  return charts;
}

// 上榜但目录里还没有的韩剧：用 TMDB 的中文名组成收录候选，之后仍按片源的名称、年份和类型核对。
// fetchSeries(id) 返回 TMDB 中文剧集详情。只看第一季，3 天内搜过的不重复查。
export async function netflixDiscoveryQueue(signals, evidence, catalog, attempts, fetchSeries, now = Date.now()) {
  const catalogIds = new Set(catalog.map(tmdbSeriesIdOf).filter(Boolean));
  const excludedItems = Object.values(evidence.titles).filter(item => item.excluded);
  const isExcluded = (id, ...names) => excludedItems.some(item => item.tmdbId === id ||
    names.some(name => keyOf(name) && namesOf(item).includes(keyOf(name))));
  const best = new Map();
  for (const { title, rank, season, tmdbIds } of netflixCharts(signals).flatMap(chart => chart.rows)) {
    if (tmdbIds?.length !== 1 || (season !== 1 && season !== null)) continue;
    const [id] = tmdbIds;
    if (catalogIds.has(id) || isExcluded(id, title) || now - (attempts[`tmdb:${id}:1`] || 0) < 3 * DAY) continue;
    best.set(id, Math.min(best.get(id) ?? 10, rank));
  }
  const queue = [];
  for (const [id] of [...best].sort((a, b) => a[1] - b[1] || a[0] - b[0]).slice(0, MAX_CHART_DISCOVERIES * 2)) {
    if (queue.length >= MAX_CHART_DISCOVERIES) break;
    const series = await fetchSeries(id).catch(() => undefined);
    // null 是 TMDB 确认没有这部剧；查询出错的下一轮再查。
    if (series === null) attempts[`tmdb:${id}:1`] = now;
    if (series?.id !== id) continue;
    const names = [series.name, series.original_name].filter(name => text(name));
    // 综艺、手工排除的剧和没有中文/韩文名的剧搜了也收不进来；记下时间，把名额让给后面的剧。
    if (!text(series.name) || !validDay(series.first_air_date) || !names.some(name => /[\p{Script=Han}\p{Script=Hangul}]/u.test(name)) ||
      isExcluded(id, ...names) || (Array.isArray(series.genres) && series.genres.some(genre => UNSCRIPTED_TMDB_GENRES.has(genre?.id)))) {
      attempts[`tmdb:${id}:1`] = now;
      continue;
    }
    queue.push({
      id: `tmdb:${id}:1`, title: series.name, titleAliases: [...new Set(names)],
      year: Number(series.first_air_date.slice(0, 4)), season: 1, premiereDate: series.first_air_date,
      sourceUrl: `https://www.themoviedb.org/tv/${id}`, state: 'pending',
    });
  }
  return queue;
}

function netflixRow(title, rank, seasonTitle) {
  const season = /\bSeason (\d+)$/iu.exec(seasonTitle || '');
  return { title, rank: Number(rank), season: season ? Number(season[1]) : /\bLimited Series$/iu.test(seasonTitle || '') ? 1 : null };
}

export function parseNetflixWeeklyTsv(body, today) {
  const [header, ...lines] = body.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  const fields = header.split('\t');
  const indices = ['week', 'category', 'weekly_rank', 'show_title', 'season_title'].map(name => fields.indexOf(name));
  if (indices.some(index => index < 0)) throw new Error('Invalid Netflix chart columns');
  let weekEnd = '';
  let rows = [];
  for (const line of lines) {
    const cells = line.split('\t');
    const [week, category, rank, title, seasonTitle] = indices.map(index => cells[index]);
    if (category !== 'TV (Non-English)' || !validDay(week) || week > today || week < weekEnd) continue;
    if (week > weekEnd) { weekEnd = week; rows = []; }
    rows.push(netflixRow(title, rank, seasonTitle));
  }
  const result = { weekEnd, rows: rows.sort((a, b) => a.rank - b.rank) };
  if (!validNetflix(result)) throw new Error('Incomplete Netflix chart');
  return result;
}

// 边下载边挑出指定一周的韩国、台湾、香港剧集榜；其他行不留在内存里。缺韩国榜视为失败，缺其他地区只少一张榜。
export async function readNetflixCountryCharts(chunks, weekEnd, maxBytes = MAX_COUNTRY_TSV_BYTES) {
  const decoder = new TextDecoder();
  const found = new Map(Object.keys(NETFLIX_COUNTRIES).map(code => [code, []]));
  let columns = null;
  let rest = '';
  let bytes = 0;
  const readLine = line => {
    if (!columns) {
      const fields = line.replace(/^\uFEFF/u, '').split('\t');
      columns = ['country_iso2', 'week', 'category', 'weekly_rank', 'show_title', 'season_title'].map(name => fields.indexOf(name));
      if (columns.some(index => index < 0)) throw new Error('Invalid Netflix country chart columns');
      return;
    }
    if (!line.includes(weekEnd)) return;
    const cells = line.split('\t');
    const [code, week, category, rank, title, seasonTitle] = columns.map(index => cells[index]);
    if (week === weekEnd && category === 'TV') found.get(code)?.push(netflixRow(title, rank, seasonTitle));
  };
  const readLines = text => {
    const lines = (rest + text).split(/\r?\n/u);
    rest = lines.pop();
    if (rest.length > 100_000) throw new Error('Invalid Netflix country chart line');
    lines.forEach(readLine);
  };
  for await (const chunk of chunks) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw new Error('Oversized Netflix country chart');
    readLines(decoder.decode(chunk, { stream: true }));
  }
  readLines(`${decoder.decode()}\n`);
  const charts = Object.fromEntries([...found].map(([code, rows]) =>
    [code, { weekEnd, rows: rows.sort((a, b) => a.rank - b.rank) }]).filter(([, chart]) => validNetflix(chart)));
  if (!validNetflixCountries(charts)) throw new Error('Incomplete Netflix country chart');
  return charts;
}

async function fetchNetflixCountryCharts(weekEnd, fetchImpl) {
  const response = await fetchImpl(NETFLIX_COUNTRY_TSV, { redirect: 'error', signal: AbortSignal.timeout(COUNTRY_TSV_TIMEOUT_MS) });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Netflix country chart HTTP ${response.status}`);
  }
  return readNetflixCountryCharts(response.body, weekEnd);
}

async function readResponse(url, fetchImpl) {
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Invalid or oversized source response');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) throw new Error('Oversized source response');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function refreshKoreanDramaSignals(previous = {}, { fetchImpl = fetch, now = Date.now(), log = console.log } = {}) {
  const today = dateKey(now + KOREA_OFFSET);
  const days = Array.from({ length: 7 }, (_, offset) => dateKey(now + KOREA_OFFSET - offset * DAY));
  const requests = days.map(date => [date, `https://api.tvmaze.com/schedule?country=KR&date=${date}`]);
  for (const date of days.slice(0, 3)) requests.push([date, `https://api.tvmaze.com/schedule/web?country=&date=${date}`]);
  const canReuseNetflix = validNetflix(previous?.netflix) && validDay(previous.netflixCheckedOn) && previous.netflixCheckedOn === today;
  const netflixRequest = canReuseNetflix ? Promise.resolve(previous.netflix) :
    readResponse(NETFLIX_TSV, fetchImpl).then(body => parseNetflixWeeklyTsv(body, today)).catch(() => null);
  const [results, netflix] = await Promise.all([
    Promise.allSettled(requests.map(async ([date, url]) => {
      const rows = JSON.parse(await readResponse(url, fetchImpl));
      if (!Array.isArray(rows)) throw new Error('Invalid TVmaze schedule');
      return rows.map(entry => readAiring(entry, date, now)).filter(Boolean);
    })),
    netflixRequest,
  ]);
  const good = results.filter(result => result.status === 'fulfilled');
  const airings = mergeAirings(previous?.airings, good.flatMap(result => result.value), today);
  const oldNetflix = validNetflix(previous?.netflix) ? previous.netflix : null;
  const oldCountries = validNetflixCountries(previous?.netflixCountries) ? previous.netflixCountries : null;
  let latestNetflix = netflix && (!oldNetflix || netflix.weekEnd >= oldNetflix.weekEnd) ? netflix : oldNetflix;
  let countries = oldCountries;
  let countriesError = '';
  const newWeek = !oldCountries || oldCountries.KR.weekEnd < latestNetflix?.weekEnd;
  // 同一周缺了某个地区时，每天最多再下载一次补上。
  const missingRegion = !newWeek && oldCountries.KR.weekEnd === latestNetflix?.weekEnd &&
    Object.keys(NETFLIX_COUNTRIES).some(code => !oldCountries[code]) && previous?.netflixCountriesCheckedOn !== today;
  if (latestNetflix && (newWeek || missingRegion)) {
    try {
      const fresh = await fetchNetflixCountryCharts(latestNetflix.weekEnd, fetchImpl);
      countries = missingRegion ? { ...oldCountries, ...fresh } : fresh;
    } catch (error) {
      countriesError = error instanceof Error ? error.message : String(error);
    }
  }
  // 几张榜单一起换周：地区榜没取到时，全球榜最多跟着多留一周，免得周榜突然只剩一两部。
  const heldBack = countriesError && newWeek && oldCountries && oldNetflix?.weekEnd === oldCountries.KR.weekEnd &&
    Date.parse(latestNetflix.weekEnd) - Date.parse(oldNetflix.weekEnd) <= 7 * DAY;
  if (heldBack) latestNetflix = oldNetflix;
  log(`  [韩剧独立来源] TVmaze ${good.length}/${requests.length} 个排期响应，已验证播出 ${airings.length} 季；Netflix ${latestNetflix?.weekEnd || '暂无周榜'}${netflix ? '' : '（本轮未取到）'}；地区榜 ${countries ? `${Object.keys(countries).join('/')} ${countries.KR.weekEnd}` : '暂无'}${countriesError ? `（本轮未取到：${countriesError.slice(0, 120)}）` : ''}`);
  return {
    airings,
    ...(latestNetflix ? { netflix: latestNetflix } : {}),
    ...(countries ? { netflixCountries: countries,
      netflixCountriesCheckedOn: newWeek && countriesError ? previous?.netflixCountriesCheckedOn : newWeek || missingRegion ? today : previous?.netflixCountriesCheckedOn } : {}),
    ...(netflix && !heldBack ? { netflixCheckedOn: today } : validDay(previous?.netflixCheckedOn) ? { netflixCheckedOn: previous.netflixCheckedOn } : {}),
  };
}

export function koreanDiscoveryQueue(signals, evidence, catalog, now = Date.now()) {
  const cutoff = dateKey(now + KOREA_OFFSET - 28 * DAY);
  const today = dateKey(now + KOREA_OFFSET);
  const candidates = new Map();
  for (const row of validAirings(signals?.airings).filter(row => row.premiereDate && row.premiereDate >= cutoff && row.premiereDate <= today)) {
    const item = Object.values(evidence.titles).find(entry => row.season === 1 && entry.tvmazeId === row.id);
    const catalogMatch = catalog.some(show => (item && matchesReference(show, item)) || matchAiring(show, [row]));
    candidates.set(`${row.id}:${row.season}`, {
      id: `tvmaze:${row.id}:${row.season}`,
      title: item?.title || row.title,
      titleAliases: [...new Set([row.title, ...(item?.aliases || [])])],
      year: Number(row.premiereDate.slice(0, 4)), season: row.season,
      premiereDate: row.premiereDate, sourceUrl: `https://www.tvmaze.com/shows/${row.id}`,
      state: row.horror || item?.excluded ? 'excluded' : catalogMatch ? 'catalog' : 'pending',
    });
  }
  for (const [id, item] of Object.entries(evidence.titles)) {
    const premiereDate = item.broadcast?.premiereDate;
    const key = item.tvmazeId ? `${item.tvmazeId}:1` : id;
    if (!item.card || !premiereDate || premiereDate < cutoff || premiereDate > today || candidates.has(key)) continue;
    candidates.set(key, { id: `verified:${id}`, title: item.title, titleAliases: item.aliases,
      year: item.year, season: 1, premiereDate, sourceUrl: item.broadcast.sourceUrl,
      state: item.excluded ? 'excluded' : catalog.some(show => matchesReference(show, item)) ? 'catalog' : 'pending' });
  }
  return [...candidates.values()].sort((a, b) => b.premiereDate.localeCompare(a.premiereDate));
}

export function koreanPlayIdentity(show) {
  return JSON.stringify([keyOf(show.title), show.year, showSeason(show)]);
}

function validSamples(value) {
  return Array.isArray(value) && value.length <= 2 && value.every(sample => record(sample) &&
    typeof sample.at === 'string' && Number.isFinite(Date.parse(sample.at)) && Number.isSafeInteger(sample.count) && sample.count >= 0);
}

export function updateKoreanPlayObservations(previous, observations, now) {
  const history = new Map(Object.entries(record(previous) ? previous : {}).filter(([id, samples]) =>
    /^[\w-]{1,100}$/u.test(id) && validSamples(samples) && samples.every(sample => Date.parse(sample.at) <= now)));
  for (const { id, identity, count, at } of observations) {
    const time = typeof at === 'string' ? Date.parse(at) : NaN;
    if (typeof id !== 'string' || !/^[\w-]{1,100}$/u.test(id) || !Number.isSafeInteger(count) || count < 0 ||
      !Number.isFinite(time) || time > now || now - time > DAY) continue;
    const samples = history.get(id) || [];
    const latest = samples.at(-1);
    if (latest && time <= Date.parse(latest.at)) continue;
    const base = latest && identity && latest.identity === identity && count >= latest.count && samples.find(sample => time - Date.parse(sample.at) <= 7 * DAY);
    history.set(id, [...(base ? [base] : []), { at, count, identity }]);
  }
  return Object.fromEntries([...history].filter(([, samples]) => samples.length && now - Date.parse(samples.at(-1).at) <= 7 * DAY)
    .sort((a, b) => Date.parse(b[1].at(-1).at) - Date.parse(a[1].at(-1).at)).slice(0, MAX_PLAYS));
}

function recentPlaysFor(show, observations, generatedAt) {
  const id = yfspPlayKey(show.yfspUrl);
  const samples = id && record(observations) ? observations[id] : null;
  if (!validSamples(samples) || samples.length !== 2) return null;
  const [start, end] = samples;
  const identity = koreanPlayIdentity(show);
  if (start.identity !== identity || end.identity !== identity) return null;
  const endTime = Date.parse(end.at);
  const hours = (endTime - Date.parse(start.at)) / 3_600_000;
  const age = Date.parse(generatedAt) - endTime;
  if (!Number.isFinite(age) || age < 0 || age > 2 * DAY || hours < 12 || hours > 168 || end.count < start.count) return null;
  return { count: end.count - start.count, from: start.at, to: end.at, perDay: (end.count - start.count) * 24 / hours };
}

function tmdbSeriesIdOf(show) {
  const fromUrl = /\/tv\/(\d+)(?:[/?#-]|$)/u.exec(show?.tmdbUrl || '')?.[1];
  return [show?.tmdbSeriesId, fromUrl, show?.tmdbId].map(Number).find(positiveInt);
}

// 季号已知时只认同一季；Netflix 没写季号时，只认唯一一部、且是第一季的目录剧。
function netflixCatalogMatch(row, catalog) {
  if (!row.tmdbIds?.length) return null;
  const candidates = catalog.filter(show => show?.regional === '韩国' && show.mediaType === '电视剧' &&
    row.tmdbIds.includes(tmdbSeriesIdOf(show)) && (row.season === null || showSeason(show) === row.season));
  if (candidates.length !== 1 || (row.season === null && showSeason(candidates[0]) !== 1)) return null;
  return candidates[0];
}

export function buildKoreanHotList(catalog, evidence, signals, generatedAt) {
  const titleEntries = Object.entries(evidence.titles);
  const chartKey = chart => `${chart.source}:${chart.weekEnd}`;
  const charts = new Map(evidence.charts.map(chart => [chartKey(chart), chart]));
  // 没有人工核实条目的目录剧，凭 TMDB ID 对上 Netflix 周榜。
  const catalogRanks = [];
  const globalRows = new Set(validNetflix(signals?.netflix)
    ? signals.netflix.rows.map(row => `${signals.netflix.weekEnd}:${netflixRowKey(row)}`) : []);
  for (const { source, weekEnd, rows, url } of netflixCharts(signals)) {
    const ranks = {};
    const showRanks = new Map();
    for (const row of rows) {
      // 地区榜混有英语剧，片名相同还要 TMDB 查到韩剧，或同周也在全球非英语榜上才算；
      // 查到的 ID 与核实条目（条目没写时用目录卡片的）不符时一律不凭片名认。
      const nameCounts = item => {
        if (!namesOf(item).includes(keyOf(row.title))) return false;
        if (!row.tmdbIds?.length) return globalRows.has(`${weekEnd}:${netflixRowKey(row)}`);
        const cards = item.tmdbId ? [] : catalog.filter(show => matchesReference(show, item));
        const tmdbId = item.tmdbId || (cards.length === 1 && tmdbSeriesIdOf(cards[0]));
        return !tmdbId || row.tmdbIds.includes(tmdbId);
      };
      const matches = row.season === 1 ? titleEntries.filter(([, item]) => nameCounts(item)) : [];
      if (matches.length === 1) {
        const [id, item] = matches[0];
        if (item.broadcast?.premiereDate && item.broadcast.premiereDate > weekEnd) continue;
        ranks[id] = Math.min(ranks[id] ?? 10, row.rank);
        continue;
      }
      if (matches.length) continue;
      const show = netflixCatalogMatch(row, catalog);
      if (!show) continue;
      const verified = titleEntries.filter(([, item]) => matchesReference(show, item));
      if (verified.some(([, item]) => item.excluded)) continue;
      if (verified.length === 1) {
        ranks[verified[0][0]] = Math.min(ranks[verified[0][0]] ?? 10, row.rank);
      } else if (!verified.length) {
        showRanks.set(show, Math.min(showRanks.get(show) ?? 10, row.rank));
      }
    }
    // 接受完整的最新一期，即使该周没有可核实韩剧。
    const chart = { source, weekEnd, ranks, url };
    charts.set(chartKey(chart), chart);
    for (const [show, rank] of showRanks) catalogRanks.push({ show, chart, rank });
  }
  const rows = [];
  for (const [id, item] of titleEntries) {
    if (item.excluded) continue;
    const matches = catalog.filter(show => matchesReference(show, item));
    const show = matches.length === 1 ? withHotIdentity(matches[0], id, item) : item.card && {
      ...item.card, id: `hot:${id}`, title: item.title, titleAliases: item.aliases,
      year: item.year, mediaType: '电视剧', regional: '韩国', lang: '韩语', primaryUrlSource: 'official',
      broadcast: broadcastFor(item, validAirings(signals?.airings).find(row => row.id === item.tvmazeId && row.season === 1)),
    };
    if (!show) continue;
    const evidenceRows = [...charts.values()].filter(chart => Object.hasOwn(chart.ranks, id)).map(chart => ({
      source: CHARTS[chart.source].label, group: CHARTS[chart.source].group, weekEnd: chart.weekEnd, url: chart.url, rank: chart.ranks[id],
    }));
    if (evidenceRows.length) rows.push({ show, evidence: evidenceRows });
  }
  for (const { show, chart, rank } of catalogRanks) {
    const entry = { source: CHARTS[chart.source].label, group: CHARTS[chart.source].group, weekEnd: chart.weekEnd, url: chart.url, rank };
    const existing = rows.find(row => row.show.id === show.id);
    if (existing) existing.evidence.push(entry);
    else rows.push({ show, evidence: [entry] });
  }
  const weekEnd = [...charts.values()].map(chart => chart.weekEnd).sort().at(-1);
  if (!weekEnd) return null;
  const ranked = rows.map(({ show, evidence: entries }) => {
    const current = entries.filter(entry => entry.weekEnd === weekEnd).sort((a, b) => a.rank - b.rank || a.source.localeCompare(b.source, 'en'));
    if (!current.length) return null;
    return { show, current, rank: current[0].rank, sources: new Set(current.map(entry => entry.group)).size,
      recent: recentPlaysFor(show, signals?.plays, generatedAt) };
  }).filter(Boolean).sort((a, b) => a.rank - b.rank || b.sources - a.sources || b.current.length - a.current.length ||
    (b.recent?.perDay ?? 0) - (a.recent?.perDay ?? 0) || a.show.id.localeCompare(b.show.id, 'en'));
  return {
    weekEnd, weekStart: dateKey(Date.parse(weekEnd) - 6 * DAY),
    shows: ranked.slice(0, 24).map(({ show, current, recent }) => ({ ...show,
      hotEvidence: current.slice(0, MAX_HOT_EVIDENCE).map(({ source, url, rank }) => ({ source, url, rank })),
      ...(recent ? { recentPlays: { count: recent.count, from: recent.from, to: recent.to } } : {}),
    })),
  };
}
