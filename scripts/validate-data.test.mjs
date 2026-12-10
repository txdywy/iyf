import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const optionalTextFields = [
  'mediaType', 'regional', 'lang', 'aiReason', 'contentType', 'actor',
  'description', 'descriptionSource', 'publishTime', 'firstPublishTime', 'firstSeenAt', 'scrapedAt',
  'lastLiveAt', 'updateMsg', 'updateStatus', 'primaryUrlSource', 'coverSource',
];

function showFixture(id) {
  return {
    id,
    title: '校验节目',
    year: 2020,
    score: 8.5,
    playCount: 100,
    recommendScore: 125,
    coverImg: 'https://image.tmdb.org/t/p/original/poster.jpg',
    primaryUrl: 'https://www.yfsp.tv/play/demo',
  };
}

function dataFixture(counts = {}) {
  const data = { lastUpdated: new Date().toISOString(), stats: {} };
  for (const category of ['koreanDramas', 'chineseVariety', 'otherDramas']) {
    const count = counts[category] ?? 1;
    data[category] = Array.from({ length: count }, (_, index) => showFixture(`${category}-${index}`));
    data.stats[category] = count;
  }
  return data;
}

// 执行真实 CLI，临时根目录保持它的 scripts/../data 文件定位契约。
function runValidation(data, env = {}, files = {}) {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'iyf-validator-test-'));
  try {
    const fixtureScripts = join(fixtureRoot, 'scripts');
    const fixtureData = join(fixtureRoot, 'data');
    mkdirSync(fixtureScripts);
    mkdirSync(fixtureData);
    const validator = join(fixtureScripts, 'validate-data.mjs');
    for (const file of ['validate-data.mjs', 'tmdb-season-evidence.mjs', 'scrape-titles.mjs', 'korean-drama-sources.mjs']) {
      copyFileSync(join(scriptsDir, file), join(fixtureScripts, file));
    }
    const showsPath = join(fixtureData, 'shows.json');
    const source = typeof data === 'string' ? data : JSON.stringify(data);
    writeFileSync(showsPath, source);
    for (const file of ['image_cache.json', 'discovery.json', 'history.json']) {
      const content = files[file] ?? '{}';
      writeFileSync(join(fixtureData, file), typeof content === 'string' ? content : JSON.stringify(content));
    }
    const result = spawnSync(process.execPath, [validator], {
      cwd: fixtureRoot,
      env: { ...process.env, IYF_REQUIRE_FRESH_DATA: '', GITHUB_ACTIONS: '', ...env },
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.ifError(result.error);
    assert.equal(readFileSync(showsPath, 'utf8'), source, 'validation must leave the source snapshot unchanged');
    return result;
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

test('validator accepts the public category limit without limiting unpublished shows', () => {
  const result = runValidation(dataFixture({ koreanDramas: 1000, chineseVariety: 1000, otherDramas: 1001 }));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Data validation passed/u);
});

for (const category of ['koreanDramas', 'chineseVariety']) {
  test(`validator rejects ${category} above the frontend limit`, () => {
    const result = runValidation(dataFixture({ [category]: 1001 }));
    assert.equal(result.status, 1, result.stdout);
    assert.ok(result.stderr.includes(`${category} must contain at most 1000 shows`), result.stderr);
  });
}

test('validator accepts absent optional flags and zero numeric sentinels', () => {
  const data = dataFixture();
  Object.assign(data.chineseVariety[0], { score: 0, playCount: 0, recommendScore: 0, year: 0 });
  const result = runValidation(data);
  assert.equal(result.status, 0, result.stderr);
});

test('the published TMDB season must match the verified edition, even when local numbering differs', () => {
  const data = dataFixture();
  const show = Object.assign(data.chineseVariety[0], { title: '奔跑吧第10季', year: 2026, mediaType: '综艺', regional: '大陆',
    tmdbUrl: 'https://www.themoviedb.org/tv/98031/season/14', doubanUrl: 'https://movie.douban.com/subject/38363866/' });
  const valid = runValidation(data);
  assert.equal(valid.status, 0, valid.stderr);
  for (const url of ['https://www.themoviedb.org/tv/98031/season/10', 'https://www.themoviedb.org/tv/42/season/14']) {
    show.tmdbUrl = url;
    const invalid = runValidation(data);
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /tmdbUrl: season-specific title/u);
  }
});

test('validator accepts true and false for every public boolean flag', () => {
  const data = dataFixture({ chineseVariety: 2 });
  for (const field of ['isComplete', 'isSerial', 'isClassic', 'isAutoDiscovered', 'isNew', 'tmdbCoverPending']) {
    data.chineseVariety[0][field] = false;
    data.chineseVariety[1][field] = true;
  }
  data.chineseVariety[1].isSerial = false;
  data.chineseVariety[0].isSerial = true;
  const result = runValidation(data);
  assert.equal(result.status, 0, result.stderr);
});

for (const field of ['isComplete', 'isSerial', 'isClassic', 'isAutoDiscovered', 'isNew', 'tmdbCoverPending']) {
  test(`validator rejects non-boolean ${field}`, () => {
    for (const value of ['false', 0, null]) {
      const data = dataFixture();
      data.chineseVariety[0][field] = value;
      const result = runValidation(data);
      assert.equal(result.status, 1, `${field}=${JSON.stringify(value)}: ${result.stdout}`);
      assert.ok(result.stderr.includes(`chineseVariety[0].${field}: must be boolean`), result.stderr);
    }
  });
}

for (const field of ['score', 'playCount', 'recommendScore', 'year']) {
  test(`validator requires a finite numeric ${field}`, () => {
    for (const value of [undefined, null, '8', true]) {
      const data = dataFixture();
      if (value === undefined) delete data.chineseVariety[0][field];
      else data.chineseVariety[0][field] = value;
      const result = runValidation(data);
      assert.equal(result.status, 1, `${field}=${String(value)}: ${result.stdout}`);
      assert.ok(result.stderr.includes(`chineseVariety[0].${field}: must be finite`), result.stderr);
    }

    // 1e999 是合法 JSON 数值，但 JSON.parse 将其转成 Infinity；不能只拦 null。
    const data = dataFixture();
    data.chineseVariety[0][field] = 1;
    const nonFiniteJSON = JSON.stringify(data).replace(`"${field}":1,`, `"${field}":1e999,`);
    const result = runValidation(nonFiniteJSON);
    assert.equal(result.status, 1, result.stdout);
    assert.ok(result.stderr.includes(`chineseVariety[0].${field}: must be finite`), result.stderr);
  });
}

test('validator accepts absent, empty, and null optional text with string title aliases', () => {
  const data = dataFixture({ chineseVariety: 3 });
  for (const field of optionalTextFields) {
    data.chineseVariety[0][field] = null;
    data.chineseVariety[1][field] = '';
  }
  data.chineseVariety[0].titleAliases = null;
  data.chineseVariety[1].titleAliases = [];
  data.chineseVariety[2].titleAliases = ['另一个名字', 'A show\'s alias', ''];
  data.generatedAt = null;
  data.sourceStatus = '';
  const result = runValidation(data);
  assert.equal(result.status, 0, result.stderr);
});

test('validator rejects non-string public render fields without trying to coerce hostile objects', () => {
  for (const value of [{ toString: 'broken' }, ['text'], 42, true]) {
    const data = dataFixture();
    for (const field of optionalTextFields) data.chineseVariety[0][field] = value;
    data.generatedAt = value;
    data.sourceStatus = value;
    const result = runValidation(data);
    assert.equal(result.status, 1, result.stdout);
    for (const field of optionalTextFields) {
      assert.ok(result.stderr.includes(`chineseVariety[0].${field}: must be a string or null`), result.stderr);
    }
    for (const field of ['generatedAt', 'sourceStatus']) {
      assert.ok(result.stderr.includes(`data/shows.json.${field}: must be a string or null`), result.stderr);
    }
    assert.doesNotMatch(result.stderr, /TypeError/);
  }
});

test('validator rejects structured timestamps and titles with a validation error', () => {
  const data = dataFixture();
  data.lastUpdated = { toString: 'broken' };
  data.chineseVariety[0].title = { toString: 'broken' };
  const result = runValidation(data);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /invalid lastUpdated/);
  assert.match(result.stderr, /invalid title/);
  assert.doesNotMatch(result.stderr, /TypeError/);
});

