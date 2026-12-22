import { applyVerifiedKoreanDrama, loadKoreanDramaEvidence } from './korean-drama-sources.mjs';
import { publicShowFacts } from './show-facts.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';

const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');

function createApp(fetchImpl = async () => { throw new Error('unexpected fetch'); }, cachedData = null, cacheTimestamp = Date.now(), storage = {}, dateImpl = Date, warnings = []) {
  const elements = new Map();
  const document = { activeElement: null };
  const view = {
    scrollY: 0, innerHeight: 600,
    addEventListener() {}, matchMedia: () => ({ matches: true }),
    scrollBy(x, y) { this.scrollY += y; },
  };
  function element(id = '', value = '') {
    const attributes = new Map();
    const classes = new Set();
    const listeners = new Map();
    let html = '';
    let hidden = false;
    let display = '';
    const node = {
      id, value, textContent: '0', style: {}, hidden: false, children: [], dataset: {}, tabIndex: -1,
      htmlWrites: 0, appendWrites: 0,
      classList: {
        add(name) { classes.add(name); },
        remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
        toggle(name, force = !classes.has(name)) {
          if (force) classes.add(name);
          else classes.delete(name);
          return force;
        },
      },
      setAttribute(name, value) { attributes.set(name, String(value)); },
      getAttribute(name) { return attributes.get(name); },
      addEventListener(name, callback) { listeners.set(name, callback); },
      dispatch(name, event = {}) {
        const result = listeners.get(name)?.(event);
        return name === 'click' && typeof node.onclick === 'function' ? node.onclick(event) : result;
      },
      focus() { document.activeElement = node; },
      scrollIntoView() { node.scrolled = true; },
      contains(target) { return node === target || node.children.some(child => child.contains(target)); },
      querySelectorAll(selector) {
        if (selector === 'a[href]') return node.children.filter(child => child.tagName === 'A');
        return selector === '.card-drag' ? node.children.filter(child => child.className === 'card-drag') : [];
      },
      insertBefore(child, reference) {
        node.children = node.children.filter(item => item !== child);
        const index = reference ? node.children.indexOf(reference) : -1;
        node.children.splice(index < 0 ? node.children.length : index, 0, child);
      },
      appendChild(child) { node.insertBefore(child, null); },
      querySelector(selector) { return node.querySelectorAll(selector)[0] || null; },
      getBoundingClientRect: () => ({ top: 10000 }),
      insertAdjacentHTML(position, value) {
        assert.equal(position, 'beforeend');
        node.appendWrites++;
        html += value;
        node.children.push(...cards(value));
      },
    };
    const blurHiddenDescendant = () => {
      if (node.contains(document.activeElement)) document.activeElement = document.body;
    };
    Object.defineProperty(node, 'hidden', {
      get: () => hidden,
      set(value) {
        hidden = Boolean(value);
        if (hidden) blurHiddenDescendant();
      },
    });
    Object.defineProperty(node.style, 'display', {
      get: () => display,
      set(value) {
        display = value;
        if (display === 'none') blurHiddenDescendant();
      },
    });
    const cards = value => Array.from(value.matchAll(/<article\b[\s\S]*?<\/article>/gu), ([markup]) => {
      const card = element();
      card.children = Array.from(markup.matchAll(/<a\b[^>]*href="([^"]+)"/gu), ([, href]) => {
        const link = element();
        link.tagName = 'A';
        link.setAttribute('href', href.replace(/&amp;/gu, '&'));
        return link;
      });
      card.dataset.markKey = markup.match(/<article\b[^>]*data-mark-key="([^"]*)"/u)?.[1];
      card.parentNode = node;
      card.closest = selector => selector === '.show-card' ? card : null;
      Object.defineProperty(card, 'nextSibling', { get: () => node.children[node.children.indexOf(card) + 1] || null });
      if (markup.includes('class="card-drag"')) {
        const handle = element();
        handle.className = 'card-drag';
        handle.closest = selector => selector === '.card-drag' ? handle : selector === '.show-card' ? card : null;
        card.children.push(handle);
      }
      card.getBoundingClientRect = () => {
        const top = 700 + node.children.indexOf(card) * 100 - view.scrollY;
        return { top, bottom: top + 100 };
      };
      return card;
    });
    Object.defineProperty(node, 'innerHTML', {
      get: () => html,
      set(value) {
        node.htmlWrites++;
        if (node.contains(document.activeElement)) document.activeElement = document.body;
        html = value;
        node.children = cards(value);
      },
    });
    return node;
  }
  document.body = element('body');
  for (const id of [
    'showGrid', 'loading', 'empty', 'emptyMessage', 'emptyAction', 'loadMore', 'loadMoreButton',
    'loadMoreStatus', 'resetFilters', 'resultSummary', 'statTotal', 'statOngoing', 'statComplete',
    'statHighScore', 'updateInfo', 'yearTabLabel', 'varietyYearTabLabel', 'mainContent',
    'filterToggle', 'playableFilterGroup', 'quickFilters', 'pickShow', 'categories', 'moreTabs', 'app',
  ]) elements.set(id, element(id));
  elements.set('filterPlayable', Object.assign(element('filterPlayable'), { checked: false }));
  for (const [id, value] of [['filterStatus', 'all'], ['filterScore', '0'], ['sortBy', 'recommend'], ['searchInput', '']]) {
    elements.set(id, element(id, value));
  }
  elements.get('empty').children = [elements.get('emptyMessage'), elements.get('emptyAction')];
  elements.get('loadMore').children = [elements.get('loadMoreStatus'), elements.get('loadMoreButton')];
  const tabs = ['korean', 'hot', 'year', 'varietyYear', 'variety', 'new', 'classic', 'tvmaze'].map(name => {
    const node = element(`tab-${name}`);
    node.dataset.tab = name;
    return node;
  });
  Object.assign(document, {
    getElementById: id => elements.get(id) || tabs.find(tab => tab.id === id) || null,
    querySelectorAll: selector => selector === '.tab' ? tabs : [],
    addEventListener() {},
    createElement: () => element(),
  });
  const location = { href: 'https://example.test/#korean', search: '', hash: '#korean' };
  let savedData = cachedData;
  let savedAt = cacheTimestamp;
  let savedIncomplete = false;
  let cacheWrites = 0;
  const DATA_CACHE_KEY = 'iyf:shows-cache:v3';
  const otherStorage = storage instanceof Map ? storage : new Map(Object.entries(storage));
  const context = vm.createContext({
    console: { ...console, warn: (...args) => warnings.push(args) }, document, location, URL, URLSearchParams, AbortController, Date: dateImpl, fetch: fetchImpl,
    setTimeout, clearTimeout, setInterval, clearInterval,
    window: view,
    history: {
      pushes: 0,
      state: null,
      replaceState(state, unused, path) {
        this.state = state;
        const url = new URL(path, location.href);
        Object.assign(location, { href: url.href, search: url.search, hash: url.hash });
      },
      pushState(state, unused, path) {
        this.pushes++;
        this.replaceState(state, unused, path);
      },
    },
    localStorage: {
      get length() { return otherStorage.size; },
      key: index => [...otherStorage.keys()][index],
      getItem: key => key !== DATA_CACHE_KEY ? (otherStorage.get(key) ?? null)
        : savedData ? JSON.stringify({ version: 3, cachedAt: savedAt, data: savedData, incomplete: savedIncomplete }) : null,
      setItem(key, value) {
        if (key !== DATA_CACHE_KEY) { otherStorage.set(key, value); return; }
        cacheWrites++; ({ data: savedData, cachedAt: savedAt, incomplete: savedIncomplete } = JSON.parse(value));
      },
    },
  });
  vm.runInContext(app.replace(/\}\)\(\);\s*$/u, `
    globalThis.helpers = {
      init, loadData, switchTab, applyFilters, bindTabs, bindFilters, bindContentNavigation, bindLoadMore, loadMoreShows, getDataFreshness,
      toFiniteNumber, safeExternalUrl, escapeHtml, formatVarietyStatus, renderCard, isShowDataset, isDetailDataset, handleUrlStateChange,
      bindCardActions, bindQuickFilters, updateQuickFilters, getShowMark, setMark, getMarkKey, bindWantReorder,
      renderDetail, openDetail, syncDetailFromUrl, bindDetail, getDetailShareUrl, toggleCardMark, findShowById, refreshExpiredSchedule,
      setAllData: value => { allData = value; migrateMarks(); updateHotTabVisibility(); },
      setTVmazeCache: shows => {
        _tvmazeCache = shows; _tvmazeCachedAt = Date.now(); _tvmazeCacheDate = getScheduleDateKey();
      },
    };
  })();`), context, { timeout: 1000 });
  return {
    helpers: context.helpers, elements: Object.fromEntries(elements), document, view, location, history: context.history, tabs,
    getSavedData: () => savedData, getSavedIncomplete: () => savedIncomplete === true, getCacheWrites: () => cacheWrites, otherStorage,
  };
}

function snapshot(count = 1) {
  return {
    lastUpdated: new Date().toISOString(),
    koreanDramas: Array.from({ length: count }, (_, index) => ({ id: `show-${index}`, title: `剧目${index}` })),
    chineseVariety: [{ id: 'variety', title: '综艺' }],
  };
}

for (const sourceSize of ['original', 'w500']) {
  test(`TMDB ${sourceSize} posters have enough candidate pixels for a desktop 2x display`, async () => {
    const data = snapshot();
    data.koreanDramas[0].coverImg = `https://image.tmdb.org/t/p/${sourceSize}/retina.jpg`;
    const client = createApp(async () => ({ ok: true, json: async () => data }));
    await client.helpers.loadData();
    const markup = client.elements.showGrid.innerHTML;
    const srcset = markup.match(/srcset="([^"]+)"/u)?.[1] || '';
    const candidates = srcset.split(',').map(value => value.trim().split(/\s+/u));
    const retina = candidates.find(([, width]) => parseInt(width, 10) >= 374 * 2);
    assert.ok(retina, 'src=/original is not a fallback candidate when width-based srcset is present');
    assert.equal(retina[0], 'https://image.tmdb.org/t/p/w780/retina.jpg');
    assert.ok(candidates.some(([, width]) => width === '185w'), 'small screens retain a lightweight candidate');
  });
}

const malformedRecommendationFields = {
  year: data => { data.koreanDramas[0].year = { toString: 'broken' }; },
  totalEpisodes: data => { Object.assign(data.koreanDramas[0], { isComplete: true, totalEpisodes: { toString: 'broken' } }); },
  currentEpisode: data => { data.koreanDramas[0].currentEpisode = { toString: 'broken' }; },
  airDate: data => { data.koreanDramas[0].airDate = { toString: 'broken' }; },
  score: data => { data.koreanDramas[0].score = []; },
  playCount: data => { data.koreanDramas[0].playCount = {}; },
  completeFlag: data => { data.koreanDramas[0].isComplete = 'false'; },
  titleAliases: data => { data.koreanDramas[0].titleAliases = [{ toString: 'broken' }]; },
  publicId: data => { data.koreanDramas[0].publicId = `broken-${String.fromCharCode(0xD800)}`; },
  statistics: data => { data.stats = { koreanDramas: { toString: 'broken' } }; },
  description: data => { data.koreanDramas[0].description = { toString: 'broken' }; },
};

for (const [field, damage] of Object.entries(malformedRecommendationFields)) {
  test(`malformed recommendation ${field} is skipped without hiding the other programmes`, async () => {
    const data = snapshot(2);
    damage(data);
    const warnings = [];
    const client = createApp(async () => ({ ok: true, json: async () => structuredClone(data) }), null, Date.now(), {}, Date, warnings);
    await client.helpers.loadData();
    assert.doesNotMatch(client.elements.updateInfo.textContent, /推荐数据加载失败/u, 'one bad row must not fail the whole page');
    assert.match(client.elements.showGrid.innerHTML, /剧目1/u, 'valid programmes stay visible');
    const saved = client.getSavedData();
    const rowDamaged = field !== 'statistics';
    assert.equal(saved.koreanDramas.length, rowDamaged ? 1 : 2, 'only the malformed row is dropped');
    assert.equal(saved.koreanDramas.some(show => show.id === 'show-0'), !rowDamaged);
    if (!rowDamaged) assert.equal(saved.stats, undefined, 'unusable statistics are dropped');
    assert.equal(warnings.length, 1, 'the skipped data is reported once in the console');
  });

  test(`malformed cached recommendation ${field} cannot prevent network recovery`, async () => {
    const malformed = snapshot();
    damage(malformed);
    const recovered = snapshot();
    recovered.koreanDramas[0].title = '坏缓存恢复节目';
    let calls = 0;
    const client = createApp(async () => { calls++; return { ok: true, json: async () => structuredClone(recovered) }; }, malformed);
    await assert.doesNotReject(client.helpers.loadData());
    assert.equal(calls, 1);
    assert.match(client.elements.showGrid.innerHTML, /坏缓存恢复节目/u);
    assert.equal(client.getSavedData().koreanDramas[0].title, '坏缓存恢复节目');
  });
}

test('a partially damaged response preserves the complete cached detail, share URL and cache', async () => {
  const cached = snapshot(2);
  const partial = structuredClone(cached);
  partial.koreanDramas[0].totalEpisodes = 'invalid';
  const client = createApp(async () => ({ ok: true, json: async () => partial }), cached);
  const { dialog, content } = detailDialog(client);
  client.history.replaceState(null, '', '/?show=show-0#korean');
  await client.helpers.loadData();
  assert.equal(dialog.open, true);
  assert.match(content.innerHTML, /剧目0/u);
  assert.equal(client.location.search, '?show=show-0');
  assert.equal(client.getCacheWrites(), 0);
  assert.deepEqual(client.getSavedData(), cached);
});

test('a partial cold response and its cached copy do not confirm that a shared programme is gone', async () => {
  const full = snapshot(2);
  const partial = structuredClone(full);
  partial.koreanDramas[0].score = [];
  let response = partial;
  const client = createApp(async () => ({ ok: true, json: async () => response }));
  const { dialog } = detailDialog(client);
  client.history.replaceState(null, '', '/?show=show-0#korean');
  await client.helpers.loadData();
  assert.equal(dialog.open, false);
  assert.equal(client.location.search, '?show=show-0');
  assert.match(client.elements.showGrid.innerHTML, /剧目1/u);

  response = full;
  await client.helpers.loadData();
  assert.equal(dialog.open, true);
  assert.equal(client.getSavedData().koreanDramas.length, 2);
});

test('an identical complete response promotes a partial cache and immediately renders migrated marks', async () => {
  const full = snapshot();
  full.koreanDramas[0].legacyIds = ['old-id'];
  let response = { ...full, stats: { koreanDramas: {} } };
  const client = createApp(async () => ({ ok: true, json: async () => response }), null, Date.now(), {
    'iyf:mark:v2:id:old-id': JSON.stringify({ kind: 'want', at: 10 }),
  });
  client.history.replaceState(null, '', '/#mine');
  await client.helpers.init();
  assert.equal(client.getSavedIncomplete(), true);
  assert.equal(client.elements.showGrid.children.length, 0);
  response = full;
  await client.helpers.loadData();
  assert.equal(client.getSavedIncomplete(), false);
  assert.match(client.elements.showGrid.innerHTML, /剧目0/u);
  assert.equal(client.helpers.getShowMark(full.koreanDramas[0]), 'want');
});

test('a cache rendering failure still reaches the network and restores usable content', async () => {
  const cached = snapshot();
  const fresh = snapshot();
  fresh.koreanDramas[0].title = '渲染恢复节目';
  let calls = 0;
  const client = createApp(async () => { calls++; return { ok: true, json: async () => structuredClone(fresh) }; }, cached);
  const toggle = client.elements.showGrid.classList.toggle;
  let failed = false;
  client.elements.showGrid.classList.toggle = (...args) => {
    if (!failed) { failed = true; throw new Error('transient cached render failure'); }
    return toggle(...args);
  };
  await assert.doesNotReject(client.helpers.loadData());
  assert.equal(calls, 1);
  assert.match(client.elements.showGrid.innerHTML, /渲染恢复节目/u);
});

test('a structured release date cannot be cached before newest sorting consumes it', async () => {
  const malformed = snapshot(2);
  malformed.koreanDramas[0].airDate = { toString: 'broken' };
  Object.assign(malformed.koreanDramas[1], { title: '日期正常节目', airDate: '2026-10-30' });
  const client = createApp(async () => ({ ok: true, json: async () => structuredClone(malformed) }));
  await client.helpers.loadData();
  client.elements.sortBy.value = 'newest';
  assert.doesNotThrow(() => client.helpers.applyFilters(), 'changing sort must not discover an unusable date already accepted into the snapshot');
  assert.deepEqual(client.getSavedData().koreanDramas.map(show => show.id), ['show-1'], 'the unusable row never reaches the cache');
  assert.match(client.elements.showGrid.innerHTML, /日期正常节目/u);
});

test('a response whose recommendation rows are all unusable still fails and recovers on retry', async () => {
  const malformed = snapshot(2);
  for (const show of [...malformed.koreanDramas, ...malformed.chineseVariety]) show.score = [];
  const recovered = snapshot(2);
  recovered.koreanDramas[0].title = '网络恢复节目';
  let calls = 0;
  const client = createApp(async () => ({ ok: true, json: async () => structuredClone(++calls === 1 ? malformed : recovered) }));
  await client.helpers.loadData();
  assert.match(client.elements.updateInfo.textContent, /推荐数据加载失败/u);
  assert.equal(client.getSavedData(), null, 'unusable network data must not enter local storage');
  await assert.doesNotReject(client.helpers.loadData());
  assert.equal(calls, 2);
  assert.match(client.elements.showGrid.innerHTML, /网络恢复节目/u);
  assert.equal(client.getSavedData().koreanDramas.length, 2);
});

test('a failed network render does not persist the snapshot before a retry succeeds', async () => {
  const fresh = snapshot();
  let calls = 0;
  const client = createApp(async () => { calls++; return { ok: true, json: async () => structuredClone(fresh) }; });
  const toggle = client.elements.showGrid.classList.toggle;
  let failed = false;
  client.elements.showGrid.classList.toggle = (...args) => {
    if (!failed) { failed = true; throw new Error('transient network render failure'); }
    return toggle(...args);
  };
  await client.helpers.loadData();
  assert.equal(client.getSavedData(), null);
  assert.match(client.elements.updateInfo.textContent, /推荐数据加载失败/u);
  await client.helpers.loadData();
  assert.equal(calls, 2);
  assert.match(client.elements.showGrid.innerHTML, /剧目0/u);
  assert.equal(client.getSavedData().koreanDramas.length, 1);
});

