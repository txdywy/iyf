import { chooseTmdbPoster, classifyTmdbPoster, isTmdbPosterPath, nextPosterRefreshAt } from './tmdb-poster-quality.mjs';

const IMAGE_BASE = 'https://image.tmdb.org/t/p/original';
const POSITIVE_ID = /^[1-9]\d{0,9}$/u;
const QUALITY_VERSION = 1;

// Only call with entries that already passed the scraper's title/edition/cache checks.
// A season can never use its parent TV series' gallery.
export function getPosterAuditTarget(entry, { mediaType, seasonNumber = 0 } = {}) {
  const match = typeof entry?.tmdbUrl === 'string' &&
    entry.tmdbUrl.match(/^https:\/\/www\.themoviedb\.org\/(tv|movie)\/([1-9]\d{0,9})(?:\/season\/([1-9]\d{0,9}))?$/u);
  if (!match || !POSITIVE_ID.test(String(entry.tmdbId)) || Number(match[2]) !== entry.tmdbId) return null;
  const kind = mediaType === '电影' ? 'movie' : ['电视剧', '综艺'].includes(mediaType) ? 'tv' : null;
  if (!kind || kind !== match[1] || Number(match[3] || 0) !== seasonNumber ||
      (seasonNumber && (kind !== 'tv' || Number(entry.tmdbSeasonNumber) !== seasonNumber))) return null;
  const expectedId = seasonNumber ? entry.tmdbSeasonId || null : entry.tmdbId;
  if (expectedId != null && (!Number.isSafeInteger(expectedId) || expectedId <= 0)) return null;
  return { path: `${kind}/${match[2]}${seasonNumber ? `/season/${seasonNumber}` : ''}/images`, expectedId };
}

function posterPath(url) {
  if (typeof url !== 'string' || !url.startsWith(IMAGE_BASE)) return '';
  const path = url.slice(IMAGE_BASE.length);
  return isTmdbPosterPath(path) ? path : '';
}

function inspection(entry) {
  const record = entry?.posterInspection;
  if (!record || record.version !== QUALITY_VERSION || record.url !== entry.url || !posterPath(entry.url)) return null;
  return record;
}

function knownDimensions(entry) {
  const old = inspection(entry);
  return old && { file_path: posterPath(entry.url), width: old.width, height: old.height };
}

export function posterCoverQuality(entry) {
  const dimensions = knownDimensions(entry);
  if (!dimensions) return 'unknown';
  const quality = classifyTmdbPoster(dimensions);
  return quality === 'invalid' ? 'low' : quality;
}

export function isPosterAuditDue(entry, now) {
  const nextAt = inspection(entry)?.nextAt;
  if (!Number.isFinite(nextAt)) return true;
  // An invalid future timestamp must not permanently stop the queue.
  return nextAt <= now || nextAt > nextPosterRefreshAt({ now, quality: 'hd' });
}

export function sortPosterAuditGroups(groups) {
  return [...groups].sort((a, b) => a.dueAt - b.dueAt || a.path.localeCompare(b.path));
}

export function posterAuditDueAt(entry) {
  const dueAt = inspection(entry)?.nextAt;
  return Number.isFinite(dueAt) ? dueAt : 0;
}

function setInspection(entry, poster, now, failures = 0) {
  const quality = poster ? classifyTmdbPoster(poster) : 'unknown';
  const measured = quality === 'hd' || quality === 'low' ||
    (quality === 'invalid' && Number.isSafeInteger(poster?.width) && Number.isSafeInteger(poster?.height) &&
      poster.width > 0 && poster.height > 0 && poster.width <= 32768 && poster.height <= 32768);
  entry.posterInspection = {
    version: QUALITY_VERSION, url: entry.url,
    ...(measured ? { width: poster.width, height: poster.height } : {}),
    nextAt: nextPosterRefreshAt({ now, quality: quality === 'invalid' ? 'low' : quality, failures }),
    ...(failures ? { failures } : {}),
  };
}

export function notePosterAuditFailure(entry, now) {
  const previous = inspection(entry);
  const failures = Number.isSafeInteger(previous?.failures) ? Math.max(0, Math.min(8, previous.failures)) : 0;
  setInspection(entry, knownDimensions(entry), now, Math.min(8, failures + 1));
}

export function applyPosterGallery(entry, target, payload, { now, preferredLanguages } = {}) {
  if (!target || !payload || !Number.isSafeInteger(payload.id) || payload.id <= 0 ||
      (target.expectedId != null && payload.id !== target.expectedId) || !Array.isArray(payload.posters)) return false;
  const currentPath = posterPath(entry.url);
  if (!currentPath) return false;
  const measured = payload.posters.find(poster => poster?.file_path === currentPath &&
    Number.isSafeInteger(poster.width) && Number.isSafeInteger(poster.height) &&
    poster.width > 0 && poster.height > 0 && poster.width <= 32768 && poster.height <= 32768);
  const current = measured || knownDimensions(entry);
  const currentQuality = classifyTmdbPoster(current);
  const selected = chooseTmdbPoster(payload.posters, { preferredLanguages });
  // Keep a known HD or pinned poster on a weaker reply. HD replaces low/unknown;
  // low can replace a known poor poster only for a substantial real improvement.
  const betterLow = selected?.quality === 'low' && measured &&
    (currentQuality === 'invalid' ||
      (currentQuality === 'low' && selected.poster.width >= measured.width * 1.2 &&
        selected.poster.height >= measured.height * 1.2));
  const promote = !!selected && selected.poster.file_path !== currentPath &&
    ((selected.quality === 'hd' && current && currentQuality !== 'hd') || betterLow);
  if (promote) entry.url = IMAGE_BASE + selected.poster.file_path;
  setInspection(entry, promote ? selected.poster : current, now);
  return true;
}
