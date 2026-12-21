import test from "node:test";
import assert from "node:assert/strict";
import {
  chooseTmdbPoster,
  classifyTmdbPoster,
  isTmdbPosterPath,
  nextPosterRefreshAt,
} from "./tmdb-poster-quality.mjs";

const poster = (name, width, height, iso_639_1 = null, extras = {}) => ({
  file_path: `/${name}.jpg`, width, height, iso_639_1, ...extras,
});

test("accepts TMDB image file names but never URLs, suffixes, or paths", () => {
  for (const value of ["/nHdDiA5RgJO7uev2kzgi1R7W9cm.jpg", "/x-20a_B.PNG", "/a.webp"]) {
    assert.equal(isTmdbPosterPath(value), true, value);
  }
  for (const value of [
    undefined, null, {}, "//a.jpg", "/a.jpg\n", "/a.jpg\r\n", " /a.jpg",
    "/w500/a.jpg", "/a.jpg?x=1", "/a.jpg#h", "/a%2Ejpg", "/a\\b.jpg",
    "/../a.jpg", "/s.svg", "https://image.tmdb.org/t/p/original/a.jpg",
  ]) assert.equal(isTmdbPosterPath(value), false, String(value));
});

test("requires measured HD portrait originals, without mistaking unknown for low", () => {
  assert.equal(classifyTmdbPoster(poster("min", 1000, 1400)), "hd");
  assert.equal(classifyTmdbPoster(poster("common", 1000, 1500)), "hd");
  assert.equal(classifyTmdbPoster(poster("small", 999, 1499)), "low");
  assert.equal(classifyTmdbPoster(poster("short", 1000, 1399)), "low");
  assert.equal(classifyTmdbPoster(poster("legacy", undefined, undefined)), "unknown");
  assert.equal(classifyTmdbPoster(poster("partial", 1500, null)), "unknown");
  assert.equal(classifyTmdbPoster(poster("malformed", "1500", 2250)), "unknown");
  assert.equal(classifyTmdbPoster(poster("backdrop", 3840, 2160)), "invalid");
  assert.equal(classifyTmdbPoster(poster("profile", 1200, 1200)), "invalid");
  assert.equal(classifyTmdbPoster(poster("banner", 1000, 4000)), "invalid");
});

test("keeps quality before language and rejects accidental backdrop candidates", () => {
  const a = poster("big-en", 1800, 2700, "en");
  const b = poster("decent-zh", 1000, 1500, "zh");
  const c = poster("low-ko", 800, 1200, "ko");
  const d = poster("backdrop", 3840, 2160, "zh");
  const e = poster("unknown", undefined, undefined, "zh");
  assert.deepEqual(chooseTmdbPoster([e, b, c, d, a]), { poster: a, quality: "hd" });
  assert.deepEqual(chooseTmdbPoster([e, c, d]), { poster: c, quality: "low" });
  assert.deepEqual(chooseTmdbPoster([e, d]), { poster: e, quality: "unknown" });
  assert.equal(chooseTmdbPoster([d]), null);
  assert.equal(chooseTmdbPoster(null), null);
});

test("prefers Chinese and Korean only among comparably sharp portraits", () => {
  const en = poster("big", 1600, 2400, "en");
  const zh = poster("zh", 1440, 2160, "zh");
  const ko = poster("ko", 1500, 2250, "ko");
  assert.equal(chooseTmdbPoster([en, ko]).poster, ko);
  assert.equal(chooseTmdbPoster([en, ko, zh]).poster, zh);
  assert.equal(chooseTmdbPoster([en, ko, zh], { preferredLanguages: ["ko", "zh"] }).poster, ko);
  assert.equal(chooseTmdbPoster([en, ko, zh], { preferredLanguages: [] }).poster, en);
  assert.equal(chooseTmdbPoster([poster("b", 1200, 1800), poster("a", 1200, 1800)]).poster.file_path, "/a.jpg");
});

test("normal refresh and transient retry schedules are distinct and bounded", () => {
  const now = 123456;
  const hour = 3600_000;
  const day = hour * 24;
  assert.equal(nextPosterRefreshAt({ now, quality: "hd" }), now + 90 * day);
  assert.equal(nextPosterRefreshAt({ now, quality: "low" }), now + 3 * day);
  assert.equal(nextPosterRefreshAt({ now, quality: "unknown" }), now + 3 * day);
  assert.equal(nextPosterRefreshAt({ now, failures: 1, quality: "hd" }), now + hour);
  assert.equal(nextPosterRefreshAt({ now, failures: 4 }), now + 8 * hour);
  assert.ok(nextPosterRefreshAt({ now, failures: 999 }) <= now + 7 * day);
  assert.throws(() => nextPosterRefreshAt({ now: Infinity }), TypeError);
});

test("a measured HD poster lettered in a foreign language loses to a readable HD poster", () => {
  const pt = poster("pt-huge", 2000, 3000, "pt");
  const en = poster("en", 1024, 1536, "en");
  const textless = poster("textless", 1000, 1500, null);
  const zhLow = poster("zh-low", 800, 1200, "zh");
  assert.equal(chooseTmdbPoster([pt, en, zhLow]).poster, en);
  assert.equal(chooseTmdbPoster([pt, textless, zhLow]).poster, textless);
  assert.equal(chooseTmdbPoster([pt, poster("xx", 1000, 1500, "xx")]).poster.file_path, "/xx.jpg");
  // Quality still comes first: a sharp foreign poster beats a low readable one.
  assert.deepEqual(chooseTmdbPoster([pt, zhLow]), { poster: pt, quality: "hd" });
  // An explicitly preferred language counts as readable.
  assert.equal(chooseTmdbPoster([en, poster("ja", 1600, 2400, "ja")], { preferredLanguages: ["ja"] }).poster.file_path, "/ja.jpg");
});