test('a failed background render rolls back the list, detail revision, and pending mark migrations', async () => {
  const cached = snapshot();
  cached.detailRevision = 'a'.repeat(64);
  Object.assign(cached.koreanDramas[0], { title: '缓存节目', detailIndex: 0 });
  const fresh = snapshot();
  fresh.detailRevision = 'b'.repeat(64);
  Object.assign(fresh.koreanDramas[0], { title: '网络节目', detailIndex: 0, legacyIds: ['retired'] });
  const storage = {
    'iyf:show-details:v1': JSON.stringify({ detailRevision: cached.detailRevision, details: [{ description: '缓存里的节目简介' }] }),
    'iyf:mark:v2:id:retired': JSON.stringify({ kind: 'want', at: 5 }),
  };
  let finishFetch;
  const client = createApp(() => new Promise(resolve => { finishFetch = resolve; }), cached, Date.now(), storage);
  const { content } = detailDialog(client);
  const pending = client.helpers.loadData();
  const toggle = client.elements.showGrid.classList.toggle;
  let failed = false;
  client.elements.showGrid.classList.toggle = (...args) => {
    if (!failed) { failed = true; throw new Error('background render failure'); }
    return toggle(...args);
  };
  finishFetch({ ok: true, json: async () => fresh });
  await pending;
  assert.match(client.elements.updateInfo.textContent, /展示本地缓存/u);
  client.helpers.switchTab('variety');
  client.helpers.switchTab('korean');
  assert.match(client.elements.showGrid.innerHTML, /缓存节目/u);
  assert.doesNotMatch(client.elements.showGrid.innerHTML, /网络节目/u);
  assert.equal(client.helpers.openDetail(client.helpers.findShowById('show-0')), true);
  assert.match(content.innerHTML, /缓存里的节目简介/u);
  assert.equal(client.getSavedData().detailRevision, cached.detailRevision);
  assert.equal(client.otherStorage.get('iyf:mark:v2:id:retired'), storage['iyf:mark:v2:id:retired']);
  assert.equal(client.otherStorage.has('iyf:mark:v2:id:show-0'), false);
});

test('an invalid background response preserves the validated cached snapshot and its reading position', async () => {
  const cached = snapshot(30);
  const malformed = snapshot();
  malformed.koreanDramas = { toString: 'broken' };
  let finishFetch;
  const client = createApp(() => new Promise(resolve => { finishFetch = resolve; }), cached);
  const pending = client.helpers.loadData();
  const first = client.elements.showGrid.children[0];
  client.view.scrollY = 500;
  first.focus();
  finishFetch({ ok: true, json: async () => malformed });
  await pending;
  assert.equal(client.elements.showGrid.children.length, 24);
  assert.equal(client.elements.showGrid.children[0], first);
  assert.equal(client.document.activeElement, first);
  assert.equal(client.view.scrollY, 500);
  assert.equal(client.getSavedData().koreanDramas.length, 30);
  assert.match(client.elements.updateInfo.textContent, /网络更新失败，展示本地缓存/u);
  client.helpers.switchTab('variety');
  assert.match(client.elements.showGrid.innerHTML, /综艺/u);
});

test('recommendation validation keeps minimal rows and nullable optional metadata renderable', async () => {
  const data = snapshot();
  Object.assign(data.koreanDramas[0], {
    year: 0, score: 0, playCount: 0, recommendScore: 0, aiScore: null,
    currentEpisode: null, totalEpisodes: null, isComplete: false, isSerial: false,
    actor: null, contentType: null, description: null, descriptionSource: null,
    titleAliases: null, coverImg: null, yfspUrl: null, primaryUrl: null,
  });
  data.stats = { koreanDramas: 1, chineseVariety: 1 };
  const client = createApp(async () => ({ ok: true, json: async () => data }));
  await client.helpers.loadData();
  assert.match(client.elements.showGrid.innerHTML, /剧目0/u);
  assert.equal(client.elements.showGrid.children.length, 1);
  assert.equal(client.elements.empty.style.display, 'none');
});

test('unchanged filter results retain card nodes, poster state and focused links', () => {
  const { helpers, elements, document } = createApp();
  const data = snapshot(30);
  data.koreanDramas.forEach(show => { show.tmdbUrl = 'https://www.themoviedb.org/tv/1'; });
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  const first = elements.showGrid.children[0];
  const focused = first.children[0];
  focused.focus();
  first.posterState = 'decoded or fallback';
  const writes = elements.showGrid.htmlWrites;
  helpers.applyFilters();
  assert.equal(elements.showGrid.htmlWrites, writes, 'an identical result must not replace the grid');
  assert.equal(elements.showGrid.children[0], first);
  assert.equal(first.posterState, 'decoded or fallback');
  assert.equal(document.activeElement, focused);
});

test('a no-op filter between progressive batches still appends and retains earlier cards', () => {
  const { helpers, elements } = createApp();
  helpers.setAllData(snapshot(70));
  helpers.switchTab('korean', { animate: false });
  const first = elements.showGrid.children[0];
  helpers.applyFilters();
  assert.equal(helpers.loadMoreShows(), true);
  assert.equal(elements.showGrid.children.length, 48);
  assert.equal(elements.showGrid.children[0], first);
  assert.equal(elements.showGrid.appendWrites, 1);
});

test('changed snapshots and changed recommendation scales invalidate retained card markup', () => {
  const { helpers, elements } = createApp();
  const data = snapshot(2);
  Object.assign(data.koreanDramas[0], { score: 9, recommendScore: 50 });
  Object.assign(data.koreanDramas[1], { score: 9, recommendScore: 40 });
  elements.filterScore.value = '9';
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  const original = elements.showGrid.children[0];
  assert.match(elements.showGrid.innerHTML, /相对推荐度 100%/u);
  // 对象相同但新快照的分类最大值变了，不能复用旧的相对推荐度。
  data.koreanDramas.push({ id: 'outside', title: '筛选外', score: 1, recommendScore: 100 });
  helpers.switchTab('korean', { animate: false });
  assert.notEqual(elements.showGrid.children[0], original);
  assert.match(elements.showGrid.innerHTML, /相对推荐度 50%/u);
  const next = elements.showGrid.children[0];
  helpers.setAllData({ ...data, koreanDramas: data.koreanDramas.map(show => ({ ...show, title: `${show.title} 已更新` })) });
  helpers.switchTab('korean', { animate: false });
  assert.notEqual(elements.showGrid.children[0], next);
  assert.match(elements.showGrid.innerHTML, /已更新/u);
});

test('an equal background response retains snapshot identity for the next local filter', async () => {
  const data = snapshot(30);
  const { helpers, elements } = createApp(async () => ({ ok: true, json: async () => structuredClone(data) }), data);
  await helpers.loadData();
  const first = elements.showGrid.children[0];
  const writes = elements.showGrid.htmlWrites;
  helpers.applyFilters();
  assert.equal(elements.showGrid.children[0], first);
  assert.equal(elements.showGrid.htmlWrites, writes);
});

test('cached remote cards replace skeletons even when the card count is identical', async () => {
  const { helpers, elements } = createApp();
  helpers.setAllData(snapshot());
  helpers.setTVmazeCache(Array.from({ length: 4 }, (_, index) => ({ id: index + 1, name: `时间表${index}`, status: 'Running' })));
  await helpers.switchTab('tvmaze');
  await helpers.switchTab('tvmaze');
  assert.equal(elements.showGrid.children.length, 4);
  assert.doesNotMatch(elements.showGrid.innerHTML, /skeleton-card/u);
  assert.match(elements.showGrid.innerHTML, /时间表0/u);
});

for (const cached of [false, true]) {
  test(`initial ${cached ? 'cached' : 'network'} recommendations appear without entrance animation or counting delay`, async () => {
    const data = snapshot(30);
    const { helpers, elements, view } = createApp(async () => ({ ok: true, json: async () => structuredClone(data) }), cached ? data : null);
    view.matchMedia = () => ({ matches: false });
    await helpers.loadData();
    assert.equal(elements.showGrid.classList.contains('animate'), false);
    assert.equal(Number(elements.statTotal.textContent), 30);
    assert.equal(elements.showGrid.children.length, 24);
  });
}

test('current-year filtering scans dataset years linearly rather than once per show', () => {
  const { helpers, elements } = createApp();
  const year = new Date().getFullYear();
  const data = snapshot(1000);
  data.chineseVariety = snapshot(1000).koreanDramas.map(show => ({ ...show, id: `variety-${show.id}` }));
  let reads = 0;
  const rows = [...data.koreanDramas, ...data.chineseVariety];
  rows.forEach((show, index) => Object.defineProperty(show, 'year', { get() { reads++; return index === rows.length - 1 ? year : year - 1; } }));
  helpers.setAllData(data);
  helpers.switchTab('year', { animate: false });
  assert.equal(elements.showGrid.children.length, 24, 'dramas fall back independently when only variety has a current-year item');
  assert.ok(reads <= 6000, `year selection should be linear, got ${reads} reads for ${rows.length} shows`);
});

test('rendering one card batch computes the dataset year once for the batch', () => {
  const { helpers, elements } = createApp();
  const year = new Date().getFullYear();
  const data = snapshot(1000);
  data.chineseVariety = snapshot(1000).koreanDramas.map(show => ({ ...show, id: `variety-${show.id}` }));
  let reads = 0;
  const rows = [...data.koreanDramas, ...data.chineseVariety];
  rows.forEach((show, index) => Object.defineProperty(show, 'year', { get() { reads++; return index === rows.length - 1 ? year : year - 1; } }));
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  assert.equal(elements.showGrid.children.length, 24);
  assert.ok(reads <= 6000, `one batch must not rescan all years for every card, got ${reads} reads`);
});

function scrollableTabGeometry({ document, view }) {
  const tabs = document.querySelectorAll('.tab');
  let scrollLeft = 0;
  const container = { getBoundingClientRect: () => ({ left: 10, right: 330 }) };
  Object.defineProperty(container, 'scrollLeft', {
    get: () => scrollLeft,
    set(value) { scrollLeft = Math.max(0, Math.min(604, value)); },
  });
  view.getComputedStyle = () => ({ paddingLeft: '20px', paddingRight: '44px' });
  tabs.forEach(tab => {
    tab.parentElement = container;
    tab.getBoundingClientRect = () => {
      const visibleTabs = tabs.filter(item => !item.hidden);
      const left = 30 + visibleTabs.indexOf(tab) * 110 - scrollLeft;
      return { left, right: left + (tab === visibleTabs.at(-1) ? 200 : 96) };
    };
    tab.scrollIntoView = () => { view.scrollY -= 429.5; };
    tab.focus = options => {
      document.activeElement = tab;
      if (!options?.preventScroll) view.scrollY -= 100;
    };
  });
  return { tabs, container, visibleLeft: 30, visibleRight: 286 };
}

test('repeated activation of the focused sticky tab preserves the page reading position', () => {
  const app = createApp();
  const { helpers, elements, document, view } = app;
  const { tabs } = scrollableTabGeometry(app);
  const data = snapshot(30);
  data.chineseVariety = data.koreanDramas.map(show => ({ ...show, id: `variety-${show.id}` }));
  helpers.setAllData(data);
  helpers.switchTab('variety', { animate: false, scrollToTab: false });
  helpers.bindTabs();
  const varietyTab = tabs.find(tab => tab.dataset.tab === 'variety');
  varietyTab.focus({ preventScroll: true });
  view.scrollY = 3182;
  varietyTab.dispatch('click');
  varietyTab.dispatch('click');
  assert.equal(document.activeElement, varietyTab);
  assert.equal(elements.showGrid.children.length, 24);
  assert.equal(view.scrollY, 3182, 'activating a sticky tab must not scroll the root document');
});

test('activating an already visible tab leaves horizontal and vertical scroll unchanged', () => {
  const app = createApp();
  const { helpers, view } = app;
  const { tabs, container } = scrollableTabGeometry(app);
  helpers.setAllData(snapshot());
  helpers.bindTabs();
  const yearTab = tabs.find(tab => tab.dataset.tab === 'year');
  yearTab.focus({ preventScroll: true });
  view.scrollY = 2200;
  yearTab.dispatch('click');
  assert.equal(container.scrollLeft, 0);
  assert.equal(view.scrollY, 2200);
});

test('switching to another category starts at the results while repeated activation keeps the reading position', () => {
  const app = createApp();
  const { helpers, elements } = app;
  const { tabs } = scrollableTabGeometry(app);
  helpers.setAllData(snapshot());
  helpers.bindTabs();
  elements.mainContent.getBoundingClientRect = () => ({ top: -1800 });
  elements.mainContent.scrolled = false;
  tabs[0].dispatch('click');
  assert.equal(elements.mainContent.scrolled, false, 'activating the current tab must not move the page');
  tabs.find(tab => tab.dataset.tab === 'variety').dispatch('click');
  assert.equal(elements.mainContent.scrolled, true, 'a new category must not open in the middle of its result list');
  elements.mainContent.scrolled = false;
  elements.mainContent.getBoundingClientRect = () => ({ top: 400 });
  tabs.find(tab => tab.dataset.tab === 'new').dispatch('click');
  assert.equal(elements.mainContent.scrolled, false, 'results already below the sticky tabs need no jump');
});

test('tab keyboard navigation reveals both overflow edges without moving the page', () => {
  const app = createApp();
  const { helpers, document, view } = app;
  const { tabs, container, visibleLeft, visibleRight } = scrollableTabGeometry(app);
  helpers.setAllData(snapshot());
  helpers.setTVmazeCache([{ id: 1, name: '已缓存的时间表' }]);
  helpers.bindTabs();
  tabs[0].focus({ preventScroll: true });
  view.scrollY = 2400;
  for (const [key, expectedTab] of [['End', tabs.at(-1)], ['Home', tabs[0]], ['ArrowLeft', tabs.at(-1)], ['ArrowRight', tabs[0]]]) {
    let prevented = false;
    document.activeElement.dispatch('keydown', { key, preventDefault() { prevented = true; } });
    assert.ok(prevented);
    assert.equal(document.activeElement, expectedTab);
    assert.equal(expectedTab.getAttribute('aria-selected'), 'true');
    const bounds = expectedTab.getBoundingClientRect();
    assert.ok(bounds.left >= visibleLeft && bounds.right <= visibleRight, `${key} must reveal the whole focused tab inside the padded viewport`);
    assert.equal(view.scrollY, 2400, `${key} must preserve the root scroll position`);
    assert.equal(container.scrollLeft, expectedTab === tabs[0] ? 0 : 604);
  }
});

test('content navigation tracks the measured sticky tab height through ResizeObserver', () => {
  const { helpers, document, view } = createApp();
  let tabHeight = 69.2;
  const tabs = { getBoundingClientRect: () => ({ height: tabHeight }) };
  const rootProperties = new Map();
  let onResize;
  let observedElement;
  document.querySelector = selector => selector === '.tabs' ? tabs : null;
  document.documentElement = { style: { setProperty: (name, value) => rootProperties.set(name, value) } };
  view.ResizeObserver = class {
    constructor(callback) { onResize = callback; }
    observe(element) { observedElement = element; }
  };
  helpers.bindContentNavigation();
  assert.equal(rootProperties.get('--tabs-scroll-offset'), '70px');
  assert.equal(observedElement, tabs);
  tabHeight = 91.4;
  onResize([]);
  assert.equal(rootProperties.get('--tabs-scroll-offset'), '92px', 'resizing or wrapping tabs must update the scroll clearance');
});

test('content navigation updates sticky tab clearance on window resize without ResizeObserver', () => {
  const { helpers, document, view } = createApp();
  let tabHeight = 65.1;
  const tabs = { getBoundingClientRect: () => ({ height: tabHeight }) };
  const rootProperties = new Map();
  const listeners = new Map();
  document.querySelector = selector => selector === '.tabs' ? tabs : null;
  document.documentElement = { style: { setProperty: (name, value) => rootProperties.set(name, value) } };
  view.addEventListener = (name, callback) => listeners.set(name, callback);
  helpers.bindContentNavigation();
  assert.equal(rootProperties.get('--tabs-scroll-offset'), '66px');
  tabHeight = 100.9;
  listeners.get('resize')();
  assert.equal(rootProperties.get('--tabs-scroll-offset'), '101px');
});

test('clearing filters keeps keyboard focus in the search input after the reset button disappears', () => {
  const { helpers, elements, document, view } = createApp();
  helpers.setAllData(snapshot(30));
  helpers.bindFilters();
  helpers.switchTab('korean', { animate: false });
  elements.filterScore.value = '8';
  elements.filterScore.dispatch('change');
  assert.equal(elements.resetFilters.hidden, false);
  elements.resetFilters.focus();
  view.scrollY = 350;
  elements.resetFilters.dispatch('click');
  assert.equal(elements.filterScore.value, '0');
  assert.equal(elements.resetFilters.hidden, true);
  assert.equal(elements.showGrid.children.length, 24);
  assert.equal(document.activeElement, elements.searchInput);
  assert.equal(view.scrollY, 350, 'clearing filters should not jump away from the controls');
});

test('an earlier search debounce cannot filter unfinished IME composition text', async () => {
  const { helpers, elements } = createApp();
  helpers.setAllData(snapshot(2));
  helpers.bindFilters();
  helpers.switchTab('korean', { animate: false });
  const search = elements.searchInput;
  search.value = '剧目0';
  search.dispatch('input', { isComposing: false });
  await new Promise(resolve => setTimeout(resolve, 120));

  search.dispatch('compositionstart');
  search.value = '未完成拼音';
  search.dispatch('input', { isComposing: true });
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(elements.showGrid.children.length, 2, 'the previous timer must be cancelled when composition starts');

  search.value = '剧目1';
  search.dispatch('compositionend');
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(elements.showGrid.children.length, 1, 'the committed query is applied after composition ends');
  assert.match(elements.showGrid.innerHTML, /剧目1/u);
});

test('retrying recommendations moves focus from the disappearing retry button into the main content', async () => {
  let attempt = 0;
  let resolveRetry;
  const { helpers, elements, document, view } = createApp(() => {
    if (++attempt === 1) return Promise.reject(new Error('offline'));
    return new Promise(resolve => { resolveRetry = resolve; });
  });
  await helpers.loadData();
  elements.emptyAction.focus();
  view.scrollY = 450;
  const pending = elements.emptyAction.dispatch('click');
  const pendingFocus = document.activeElement;
  const pendingDisplay = elements.empty.style.display;
  const pendingBusy = elements.showGrid.getAttribute('aria-busy');
  resolveRetry({ ok: true, json: async () => snapshot() });
  await pending;
  assert.equal(pendingDisplay, 'none');
  assert.equal(pendingBusy, 'true');
  assert.equal(pendingFocus, elements.mainContent);
  assert.equal(document.activeElement, elements.mainContent);
  assert.equal(view.scrollY, 450, 'retrying should preserve the current reading position');
});

for (const source of ['recommendations', 'schedule']) {
  for (const focusRetry of [false, true]) {
    if (source === 'recommendations' && focusRetry) continue;
    test(`retrying ${source} ${focusRetry ? 'retains reachable keyboard focus' : 'preserves focus in another control'}`, async () => {
      let retrying = false;
      let resolveRetry;
      const { helpers, elements, document } = createApp(() => {
        if (!retrying) return Promise.reject(new Error('offline'));
        return new Promise(resolve => { resolveRetry = resolve; });
      });
      if (source === 'schedule') await helpers.switchTab('tvmaze');
      else await helpers.loadData();
      assert.equal(elements.emptyAction.hidden, false);
      retrying = true;
      const expectedFocus = focusRetry ? elements.mainContent : elements.searchInput;
      (focusRetry ? elements.emptyAction : elements.searchInput).focus();
      const pending = elements.emptyAction.dispatch('click');
      const pendingFocus = document.activeElement;
      const retryHidden = elements.emptyAction.hidden;
      resolveRetry({
        ok: true,
        json: async () => source === 'schedule'
          ? Array.from({ length: 5 }, (_, index) => tvmazeRow(index + 1, `恢复的时间表${index}`))
          : snapshot(),
      });
      await pending;
      assert.equal(retryHidden, true);
      assert.equal(pendingFocus, expectedFocus);
      assert.equal(document.activeElement, expectedFocus);
      assert.notEqual(elements.empty.style.display, 'block');
      assert.match(elements.showGrid.innerHTML, source === 'schedule' ? /恢复的时间表/u : /剧目0/u);
    });
  }
}

