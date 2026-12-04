#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const warnings = [];
const MAX_PUBLIC_CATEGORY_SHOWS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const REQUIRE_FRESH_DATA = process.env.IYF_REQUIRE_FRESH_DATA === '1';
// GitHub Actions 注解让降级在绿色运行中也能被看到。
const annotate = process.env.GITHUB_ACTIONS === 'true';
const PUBLIC_CATEGORIES = new Set(['koreanDramas', 'chineseVariety']);
const BOOLEAN_FIELDS = ['isComplete', 'isSerial', 'isClassic', 'isAutoDiscovered', 'isNew', 'tmdbCoverPending'];
const TEXT_FIELDS = [
  'mediaType', 'regional', 'lang', 'aiReason', 'contentType', 'actor',
  'description', 'descriptionSource', 'publishTime', 'firstPublishTime', 'firstSeenAt', 'scrapedAt',
  'lastLiveAt', 'updateMsg', 'updateStatus', 'primaryUrlSource', 'coverSource',
];
const URL_FIELDS = ['coverImg', 'yfspCoverImg', 'primaryUrl', 'url', 'yfspUrl', 'tmdbUrl', 'doubanUrl', 'wikipediaUrl', 'imdbUrl'];
const ALLOWED_HOSTS = new Set([
  'image.tmdb.org', 'www.themoviedb.org', 'movie.douban.com', 'www.imdb.com',
  'www.yfsp.tv', 'static.yfsp.tv', 'rankv21.yfsp.tv',
  'www.kubb.tv', 'static.kubb.tv', 'rankv21.kubb.tv',
  'www.iyf.tv', 'static.iyf.tv', 'rankv21.iyf.tv',
  'zh.wikipedia.org', 'en.wikipedia.org', 'ko.wikipedia.org',
]);
// 已确认不应发布的独立卡片（例如没有独立季的《黑暗荣耀》第 2 季）。规则放在提交前校验，
// 而不是让单元测试依赖已提交数据的内容。
const RETIRED_TITLES = new Set(['黑暗荣耀第2季']);
// 已确认的错配外链：例如《BTS综艺年代记》曾因别名误连到《奔跑吧，防弹！》(Run BTS!) 的豆瓣条目。
// 卡片可以因保留期到期而下线，但只要仍发布就不能带回这些链接。
const FORBIDDEN_LINKS = new Map([
  ['BTS综艺年代记', new Set(['https://movie.douban.com/subject/26954787/'])],
]);
const FORBIDDEN_LINK_FIELDS = ['doubanUrl', 'primaryUrl', 'url'];
// 私有的 AI 运行状态由抓取器写出，公开载荷不投影；缺失时兼容旧快照。
const AI_STOP_REASONS = new Set(['', 'quota', 'auth', 'credit', 'failures', 'budget']);

function readJSON(path) {
  try {
    return JSON.parse(readFileSync(join(root, path), 'utf8'));
  } catch (error) {
    errors.push(`${path}: invalid JSON (${error.message})`);
    return null;
  }
}

function validateUrl(value, label) {
  if (value == null) return;
  if (typeof value !== 'string') {
    errors.push(`${label}: must be a string or null`);
    return;
  }
  const text = value.trim();
  if (!text) return;
  // 不让 URL 解析器静默删除内嵌控制字符或编码属性逃逸字符；合法路径中的单引号可保留。
  if (/["<>\u0000-\u001F\u007F]/u.test(text)) {
    errors.push(`${label}: unsafe URL`);
    return;
  }
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || !ALLOWED_HOSTS.has(url.hostname)) {
      errors.push(`${label}: unsafe URL`);
    }
  } catch {
    errors.push(`${label}: malformed URL`);
  }
}

function isTMDBOriginalCover(value) {
  try {
    const url = new URL(value || '');
    return url.protocol === 'https:' &&
      url.hostname === 'image.tmdb.org' &&
      /^\/t\/p\/original\//u.test(url.pathname);
  } catch {
    return false;
  }
}

