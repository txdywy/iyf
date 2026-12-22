// 抓取器与公开数据构建共用的节目事实：来源类型编码、完整类型标签、连载是否仍在更新。

import { safeText } from './scrape-titles.mjs';

// 爱壹帆分类列表返回“剧情·喜剧·爱情”，搜索接口却返回“0,1,4,152|0,1,4,133|0,1,4,146”。
// 对照表来自同一节目先后两种写法（末两段：4 为电视剧，5 为综艺）；对不上的编码不猜。
const YFSP_GENRE_BY_CODE = Object.freeze({
  '4,126': '古装', '4,133': '喜剧', '4,137': '悬疑', '4,141': '历史', '4,144': '科幻', '4,146': '爱情',
  '4,150': '动作', '4,151': '惊悚', '4,152': '剧情', '4,153': '同性', '4,154': '奇幻',
  '5,33': '情感', '5,34': '访谈', '5,39': '真人秀', '5,43': '脱口秀', '5,45': '其它',
});
const YFSP_GENRE_CODES = /^\d+(?:,\d+)+(?:\|\d+(?:,\d+)+)*$/u;

// 文字类型原样返回；编码换成名称，认不出的编码丢掉，全认不出时返回空串，由调用方沿用旧值。
export function decodeYfspGenres(value) {
  const text = safeText(value, 300);
  if (!YFSP_GENRE_CODES.test(text)) return text;
  const names = text.split('|').map(code => YFSP_GENRE_BY_CODE[code.split(',').slice(-2).join(',')]).filter(Boolean);
  return [...new Set(names)].join('·');
}

const GENRE_LIMIT = 6;
// “其它”不说明任何内容，“韩剧”是地区；都不作为类型展示。
const UNINFORMATIVE_GENRES = new Set(['其它', '其他', '韩剧', '综艺']);

// contentType 往往只有来源的第一个标签，完整类型在 cidMapper 里。前者在先，去重合并。
export function showGenres(show) {
  const genres = [show?.contentType, decodeYfspGenres(show?.cidMapper)]
    .flatMap(value => safeText(value, 300).split(/[·/]/u)).map(genre => genre.trim()).filter(Boolean);
  const unique = [...new Set(genres)];
  const informative = unique.filter(genre => !UNINFORMATIVE_GENRES.has(genre));
  return (informative.length ? informative : unique).slice(0, GENRE_LIMIT);
}

const DAY_MS = 24 * 60 * 60 * 1000;
// 周更节目偶尔停一两周很常见；连续 30 天没有新一集，就不能再叫“连载中”。
export const STALLED_AFTER_DAYS = 30;

// rankv21 搜索只知道年份时返回“当年 1 月 1 日零点”，不是真实上架时间。
const YEAR_PLACEHOLDER_PUBLISH_TIME = /^\d{4}-01-01(?:[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)?)?$/u;

export function isYearPlaceholderPublishTime(value) {
  return typeof value === 'string' && YEAR_PLACEHOLDER_PUBLISH_TIME.test(value.trim());
}

// 年份占位不能盖掉同年（或更晚）已知的准确上架时间，否则最近一集的日期每隔几轮就丢一次。
export function keepExactPublishTime(next, previous) {
  if (!isYearPlaceholderPublishTime(next) || !previous || isYearPlaceholderPublishTime(previous)) return next;
  const known = Date.parse(previous);
  return Number.isFinite(known) && new Date(known).getUTCFullYear() >= Number(next.trim().slice(0, 4)) ? previous : next;
}

// 分类列表写“更新到06”，搜索接口写“06”；综艺括号里的加更说明也会来回变。只比较真正的进度。
const progressText = value => safeText(value, 200).replace(/^更新到/u, '').replace(/[(（][^()（）]*[)）]$/u, '').replace(/^0+(?=\d)/u, '').trim();