test('validator requires titleAliases to be an array containing only strings', () => {
  for (const value of ['alias', {}, [null], [42], [{ toString: 'broken' }]]) {
    const data = dataFixture();
    data.chineseVariety[0].titleAliases = value;
    const result = runValidation(data);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /titleAliases: must be an array of strings or null/);
  }
});

test('validator rejects original URL controls and attribute characters before URL normalization', () => {
  for (const character of ['\n', '\r', '\t', '\u0000', '\u001F', '\u007F', '"', '<', '>']) {
    const data = dataFixture();
    data.koreanDramas[0].coverImg = `https://image.tmdb.org/t/p/original/post${character}er.jpg`;
    data.chineseVariety[0].primaryUrl = `https://www.yfsp.tv/play/de${character}mo`;
    const result = runValidation(data);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /koreanDramas\[0\]\.coverImg: unsafe URL/);
    assert.match(result.stderr, /chineseVariety\[0\]\.primaryUrl: unsafe URL/);
  }
});

test('validator accepts trimmed URLs, legal apostrophes, and percent-encoded path characters', () => {
  const data = dataFixture();
  data.koreanDramas[0].title = '校验节目第2季';
  data.koreanDramas[0].coverImg = " \nhttps://image.tmdb.org/t/p/original/poster's.jpg\t ";
  data.koreanDramas[0].tmdbUrl = ' \nhttps://www.themoviedb.org/tv/123/season/2\t ';
  data.chineseVariety[0].primaryUrl = " \thttps://www.yfsp.tv/play/demo's\r\n ";
  data.chineseVariety[0].wikipediaUrl = "https://en.wikipedia.org/wiki/Queen's_Gambit";
  data.chineseVariety[0].doubanUrl = 'https://movie.douban.com/subject/demo%22%3C%3E';
  data.chineseVariety[0].imdbUrl = null;
  data.chineseVariety[0].yfspUrl = '';
  const result = runValidation(data);
  assert.equal(result.status, 0, result.stderr);
});