test('cached-data loading and failure notices survive tab switches without replacing the schedule', async () => {
  let rejectRequest;
  const { helpers, elements } = createApp(() => new Promise((resolve, reject) => { rejectRequest = reject; }), snapshot());
  const pending = helpers.loadData();
  helpers.switchTab('variety', { animate: false });
  assert.match(elements.updateInfo.textContent, /正在后台更新/u);
  helpers.setTVmazeCache([{ id: 1, name: '独立时间表' }]);
  await helpers.switchTab('tvmaze');
  const sourceInfo = elements.updateInfo.textContent;
  rejectRequest(new Error('offline'));
  await pending;
  assert.equal(elements.updateInfo.textContent, sourceInfo);
  assert.match(elements.showGrid.innerHTML, /独立时间表/u);
  helpers.switchTab('korean', { animate: false });
  assert.match(elements.updateInfo.textContent, /网络更新失败，展示本地缓存/u);
  helpers.switchTab('variety', { animate: false });
  assert.match(elements.updateInfo.textContent, /网络更新失败，展示本地缓存/u);
});

test('a successful refresh clears the cached-data notice and a superseded failure cannot restore it', async () => {
  const requests = [];
  const { helpers, elements } = createApp(() => new Promise((resolve, reject) => requests.push({ resolve, reject })), snapshot());
  const oldRequest = helpers.loadData();
  const currentRequest = helpers.loadData();
  requests[1].resolve({ ok: true, json: async () => snapshot() });
  await currentRequest;
  assert.doesNotMatch(elements.updateInfo.textContent, /正在后台更新|网络更新失败/u);
  requests[0].reject(new Error('older request failed'));
  await oldRequest;
  assert.doesNotMatch(elements.updateInfo.textContent, /正在后台更新|网络更新失败/u);
  helpers.switchTab('variety', { animate: false });
  assert.doesNotMatch(elements.updateInfo.textContent, /正在后台更新|网络更新失败/u);
});

test('a superseded success cannot replace the newer recommendation snapshot', async () => {
  const requests = [];
  const { helpers, elements } = createApp(() => new Promise(resolve => requests.push(resolve)), snapshot());
  const oldRequest = helpers.loadData();
  const currentRequest = helpers.loadData();
  const current = snapshot();
  current.koreanDramas[0].title = '最新请求的推荐';
  requests[1]({ ok: true, json: async () => current });
  await currentRequest;
  const old = snapshot();
  old.koreanDramas[0].title = '已过期旧请求的推荐';
  requests[0]({ ok: true, json: async () => old });
  await oldRequest;
  assert.match(elements.showGrid.innerHTML, /最新请求的推荐/u);
  assert.doesNotMatch(elements.showGrid.innerHTML, /已过期旧请求/u);
});

for (const failure of ['json-syntax', 'dataset-shape']) {
  test(`${failure} failures retain readable cache and keep the failure notice on other tabs`, async () => {
    const { helpers, elements } = createApp(async () => ({
      ok: true,
      json: async () => {
        if (failure === 'json-syntax') throw new SyntaxError('invalid JSON');
        return { error: 'unavailable' };
      },
    }), snapshot());
    await helpers.loadData();
    assert.match(elements.showGrid.innerHTML, /剧目0/u);
    assert.match(elements.updateInfo.textContent, /网络更新失败，展示本地缓存/u);
    helpers.switchTab('variety', { animate: false });
    assert.match(elements.showGrid.innerHTML, /综艺/u);
    assert.match(elements.updateInfo.textContent, /网络更新失败，展示本地缓存/u);
    assert.notEqual(elements.empty.style.display, 'block');
  });
}

test('an expired cache cannot hide the initial-load failure or its recovery action', async () => {
  const { helpers, elements } = createApp(async () => { throw new Error('offline'); }, snapshot(), Date.now() - 15 * 24 * 60 * 60 * 1000);
  await helpers.loadData();
  helpers.switchTab('variety', { animate: false });
  assert.equal(elements.showGrid.innerHTML, '');
  assert.match(elements.emptyMessage.textContent, /推荐数据加载失败/u);
  assert.equal(elements.emptyAction.hidden, false);
  assert.equal(typeof elements.emptyAction.onclick, 'function');
  assert.doesNotMatch(elements.updateInfo.textContent, /展示本地缓存/u);
});

for (const outcome of ['success', 'failure']) {
  test(`retrying the initial load clears the old error while changing tabs (${outcome})`, async () => {
    let attempt = 0;
    let settle;
    const { helpers, elements } = createApp(() => {
      if (++attempt === 1) return Promise.reject(new Error('first load failed'));
      return new Promise((resolve, reject) => { settle = outcome === 'success' ? resolve : reject; });
    });
    await helpers.loadData();
    assert.match(elements.emptyMessage.textContent, /加载失败/u);
    assert.equal(elements.emptyAction.textContent, '重试');
    elements.filterStatus.value = 'ongoing';
    const pending = elements.emptyAction.onclick();
    const assertLoading = () => {
      assert.match(elements.showGrid.innerHTML, /skeleton-card/u);
      assert.equal(elements.showGrid.getAttribute('aria-busy'), 'true');
      assert.notEqual(elements.empty.style.display, 'block');
      assert.equal(elements.emptyAction.hidden, true);
      assert.match(elements.updateInfo.textContent, /正在加载推荐数据/u);
      assert.match(elements.resultSummary.textContent, /正在加载推荐数据/u);
    };
    assertLoading();
    helpers.switchTab('variety', { animate: false });
    assertLoading();
    const refreshed = snapshot();
    refreshed.chineseVariety[0] = { id: 'retried', title: '重试成功的连载综艺', isSerial: true };
    if (outcome === 'success') settle({ ok: true, json: async () => refreshed });
    else settle(new Error('retry failed'));
    await pending;
    assert.equal(elements.showGrid.getAttribute('aria-busy'), 'false');
    assert.equal(elements.filterStatus.value, 'ongoing');
    if (outcome === 'success') {
      assert.match(elements.showGrid.innerHTML, /重试成功的连载综艺/u);
      assert.notEqual(elements.empty.style.display, 'block');
      assert.doesNotMatch(elements.updateInfo.textContent, /加载失败|正在加载/u);
    } else {
      assert.match(elements.emptyMessage.textContent, /加载失败/u);
      assert.equal(elements.emptyAction.hidden, false);
      assert.equal(typeof elements.emptyAction.onclick, 'function');
    }
  });
}

test('an initial-load retry can fail without replacing the schedule opened while it is pending', async () => {
  let attempt = 0;
  let rejectRetry;
  const { helpers, elements } = createApp(() => {
    if (++attempt === 1) return Promise.reject(new Error('offline'));
    return new Promise((resolve, reject) => { rejectRetry = reject; });
  });
  await helpers.loadData();
  const pending = elements.emptyAction.onclick();
  helpers.setTVmazeCache([{ id: 1, name: '重试期间打开的时间表' }]);
  await helpers.switchTab('tvmaze');
  const sourceInfo = elements.updateInfo.textContent;
  rejectRetry(new Error('still offline'));
  await pending;
  assert.equal(elements.updateInfo.textContent, sourceInfo);
  assert.match(elements.showGrid.innerHTML, /重试期间打开的时间表/u);
  helpers.switchTab('korean', { animate: false });
  assert.match(elements.emptyMessage.textContent, /推荐数据加载失败/u);
  assert.equal(elements.emptyAction.hidden, false);
});

test('a successful background refresh preserves the active schedule and clears the notice before returning', async () => {
  let resolveRequest;
  const { helpers, elements } = createApp(() => new Promise(resolve => { resolveRequest = resolve; }), snapshot());
  const pending = helpers.loadData();
  helpers.setTVmazeCache([{ id: 1, name: '仍在阅读的时间表' }]);
  await helpers.switchTab('tvmaze');
  const sourceInfo = elements.updateInfo.textContent;
  const updated = snapshot();
  updated.koreanDramas[0].title = '后台更新的新推荐';
  resolveRequest({ ok: true, json: async () => updated });
  await pending;
  assert.equal(elements.updateInfo.textContent, sourceInfo);
  assert.match(elements.showGrid.innerHTML, /仍在阅读的时间表/u);
  helpers.switchTab('korean', { animate: false });
  assert.match(elements.showGrid.innerHTML, /后台更新的新推荐/u);
  assert.doesNotMatch(elements.updateInfo.textContent, /正在后台更新|网络更新失败/u);
});

for (const focusCard of [true, false]) {
  test(`a changed background refresh keeps the reading anchor when a programme moves beyond the rendered batch (card focus: ${focusCard})`, async () => {
    const cached = snapshot(60);
    for (const show of cached.koreanDramas) show.primaryUrl = `https://www.themoviedb.org/tv/${show.id}`;
    let resolveRequest;
    const { helpers, elements, document, view } = createApp(() => new Promise(resolve => { resolveRequest = resolve; }), cached);
    const pending = helpers.loadData();
    view.scrollY = 1700;
    const oldCard = elements.showGrid.children[10];
    const oldLink = oldCard.querySelector('a[href]');
    if (focusCard) oldLink.focus();
    else elements.searchInput.focus();
    const anchorTop = oldCard.getBoundingClientRect().top;
    const updated = structuredClone(cached);
    updated.koreanDramas = [...updated.koreanDramas.slice(40), ...updated.koreanDramas.slice(0, 40)];
    resolveRequest({ ok: true, json: async () => updated });
    await pending;
    const movedCard = elements.showGrid.children[30];
    assert.equal(movedCard.getBoundingClientRect().top, anchorTop, 'the same programme should remain at its previous viewport offset');
    assert.equal(document.activeElement, focusCard ? movedCard.querySelector('a[href]') : elements.searchInput);
    assert.equal(elements.showGrid.contains(oldLink), false, 'the assertion must exercise replacement rather than an unchanged cache');
    assert.equal(elements.showGrid.children.length, 31, 'a retained programme beyond the old batch must be made visible');
    assert.match(elements.resultSummary.textContent, /31 \/ 60/u);
    assert.equal(elements.loadMore.hidden, false);
  });
}

for (const change of ['link-replaced', 'programme-removed', 'all-results-removed']) {
  test(`background refresh uses a reachable focus fallback when ${change}`, async () => {
    const cached = snapshot(20);
    for (const show of cached.koreanDramas) show.primaryUrl = `https://www.themoviedb.org/tv/${show.id}`;
    let resolveRequest;
    const { helpers, elements, document, view } = createApp(() => new Promise(resolve => { resolveRequest = resolve; }), cached);
    const pending = helpers.loadData();
    view.scrollY = 1700;
    elements.showGrid.children[10].querySelector('a[href]').focus();
    const updated = structuredClone(cached);
    if (change === 'link-replaced') updated.koreanDramas[10].id = 'replacement';
    else if (change === 'programme-removed') updated.koreanDramas.splice(10, 1);
    else updated.koreanDramas = [];
    resolveRequest({ ok: true, json: async () => updated });
    await pending;
    const target = change === 'all-results-removed' ? elements.mainContent : elements.showGrid.children[10];
    assert.equal(document.activeElement, target);
    assert.equal(target.tabIndex, -1);
    if (change !== 'all-results-removed') assert.equal(target.getBoundingClientRect().top, 0);
    else assert.equal(elements.resultSummary.textContent, '当前分类暂无内容', 'no active filter, so the summary stays neutral');
  });
}

test('a visible focused programme stays in view when its neighbours reorder differently', async () => {
  const cached = snapshot(60);
  for (const show of cached.koreanDramas) show.primaryUrl = `https://www.themoviedb.org/tv/${show.id}`;
  let resolveRequest;
  const { helpers, elements, document, view } = createApp(() => new Promise(resolve => { resolveRequest = resolve; }), cached);
  const pending = helpers.loadData();
  view.scrollY = 1700;
  const oldCard = elements.showGrid.children[12];
  oldCard.querySelector('a[href]').focus();
  const previousTop = oldCard.getBoundingClientRect().top;
  const updated = structuredClone(cached);
  const [moved] = updated.koreanDramas.splice(12, 1);
  updated.koreanDramas.splice(50, 0, moved);
  resolveRequest({ ok: true, json: async () => updated });
  await pending;
  const movedCard = elements.showGrid.children[50];
  assert.equal(document.activeElement, movedCard.querySelector('a[href]'));
  assert.equal(movedCard.getBoundingClientRect().top, previousTop);
  assert.match(elements.resultSummary.textContent, /51 \/ 60/u);
});

for (const remaining of [5, 0]) {
  test(`background refresh keeps a reachable focus target when the focused load-more button disappears (${remaining} results)`, async () => {
    const cached = snapshot(60);
    let resolveRequest;
    const { helpers, elements, document } = createApp(() => new Promise(resolve => { resolveRequest = resolve; }), cached);
    const pending = helpers.loadData();
    elements.loadMoreButton.focus();
    const updated = structuredClone(cached);
    updated.koreanDramas.length = remaining;
    resolveRequest({ ok: true, json: async () => updated });
    await pending;
    assert.equal(elements.loadMore.hidden, true);
    const target = remaining ? elements.showGrid.children[remaining - 1] : elements.mainContent;
    assert.equal(document.activeElement, target);
    assert.equal(target.tabIndex, -1);
  });
}

test('an explicit tab change leaves keyboard focus on the chosen tab', () => {
  const { helpers, document } = createApp();
  helpers.setAllData(snapshot(20));
  helpers.switchTab('korean', { animate: false });
  const nextTab = document.getElementById('tab-variety');
  nextTab.focus();
  helpers.switchTab('variety', { animate: false });
  assert.equal(document.activeElement, nextTab);
});

test('freshness labels use the local calendar day across midnight', () => {
  const { helpers } = createApp();
  const now = new Date(2026, 9, 13, 0, 10).getTime();
  assert.equal(helpers.getDataFreshness(new Date(2026, 9, 12, 20).toISOString(), now).label, '昨天更新');
  assert.equal(helpers.getDataFreshness(new Date(2026, 9, 11, 23, 50).toISOString(), now).label, '约1天前更新');
  assert.equal(helpers.getDataFreshness(new Date(2026, 9, 12, 23, 50).toISOString(), now).label, '刚刚更新');
});

for (const count of [30, 60]) {
  test(`manual loading keeps keyboard navigation on the first newly added card (${count} results)`, () => {
    const { helpers, elements, document } = createApp();
    helpers.setAllData(snapshot(count));
    helpers.switchTab('korean', { animate: false });
    helpers.bindLoadMore();
    elements.loadMoreButton.focus();
    elements.loadMoreButton.dispatch('click');
    assert.equal(document.activeElement, elements.showGrid.children[24]);
    assert.equal(document.activeElement.tabIndex, -1, 'programmatic focus must not add another regular tab stop');
    assert.ok(document.activeElement.scrolled, 'the focused result should be brought into view');
    assert.equal(elements.loadMore.hidden, count <= 48);
  });
}

test('automatic loading preserves the existing keyboard focus', () => {
  const { helpers, elements, document } = createApp();
  helpers.setAllData(snapshot(60));
  helpers.switchTab('korean', { animate: false });
  const focused = elements.showGrid.children[2];
  focused.focus();
  helpers.loadMoreShows();
  assert.equal(document.activeElement, focused);
  assert.equal(elements.showGrid.children.length, 48);
});

test('the final observer-triggered batch keeps a focused pagination button reachable through the first new result', () => {
  const { helpers, elements, document, view } = createApp();
  let onIntersection;
  view.IntersectionObserver = class {
    constructor(callback) { onIntersection = callback; }
    observe() {}
  };
  helpers.setAllData(snapshot(30));
  helpers.switchTab('korean', { animate: false });
  helpers.bindLoadMore();
  elements.loadMoreButton.focus();
  onIntersection([{ isIntersecting: true }]);
  assert.equal(elements.showGrid.children.length, 30);
  assert.equal(elements.loadMore.hidden, true);
  assert.equal(document.activeElement, elements.showGrid.children[24]);
  assert.equal(document.activeElement.tabIndex, -1);
  assert.ok(document.activeElement.scrolled);
});

for (const [count, focusedElement] of [[60, 'loadMoreButton'], [30, 'searchInput']]) {
  test(`observer loading preserves ${focusedElement} focus with ${count} results`, () => {
    const { helpers, elements, document, view } = createApp();
    let onIntersection;
    view.IntersectionObserver = class {
      constructor(callback) { onIntersection = callback; }
      observe() {}
    };
    helpers.setAllData(snapshot(count));
    helpers.switchTab('korean', { animate: false });
    helpers.bindLoadMore();
    elements[focusedElement].focus();
    onIntersection([{ isIntersecting: true }]);
    assert.equal(elements.showGrid.children.length, Math.min(count, 48));
    assert.equal(elements.loadMore.hidden, count <= 48);
    assert.equal(document.activeElement, elements[focusedElement]);
  });
}

const malformedTVmazeFields = {
  rating: row => { row.show.rating.average = { toString: 'broken' }; },
  url: row => { row.show.url = { toString: 'broken' }; },
  name: row => { row.show.name = { toString: 'broken' }; },
  network: row => { row.show.network.name = { toString: 'broken' }; },
  genres: row => { row.show.genres = [{ toString: 'broken' }]; },
  image: row => { row.show.image.medium = { toString: 'broken' }; },
  summary: row => { row.show.summary = { toString: 'broken' }; },
  airtime: row => { row.airtime = { toString: 'broken' }; },
  id: row => { row.show.id = { toString: 'broken' }; },
  season: row => { row.season = { toString: 'broken' }; },
  episodeNumber: row => { row.number = { toString: 'broken' }; },
  unicodeName: row => { row.show.name = 'broken\ud800'; },
};

function tvmazeRow(id, name) {
  return {
    season: 1, number: 2, airtime: '21:00',
    show: {
      id, name, type: 'Scripted', status: 'Running', genres: ['Drama'],
      rating: { average: 8 }, network: { name: 'KBS' },
      image: { medium: 'https://static.tvmaze.com/poster.jpg' },
      url: `https://www.tvmaze.com/shows/${id}/example`, summary: '<p>正常简介</p>',
    },
  };
}

for (const [field, damage] of Object.entries(malformedTVmazeFields)) {
  test(`a malformed TVmaze ${field} row cannot erase valid programmes or poison the cache`, async () => {
    const valid = tvmazeRow(1, '正常电视剧🎬');
    const malformed = tvmazeRow(2, '应隔离的坏行');
    damage(malformed);
    const nullable = {
      season: null, number: null, airtime: null,
      show: { id: 3, name: '允许空值的电视剧', type: 'Scripted', status: null, genres: null, rating: null, network: null, image: null, url: null, summary: null },
    };
    let calls = 0;
    const { helpers, elements } = createApp(async () => ({
      ok: true, json: async () => ++calls === 1 ? JSON.parse(JSON.stringify([valid, malformed, nullable])) : [],
    }));
    await helpers.switchTab('tvmaze');
    assert.match(elements.showGrid.innerHTML, /正常电视剧🎬/u);
    assert.match(elements.showGrid.innerHTML, /允许空值的电视剧/u);
    assert.doesNotMatch(elements.showGrid.innerHTML, /应隔离的坏行|broken/u);
    assert.equal(elements.showGrid.children.length, 2);
    assert.match(elements.updateInfo.textContent, /部分日期暂不可用/u);
    assert.notEqual(elements.empty.style.display, 'block');
    const firstCalls = calls;
    await helpers.switchTab('tvmaze');
    assert.equal(calls, firstCalls, 'the briefly cached safe subset should remain readable');
    assert.equal(elements.showGrid.children.length, 2);
  });
}