// 记下进度文案最近一次变化的时间。卡片离开分类列表后，搜索接口只给年份占位，这是判断“还在更新”的唯一依据。
export function rememberStatusChange(show, previous, now = Date.now()) {
  if (previous && progressText(previous.updateStatus) !== progressText(show.updateStatus)) {
    show.statusChangedAt = new Date(now).toISOString();
  }
  return show;
}

// 最近一集的日期，取以下几项中最晚的：综艺状态里的 YYYYMMDD、爱壹帆的 publishTime（每更新一集就往后挪）、
// 进度文案最近一次变化的时间。TMDB 补的 publishTime 只有日期没有时刻，是首播日，不算。没有依据时返回 NaN。
export function latestEpisodeMs(show, now = Date.now()) {
  const dates = [Date.parse(show?.statusChangedAt || '')];
  const stamp = /(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/u.exec(safeText(show?.updateStatus, 200));
  if (stamp) dates.push(Date.parse(`${stamp[1]}-${stamp[2]}-${stamp[3]}`));
  const uploaded = safeText(show?.publishTime, 100);
  if (/T\d/u.test(uploaded) && !isYearPlaceholderPublishTime(uploaded)) dates.push(Date.parse(uploaded));
  const known = dates.filter(at => Number.isFinite(at) && at <= now + DAY_MS);
  return known.length ? Math.max(...known) : NaN;
}

// 来源一直把停更或早已播完的节目标成“更新到 N”。有明确日期、超过期限、而且期限之后来源仍被观测到，才算停更：
// 抓不到来源的那段时间不能证明没有更新。近期人工核实正在播出的以核实为准。
export function isStalledSerial(show, now = Date.now()) {
  if (show?.isSerial !== true || show.isComplete === true) return false;
  const limit = STALLED_AFTER_DAYS * DAY_MS;
  if (show.broadcast?.status === 'airing' && now - Date.parse(show.broadcast.checkedOn) <= limit) return false;
  const latest = latestEpisodeMs(show, now);
  const observed = Math.max(0, ...[show.lastLiveAt, show.scrapedAt].map(value => Date.parse(value || '')).filter(at => at <= now));
  return Number.isFinite(latest) && observed - latest > limit;
}

// 播完一年半以上的综艺不再推荐；经典和口碑特别好的留下。
const OUTDATED_VARIETY_DAYS = 540;
const ACCLAIMED_MIN_SCORE = 9;
const ACCLAIMED_MIN_PLAYS = 300000;

export function isOutdatedVariety(show, now = Date.now()) {
  if (show?.isClassic || (show?.isSerial === true && !isStalledSerial(show, now))) return false;
  if (Number(show?.score) >= ACCLAIMED_MIN_SCORE && Number(show?.playCount) >= ACCLAIMED_MIN_PLAYS) return false;
  // 状态里的最后一期日期最可靠：旧节目重新上架会刷新 publishTime。只知道年份时算到当年年底。
  const stamp = latestEpisodeMs({ updateStatus: show?.updateStatus }, now);
  const year = Number(show?.year) || 0;
  const dated = Number.isFinite(stamp) ? stamp : latestEpisodeMs(show, now);
  const latest = Number.isFinite(dated) ? dated : Date.UTC(year + 1, 0, 1);
  return year > 0 && now - latest > OUTDATED_VARIETY_DAYS * DAY_MS;
}

// 种子里手写的年份和连载状态，在来源从未观测到之前只是猜测。
export function isUnverifiedSeed(show) {
  return !!show?.seedId && !show.isClassic && !show.lastLiveAt && !show.scrapedAt && !show.yfspUrl;
}

// 发布前对原始记录的统一整理：完整类型、停更标记，以及不把综艺种子里手写的“连载中”当作事实。
// 种子卡片上的更新状态和集数来自 TMDB 核对，照常发布。
export function publicShowFacts(show, now) {
  return {
    ...show,
    contentType: showGenres(show).join('·'),
    ...(isStalledSerial(show, now) ? { isSerial: false, isStalled: true } : {}),
    ...(show.mediaType === '综艺' && !show.updateStatus && isUnverifiedSeed(show) ? { isSerial: false } : {}),
  };
}