test('validator rejects structured URL values and blank required cover/link fields', () => {
  for (const value of [{ toString: 'broken' }, ['https://www.yfsp.tv/play/demo'], false, 0]) {
    const data = dataFixture();
    data.chineseVariety[0].primaryUrl = value;
    const result = runValidation(data);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /primaryUrl: must be a string or null/);
    assert.doesNotMatch(result.stderr, /TypeError/);
  }
  const data = dataFixture();
  data.chineseVariety[0].coverImg = ' \t ';
  data.chineseVariety[0].primaryUrl = null;
  const result = runValidation(data);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /missing renderable cover\/link/);
});

test('stale recommendation snapshots only warn while the scrape job requires a fresh generatedAt', () => {
  const data = dataFixture({ koreanDramas: 1, chineseVariety: 1, otherDramas: 0 });
  data.lastUpdated = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  data.generatedAt = new Date().toISOString();
  data.sourceStatus = 'degraded';
  const relaxed = runValidation(data);
  assert.equal(relaxed.status, 0, relaxed.stderr);
  assert.match(relaxed.stderr, /WARN data\/shows\.json: recommendation data is older than 7 days/u);
  assert.match(relaxed.stderr, /core source status is degraded/u);
  const strict = runValidation(data, { IYF_REQUIRE_FRESH_DATA: '1', GITHUB_ACTIONS: 'true' });
  assert.equal(strict.status, 0, strict.stderr);
  assert.match(strict.stderr, /::warning::data\/shows\.json: recommendation data is older than 7 days/u);
  assert.match(strict.stderr, /::warning::data\/shows\.json: core source status is degraded/u);

  data.generatedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const unwritten = runValidation(data, { IYF_REQUIRE_FRESH_DATA: '1', GITHUB_ACTIONS: 'true' });
  assert.equal(unwritten.status, 1, unwritten.stdout);
  assert.match(unwritten.stderr, /::error::data\/shows\.json: generatedAt was not refreshed by this scrape run/u);
  assert.equal(runValidation(data).status, 0, 'code-only builds do not require a fresh generatedAt');
});