test('a malformed current-day schedule without valid programmes remains unknown and retryable', async () => {
  let calls = 0;
  const { helpers, elements } = createApp(async () => ({
    ok: true, json: async () => ++calls % 7 === 1 ? [{ show: { id: 1, name: { toString: 'broken' }, type: 'Scripted' } }] : [],
  }));
  await helpers.switchTab('tvmaze');
  assert.match(elements.emptyMessage.textContent, /TVmaze 数据加载失败/u);
  assert.equal(elements.emptyAction.hidden, false);
  await elements.emptyAction.onclick();
  assert.equal(calls, 14, 'unusable rows must not create a confirmed empty-day cache');
  assert.match(elements.emptyMessage.textContent, /TVmaze 数据加载失败/u);
});

test('nullable TVmaze metadata fields remain renderable without invented ratings or episode numbers', async () => {
  const row = tvmazeRow(1, '元数据空值节目');
  Object.assign(row, { season: null, number: null, airtime: null });
  Object.assign(row.show, { rating: { average: null }, network: { name: null }, image: { medium: null, original: null }, url: null, summary: null });
  let calls = 0;
  const { helpers, elements } = createApp(async () => ({ ok: true, json: async () => ++calls === 1 ? [row] : [] }));
  await helpers.switchTab('tvmaze');
  assert.match(elements.showGrid.innerHTML, /元数据空值节目/u);
  assert.match(elements.showGrid.innerHTML, /特别篇/u);
  assert.doesNotMatch(elements.showGrid.innerHTML, /schedule-rating|Enull|Eundefined/u);
  assert.doesNotMatch(elements.updateInfo.textContent, /部分日期暂不可用/u);
});

test('unknown remote fields cannot enter recommendation filters or statistics', async () => {
  const row = tvmazeRow(1, '正常节目');
  Object.assign(row.show, { score: { toString: 'broken' }, recommendScore: { toString: 'broken' }, titleAliases: [{ toString: 'broken' }] });
  let calls = 0;
  const { helpers, elements } = createApp(async () => ({ ok: true, json: async () => ++calls === 1 ? [row] : [] }));
  elements.filterScore.value = '8';
  elements.searchInput.value = '正常';
  await helpers.switchTab('tvmaze');
  assert.match(elements.showGrid.innerHTML, /正常节目/u);
  assert.equal(elements.statHighScore.textContent, 1);
  assert.notEqual(elements.empty.style.display, 'block');
});

test('scalar helpers reject structured JSON values without invoking coercion methods', () => {
  const { helpers } = createApp();
  for (const value of [{ toString: 'broken' }, [], { valueOf: 'broken', toString: 'broken' }]) {
    assert.ok(Number.isNaN(helpers.toFiniteNumber(value, NaN)));
    assert.equal(helpers.safeExternalUrl(value), '');
    assert.equal(helpers.escapeHtml(value), '');
  }
  assert.equal(helpers.toFiniteNumber('8.5'), 8.5);
  assert.equal(helpers.safeExternalUrl(' https://www.tvmaze.com/shows/1/normal '), 'https://www.tvmaze.com/shows/1/normal');
  assert.equal(helpers.escapeHtml('<正常>'), '&lt;正常&gt;');
});

test('a TMDB rating stands in for a missing source score in badges, score filters, sorting and statistics', () => {
  const { helpers, elements } = createApp();
  const data = snapshot(3);
  Object.assign(data.koreanDramas[0], { score: 0, tmdbRating: 8.4, recommendScore: 10 });
  Object.assign(data.koreanDramas[1], { score: 7.2, tmdbRating: 9.5, recommendScore: 20 });
  Object.assign(data.koreanDramas[2], { score: 0, recommendScore: 30 });
  elements.filterScore.value = '8';
  elements.sortBy.value = 'score';
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false, rememberSort: false });
  elements.sortBy.value = 'score';
  helpers.applyFilters();
  const markup = elements.showGrid.innerHTML;
  assert.match(markup, /<span class="sr-only">TMDB 评分<\/span> 8\.4</u);
  assert.match(helpers.renderDetail(data.koreanDramas[0]), /title="TMDB 用户评分，满分10分">TMDB 8\.4</u);
  assert.doesNotMatch(markup, /剧目1|剧目2/u, 'an existing source score keeps precedence and an unrated show stays unrated');
  assert.equal(elements.statHighScore.textContent, 1);
  elements.filterScore.value = '0';
  helpers.applyFilters();
  assert.deepEqual([...elements.showGrid.innerHTML.matchAll(/class="card-open"[^>]*>剧目(\d)/gu)].map(match => match[1]), ['0', '1', '2']);
  assert.match(elements.showGrid.innerHTML, /<span class="sr-only">爱壹帆评分<\/span> 7\.2</u);
  assert.match(helpers.renderDetail(data.koreanDramas[1]), /爱壹帆来源评分，满分10分"><span aria-hidden="true">⭐<\/span><span class="sr-only">爱壹帆评分<\/span> 7\.2</u);
});

test('a degraded playback source says when new-drama data was last refreshed instead of calling the site stale', async () => {
  const data = snapshot();
  Object.assign(data, { lastUpdated: new Date(Date.now() - 5 * 86400000).toISOString(), generatedAt: new Date().toISOString(), sourceStatus: 'degraded' });
  const client = createApp(async () => ({ ok: true, json: async () => data }));
  await client.helpers.loadData();
  const text = client.elements.updateInfo.textContent;
  assert.match(text, /爱壹帆播放源暂不可用，播放数据停在上述时间；新剧与资料更新于 /u);
  assert.doesNotMatch(text, /数据可能过期/u, 'fresh TMDB data is not reported as stale');
  data.generatedAt = data.lastUpdated;
  const stale = createApp(async () => ({ ok: true, json: async () => data }));
  await stale.helpers.loadData();
  assert.match(stale.elements.updateInfo.textContent, /数据源暂不可用，展示上一快照.*数据可能过期|数据可能过期.*数据源暂不可用/u);
});

test('compact cards keep a few poster badges while the detail sheet carries the full set', async () => {
  const data = snapshot();
  Object.assign(data.koreanDramas[0], { score: 8.6, isNew: true, isSerial: true, aiScore: 91, year: new Date().getFullYear(), yfspUrl: 'https://www.kubb.tv/play/a',
    coverImg: 'https://image.tmdb.org/t/p/original/a.jpg' });
  const client = createApp(async () => ({ ok: true, json: async () => data }));
  await client.helpers.loadData();
  const markup = client.elements.showGrid.innerHTML;
  const poster = markup.match(/<div class="card-badges">([\s\S]*?)<\/div>/u)?.[1] || '';
  assert.doesNotMatch(poster, /badge-ai/u);
  assert.match(poster, /badge-new">新加入</u);
  assert.doesNotMatch(poster, /badge-score|badge-ongoing|badge-playable/u, 'score, status and playability are shown outside the badge stack');
  assert.doesNotMatch(markup, /card-new-badge|badge-new-flag|>NEW<|>新剧</u, 'a show carries only one new marker');
  assert.match(markup, /<span class="sr-only">可播放<\/span>/u);
  assert.match(markup, /<p class="card-sub"><span class="card-score">[\s\S]*?8\.6<\/span><span class="card-status ongoing">/u);
  assert.doesNotMatch(markup, /card-desc|card-links|card-action|card-mark"/u, 'descriptions, links and actions live in the detail sheet');
  const detail = client.helpers.renderDetail(data.koreanDramas[0]);
  for (const badge of ['badge-playable">可播放', 'AI 推荐 91', '8.6', 'badge-new">新加入']) assert.ok(detail.includes(badge), badge);
  const css = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width: 480px\) \{\s*\.show-grid\.is-compact \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); gap: 10px; \}/u,
    'narrow screens show three posters per row, matching the poster sizes attribute');
  assert.match(markup, /sizes="\(max-width: 480px\) calc\(\(100vw - 40px\) \/ 3\), \(max-width: 768px\) calc\(\(100vw - 64px\) \/ 4\), 216px"/u);
});

// ── 可播放、卡片信息密度与筛选体验 ──
const DAY = 24 * 60 * 60 * 1000;
const cardMarkup = elements => elements.showGrid.innerHTML.split('</article>').slice(0, -1);
const renderedTitles = elements => [...elements.showGrid.innerHTML.matchAll(/class="card-open"[^>]*>([^<]+)</gu)].map(match => match[1]);

