import { findVerifiedKoreanSeason } from './korean-drama-sources.mjs';
import { normalizeTitle, safeText, seasonNumberFromTitle, stripSeasonSuffix } from './scrape-titles.mjs';

function mainlandSeasonKey(title) {
  return `${normalizeTitle(stripSeasonSuffix(title))}:${seasonNumberFromTitle(title)}`;
}

const MAINLAND_SEASONS = new Map([
  // Youku 的第十季沿用浙江卫视的累计季号，对应 TMDB 第十四季。
  // https://www.youtube.com/watch?v=8467BmChFBQ
  { title: '奔跑吧第10季', year: 2026, tmdbId: 98031, seasonNumber: 14,
    doubanId: '38363866', broadcast: { premiereDate: '2026-04-24' } },
  // https://www.mgtv.com/h/613741.html
  // TMDB 图库缺少这一季的默认图，已实测原图为 1000×1500。
  { title: '大侦探第9季', year: 2024, tmdbId: 74561, seasonNumber: 9,
    doubanId: '36613769', broadcast: { premiereDate: '2024-01-18' },
    measuredPoster: { file_path: '/oxeRq9DWgybCRjgceLab2iqd9ID.jpg', width: 1000, height: 1500, iso_639_1: 'zh' } },
].map(item => [mainlandSeasonKey(item.title), item]));

export function extractTMDBSeriesId(url) {
  const match = /^https?:\/\/(?:www\.)?themoviedb\.org\/tv\/(\d+)(?:[/?#]|$)/iu.exec(safeText(url, 500));
  return match ? Number(match[1]) : 0;
}

export function extractTMDBSeasonNumber(url) {
  const match = /^https?:\/\/(?:www\.)?themoviedb\.org\/tv\/\d+\/season\/(\d+)(?:[/?#]|$)/iu.exec(safeText(url, 500));
  return match ? Number(match[1]) : 0;
}

function mainlandReference(show) {
  if (show?.mediaType !== '综艺' || show.regional !== '大陆') return null;
  const item = MAINLAND_SEASONS.get(mainlandSeasonKey(show.title));
  return item && item.year === show.year ? item : null;
}

export function findVerifiedMainlandSeason(show) {
  const item = mainlandReference(show);
  if (!item) return null;
  const ids = [show.tmdbId, show.tmdbSeriesId, extractTMDBSeriesId(show.tmdbUrl)].filter(Boolean);
  const seasons = [show.tmdbSeasonNumber, extractTMDBSeasonNumber(show.tmdbUrl)].filter(Boolean);
  const doubanId = /^https:\/\/movie\.douban\.com\/subject\/(\d+)(?:[/?#]|$)/u.exec(safeText(show.doubanUrl))?.[1];
  return ids.every(id => Number(id) === item.tmdbId) && seasons.every(n => Number(n) === item.seasonNumber) &&
    [show.doubanId, doubanId].filter(Boolean).every(id => String(id) === item.doubanId) ? item : null;
}

export function hasValidTMDBSeasonLink(show) {
  if (!show?.tmdbUrl) return true;
  const item = mainlandReference(show);
  const season = extractTMDBSeasonNumber(show.tmdbUrl);
  if (item) return season === item.seasonNumber && extractTMDBSeriesId(show.tmdbUrl) === item.tmdbId && !!findVerifiedMainlandSeason(show);
  const expected = seasonNumberFromTitle(show.title);
  return !expected || season === expected;
}

export function applyVerifiedVarietyPremiere(show, koreanEvidence) {
  const item = show.regional === '大陆' ? findVerifiedMainlandSeason(show) : findVerifiedKoreanSeason(show, koreanEvidence);
  const premiere = item?.broadcast?.premiereDate;
  // 首播依据只提供日期，片源已确认的集数和完结状态留给片源。
  return premiere ? { ...show, firstPublishTime: `${premiere}T00:00:00.000Z` } : show;
}