test('validator tolerates a missing private aiRunStatus and accepts every known stop reason', () => {
  assert.equal(runValidation(dataFixture()).status, 0);
  for (const stopReason of ['', 'quota', 'auth', 'credit', 'failures', 'budget']) {
    const data = dataFixture();
    data.sourceKind = 'catalog';
    data.aiRunStatus = { stopReason, requested: 5, scored: 40 };
    const result = runValidation(data);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /aiRunStatus/u);
  }
});

test('validator rejects malformed aiRunStatus types but only warns on a new stop reason', () => {
  for (const value of [null, [], 'quota', { stopReason: 1, requested: 0, scored: 0 },
    { stopReason: '', requested: -1, scored: 0 }, { stopReason: '', requested: 0, scored: 1.5 }, { stopReason: '' }]) {
    const data = dataFixture();
    data.aiRunStatus = value;
    const result = runValidation(data);
    assert.equal(result.status, 1, `${JSON.stringify(value)}: ${result.stdout}`);
    assert.match(result.stderr, /data\/shows\.json\.aiRunStatus/u);
  }
  const data = dataFixture();
  data.aiRunStatus = { stopReason: 'something-new', requested: 1, scored: 0 };
  const result = runValidation(data);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /WARN data\/shows\.json\.aiRunStatus\.stopReason: unknown value/u);
});

test('validator rejects a non-string sourceKind', () => {
  const data = dataFixture();
  data.sourceKind = 3;
  const result = runValidation(data);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /data\/shows\.json\.sourceKind: must be a string or null/u);
});

test('validator rejects retired cards by title or alias in every category', () => {
  for (const category of ['koreanDramas', 'chineseVariety', 'otherDramas']) {
    for (const field of ['title', 'titleAliases']) {
      const data = dataFixture();
      data[category][0][field] = field === 'title' ? '黑暗荣耀第2季' : ['黑暗荣耀第2季'];
      const result = runValidation(data);
      assert.equal(result.status, 1, `${category}.${field}: ${result.stdout}`);
      assert.ok(result.stderr.includes(`${category}[0]: retired card must not be published`), result.stderr);
    }
  }
});

test('validator requires published category statistics to match the catalog', () => {
  for (const category of ['koreanDramas', 'chineseVariety']) {
    const missing = dataFixture();
    delete missing.stats[category];
    const result = runValidation(missing);
    assert.equal(result.status, 1, result.stdout);
    assert.ok(result.stderr.includes(`stats.${category}: must be a finite count`), result.stderr);

    const mismatch = dataFixture();
    mismatch.stats[category] = 7;
    const mismatched = runValidation(mismatch);
    assert.equal(mismatched.status, 1, mismatched.stdout);
    assert.ok(mismatched.stderr.includes(`stats.${category}: expected 1, got 7`), mismatched.stderr);
  }
});

test('scrape freshness starts at this run and identity aliases must be strings', () => {
  const data = dataFixture({ koreanDramas: 1, chineseVariety: 1, otherDramas: 0 });
  const env = { IYF_REQUIRE_FRESH_DATA: '1', IYF_SCRAPE_STARTED_AT: new Date(Date.now() - 60_000).toISOString() };
  data.generatedAt = new Date(Date.now() - 10 * 3600_000).toISOString();
  assert.match(runValidation(data, env).stderr, /not refreshed by this scrape run/u);
  data.generatedAt = new Date(Date.now() + 3600_000).toISOString();
  assert.match(runValidation(data, env).stderr, /not refreshed by this scrape run/u);
  data.generatedAt = new Date().toISOString();
  assert.equal(runValidation(data, env).status, 0);
  Object.assign(data.koreanDramas[0], { publicId: 123, legacyIds: { obsolete: true } });
  const invalid = runValidation(data, env);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /publicId: invalid identity/u);
  assert.match(invalid.stderr, /legacyIds: invalid identity aliases/u);
});

