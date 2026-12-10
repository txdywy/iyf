import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./scrape.mjs', import.meta.url), 'utf8');
const ai = source.slice(source.indexOf('const OPENROUTER_API'), source.indexOf('const AI_DESCRIPTION_CACHE_VERSION'));
const DAY = 86_400_000;
const fixtureNow = Date.parse('2026-12-04T00:00:00Z');
const ok = (ids, extra = {}) => ({
  ok: true, json: async () => ({ model: 'example/test:free', choices: [{
    message: { content: JSON.stringify({ results: ids.map(id => ({
      id, recommendationScore100: 80, recommendationLevel: 'strong', r: 'fixture', ...extra,
    })) }) },
  }] }),
});
const items = (n, category = 'korean_drama') => Array.from({ length: n }, (_, i) =>
  ({ id: category + i, title: 'Title ' + i, category, recommendScore: i }));
const ids = (batches) => Array.from(batches.flatMap(batch => batch.shows.map(show => show.id)));

function fixture(handler) {
  let now = fixtureNow;
  const requests = [];
  const timeouts = [];
  const api = runInNewContext(ai + '\n({ planAIScoreBatches, aiScoreShows, aiEvaluateDiscovery, aiRunStatus, resetAIRunState, callModelsAPI, isUsableAIScore, aiScoreInputHash, AI_SCORE_CACHE_VERSION })', {
    Date: class extends Date { static now() { return now; } },
    DAY_MS: DAY,
    AI_BATCH_DELAY: 1000,
    sleep: async ms => { now += ms; },
    safeText: (v, n) => String(v ?? '').trim().slice(0, n),
    safeNumber: v => Number(v) || 0,
    effectiveRating: show => show.rating ?? 0,
    sourceDescriptionForScoring: show => show.description ?? '',
    process: { env: { OPENROUTER_API_KEY: 'fixture-token' } },
    console: { log() {}, warn() {} },
    setTimeout: (fn, ms) => { timeouts.push(ms); return timeouts.length; },
    clearTimeout() {},
    AbortController,
    fetch: async (_url, options) => {
      const { json_schema: schema } = JSON.parse(options.body).response_format ?? {};
      const ids = schema?.schema.properties.results.items.properties.id.enum ?? [];
      requests.push({ name: schema?.name, ids: Array.from(ids) });
      return handler({ ids, requests, schema, elapse: ms => { now += ms; } });
    },
  });
  return { api, requests, timeouts };
}

test('first score unscored titles across categories, then oldest overdue instead of highest ranked', () => {
  const { api } = fixture(() => assert.fail('No provider call'));
  const [old, newer, expired, fresh] = items(4);
  for (const [show, days] of [[old, 20], [newer, 12], [expired, 40], [fresh, 1]]) Object.assign(show, {
    aiScoredAt: new Date(fixtureNow - days * DAY).toISOString(),
    aiScore: 75, aiScoreVersion: api.AI_SCORE_CACHE_VERSION, aiScoreInputHash: api.aiScoreInputHash(show),
  });
  old.recommendScore = 1;
  newer.recommendScore = 999;
  const [variety] = items(1, 'variety');
  assert.deepEqual(ids(api.planAIScoreBatches([newer, variety, old, expired], fixtureNow)),
    [expired.id, variety.id, old.id, newer.id]);
  assert.equal(api.isUsableAIScore(old, fixtureNow), true);
  assert.equal(api.isUsableAIScore(expired, fixtureNow), false);
});

test('two admission attempts cannot starve a large catalog; global cap counts every physical request', async () => {
  const { api, requests } = fixture(({ ids, schema }) => ok(ids, schema?.name === 'iyf_discovery' ? { ok: true } : {}));
  assert.equal((await api.aiEvaluateDiscovery(items(30))).length, 10);
  assert.equal(requests.length, 2);
  assert.equal((await api.aiScoreShows(items(150))).size, 140);
  assert.equal(requests.length, 16);
  assert.equal(api.aiRunStatus().stopReason, 'budget');
  assert.equal(api.aiRunStatus().missed, 10);
  api.resetAIRunState();
  assert.equal((await api.aiEvaluateDiscovery(items(5))).length, 5);
  assert.equal(api.aiRunStatus().requested, 1);
});

test('admission retries count individually and its deadline is independent of ordinary scoring', async () => {
  const { api, requests, timeouts } = fixture(({ ids, schema, elapse }) => {
    if (schema?.name === 'iyf_discovery') { elapse(60_000); return { ok: false, status: 500 }; }
    return ok(ids);
  });
  assert.equal((await api.aiEvaluateDiscovery(items(20))).length, 0);
  assert.equal(requests.length, 2);
  assert.equal(timeouts[1], 30_000);
  assert.equal((await api.aiScoreShows(items(10))).size, 10);
  assert.equal(requests.length, 3);
});

test('daily quota stops all lanes immediately but leaves a usable score intact', async () => {
  const { api, requests } = fixture(() => ({ status: 429, text: async () => 'daily quota' }));
  const [old] = items(1);
  Object.assign(old, {
    aiScoredAt: new Date(fixtureNow - 12 * DAY).toISOString(),
    aiScore: 73, aiScoreVersion: api.AI_SCORE_CACHE_VERSION, aiScoreInputHash: api.aiScoreInputHash(old),
  });
  await api.aiEvaluateDiscovery(items(20));
  assert.equal((await api.aiScoreShows([old])).size, 0);
  assert.equal(requests.length, 1);
  assert.equal(api.aiRunStatus().stopReason, 'quota');
  assert.equal(api.isUsableAIScore(old, fixtureNow), true);
  assert.equal(old.aiScore, 73);
});

test('each free-router request is bounded to one minute', async () => {
  const { api, timeouts } = fixture(({ ids }) => ok(ids));
  assert.equal((await api.aiScoreShows(items(10))).size, 10);
  assert.equal(timeouts[0], 60_000);
});

test('an output cutoff reduces the next scoring batches without retrying the same oversized request', async () => {
  const candidates = [...items(12), ...items(5, 'variety')];
  const { api, requests } = fixture(({ ids }) => ids.length > 5
    ? { ok: true, json: async () => ({ model: 'example/test:free', choices: [{ finish_reason: 'length', message: { content: '' } }] }) }
    : ok(ids));
  assert.equal((await api.aiScoreShows(candidates)).size, 17);
  assert.deepEqual(requests.map(request => request.ids.length), [10, 5, 5, 5, 2]);
  assert.equal(requests[2].name, 'iyf_variety_scores');
  assert.equal(api.aiRunStatus().missed, 0);
});

test('ordinary scoring stops starting new batches once the eight-minute shared budget is spent', async () => {
  for (const [minutes, expectedRequests] of [[7.5, 2], [9, 1]]) {
    const { api, requests } = fixture(({ ids, elapse, requests }) => {
      if (requests.length === 1) elapse(minutes * 60_000);
      return ok(ids);
    });
    await api.aiScoreShows(items(20));
    assert.equal(requests.length, expectedRequests, `${minutes} minutes spent on the first batch`);
    if (expectedRequests === 1) assert.equal(api.aiRunStatus().stopReason, 'budget');
  }
});
