// Dimensions reported by TMDB /movie/{id}/images or /tv/{id}/images.
// These are the original upload dimensions, not inferred from a CDN size label.
const MIN_HD_WIDTH = 1000;
const MIN_HD_HEIGHT = 1400;
const MIN_PORTRAIT_RATIO = 0.45;
const MAX_PORTRAIT_RATIO = 0.85;
const COMPARABLE_DIMENSIONS = 0.90;
const LANGUAGE_DEFAULT = Object.freeze(["zh", "ko"]);
const DAY_MS = 24 * 60 * 60 * 1000;
const QUALITY_RANK = Object.freeze({ hd: 2, low: 1, unknown: 0 });

// TMDB supplies a root-relative file name, not a URL. Do not accept remote hosts,
// nested paths, escaping, query strings, or a caller-specified size/path prefix.
export function isTmdbPosterPath(value) {
  return typeof value === "string" && value === value.trim() && /^\/[A-Za-z0-9_-]{1,128}\.(?:jpe?g|png|webp|avif)$/i.test(value);
}

function dimension(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 32768;
}

export function classifyTmdbPoster(poster) {
  if (!poster || !isTmdbPosterPath(poster.file_path)) return "invalid";
  const { width, height } = poster;
  if (!dimension(width) || !dimension(height)) return "unknown";
  const ratio = width / height;
  // Exclude measured backdrops, square profile images, and narrow banners.
  if (ratio < MIN_PORTRAIT_RATIO || ratio > MAX_PORTRAIT_RATIO) return "invalid";
  return width >= MIN_HD_WIDTH && height >= MIN_HD_HEIGHT ? "hd" : "low";
}

// Chinese viewers can read Chinese, Korean-drama originals, English and textless art.
// Posters lettered in other languages (pt, fr, ar …) only stand in when nothing
// readable of the same measured quality exists.
const READABLE_LANGUAGES = Object.freeze(["zh", "ko", "en"]);

export function posterLanguage(poster) {
  const language = typeof poster?.iso_639_1 === "string" ? poster.iso_639_1.trim().toLowerCase() : "";
  return language === "xx" ? "" : language;
}

export function posterLanguageTier(poster, preferredLanguages = LANGUAGE_DEFAULT) {
  const language = posterLanguage(poster);
  return !language || READABLE_LANGUAGES.includes(language) || preferredLanguages.includes(language) ? 0 : 1;
}

function languageRank(poster, preferredLanguages) {
  const i = preferredLanguages.indexOf(posterLanguage(poster));
  return i < 0 ? preferredLanguages.length : i;
}

function area(poster) {
  return dimension(poster.width) && dimension(poster.height) ? poster.width * poster.height : 0;
}

function finiteVote(n) {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function compareMetrics(a, b) {
  return area(b.poster) - area(a.poster)
    || finiteVote(b.poster.vote_average) - finiteVote(a.poster.vote_average)
    || finiteVote(b.poster.vote_count) - finiteVote(a.poster.vote_count)
    || (a.poster.file_path < b.poster.file_path ? -1 : a.poster.file_path > b.poster.file_path ? 1 : 0);
}

// Pass only the verifiably matched entity's "posters" array, not the "backdrops"
// array and not results across identities. Unknown sizes are usable fallbacks but
// never displace a known portrait poster or merit an "hd" label.
export function chooseTmdbPoster(posters, { preferredLanguages = LANGUAGE_DEFAULT } = {}) {
  if (!Array.isArray(posters)) return null;
  const candidates = posters.map(poster => ({ poster, quality: classifyTmdbPoster(poster) }))
    .filter(({ quality }) => quality !== "invalid");
  if (!candidates.length) return null;
  const tier = poster => posterLanguageTier(poster, preferredLanguages);
  // Quality first, then readable lettering, then size: a measured HD poster in a
  // foreign script never displaces a measured HD poster viewers can read.
  candidates.sort((a, b) => QUALITY_RANK[b.quality] - QUALITY_RANK[a.quality]
    || tier(a.poster) - tier(b.poster) || compareMetrics(a, b));
  const best = candidates[0];
  const comparable = candidates.filter(({ poster, quality }) => quality === best.quality
    && tier(poster) === tier(best.poster)
    && (quality === "unknown" || (poster.width >= best.poster.width * COMPARABLE_DIMENSIONS
      && poster.height >= best.poster.height * COMPARABLE_DIMENSIONS)));
  comparable.sort((a, b) => languageRank(a.poster, preferredLanguages)
    - languageRank(b.poster, preferredLanguages) || compareMetrics(a, b));
  return comparable[0] ?? best;
}

// A normal measured-low/unknown response is rechecked periodically, not on each
// render. Transient API failures back off separately. Caller supplies the clock;
// preserve its existing HD cache on a failed, unknown, or weaker refresh.
export function nextPosterRefreshAt({ now, quality, failures = 0 }) {
  if (!Number.isFinite(now)) throw new TypeError("A finite clock value is required");
  const n = Number.isSafeInteger(failures) && failures > 0 ? Math.min(failures, 8) : 0;
  if (n) return now + Math.min(7, 2 ** (n - 1) / 24) * DAY_MS;
  if (quality === "hd") return now + 90 * DAY_MS;
  if (quality === "low") return now + 3 * DAY_MS;
  return now + 3 * DAY_MS;
}
