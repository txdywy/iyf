import { chooseTmdbPoster, classifyTmdbPoster, isTmdbPosterPath, nextPosterRefreshAt, posterLanguage, posterLanguageTier } from './tmdb-poster-quality.mjs';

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
  const record = inspection(entry);
  const nextAt = record?.nextAt;
  if (!Number.isFinite(nextAt)) return true;
  // HD records measured before lettering was compared carry no lang: check their
  // gallery once (in the normal due order) so a foreign-language HD poster can
  // give way to a readable one. A failure backoff still applies.
  if (typeof record.lang !== 'string' && !record.failures && posterCoverQuality(entry) === 'hd') return true;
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

function setInspection(entry, poster, now, failures = 0, { galleryChecked = false } = {}) {
  const previous = inspection(entry);
  const quality = poster ? classifyTmdbPoster(poster) : 'unknown';
  // lang records the current file's lettering once a verified gallery was compared;
  // '' means textless or not listed. Keep an earlier value through failures/deferrals.
  const lang = poster && Object.hasOwn(poster, 'iso_639_1') ? posterLanguage(poster)
    : galleryChecked ? '' : typeof previous?.lang === 'string' ? previous.lang : undefined;
  const measured = quality === 'hd' || quality === 'low' ||
    (quality === 'invalid' && Number.isSafeInteger(poster?.width) && Number.isSafeInteger(poster?.height) &&
      poster.width > 0 && poster.height > 0 && poster.width <= 32768 && poster.height <= 32768);
  entry.posterInspection = {
    version: QUALITY_VERSION, url: entry.url,
    ...(measured ? { width: poster.width, height: poster.height } : {}),
    nextAt: nextPosterRefreshAt({ now, quality: quality === 'invalid' ? 'low' : quality, failures }),
    ...(failures ? { failures } : {}),
    ...(lang !== undefined ? { lang } : {}),
  };
}

export function notePosterAuditDeferred(entry, now) {
  setInspection(entry, knownDimensions(entry), now);
  // Use the next daily scrape rather than the normal HD interval if a probe
  // couldn't start solely because this run used its limit.
  entry.posterInspection.nextAt = now + 11 * 60 * 60 * 1000;
}

export function notePosterAuditFailure(entry, now) {
  const previous = inspection(entry);
  const failures = Number.isSafeInteger(previous?.failures) ? Math.max(0, Math.min(8, previous.failures)) : 0;
  setInspection(entry, knownDimensions(entry), now, Math.min(8, failures + 1));
}

function gallerySelection(entry, target, payload, preferredLanguages) {
  if (!target || !payload || !Number.isSafeInteger(payload.id) || payload.id <= 0 ||
      (target.expectedId != null && payload.id !== target.expectedId) || !Array.isArray(payload.posters)) return null;
  const currentPath = posterPath(entry.url);
  if (!currentPath) return null;
  const measured = payload.posters.find(poster => poster?.file_path === currentPath &&
    Number.isSafeInteger(poster.width) && Number.isSafeInteger(poster.height) &&
    poster.width > 0 && poster.height > 0 && poster.width <= 32768 && poster.height <= 32768);
  const selected = chooseTmdbPoster(payload.posters.filter(poster => poster?.file_path !== currentPath), { preferredLanguages });
  return { measured, selected };
}

// An omitted or unmeasured file is not necessarily broken. Probe the actual
// current URL only when this verified gallery has a measured portrait to use.
export function getPosterRecoveryProbe(entry, target, payload, { preferredLanguages } = {}) {
  const gallery = gallerySelection(entry, target, payload, preferredLanguages);
  return gallery && !gallery.measured &&
    (gallery.selected?.quality === 'hd' || gallery.selected?.quality === 'low') ? entry.url : '';
}

export function applyPosterGallery(entry, target, payload, { now, preferredLanguages, missingOriginalUrl } = {}) {
  const gallery = gallerySelection(entry, target, payload, preferredLanguages);
  if (!gallery) return false;
  const { measured, selected } = gallery;
  const currentQuality = classifyTmdbPoster(measured);
  const betterLow = selected?.quality === 'low' && measured &&
    (currentQuality === 'invalid' ||
      (currentQuality === 'low' && selected.poster.width >= measured.width * 1.2 &&
        selected.poster.height >= measured.height * 1.2));
  const confirmedMissing = missingOriginalUrl && missingOriginalUrl === entry.url &&
    (selected?.quality === 'hd' || selected?.quality === 'low');
  // Both HD: a readable poster replaces one lettered in a foreign language.
  const readableHd = selected?.quality === 'hd' && measured && currentQuality === 'hd' &&
    posterLanguageTier(selected.poster, preferredLanguages) < posterLanguageTier(measured, preferredLanguages);
  // Historical dimensions remain valid metrics, not permission to replace a
  // file omitted from the current gallery. Never downgrade a working HD image.
  const promote = !!selected && (confirmedMissing ||
    (selected.quality === 'hd' && measured && currentQuality !== 'hd') || betterLow || readableHd);
  if (promote) entry.url = IMAGE_BASE + selected.poster.file_path;
  setInspection(entry, promote ? selected.poster : measured || knownDimensions(entry), now, 0, { galleryChecked: true });
  return true;
}

export function summarizePublishedPosterCoverage(shows) {
  const stats = { total: 0, tmdb: 0, hd: 0, low: 0, unknown: 0, fallback: 0 };
  for (const show of shows) {
    stats.total++;
    if (!posterPath(show.coverImg)) {
      stats.fallback++;
      continue;
    }
    stats.tmdb++;
    const quality = show.coverQuality;
    stats[quality === 'hd' || quality === 'low' ? quality : 'unknown']++;
  }
  return stats;
}