test('playable cards carry a badge and a watch action while other cards offer a secondary info link', () => {
  const { helpers, elements } = createApp();
  const data = snapshot(2);
  Object.assign(data.koreanDramas[0], {
    recommendScore: 2, yfspUrl: 'https://www.yfsp.tv/play/a',
    primaryUrl: 'https://www.themoviedb.org/tv/1', tmdbUrl: 'https://www.themoviedb.org/tv/1',
  });
  Object.assign(data.koreanDramas[1], {
    recommendScore: 1, primaryUrl: 'https://www.themoviedb.org/tv/2', tmdbUrl: 'https://www.themoviedb.org/tv/2',
    doubanUrl: 'https://movie.douban.com/subject/2/', wikipediaUrl: '', imdbUrl: null,
  });
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  const [playableCard, infoCard] = cardMarkup(elements);
  assert.match(playableCard, /sr-only">可播放</u);
  assert.match(infoCard, /card-play-tag/u);
  const [playable, info] = data.koreanDramas.map(show => helpers.renderDetail(show));
  assert.match(playable, /badge-playable">可播放</u);
  assert.match(playable, /class="card-action primary" href="https:\/\/www\.yfsp\.tv\/play\/a"[^>]*>去观看/u);
  assert.match(playable, /class="card-link" href="https:\/\/www\.themoviedb\.org\/tv\/1"/u, 'metadata stays reachable in the compact link row');
  assert.doesNotMatch(info, /badge-playable/u);
  assert.match(info, /class="card-action primary is-info" href="https:\/\/www\.themoviedb\.org\/tv\/2"[^>]*>暂无播放源 · 查看资料/u);
  assert.doesNotMatch(info, /class="card-link" href="https:\/\/www\.themoviedb\.org\/tv\/2"/u, 'the primary link is not repeated');
  assert.deepEqual([...info.matchAll(/class="card-link"[^>]*>([^<]+)</gu)].map(match => match[1]), ['豆瓣'], 'empty source URLs render no link');
});

test('the playable-only filter persists in the URL, stays bookmark-compatible and ranks playable cards first among ties', () => {
  const { helpers, elements, location } = createApp();
  const data = snapshot(3);
  data.koreanDramas.forEach(show => { show.recommendScore = 50; });
  data.koreanDramas[0].recommendScore = 60;
  data.koreanDramas[2].yfspUrl = 'https://www.yfsp.tv/play/c';
  helpers.setAllData(data);
  helpers.bindFilters();
  helpers.switchTab('korean', { animate: false });
  assert.deepEqual(renderedTitles(elements), ['剧目0', '剧目2', '剧目1'], 'a higher score still wins; equal scores put playable cards first');

  elements.filterPlayable.checked = true;
  elements.filterPlayable.dispatch('change');
  assert.match(location.search, /playable=1/u);
  assert.deepEqual(renderedTitles(elements), ['剧目2']);
  assert.match(elements.resultSummary.textContent, /可播放/u);
  assert.equal(elements.resetFilters.hidden, false);
  assert.equal(elements.filterToggle.textContent, '筛选（1）');

  Object.assign(location, { search: '', hash: '#korean' });
  helpers.handleUrlStateChange();
  assert.equal(elements.filterPlayable.checked, false, 'old bookmarks without the parameter keep every card');
  assert.equal(elements.showGrid.children.length, 3);
  Object.assign(location, { search: '?playable=1', hash: '#korean' });
  helpers.handleUrlStateChange();
  assert.equal(elements.filterPlayable.checked, true);
  assert.deepEqual(renderedTitles(elements), ['剧目2']);
});

test('an empty filtered result offers a clear-filters action that returns focus to the search box', () => {
  const { helpers, elements, document, location } = createApp();
  helpers.setAllData(snapshot(3));
  helpers.bindFilters();
  helpers.switchTab('korean', { animate: false });
  elements.searchInput.value = '不存在的剧';
  elements.filterScore.value = '9';
  elements.filterScore.dispatch('change');
  assert.equal(elements.empty.style.display, 'block');
  assert.equal(elements.emptyAction.textContent, '清除筛选');
  assert.equal(elements.emptyAction.hidden, false);
  elements.emptyAction.focus();
  elements.emptyAction.dispatch('click');
  assert.equal(document.activeElement, elements.searchInput);
  assert.equal(elements.searchInput.value, '');
  assert.equal(elements.filterScore.value, '0');
  assert.equal(elements.emptyAction.hidden, true);
  assert.equal(elements.empty.style.display, 'none');
  assert.equal(elements.showGrid.children.length, 3);
  assert.doesNotMatch(location.search, /q=|score=/u);

  const empty = snapshot();
  empty.koreanDramas = [];
  helpers.setAllData(empty);
  helpers.switchTab('korean', { animate: false });
  assert.equal(elements.empty.style.display, 'block');
  assert.equal(elements.emptyAction.hidden, true, 'an empty category without filters has nothing to clear');
});

test('play counts are hidden until live-observed and labelled as historical after 14 days', () => {
  const { helpers, elements } = createApp();
  const now = Date.now();
  const data = snapshot(4);
  data.generatedAt = new Date(now).toISOString();
  Object.assign(data.koreanDramas[0], { recommendScore: 4, playCount: 123456 });
  Object.assign(data.koreanDramas[1], { recommendScore: 3, playCount: 50000, scrapedAt: '', lastLiveAt: new Date(now - 2 * DAY).toISOString() });
  Object.assign(data.koreanDramas[2], { recommendScore: 2, playCount: 800, scrapedAt: new Date(now - 30 * DAY).toISOString() });
  Object.assign(data.koreanDramas[3], { recommendScore: 1, playCount: 900, scrapedAt: new Date(now - 30 * DAY).toISOString(), lastLiveAt: new Date(now - DAY).toISOString() });
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  assert.doesNotMatch(elements.showGrid.innerHTML, /card-views/u, 'play counts are a detail-sheet fact');
  const cards = data.koreanDramas.map(show => helpers.renderDetail(show));
  assert.doesNotMatch(cards[0], /播放<|card-views/u, 'seed play counts that were never observed are not shown');
  assert.match(cards[1], /5\.0万次播放/u);
  assert.doesNotMatch(cards[1], /历史播放/u);
  assert.match(cards[2], /历史播放 800次/u);
  assert.match(cards[3], /900次播放/u, 'the newest observation of either timestamp decides freshness');
  assert.doesNotMatch(cards[3], /历史播放/u);
  assert.match(cards[1], /<p class="detail-status"><span class="card-status[^>]*>[^<]*<\/span> · <span class="card-views">/u, 'status and play count share one line');
});

test('popularity sorting ignores unobserved seed counts and retains observed historical counts', () => {
  const { helpers, elements } = createApp();
  const data = snapshot(3);
  Object.assign(data.koreanDramas[0], { playCount: 123456, scrapedAt: '' });
  Object.assign(data.koreanDramas[1], { playCount: 50, lastLiveAt: new Date(Date.now() - DAY).toISOString() });
  Object.assign(data.koreanDramas[2], { playCount: 800, scrapedAt: new Date(Date.now() - 30 * DAY).toISOString() });
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  elements.sortBy.value = 'popular';
  helpers.applyFilters();
  const ids = [...elements.showGrid.innerHTML.matchAll(/data-show-id="([^"]+)"/gu)].map(([, id]) => id);
  assert.deepEqual(ids, ['show-2', 'show-1', 'show-0']);
});

test('variety status codes become readable while unknown formats stay unchanged', () => {
  const { helpers } = createApp();
  const cases = {
    '20261107(第1期纯享)': '更新至11月7日（第1期纯享）',
    '更新到20261106(抢鲜版)': '更新至11月6日（抢鲜版）',
    '20261103': '更新至11月3日',
    '07': '更新至第7期',
    '更新到29': '更新至第29期',
    '周五': '每周五更新',
    '20261399(坏日期)': '20261399(坏日期)',
    '20210703-2集全': '20210703-2集全',
    '第10期集全': '第10期集全',
    '00': '00',
    '': '',
  };
  for (const [raw, expected] of Object.entries(cases)) assert.equal(helpers.formatVarietyStatus(raw), expected, raw);
  assert.equal(helpers.formatVarietyStatus({ toString: 'broken' }), '');
  const card = helpers.renderCard({ id: 'v', title: '综艺', mediaType: '综艺', updateStatus: '', updateMsg: '周六' }, 0);
  assert.match(card, /card-status ">每周六更新</u);
});

test('cards show one new marker, no internal discovery label and only high AI matches with visible wording', () => {
  const { helpers, elements } = createApp();
  const year = new Date().getFullYear();
  const data = snapshot(4);
  Object.assign(data.koreanDramas[0], { recommendScore: 4, year, isNew: true, isAutoDiscovered: true, aiScore: 88 });
  Object.assign(data.koreanDramas[1], { recommendScore: 3, year, aiScore: 69 });
  Object.assign(data.koreanDramas[2], { recommendScore: 2, year: year - 3, aiScore: 70 });
  Object.assign(data.koreanDramas[3], { recommendScore: 1, year: year - 3, isNew: true });
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  let cards = cardMarkup(elements);
  assert.equal((cards[0].match(/badge-new">新加入</gu) || []).length, 1, 'one new marker per card');
  assert.doesNotMatch(cards[0], /新发现|>新剧</u);
  assert.doesNotMatch(cards[0], /badge-ai/u);
  assert.match(helpers.renderDetail(data.koreanDramas[0]), /badge-ai"><span aria-hidden="true">🤖<\/span> AI 推荐 88<span class="sr-only">/u);
  assert.match(cards[1], /badge-new">新剧</u);
  assert.doesNotMatch(cards[1], /badge-ai/u, 'scores below 70 are not highlighted');
  assert.doesNotMatch(helpers.renderDetail(data.koreanDramas[1]), /badge-ai/u);
  assert.match(helpers.renderDetail(data.koreanDramas[2]), /AI 推荐 70/u);
  assert.doesNotMatch(cards[2], /badge-new/u);
  assert.match(cards[3], /badge-new">新加入</u, 'a recent arrival is marked regardless of release year');

  helpers.switchTab('year', { animate: false });
  cards = cardMarkup(elements);
  assert.equal(cards.length, 2);
  assert.match(cards[0], /新加入/u);
  assert.doesNotMatch(cards[1], /badge-new/u, 'the year tab already implies the year-based marker');
  helpers.switchTab('new', { animate: false });
  assert.doesNotMatch(elements.showGrid.innerHTML, /badge-new/u, 'every card in the recent-arrivals tab is new');
});

test('cards are labelled by their titles and external links name the show and the new window', () => {
  const { helpers, elements } = createApp();
  const data = snapshot(2);
  Object.assign(data.koreanDramas[1], {
    title: '<链接>剧', yfspUrl: 'https://www.yfsp.tv/play/x', tmdbUrl: 'https://www.themoviedb.org/tv/9',
    doubanUrl: 'https://movie.douban.com/subject/9/', actor: '甲,乙', score: 8, isSerial: true,
  });
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  const markup = elements.showGrid.innerHTML;
  const labelled = [...markup.matchAll(/<article class="show-card" aria-labelledby="([^"]+)"/gu)].map(match => match[1]);
  assert.deepEqual(labelled, ['card-0-title', 'card-1-title']);
  for (const id of labelled) assert.equal((markup.match(new RegExp(`id="${id}"`, 'gu')) || []).length, 1);
  const card = cardMarkup(elements).find(markup => markup.includes('&lt;链接&gt;剧'));
  const cardLinks = card.match(/<a [\s\S]*?<\/a>/gu);
  assert.equal(cardLinks.length, 1, 'the whole card is one link that opens the detail sheet');
  assert.match(cardLinks[0], /^<a class="card-open" href="\?show=show-1#korean" data-show-id="show-1">&lt;链接&gt;剧<\/a>$/u);
  const detail = helpers.renderDetail(data.koreanDramas[1]);
  assert.match(detail, /<h2 class="detail-title" id="detailTitle">&lt;链接&gt;剧<\/h2>/u);
  const links = detail.match(/<a [\s\S]*?<\/a>/gu);
  assert.equal(links.length, 3);
  for (const link of links) assert.match(link, /<span class="sr-only">：&lt;链接&gt;剧（新窗口）<\/span><\/a>$/u);
  assert.match(detail, /<span aria-hidden="true">⭐<\/span>/u);
  assert.match(detail, /<p class="detail-actors"><span class="detail-label">主演<\/span>甲 \/ 乙<\/p>/u);
  assert.match(detail, /<button class="detail-close" type="button" data-detail-close aria-label="关闭详情">/u);
});

test('the detail sheet shows the whole description, labels AI copy and offers marks and sharing', () => {
  const { helpers, location } = createApp();
  const data = snapshot(2);
  Object.assign(data.koreanDramas[0], { description: '很长的简介'.repeat(40), aiReason: '轻松<喜剧>', year: 2026 });
  Object.assign(data.koreanDramas[1], { description: '机器写的推荐语', descriptionSource: 'ai' });
  helpers.setAllData(data);
  const detail = helpers.renderDetail(data.koreanDramas[0]);
  assert.ok(detail.includes(`<p class="detail-desc">${'很长的简介'.repeat(40)}</p>`), 'the description is never truncated');
  assert.match(detail, /AI推荐: 轻松&lt;喜剧&gt;/u);
  assert.match(detail, /data-mark-key="id:show-0"><button class="card-mark" type="button" data-mark="want" aria-pressed="false">想看/u);
  assert.match(detail, /<button class="detail-share" type="button" data-detail-share>分享<\/button>/u);
  assert.doesNotMatch(detail, /card-action/u, 'a show without any link has no primary action');
  assert.match(helpers.renderDetail(data.koreanDramas[1]), /<span class="detail-label">AI生成推荐语<\/span>机器写的推荐语/u);
  location.href = 'https://example.test/?status=ongoing&q=x#year';
  assert.equal(helpers.getDetailShareUrl(data.koreanDramas[0]), 'https://example.test/?show=show-0#korean', 'share links drop the sharer\'s filters');
  assert.equal(helpers.getDetailShareUrl(data.chineseVariety[0]), 'https://example.test/?show=variety#korean');
});

function detailDialog(client) {
  const dialog = Object.assign(client.document.createElement(), {
    open: false,
    showModal() { dialog.open = true; },
    close() { if (!dialog.open) return; dialog.open = false; dialog.dispatch('close'); },
  });
  const content = client.document.createElement();
  const getElementById = client.document.getElementById;
  client.document.getElementById = id => id === 'detailDialog' ? dialog : id === 'detailContent' ? content : getElementById(id);
  const history = { pushes: 0, backs: 0 };
  return { dialog, content, history };
}

test('opening a card shows the detail sheet, tracks it in the URL and closes through history or the dialog', () => {
  const client = createApp();
  const { helpers, elements, location } = client;
  const { dialog, content } = detailDialog(client);
  const data = snapshot(3);
  helpers.setAllData(data);
  helpers.bindCardActions();
  helpers.bindDetail();
  helpers.switchTab('korean', { animate: false });
  const writes = elements.showGrid.htmlWrites;

  let prevented = false;
  const link = { dataset: { showId: 'show-1' }, closest: selector => selector === '.card-open' ? link : null };
  elements.showGrid.dispatch('click', { target: link, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(dialog.open, true);
  assert.match(content.innerHTML, /id="detailTitle">剧目1</u);
  assert.match(location.search, /show=show-1/u, 'the open show is shareable from the address bar');

  // 带修饰键的点击交给浏览器在新标签打开分享链接。
  prevented = false;
  dialog.close();
  assert.doesNotMatch(location.search, /show=/u, 'closing removes the parameter');
  elements.showGrid.dispatch('click', { target: link, ctrlKey: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
  assert.equal(dialog.open, false);

  // 分享链接或前进/后退：地址决定开合，且不重跑筛选。
  location.search = '?show=show-2';
  helpers.handleUrlStateChange();
  assert.equal(dialog.open, true);
  assert.match(content.innerHTML, /id="detailTitle">剧目2</u);
  location.search = '';
  helpers.handleUrlStateChange();
  assert.equal(dialog.open, false);
  assert.equal(elements.showGrid.htmlWrites, writes, 'opening and closing never rebuilds the list');
  location.search = '?show=missing';
  helpers.handleUrlStateChange();
  assert.equal(dialog.open, false, 'an unknown show id opens nothing');

  // 详情层里的标记同步到列表卡片。
  helpers.openDetail(data.koreanDramas[0], { push: false });
  const pill = { textContent: '', hidden: true };
  const card = { dataset: { markKey: 'id:show-0' }, classList: { toggle(name, force) { card.seen = force; } }, querySelector: () => pill };
  elements.showGrid.children.push(card);
  const group = { dataset: { markKey: 'id:show-0' }, querySelectorAll: () => [] };
  helpers.toggleCardMark({ dataset: { mark: 'seen' }, closest: selector => selector === '.card-marks' ? group : null });
  assert.equal(card.seen, true);
  assert.deepEqual(pill, { textContent: '看过', hidden: false });
});

test('the schedule tab hides recommendation-only sorts and filters and restores them afterwards', async () => {
  const { helpers, elements } = createApp();
  const options = {};
  const option = (select, value) => (options[`${select}:${value}`] ||= { hidden: false });
  elements.sortBy.querySelector = selector => option('sort', selector.match(/value="([^"]+)"/u)[1]);
  elements.filterStatus.querySelector = selector => option('status', selector.match(/value="([^"]+)"/u)[1]);
  const data = snapshot(2);
  data.koreanDramas[0].yfspUrl = 'https://www.yfsp.tv/play/a';
  helpers.setAllData(data);
  helpers.setTVmazeCache([{ id: 1, name: '时间表节目', status: 'Ended' }]);
  helpers.bindFilters();
  helpers.switchTab('korean', { animate: false });
  elements.filterPlayable.checked = true;
  elements.filterStatus.value = 'complete';
  elements.filterStatus.dispatch('change');
  assert.equal(elements.filterToggle.textContent, '筛选（2）');

  await helpers.switchTab('tvmaze');
  assert.equal(option('sort', 'popular').hidden, true);
  assert.equal(option('status', 'complete').hidden, true);
  assert.equal(elements.playableFilterGroup.hidden, true);
  assert.equal(elements.filterStatus.value, 'all', 'a hidden selected option falls back to the visible default');
  assert.match(elements.showGrid.innerHTML, /时间表节目/u, 'the hidden playable filter does not empty the schedule');
  assert.equal(elements.filterToggle.textContent, '筛选');

  helpers.switchTab('korean', { animate: false });
  assert.equal(option('sort', 'popular').hidden, false);
  assert.equal(option('status', 'complete').hidden, false);
  assert.equal(elements.playableFilterGroup.hidden, false);
  assert.equal(elements.filterPlayable.checked, true);
  assert.equal(elements.filterStatus.value, 'complete', 'the hidden status filter is restored like the playable filter');
  assert.equal(elements.showGrid.children.length, 0, 'the playable and complete filters apply again outside the schedule');
  elements.filterStatus.value = 'all';
  elements.filterStatus.dispatch('change');
  assert.equal(elements.showGrid.children.length, 1, 'the playable filter applies again outside the schedule');
});

for (const [age, expectedWrites] of [[0, 0], [2 * DAY, 1]]) {
  test(`an unchanged background response ${expectedWrites ? 'refreshes an old' : 'does not rewrite a recent'} local cache`, async () => {
    const data = snapshot(3);
    const client = createApp(async () => ({ ok: true, json: async () => structuredClone(data) }), data, Date.now() - age);
    await client.helpers.loadData();
    assert.equal(client.getCacheWrites(), expectedWrites);
    assert.equal(client.elements.showGrid.children.length, 3);
  });
}

test('the static loading markup matches the first scripted skeleton so the grid does not jump', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const staticGrid = index.match(/<div class="show-grid is-compact" id="showGrid"[^>]*>([\s\S]*?)<\/div>\s*<div class="load-more"/u)?.[1] || '';
  const client = createApp(() => new Promise(() => {}));
  client.helpers.loadData();
  const normalize = html => html.replace(/<!--[\s\S]*?-->/gu, '').replace(/\s+/gu, ' ').trim();
  assert.ok(staticGrid.includes('skeleton-card'));
  assert.equal(normalize(staticGrid), normalize(client.elements.showGrid.innerHTML));
  assert.equal(client.elements.showGrid.getAttribute('aria-busy'), 'true');
});

test('the public payload omits empty optional fields without changing what the frontend renders', () => {
  const directory = mkdtempSync(join(tmpdir(), 'iyf-public-trim-'));
  try {
    const output = join(directory, 'shows.json');
    execFileSync(process.execPath, [fileURLToPath(new URL('./build-public-data.mjs', import.meta.url)), '--output', output]);
    const published = JSON.parse(readFileSync(output, 'utf8'));
    const details = JSON.parse(readFileSync(join(directory, 'details.json'), 'utf8'));
    const source = JSON.parse(readFileSync(new URL('../data/shows.json', import.meta.url), 'utf8'));
    const { helpers } = createApp();
    assert.ok(helpers.isShowDataset(published));
    assert.ok(helpers.isDetailDataset(details, published.detailRevision));
    const evidence = loadKoreanDramaEvidence();
    const verbatim = new Set(['firstSeenAt', 'scrapedAt', 'updateMsg', 'descriptionSource']);
    const referenceTime = Date.parse(published.generatedAt);
    const withoutDelay = markup => markup.replace(/style="animation-delay:[^"]+"/u, '');
    for (const category of ['koreanDramas', 'chineseVariety']) {
      for (const [index, show] of published[category].entries()) {
        const original = publicShowFacts(category === 'koreanDramas'
          ? applyVerifiedKoreanDrama(source[category][index], evidence, source.koreanSignals)
          : source[category][index], Date.parse(source.generatedAt));
        for (const [field, value] of Object.entries(show)) {
          if (verbatim.has(field)) continue;
          assert.ok(value !== null && value !== '' && value !== false && !(Array.isArray(value) && !value.length), `${category}[${index}].${field} is empty`);
        }
        const prose = details.details[show.detailIndex] || {};
        for (const field of ['description', 'descriptionSource', 'aiReason']) {
          assert.equal(Object.hasOwn(show, field), false, 'detail text is not part of the cold list');
          assert.equal(prose[field] ?? '', original[field] ?? '', `${field} is preserved in the sidecar`);
        }
        assert.equal(show.actor || '', original.actor || '', 'actor search data stays in the cold list');
        assert.equal(helpers.renderDetail(show, 2026, referenceTime, prose), helpers.renderDetail(original, 2026, referenceTime));
        assert.equal(show.lastLiveAt, original.lastLiveAt || undefined, 'live observation time is published for play-count freshness');
        assert.equal(Object.hasOwn(show, 'isAutoDiscovered'), false, 'the internal discovery flag is no longer rendered');
        assert.equal(withoutDelay(helpers.renderCard(show, 0, 2026, referenceTime)),
          withoutDelay(helpers.renderCard(original, 0, 2026, referenceTime)), `${show.title} renders identically after trimming`);
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function markedSnapshot(count = 4) {
  const data = snapshot(count);
  // 8 部时：喜剧·爱情 3 部、悬疑 3 部、其余无类型。
  data.koreanDramas.forEach((show, index) => Object.assign(show, {
    year: 2026, recommendScore: 40 - index, contentType: index < count * 3 / 8 ? '喜剧·爱情' : index < count * 6 / 8 ? '悬疑' : '',
  }));
  Object.assign(data.chineseVariety[0], { title: '奔跑综艺', mediaType: '综艺', year: 2026 });
  return data;
}

test('watched and want marks persist locally, sink watched cards and fill the personal list', () => {
  const client = createApp();
  const { helpers, elements } = client;
  helpers.setAllData(markedSnapshot());
  helpers.switchTab('korean', { animate: false });
  const titles = () => [...elements.showGrid.innerHTML.matchAll(/class="card-open"[^>]*>([^<]+)/gu)].map(match => match[1]);
  assert.deepEqual(titles(), ['剧目0', '剧目1', '剧目2', '剧目3']);
  assert.match(elements.showGrid.innerHTML, /data-mark-key="id:show-0"[\s\S]*?<span class="card-mark-pill" hidden><\/span>/u);

  // 在详情层里标记只就地更新；下一次筛选时看过的才沉底。
  const pressed = new Map();
  const group = { dataset: { markKey: 'id:show-0' }, querySelectorAll: () => [seenButton] };
  const seenButton = {
    dataset: { mark: 'seen' }, setAttribute: (name, value) => pressed.set(name, value),
    closest: selector => selector === '.card-marks' ? group : null,
  };
  helpers.toggleCardMark(seenButton);
  assert.equal(pressed.get('aria-pressed'), 'true');
  assert.equal(elements.showGrid.htmlWrites, 1, 'marking does not rebuild the grid');
  helpers.setMark('id:show-2', 'want');
  assert.deepEqual(JSON.parse(client.otherStorage.get('iyf:mark:v2:id:show-2')).kind, 'want');

  helpers.applyFilters();
  assert.deepEqual(titles(), ['剧目2', '剧目1', '剧目3', '剧目0'], 'want shows lead the list and watched ones sink');
  assert.match(elements.showGrid.innerHTML, /show-card is-seen"[^>]*>[\s\S]*<span class="card-mark-pill">看过<\/span>[\s\S]*剧目0/u);
  assert.match(elements.showGrid.innerHTML, /<span class="card-mark-pill">想看<\/span>[\s\S]*剧目2/u);
  helpers.switchTab('mine', { animate: false });
  assert.deepEqual(titles(), ['剧目2', '剧目0'], 'the personal list holds marked shows with watched ones last');

  const savedMarks = Object.fromEntries(client.otherStorage);
  elements.searchInput.value = '剧目';
  helpers.applyFilters();
  assert.deepEqual(titles(), ['剧目2', '剧目0'], 'search stays inside the personal list');
  helpers.toggleCardMark(seenButton);
  assert.deepEqual(titles(), ['剧目2'], 'removing a mark removes the card immediately');

  // 新会话从本地存储恢复；同一节目只有一个标记，再点一次取消。
  const restored = createApp(undefined, null, Date.now(), savedMarks);
  assert.equal(restored.helpers.getShowMark({ id: 'show-0', title: '剧目0', year: 2026 }), 'seen');
  assert.equal(restored.helpers.setMark('id:show-0', 'want'), 'want');
  assert.equal(restored.helpers.setMark('id:show-0', 'want'), '');
  assert.equal(restored.helpers.getShowMark({ id: 'show-0', title: '剧目0', year: 2026 }), '');
  restored.helpers.setMark('id:show-2', 'want');
  restored.helpers.setAllData(markedSnapshot());
  restored.helpers.switchTab('mine', { animate: false });
  assert.match(restored.elements.emptyMessage.textContent, /还没有标记节目/u);

  // 损坏或不相干的存储内容从空标记开始。
  const broken = createApp(undefined, null, Date.now(), { 'iyf:marks:v1': '{"kind":"iyf-marks","seen":["x"],"want":{"a|1":"bad"}}' });
  assert.equal(broken.helpers.getShowMark({ title: 'a', year: 1 }), '');
});

test('quick filter chips toggle the shared filters, genre and hide-watched state', () => {
  const client = createApp();
  const { helpers, elements, location } = client;
  helpers.setAllData(markedSnapshot(8));
  helpers.bindFilters();
  helpers.bindQuickFilters();
  helpers.switchTab('korean', { animate: false });
  const chips = () => [...elements.quickFilters.innerHTML.matchAll(/data-chip="(\w+)"(?: data-genre="([^"]+)")? aria-pressed="(\w+)">([^<]+)/gu)]
    .map(([, name, genre, pressed, label]) => `${genre || name}:${pressed}:${label}`);
  assert.deepEqual(chips(), ['playable:false:可播放', 'ongoing:false:连载中', 'score8:false:8 分以上', '喜剧:false:喜剧', '爱情:false:爱情', '悬疑:false:悬疑'],
    'genre chips need at least three shows');
  const click = dataset => elements.quickFilters.dispatch('click', { target: { closest: () => ({ dataset }) } });
  click({ chip: 'genre', genre: '喜剧' });
  assert.match(location.search, /genre=%E5%96%9C%E5%89%A7/u);
  assert.match(elements.resultSummary.textContent, /显示 3 个推荐结果 · 喜剧/u);
  assert.ok(chips().includes('喜剧:true:喜剧'));
  click({ chip: 'ongoing' });
  assert.equal(elements.filterStatus.value, 'ongoing');
  click({ chip: 'ongoing' });
  click({ chip: 'score8' });
  assert.equal(elements.filterScore.value, '8');
  click({ chip: 'score8' });
  click({ chip: 'playable' });
  assert.equal(elements.filterPlayable.checked, true);
  click({ chip: 'playable' });
  click({ chip: 'genre', genre: '喜剧' });
  assert.doesNotMatch(location.search, /genre=/u);

  helpers.setMark('id:show-1', 'seen');
  helpers.applyFilters();
  assert.ok(chips().includes('hideSeen:false:隐藏看过'), 'the hide-watched chip appears once something is marked watched');
  click({ chip: 'hideSeen' });
  assert.match(elements.resultSummary.textContent, /显示 7 个推荐结果 · 隐藏看过/u);
  assert.doesNotMatch(elements.showGrid.innerHTML, /class="card-open"[^>]*>剧目1</u);
  elements.resetFilters.dispatch('click');
  assert.match(elements.resultSummary.textContent, /显示 8 个推荐结果$/u);

  // 地址里的类型参数恢复筛选；畸形值被忽略。时间表标签只保留“连载中”。
  location.search = '?genre=%E6%82%AC%E7%96%91';
  helpers.handleUrlStateChange();
  assert.match(elements.resultSummary.textContent, /显示 3 个推荐结果 · 悬疑/u);
  location.search = '?genre=%3Cscript%3E';
  helpers.handleUrlStateChange();
  assert.match(elements.resultSummary.textContent, /显示 8 个推荐结果$/u);
  helpers.setTVmazeCache([]);
  helpers.switchTab('tvmaze', { animate: false });
  assert.deepEqual(chips(), ['ongoing:false:连载中']);
});

test('search covers every category with outside results after the current tab and labelled by category', () => {
  const { helpers, elements } = createApp();
  const data = markedSnapshot();
  data.koreanDramas[3].title = '奔跑少年';
  helpers.setAllData(data);
  elements.searchInput.value = '奔跑';
  helpers.switchTab('korean', { animate: false });
  const titles = [...elements.showGrid.innerHTML.matchAll(/class="card-open"[^>]*>([^<]+)/gu)].map(match => match[1]);
  assert.deepEqual(titles, ['奔跑少年', '奔跑综艺']);
  assert.equal(elements.showGrid.innerHTML.match(/meta-tag category">([^<]+)/gu).length, 1);
  assert.match(elements.showGrid.innerHTML, /meta-tag category">综艺</u);
  assert.match(elements.resultSummary.textContent, /搜索“奔跑” · 含其他分类 1 个/u);
  helpers.switchTab('variety', { animate: false });
  assert.match(elements.showGrid.innerHTML, /meta-tag category">韩剧</u);
  elements.searchInput.value = '';
  helpers.applyFilters();
  assert.doesNotMatch(elements.showGrid.innerHTML, /meta-tag category/u);
});

test('active filters without their own toggle appear as removable chips', () => {
  const { helpers, elements } = createApp();
  helpers.setAllData(markedSnapshot(8));
  helpers.bindFilters();
  helpers.bindQuickFilters();
  elements.searchInput.value = '剧目';
  elements.filterStatus.value = 'complete';
  elements.filterScore.value = '9';
  helpers.switchTab('korean', { animate: false });
  const removable = () => [...elements.quickFilters.innerHTML.matchAll(/chip-remove" type="button" data-chip="(\w+)">([^<]+)</gu)].map(match => `${match[1]}:${match[2]}`);
  assert.deepEqual(removable(), ['clearQuery:搜索“剧目”', 'clearStatus:已完结', 'clearScore:9 分以上']);
  assert.doesNotMatch(elements.quickFilters.innerHTML, /chip-remove[^>]*aria-pressed/u, 'a remove action is not a toggle, so it must not announce a pressed state');
  const click = chip => elements.quickFilters.dispatch('click', { target: { closest: () => ({ dataset: { chip } }) } });
  click('clearScore');
  assert.equal(elements.filterScore.value, '0');
  click('clearStatus');
  assert.equal(elements.filterStatus.value, 'all');
  assert.deepEqual(removable(), ['clearQuery:搜索“剧目”']);
  click('clearQuery');
  assert.equal(elements.searchInput.value, '');
  assert.deepEqual(removable(), []);
  assert.match(elements.resultSummary.textContent, /显示 8 个推荐结果$/u);
  elements.filterScore.value = '8';
  helpers.applyFilters();
  assert.deepEqual(removable(), [], 'the 8+ threshold already has its own toggle chip');
});

test('search matches normalized individual aliases and indexes new snapshot objects separately', () => {
  const { helpers, elements } = createApp();
  const data = snapshot(2);
  data.koreanDramas[0].titleAliases = ['旧译名', 'Ｆｉｎａｌ——Ｔａｂｌｅ'];
  helpers.setAllData(data);
  elements.searchInput.value = 'final table';
  helpers.switchTab('korean', { animate: false });
  assert.match(elements.showGrid.innerHTML, /剧目0/u);
  assert.doesNotMatch(elements.showGrid.innerHTML, /剧目1/u);

  elements.searchInput.value = '旧译名final';
  helpers.applyFilters();
  assert.equal(elements.showGrid.children.length, 0);
  const fresh = structuredClone(data);
  fresh.koreanDramas[0].titleAliases = ['新译名'];
  helpers.setAllData(fresh);
  elements.searchInput.value = '新译名';
  helpers.switchTab('korean', { animate: false });
  assert.equal(elements.showGrid.children.length, 1);
});

test('missing posters name the show and the load-more status states the remaining count first', () => {
  const { helpers, elements } = createApp();
  const data = snapshot(30);
  data.koreanDramas[0].title = '无海报<剧>';
  data.koreanDramas[1].coverImg = 'https://image.tmdb.org/t/p/original/x.jpg';
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  assert.match(elements.showGrid.innerHTML, /<div class="placeholder"><span aria-hidden="true">🎬<\/span><span class="placeholder-title" aria-hidden="true">无海报&lt;剧&gt;<\/span><\/div>/u);
  assert.match(elements.showGrid.innerHTML, /data-fallback-icon="🎬" data-fallback-title="剧目1">/u);
  assert.equal(elements.loadMoreStatus.textContent, '还有 6 部，继续下滑自动加载');
});

function wantStorage(entries) {
  return new Map(Object.entries(entries).map(([key, entry]) => [`iyf:mark:v2:${key}`, JSON.stringify(entry)]));
}

const cardTitles = grid => [...grid.innerHTML.matchAll(/class="card-open"[^>]*>([^<]+)/gu)].map(match => match[1]);

test('want shows lead every list in the saved order and a new want joins the end of that order', () => {
  const storage = wantStorage({ 'id:show-3': { kind: 'want', at: 100 }, 'id:show-1': { kind: 'want', at: 200 }, 'id:show-2': { kind: 'seen', at: 50 } });
  const client = createApp(undefined, null, Date.now(), storage);
  const { helpers, elements } = client;
  helpers.setAllData(markedSnapshot());
  helpers.switchTab('korean', { animate: false });
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目3', '剧目1', '剧目0', '剧目2'], 'older wants first, then the ranking, watched last');
  assert.doesNotMatch(elements.showGrid.innerHTML, /card-drag/u, 'only the personal list offers dragging');

  helpers.setMark('id:show-0', 'want');
  helpers.applyFilters();
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目3', '剧目1', '剧目0', '剧目2'], 'a new want goes after the ones already arranged');
  elements.sortBy.value = 'score';
  helpers.applyFilters();
  assert.deepEqual(cardTitles(elements.showGrid).slice(0, 3), ['剧目3', '剧目1', '剧目0'], 'another sort keeps the arranged wants on top');

  helpers.switchTab('mine', { animate: false });
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目3', '剧目1', '剧目0', '剧目2']);
  const handles = [...elements.showGrid.innerHTML.matchAll(/<article\b[^>]*data-mark-key="([^"]+)"[\s\S]*?<\/article>/gu)]
    .filter(([markup]) => markup.includes('class="card-drag"')).map(([, key]) => key);
  assert.deepEqual(handles, ['id:show-3', 'id:show-1', 'id:show-0'], 'every want card has a handle and watched cards have none');
  assert.match(elements.showGrid.innerHTML, /<button class="card-drag" type="button" aria-label="调整想看顺序：剧目3" aria-describedby="wantOrderHelp">/u);
  assert.match(elements.resultSummary.textContent, /按住 ⠿ 拖动调整想看顺序/u);
});

test('keyboard moves on a drag handle save the want order, survive a reload and leave filtered-out wants in place', () => {
  const storage = wantStorage({ 'id:show-3': { kind: 'want', at: 100 }, 'id:show-0': { kind: 'want', at: 200 }, 'id:show-1': { kind: 'want', at: 300 } });
  const client = createApp(undefined, null, Date.now(), storage);
  const { helpers, elements } = client;
  const status = client.document.createElement();
  const getElementById = client.document.getElementById;
  client.document.getElementById = id => id === 'wantOrderStatus' ? status : getElementById(id);
  const data = markedSnapshot();
  data.koreanDramas[0].actor = '同一演员';
  data.koreanDramas[1].actor = '同一演员';
  helpers.setAllData(data);
  helpers.bindWantReorder();
  helpers.switchTab('mine', { animate: false });
  const press = (key, markKey) => {
    const card = elements.showGrid.children.find(item => item.dataset.markKey === markKey);
    const handle = card.querySelector('.card-drag');
    let prevented = false;
    elements.showGrid.dispatch('keydown', { key, target: handle, preventDefault() { prevented = true; } });
    return prevented;
  };
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目3', '剧目0', '剧目1']);
  assert.equal(press('End', 'id:show-3'), true);
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目0', '剧目1', '剧目3']);
  assert.equal(status.textContent, '《剧目3》排在想看第 3 位，共 3 部');
  assert.equal(client.document.activeElement?.className, 'card-drag', 'focus stays on the moved handle');
  press('ArrowLeft', 'id:show-3');
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目0', '剧目3', '剧目1']);
  press('Home', 'id:show-1');
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目1', '剧目0', '剧目3']);
  assert.equal(press('Enter', 'id:show-1'), false, 'other keys keep their usual meaning');

  // 搜索只剩两部时调整它们，第三部想看不动。
  elements.searchInput.value = '同一演员';
  helpers.applyFilters();
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目1', '剧目0']);
  press('ArrowDown', 'id:show-1');
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目0', '剧目1']);
  assert.equal(status.textContent, '《剧目1》排在想看第 2 位，共 2 部');
  elements.searchInput.value = '';
  helpers.applyFilters();
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目0', '剧目1', '剧目3']);

  const reloaded = createApp(undefined, null, Date.now(), storage);
  reloaded.helpers.setAllData(markedSnapshot());
  reloaded.helpers.switchTab('korean', { animate: false });
  assert.deepEqual(cardTitles(reloaded.elements.showGrid), ['剧目0', '剧目1', '剧目3', '剧目2'], 'the saved order leads the category list after a reload');
  assert.deepEqual(JSON.parse(storage.get('iyf:mark:v2:id:show-3')), { kind: 'want', at: 100, pos: 3 }, 'reordering keeps when the show was marked');

  // 取消后重新标记想看，排到最后。
  reloaded.helpers.setMark('id:show-0', 'want');
  reloaded.helpers.setMark('id:show-0', 'want');
  reloaded.helpers.applyFilters();
  assert.deepEqual(cardTitles(reloaded.elements.showGrid), ['剧目1', '剧目3', '剧目0', '剧目2']);
});

test('dragging a want handle reorders the retained cards, saves the order and cancelling restores it', () => {
  const storage = wantStorage({ 'id:show-0': { kind: 'want', at: 100 }, 'id:show-1': { kind: 'want', at: 200 }, 'id:show-2': { kind: 'want', at: 300 }, 'id:show-3': { kind: 'seen', at: 1 } });
  const client = createApp(undefined, null, Date.now(), storage);
  const { helpers, elements, document } = client;
  helpers.setAllData(markedSnapshot());
  helpers.bindCardActions();
  helpers.bindWantReorder();
  helpers.switchTab('mine', { animate: false });
  const grid = elements.showGrid;
  const writes = grid.htmlWrites;
  const card = key => grid.children.find(item => item.dataset.markKey === key);
  let pointTarget = null;
  document.elementFromPoint = () => pointTarget;
  const pointer = (type, extra = {}) => grid.dispatch(type, { pointerId: 7, pointerType: 'touch', clientX: 10, clientY: 10, preventDefault() {}, ...extra });

  // 拖到第一张想看卡片上；看过的卡片不是落点。
  pointer('pointerdown', { target: card('id:show-2').querySelector('.card-drag') });
  pointer('lostpointercapture', { target: card('id:show-2').querySelector('.card-drag') });
  pointTarget = card('id:show-3');
  pointer('pointermove');
  assert.deepEqual(cardTitles(grid), ['剧目0', '剧目1', '剧目2', '剧目3'].map(String), 'markup is unchanged while dragging');
  assert.deepEqual(grid.children.map(item => item.dataset.markKey), ['id:show-0', 'id:show-1', 'id:show-2', 'id:show-3']);
  pointTarget = card('id:show-0');
  pointer('pointermove', { clientY: 5 });
  assert.deepEqual(grid.children.map(item => item.dataset.markKey), ['id:show-2', 'id:show-0', 'id:show-1', 'id:show-3']);
  assert.match(card('id:show-2').style.transform, /^translate\(/u, 'the dragged card follows the finger');
  pointer('pointerup');
  assert.equal(card('id:show-2').style.transform, '');
  assert.equal(grid.htmlWrites, writes, 'the dropped cards are kept instead of reloading their posters');
  assert.equal(JSON.parse(storage.get('iyf:mark:v2:id:show-2')).pos, 1);
  const reloaded = createApp(undefined, null, Date.now(), storage);
  reloaded.helpers.setAllData(markedSnapshot());
  reloaded.helpers.switchTab('mine', { animate: false });
  assert.deepEqual(cardTitles(reloaded.elements.showGrid), ['剧目2', '剧目0', '剧目1', '剧目3']);

  // 拖动结束后的那次点击不打开详情。
  let prevented = false;
  const link = { dataset: { showId: 'show-2' }, closest: selector => selector === '.card-open' ? link : null };
  grid.dispatch('click', { target: link, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);

  // 系统取消拖动（来电、手势被接管）时恢复原顺序，不保存。
  const saved = Object.fromEntries(storage);
  pointer('pointerdown', { target: card('id:show-1').querySelector('.card-drag') });
  pointTarget = card('id:show-2');
  pointer('pointermove');
  assert.deepEqual(grid.children.map(item => item.dataset.markKey), ['id:show-1', 'id:show-2', 'id:show-0', 'id:show-3']);
  pointer('pointercancel');
  assert.deepEqual(grid.children.map(item => item.dataset.markKey), ['id:show-2', 'id:show-0', 'id:show-1', 'id:show-3']);
  assert.deepEqual(Object.fromEntries(storage), saved);

  // 其他标签没有手柄，按下不开始拖动。
  helpers.switchTab('korean', { animate: false });
  pointer('pointerdown', { target: { closest: () => null } });
  pointer('pointerup');
  assert.deepEqual(Object.fromEntries(storage), saved);
});

test('cancelling a drag restores a long list that loaded another batch during the gesture', () => {
  const entries = {};
  for (let index = 0; index < 30; index++) entries[`id:show-${index}`] = { kind: 'want', at: index + 1 };
  const storage = wantStorage(entries);
  const client = createApp(undefined, null, Date.now(), storage);
  const { helpers, elements, document } = client;
  helpers.setAllData(snapshot(30));
  helpers.bindWantReorder();
  helpers.switchTab('mine', { animate: false });
  const grid = elements.showGrid;
  const keys = () => grid.children.map(item => item.dataset.markKey);
  const expected = Array.from({ length: 30 }, (_, index) => `id:show-${index}`);
  assert.deepEqual(keys(), expected.slice(0, 24));
  const card = key => grid.children.find(item => item.dataset.markKey === key);
  const pointer = (type, extra = {}) => grid.dispatch(type, { pointerId: 3, pointerType: 'touch', clientX: 10, clientY: 10, preventDefault() {}, ...extra });
  let pointTarget = null;
  document.elementFromPoint = () => pointTarget;
  const handle = card('id:show-23').querySelector('.card-drag');
  pointer('pointerdown', { target: handle });
  assert.equal(document.activeElement, handle, 'the handle takes focus so Escape reaches the list');
  pointTarget = card('id:show-0');
  pointer('pointermove');
  helpers.loadMoreShows();
  assert.equal(grid.children.length, 30);
  grid.dispatch('keydown', { key: 'Escape', target: handle, preventDefault() {} });
  assert.deepEqual(keys(), expected, 'cards loaded during the drag stay after the restored ones');
  assert.deepEqual(Object.fromEntries(storage), Object.fromEntries(wantStorage(entries)), 'cancelling saves nothing');

  // 加载了下一批后松手：保存新顺序，后加载的卡片也保留在渲染记录里。
  pointer('pointerdown', { target: card('id:show-1').querySelector('.card-drag') });
  pointTarget = card('id:show-0');
  pointer('pointermove');
  pointer('pointerup');
  helpers.applyFilters(false, { preserveVisibleCount: true });
  assert.deepEqual(keys(), ['id:show-1', 'id:show-0', ...expected.slice(2)]);
});

test('the detail sheet shows a want rank with move buttons that work without dragging', () => {
  const storage = wantStorage({ 'id:show-0': { kind: 'want', at: 100 }, 'id:show-1': { kind: 'want', at: 200 }, 'id:show-2': { kind: 'want', at: 300 } });
  const client = createApp(undefined, null, Date.now(), storage);
  const { helpers, elements } = client;
  const { dialog } = detailDialog(client);
  const data = markedSnapshot();
  helpers.setAllData(data);
  helpers.bindDetail();
  helpers.switchTab('korean', { animate: false });
  const third = helpers.renderDetail(data.koreanDramas[2]);
  assert.match(third, /<span class="want-order-rank">想看第 3 \/ 3 位<\/span>/u);
  assert.match(third, /data-want-move="top" aria-disabled="false">移到最前[\s\S]*data-want-move="down" aria-disabled="true">后移/u);
  assert.match(helpers.renderDetail(data.koreanDramas[0]), /data-want-move="up" aria-disabled="true">前移/u);
  assert.match(helpers.renderDetail(data.koreanDramas[3]), /data-want-order role="group" aria-label="想看顺序" hidden><\/div>/u, 'unmarked shows have no rank');

  helpers.openDetail(data.koreanDramas[2], { push: false });
  const click = (action, disabled = 'false') => {
    const button = { dataset: { wantMove: action }, getAttribute: () => disabled };
    dialog.dispatch('click', { target: { closest: selector => selector === '[data-want-move]' ? button : null } });
  };
  click('top');
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目2', '剧目0', '剧目1', '剧目3'], 'the list behind the sheet follows');
  click('up', 'true');
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目2', '剧目0', '剧目1', '剧目3'], 'a disabled button does nothing');
  click('down');
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目0', '剧目2', '剧目1', '剧目3']);
});

test('marking a watched show as want in the personal list adds its drag handle', () => {
  const storage = wantStorage({ 'id:show-0': { kind: 'want', at: 100 }, 'id:show-1': { kind: 'seen', at: 200 } });
  const { helpers, elements } = createApp(undefined, null, Date.now(), storage);
  helpers.setAllData(markedSnapshot());
  helpers.switchTab('mine', { animate: false });
  assert.equal(elements.showGrid.innerHTML.match(/class="card-drag"/gu).length, 1);
  const group = { dataset: { markKey: 'id:show-1' }, querySelectorAll: () => [] };
  helpers.toggleCardMark({ dataset: { mark: 'want' }, closest: selector => selector === '.card-marks' ? group : null });
  assert.deepEqual(cardTitles(elements.showGrid), ['剧目0', '剧目1']);
  assert.equal(elements.showGrid.innerHTML.match(/class="card-drag"/gu).length, 2, 'the same card order is rebuilt because the handle changed');
});

test('a migrated want keeps its arranged position', () => {
  const storage = wantStorage({ '旧片名|2026': { kind: 'want', at: 500, pos: 1 }, 'id:show-1': { kind: 'want', at: 100, pos: 2 } });
  const { helpers, elements } = createApp(undefined, null, Date.now(), storage);
  const data = markedSnapshot();
  data.koreanDramas[2].legacyMarkKeys = ['旧片名|2026'];
  helpers.setAllData(data);
  assert.equal(JSON.parse(storage.get('iyf:mark:v2:id:show-2')).pos, 1);
  helpers.switchTab('korean', { animate: false });
  assert.deepEqual(cardTitles(elements.showGrid).slice(0, 2), ['剧目2', '剧目1']);
});

test('a renamed seed migrates an old watchlist entry and shares the stable ID', () => {
  const { helpers, otherStorage } = createApp(undefined, null, Date.now(), {
    'iyf:marks:v1': JSON.stringify({ kind: 'iyf-marks', want: { '测试综艺|2026': 100 } }),
  });
  const data = snapshot();
  const show = Object.assign(data.chineseVariety[0], {
    id: 'live-3', seedId: 'seed-3', mediaType: '综艺', title: '测试综艺第3季', year: 2024,
    legacyMarkKeys: ['测试综艺|2026'], legacyIds: ['live-2'],
  });
  helpers.setAllData(data);
  assert.equal(helpers.getShowMark(show), 'want');
  assert.equal(JSON.parse(otherStorage.get('iyf:mark:v2:id:seed-3')).at, 100);
  assert.match(helpers.getDetailShareUrl(show), /show=seed-3#variety$/u);
  assert.equal(helpers.findShowById('live-2'), show);
});

test('read-only browser storage keeps earlier watchlist changes in the current tab', () => {
  const storage = new Map([['iyf:hide-seen:v2', 'false']]);
  storage.set = () => { throw new Error('Quota exceeded'); };
  const { helpers } = createApp(undefined, null, Date.now(), storage);
  const [first, second] = snapshot(2).koreanDramas;
  helpers.setMark(helpers.getMarkKey(first), 'want');
  helpers.setMark(helpers.getMarkKey(second), 'seen');
  assert.equal(helpers.getShowMark(first), 'want');
  assert.equal(helpers.getShowMark(second), 'seen');
  helpers.setMark(helpers.getMarkKey(first), 'want');
  assert.equal(helpers.getShowMark(first), '');
  assert.equal(helpers.getShowMark(second), 'seen');
});

test('independent tabs save marks and removals without replacing another show', () => {
  const storage = new Map();
  const tabs = Array.from({ length: 2 }, () => createApp(undefined, null, Date.now(), storage).helpers);
  tabs[0].setMark('id:first', 'seen');
  tabs[1].setMark('id:second', 'want');
  const reloaded = () => createApp(undefined, null, Date.now(), storage).helpers;
  assert.equal(reloaded().getShowMark({ id: 'first' }), 'seen');
  assert.equal(reloaded().getShowMark({ id: 'second' }), 'want');
  tabs[0].setMark('id:first', 'seen');
  assert.equal(reloaded().getShowMark({ id: 'first' }), '');
  assert.equal(reloaded().getShowMark({ id: 'second' }), 'want');
});

function hotSnapshot() {
  const data = snapshot(2);
  data.koreanHot = {
    weekStart: '2026-11-09', weekEnd: '2026-11-15',
    shows: [{ id: 'hot:only', title: '榜单新剧', year: 2026, mediaType: '电视剧', regional: '韩国',
      hotEvidence: [{ source: 'Netflix 全球非英语榜', url: 'https://www.netflix.com/tudum/top10/tv-non-english?week=2026-11-15', rank: 3 }] }],
  };
  return data;
}

test('marks on a hot-list-only show follow it into the catalogue and unlisted marks are counted', () => {
  const storage = new Map([['iyf:mark:v2:id:hot:only', JSON.stringify({ kind: 'seen', at: 50 })]]);
  const first = createApp(undefined, null, Date.now(), storage);
  first.helpers.setAllData(hotSnapshot());
  const hotShow = { id: 'hot:only', title: '榜单新剧', year: 2026 };
  assert.equal(first.helpers.getMarkKey(hotShow), '榜单新剧|2026', 'a hot-only card is keyed by title and year');
  assert.equal(first.helpers.getShowMark(hotShow), 'seen', 'an old hot: key migrates to the stable key');

  // 进入目录后片名不同：周榜副本带着旧键迁移；下榜后片名相同时按片名+年份迁移。
  const renamed = hotSnapshot();
  const catalogue = { id: 'real-1', title: '榜单新剧（韩版）', year: 2026 };
  renamed.koreanDramas.push(catalogue);
  renamed.koreanHot.shows = [{ ...catalogue, legacyMarkKeys: ['id:hot:only', '榜单新剧|2026'], hotEvidence: renamed.koreanHot.shows[0].hotEvidence }];
  const second = createApp(undefined, null, Date.now(), storage);
  second.helpers.setAllData(renamed);
  assert.equal(second.helpers.getShowMark(catalogue), 'seen');
  second.helpers.switchTab('mine', { animate: false });
  assert.match(second.elements.showGrid.innerHTML, /榜单新剧（韩版）/u);

  const third = createApp(undefined, null, Date.now(), storage);
  third.helpers.setAllData(snapshot(2));
  third.helpers.switchTab('mine', { animate: false });
  assert.match(third.elements.emptyMessage.textContent, /^1 个已标记节目暂不在当前推荐里/u);
  assert.equal(third.elements.resultSummary.textContent, '1 个已标记节目暂不在当前推荐里');
  third.helpers.setMark('id:show-0', 'want');
  third.helpers.applyFilters();
  assert.match(third.elements.resultSummary.textContent, /显示 1 个推荐结果 · 另有 1 个已标记节目暂不在当前推荐里/u);
});

test('an empty personal list without filters has a neutral summary', () => {
  const { helpers, elements } = createApp();
  helpers.setAllData(snapshot(2));
  helpers.switchTab('mine', { animate: false });
  assert.equal(elements.resultSummary.textContent, '片单里还没有节目');
  assert.match(elements.emptyMessage.textContent, /还没有标记节目/u);
});

test('the weekly hot tab shows chart ranks, the chart period and accessible compact evidence links', () => {
  const { helpers, elements } = createApp();
  const data = hotSnapshot();
  helpers.setAllData(data);
  helpers.switchTab('hot', { animate: false });
  assert.match(elements.showGrid.innerHTML, /<span class="badge badge-rank">全球榜第3名<span class="sr-only">/u);
  assert.match(elements.resultSummary.textContent, /榜期 2026-11-09 至 2026-11-15/u);
  const detail = helpers.renderDetail(data.koreanHot.shows[0]);
  assert.doesNotMatch(detail, /class="card-action"[^>]*>Netflix/u, 'evidence is not a heavy full-width button');
  assert.match(detail, /<a class="card-link"[^>]*>Netflix 全球非英语榜 第 3<span class="sr-only">：榜单新剧（新窗口）<\/span><\/a>/u);
  helpers.switchTab('korean', { animate: false });
  assert.doesNotMatch(elements.showGrid.innerHTML, /badge-rank/u, 'ranks only appear in the weekly chart');
  // 角标取最好名次所在的那张榜；不是 Netflix 的榜单仍写“原榜”。
  const [show] = data.koreanHot.shows;
  const badge = hotEvidence => {
    helpers.setAllData({ ...data, koreanHot: { ...data.koreanHot, shows: [{ ...show, hotEvidence }] } });
    helpers.switchTab('hot', { animate: false });
    return /badge-rank">([^<]+)</u.exec(elements.showGrid.innerHTML)?.[1];
  };
  const url = show.hotEvidence[0].url;
  assert.equal(badge([{ source: 'Netflix 台湾榜', rank: 2, url }, { source: 'Netflix 全球非英语榜', rank: 6, url }]), '台湾榜第2名');
  assert.equal(badge([{ source: 'FUNdex 话题榜', rank: 1, url }]), '原榜第1名');
});

test('an offline cache miss preserves the weekly tab and show link until the network resolves them', async () => {
  const data = hotSnapshot();
  const show = data.koreanHot.shows[0];
  show.contentType = '喜剧';
  data.koreanHot.shows.push({ ...show, id: 'hot:fantasy', title: '奇幻剧', contentType: '奇幻' });
  let offline = true;
  const client = createApp(async () => {
    if (offline) throw new Error('offline');
    return { ok: true, json: async () => data };
  }, snapshot(2));
  const { dialog, content } = detailDialog(client);
  const { helpers, location, elements, document } = client;
  await helpers.init();
  const tab = document.getElementById('tab-hot');
  assert.equal(tab.hidden, true, 'the offline Korean tab does not offer unavailable chart data');
  client.history.replaceState(null, '', '/?show=hot%3Aonly&genre=%E5%96%9C%E5%89%A7#hot');
  helpers.handleUrlStateChange();
  assert.equal(tab.hidden, false, 'history navigation exposes the selected tab');
  assert.equal(tab.getAttribute('aria-selected'), 'true');
  assert.equal(elements.emptyAction.textContent, '重试');
  assert.equal(location.hash, '#hot');
  assert.equal(new URL(location.href).searchParams.get('show'), 'hot:only');
  assert.equal(dialog.open, false);

  offline = false;
  await elements.emptyAction.dispatch('click');
  assert.equal(location.hash, '#hot');
  assert.ok(elements.showGrid.innerHTML.includes(show.title));
  assert.ok(!elements.showGrid.innerHTML.includes('奇幻剧'), 'the URL genre survives the offline cache and retry');
  assert.equal(dialog.open, true);
  assert.ok(content.innerHTML.includes(show.title));
});

test('an unchanged network response confirms when an old hot link should fall back', async () => {
  const data = snapshot(2);
  const client = createApp(async () => ({ ok: true, json: async () => structuredClone(data) }), data);
  Object.assign(client.location, { href: 'https://example.test/#hot', hash: '#hot' });
  await client.helpers.init();
  assert.equal(client.location.hash, '#korean');
  assert.match(client.elements.showGrid.innerHTML, /剧目0/u);
});

test('an empty latest chart week hides the weekly tab and an old hot link falls back', async () => {
  const data = hotSnapshot();
  data.koreanHot.shows = [];
  const client = createApp(async () => ({ ok: true, json: async () => structuredClone(data) }), structuredClone(data));
  Object.assign(client.location, { href: 'https://example.test/#hot', hash: '#hot' });
  await client.helpers.init();
  assert.equal(client.document.getElementById('tab-hot').hidden, true, 'an empty chart is not offered as a tab');
  assert.equal(client.location.hash, '#korean');
  assert.match(client.elements.showGrid.innerHTML, /剧目0/u);
});

test('a later-discovered watchlist alias cannot undo a canonical removal', () => {
  const data = snapshot(2);
  const show = data.koreanDramas[0];
  const aliasKey = 'iyf:mark:v2:id:hot:old';
  const canonicalKey = `iyf:mark:v2:id:${show.id}`;
  const storage = new Map([[aliasKey, JSON.stringify({ kind: 'want', at: 50 })],
    [canonicalKey, JSON.stringify({ kind: '', at: 100 })]]);
  show.legacyIds = ['hot:old'];
  const { helpers } = createApp(undefined, null, Date.now(), storage);
  helpers.setAllData(data);
  assert.equal(helpers.getShowMark(show), '');
  assert.equal(JSON.parse(storage.get(canonicalKey)).at, 100);
  assert.equal(JSON.parse(storage.get(aliasKey)).migrated, true);

  storage.set(canonicalKey, JSON.stringify({ kind: 'seen', at: 25 }));
  const reloaded = createApp(undefined, null, Date.now(), storage);
  reloaded.helpers.setAllData(data);
  assert.equal(reloaded.helpers.getShowMark(show), 'seen', 'migration cleanup is never a user removal');
});

test('watchlist changes in another tab preserve keyboard focus on the same card link', async () => {
  const data = snapshot(3);
  const storage = new Map();
  const { helpers, view, elements, document } = createApp(async () => ({ ok: true, json: async () => data }), null, Date.now(), storage);
  const listeners = new Map();
  view.addEventListener = (name, callback) => listeners.set(name, callback);
  await helpers.init();
  const grid = elements.showGrid;
  const focused = grid.children[0].querySelector('a[href]');
  focused.focus();
  const key = 'iyf:mark:v2:id:variety';
  storage.set(key, JSON.stringify({ kind: 'want', at: 100 }));
  listeners.get('storage')({ key });
  assert.equal(grid.contains(focused), false);
  assert.equal(document.activeElement, grid.children[0].querySelector('a[href]'));
  assert.equal(helpers.getShowMark(data.chineseVariety[0]), 'want');
});

test('latest release sorts by the earliest known date while recent additions sort by first seen', () => {
  const { helpers, elements } = createApp();
  const data = snapshot(2);
  Object.assign(data.koreanDramas[0], { isNew: true, publishTime: '2026-11-20T19:41:00Z',
    firstPublishTime: '2026-11-13T00:00:00Z', firstSeenAt: '2026-11-20T00:00:00Z' });
  Object.assign(data.koreanDramas[1], { isNew: true, publishTime: '2026-11-18', firstSeenAt: '2026-11-18T00:00:00Z' });
  helpers.setAllData(data);
  helpers.switchTab('korean', { animate: false });
  elements.sortBy.value = 'newest';
  helpers.applyFilters();
  assert.match(elements.showGrid.innerHTML, /剧目1[\s\S]*剧目0/u);
  helpers.switchTab('new', { animate: false });
  assert.match(elements.showGrid.innerHTML, /剧目0[\s\S]*剧目1/u);
});

test('arrow keys move between tabs without adding history entries while clicks still push', () => {
  const client = createApp();
  const { helpers, tabs, history, location } = client;
  helpers.setAllData(snapshot(2));
  helpers.bindTabs();
  helpers.switchTab('korean', { animate: false });
  for (let step = 0; step < 4; step++) {
    const current = tabs.find(tab => location.hash === `#${tab.dataset.tab}`);
    current.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
  }
  assert.equal(location.hash, '#new');
  assert.equal(history.pushes, 0);
  tabs[0].dispatch('click');
  assert.equal(history.pushes, 1);
  assert.equal(location.hash, '#korean');
});

test('an unknown shared show is dropped from the address once data has loaded', async () => {
  const client = createApp(async () => ({ ok: true, json: async () => snapshot(2) }));
  const { helpers, location, document } = client;
  const { dialog } = detailDialog(client);
  const notice = document.createElement();
  notice.hidden = true;
  const getElementById = document.getElementById;
  document.getElementById = id => id === 'detailNotice' ? notice : getElementById(id);
  helpers.bindDetail();
  location.search = '?show=missing';
  await helpers.loadData();
  assert.equal(dialog.open, false);
  assert.equal(notice.hidden, false, 'the notice explains the missing show once');
  assert.equal(location.search, '', 'show= is removed so later tabs do not repeat the notice');
  helpers.switchTab('variety');
  assert.equal(notice.hidden, true, 'the next tab change hides the notice');
});

test('closing a deep-linked detail sheet moves focus out of the hidden dialog', () => {
  const client = createApp();
  const { helpers, document, location } = client;
  const { dialog } = detailDialog(client);
  helpers.setAllData(snapshot(2));
  helpers.bindDetail();
  helpers.switchTab('korean', { animate: false });
  location.search = '?show=show-1';
  helpers.syncDetailFromUrl();
  assert.equal(dialog.open, true);
  const closeButton = document.createElement();
  dialog.children.push(closeButton);
  closeButton.focus();
  dialog.close();
  assert.equal(document.activeElement, document.getElementById('tab-korean'), 'focus never stays on the hidden close button');
  assert.equal(location.search, '');
});

test('the static quick-filter row matches the first scripted chips so the layout does not shift', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const staticChips = html.match(/<div class="quick-filters" id="quickFilters"[^>]*>([\s\S]*?)<\/div>/u)?.[1];
  const { helpers, elements } = createApp();
  helpers.setAllData(snapshot(2));
  helpers.updateQuickFilters();
  assert.equal(staticChips, elements.quickFilters.innerHTML);
});

test('new-year tabs select each category independently even when playback freshness stayed in the old year', async () => {
  const instant = Date.parse('2027-01-04T12:00:00Z');
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  }
  const data = {
    lastUpdated: '2026-12-30T12:00:00Z', generatedAt: '2027-01-04T08:00:00Z', sourceStatus: 'degraded',
    koreanDramas: [{ id: 'old', title: '上年韩剧', year: 2026 }, { id: 'new', title: '今年韩剧', year: 2027 },
      { id: 'future', title: '未来预告', year: 2028 }],
    chineseVariety: [{ id: 'variety-2026', title: '上年综艺', year: 2026 }],
  };
  const { helpers, elements } = createApp(async () => ({ ok: true, json: async () => data }), null, instant, {}, FixedDate);
  await helpers.loadData();
  helpers.switchTab('year');
  assert.equal(elements.yearTabLabel.textContent, '2027 新剧');
  assert.match(elements.showGrid.innerHTML, /今年韩剧/u);
  assert.doesNotMatch(elements.showGrid.innerHTML, /上年韩剧|未来预告/u);
  helpers.switchTab('varietyYear');
  assert.equal(elements.varietyYearTabLabel.textContent, '2026 新综艺');
  assert.match(elements.showGrid.innerHTML, /上年综艺/u);
});

test('TVmaze keeps the latest of two episodes for a programme shown on the same day', async () => {
  for (const reverse of [false, true]) {
    const rows = [
      { ...tvmazeRow(42, '双集排期'), number: 3, airtime: '20:00' },
      { ...tvmazeRow(42, '双集排期'), number: 4, airtime: '21:00' },
    ];
    let calls = 0;
    const { helpers, elements } = createApp(async () => ({
      ok: true, json: async () => ++calls === 1 ? (reverse ? [...rows].reverse() : rows) : [],
    }));
    await helpers.switchTab('tvmaze');
    assert.equal(elements.showGrid.children.length, 1);
    assert.match(elements.showGrid.innerHTML, /S1E4/u);
    assert.doesNotMatch(elements.showGrid.innerHTML, /S1E3/u);
  }
});

test('an open TVmaze tab can refresh an expired calendar date on return', async () => {
  let instant = Date.parse('2026-12-02T14:59:00Z');
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  }
  const dates = [];
  const { helpers } = createApp(async url => {
    dates.push(new URL(url).searchParams.get('date'));
    return { ok: true, json: async () => [] };
  }, null, instant, {}, FixedDate);
  await helpers.switchTab('tvmaze');
  assert.equal(dates[0], '2026-12-02');
  const calls = dates.length;
  helpers.refreshExpiredSchedule();
  assert.equal(dates.length, calls, 'still fresh before Korean midnight');
  instant += 2 * 60_000;
  helpers.refreshExpiredSchedule();
  assert.equal(dates[calls], '2026-12-03');
});

test('refreshing TVmaze on visibility change retains the current card and keyboard focus', async () => {
  let now = Date.parse('2026-12-02T04:00:00Z');
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  let nextTitle = '原时间表节目';
  let resume;
  let gate;
  const client = createApp(async url => {
    if (url === 'data/shows.json') return { ok: true, json: async () => snapshot() };
    await gate;
    return { ok: true, json: async () => [tvmazeRow(1, nextTitle)] };
  }, null, now, {}, FixedDate);
  const { helpers, elements, document } = client;
  const listeners = new Map();
  document.addEventListener = (name, callback) => listeners.set(name, callback);
  await helpers.init();
  await helpers.switchTab('tvmaze');
  const oldLink = elements.showGrid.children[0].querySelector('a[href]');
  oldLink.focus();
  gate = new Promise(resolve => { resume = resolve; });
  now += 16 * 60_000;
  nextTitle = '已更新时间表节目';
  document.visibilityState = 'visible';
  listeners.get('visibilitychange')();
  assert.equal(document.activeElement, oldLink);
  assert.equal(elements.showGrid.contains(oldLink), true);
  resume();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements.showGrid.innerHTML, /已更新时间表节目/u);
  assert.equal(document.activeElement, elements.showGrid.children[0].querySelector('a[href]'));
});

test('sidecar is lazy and cached by revision while legacy inline detail remains usable', async () => {
  const rev = 'a'.repeat(64);
  const body = {detailRevision: rev, details: [{description: '详情侧车 <安全>', descriptionSource: 'ai', aiReason: '有演技'}]};
  const data = snapshot();
  Object.assign(data, {detailRevision: rev});
  Object.assign(data.koreanDramas[0], {detailIndex: 0, actor: '能搜索的演员'});
  const requests = [];
  const client = createApp(async url => {
    requests.push(url);
    return {ok: true, json: async () => url === 'data/details.json' ? body : data};
  });
  const {dialog, content} = detailDialog(client);
  const pane = {innerHTML: ''};
  dialog.querySelector = selector => selector === '[data-detail-prose]' ? pane : null;
  await client.helpers.loadData();
  assert.deepEqual(requests, ['data/shows.json'], 'no initial sidecar request');
  assert.equal(client.helpers.openDetail(data.koreanDramas[0]), true);
  assert.match(content.innerHTML, /能搜索的演员/u);
  assert.match(content.innerHTML, /正在加载简介/u);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ['data/shows.json', 'data/details.json']);
  assert.match(pane.innerHTML, /详情侧车 &lt;安全&gt;/u);

  const offline = createApp(async () => { throw new Error('offline'); }, data, Date.now(), client.otherStorage);
  const old = detailDialog(offline);
  await offline.helpers.loadData();
  offline.helpers.openDetail(data.koreanDramas[0]);
  assert.match(old.content.innerHTML, /详情侧车 &lt;安全&gt;/u);
  const inline = {...data.koreanDramas[0], description: '旧快照仍能显示'}; delete inline.detailIndex;
  assert.match(offline.helpers.renderDetail(inline), /旧快照仍能显示/u);
});

test('an older or mismatched sidecar cannot hydrate a newer detail dialog', async () => {
  const stale = 'b'.repeat(64), fresh = 'c'.repeat(64);
  const a = snapshot(), b = snapshot();
  a.detailRevision = stale; b.detailRevision = fresh;
  a.koreanDramas[0].detailIndex = b.koreanDramas[0].detailIndex = 0;
  const waiting = [];
  const client = createApp(() => new Promise(resolve => waiting.push(resolve)));
  const {dialog} = detailDialog(client);
  const pane = {innerHTML: ''};
  dialog.querySelector = selector => selector === '[data-detail-prose]' ? pane : null;
  client.helpers.setAllData(a);
  client.helpers.openDetail(a.koreanDramas[0], {push: false});
  client.helpers.setAllData(b);
  client.helpers.openDetail(b.koreanDramas[0], {push: false});
  waiting[0]({ok: true, json: async () => ({detailRevision: stale, details: [{description:'旧版本'}]})});
  waiting[1]({ok: true, json: async () => ({detailRevision: stale, details: [{description:'错版本'}]})});
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(pane.innerHTML, /旧版本|错版本/u);
  assert.match(pane.innerHTML, /简介暂未加载.*重试简介/u);
  assert.equal(client.otherStorage.has('iyf:show-details:v1'), false);
});

test('retrying an out-of-date detail refreshes the list and hydrates the new row', async () => {
  const a = snapshot(), b = snapshot();
  a.detailRevision = 'a'.repeat(64);
  b.detailRevision = 'b'.repeat(64);
  a.koreanDramas[0].detailIndex = b.koreanDramas[0].detailIndex = 0;
  const requests = [];
  let nextList = a;
  const client = createApp(async url => {
    requests.push(url);
    return {ok: true, json: async () => url === 'data/details.json'
      ? { detailRevision: b.detailRevision, details: [{description: '新版简介'}] } : nextList };
  });
  const {dialog} = detailDialog(client);
  const pane = {innerHTML: ''};
  dialog.querySelector = selector => selector === '[data-detail-prose]' ? pane : null;
  client.helpers.bindDetail();
  await client.helpers.loadData();
  client.helpers.openDetail(a.koreanDramas[0]);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(pane.innerHTML, /data-detail-refresh-list/u);
  nextList = b;
  dialog.dispatch('click', {target: {closest: selector => selector === '[data-detail-retry]'
    ? {hasAttribute: () => true} : null}});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ['data/shows.json', 'data/details.json', 'data/shows.json', 'data/details.json']);
  assert.match(pane.innerHTML, /新版简介/u);
});

test('retrying a detail row that was skipped as malformed requests it again', async () => {
  const data = snapshot(2);
  data.detailRevision = 'c'.repeat(64);
  data.koreanDramas[0].detailIndex = 0;
  data.koreanDramas[1].detailIndex = 1;
  const requests = [];
  let details = { detailRevision: data.detailRevision, details: [{ description: 42 }, { description: '另一部的简介' }] };
  const client = createApp(async url => {
    requests.push(url);
    return { ok: true, json: async () => url === 'data/details.json' ? details : data };
  });
  const { dialog, content } = detailDialog(client);
  const pane = { innerHTML: '' };
  dialog.querySelector = selector => selector === '[data-detail-prose]' ? pane : null;
  client.helpers.bindDetail();
  await client.helpers.loadData();
  client.helpers.openDetail(data.koreanDramas[0]);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(pane.innerHTML, /重试简介/u);
  details = { detailRevision: data.detailRevision, details: [{ description: '修好的简介' }, { description: '另一部的简介' }] };
  dialog.dispatch('click', { target: { closest: selector => selector === '[data-detail-retry]' ? { hasAttribute: () => false } : null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ['data/shows.json', 'data/details.json', 'data/details.json']);
  assert.match(pane.innerHTML, /修好的简介/u);
  client.helpers.openDetail(data.koreanDramas[1]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 3, 'a usable cached row is still served from the cache');
  assert.match(content.innerHTML + pane.innerHTML, /另一部的简介/u);
});

test('row-level sanitizing keeps valid programmes while the strict build contract still rejects the payload', async () => {
  const { createRequire } = await import('node:module');
  const { sanitizeShowDataset, isShowDataset, sanitizeDetailDataset, isDetailDataset } = createRequire(import.meta.url)('../js/app.js');
  const evidence = { source: 'Netflix', rank: 1, url: 'https://www.netflix.com/tudum/top10' };
  const data = {
    lastUpdated: '2026-12-01T00:00:00Z',
    koreanDramas: [{ id: 'good', title: '正常剧' }, { id: 'bad', title: '坏剧', playCount: '12' }],
    chineseVariety: [{ id: 'variety', title: '综艺' }],
    koreanHot: { weekStart: '2026-11-24', weekEnd: '2026-11-30', shows: [
      { id: 'hot-good', title: '热播', hotEvidence: [evidence] }, { id: 'hot-bad', title: '热播坏', hotEvidence: [] },
    ] },
  };
  const result = sanitizeShowDataset(data);
  assert.equal(result.dropped, 2);
  assert.deepEqual(result.data.koreanDramas.map(show => show.id), ['good']);
  assert.deepEqual(result.data.koreanHot.shows.map(show => show.id), ['hot-good']);
  assert.equal(data.koreanDramas.length, 2, 'the network response object is not mutated');
  assert.equal(isShowDataset(data), false, 'the build gate keeps failing on any malformed row');
  assert.equal(isShowDataset(result.data), true);
  const clean = sanitizeShowDataset(result.data);
  assert.equal(clean.data, result.data, 'a clean snapshot keeps its identity so unchanged responses reuse rendered cards');
  assert.equal(sanitizeShowDataset({ ...data, koreanDramas: 'broken' }), null, 'a broken structure is still a failed load');

  const revision = 'a'.repeat(64);
  const details = { detailRevision: revision, details: [{ description: '简介' }, { description: 42 }] };
  const sanitizedDetails = sanitizeDetailDataset(details, revision);
  assert.equal(sanitizedDetails.dropped, 1);
  assert.deepEqual(sanitizedDetails.data.details, [{ description: '简介' }, null], 'row positions stay aligned with detailIndex');
  assert.equal(isDetailDataset(details, revision), false);
  assert.equal(isDetailDataset(sanitizedDetails.data, revision), false, 'a placeholder row never passes the build gate');
});

test('a missing requested detail does not poison a concurrent valid row from the same revision', async () => {
  const data = snapshot(2);
  data.detailRevision = 'd'.repeat(64);
  data.koreanDramas[0].detailIndex = 9;
  data.koreanDramas[1].detailIndex = 0;
  let finish;
  let count = 0;
  const client = createApp(() => { count++; return new Promise(resolve => { finish = resolve; }); });
  const { dialog } = detailDialog(client);
  const pane = { innerHTML: '' };
  dialog.querySelector = selector => selector === '[data-detail-prose]' ? pane : null;
  client.helpers.setAllData(data);
  client.helpers.openDetail(data.koreanDramas[0], { push: false });
  client.helpers.openDetail(data.koreanDramas[1], { push: false });
  assert.equal(count, 1, 'same revision uses one fetch');
  finish({ ok: true, json: async () => ({ detailRevision: data.detailRevision, details: [{ description: '完好的节目简介' }] }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(pane.innerHTML, /完好的节目简介/u);
  assert.doesNotMatch(pane.innerHTML, /重试简介/u);
});

test('discovery navigation expands and the picker opens different eligible shows', () => {
  const client = createApp();
  const { helpers, elements } = client;
  const { dialog, content } = detailDialog(client);
  helpers.setAllData(snapshot(2));
  helpers.bindTabs();
  helpers.switchTab('korean', { animate: false });
  elements.moreTabs.dispatch('click');
  assert.equal(elements.categories.classList.contains('expanded'), true);
  assert.equal(elements.pickShow.hidden, false);
  elements.pickShow.dispatch('click');
  assert.equal(dialog.open, true);
  const first = content.innerHTML;
  dialog.close();
  elements.pickShow.dispatch('click');
  assert.notEqual(content.innerHTML, first);
  dialog.close();
  helpers.switchTab('mine', { animate: false });
  assert.equal(elements.pickShow.hidden, true);
  assert.equal(elements.app.classList.contains('empty-list'), true);
  elements.emptyAction.onclick();
  assert.equal(elements.app.classList.contains('empty-list'), false);
});

test('a stalled show says how far it got instead of implying it is still airing', () => {
  const { helpers } = createApp();
  const drama = { id: 'k', title: '停更剧', mediaType: '电视剧', currentEpisode: 12, updateStatus: '更新到12', isStalled: true };
  assert.match(helpers.renderCard(drama, 0, 2026), /class="card-status ">已更12集 · 近期无更新</u);
  const variety = { id: 'v', title: '停更综艺', mediaType: '综艺', currentEpisode: 1, updateStatus: '更新到20261024(陪看第1期)', isStalled: true };
  assert.match(helpers.renderCard(variety, 0, 2026), /更新至10月24日（陪看第1期）/u, 'a dated status already says when it stopped');
  assert.match(helpers.renderCard({ id: 's', title: '未知综艺', mediaType: '综艺' }, 0, 2026), /更新情况未知/u);
});

function catalog() {
  const drama = (id, title, contentType, actor, recommendScore, extra = {}) =>
    ({ id, title, mediaType: '电视剧', contentType, actor, recommendScore, yfspUrl: `https://www.kubb.tv/play/${id}`, ...extra });
  return {
    lastUpdated: new Date().toISOString(),
    koreanDramas: [
      drama('a', '海边恋人', '剧情·奇幻·爱情', '金甲,李乙', 100),
      drama('b', '奇幻同伴', '剧情·奇幻', '朴丙', 60),
      drama('c', '同一主演', '剧情', '金甲', 60),
      drama('d', '普通剧情', '剧情', '崔丁', 90),
      drama('e', '毫无关系', '悬疑', '郑戊', 200),
      drama('f', '海', '爱情', '', 50),
    ],
    chineseVariety: [{ id: 'v', title: '海边综艺', mediaType: '综艺', contentType: '奇幻', actor: '金甲', recommendScore: 300 }],
  };
}
const similarIds = html => [...html.matchAll(/data-detail-similar="([^"]+)"/gu)].map(match => match[1]);

test('similar shows favour rare shared genres and shared cast, and leave out watched, unrelated and other-category shows', () => {
  const { helpers } = createApp();
  const data = catalog();
  helpers.setAllData(data);
  const ids = similarIds(helpers.renderDetail(data.koreanDramas[0]));
  assert.deepEqual(new Set(ids.slice(0, 2)), new Set(['b', 'c']));
  for (const id of ['a', 'e', 'v']) assert.equal(ids.includes(id), false, `${id} is not similar`);
  helpers.setMark('id:b', 'seen');
  assert.equal(similarIds(helpers.renderDetail(data.koreanDramas[0])).includes('b'), false);
  assert.doesNotMatch(helpers.renderDetail(data.koreanDramas[4]), /相似推荐/u, 'no filler when nothing is similar');
});

test('actors and genres link to their list only when it holds another show', () => {
  const { helpers } = createApp();
  const data = catalog();
  helpers.setAllData(data);
  const html = helpers.renderDetail(data.koreanDramas[0]);
  assert.match(html, /<a class="detail-explore" data-detail-explore href="\?q=%E9%87%91%E7%94%B2#korean">金甲/u);
  assert.doesNotMatch(html, /<a[^>]*>李乙/u);
  assert.match(html, /href="\?genre=%E5%A5%87%E5%B9%BB#korean">奇幻/u);
  assert.match(helpers.renderDetail(data.chineseVariety[0]), /<span class="meta-tag">奇幻<\/span>/u, 'counts are per category');
});

test('search puts title matches before cast matches and accepts several words', () => {
  const client = createApp();
  const { helpers, elements } = client;
  const data = catalog();
  data.koreanDramas[4].actor = '海';
  helpers.setAllData(data);
  const titles = query => {
    elements.searchInput.value = query;
    helpers.switchTab('korean', { animate: false });
    return [...elements.showGrid.innerHTML.matchAll(/class="card-open"[^>]*>([^<]+)</gu)].map(match => match[1]);
  };
  assert.deepEqual(titles('海'), ['海', '海边恋人', '毫无关系', '海边综艺'], 'exact title, title prefix, cast, then other categories');
  assert.deepEqual(titles('金甲 爱情'), ['海边恋人']);
  assert.deepEqual(titles('金甲 悬疑'), []);
  elements.searchInput.value = '海';
  helpers.setMark('id:e', 'want');
  helpers.applyFilters();
  assert.match(elements.showGrid.innerHTML, /^\s*<article[^>]*data-mark-key="id:e"/u, 'want shows stay on top in search results too');
});

test('following similar shows adds history steps, and picking another show replaces the current one', () => {
  const client = createApp();
  const { helpers, elements } = client;
  const { dialog, content } = detailDialog(client);
  const data = catalog();
  helpers.setAllData(data);
  helpers.bindDetail();
  helpers.bindTabs();
  helpers.switchTab('korean', { animate: false });
  const click = (name, dataset = {}) => {
    const target = { dataset, closest: selector => selector === `[${name}]` ? target : null };
    dialog.dispatch('click', { target, preventDefault() {} });
  };
  helpers.openDetail(data.koreanDramas[0]);
  const opened = client.history.pushes;
  click('data-detail-similar', { detailSimilar: 'b' });
  assert.match(content.innerHTML, /id="detailTitle">奇幻同伴</u);
  assert.equal(client.history.pushes, opened + 1);
  assert.doesNotMatch(content.innerHTML, /data-detail-repick/u);

  dialog.close();
  elements.pickShow.dispatch('click');
  const picked = content.innerHTML.match(/id="detailTitle">([^<]+)</u)[1];
  const pushes = client.history.pushes;
  click('data-detail-repick');
  assert.notEqual(content.innerHTML.match(/id="detailTitle">([^<]+)</u)[1], picked);
  assert.equal(client.history.pushes, pushes, 'one Back leaves the picker however often it was used');
});

test('the picker starts with the only playable show, then moves on instead of repeating it', () => {
  const client = createApp();
  const { helpers, elements } = client;
  const { dialog, content } = detailDialog(client);
  const data = catalog();
  for (const show of data.koreanDramas) if (show.id !== 'f') delete show.yfspUrl;
  helpers.setAllData(data);
  helpers.bindDetail();
  helpers.bindTabs();
  helpers.switchTab('korean', { animate: false });
  elements.pickShow.dispatch('click');
  assert.match(content.innerHTML, /id="detailTitle">海</u);
  const target = { dataset: {}, closest: selector => selector === '[data-detail-repick]' ? target : null };
  dialog.dispatch('click', { target, preventDefault() {} });
  assert.doesNotMatch(content.innerHTML, /id="detailTitle">海</u);
});

test('a genre link keeps the order chosen on screen, and Back to a picked show still offers another pick', () => {
  const client = createApp();
  const { helpers, elements, location } = client;
  const { dialog, content } = detailDialog(client);
  helpers.setAllData(catalog());
  helpers.bindDetail();
  helpers.bindTabs();
  helpers.switchTab('korean', { animate: false });
  elements.pickShow.dispatch('click');
  const saved = { state: client.history.state, url: `/${location.search}#korean` };
  assert.equal(saved.state.picked, true);
  // 选到哪部是随机的：换看另一部，不能恰好是同一部。
  helpers.openDetail(helpers.findShowById(location.search.includes('show=a') ? 'b' : 'a'));
  assert.doesNotMatch(content.innerHTML, /data-detail-repick/u);
  client.history.replaceState(saved.state, '', saved.url);
  helpers.syncDetailFromUrl();
  assert.match(content.innerHTML, /data-detail-repick/u);

  elements.sortBy.value = 'popular';
  const link = { dataset: {}, getAttribute: () => '?genre=%E5%89%A7%E6%83%85#korean', closest: selector => selector === '[data-detail-explore]' ? link : null };
  dialog.dispatch('click', { target: link, preventDefault() {} });
  assert.match(location.search, /sort=popular/u);
});

test('a close request the browser will not let the page stop does not add a second Back', () => {
  const client = createApp();
  const { helpers } = client;
  const { dialog } = detailDialog(client);
  const steps = [];
  client.history.back = () => steps.push(-1);
  client.history.go = count => steps.push(count);
  helpers.setAllData(catalog());
  helpers.bindDetail();
  helpers.switchTab('korean', { animate: false });
  helpers.openDetail(helpers.findShowById('a'));
  helpers.openDetail(helpers.findShowById('b'));
  dialog.dispatch('cancel', { target: dialog, cancelable: false, preventDefault() {} });
  dialog.close();
  assert.deepEqual(steps, [-2]);
});

test('a list entry that kept an old sheet marker does not make closing skip past the list', () => {
  const client = createApp();
  const { helpers } = client;
  const { dialog } = detailDialog(client);
  const steps = [];
  client.history.back = () => steps.push(-1);
  client.history.go = count => steps.push(count);
  helpers.setAllData(catalog());
  helpers.bindDetail();
  helpers.switchTab('korean', { animate: false });
  client.history.replaceState({ iyfDetail: true, depth: 1 }, '', '/#korean');
  helpers.openDetail(helpers.findShowById('a'));
  dialog.close();
  assert.deepEqual(steps, [-1]);
});
