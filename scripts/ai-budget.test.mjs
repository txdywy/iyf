import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { showGenres } from './show-facts.mjs';

const source = readFileSync(new URL('./scrape.mjs', import.meta.url), 'utf8');
const ai = source.slice(source.indexOf('const OPENROUTER_API'), source.indexOf('const AI_DESCRIPTION_CACHE_VERSION'));
const DAY = 86_400_000;
const fixtureNow = Date.parse('2026-12-04T00:00:00Z');
const ok = (ids, extra = {}) => ({
  ok: true, json: async () => ({ model: 'example/test:free', choices: [{
    message: { content: JSON.stringify({ results: ids.map(id => ({
      id, recommendationScore100: 80, recommendationLevel: 'strong', r: '测试理由', ...extra,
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
  const logs = [];
  const api = runInNewContext(ai + '\n({ planAIScoreBatches, aiScoreShows, aiEvaluateDiscovery, aiRunStatus, resetAIRunState, callModelsAPI, isUsableAIScore, aiScoreInputHash, AI_SCORE_CACHE_VERSION, setAIPreferredModel, preferredModel: () => _aiPreferredModel })', {
    Date: class extends Date { static now() { return now; } },
    DAY_MS: DAY, showGenres,
    AI_BATCH_DELAY: 1000,
    sleep: async ms => { now += ms; },
    safeText: (v, n) => String(v ?? '').trim().slice(0, n),
    safeNumber: v => Number(v) || 0,
    effectiveRating: show => show.rating ?? 0,
    sourceDescriptionForScoring: show => show.description ?? '',
    process: { env: { OPENROUTER_API_KEY: 'fixture-token' } },
    console: { log: line => logs.push(line), warn: line => logs.push(line) },
    setTimeout: (fn, ms) => { timeouts.push(ms); return timeouts.length; },
    clearTimeout() {},
    AbortController,
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      const { json_schema: schema } = body.response_format ?? {};
      const ids = schema?.schema.properties.results.items.properties.id.enum ?? [];
      requests.push({ maxTokens: body.max_tokens, name: schema?.name, ids: Array.from(ids), model: body.model, reasoning: body.reasoning });
      return handler({ ids, requests, schema, elapse: ms => { now += ms; } });
    },
  });
  return { api, requests, timeouts, logs };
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

const scoreRow = id => ({ id, recommendationScore100: 80, recommendationLevel: 'strong', r: '测试理由' });
// A reply cut off by max_tokens: `complete` rows are fully written, the next one stops mid-string.
const cutOff = (ids, complete, extra = {}) => {
  const text = JSON.stringify({ results: ids.map(scoreRow) });
  const cut = complete < ids.length ? text.indexOf(`{"id":"${ids[complete]}"`) + 12 : text.length - 2;
  return { ok: true, json: async () => ({ model: 'example/test:free', ...extra,
    choices: [{ finish_reason: 'length', message: { content: text.slice(0, cut) } }] }) };
};

test('rows completed before an output cutoff are kept and only the missing titles are asked again', async () => {
  const { api, requests, logs } = fixture(({ ids, requests }) => requests.length === 1 ? cutOff(ids, 7) : ok(ids));
  const scores = await api.aiScoreShows(items(10));
  assert.equal(scores.size, 10);
  assert.deepEqual(requests.map(request => request.ids.length), [10, 3], 'the seven salvaged titles are not requested again');
  assert.deepEqual(requests[1].ids, requests[0].ids.slice(7));
  assert.equal(api.aiRunStatus().missed, 0);
  const summary = logs.find(line => line.includes('评分汇总'));
  assert.match(summary, /应评分 10 部，新评分 10 部，沿用旧分 0 部，暂无 AI 分 0 部/u);
  assert.match(summary, /AI 请求累计 2 次，其中 1 次输出被截断，从截断输出中抢救 7 部/u);
});

test('repeated cutoffs keep shrinking the batch until replies fit, without counting as failed batches', async () => {
  const { api, requests } = fixture(({ ids }) => ids.length > 2 ? cutOff(ids, 0) : ok(ids));
  assert.equal((await api.aiScoreShows(items(10))).size, 10);
  assert.deepEqual(requests.map(request => request.ids.length), [10, 5, 3, 2, 2, 2, 2, 2]);
  assert.equal(api.aiRunStatus().stopReason, '');
  assert.equal(api.aiRunStatus().missed, 0);
});

test('a single title that is always cut off ends after its normal retries and keeps its usable old score', async () => {
  const { api, requests } = fixture(({ ids }) => cutOff(ids, 0));
  const [old] = items(1);
  Object.assign(old, {
    aiScoredAt: new Date(fixtureNow - 28 * DAY).toISOString(),
    aiScore: 73, aiScoreVersion: api.AI_SCORE_CACHE_VERSION, aiScoreInputHash: api.aiScoreInputHash(old),
  });
  assert.equal((await api.aiScoreShows([old])).size, 0);
  assert.equal(requests.length, 4, 'two attempts in the first pass and two in the retry pass, no endless loop');
  assert.equal(api.aiRunStatus().missed, 1);
  assert.equal(api.isUsableAIScore(old, fixtureNow), true);
});

test('a model seen thinking is asked to think less when called by name, but never through the router', async () => {
  const thinking = { usage: { completion_tokens: 3000, completion_tokens_details: { reasoning_tokens: 2600 } } };
  const { api, requests } = fixture(({ ids, requests }) => {
    const current = requests.at(-1);
    if (current.reasoning && requests.filter(request => request.reasoning).length === 1) return { ok: false, status: 400 };
    const reply = ok(ids);
    return { ok: true, json: async () => ({ ...(await reply.json()), model: 'example/thinker:free', ...thinking }) };
  });
  assert.equal((await api.aiScoreShows(items(40))).size, 40);
  assert.equal(requests[0].model, 'openrouter/free');
  assert.equal(requests[0].reasoning, undefined, 'the router request carries no reasoning parameter');
  assert.equal(requests[1].model, 'example/thinker:free');
  assert.deepEqual(requests[1].reasoning, { effort: 'low', exclude: true });
  assert.equal(requests[2].model, 'example/thinker:free', 'a model that only rejected the parameter stays pinned');
  assert.ok(requests.slice(2).every(request => request.reasoning === undefined),
    'a model that rejected the parameter is called without it for the rest of the run');
  assert.equal(requests.length, 5, 'four batches plus exactly one request lost to the rejected parameter');
});

test('salvaging a cut-off reply is not fooled by braces, brackets or quotes inside reasons', async () => {
  const tricky = '理由 "quoted" } ] { reason\\';
  const { api, requests } = fixture(({ ids, requests }) => {
    if (requests.length > 1) return ok(ids);
    const text = JSON.stringify({ results: ids.map(id => ({ ...scoreRow(id), r: tricky })) });
    return { ok: true, json: async () => ({ model: 'example/test:free',
      choices: [{ finish_reason: 'length', message: { content: text.slice(0, text.indexOf('reason', text.lastIndexOf('{"id"'))) } }] }) };
  });
  const scores = await api.aiScoreShows(items(4));
  assert.equal(scores.size, 4);
  assert.equal(requests[1].ids.length, 1, 'only the title cut off mid-reason is requested again');
  assert.deepEqual(Array.from(scores.values()).slice(0, 3).map(row => row.reason), Array(3).fill(tricky.trim()));
});

test('a pinned model that still spends the whole output on thinking after being asked to think less is unpinned', async () => {
  const thinker = 'example/overthinker:free';
  const { api, requests } = fixture(({ ids, requests }) => {
    if (requests.at(-1).model === thinker) return { ok: true, json: async () => ({ model: thinker,
      usage: { completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 4096 } },
      choices: [{ finish_reason: 'length', message: { content: '' } }] }) };
    const reply = ok(ids);
    return { ok: true, json: async () => ({ ...(await reply.json()), model: 'example/writer:free' }) };
  });
  api.setAIPreferredModel(thinker); // persisted by the previous run
  assert.equal((await api.aiScoreShows(items(12))).size, 12);
  const named = requests.filter(request => request.model === thinker);
  assert.equal(named.length, 2, 'one unlimited try, one try with the reasoning limit, then no more');
  assert.equal(named[0].reasoning, undefined);
  assert.deepEqual(named[1].reasoning, { effort: 'low', exclude: true });
  assert.deepEqual(named[1].ids, named[0].ids, 'the batch was not the problem, so it is not split before the model gets more room');
  assert.ok(named[1].maxTokens > named[0].maxTokens);
  assert.equal(api.preferredModel(), 'example/writer:free', 'the model that actually wrote results is pinned instead');
  api.setAIPreferredModel(thinker);
  assert.equal(api.preferredModel(), '', 'the overthinking model cannot be pinned again this run');
  api.resetAIRunState();
  api.setAIPreferredModel(thinker);
  assert.equal(api.preferredModel(), thinker, 'a later run gives it a fresh chance');
});

test('a model that writes most of its answer before a cutoff keeps its pin', async () => {
  const model = 'example/talker:free';
  const { api, requests } = fixture(({ ids, requests }) => {
    if (requests.length === 1) {
      const text = JSON.stringify({ results: ids.map(scoreRow) });
      return { ok: true, json: async () => ({ model, usage: { completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 1200 } },
        choices: [{ finish_reason: 'length', message: { content: text.slice(0, text.lastIndexOf('{"id"')) } }] }) };
    }
    const reply = ok(ids);
    return { ok: true, json: async () => ({ ...(await reply.json()), model }) };
  });
  api.setAIPreferredModel(model);
  assert.equal((await api.aiScoreShows(items(6))).size, 6);
  assert.ok(requests.every(request => request.model === model));
  assert.equal(api.preferredModel(), model);
});

test('batches grow back once a reply fits, so one bad reply does not leave the whole run at one title per request', async () => {
  const { api, requests } = fixture(({ ids, requests }) => requests.length === 1
    ? cutOff(ids, 1, { model: 'example/thinker:free' })
    : ok(ids));
  assert.equal((await api.aiScoreShows(items(40))).size, 40);
  assert.deepEqual(requests.map(request => request.ids.length), [10, 1, 2, 4, 5, 5, 5, 5, 5, 5, 2],
    'growth stops at half the size this model could not finish');
});

test('a model that needs room to think gets a larger output cap and then scores whole batches', async () => {
  const thinker = 'example/thinker:free';
  const { api, requests } = fixture(({ ids, requests }) => {
    const usage = { completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 4096 } };
    if (requests.at(-1).maxTokens <= 4096) return { ok: true, json: async () => ({ model: thinker, usage, choices: [{ finish_reason: 'length', message: { content: '' } }] }) };
    const reply = ok(ids);
    return { ok: true, json: async () => ({ ...(await reply.json()), model: thinker, usage }) };
  });
  api.setAIPreferredModel(thinker);
  assert.equal((await api.aiScoreShows(items(30))).size, 30);
  assert.deepEqual(requests.map(request => request.ids.length), [10, 10, 10, 10]);
  assert.equal(api.preferredModel(), thinker);
});

test('an English reason is never published, but an explicit admission decision still counts', async () => {
  const { api } = fixture(({ ids, schema }) => ok(ids, { r: 'Rom-com, 8.1, fun romance.', ...(schema.name === 'iyf_discovery' ? { ok: false } : {}) }));
  assert.equal((await api.aiScoreShows(items(2))).size, 0);
  const decisions = [];
  api.resetAIRunState();
  await api.aiEvaluateDiscovery(items(1), { onDecision: (show, decision) => decisions.push(decision) });
  assert.deepEqual(decisions.map(({ ok, reason }) => [ok, reason]), [[false, '']]);
});

test('admission leaves its second request to the router when the pinned model only thinks', async () => {
  const thinker = 'example/thinker:free';
  const { api, requests } = fixture(({ ids, requests }) => requests.at(-1).model === thinker
    ? { ok: true, json: async () => ({ model: thinker, usage: { completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 4096 } },
      choices: [{ finish_reason: 'length', message: { content: '' } }] }) }
    : ok(ids, { ok: true }));
  api.setAIPreferredModel(thinker);
  assert.equal((await api.aiEvaluateDiscovery(items(5))).length, 5);
  assert.deepEqual(requests.map(request => request.model), [thinker, 'openrouter/free']);
});

test('one row written under the old cap does not shrink batches once the model gets more room', async () => {
  const thinker = 'example/thinker:free';
  const usage = { completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 3900 } };
  const { api, requests } = fixture(({ ids, requests }) => requests.at(-1).maxTokens <= 4096
    ? cutOff(ids, 1, { model: thinker, usage })
    : ok(ids));
  api.setAIPreferredModel(thinker);
  assert.equal((await api.aiScoreShows(items(31))).size, 31);
  assert.deepEqual(requests.map(request => request.ids.length), [10, 10, 10, 10]);
});