function seasonNumberFromTitle(title = '') {
  const text = typeof title === 'string' ? title.trim() : '';
  const numerals = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const chinese = text.match(/第\s*([一二三四五六七八九十\d]+)\s*季\s*$/u);
  if (chinese) {
    const value = chinese[1];
    if (/^\d+$/u.test(value)) return Number(value);
    if (value === '十') return 10;
    if (value.startsWith('十')) return 10 + (numerals[value.slice(1)] || 0);
    if (value.endsWith('十')) return (numerals[value.slice(0, -1)] || 1) * 10;
    if (value.includes('十')) {
      const [tens, ones] = value.split('十');
      return (numerals[tens] || 1) * 10 + (numerals[ones] || 0);
    }
    return numerals[value] || 0;
  }
  const latin = text.match(/(?:Season|S)\s*(\d{1,2})\s*$/iu);
  if (latin) return Number(latin[1]);
  const bare = text.match(/[\p{Script=Han}）)\]】》]\s*([1-9]\d?)$/u);
  return bare ? Number(bare[1]) : 0;
}

function tmdbSeasonNumber(value) {
  const match = typeof value === 'string' && value.trim().match(/^https?:\/\/(?:www\.)?themoviedb\.org\/tv\/\d+\/season\/(\d+)(?:[/?#]|$)/iu);
  return match ? Number(match[1]) : 0;
}

function validateAiRunStatus(status) {
  if (status === undefined) return;
  const label = 'data/shows.json.aiRunStatus';
  if (!status || typeof status !== 'object' || Array.isArray(status)) {
    errors.push(`${label}: must be an object`);
    return;
  }
  if (typeof status.stopReason !== 'string') errors.push(`${label}.stopReason: must be a string`);
  // 新增的停止原因不应阻塞发布，只提示同步更新校验与健康检查。
  else if (!AI_STOP_REASONS.has(status.stopReason)) warnings.push(`${label}.stopReason: unknown value ${JSON.stringify(status.stopReason.slice(0, 40))}`);
  for (const field of ['requested', 'scored']) {
    if (!Number.isInteger(status[field]) || status[field] < 0) errors.push(`${label}.${field}: must be a non-negative integer`);
  }
  // due/missed 是后加的覆盖率计数，旧快照可以没有；出现时必须是非负整数且 missed 不超过 due。
  for (const field of ['due', 'missed']) {
    if (status[field] !== undefined && (!Number.isInteger(status[field]) || status[field] < 0)) {
      errors.push(`${label}.${field}: must be a non-negative integer when present`);
    }
  }
  if (Number.isInteger(status.due) && Number.isInteger(status.missed) && status.missed > status.due) {
    errors.push(`${label}.missed: must not exceed due`);
  }
}

function validateShows(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    errors.push('data/shows.json: root must be an object');
    return;
  }
  const seenIds = new Set();
  for (const category of ['koreanDramas', 'chineseVariety', 'otherDramas']) {
    const shows = data[category];
    if (!Array.isArray(shows)) {
      errors.push(`data/shows.json: ${category} must be an array`);
      continue;
    }
    if (PUBLIC_CATEGORIES.has(category) && shows.length > MAX_PUBLIC_CATEGORY_SHOWS) {
      errors.push(`data/shows.json: ${category} must contain at most ${MAX_PUBLIC_CATEGORY_SHOWS} shows`);
    }
    for (const [index, show] of shows.entries()) {
      const label = `${category}[${index}]`;
      if (!show || typeof show !== 'object' || Array.isArray(show)) {
        errors.push(`${label}: must be an object`);
        continue;
      }
      if (typeof show.id !== 'string' || !show.id.trim()) errors.push(`${label}: missing id`);
      for (const field of ['publicId', 'seedId']) {
        const value = show[field];
        if (value != null && (typeof value !== 'string' || !value.trim() || value.length > 200)) errors.push(`${label}.${field}: invalid identity`);
      }
      for (const field of ['legacyIds', 'legacyMarkKeys']) {
        const value = show[field];
        if (value != null && (!Array.isArray(value) || value.length > 32 ||
          value.some(key => typeof key !== 'string' || !key.trim() || key.length > 220))) errors.push(`${label}.${field}: invalid identity aliases`);
      }
      if (typeof show.title !== 'string' || !show.title.trim() || show.title.length > 200) errors.push(`${label}: invalid title`);
      for (const field of TEXT_FIELDS) {
        if (show[field] != null && typeof show[field] !== 'string') {
          errors.push(`${label}.${field}: must be a string or null`);
        }
      }
      if (show.titleAliases != null && (!Array.isArray(show.titleAliases) || show.titleAliases.some(value => typeof value !== 'string'))) {
        errors.push(`${label}.titleAliases: must be an array of strings or null`);
      }
      if (RETIRED_TITLES.has(show.title) || (Array.isArray(show.titleAliases) && show.titleAliases.some(alias => RETIRED_TITLES.has(alias)))) {
        errors.push(`${label}: retired card must not be published`);
      }
      const forbiddenLinks = FORBIDDEN_LINKS.get(show.title);
      for (const field of forbiddenLinks ? FORBIDDEN_LINK_FIELDS : []) {
        if (typeof show[field] === 'string' && forbiddenLinks.has(show[field].trim())) {
          errors.push(`${label}.${field}: known mismatched link must not be published`);
        }
      }
      const identity = show.id;
      if (seenIds.has(identity)) errors.push(`${label}: duplicate id ${show.id}`);
      seenIds.add(identity);
      if (typeof show.coverImg !== 'string' || !show.coverImg.trim() || typeof show.primaryUrl !== 'string' || !show.primaryUrl.trim()) {
        errors.push(`${label}: missing renderable cover/link`);
      }
      if (show.coverQuality != null && (!['hd', 'low', 'unknown', 'fallback'].includes(show.coverQuality) ||
          (show.coverQuality === 'fallback') === isTMDBOriginalCover(show.coverImg))) {
        errors.push(`${label}.coverQuality: invalid status for the selected cover`);
      }
      if (category === 'koreanDramas' && !isTMDBOriginalCover(show.coverImg)) {
        if (show.coverSource === 'yfsp' && show.tmdbCoverPending === true) {
          warnings.push(`${label}: using a YFSP fallback cover while waiting for a TMDB original`);
        } else {
          errors.push(`${label}: Korean drama fallback cover must be marked as pending TMDB upgrade`);
        }
      }
      for (const field of BOOLEAN_FIELDS) {
        if (Object.hasOwn(show, field) && typeof show[field] !== 'boolean') {
          errors.push(`${label}.${field}: must be boolean`);
        }
      }
      for (const field of URL_FIELDS) validateUrl(show[field], `${label}.${field}`);
      const expectedSeason = seasonNumberFromTitle(show.title);
      if (expectedSeason && show.tmdbUrl && tmdbSeasonNumber(show.tmdbUrl) !== expectedSeason) {
        errors.push(`${label}.tmdbUrl: season-specific title must link to its TMDB season page`);
      }
      for (const field of ['score', 'playCount', 'recommendScore', 'year']) {
        if (!Number.isFinite(show[field])) errors.push(`${label}.${field}: must be finite`);
      }
      if (show.score < 0 || show.score > 10) errors.push(`${label}.score: must be from 0 to 10`);
      if (show.tmdbRating != null && (!Number.isFinite(show.tmdbRating) || show.tmdbRating <= 0 || show.tmdbRating > 10)) {
        errors.push(`${label}.tmdbRating: must be above 0 and at most 10`);
      }
      if (show.aiScore != null && (!Number.isFinite(show.aiScore) || show.aiScore < 0 || show.aiScore > 100)) errors.push(`${label}.aiScore: must be from 0 to 100`);
      // YFSP 搜索结果有时没有可验证的发布日期，0 表示“年份未知”，不能让这类推荐在校验阶段被误杀。
      if (!Number.isInteger(show.year) || (show.year !== 0 && (show.year < 1900 || show.year > new Date().getFullYear() + 1))) {
        errors.push(`${label}.year: outside supported range`);
      }
      if (show.playCount < 0 || show.playCount > 1e12) errors.push(`${label}.playCount: outside supported range`);
      if (show.recommendScore < 0 || show.recommendScore > 1000) errors.push(`${label}.recommendScore: outside supported range`);
      for (const field of ['currentEpisode', 'totalEpisodes']) {
        const value = show[field] ?? 0;
        if (!Number.isInteger(value) || value < 0 || value > 999) errors.push(`${label}.${field}: must be an integer from 0 to 999`);
      }
      if (typeof show.updateStatus === 'string' && /集全|全集|(?<!未)完结|收官/u.test(show.updateStatus) && show.isComplete !== true) {
        errors.push(`${label}: completion status contradicts isComplete`);
      }
      if (show.isComplete === true && show.isSerial === true) {
        errors.push(`${label}: isComplete and isSerial cannot both be true`);
      }
    }
    const expected = data.stats?.[category];
    if (PUBLIC_CATEGORIES.has(category) && !Number.isFinite(expected)) errors.push(`stats.${category}: must be a finite count`);
    else if (Number.isFinite(expected) && expected !== shows.length) errors.push(`stats.${category}: expected ${shows.length}, got ${expected}`);
  }
  for (const field of ['generatedAt', 'sourceStatus', 'sourceKind']) {
    if (data[field] != null && typeof data[field] !== 'string') errors.push(`data/shows.json.${field}: must be a string or null`);
  }
  validateAiRunStatus(data.aiRunStatus);
  if (typeof data.sourceStatus === 'string' && data.sourceStatus !== 'healthy') {
    warnings.push(`data/shows.json: core source status is ${data.sourceStatus}; recommendations keep the previous snapshot time`);
  }
  const updated = typeof data.lastUpdated === 'string' ? Date.parse(data.lastUpdated) : NaN;
  const age = Date.now() - updated;
  if (!Number.isFinite(updated)) errors.push('data/shows.json: invalid lastUpdated');
  // 来源降级时 lastUpdated 保持上次健康快照时间；线上无论如何都会继续提供该快照，
  // 因此过旧只警告，不能阻塞代码修复或缓存进度的发布。
  else if (age > 7 * DAY_MS) warnings.push('data/shows.json: recommendation data is older than 7 days');
  else if (age > 2 * DAY_MS) warnings.push('data/shows.json: recommendation data is older than 48 hours');
  else if (-age > DAY_MS) errors.push('data/shows.json: lastUpdated is unexpectedly in the future');
  if (REQUIRE_FRESH_DATA) {
    // 抓取任务必须确认本次运行确实写出了数据，避免把未更新的旧文件当作新结果发布。
    const generated = typeof data.generatedAt === 'string' ? Date.parse(data.generatedAt) : NaN;
    const startedAt = Date.parse(process.env.IYF_SCRAPE_STARTED_AT || '');
    const now = Date.now();
    if (!Number.isFinite(generated) || generated > now ||
      (Number.isFinite(startedAt) ? generated < startedAt : now - generated > DAY_MS)) {
      errors.push('data/shows.json: generatedAt was not refreshed by this scrape run');
    }
  }
}

function validateObjectFile(path) {
  const data = readJSON(path);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    errors.push(`${path}: root must be an object`);
    return null;
  }
  return data;
}

// data/history.json 由 scrape.mjs 的 saveHistory() 写出：以 UTC 日期为键，最多保留 30 天，
// 每天一条 { timestamp, koreanDramasCount, chineseVarietyCount, topKoreanDramas[≤5], topVariety[≤5] }。
const HISTORY_MAX_DAYS = 30;
const HISTORY_TOP_LIMIT = 5;

function validateHistory(path) {
  const history = validateObjectFile(path);
  if (!history) return;
  const days = Object.keys(history);
  if (days.length > HISTORY_MAX_DAYS) errors.push(`${path}: must keep at most ${HISTORY_MAX_DAYS} days`);
  for (const day of days) {
    const label = `${path}[${JSON.stringify(day.slice(0, 20))}]`;
    const dayTime = Date.parse(`${day}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || !Number.isFinite(dayTime) || new Date(dayTime).toISOString().slice(0, 10) !== day) {
      errors.push(`${label}: key must be a YYYY-MM-DD date`);
    }
    const entry = history[day];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${label}: must be an object`);
      continue;
    }
    if (typeof entry.timestamp !== 'string' || !Number.isFinite(Date.parse(entry.timestamp))) {
      errors.push(`${label}.timestamp: must be a valid timestamp`);
    }
    for (const field of ['koreanDramasCount', 'chineseVarietyCount']) {
      if (!Number.isInteger(entry[field]) || entry[field] < 0) errors.push(`${label}.${field}: must be a non-negative integer`);
    }
    for (const field of ['topKoreanDramas', 'topVariety']) {
      const titles = entry[field];
      if (!Array.isArray(titles) || titles.length > HISTORY_TOP_LIMIT ||
        titles.some(title => typeof title !== 'string' || !title.trim() || title.length > 200)) {
        errors.push(`${label}.${field}: must be at most ${HISTORY_TOP_LIMIT} non-empty title strings`);
      }
    }
  }
}

validateShows(readJSON('data/shows.json'));
validateObjectFile('data/image_cache.json');
validateObjectFile('data/discovery.json');
validateHistory('data/history.json');

for (const warning of warnings) console.warn(`${annotate ? '::warning::' : 'WARN '}${warning}`);
if (errors.length) {
  for (const error of errors) console.error(`${annotate ? '::error::' : 'ERROR '}${error}`);
  process.exitCode = 1;
} else {
  console.log(`Data validation passed${warnings.length ? ` with ${warnings.length} warning(s)` : ''}`);
}