test('validator type-checks the optional AI coverage counters', () => {
  for (const extra of [{}, { due: 0, missed: 0 }, { due: 12, missed: 7 }, { due: 3 }]) {
    const data = dataFixture();
    data.aiRunStatus = { stopReason: '', requested: 2, scored: 2, ...extra };
    const result = runValidation(data);
    assert.equal(result.status, 0, `${JSON.stringify(extra)}: ${result.stderr}`);
  }
  for (const extra of [{ due: -1 }, { missed: 1.5 }, { due: '4' }, { due: null }, { due: 2, missed: 3 }]) {
    const data = dataFixture();
    data.aiRunStatus = { stopReason: '', requested: 2, scored: 2, ...extra };
    const result = runValidation(data);
    assert.equal(result.status, 1, `${JSON.stringify(extra)}: ${result.stdout}`);
    assert.match(result.stderr, /aiRunStatus\.(?:due|missed)/u);
  }
});

test('validator rejects known mismatched links only on the affected title', () => {
  for (const field of ['doubanUrl', 'primaryUrl', 'url']) {
    const data = dataFixture();
    Object.assign(data.chineseVariety[0], { title: 'BTS综艺年代记', [field]: 'https://movie.douban.com/subject/26954787/' });
    const result = runValidation(data);
    assert.equal(result.status, 1, `${field}: ${result.stdout}`);
    assert.ok(result.stderr.includes(`chineseVariety[0].${field}: known mismatched link`), result.stderr);
  }
  const other = dataFixture();
  other.chineseVariety[0].doubanUrl = 'https://movie.douban.com/subject/26954787/';
  assert.equal(runValidation(other).status, 0, 'another title may legitimately use that subject');
});

function historyEntry(overrides = {}) {
  return {
    timestamp: '2026-11-18T12:00:00.000Z', koreanDramasCount: 64, chineseVarietyCount: 119,
    topKoreanDramas: ['甲', '乙'], topVariety: [], ...overrides,
  };
}

test('validator checks the structure written by saveHistory', () => {
  const ok = runValidation(dataFixture(), {}, { 'history.json': { '2026-11-18': historyEntry() } });
  assert.equal(ok.status, 0, ok.stderr);
  const thirty = Object.fromEntries(Array.from({ length: 30 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10);
    return [day, historyEntry({ timestamp: `${day}T01:00:00.000Z` })];
  }));
  assert.equal(runValidation(dataFixture(), {}, { 'history.json': thirty }).status, 0);

  const cases = [
    ['[]', /history\.json: root must be an object/u],
    ['{broken', /history\.json: invalid JSON/u],
    [{ ...thirty, '2026-12-31': historyEntry() }, /at most 30 days/u],
    [{ latest: historyEntry() }, /key must be a YYYY-MM-DD date/u],
    [{ '2026-02-30': historyEntry() }, /key must be a YYYY-MM-DD date/u],
    [{ '2026-13-01': historyEntry() }, /key must be a YYYY-MM-DD date/u],
    [{ '2026-11-18': null }, /must be an object/u],
    [{ '2026-11-18': historyEntry({ timestamp: 'yesterday' }) }, /timestamp: must be a valid timestamp/u],
    [{ '2026-11-18': historyEntry({ koreanDramasCount: -1 }) }, /koreanDramasCount: must be a non-negative integer/u],
    [{ '2026-11-18': historyEntry({ chineseVarietyCount: '119' }) }, /chineseVarietyCount: must be a non-negative integer/u],
    [{ '2026-11-18': historyEntry({ topVariety: ['a', 'b', 'c', 'd', 'e', 'f'] }) }, /topVariety: must be at most 5/u],
    [{ '2026-11-18': historyEntry({ topKoreanDramas: [1] }) }, /topKoreanDramas: must be at most 5/u],
    [{ '2026-11-18': historyEntry({ topKoreanDramas: undefined }) }, /topKoreanDramas: must be at most 5/u],
  ];
  for (const [history, pattern] of cases) {
    const result = runValidation(dataFixture(), {}, { 'history.json': history });
    assert.equal(result.status, 1, `${JSON.stringify(history).slice(0, 80)}: ${result.stdout}`);
    assert.match(result.stderr, pattern);
  }
});
