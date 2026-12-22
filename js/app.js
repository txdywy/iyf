/**
 * 韩剧 & 综艺推荐网站 - 前端应用
 */

(function () {
  'use strict';

  const DATA_URL = 'data/shows.json';
  const DETAILS_URL = 'data/details.json';
  const DETAILS_CACHE_KEY = 'iyf:show-details:v1';
  const DETAIL_FIELDS = ['description', 'descriptionSource', 'aiReason'];
  const DETAIL_REVISION = /^[a-f0-9]{64}$/u;
  const DATA_CACHE_VERSION = 3;
  const DATA_CACHE_KEY = `iyf:shows-cache:v${DATA_CACHE_VERSION}`;
  const DATA_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
  const DATA_CACHE_CLOCK_SKEW_MS = 5 * 60 * 1000;
  // 内容未变的后台响应不必每次重写整份缓存；超过一天再刷新确认时间，保留过期判断的意义。
  const DATA_CACHE_REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
  const DATA_REQUEST_TIMEOUT_MS = 10000;
  const INITIAL_RENDER_COUNT = 24;
  const RENDER_BATCH_SIZE = 24;
  const VALID_TABS = new Set(['korean', 'hot', 'year', 'varietyYear', 'variety', 'new', 'classic', 'mine', 'tvmaze']);
  const TAB_ALIASES = Object.freeze({
    year2026: 'year',
    variety2026: 'varietyYear',
    // 已下线的快照链接回到主列表，避免旧书签落到空页面。
    trakt: 'korean',
    mdl: 'korean',
  });
  const REMOTE_CACHE_TTL_MS = 15 * 60 * 1000;
  const REMOTE_PARTIAL_CACHE_TTL_MS = 60 * 1000;
  const REMOTE_REQUEST_TIMEOUT_MS = 12000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const DATA_STALE_AFTER_MS = 36 * 60 * 60 * 1000;
  const DEFAULT_SORT_BY_TAB = { new: 'newest', tvmaze: 'newest' };
  const VALID_FILTER_STATUS = new Set(['all', 'ongoing', 'complete']);
  const VALID_FILTER_SCORES = new Set(['0', '7', '8', '9']);
  const VALID_SORTS = new Set(['recommend', 'score', 'newest', 'popular']);
  // 时间表没有播放量、完结筛选意义有限，也没有爱壹帆播放源；这些控件在该标签中隐藏。
  const TVMAZE_HIDDEN_SORTS = new Set(['popular']);
  const TVMAZE_HIDDEN_STATUS = new Set(['complete']);
  const YEAR_FILTERED_TABS = new Set(['year', 'varietyYear']);
  const AI_BADGE_MIN_SCORE = 70;
  // 最后一次实际观测超过 14 天的播放量已冻结，只能作为历史参考。
  const PLAY_COUNT_STALE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;
  const REMOTE_TAB_LABELS = { tvmaze: 'TVmaze 韩国电视剧时间表' };
  const REMOTE_LINK_HOSTS = Object.freeze({
    tvmaze: new Set(['www.tvmaze.com']),
    tvmazeImage: new Set(['static.tvmaze.com']),
  });
  const TVMAZE_TIME_ZONE = 'Asia/Seoul';
  // “看过/想看”只存在本机浏览器；按稳定节目 ID 逐条存储（只在周榜出现的节目按片名+年份），来源 ID 变化后由 migrateMarks 迁移。
  const MARKS_KEY = 'iyf:marks:v1';
  const MARK_ENTRY_PREFIX = 'iyf:mark:v2:';
  const HIDE_SEEN_KEY = 'iyf:hide-seen:v2';
  const MARKS_MAX_ENTRIES = 2000;
  const MARK_KINDS = ['want', 'seen'];
  const MARK_LABELS = { want: '想看', seen: '看过' };
  // 拖动想看卡片时，手指离屏幕上下边缘多近开始自动滚动，以及每帧最多滚多少。
  const WANT_DRAG_EDGE_PX = 72;
  const WANT_DRAG_MAX_SCROLL_PX = 18;
  // 快捷类型标签：至少 3 部、且不超过当前分类一半（“剧情”“真人秀”这类几乎全选的类型没有筛选意义）。
  const QUICK_GENRE_MIN_COUNT = 3;
  const QUICK_GENRE_MAX_SHARE = 0.5;
  const QUICK_GENRE_LIMIT = 6;
  const GENRE_MAX_LENGTH = 12;
  const SEARCH_PLACEHOLDER = '搜索全部韩剧和综艺的剧名/演员…';
  const SEARCH_PLACEHOLDER_SCHEDULE = '搜索时间表中的剧名…';
  let allData = null;
  let _dataIncomplete = false;
  let _hotAvailabilityUnconfirmed = false;
  let _dataLoadFailed = false;
  let _dataLoadNotice = '';
  let _dataRequestVersion = 0;
  let currentShows = [];
  let activeTabName = 'korean';
  const _tabSortPreferences = new Map();
  let _tabRequestVersion = 0;
  let _tabAbortController = null;
  let _isTabLoading = false;
  let _tabLoadError = null;
  const _tabRequestTimeouts = new WeakMap();
  let _filteredShows = [];
  let _visibleShowCount = INITIAL_RENDER_COUNT;
  let _renderedShowItems = [];
  let _renderedContext = null;
  let _renderedShowCount = 0;
  let _loadMoreObserver = null;
  let _isLoadingMore = false;
  let _recommendationMaximum = 1;
  let _genreFilter = '';
  // 进入时间表时被暂时隐藏的状态筛选（“已完结”）。
  let _scheduleHiddenStatus = '';
  // 搜索跨全部分类时，来自当前标签之外的结果；卡片上标出所属分类。
  let _outsideShows = new Set();
  let _outsideResultCount = 0;
  const _searchFields = new WeakMap();
  const _unsavedMarks = new Map();
  let _marks = loadMarks();
  // 标记种类（不含想看顺序）每变一次加一；片单里的拖动手柄随标记出现，卡片复用要随之失效。
  let _marksRevision = 0;
  // 正在拖动的想看卡片；拖动结束后的那次点击不打开详情。
  let _wantDrag = null;
  let _suppressCardClickUntil = 0;
  // 详情层当前展示的节目；地址里的 show= 参数与它保持一致，可直接分享。
  let _detailShow = null;
  let _openDetailRevision = '';
  // 当前详情由“帮我选一部”打开时，可以直接换下一部。
  let _detailPicked = false;
  let _lastPick = '';
  // 同一份数据里每位演员、每个类型各有几部节目；换数据后重算。
  let _catalogIndex = null;
  let _detailRequestToken = 0;
  let _cachedDetails = null;
  const _detailsInFlight = new Map();
  // 海报 sizes 必须与网格断点一致：紧凑网格窄屏 3 列（间距 10px、左右各 10px）、平板 4 列（间距 12px、左右各 14px），
  // 宽屏 auto-fill minmax(170px, 1fr)，单列最宽约 216px。
  const POSTER_SIZES_COMPACT = '(max-width: 480px) calc((100vw - 40px) / 3), (max-width: 768px) calc((100vw - 64px) / 4), 216px';
  // 完整卡片（时间表）：宽屏网格为 minmax(220px, 1fr)、18px 间距、左右各 20px 留白、容器最宽 1240px。
  const POSTER_SIZES_FULL = '(max-width: 480px) 112px, (max-width: 768px) calc((100vw - 42px) / 2), (max-width: 973px) calc((100vw - 76px) / 3), (max-width: 1211px) calc((100vw - 94px) / 4), 226px';
  const POSTER_SIZES_SIMILAR = '96px';
  const SIMILAR_LIMIT = 8;
  const POSTER_SIZES_DETAIL = '(max-width: 600px) 96px, 200px';
  const AUTO_LOAD_ROOT_MARGIN = '0px 0px 480px 0px';
  const TAB_KEYBOARD_REMOTE_DELAY_MS = 400;


  // ── 初始化 ──────────────────────────────────────────
  if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', init);

  async function init() {
    bindTabs();
    bindFilters();
    bindLoadMore();
    bindPosterFallbacks();
    bindCardActions();
    bindWantReorder();
    bindQuickFilters();
    bindDetail();
    bindTabOverflowHint();
    bindKeyboardShortcuts();
    bindScrollMemory();
    bindContentNavigation();
    bindBackToTop();
    window.addEventListener('storage', event => {
      if (event.key !== null && event.key !== MARKS_KEY && event.key !== HIDE_SEEN_KEY && !event.key.startsWith(MARK_ENTRY_PREFIX)) return;
      const readingState = captureReadingState();
      _marks = loadMarks();
      migrateMarks();
      resetRenderedShows();
      applyFilters(false, { preserveVisibleCount: true });
      restoreReadingState(readingState);
      const dialog = getDetailDialog();
      for (const button of dialog?.querySelectorAll?.('.card-mark') || []) {
        button.setAttribute('aria-pressed', String(button.dataset.mark === getShowMark(_detailShow)));
      }
      updateDetailWantOrder();
    });
    window.addEventListener('popstate', handleUrlStateChange);
    window.addEventListener('hashchange', handleUrlStateChange);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refreshExpiredSchedule();
    });
    // 时间表是独立来源，不应等待推荐 JSON 成功后才允许打开。
    renderLoadedData();
    await loadData();
  }

  async function loadData({ retainCurrent = false } = {}) {
    const requestVersion = ++_dataRequestVersion;
    const cached = retainCurrent && allData ? { data: allData, cachedAt: 0, incomplete: _dataIncomplete } : readCachedData();
    let renderedFromCache = false;
    let previousView;
    let previousMarks;
    const pendingMarkWrites = new Map();
    _dataLoadFailed = false;
    _hotAvailabilityUnconfirmed = true;
    _dataLoadNotice = cached ? ' · 正在后台更新' : '';

    try {
      if (cached) {
        allData = cached.data;
        _dataIncomplete = cached.incomplete;
        migrateMarks();
        updateYearTabLabels();
        if (!REMOTE_TAB_LABELS[activeTabName]) switchTab(activeTabName, { syncUrl: false, animate: false, scrollToTab: false });
        if (!REMOTE_TAB_LABELS[activeTabName]) updateInfo();
        syncDetailFromUrl();
        restoreScrollMemory();
        renderedFromCache = true;
      } else if (!REMOTE_TAB_LABELS[activeTabName]) {
        showDataLoading();
      }
    } catch {
      // 缓存绘制失败也要继续在线恢复，不能在发出请求前永久卡住重试。
      allData = null;
      _dataIncomplete = false;
      _dataLoadNotice = '';
      if (!REMOTE_TAB_LABELS[activeTabName]) showDataLoading();
    }

    try {
      // 保持稳定 URL，让浏览器用 ETag/Last-Modified 做条件请求。
      const rawData = await fetchJSONWithTimeout(DATA_URL, { cache: 'no-cache' }, DATA_REQUEST_TIMEOUT_MS);
      if (requestVersion !== _dataRequestVersion) return;
      const sanitized = sanitizeShowDataset(rawData);
      if (!sanitized) throw new Error('Invalid show data');
      reportDroppedRows(sanitized.dropped, '推荐数据');
      const incomplete = sanitized.dropped > 0;
      // 有完整快照时保留它。混用两版卡片会让详情下标指向别的节目。
      if (incomplete && renderedFromCache && !cached.incomplete) throw new Error('Incomplete show data');
      const data = sanitized.data;
      const unchanged = allData && _dataIncomplete === incomplete && JSON.stringify(data) === JSON.stringify(allData);
      previousMarks = _marks;
      if (renderedFromCache) {
        previousView = {
          tab: activeTabName, genre: _genreFilter, visibleCount: _visibleShowCount,
          url: location.href, historyState: history.state, reading: captureReadingState(),
        };
      }
      // 内容相同的响应沿用原快照对象，后续筛选仍能保留已渲染卡片。
      allData = unchanged ? allData : data;
      _dataIncomplete = incomplete;
      _hotAvailabilityUnconfirmed = incomplete;
      migrateMarks(pendingMarkWrites);
      _dataLoadFailed = incomplete;
      _dataLoadNotice = incomplete ? ' · 部分推荐暂不可用' : '';
      updateYearTabLabels();
      if (!REMOTE_TAB_LABELS[activeTabName]) updateInfo();
      // 同一快照无需重建卡片，保留阅读位置与当前焦点；近期确认过的缓存也无需重写。
      if (!incomplete && unchanged && renderedFromCache && !pendingMarkWrites.size && (activeTabName !== 'hot' || hasHotList())) {
        syncDetailFromUrl(readUrlState(), { settled: true });
        if (!(Date.now() - cached.cachedAt < DATA_CACHE_REFRESH_AFTER_MS)) saveDataCache(data);
        return;
      }
      if (renderedFromCache) {
        // 后台更新不抢走用户已经切换到的标签或筛选状态。
        if (!REMOTE_TAB_LABELS[activeTabName]) {
          switchTab(activeTabName, { syncUrl: false, animate: false, preserveVisibleCount: true, scrollToTab: false });
          restoreReadingState(previousView.reading);
        }
      } else if (!REMOTE_TAB_LABELS[activeTabName]) {
        switchTab(activeTabName, { syncUrl: false, animate: false, scrollToTab: false });
      }
      syncDetailFromUrl(readUrlState(), { settled: !incomplete });
      restoreScrollMemory();
      for (const [key, entry] of pendingMarkWrites) persistMark(key, entry);
      saveDataCache(data, incomplete);
    } catch (e) {
      if (requestVersion !== _dataRequestVersion) return;
      _dataLoadFailed = true;
      if (renderedFromCache) {
        _dataLoadNotice = ' · 网络更新失败，展示本地缓存';
        if (previousView) {
          allData = cached.data;
          _dataIncomplete = cached.incomplete;
          _hotAvailabilityUnconfirmed = true;
          _marks = previousMarks;
          if (location.href !== previousView.url) history.replaceState(previousView.historyState, '', previousView.url);
          updateYearTabLabels();
          if (!REMOTE_TAB_LABELS[previousView.tab]) {
            _genreFilter = previousView.genre;
            _visibleShowCount = previousView.visibleCount;
            switchTab(previousView.tab, { syncUrl: false, animate: false, preserveVisibleCount: true, scrollToTab: false, rememberSort: false });
            restoreReadingState(previousView.reading);
          }
        }
        if (!REMOTE_TAB_LABELS[activeTabName]) updateInfo();
        if (activeTabName === 'hot' && !hasHotList()) applyFilters(false, { preserveVisibleCount: true });
        syncDetailFromUrl();
        return;
      }
      allData = null;
      _dataIncomplete = false;
      _hotAvailabilityUnconfirmed = true;
      if (pendingMarkWrites.size) _marks = previousMarks;
      if (REMOTE_TAB_LABELS[activeTabName]) return;
      showDataLoadError();
    }
  }

  function showDataLoadError() {
    document.getElementById('loading').style.display = 'none';
    const grid = document.getElementById('showGrid');
    if (grid) {
      resetRenderedShows();
      grid.innerHTML = '';
      grid.setAttribute('aria-busy', 'false');
    }
    updateLoadMore(0, 0);
    setEmptyState('😢 推荐数据加载失败，请检查网络后重试。', '重试', loadData);
    updateStats([]);
    const info = document.getElementById('updateInfo');
    if (info) info.textContent = '推荐数据加载失败，请重试';
  }

  function showDataLoading() {
    clearEmptyState();
    renderSkeletons();
    const info = document.getElementById('updateInfo');
    const summary = document.getElementById('resultSummary');
    if (info) info.textContent = '正在加载推荐数据…';
    if (summary) summary.textContent = '正在加载推荐数据…';
  }

  function renderLoadedData({ animate = true } = {}) {
    const urlState = readUrlState();
    restoreFilterControls(urlState);
    if (urlState.sort) _tabSortPreferences.set(urlState.tab, urlState.sort);
    switchTab(urlState.tab, { syncUrl: false, animate, rememberSort: false });
  }

  function captureReadingState() {
    const cards = [...(document.getElementById('showGrid')?.children || [])];
    const focused = document.activeElement;
    const focusedIndex = cards.findIndex(card => card === focused || card.contains?.(focused));
    const viewportTop = document.querySelector?.('.tabs')?.getBoundingClientRect?.().bottom || 0;
    const isVisible = card => {
      const rect = card.getBoundingClientRect?.();
      return rect && rect.bottom > viewportTop && rect.top < window.innerHeight;
    };
    const anchorIndex = focusedIndex >= 0 && isVisible(cards[focusedIndex])
      ? focusedIndex : cards.findIndex(isVisible);
    return {
      focusedIndex,
      focusedId: _filteredShows[focusedIndex]?.id,
      focusedHref: focused?.getAttribute?.('href') || '',
      loadMoreFocused: focused === document.getElementById('loadMoreButton'),
      anchorIndex,
      anchorId: _filteredShows[anchorIndex]?.id,
      anchorTop: cards[anchorIndex]?.getBoundingClientRect?.().top,
    };
  }

  function restoreReadingState(state) {
    const findIndex = (id, previousIndex) => {
      if (previousIndex < 0 || !_filteredShows.length) return -1;
      const index = _filteredShows.findIndex(show => show.id === id);
      return index >= 0 ? index : Math.min(previousIndex, _filteredShows.length - 1);
    };
    const focusedIndex = findIndex(state.focusedId, state.focusedIndex);
    const anchorIndex = findIndex(state.anchorId, state.anchorIndex);
    const neededCount = Math.max(focusedIndex, anchorIndex) + 1;
    if (neededCount > _visibleShowCount) {
      _visibleShowCount = neededCount;
      renderVisibleShows();
      updateResultSummary(_filteredShows.length, _visibleShowCount);
    }
    const cards = document.getElementById('showGrid')?.children || [];
    if (state.focusedIndex >= 0 || (state.loadMoreFocused && document.getElementById('loadMore')?.hidden)) {
      const card = cards[state.focusedIndex >= 0 ? focusedIndex : cards.length - 1];
      const link = card && [...card.querySelectorAll('a[href]')]
        .find(element => state.focusedHref && element.getAttribute('href') === state.focusedHref);
      const target = link || card || document.getElementById('mainContent');
      if (target) {
        if (!link) target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
    }
    const anchorTop = cards[anchorIndex]?.getBoundingClientRect?.().top;
    if (Number.isFinite(anchorTop) && Number.isFinite(state.anchorTop)) {
      window.scrollBy?.(0, anchorTop - state.anchorTop);
    }
  }

  function readCachedData() {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(DATA_CACHE_KEY);
      if (!raw) return null;
      const cached = JSON.parse(raw);
      if (cached?.version !== DATA_CACHE_VERSION) return null;
      const cachedAt = Number(cached?.cachedAt);
      const age = Date.now() - cachedAt;
      if (!Number.isFinite(cachedAt) || age > DATA_CACHE_MAX_AGE_MS || age < -DATA_CACHE_CLOCK_SKEW_MS) return null;
      const sanitized = sanitizeShowDataset(cached?.data);
      if (!sanitized) return null;
      return { data: sanitized.data, cachedAt, incomplete: cached.incomplete === true || sanitized.dropped > 0 };
    } catch {
      return null;
    }
  }

  function saveDataCache(data, incomplete = false) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(DATA_CACHE_KEY, JSON.stringify({ version: DATA_CACHE_VERSION, cachedAt: Date.now(), data,
        ...(incomplete ? { incomplete: true } : {}) }));
    } catch {
      // 隐私模式或存储空间不足时，在线渲染仍应正常工作。
    }
  }

  async function fetchJSONWithTimeout(url, options = {}, timeoutMs = DATA_REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (!response.ok) throw new Error('Data not found');
      // 正文仍在传输时继续计时，避免只收到响应头后页面无限等待。
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  function renderSkeletons(count = 6, label = '正在加载推荐数据...') {
    const grid = document.getElementById('showGrid');
    if (!grid) return;
    resetRenderedShows();
    grid.setAttribute('aria-busy', 'true');
    grid.classList.remove('animate');
    grid.innerHTML = Array.from({ length: count }, () => `
      <article class="skeleton-card" aria-hidden="true">
        <div class="skeleton-poster skeleton-shimmer"></div>
        <div class="skeleton-body">
          <div class="skeleton-line skeleton-line-title skeleton-shimmer"></div>
          <div class="skeleton-line skeleton-line-short skeleton-shimmer"></div>
          <div class="skeleton-line skeleton-shimmer"></div>
          <div class="skeleton-line skeleton-line-medium skeleton-shimmer"></div>
        </div>
      </article>
    `).join('');
    updateLoadMore(0, 0);
    const loading = document.getElementById('loading');
    const loadingText = loading?.querySelector?.('p');
    if (loadingText && loadingText.textContent !== label) loadingText.textContent = label;
    if (loading) loading.style.display = 'block';
  }

  function updateInfo(notice = _dataLoadNotice) {
    if (!allData) return;
    const el = document.getElementById('updateInfo');
    if (!el) return;
    el.title = '';
    if (activeTabName === 'hot') {
      const hot = allData.koreanHot;
      const stale = hot && Date.now() - Date.parse(`${hot.weekEnd}T23:59:59+09:00`) > 10 * DAY_MS;
      const label = hot ? (stale ? '最近一期，等待更新' : '热播周榜') : '暂无可核实的热播周榜';
      const text = `${label}${notice}`;
      if (el.textContent !== text) el.textContent = text;
      return;
    }
    const time = new Date(allData.lastUpdated);
    const timeStr = Number.isNaN(time.getTime()) ? '未知' : time.toLocaleString('zh-CN', { hour12: false });
    const freshness = getDataFreshness(allData.lastUpdated);
    const kr = allData.stats?.koreanDramas ?? (allData.koreanDramas || []).length;
    const vr = allData.stats?.chineseVariety ?? (allData.chineseVariety || []).length;
    const degraded = allData.sourceStatus === 'degraded';
    // 播放源降级时 lastUpdated 停在最近一次健康快照；新剧与 TMDB 资料仍按 generatedAt 刷新，分开说明以免误判整站停更。
    const generated = new Date(allData.generatedAt || 0);
    const refreshedSince = degraded && Number.isFinite(generated.getTime()) && generated.getTime() > time.getTime()
      ? getDataFreshness(allData.generatedAt) : null;
    const generatedStr = refreshedSince
      ? generated.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    const sourceNotice = !degraded ? ''
      : refreshedSince ? ` · 爱壹帆播放源暂不可用，播放数据停在上述时间；新剧与资料更新于 ${generatedStr}`
        : ' · 数据源暂不可用，展示上一快照';
    const freshnessNotice = freshness.label ? ` · ${freshness.label}` : '';
    const staleNotice = freshness.stale && !(refreshedSince && !refreshedSince.stale) ? ' · 数据可能过期' : '';
    const text = `最后更新: ${timeStr}${freshnessNotice} · 共 ${kr} 部韩剧 · ${vr} 档综艺${sourceNotice}${staleNotice}${notice}`;
    if (!notice && !degraded && !freshness.stale && freshness.label) {
      el.title = text;
      if (el.textContent !== freshness.label) el.textContent = freshness.label;
      return;
    }
    // role=status 会朗读每次写入；内容未变时不重复播报。
    if (el.textContent !== text) el.textContent = text;
  }

  function getDataFreshness(value, now = Date.now()) {
    const timestamp = new Date(value || 0).getTime();
    if (!Number.isFinite(timestamp)) return { label: '', stale: false };
    const age = now - timestamp;
    if (age < 60 * 60 * 1000) return { label: '刚刚更新', stale: false };
    // “今天/昨天”按客户端日历计算，不能把跨午夜的昨晚更新当成今天。
    const updatedDate = new Date(timestamp);
    const currentDate = new Date(now);
    const calendarTime = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const calendarDays = Math.round((calendarTime(currentDate) - calendarTime(updatedDate)) / DAY_MS);
    const elapsedDays = Math.max(1, Math.floor(age / DAY_MS));
    return {
      label: calendarDays <= 0 ? '今天更新' : calendarDays === 1 ? '昨天更新' : `约${elapsedDays}天前更新`,
      stale: age >= DATA_STALE_AFTER_MS,
    };
  }

  function readUrlState({ emptyHashTab = activeTabName } = {}) {
    const params = new URLSearchParams(location.search);
    const hashTab = location.hash.slice(1).split('?')[0];
    const status = params.get('status');
    const score = params.get('score');
    const sort = params.get('sort');
    return {
      tab: normalizeTabName(hashTab || emptyHashTab),
      status: VALID_FILTER_STATUS.has(status) ? status : 'all',
      score: VALID_FILTER_SCORES.has(score) ? score : '0',
      sort: VALID_SORTS.has(sort) ? sort : '',
      query: params.get('q') || '',
      // 旧书签没有该参数时保持不过滤。
      playable: params.get('playable') === '1',
      genre: normalizeGenre(params.get('genre')),
      show: (params.get('show') || '').slice(0, 200),
    };
  }

  function normalizeTabName(tab) {
    const normalized = TAB_ALIASES[tab] || tab;
    return VALID_TABS.has(normalized) ? normalized : 'korean';
  }

  function updateYearTabLabels() {
    const yearLabel = document.getElementById('yearTabLabel');
    const varietyYearLabel = document.getElementById('varietyYearTabLabel');
    if (yearLabel) yearLabel.textContent = `${getCurrentDataYear(allData?.koreanDramas || [])} 新剧`;
    if (varietyYearLabel) varietyYearLabel.textContent = `${getCurrentDataYear(allData?.chineseVariety || [])} 新综艺`;
    updateHotTabVisibility();
  }

  function updateHotTabVisibility() {
    // 没有可核实的周榜时隐藏标签，正在访问的周榜链接可等待网络确认。
    const hotTab = document.getElementById('tab-hot');
    if (hotTab) hotTab.hidden = !hasHotList() && !(_hotAvailabilityUnconfirmed && activeTabName === 'hot');
  }

  function hasHotList() {
    // 最新一期没有可核实韩剧时榜单为空，空标签只会让人点进去看到空页，同样隐藏。
    return !allData || (Array.isArray(allData.koreanHot?.shows) && allData.koreanHot.shows.length > 0);
  }

  function restoreFilterControls(state) {
    const status = document.getElementById('filterStatus');
    const score = document.getElementById('filterScore');
    const sort = document.getElementById('sortBy');
    const search = document.getElementById('searchInput');
    const playable = document.getElementById('filterPlayable');
    if (status) status.value = state.status;
    _scheduleHiddenStatus = '';
    if (score) score.value = state.score;
    if (sort) sort.value = state.sort || DEFAULT_SORT_BY_TAB[state.tab] || 'recommend';
    if (search) search.value = state.query;
    if (playable) playable.checked = state.playable === true;
    _genreFilter = normalizeGenre(state.genre);
    updateTabSpecificControls();
    updateResetVisibility();
  }

  // 读取筛选控件；时间表标签没有播放源，“只看可播放”在该标签中不生效。
  function readFilterState() {
    return {
      status: document.getElementById('filterStatus')?.value || 'all',
      score: document.getElementById('filterScore')?.value || '0',
      sort: document.getElementById('sortBy')?.value || 'recommend',
      query: document.getElementById('searchInput')?.value.trim() || '',
      playable: activeTabName !== 'tvmaze' && document.getElementById('filterPlayable')?.checked === true,
      // 类型与“隐藏看过”只作用于推荐标签；时间表没有这些信息。
      genre: activeTabName !== 'tvmaze' ? _genreFilter : '',
      // “我的片单”是查看看过记录的地方，不受“隐藏看过”影响。
      hideSeen: activeTabName !== 'tvmaze' && activeTabName !== 'mine' && _marks.hideSeen === true,
    };
  }

  function hasActiveResultFilters(state = readFilterState()) {
    return state.status !== 'all' || state.score !== '0' || !!state.query || state.playable || !!state.genre || state.hideSeen;
  }

  function normalizeGenre(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return Array.from(text).length <= GENRE_MAX_LENGTH && !/[<>"'&\u0000-\u001F]/u.test(text) ? text : '';
  }

  function getShowGenres(show) {
    return toText(show?.contentType).split(/[·/]/u).map(genre => genre.trim()).filter(Boolean);
  }

  // 隐藏与当前标签无关的排序/筛选选项；已选中的隐藏项回到该标签的默认值。
  function updateTabSpecificControls() {
    const isSchedule = activeTabName === 'tvmaze';
    const sort = document.getElementById('sortBy');
    const status = document.getElementById('filterStatus');
    for (const value of TVMAZE_HIDDEN_SORTS) {
      const option = sort?.querySelector?.(`option[value="${value}"]`);
      if (option) option.hidden = isSchedule;
    }
    for (const value of TVMAZE_HIDDEN_STATUS) {
      const option = status?.querySelector?.(`option[value="${value}"]`);
      if (option) option.hidden = isSchedule;
    }
    if (isSchedule && sort && TVMAZE_HIDDEN_SORTS.has(sort.value)) sort.value = DEFAULT_SORT_BY_TAB.tvmaze;
    // 时间表没有“已完结”：暂存起来（地址里仍保留），回到推荐标签时恢复，与“只看可播放”一致。
    if (isSchedule && status && TVMAZE_HIDDEN_STATUS.has(status.value)) {
      _scheduleHiddenStatus = status.value;
      status.value = 'all';
    } else if (!isSchedule && _scheduleHiddenStatus) {
      if (status && status.value === 'all') status.value = _scheduleHiddenStatus;
      _scheduleHiddenStatus = '';
    }
    const playableGroup = document.getElementById('playableFilterGroup');
    if (playableGroup) playableGroup.hidden = isSchedule;
    const search = document.getElementById('searchInput');
    const placeholder = isSchedule ? SEARCH_PLACEHOLDER_SCHEDULE :
      activeTabName === 'mine' ? '搜索我的片单的剧名/演员…' : SEARCH_PLACEHOLDER;
    if (search && search.placeholder !== placeholder) {
      search.placeholder = placeholder;
      search.setAttribute?.('aria-label', placeholder.replace(/…$/u, ''));
    }
  }

  function hideDetailNotice() {
    const notice = document.getElementById('detailNotice');
    if (notice && !notice.hidden) {
      notice.hidden = true;
      notice.textContent = '';
    }
  }

  function syncUrlState({ push = false } = {}) {
    // 用户切换标签或筛选后，分享链接失效的提示已经过时。
    hideDetailNotice();
    const currentUrl = typeof location.href === 'string' && location.href
      ? location.href
      : `http://localhost/${location.hash || ''}`;
    const url = new URL(currentUrl);
    const { score, sort, query } = readFilterState();
    // 时间表中隐藏的“只看可播放”和“已完结”仍保留在地址里，回到推荐标签时继续生效。
    const status = getUrlStatus();
    const playable = document.getElementById('filterPlayable')?.checked === true;
    if (status === 'all') url.searchParams.delete('status');
    else url.searchParams.set('status', status);
    if (score === '0') url.searchParams.delete('score');
    else url.searchParams.set('score', score);
    const defaultSort = DEFAULT_SORT_BY_TAB[activeTabName] || 'recommend';
    if (sort === defaultSort) url.searchParams.delete('sort');
    else url.searchParams.set('sort', sort);
    if (query) url.searchParams.set('q', query);
    else url.searchParams.delete('q');
    if (playable) url.searchParams.set('playable', '1');
    else url.searchParams.delete('playable');
    if (_genreFilter) url.searchParams.set('genre', _genreFilter);
    else url.searchParams.delete('genre');
    url.hash = activeTabName;
    // 用户主动切换分类时留下历史记录，手机上的返回手势回到上一个分类而不是离开网站；
    // 筛选、搜索等连续输入只替换当前记录。
    const target = `${url.pathname}${url.search}${url.hash}`;
    if (push && typeof history.pushState === 'function' && url.hash !== location.hash) history.pushState(null, '', target);
    else history.replaceState(history.state, '', target);
  }

  function getUrlStatus() {
    const status = document.getElementById('filterStatus')?.value || 'all';
    return activeTabName === 'tvmaze' && status === 'all' && _scheduleHiddenStatus ? _scheduleHiddenStatus : status;
  }

  function handleUrlStateChange() {
    if (location.hash === '#mainContent') return;
    // 首次打开时地址可能没有 #标签；从第一个切换的标签返回到这条记录时应回到默认标签。
    const state = readUrlState({ emptyHashTab: 'korean' });
    // 只是打开或关闭详情层（仅 show= 变化）时不重跑筛选，列表、焦点和阅读位置保持原样。
    const current = readFilterState();
    const filtersUnchanged = state.tab === activeTabName && state.status === getUrlStatus() && state.score === current.score &&
      state.query === current.query && state.genre === _genreFilter && (!state.sort || state.sort === current.sort) &&
      state.playable === (document.getElementById('filterPlayable')?.checked === true);
    // 用 ✕/Esc/遮罩关闭时 _detailShow 已先清空，这里同样只同步详情层，不重建列表。
    if (filtersUnchanged) {
      syncDetailFromUrl(state);
      return;
    }
    _tabSortPreferences.set(state.tab, state.sort || DEFAULT_SORT_BY_TAB[state.tab] || 'recommend');
    if (state.tab !== activeTabName) {
      const focusInTabs = !!document.activeElement?.closest?.('.tabs');
      switchTab(state.tab, { syncUrl: false });
      // 返回/前进切换标签时，焦点不能留在已取消选中（tabindex=-1）的旧标签上。
      if (focusInTabs) document.getElementById(`tab-${activeTabName}`)?.focus({ preventScroll: true });
      restoreFilterControls(state);
      applyFilters();
    } else {
      restoreFilterControls(state);
      applyFilters();
    }
    syncDetailFromUrl(state);
  }

  function bindContentNavigation() {
    document.getElementById('skipLink')?.addEventListener('click', event => {
      const main = document.getElementById('mainContent');
      if (!main) return;
      event.preventDefault();
      main.focus({ preventScroll: true });
      main.scrollIntoView?.({ block: 'start' });
    });

    const tabs = document.querySelector?.('.tabs');
    if (!tabs) return;
    const updateTabsScrollOffset = () => {
      const height = tabs.getBoundingClientRect().height;
      if (Number.isFinite(height) && height > 0) {
        document.documentElement.style.setProperty('--tabs-scroll-offset', `${Math.ceil(height)}px`);
      }
    };
    // 导航在窄屏或字体缩放后会增高，跳转与原生焦点滚动都需避开其真实高度。
    updateTabsScrollOffset();
    if (typeof window.ResizeObserver === 'function') {
      const observer = new window.ResizeObserver(updateTabsScrollOffset);
      observer.observe(tabs);
    } else {
      window.addEventListener('resize', updateTabsScrollOffset, { passive: true });
    }
  }

  // ── 标签切换 ──────────────────────────────────────────
  function expandCategories(open) {
    document.getElementById('categories')?.classList.toggle('expanded', open);
    document.getElementById('moreTabs')?.setAttribute('aria-expanded', String(open));
  }

  function bindTabs() {
    const more = document.getElementById('moreTabs');
    more?.addEventListener('click', () => expandCategories(more.getAttribute('aria-expanded') !== 'true'));
    document.getElementById('pickShow')?.addEventListener('click', () => pickShow());
    const tabs = [...document.querySelectorAll('.tab')];
    tabs.forEach(btn => {
      btn.addEventListener('click', () => selectTabByUser(btn.dataset.tab));
      btn.addEventListener('keydown', event => {
        const visibleTabs = [...document.querySelectorAll('.tab')].filter(tab => !tab.hidden);
        const index = visibleTabs.indexOf(btn);
        if (index < 0) return;
        let nextIndex = null;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % visibleTabs.length;
        else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + visibleTabs.length) % visibleTabs.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = visibleTabs.length - 1;
        if (nextIndex == null) return;
        event.preventDefault();
        expandCategories(true);
        visibleTabs[nextIndex].focus({ preventScroll: true });
        // 方向键只是在标签间移动：替换当前历史记录，不为途经的每个标签留一条；
        // 途经时间表时稍等片刻再请求，连续按键不会发出又取消外部请求。
        selectTabByUser(visibleTabs[nextIndex].dataset.tab, { pushHistory: false, remoteDelay: TAB_KEYBOARD_REMOTE_DELAY_MS });
      });
    });
  }

  // 从当前筛选结果里随机选一部没看过的；推荐分越高越容易被选中，能播放的优先。
  function pickShow() {
    if (activeTabName === 'tvmaze') return;
    const unseen = _filteredShows.filter(show => getShowMark(show) !== 'seen');
    const candidates = unseen.length ? unseen : _filteredShows;
    const playable = candidates.filter(isShowPlayable);
    // 有能播的就先选能播的；换一部时能播的只剩刚才那部，才轮到其他节目。
    const fresh = list => list.filter(show => getDetailId(show) !== _lastPick);
    const choices = [fresh(playable), fresh(candidates), candidates].find(list => list.length);
    if (!choices) return;
    const weights = choices.map(show => Math.max(1, getShowNumber(show, 'recommend')) ** 2);
    let point = Math.random() * weights.reduce((sum, weight) => sum + weight, 0);
    let index = 0;
    while (index < choices.length - 1 && (point -= weights[index]) >= 0) index++;
    _lastPick = getDetailId(choices[index]);
    openDetail(choices[index], { picked: true });
  }

  // 切换分类时从开头阅读；再次点击电视排期时可刷新过期结果。
  function selectTabByUser(tab, { pushHistory = true, remoteDelay = 0 } = {}) {
    const changed = normalizeTabName(tab) !== activeTabName;
    if (!changed) {
      if (remoteDelay === 0) refreshExpiredSchedule();
      return;
    }
    switchTab(tab, { pushHistory, remoteDelay });
    const main = document.getElementById('mainContent');
    const top = main?.getBoundingClientRect?.().top;
    const offset = parseFloat(window.getComputedStyle?.(document.documentElement)?.getPropertyValue?.('--tabs-scroll-offset')) || 0;
    if (Number.isFinite(top) && top < offset) main.scrollIntoView({ block: 'start' });
  }

  function revealTabHorizontally(button) {
    const container = button?.parentElement;
    if (!container) return;
    const viewport = container.getBoundingClientRect();
    const bounds = button.getBoundingClientRect();
    const style = window.getComputedStyle?.(container);
    const left = viewport.left + (parseFloat(style?.paddingLeft) || 0);
    const right = viewport.right - (parseFloat(style?.paddingRight) || 0);
    const offset = bounds.left < left ? bounds.left - left : bounds.right > right ? bounds.right - right : 0;
    // 只移动标签容器，避免 sticky 标签的 scrollIntoView 连带改变正文阅读位置。
    if (offset) container.scrollLeft += offset;
  }

  function switchTab(tab, { syncUrl = true, animate = true, rememberSort = true, preserveVisibleCount = false, scrollToTab = true, pushHistory = false, remoteDelay = 0 } = {}) {
    tab = normalizeTabName(tab);
    // 周榜缺失时旧链接回到韩剧推荐，并改写地址，避免停在已隐藏的标签上。
    if (tab === 'hot' && !_hotAvailabilityUnconfirmed && !hasHotList()) {
      tab = 'korean';
      syncUrl = true;
      pushHistory = false;
    }
    const requestVersion = cancelPendingTabRequest();
    const sortSelect = document.getElementById('sortBy');
    if (rememberSort && sortSelect?.value) _tabSortPreferences.set(activeTabName, sortSelect.value);
    activeTabName = tab;
    expandCategories(!['korean', 'variety', 'hot', 'mine'].includes(tab));
    const picker = document.getElementById('pickShow');
    if (picker) picker.hidden = true;
    document.getElementById('app')?.classList.toggle('empty-list', false);
    updateHotTabVisibility();
    if (sortSelect) sortSelect.value = _tabSortPreferences.get(tab) || DEFAULT_SORT_BY_TAB[tab] || 'recommend';
    updateTabSpecificControls();
    if (syncUrl) syncUrlState({ push: pushHistory });
    let activeButton = null;
    document.querySelectorAll('.tab').forEach(b => {
      const active = b.dataset.tab === tab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
      b.tabIndex = active ? 0 : -1;
      if (active) activeButton = b;
    });
    if (scrollToTab) revealTabHorizontally(activeButton);
    const tabGrid = document.getElementById('showGrid');
    tabGrid?.setAttribute('aria-labelledby', `tab-${tab}`);
    // 推荐标签用紧凑海报网格，点开看详情；时间表保留完整卡片。
    tabGrid?.classList.toggle('is-compact', tab !== 'tvmaze');

    const newestOption = sortSelect?.querySelector?.('option[value="newest"]');
    if (newestOption) newestOption.textContent = tab === 'tvmaze' ? '播出时间' : tab === 'new' ? '最近加入' : '最新发布';
    const recommendOption = sortSelect?.querySelector?.('option[value="recommend"]');
    if (recommendOption) recommendOption.textContent = tab === 'hot' ? '周榜热度' : '推荐优先';
    if (!allData && !REMOTE_TAB_LABELS[tab]) {
      currentShows = [];
      _filteredShows = [];
      _visibleShowCount = 0;
      resetStats();
      clearEmptyState();
      if (_dataLoadFailed) showDataLoadError();
      else showDataLoading();
      return;
    }
    if (REMOTE_TAB_LABELS[tab]) {
      const info = document.getElementById('updateInfo');
      if (info) info.textContent = `正在加载 ${REMOTE_TAB_LABELS[tab]}...`;
    } else {
      updateInfo();
    }
    let shows = [];
    switch (tab) {
      case 'korean':
        shows = allData.koreanDramas || [];
        break;
      case 'hot':
        shows = allData.koreanHot?.shows || [];
        break;
      case 'year': {
        const dataYear = getCurrentDataYear(allData.koreanDramas || []);
        shows = (allData.koreanDramas || []).filter(s => s.year === dataYear);
        break;
      }
      case 'varietyYear': {
        const dataYear = getCurrentDataYear(allData.chineseVariety || []);
        // 当年新综艺，经典节目统一放在“经典必看”标签中。
        shows = (allData.chineseVariety || []).filter(s => s.year === dataYear);
        break;
      }
      case 'variety':
        shows = allData.chineseVariety || [];
        break;
      case 'new':
        shows = sortRecommendations([...(allData.koreanDramas || []), ...(allData.chineseVariety || [])]
          .filter(s => s.isNew === true), getNewestSortTime, false);
        break;
      case 'classic':
        shows = [
          ...(allData.koreanDramas || []),
          ...(allData.chineseVariety || [])
        ].filter(s => s.isClassic === true);
        break;
      case 'mine':
        shows = getAllRecommendationShows().filter(show => getShowMark(show));
        break;
      case 'tvmaze':
        return fetchAndRenderTVmaze(requestVersion, { delayMs: remoteDelay });
    }

    currentShows = shows;
    // 类型来自上一个标签；新标签里没有这个类型时清除，避免切过去就是空结果。
    const awaitingChart = tab === 'hot' && _hotAvailabilityUnconfirmed && !hasHotList();
    if (_genreFilter && !awaitingChart && !shows.some(show => getShowGenres(show).includes(_genreFilter))) {
      _genreFilter = '';
      if (syncUrl) syncUrlState();
    }
    applyFilters(animate, { preserveVisibleCount });
  }

  // ── 筛选 ──────────────────────────────────────────
  const STAT_SHORTCUTS = {
    ongoing: { control: 'filterStatus', value: 'ongoing', off: 'all' },
    complete: { control: 'filterStatus', value: 'complete', off: 'all' },
    highScore: { control: 'filterScore', value: '8', off: '0' },
  };

  function updateStatShortcuts() {
    for (const button of document.querySelectorAll?.('[data-stat-filter]') || []) {
      const shortcut = STAT_SHORTCUTS[button.dataset.statFilter];
      const select = shortcut && document.getElementById(shortcut.control);
      button.setAttribute('aria-pressed', select?.value === shortcut?.value ? 'true' : 'false');
    }
  }

  // ── 回到顶部 ──────────────────────────────────────
  function bindBackToTop() {
    const button = document.getElementById('backToTop');
    if (!button) return;
    let scheduled = false;
    const update = () => {
      scheduled = false;
      const show = (window.scrollY || 0) > (window.innerHeight || 0) * 1.5;
      // 隐藏前先把焦点交给当前分类标签，避免焦点落在不可见按钮上。
      if (!show && document.activeElement === button) document.querySelector('.tab.active')?.focus({ preventScroll: true });
      button.hidden = !show;
    };
    window.addEventListener('scroll', () => {
      if (scheduled) return;
      scheduled = true;
      (window.requestAnimationFrame || setTimeout)(update);
    }, { passive: true });
    button.addEventListener('click', () => {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      document.querySelector('.tab.active')?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
  }

  function bindFilters() {
    const applyAndSync = () => {
      syncUrlState();
      applyFilters();
    };
    document.getElementById('filterStatus').addEventListener('change', () => {
      // 用户在时间表里另选了状态，暂存的“已完结”作废。
      _scheduleHiddenStatus = '';
      applyAndSync();
    });
    document.getElementById('filterScore').addEventListener('change', applyAndSync);
    document.getElementById('sortBy').addEventListener('change', applyAndSync);
    document.getElementById('filterPlayable')?.addEventListener('change', applyAndSync);
    // 统计数字兼作快捷筛选：再点一次取消。
    for (const button of document.querySelectorAll?.('[data-stat-filter]') || []) {
      button.addEventListener('click', () => {
        const shortcut = STAT_SHORTCUTS[button.dataset.statFilter];
        const select = shortcut && document.getElementById(shortcut.control);
        if (!select || select.querySelector?.(`option[value="${shortcut.value}"]`)?.hidden) return;
        select.value = select.value === shortcut.value ? shortcut.off : shortcut.value;
        if (shortcut.control === 'filterStatus') _scheduleHiddenStatus = '';
        applyAndSync();
        document.getElementById('mainContent')?.scrollIntoView?.({ block: 'start' });
      });
    }
    const searchInput = document.getElementById('searchInput');
    let isComposing = false;
    const debouncedSearch = debounce(() => {
      if (!isComposing) applyAndSync();
    }, 300);
    // 中文输入法组字期间的拼音字母不是查询词；组字结束后再筛选。
    searchInput.addEventListener('compositionstart', () => {
      isComposing = true;
      debouncedSearch.cancel();
    });
    searchInput.addEventListener('input', event => {
      if (!isComposing && !event?.isComposing) debouncedSearch();
    });
    searchInput.addEventListener('compositionend', () => {
      isComposing = false;
      debouncedSearch();
    });
    document.getElementById('resetFilters').addEventListener('click', () => resetFilters());

    const toggle = document.getElementById('filterToggle');
    const controls = document.getElementById('filterControls');
    toggle?.addEventListener('click', () => {
      const open = controls?.classList.toggle('is-open') ?? false;
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  // 顶部“清除筛选”与空结果中的同名按钮共用；两者清除后都会隐藏，焦点回到搜索框。
  function resetFilters({ focusSearch = false } = {}) {
    const status = document.getElementById('filterStatus');
    const score = document.getElementById('filterScore');
    const sort = document.getElementById('sortBy');
    const search = document.getElementById('searchInput');
    const playable = document.getElementById('filterPlayable');
    if (status) status.value = 'all';
    _scheduleHiddenStatus = '';
    if (score) score.value = '0';
    if (sort) sort.value = DEFAULT_SORT_BY_TAB[activeTabName] || 'recommend';
    if (playable) playable.checked = false;
    _genreFilter = '';
    _marks = loadMarks(_marks);
    if (_marks.hideSeen) {
      _marks.hideSeen = false;
      saveHideSeen();
    }
    if (search) {
      search.value = '';
      const focused = document.activeElement;
      if (focusSearch || focused === document.getElementById('resetFilters') || focused === document.getElementById('emptyAction')) {
        search.focus({ preventScroll: true });
      }
    }
    syncUrlState();
    applyFilters();
  }

  function bindLoadMore() {
    const sentinel = document.getElementById('loadMore');
    if (!sentinel) return;
    document.getElementById('loadMoreButton')?.addEventListener('click', () => loadMoreShows({ focusNew: true }));

    if (typeof window === 'undefined') return;
    const loadMoreOptions = { rootMargin: AUTO_LOAD_ROOT_MARGIN, threshold: 0.01 };
    if (typeof window.IntersectionObserver === 'function') {
      _loadMoreObserver = new window.IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) loadMoreShows();
      }, loadMoreOptions);
      _loadMoreObserver.observe(sentinel);
      return;
    }

    // 极旧浏览器兜底：滚动监听节流到 100ms,避免每个滚动事件都触发重排。
    let scrollCheckTimer = 0;
    const checkPosition = () => {
      if (scrollCheckTimer) return;
      scrollCheckTimer = setTimeout(() => {
        scrollCheckTimer = 0;
        if (!sentinel.hidden && sentinel.getBoundingClientRect().top <= window.innerHeight + 480) loadMoreShows();
      }, 100);
    };
    window.addEventListener('scroll', checkPosition, { passive: true });
    window.addEventListener('resize', checkPosition, { passive: true });
    checkPosition();
  }

  function loadMoreShows({ focusNew = false } = {}) {
    if (_isLoadingMore || _visibleShowCount >= _filteredShows.length) return false;
    _isLoadingMore = true;
    try {
      const firstNewIndex = _visibleShowCount;
      const loadMoreFocused = document.activeElement === document.getElementById('loadMoreButton');
      _visibleShowCount = Math.min(_visibleShowCount + RENDER_BATCH_SIZE, _filteredShows.length);
      renderVisibleShows();
      updateResultSummary(_filteredShows.length, _visibleShowCount);
      if (focusNew || (loadMoreFocused && document.getElementById('loadMore')?.hidden)) {
        // 手动加载或自动末批隐藏了当前获焦按钮时，继续从首个新增结果阅读。
        const card = document.getElementById('showGrid')?.children?.[firstNewIndex];
        if (card) {
          card.tabIndex = -1;
          card.focus({ preventScroll: true });
          card.scrollIntoView?.({ block: 'nearest' });
        }
      }
      return true;
    } finally {
      _isLoadingMore = false;
    }
  }

  function bindPosterFallbacks() {
    const grid = document.getElementById('showGrid');
    grid.addEventListener('error', event => replaceBrokenPoster(event.target), true);
  }

  function replaceBrokenPoster(image) {
    if (!image || image.tagName !== 'IMG' || !image.closest('.card-poster')) return;
    // A resize endpoint can fail while the exact stored original still works.
    // The original is already the validated src; remove candidates once only.
    if (image.hasAttribute('srcset') && image.currentSrc && image.currentSrc !== image.src) {
      image.removeAttribute('srcset');
      image.removeAttribute('sizes');
      return;
    }
    // 海报加载失败时占位里带上片名，至少能认出是哪部。
    const placeholder = document.createElement('div');
    placeholder.className = 'placeholder';
    const icon = document.createElement('span');
    icon.textContent = image.dataset.fallbackIcon || '🎬';
    icon.setAttribute('aria-hidden', 'true');
    placeholder.append(icon);
    if (image.dataset.fallbackTitle) {
      const title = document.createElement('span');
      title.className = 'placeholder-title';
      title.setAttribute('aria-hidden', 'true');
      title.textContent = image.dataset.fallbackTitle;
      placeholder.append(title);
    }
    image.replaceWith(placeholder);
  }

  // 网格上的委托监听：点卡片打开详情层（完整简介、链接和“想看/看过”都在详情层里）。
  function bindCardActions() {
    const grid = document.getElementById('showGrid');
    grid?.addEventListener('click', event => {
      // 卡片整体是指向 ?show= 的链接：普通点击就地打开详情层，带修饰键或中键时按浏览器默认在新标签打开。
      const openLink = event?.target?.closest?.('.card-open');
      if (openLink && Date.now() < _suppressCardClickUntil) {
        event.preventDefault?.();
        return;
      }
      if (openLink) {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const show = findShowById(openLink.dataset?.showId);
        if (show && openDetail(show)) event.preventDefault?.();
      }
    });
  }

  function applyFilters(animate = false, { preserveVisibleCount = false } = {}) {
    // 异步标签仍在加载时保留 loading 状态,避免筛选事件用旧数据覆盖新标签。
    if (_isTabLoading) return;
    // 筛选只改变结果，不应清掉加载错误和恢复操作。
    if (_tabLoadError?.tab === activeTabName) {
      updateResetVisibility();
      return;
    }
    // 首次推荐数据未到达时，筛选只记录选择，保留骨架或失败状态。
    if (!allData && !REMOTE_TAB_LABELS[activeTabName]) {
      if (_dataLoadFailed) showDataLoadError();
      updateResetVisibility();
      return;
    }
    if (activeTabName === 'mine') currentShows = getAllRecommendationShows().filter(getShowMark);
    const filters = readFilterState();
    const minScore = parseFloat(filters.score);
    const query = normalizeSearchText(filters.query);
    const terms = getSearchTerms(filters.query);
    const isSchedule = activeTabName === 'tvmaze';

    const filterAndSort = source => {
      let shows = [...source];
      // 状态筛选
      if (filters.status === 'ongoing') shows = shows.filter(isShowOngoing);
      else if (filters.status === 'complete') shows = shows.filter(isShowComplete);
      // 评分筛选
      if (minScore > 0) shows = shows.filter(s => getShowNumber(s, 'score') >= minScore);
      // 只看可播放（时间表标签中不生效）
      if (filters.playable) shows = shows.filter(isShowPlayable);
      if (filters.genre) shows = shows.filter(s => getShowGenres(s).includes(filters.genre));
      if (filters.hideSeen) shows = shows.filter(s => getShowMark(s) !== 'seen');
      // 搜索
      if (query) shows = shows.filter(show => getSearchTier(show, query, terms) < Infinity);
      switch (filters.sort) {
        case 'recommend':
          if (activeTabName !== 'hot' || source !== currentShows) shows = sortRecommendations(shows, show => getShowNumber(show, 'recommend'));
          break;
        case 'score':
          shows = sortRecommendations(shows, show => getShowNumber(show, 'score'));
          break;
        case 'newest':
          shows = isSchedule ? sortTVmazeShows(shows) : sortRecommendations(shows, getNewestSortTime);
          break;
        case 'popular':
          shows = sortRecommendations(shows, show => getShowNumber(show, 'popular'));
          break;
      }
      // 想看的按用户排好的顺序置顶，看过的沉到各自分组末尾，其余保持排序结果。
      // 搜片名时，片名对得上的排在只有演员、类型命中的前面；用户另选了排序时不改。
      if (query && !isSchedule && filters.sort === (DEFAULT_SORT_BY_TAB[activeTabName] || 'recommend')) {
        const tiers = new Map(shows.map(show => [show, getSearchTier(show, query, terms)]));
        shows.sort((a, b) => tiers.get(a) - tiers.get(b));
      }
      return isSchedule ? shows : pinWantShows(shows);
    };

    let shows = filterAndSort(currentShows);
    // 搜索默认覆盖全部韩剧和综艺：当前分类的结果在前，其他分类的命中接在后面并标出分类。
    let outside = [];
    if (query && !isSchedule && activeTabName !== 'mine' && allData) {
      const inTab = new Set(currentShows.map(show => show.id));
      outside = filterAndSort(getAllRecommendationShows().filter(show => !inTab.has(show.id)));
    }
    _outsideShows = new Set(outside);
    _outsideResultCount = outside.length;
    if (outside.length) shows = [...shows, ...outside];

    renderShows(shows, animate, { preserveVisibleCount });
    updateStats(shows, animate);
  }

  // ── 渲染 ──────────────────────────────────────────
  function resetRenderedShows() {
    _renderedShowItems = [];
    _renderedContext = null;
    _renderedShowCount = 0;
  }

  function renderShows(shows, animate = false, { preserveVisibleCount = false } = {}) {
    _filteredShows = Array.isArray(shows) ? shows : [];
    _visibleShowCount = Math.min(preserveVisibleCount ? Math.max(INITIAL_RENDER_COUNT, _visibleShowCount) : INITIAL_RENDER_COUNT, _filteredShows.length);
    _recommendationMaximum = currentShows.reduce((maximum, show) => Math.max(maximum, getShowNumber(show, 'recommend')), 1);
    renderVisibleShows(animate);
  }

  function renderVisibleShows(animate = false) {
    const grid = document.getElementById('showGrid');
    const loading = document.getElementById('loading');
    const shows = _filteredShows;
    if (!grid) return;

    if (loading) loading.style.display = 'none';
    if (grid) grid.setAttribute('aria-busy', 'false');

    const picker = document.getElementById('pickShow');
    if (picker) picker.hidden = shows.length < 2 || activeTabName === 'tvmaze';
    grid.classList.toggle('short-chart', activeTabName === 'hot' && shows.length < 3);
    document.getElementById('app')?.classList.toggle('empty-list',
      activeTabName === 'mine' && !shows.length && !hasActiveResultFilters());

    if (!shows.length) {
      if (grid) grid.innerHTML = '';
      resetRenderedShows();
      updateLoadMore(0, 0);
      // 由筛选造成的空结果直接提供清除操作，避免用户回到顶部寻找按钮。
      if (activeTabName === 'hot' && _hotAvailabilityUnconfirmed && !hasHotList()) {
        if (_dataLoadFailed) setEmptyState('热播周榜加载失败，请检查网络后重试。', '重试', loadData);
        else setEmptyState('正在加载热播周榜…');
      }
      else if (hasActiveResultFilters()) setEmptyState('😢 暂无符合当前条件的推荐', '清除筛选', () => resetFilters({ focusSearch: true }));
      else if (activeTabName === 'mine') {
        const unlisted = countUnlistedMarks();
        setEmptyState(unlisted
          ? `${unlisted} 个已标记节目暂不在当前推荐里，重新上架后会回到这里。`
          : '还没有标记节目。在详情里点“想看”或“看过”，片单会保存在这台设备的浏览器里。', '去发现好剧', () => {
            selectTabByUser('korean');
            document.getElementById('tab-korean')?.focus();
          });
      }
      else setEmptyState('😢 暂无符合当前条件的推荐');
      return;
    }

    clearEmptyState();
    const dataYear = getCurrentDataYear();
    const referenceTime = getSnapshotTime();
    const renderer = activeTabName === 'tvmaze' ? renderTVmazeCard : renderCard;
    const visibleShows = shows.slice(0, _visibleShowCount);
    // 数据快照不可变。相同渲染上下文和对象前缀可保留已解码海报、焦点与卡片节点。
    // 新快照、年份、标签或推荐度基准变化都必须重新生成；骨架/错误也会显式失效。
    const canRetain = _renderedContext?.data === allData &&
      _renderedContext.tab === activeTabName &&
      _renderedContext.year === dataYear &&
      _renderedContext.maximum === _recommendationMaximum &&
      _renderedContext.marks === getRenderMarksRevision() &&
      _renderedShowCount > 0 &&
      _renderedShowCount <= visibleShows.length &&
      grid.children?.length === _renderedShowCount &&
      _renderedShowItems.every((show, index) => show === visibleShows[index]);
    if (canRetain && _renderedShowCount === visibleShows.length) {
      updateLoadMore(visibleShows.length, shows.length);
      return;
    }

    // 仅新卡片播放入场动画；结果不变时不重播，筛选/搜索/排序即时呈现。
    grid.classList.toggle('animate', animate);
    const canAppend = canRetain && !animate &&
      _renderedShowCount < visibleShows.length &&
      typeof grid.insertAdjacentHTML === 'function';
    if (canAppend) {
      grid.insertAdjacentHTML('beforeend', visibleShows.slice(_renderedShowCount).map((show, i) => renderer(show, _renderedShowCount + i, dataYear, referenceTime)).join(''));
    } else {
      grid.innerHTML = visibleShows.map((show, i) => renderer(show, i, dataYear, referenceTime)).join('');
    }
    _renderedShowItems = visibleShows;
    _renderedContext = { data: allData, tab: activeTabName, year: dataYear, maximum: _recommendationMaximum, marks: getRenderMarksRevision() };
    _renderedShowCount = visibleShows.length;
    updateLoadMore(visibleShows.length, shows.length);
  }

  // 其他标签的标记变化在卡片上就地更新；片单里拖动手柄随标记出现或消失，要重新生成。
  function getRenderMarksRevision() {
    return activeTabName === 'mine' ? _marksRevision : 0;
  }

  function updateLoadMore(visibleCount, totalCount) {
    const sentinel = document.getElementById('loadMore');
    if (!sentinel) return;
    const remaining = Math.max(0, totalCount - visibleCount);
    sentinel.hidden = remaining === 0;
    const status = document.getElementById('loadMoreStatus');
    const message = remaining ? `还有 ${remaining} 部，继续下滑自动加载` : '已加载全部内容';
    const target = status || sentinel;
    if (target.textContent !== message) target.textContent = message;
  }

  function getStatusText(show) {
    if (getBroadcastStatus(show)) return broadcastProgress(show);
    // 来源仍写着“更新到 N”，但已经 30 天没有新一集：只说到哪了，不再暗示还在更新。
    if (show.isStalled === true && show.currentEpisode && !/\d{8}/u.test(toText(show.updateStatus))) {
      return `已更${show.currentEpisode}${show.mediaType === '综艺' ? '期' : '集'} · 近期无更新`;
    }
    return show.isComplete
      ? (show.totalEpisodes ? `已完结 · ${show.totalEpisodes}集` : '已完结')
      : show.mediaType === '综艺'
        ? (formatVarietyStatus(show.updateStatus || show.updateMsg) || (show.isSerial ? '更新中' : '更新情况未知'))
        : show.currentEpisode
          ? `更新至第${show.currentEpisode}集${show.totalEpisodes ? ' / 共' + show.totalEpisodes + '集' : ''}`
          : show.updateStatus || '未知';
  }

  // 评分优先用爱壹帆来源评分，未评分时回退 TMDB；返回 null 表示没有可展示的评分。
  function getDisplayScore(show) {
    const score = toFiniteNumber(show.score, NaN);
    if (Number.isFinite(score) && score > 0) return { value: show.score, source: 'yfsp' };
    const tmdbRating = toFiniteNumber(show.tmdbRating, NaN);
    return Number.isFinite(tmdbRating) && tmdbRating > 0 ? { value: tmdbRating, source: 'tmdb' } : null;
  }

  // 详情层里的完整标签。
  function renderBadges(show, dataYear, playUrl = getPlayableUrl(show)) {
    const badges = [];
    const aiScore = normalizeAIScore(show.aiScore);
    const displayScore = getDisplayScore(show);
    if (playUrl) badges.push('<span class="badge badge-playable">可播放</span>');
    // 只突出高匹配度；文字本身说明含义，不依赖仅鼠标可见的 title。
    if (Number.isFinite(aiScore) && aiScore >= AI_BADGE_MIN_SCORE) {
      badges.push(`<span class="badge badge-ai"><span aria-hidden="true">🤖</span> AI 推荐 ${escapeHtml(String(aiScore))}<span class="sr-only">分（口味匹配度，满分100）</span></span>`);
    }
    if (displayScore?.source === 'yfsp') badges.push(`<span class="badge badge-score" title="爱壹帆来源评分，满分10分"><span aria-hidden="true">⭐</span><span class="sr-only">爱壹帆评分</span> ${escapeHtml(String(displayScore.value))}</span>`);
    else if (displayScore) badges.push(`<span class="badge badge-score" title="TMDB 用户评分，满分10分">TMDB ${escapeHtml(String(displayScore.value))}</span>`);
    if (show.isClassic) badges.push('<span class="badge badge-classic">经典</span>');
    if (show.tmdbCoverPending === true || show.coverQuality === 'low' || show.coverQuality === 'fallback') badges.push('<span class="badge badge-cover-pending">封面待升级</span>');
    const newBadge = getNewBadgeLabel(show, dataYear);
    if (newBadge) badges.push(`<span class="badge badge-new">${newBadge}</span>`);
    return badges;
  }

  // 列表卡片只留海报、片名、评分和状态；其余信息在详情层里。
  function renderCard(show, index, dataYear = getCurrentDataYear()) {
    const titleId = `card-${index}-title`;
    const playUrl = getPlayableUrl(show);
    const posterBadges = [];
    // 周榜标签里标出榜单名次（同一周多个榜单取最好名次）。
    const rank = activeTabName === 'hot' ? getHotRank(show) : 0;
    if (rank) posterBadges.push(`<span class="badge badge-rank">${getHotChartName(show, rank)}第${rank}名<span class="sr-only">（本期周榜）</span></span>`);
    const newBadge = getNewBadgeLabel(show, dataYear);
    if (newBadge) posterBadges.push(`<span class="badge badge-new">${newBadge}</span>`);
    else if (show.isClassic) posterBadges.push('<span class="badge badge-classic">经典</span>');
    // 海报上最多两个角标，名次优先。
    posterBadges.splice(1);

    const displayScore = getDisplayScore(show);
    const scoreHtml = displayScore
      ? `<span class="card-score"><span aria-hidden="true">★</span><span class="sr-only">${displayScore.source === 'yfsp' ? '爱壹帆评分' : 'TMDB 评分'}</span> ${escapeHtml(String(displayScore.value))}</span>`
      : '';
    const mark = getShowMark(show);
    const category = _outsideShows.has(show) ? `<span class="meta-tag category">${show.mediaType === '综艺' ? '综艺' : '韩剧'}</span>` : '';
    const recommendWidth = getRecommendationWidth(show);
    const detailHref = `?show=${encodeURIComponent(getDetailId(show))}#${activeTabName}`;

    return `
      <article class="show-card${mark === 'seen' ? ' is-seen' : ''}" aria-labelledby="${titleId}" data-mark-key="${escapeHtml(getMarkKey(show))}" style="animation-delay:${Math.min(index * 0.05, 0.5)}s">
        <div class="card-poster">
          ${renderPoster(show.coverImg, show.title, index, '🎬', POSTER_SIZES_COMPACT)}
          <div class="card-badges">${posterBadges.join('')}</div>
          ${playUrl ? '<span class="sr-only">可播放</span>' : '<span class="card-play-tag">暂无播放源</span>'}
          <span class="card-mark-pill"${mark ? '' : ' hidden'}>${MARK_LABELS[mark] || ''}</span>
          ${activeTabName === 'mine' && mark === 'want' ? renderDragHandle(show) : ''}
        </div>
        <div class="card-body">
          <div class="sr-only" role="img" aria-label="相对推荐度 ${recommendWidth}%"></div>
          <h3 class="card-title" id="${titleId}"><a class="card-open" href="${escapeHtml(detailHref)}" data-show-id="${escapeHtml(show.id)}">${escapeHtml(show.title)}</a></h3>
          <p class="card-sub">${category}${scoreHtml}<span class="card-status ${isShowOngoing(show) ? 'ongoing' : ''}">${escapeHtml(getStatusText(show))}</span></p>
        </div>
      </article>
    `;
  }

  // 片单里每部想看的海报右下角有一个拖动手柄；聚焦后也能用方向键移动。
  function renderDragHandle(show) {
    return `<button class="card-drag" type="button" aria-label="调整想看顺序：${escapeHtml(show.title)}" aria-describedby="wantOrderHelp"><span aria-hidden="true">⠿</span></button>`;
  }

  function getHotRank(show) {
    const ranks = Array.isArray(show?.hotEvidence) ? show.hotEvidence.map(item => item?.rank).filter(Number.isInteger) : [];
    return ranks.length ? Math.min(...ranks) : 0;
  }

  // 角标写明是哪张榜的名次；几张榜名次相同时取第一张。
  function getHotChartName(show, rank) {
    const source = String(show.hotEvidence.find(item => item?.rank === rank)?.source || '');
    const region = /^Netflix (韩国|台湾|香港|全球)/u.exec(source)?.[1];
    return region ? `${region}榜` : '原榜';
  }

  // 详情层内容：完整简介、演员、进度、AI 推荐理由和全部资料链接，底部固定操作栏。
  function renderDetail(show, dataYear = getCurrentDataYear(), referenceTime = getSnapshotTime(), prose = show, pending = false) {
    const playUrl = getPlayableUrl(show);
    const badges = renderBadges(show, dataYear, playUrl);
    const recent = show.recentPlays;
    const recentAge = referenceTime - getTimestamp(recent?.to);
    const viewsText = show.hotEvidence
      ? (recent && recentAge >= 0 && recentAge <= 2 * DAY_MS ? `近期爱壹帆播放 +${recent.count.toLocaleString('zh-CN')} 次` : '')
      : getPlayCountText(show, referenceTime);
    const actors = getShowActors(show).slice(0, 6).map(actor => renderActor(actor, show)).join(' / ');
    const tags = [];
    if (show.regional) tags.push(`<span class="meta-tag region">${escapeHtml(show.regional)}</span>`);
    getShowGenres(show).slice(0, 4).forEach(genre => tags.push(renderGenreTag(genre, show)));
    if (show.lang && show.lang !== '国语' && show.lang !== '韩语') tags.push(`<span class="meta-tag">${escapeHtml(show.lang)}</span>`);
    const year = toFiniteNumber(show.year);
    const primaryAction = renderPrimaryAction(show, playUrl);
    const sourceLinks = renderSourceLinks(show, primaryAction?.url || '');
    const evidence = [...(show.hotEvidence || []).map(item => ({ ...item, label: `${item.source} 第 ${item.rank}` })),
      ...(show.broadcast ? [{ url: show.broadcast.sourceUrl, label: '播出资料' }] : [])];
    // 榜单与播出依据和资料来源一样收成一行小号链接，读屏补充节目名和“新窗口”。
    const evidenceLinks = evidence.map(item => {
      const url = safeExternalUrl(item.url);
      return url ? `<a class="card-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.label)}${externalLinkSuffix(show.title)}</a>` : '';
    }).join('');
    return `
      <button class="detail-close" type="button" data-detail-close aria-label="关闭详情"><span aria-hidden="true">✕</span></button>
      <div class="detail-body">
        <div class="detail-poster card-poster">${renderPoster(show.coverImg, show.title, 0, '🎬', POSTER_SIZES_DETAIL)}</div>
        <div class="detail-head">
          <h2 class="detail-title" id="detailTitle">${escapeHtml(show.title)}</h2>
          ${badges.length ? `<div class="detail-badges">${badges.join('')}</div>` : ''}
          ${tags.length ? `<div class="card-meta">${tags.join('')}</div>` : ''}
          <p class="detail-status"><span class="card-status ${isShowOngoing(show) ? 'ongoing' : ''}">${escapeHtml(getStatusText(show))}</span>${year ? ` · ${year}` : ''}${viewsText ? ` · <span class="card-views"><span aria-hidden="true">👁</span> ${viewsText}</span>` : ''}</p>
          ${actors ? `<p class="detail-actors"><span class="detail-label">主演</span>${actors}</p>` : ''}
          ${renderDetailWantOrderRow(show)}
        </div>
        <div class="detail-text">
          <div data-detail-prose>${pending ? '<p class="detail-desc" role="status">正在加载简介…</p>' : renderDetailProse(prose)}</div>
          ${sourceLinks}
          ${evidenceLinks ? `<div class="card-links"><span class="card-links-label">依据</span>${evidenceLinks}</div>` : ''}
        </div>
        ${renderSimilarShows(show)}
      </div>
      <div class="detail-bar">
        ${primaryAction ? primaryAction.html : ''}
        ${renderMarkButtons(show)}
        ${_detailPicked ? '<button class="detail-share" type="button" data-detail-repick>换一部</button>' : ''}
        <button class="detail-share" type="button" data-detail-share>分享</button>
      </div>
    `;
  }

  function getShowActors(show) {
    return [...new Set(toText(show?.actor).split(/[,，]/u).map(actor => actor.trim()).filter(Boolean))];
  }

  function getCatalogIndex() {
    if (_catalogIndex?.data === allData) return _catalogIndex;
    const count = (map, key) => map.set(key, (map.get(key) || 0) + 1);
    const actors = new Map();
    const genres = new Map();
    const shows = getAllRecommendationShows();
    for (const show of shows) {
      // 只在周榜出现的节目不在韩剧列表里，点类型链接看不到它。
      if (isHotOnlyShow(show)) continue;
      for (const actor of getShowActors(show)) count(actors, actor);
      for (const genre of new Set(getShowGenres(show))) count(genres, `${show.mediaType}|${genre}`);
    }
    return (_catalogIndex = { data: allData, shows, actors, genres });
  }

  // 详情里的演员和类型链接回到列表并只留这一个条件；返回手势会回到刚才的详情。
  function getExploreHref(show, name, value) {
    return `?${name}=${encodeURIComponent(value)}#${show.mediaType === '综艺' ? 'variety' : 'korean'}`;
  }

  function renderActor(actor, show) {
    const total = getCatalogIndex().actors.get(actor) || 0;
    return total > 1
      ? `<a class="detail-explore" data-detail-explore href="${escapeHtml(getExploreHref(show, 'q', actor))}">${escapeHtml(actor)}<span class="sr-only">，查看 TA 的其他节目</span></a>`
      : escapeHtml(actor);
  }

  function renderGenreTag(genre, show) {
    const total = getCatalogIndex().genres.get(`${show.mediaType}|${genre}`) || 0;
    return total > 1 && normalizeGenre(genre) === genre
      ? `<a class="meta-tag" data-detail-explore href="${escapeHtml(getExploreHref(show, 'genre', genre))}">${escapeHtml(genre)}<span class="sr-only">，查看同类型节目</span></a>`
      : `<span class="meta-tag">${escapeHtml(genre)}</span>`;
  }

  // 相似推荐：同为韩剧或综艺；越少见的共同类型分量越重，共同演员更重，再按推荐分和能否播放微调。
  // 看过的、本节目自己不出现；没有共同点的不凑数。
  function getSimilarShows(show) {
    const index = getCatalogIndex();
    const peers = index.shows.filter(item => item.mediaType === show.mediaType);
    const genres = new Set(getShowGenres(show));
    const actors = new Set(getShowActors(show));
    const id = getDetailId(show);
    const best = peers.reduce((maximum, item) => Math.max(maximum, getShowNumber(item, 'recommend')), 1);
    return peers.map(item => {
      if (item === show || getDetailId(item) === id || getShowMark(item) === 'seen') return null;
      const shared = getShowGenres(item).filter(genre => genres.has(genre));
      const genreScore = shared.reduce((sum, genre) => sum + Math.log(peers.length / (index.genres.get(`${item.mediaType}|${genre}`) || 1)), 0);
      const castScore = getShowActors(item).filter(actor => actors.has(actor)).length * 2;
      if (genreScore + castScore < 0.2) return null;
      return { item, score: genreScore + castScore + getShowNumber(item, 'recommend') / best * 1.5 + (isShowPlayable(item) ? 0.3 : 0) };
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, SIMILAR_LIMIT).map(({ item }) => item);
  }

  function renderSimilarShows(show) {
    const similar = getSimilarShows(show);
    if (similar.length < 2) return '';
    const cards = similar.map((item, index) => {
      const score = getDisplayScore(item);
      return `<li><a class="similar-card" data-detail-similar="${escapeHtml(item.id)}" href="${escapeHtml(`?show=${encodeURIComponent(getDetailId(item))}#${item.mediaType === '综艺' ? 'variety' : 'korean'}`)}">
        <div class="card-poster">${renderPoster(item.coverImg, item.title, index + 2, '🎬', POSTER_SIZES_SIMILAR)}</div>
        <span class="similar-title">${escapeHtml(item.title)}</span>
        ${score ? `<span class="card-score"><span aria-hidden="true">★</span><span class="sr-only">评分</span> ${escapeHtml(String(score.value))}</span>` : ''}
      </a></li>`;
    }).join('');
    return `<section class="detail-similar" aria-labelledby="similarHeading"><h3 id="similarHeading">相似推荐</h3><ul>${cards}</ul></section>`;
  }

  function renderDetailWantOrderRow(show) {
    const html = renderDetailWantOrder(show);
    return `<div class="detail-want-order" data-want-order role="group" aria-label="想看顺序"${html ? '' : ' hidden'}>${html}</div>`;
  }

  function renderDetailProse(prose) {
    const description = toText(prose?.description).trim();
    return (
      (prose?.aiReason ? `<p class="card-ai-reason">AI推荐: ${escapeHtml(prose.aiReason)}</p>` : '') +
      (description ? `<p class="detail-desc">${prose.descriptionSource === 'ai' ? '<span class="detail-label">AI生成推荐语</span>' : ''}${escapeHtml(description)}</p>` : '')
    );
  }

  // 新标记只保留一个：新近加入优先，其次才是按数据年份推断的“新剧/新综艺”。
  // 所在标签本身已表达该含义时不再重复。
  function getNewBadgeLabel(show, dataYear) {
    if (activeTabName === 'new') return '';
    if (show.isNew === true) return '新加入';
    if (YEAR_FILTERED_TABS.has(activeTabName)) return '';
    return toFiniteNumber(show.year) >= dataYear ? (show.mediaType === '综艺' ? '新综艺' : '新剧') : '';
  }

  function getPlayableUrl(show) {
    return safeExternalUrl(show?.yfspUrl || (show?.primaryUrlSource === 'yfsp' ? show?.primaryUrl : ''));
  }

  function isShowPlayable(show) {
    return !!getPlayableUrl(show);
  }

  // 外链在新窗口打开；读屏文字补充节目名，避免同页多个“TMDB”链接无法区分。
  function externalLinkSuffix(title) {
    return `<span class="sr-only">：${escapeHtml(title)}（新窗口）</span>`;
  }

  function renderPrimaryAction(show, playUrl = getPlayableUrl(show)) {
    const primaryUrl = playUrl || safeExternalUrl(show.primaryUrl) || safeExternalUrl(show.tmdbUrl) || safeExternalUrl(show.doubanUrl);
    if (!primaryUrl) return null;
    // 无播放源时降为次要样式，明确告知只能查看资料。
    const className = playUrl ? 'card-action primary' : 'card-action primary is-info';
    const label = playUrl ? '去观看' : '暂无播放源 · 查看资料';
    return {
      url: primaryUrl,
      html: `<a class="${className}" href="${escapeHtml(primaryUrl)}" target="_blank" rel="noopener noreferrer">${label}${externalLinkSuffix(show.title)}</a>`,
    };
  }

  // 资料来源收进一行小号文字链接，减少窄屏卡片高度。
  function renderSourceLinks(show, primaryUrl) {
    const links = [];
    for (const [url, label] of [[show.tmdbUrl, 'TMDB'], [show.doubanUrl, '豆瓣'], [show.wikipediaUrl, 'Wiki'], [show.imdbUrl, 'IMDb']]) {
      const safeUrl = safeExternalUrl(url);
      if (!safeUrl || safeUrl === primaryUrl) continue;
      links.push(`<a class="card-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}${externalLinkSuffix(show.title)}</a>`);
    }
    return links.length ? `<div class="card-links"><span class="card-links-label">资料</span>${links.join('')}</div>` : '';
  }

  // 综艺来源状态多为原始编码，如“20261107(第1期纯享)”“更新到20261106(抢鲜版)”“07”“周五”。
  // 只改写能确定含义的格式，其余原样保留。
  function formatVarietyStatus(value) {
    const text = toText(value).trim();
    let match = text.match(/^(?:更新到)?(\d{4})(\d{2})(\d{2})(?:[(（]([^()（）]+)[)）])?$/u);
    if (match) {
      const month = Number(match[2]);
      const day = Number(match[3]);
      if (month < 1 || month > 12 || day < 1 || day > 31) return text;
      return `更新至${month}月${day}日${match[4] ? `（${match[4].trim()}）` : ''}`;
    }
    match = text.match(/^(?:更新到)?(\d{1,3})$/u);
    if (match && Number(match[1]) > 0) return `更新至第${Number(match[1])}期`;
    match = text.match(/^周([一二三四五六日天])$/u);
    if (match) return `每周${match[1]}更新`;
    return text;
  }

  // 从未被爱壹帆实际观测的播放量来自旧种子，不展示；最后观测超过 14 天的标为历史播放。
  function getPlayCountText(show, referenceTime = getSnapshotTime()) {
    const { count: playCount, observedAt } = getObservedPlayCount(show);
    if (!playCount) return '';
    const count = playCount >= 10000 ? `${(playCount / 10000).toFixed(1)}万` : String(playCount);
    return referenceTime - observedAt > PLAY_COUNT_STALE_AFTER_MS ? `历史播放 ${count}次` : `${count}次播放`;
  }

  function getObservedPlayCount(show) {
    const observedAt = Math.max(getTimestamp(show.lastLiveAt), getTimestamp(show.scrapedAt));
    return { count: observedAt > 0 ? Math.max(0, toFiniteNumber(show.playCount)) : 0, observedAt };
  }

  function getTimestamp(value) {
    if (typeof value !== 'string' || !value) return 0;
    const time = Date.parse(value);
    return Number.isFinite(time) ? time : 0;
  }

  // 播放量新旧以快照生成时间为参照；离线缓存同样按其生成时刻判断。
  function getSnapshotTime() {
    return getTimestamp(allData?.generatedAt) || getTimestamp(allData?.lastUpdated) || Date.now();
  }

  function setEmptyState(message, actionLabel = '', action = null) {
    const empty = document.getElementById('empty');
    const messageElement = document.getElementById('emptyMessage');
    const actionElement = document.getElementById('emptyAction');
    if (messageElement) messageElement.textContent = message;
    if (actionElement) {
      actionElement.textContent = actionLabel;
      actionElement.hidden = typeof action !== 'function';
      actionElement.onclick = typeof action === 'function' ? action : null;
    }
    if (empty) empty.style.display = 'block';
  }

  function clearEmptyState() {
    const empty = document.getElementById('empty');
    const actionElement = document.getElementById('emptyAction');
    // 重试会立即隐藏操作区；只迁移其中的焦点，避免抢走用户正在操作的筛选控件。
    if (actionElement && (actionElement === document.activeElement || actionElement.contains?.(document.activeElement))) {
      document.getElementById('mainContent')?.focus({ preventScroll: true });
    }
    if (empty) empty.style.display = 'none';
    if (actionElement) {
      actionElement.hidden = true;
      actionElement.onclick = null;
    }
  }

  function updateResetVisibility() {
    const state = readFilterState();
    const defaultSort = DEFAULT_SORT_BY_TAB[activeTabName] || 'recommend';
    const button = document.getElementById('resetFilters');
    if (button) button.hidden = !hasActiveResultFilters(state) && state.sort === defaultSort;
    // 窄屏折叠的筛选面板在按钮上显示已启用项数（搜索框始终可见，不计入）。
    const toggle = document.getElementById('filterToggle');
    if (toggle) {
      const count = [state.status !== 'all', state.score !== '0', state.sort !== defaultSort, state.playable].filter(Boolean).length;
      const label = count ? `筛选（${count}）` : '筛选';
      if (toggle.textContent !== label) toggle.textContent = label;
    }
    updateQuickFilters(state);
  }

  function updateResultSummary(total, visibleTotal = total) {
    const summary = document.getElementById('resultSummary');
    if (!summary) return;
    const unlisted = activeTabName === 'mine' ? countUnlistedMarks() : 0;
    const unlistedText = unlisted ? `${unlisted} 个已标记节目暂不在当前推荐里` : '';
    if (!total) {
      // 没有生效的筛选时不能说“不符合筛选条件”，与空状态说明保持一致。
      summary.textContent = hasActiveResultFilters() ? '没有符合当前筛选条件的内容'
        : activeTabName === 'mine' ? (unlistedText || '片单里还没有节目') : '当前分类暂无内容';
      return;
    }
    const activeFilters = [];
    const { status, score, query, playable, genre, hideSeen } = readFilterState();
    if (status === 'ongoing') activeFilters.push('连载中');
    if (status === 'complete') activeFilters.push('已完结');
    if (score && score !== '0') activeFilters.push(`${score}分以上`);
    if (playable) activeFilters.push('可播放');
    if (genre) activeFilters.push(genre);
    if (hideSeen) activeFilters.push('隐藏看过');
    if (query) activeFilters.push(`搜索“${query}”`);
    if (query && _outsideResultCount) activeFilters.push(`含其他分类 ${_outsideResultCount} 个`);
    if (unlistedText) activeFilters.push(`另有 ${unlistedText}`);
    if (activeTabName === 'mine' && _filteredShows.filter(show => getShowMark(show) === 'want').length > 1) activeFilters.push('按住 ⠿ 拖动调整想看顺序');
    const hot = activeTabName === 'hot' ? allData?.koreanHot : null;
    if (hot) activeFilters.unshift(`仅展示本站收录节目，保留原榜名次 · 榜期 ${hot.weekStart} 至 ${hot.weekEnd}`);
    const suffix = activeFilters.length ? ` · ${activeFilters.join(' · ')}` : '';
    const noun = REMOTE_TAB_LABELS[activeTabName] ? '个节目' : '个推荐结果';
    const countText = visibleTotal < total ? `显示 ${visibleTotal} / ${total} ${noun}` : `显示 ${total} ${noun}`;
    summary.textContent = `${countText}${suffix}`;
  }

  function updateStats(shows, animate = false) {
    const total = shows.length;
    const ongoing = shows.filter(isShowOngoing).length;
    const complete = shows.filter(s => {
      const complete = isShowComplete(s);
      return complete;
    }).length;
    const highScore = shows.filter(s => {
      const score = getShowNumber(s, 'score');
      return score >= 8;
    }).length;

    const updateNumber = animate ? animateNum : setStatNumber;
    updateNumber('statTotal', total);
    updateNumber('statOngoing', ongoing);
    updateNumber('statComplete', complete);
    updateNumber('statHighScore', highScore);
    updateResultSummary(total, Math.min(_visibleShowCount, total));
    updateResetVisibility();
    updateStatShortcuts();
  }

  function resetStats() {
    for (const [id, timer] of _numTimers) {
      clearInterval(timer);
      _numTimers.delete(id);
    }
    ['statTotal', 'statOngoing', 'statComplete', 'statHighScore'].forEach(id => {
      const element = document.getElementById(id);
      if (element) element.textContent = '0';
    });
    updateResultSummary(0);
    updateResetVisibility();
    updateStatShortcuts();
  }

  const _numTimers = new Map();

  function setStatNumber(id, target) {
    const el = document.getElementById(id);
    if (!el) return;
    if (_numTimers.has(id)) {
      clearInterval(_numTimers.get(id));
      _numTimers.delete(id);
    }
    el.textContent = target;
  }

  function isShowComplete(show) {
    const status = getBroadcastStatus(show);
    if (status) return status === 'ended';
    if (typeof show?.isComplete === 'boolean') return show.isComplete;
    return ['ended', 'canceled', 'cancelled'].includes(toText(show?.status).toLowerCase());
  }

  function isShowOngoing(show) {
    const status = getBroadcastStatus(show);
    if (status) return status === 'airing';
    if (isShowComplete(show)) return false;
    if (typeof show?.isSerial === 'boolean') return show.isSerial;
    return toText(show?.status).toLowerCase() === 'running';
  }

  function getBroadcastStatus(show, now = Date.now()) {
    if (show?.broadcast) {
      const { status, checkedOn, premiereDate } = show.broadcast;
      const checked = Date.parse(`${checkedOn}T00:00:00+09:00`);
      const expired = status === 'airing' && (!Number.isFinite(checked) || checked > now || now - checked > 8 * DAY_MS);
      const premierePassed = status === 'upcoming' && Date.parse(`${premiereDate}T00:00:00+09:00`) <= now;
      if (status === 'unknown' || expired || premierePassed) {
        const observed = Math.max(getTimestamp(show.lastLiveAt) || 0, getTimestamp(show.scrapedAt) || 0);
        return getPlayableUrl(show) && observed > checked && now - observed <= 8 * DAY_MS && observed <= now
          ? '' : 'unknown';
      }
      return status;
    }
    if (show?.regional === '韩国' && show.mediaType === '电视剧' && show.isSerial && !show.isComplete && show.scrapedAt) {
      const observed = Date.parse(show.scrapedAt);
      if (Number.isFinite(observed) && now - observed > 8 * DAY_MS) return 'unknown';
    }
    return '';
  }

  function broadcastProgress(show) {
    const status = getBroadcastStatus(show);
    const { airedEpisodes, totalEpisodes } = show.broadcast || {};
    const text = status === 'ended' ? (totalEpisodes ? `已完结 · 全${totalEpisodes}集` : '已完结')
      : status === 'airing' ? (airedEpisodes ? `已播第${airedEpisodes}集` : '播出中')
      : status === 'upcoming' ? '待播' : '播出状态待核实';
    return show.yfspUrl && show.currentEpisode > 0 && show.updateStatus && (status === 'unknown' || show.currentEpisode !== airedEpisodes)
      ? `${text} · 片源记录第${show.currentEpisode}集` : text;
  }

  function animateNum(id, target) {
    const el = document.getElementById(id);
    if (!el) return;
    const current = parseInt(el.textContent) || 0;
    // 清理该元素上一次未完成的动画,避免多个 setInterval 叠加导致数字闪烁
    if (_numTimers.has(id)) {
      clearInterval(_numTimers.get(id));
      _numTimers.delete(id);
    }
    if (current === target) return;

    const prefersReducedMotion = typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      el.textContent = target;
      _numTimers.delete(id);
      return;
    }

    const diff = target - current;
    const steps = Math.min(Math.abs(diff), 20);
    const step = diff / steps;
    let i = 0;

    const timer = setInterval(() => {
      i++;
      el.textContent = Math.round(current + step * i);
      if (i >= steps) {
        el.textContent = target;
        clearInterval(timer);
        _numTimers.delete(id);
      }
    }, 30);
    _numTimers.set(id, timer);
  }

  // ── 看过 / 想看 ──────────────────────────────────────
  function loadMarks(fallback) {
    // order 是想看的排列位置（数字越小越靠前）；没有位置的按标记时间排在后面。
    const marks = { want: Object.create(null), seen: Object.create(null), removed: Object.create(null), order: Object.create(null), hideSeen: false };
    try {
      if (typeof localStorage === 'undefined') return fallback || marks;
      let stored;
      try { stored = JSON.parse(localStorage.getItem(MARKS_KEY)); } catch {}
      for (const kind of MARK_KINDS) {
        const entries = stored?.kind === 'iyf-marks' ? stored[kind] : null;
        if (entries === null || typeof entries !== 'object' || Array.isArray(entries)) continue;
        for (const [key, time] of Object.entries(entries).slice(0, MARKS_MAX_ENTRIES)) {
          if (key && key.length <= 220 && Number.isFinite(time)) marks[kind][key] = time;
        }
      }
      if (!stored && fallback && !localStorage.length) return fallback;
      const hideSeen = localStorage.getItem(HIDE_SEEN_KEY);
      marks.hideSeen = hideSeen === 'true' || (hideSeen == null && stored?.kind === 'iyf-marks' && stored.hideSeen === true);
      for (let index = 0; index < localStorage.length; index++) {
        const storageKey = localStorage.key(index);
        if (!storageKey?.startsWith(MARK_ENTRY_PREFIX)) continue;
        const key = storageKey.slice(MARK_ENTRY_PREFIX.length);
        if (!key || key.length > 220) continue;
        let entry;
        try { entry = JSON.parse(localStorage.getItem(storageKey)); } catch { continue; }
        if (!entry || !Number.isFinite(entry.at) || (entry.kind !== '' && !MARK_KINDS.includes(entry.kind))) continue;
        if (_unsavedMarks.get(key)?.at < entry.at) _unsavedMarks.delete(key);
        recordMark(marks, key, entry);
      }
    } catch {
      return fallback || marks;
    }
    for (const [key, entry] of _unsavedMarks) recordMark(marks, key, entry);
    return marks;
  }

  function recordMark(marks, key, entry) {
    for (const kind of MARK_KINDS) delete marks[kind][key];
    delete marks.removed[key];
    delete marks.order[key];
    if (entry.kind) marks[entry.kind][key] = entry.at;
    else if (!entry.migrated) marks.removed[key] = entry;
    if (entry.kind === 'want' && Number.isFinite(entry.pos)) marks.order[key] = entry.pos;
  }

  function saveMark(key, kind, at = Date.now(), migrated = false, pos, write = persistMark) {
    const entry = { kind, at, ...(kind ? {} : migrated ? { migrated: true } : { cleared: true }),
      ...(kind === 'want' && Number.isFinite(pos) ? { pos } : {}) };
    recordMark(_marks, key, entry);
    write(key, entry);
  }

  function persistMark(key, entry) {
    try {
      if (typeof localStorage === 'undefined') return;
      // 空标记遮住 v1 中已取消的记录。分开存储避免不同标签页写回整张片单。
      localStorage.setItem(MARK_ENTRY_PREFIX + key, JSON.stringify(entry));
      _unsavedMarks.delete(key);
    } catch {
      // 存储可能仍可读，防止下一次同步用旧值覆盖本次访问的修改。
      _unsavedMarks.set(key, entry);
    }
  }

  function saveHideSeen() {
    try { localStorage.setItem(HIDE_SEEN_KEY, String(_marks.hideSeen)); } catch {
      // 存储不可用时继续使用当前页面的设置。
    }
  }

  function getDetailId(show) {
    return show.publicId || show.seedId || show.id;
  }

  function getMarkKey(show) {
    // 只在周榜出现的节目（hot: 卡片）还没有稳定的目录 ID；按片名+年份记录，
    // 节目进入推荐目录后由 migrateMarks 按同一旧键迁到正式 ID。
    if (isHotOnlyShow(show)) return getLegacyMarkKey(show) || `id:${show.id}`;
    const id = show && getDetailId(show);
    return id ? `id:${id}` : getLegacyMarkKey(show);
  }

  function isHotOnlyShow(show) {
    return typeof show?.id === 'string' && show.id.startsWith('hot:') && !show.publicId && !show.seedId;
  }

  function getLegacyMarkKey(show) {
    const title = toText(show?.title).trim();
    return title ? `${title}|${toFiniteNumber(show?.year) || ''}` : '';
  }

  function migrateMarks(pendingWrites) {
    if (_dataIncomplete) return;
    const owners = new Map();
    // 旧版周榜副本也可能保存有目录卡片缺少的旧键。
    for (const show of [...getAllRecommendationShows(), ...(allData?.koreanHot?.shows || []).filter(show => !isHotOnlyShow(show))]) {
      const key = getMarkKey(show);
      const legacyIds = Array.isArray(show.legacyIds) ? show.legacyIds : [];
      const legacyMarks = Array.isArray(show.legacyMarkKeys) ? show.legacyMarkKeys : [];
      for (const alias of [getLegacyMarkKey(show), ...legacyMarks, ...[show.id, ...legacyIds].map(id => `id:${id}`)]) {
        if (!alias || alias === key) continue;
        owners.set(alias, owners.has(alias) && owners.get(alias) !== key ? null : key);
      }
    }
    for (const [alias, key] of owners) {
      if (!key) continue;
      const candidates = [key, alias].flatMap(entry => {
        const records = MARK_KINDS.filter(kind => entry in _marks[kind])
          .map(kind => ({ kind, entry, at: _marks[kind][entry], pos: kind === 'want' ? _marks.order[entry] : undefined }));
        const removed = _marks.removed[entry];
        // 旧格式未区分用户取消与迁移清理，只在正式键上采用旧格式的取消时间。
        if (removed && (entry === key || removed.cleared === true)) records.push({ ...removed, entry });
        return records;
      });
      if (!candidates.some(candidate => candidate.entry === alias)) continue;
      const latest = candidates.sort((a, b) => b.at - a.at || Number(Boolean(a.kind)) - Number(Boolean(b.kind)))[0];
      // 后台快照先在内存迁移，渲染成功才更新本地片单。
      if (pendingWrites && !pendingWrites.size) {
        _marks = { ..._marks };
        for (const field of [...MARK_KINDS, 'removed', 'order']) {
          _marks[field] = Object.assign(Object.create(null), _marks[field]);
        }
      }
      const write = pendingWrites ? (key, entry) => pendingWrites.set(key, entry) : persistMark;
      if (latest.entry === alias) saveMark(key, latest.kind, latest.at, false, latest.pos, write);
      saveMark(alias, '', latest.at, true, undefined, write);
    }
  }

  // 已标记但当前数据里没有对应节目（下榜、下架）的数量；片单据此说明，而不是声称没有标记。
  function countUnlistedMarks() {
    if (!allData) return 0;
    const listed = new Set(getAllRecommendationShows().map(getMarkKey));
    return MARK_KINDS.reduce((count, kind) => count + Object.keys(_marks[kind]).filter(key => !listed.has(key)).length, 0);
  }

  function pinWantShows(shows) {
    const want = [];
    const rest = [];
    const seen = [];
    for (const show of shows) {
      const mark = getShowMark(show);
      (mark === 'want' ? want : mark === 'seen' ? seen : rest).push(show);
    }
    want.sort((a, b) => compareWantKeys(getMarkKey(a), getMarkKey(b)));
    return [...want, ...rest, ...seen];
  }

  // 想看的先后：用户排过的按位置，没排过的（含新标记）按标记时间接在后面。
  function getWantRank(key) {
    const pos = _marks.order[key];
    return Number.isFinite(pos) ? pos : _marks.want[key];
  }

  function compareWantKeys(a, b) {
    return getWantRank(a) - getWantRank(b) || _marks.want[a] - _marks.want[b] || (a < b ? -1 : a > b ? 1 : 0);
  }

  // 保存几部想看节目的新先后。它们按新顺序填回原来占的位置，
  // 被筛掉或暂不在推荐里的想看保持原位，所以在搜索结果里排序也不会打乱其余片单。
  function saveWantOrder(orderedKeys) {
    _marks = loadMarks(_marks);
    const moved = [...new Set(orderedKeys)].filter(key => key in _marks.want);
    const movedSet = new Set(moved);
    let next = 0;
    const merged = Object.keys(_marks.want).sort(compareWantKeys).map(key => movedSet.has(key) ? moved[next++] : key);
    merged.forEach((key, index) => {
      if (_marks.order[key] !== index + 1) saveMark(key, 'want', _marks.want[key], false, index + 1);
    });
    return merged;
  }

  // 把 key 移到 keys 里的第 index 位（超出两端时停在两端），返回新顺序。
  function moveKey(keys, key, index) {
    const rest = keys.filter(item => item !== key);
    const target = Math.max(0, Math.min(rest.length, index));
    return [...rest.slice(0, target), key, ...rest.slice(target)];
  }

  // 当前数据里所有想看节目，按片单顺序；详情层的“提前/置顶”按它计算名次。
  function getListedWantKeys() {
    const keys = new Set();
    for (const show of getAllRecommendationShows()) {
      if (getShowMark(show) === 'want') keys.add(getMarkKey(show));
    }
    return [...keys].sort(compareWantKeys);
  }

  // 同一节目只有一个标记：'want'、'seen' 或空。
  function getShowMark(show) {
    const key = getMarkKey(show);
    if (!key) return '';
    return key in _marks.seen ? 'seen' : key in _marks.want ? 'want' : '';
  }

  function setMark(key, kind) {
    if (!key) return '';
    _marks = loadMarks(_marks);
    const next = key in _marks[kind] ? '' : kind;
    if (next) {
      // 超出上限时淘汰最早的标记。
      const keys = Object.keys(_marks[next]);
      if (keys.length >= MARKS_MAX_ENTRIES) {
        keys.sort((a, b) => _marks[next][a] - _marks[next][b]).slice(0, keys.length - MARKS_MAX_ENTRIES + 1)
          .forEach(oldKey => saveMark(oldKey, ''));
      }
    }
    saveMark(key, next);
    _marksRevision++;
    return next;
  }

  function renderMarkButtons(show, mark = getShowMark(show)) {
    const key = getMarkKey(show);
    if (!key) return '';
    const buttons = MARK_KINDS.map(kind =>
      `<button class="card-mark" type="button" data-mark="${kind}" aria-pressed="${mark === kind}">${MARK_LABELS[kind]}<span class="sr-only">：${escapeHtml(show.title)}</span></button>`);
    return `<div class="card-marks" data-mark-key="${escapeHtml(key)}">${buttons.join('')}</div>`;
  }

  // 就地更新这张卡片：不立即重排，避免卡片从手指下消失；下一次筛选、排序或切换标签时看过的才沉底。
  function toggleCardMark(button) {
    const group = button.closest?.('.card-marks');
    const kind = button.dataset?.mark;
    const key = group?.dataset?.markKey;
    if (!MARK_KINDS.includes(kind) || !key) return;
    const mark = setMark(key, kind);
    for (const other of group.querySelectorAll?.('.card-mark') || []) {
      other.setAttribute('aria-pressed', String(other.dataset?.mark === mark));
    }
    // 详情层里的标记同步到列表中的同一张卡片。
    for (const card of document.getElementById('showGrid')?.children || []) {
      if (card.dataset?.markKey !== key) continue;
      card.classList?.toggle('is-seen', mark === 'seen');
      const pill = card.querySelector?.('.card-mark-pill');
      if (pill) {
        pill.textContent = MARK_LABELS[mark] || '';
        pill.hidden = !mark;
      }
    }
    updateDetailWantOrder();
    if (activeTabName === 'mine' || readFilterState().hideSeen) {
      applyFilters(false, { preserveVisibleCount: true });
    } else {
      updateQuickFilters();
    }
  }

  // ── 想看顺序：拖动、方向键和详情层按钮 ─────────────────
  // 只有片单里想看的卡片带手柄。手柄 touch-action: none，按住它拖动不会滚动页面，
  // 按住卡片其他地方仍正常滚动；松手后按新顺序保存。
  function bindWantReorder() {
    const grid = document.getElementById('showGrid');
    if (!grid) return;
    grid.addEventListener('pointerdown', event => {
      const handle = event?.target?.closest?.('.card-drag');
      if (!handle || _wantDrag || activeTabName !== 'mine') return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const card = handle.closest('.show-card');
      if (!card) return;
      event.preventDefault?.();
      // 焦点放到手柄上，拖动中按 Esc 也能取消；另在 document 上兜底。
      handle.focus?.({ preventScroll: true });
      startWantDrag(grid, card, event);
    });
    document.addEventListener?.('keydown', event => {
      if (_wantDrag && event.key === 'Escape' && !grid.contains?.(event.target)) {
        event.preventDefault?.();
        finishWantDrag(false);
      }
    });
    grid.addEventListener('pointermove', event => {
      if (!_wantDrag || event.pointerId !== _wantDrag.pointerId) return;
      event.preventDefault?.();
      _wantDrag.x = event.clientX;
      _wantDrag.y = event.clientY;
      updateWantDrag();
    });
    grid.addEventListener('pointerup', event => {
      if (_wantDrag && event.pointerId === _wantDrag.pointerId) finishWantDrag(true);
    });
    grid.addEventListener('pointercancel', event => {
      if (_wantDrag && event.pointerId === _wantDrag.pointerId) finishWantDrag(false);
    });
    // 触屏按下时手柄先隐式捕获指针，转给网格时手柄上的 lostpointercapture 会冒泡上来，不能当成松手。
    grid.addEventListener('lostpointercapture', event => {
      if (_wantDrag && event.pointerId === _wantDrag.pointerId && event.target === grid) finishWantDrag(true);
    });
    // 不支持 touch-action 的旧内核（部分微信内置浏览器）靠这里阻止拖动时页面跟着滚。
    grid.addEventListener('touchmove', event => {
      if (_wantDrag) event.preventDefault?.();
    }, { passive: false });
    grid.addEventListener('keydown', event => {
      if (_wantDrag && event.key === 'Escape') {
        event.preventDefault?.();
        finishWantDrag(false);
        return;
      }
      const handle = event?.target?.closest?.('.card-drag');
      const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1, Home: -Infinity, End: Infinity }[event.key];
      if (!handle || !step || _wantDrag || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault?.();
      const key = handle.closest?.('.show-card')?.dataset?.markKey;
      if (key) moveWantInList(key, step);
    });
  }

  function startWantDrag(grid, card, event) {
    const cards = [...grid.children];
    const rect = card.getBoundingClientRect();
    _wantDrag = {
      grid, card, pointerId: event.pointerId,
      x: event.clientX, y: event.clientY,
      grabX: event.clientX - rect.left, grabY: event.clientY - rect.top,
      tx: 0, ty: 0, frame: 0,
      originalOrder: cards,
      shows: new Map(cards.map((element, index) => [element, _renderedShowItems[index]])),
    };
    try { grid.setPointerCapture?.(event.pointerId); } catch {}
    // 入场动画的 transform 会盖过拖动位移。
    grid.classList.remove('animate');
    grid.classList.add('is-reordering');
    document.body?.classList?.add('is-reordering');
    card.classList.add('is-dragging');
    scheduleWantAutoScroll();
  }

  function updateWantDrag() {
    const drag = _wantDrag;
    if (!drag) return;
    const { card, grid } = drag;
    const target = document.elementFromPoint?.(drag.x, drag.y)?.closest?.('.show-card');
    if (target && target !== card && target.parentNode === grid && target.querySelector('.card-drag')) {
      const children = [...grid.children];
      const after = children.indexOf(target) > children.indexOf(card);
      grid.insertBefore(card, after ? target.nextSibling : target);
    }
    // 卡片在网格里的原位可能已经变了：先算出原位，再让卡片跟着手指。
    const rect = card.getBoundingClientRect();
    const naturalLeft = rect.left - drag.tx;
    const naturalTop = rect.top - drag.ty;
    drag.tx = drag.x - drag.grabX - naturalLeft;
    drag.ty = drag.y - drag.grabY - naturalTop;
    card.style.transform = `translate(${drag.tx}px, ${drag.ty}px)`;
  }

  // 手指停在屏幕上下边缘时慢慢滚动页面，长片单也能拖到很远的位置。
  function scheduleWantAutoScroll() {
    if (typeof requestAnimationFrame !== 'function') return;
    const step = () => {
      const drag = _wantDrag;
      if (!drag) return;
      const height = window.innerHeight || 0;
      const top = drag.y - WANT_DRAG_EDGE_PX;
      const bottom = drag.y - (height - WANT_DRAG_EDGE_PX);
      const delta = top < 0 ? Math.max(-WANT_DRAG_MAX_SCROLL_PX, top / 4)
        : bottom > 0 ? Math.min(WANT_DRAG_MAX_SCROLL_PX, bottom / 4) : 0;
      if (delta) {
        window.scrollBy(0, delta);
        updateWantDrag();
      }
      drag.frame = requestAnimationFrame(step);
    };
    _wantDrag.frame = requestAnimationFrame(step);
  }

  function finishWantDrag(commit) {
    const drag = _wantDrag;
    if (!drag) return;
    _wantDrag = null;
    if (drag.frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(drag.frame);
    const { grid, card } = drag;
    try { grid.releasePointerCapture?.(drag.pointerId); } catch {}
    card.classList.remove('is-dragging');
    card.style.transform = '';
    grid.classList.remove('is-reordering');
    document.body?.classList?.remove('is-reordering');
    _suppressCardClickUntil = Date.now() + 400;
    const children = [...grid.children];
    // 拖动中网格被整体重绘（后台数据更新）时，用户拖动的那批卡片已不在，放弃这次排序。
    if (drag.originalOrder.some(element => !children.includes(element))) return;
    // 贴边自动滚动可能触发加载下一批：新卡片接在末尾，对应渲染记录里起始卡片之后的节目。
    const appended = children.filter(element => !drag.shows.has(element));
    appended.forEach((element, index) => drag.shows.set(element, _renderedShowItems[drag.originalOrder.length + index]));
    const changed = children.some((element, index) => element !== [...drag.originalOrder, ...appended][index]);
    if (!changed) return;
    if (!commit) {
      for (const element of [...drag.originalOrder, ...appended]) grid.appendChild(element);
      return;
    }
    const keys = children.filter(element => element.querySelector('.card-drag')).map(element => element.dataset.markKey);
    saveWantOrder(keys);
    // DOM 已经是新顺序；对齐渲染记录后重新筛选会保留这些卡片，海报不用重新加载。
    const items = children.map(element => drag.shows.get(element));
    if (items.every(Boolean)) _renderedShowItems = items;
    else resetRenderedShows();
    applyFilters(false, { preserveVisibleCount: true });
    announceWantOrder(card.dataset.markKey);
  }

  // 方向键或按钮移动片单里的一部想看：在当前筛选后的想看里前后移动，其余想看不动。
  function moveWantInList(key, step) {
    const keys = _filteredShows.filter(show => getShowMark(show) === 'want').map(getMarkKey);
    const index = keys.indexOf(key);
    if (index < 0) return;
    const target = step === -Infinity ? 0 : step === Infinity ? keys.length - 1 : index + step;
    if (target === index || target < 0 || target >= keys.length) {
      announceWantOrder(key, keys);
      return;
    }
    saveWantOrder(moveKey(keys, key, target));
    applyFilters(false, { preserveVisibleCount: true });
    const newIndex = _filteredShows.findIndex(show => getMarkKey(show) === key);
    if (newIndex >= _visibleShowCount) {
      _visibleShowCount = newIndex + 1;
      renderVisibleShows();
      updateResultSummary(_filteredShows.length, _visibleShowCount);
    }
    const card = [...(document.getElementById('showGrid')?.children || [])].find(element => element.dataset?.markKey === key);
    card?.querySelector?.('.card-drag')?.focus?.();
    announceWantOrder(key);
  }

  // 详情层的“移到最前 / 前移 / 后移”：按全部想看计算，不受当前筛选影响。
  function moveWantInDetail(key, action) {
    const keys = getListedWantKeys();
    const index = keys.indexOf(key);
    if (index < 0) return;
    const target = action === 'top' ? 0 : action === 'up' ? index - 1 : action === 'down' ? index + 1 : index;
    if (target >= 0 && target < keys.length && target !== index) {
      saveWantOrder(moveKey(keys, key, target));
      if (!REMOTE_TAB_LABELS[activeTabName]) applyFilters(false, { preserveVisibleCount: true });
    }
    updateDetailWantOrder();
    announceWantOrder(key, getListedWantKeys());
  }

  function announceWantOrder(key, keys = _filteredShows.filter(show => getShowMark(show) === 'want').map(getMarkKey)) {
    const status = document.getElementById('wantOrderStatus');
    const index = keys.indexOf(key);
    if (!status || index < 0) return;
    const show = getAllRecommendationShows().find(item => getMarkKey(item) === key);
    status.textContent = `${show ? `《${show.title}》` : ''}排在想看第 ${index + 1} 位，共 ${keys.length} 部`;
  }

  // 详情层里想看节目的顺序行：显示名次，提供不靠拖动的调整按钮。
  function renderDetailWantOrder(show, mark = getShowMark(show)) {
    if (mark !== 'want') return '';
    const keys = getListedWantKeys();
    const index = keys.indexOf(getMarkKey(show));
    if (index < 0) return '';
    const button = (action, label, disabled) =>
      `<button class="want-order-button" type="button" data-want-move="${action}" aria-disabled="${disabled}">${label}</button>`;
    return `<span class="want-order-rank">想看第 ${index + 1} / ${keys.length} 位</span>` +
      (keys.length > 1 ? button('top', '移到最前', index === 0) + button('up', '前移', index === 0) + button('down', '后移', index === keys.length - 1) : '');
  }

  function updateDetailWantOrder() {
    const row = getDetailDialog()?.querySelector?.('[data-want-order]');
    if (!row || !_detailShow) return;
    const html = renderDetailWantOrder(_detailShow);
    row.hidden = !html;
    // 只有按钮数量变化时整行重写，否则只改名次和可用状态，键盘焦点留在按下的按钮上。
    const buttons = row.querySelectorAll?.('[data-want-move]') || [];
    const keys = getListedWantKeys();
    const index = keys.indexOf(getMarkKey(_detailShow));
    const rank = row.querySelector?.('.want-order-rank');
    if (html && rank && buttons.length === (keys.length > 1 ? 3 : 0)) {
      rank.textContent = `想看第 ${index + 1} / ${keys.length} 位`;
      for (const button of buttons) {
        const action = button.dataset?.wantMove;
        button.setAttribute('aria-disabled', String(action === 'down' ? index === keys.length - 1 : index === 0));
      }
    } else {
      row.innerHTML = html;
    }
  }

  // ── 标签栏溢出提示、快捷键与阅读位置 ──────────────────
  // 右侧还有没露出的分类时显示渐隐和箭头；滑到头或一屏放得下时隐藏，不占一行文字。
  function bindTabOverflowHint() {
    const tabs = document.querySelector?.('.tabs');
    const scroller = tabs?.querySelector?.('.container');
    if (!tabs || !scroller) return;
    const update = () => {
      const hasMore = scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 8;
      tabs.classList.toggle('has-more', hasMore);
    };
    scroller.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    update();
  }

  // “/” 聚焦搜索框（输入中或详情层打开时不拦截）。
  function bindKeyboardShortcuts() {
    document.addEventListener('keydown', event => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || _detailShow) return;
      const target = event.target;
      if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) return;
      const search = document.getElementById('searchInput');
      if (!search) return;
      event.preventDefault();
      search.focus();
      search.select?.();
    });
  }

  // 离开页面（去看剧、切到别的应用）再回来被浏览器重新加载时，回到同一地址下上次读到的位置。
  const SCROLL_MEMORY_KEY = 'iyf:scroll:v1';
  const SCROLL_MEMORY_MAX_AGE_MS = 30 * 60 * 1000;
  let _scrollMemoryRestored = false;

  function getScrollMemoryUrl() {
    const params = new URLSearchParams(location.search);
    params.delete('show');
    return `${params.toString()}${location.hash}`;
  }

  // 禁用 Cookie 或沙箱环境里访问 sessionStorage 本身就会抛 SecurityError，不能让它中断初始化。
  function getSessionStorage() {
    try {
      return typeof window.sessionStorage === 'undefined' ? null : window.sessionStorage;
    } catch {
      return null;
    }
  }

  function bindScrollMemory() {
    const storage = getSessionStorage();
    if (!storage) return;
    const save = () => {
      try {
        storage.setItem(SCROLL_MEMORY_KEY, JSON.stringify({
          url: getScrollMemoryUrl(), savedAt: Date.now(), scrollY: Math.round(window.scrollY || 0), visible: _visibleShowCount,
        }));
      } catch {
        // 存储不可用时只是不记位置。
      }
    };
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') save();
    });
  }

  function restoreScrollMemory() {
    const storage = getSessionStorage();
    if (_scrollMemoryRestored || !storage) return;
    _scrollMemoryRestored = true;
    let memory = null;
    try {
      memory = JSON.parse(storage.getItem(SCROLL_MEMORY_KEY) || 'null');
    } catch {
      return;
    }
    const age = Date.now() - Number(memory?.savedAt);
    const scrollY = Number(memory?.scrollY);
    const visible = Number(memory?.visible);
    if (!memory || memory.url !== getScrollMemoryUrl() || !(age >= 0 && age < SCROLL_MEMORY_MAX_AGE_MS) ||
      !(scrollY > 0) || REMOTE_TAB_LABELS[activeTabName]) return;
    // 用户已经开始滚动时不打断。
    if ((window.scrollY || 0) > 0) return;
    if (Number.isInteger(visible) && visible > _visibleShowCount) {
      _visibleShowCount = Math.min(visible, _filteredShows.length);
      renderVisibleShows();
      updateResultSummary(_filteredShows.length, _visibleShowCount);
    }
    window.scrollTo?.({ top: scrollY, behavior: 'auto' });
  }

  // ── 详情层 ──────────────────────────────────────
  function findShowById(id) {
    if (typeof id !== 'string' || !id) return null;
    const hotShows = allData?.koreanHot?.shows || [];
    const shows = activeTabName === 'hot' ? [...hotShows, ...getAllRecommendationShows()] : getAllRecommendationShows();
    return shows.find(show => show.id === id || getDetailId(show) === id) ||
      shows.find(show => Array.isArray(show.legacyIds) && show.legacyIds.includes(id)) || null;
  }

  function getDetailDialog() {
    const dialog = document.getElementById('detailDialog');
    return dialog && typeof dialog.showModal === 'function' ? dialog : null;
  }

  // 详情层里接着看相似推荐时每一步各留一条记录：返回回到上一部，关闭则一次退出全部。
  function getDetailDepth() {
    return history.state?.iyfDetail === true ? Math.max(1, toFiniteNumber(history.state.depth, 1)) : 0;
  }

  function setDetailUrl(id, { push = false, nested = false, picked = false } = {}) {
    const url = new URL(typeof location.href === 'string' && location.href ? location.href : `http://localhost/${location.hash || ''}`);
    if (id) url.searchParams.set('show', id);
    else url.searchParams.delete('show');
    const target = `${url.pathname}${url.search}${url.hash}`;
    if (push && typeof history.pushState === 'function') {
      // 只有从已打开的详情里继续点开才累加；列表所在的记录可能还留着旧的详情标记。
      history.pushState({ iyfDetail: true, depth: (nested ? getDetailDepth() : 0) + 1, ...(picked && { picked }) }, '', target);
    } else {
      history.replaceState(id ? history.state ?? null : null, '', target);
    }
  }

  function detailRevisionFor(show) {
    return Number.isSafeInteger(show?.detailIndex) ? allData?.detailRevision || '' : '';
  }

  function detailsForRevision(revision) {
    if (_cachedDetails?.detailRevision === revision) return _cachedDetails;
    try {
      const cached = JSON.parse(localStorage.getItem(DETAILS_CACHE_KEY));
      const sanitized = sanitizeDetailDataset(cached, revision);
      if (sanitized) return (_cachedDetails = sanitized.data);
    } catch {
      // A disabled storage area must not block the online detail request.
    }
    return null;
  }

  function loadDetails(revision, index) {
    const cached = detailsForRevision(revision);
    // A row dropped as malformed is cached as null; only a usable row may skip the request.
    if (cached?.details[index]) return Promise.resolve(cached);
    if (_detailsInFlight.has(revision)) return _detailsInFlight.get(revision);
    const request = fetchJSONWithTimeout(DETAILS_URL, { cache: 'no-cache' }, DATA_REQUEST_TIMEOUT_MS)
      .then(rawData => {
        if (rawData?.detailRevision !== revision && sanitizeDetailDataset(rawData, rawData?.detailRevision)) {
          const error = new Error('Details do not match the list revision');
          error.code = 'detail-revision-mismatch';
          throw error;
        }
        const sanitized = sanitizeDetailDataset(rawData, revision);
        if (!sanitized) throw new Error('Incomplete or invalid details');
        reportDroppedRows(sanitized.dropped, '节目简介');
        const data = sanitized.data;
        // An old request finishing after the cold list changed must not replace its cache.
        if (allData?.detailRevision === revision) {
          _cachedDetails = data;
          try { localStorage.setItem(DETAILS_CACHE_KEY, JSON.stringify(data)); } catch {}
        }
        return data;
      }).finally(() => _detailsInFlight.delete(revision));
    _detailsInFlight.set(revision, request);
    return request;
  }

  async function hydrateDetail(show, revision, token) {
    try {
      const data = await loadDetails(revision, show.detailIndex);
      if (token !== _detailRequestToken || detailRevisionFor(_detailShow) !== revision) return;
      const dialog = getDetailDialog();
      const pane = dialog?.querySelector?.('[data-detail-prose]');
      const prose = data.details[show.detailIndex];
      if (!prose) throw new Error('Incomplete details');
      if (dialog?.open && pane) pane.innerHTML = renderDetailProse(prose);
    } catch (error) {
      if (token !== _detailRequestToken || detailRevisionFor(_detailShow) !== revision) return;
      const dialog = getDetailDialog();
      const pane = dialog?.querySelector?.('[data-detail-prose]');
      if (dialog?.open && pane) {
        const refresh = error?.code === 'detail-revision-mismatch' ? ' data-detail-refresh-list' : '';
        pane.innerHTML = `<p class="detail-desc" role="status">简介暂未加载。演员和播放入口仍可查看。</p><button class="detail-share" type="button" data-detail-retry${refresh}>重试简介</button>`;
      }
    }
  }

  async function retryDetail(refreshList) {
    const revision = _openDetailRevision;
    const token = ++_detailRequestToken;
    if (refreshList) await loadData({ retainCurrent: true });
    // A changed revision already reopened this exact show via the URL. Don't
    // replay the stale click if the user navigated during the list refresh.
    if (token === _detailRequestToken && _detailShow && _openDetailRevision === revision) {
      await hydrateDetail(_detailShow, revision, token);
    }
  }

  // 打开时留一条历史记录，手机上的返回手势关闭详情层而不是离开页面。
  function openDetail(show, { push = true, picked = false } = {}) {
    const dialog = getDetailDialog();
    const content = document.getElementById('detailContent');
    if (!dialog || !content || !show) return false;
    // 搜索防抖还没写进地址时先写入，否则关闭详情层回到的历史记录里没有搜索词。
    const wasOpen = dialog.open;
    if (push && !wasOpen) syncUrlState();
    // 从分享链接直接打开的详情没有上一页：先补一条列表记录，返回才会回到这部而不是离开网站。
    if (push && wasOpen && !picked && !getDetailDepth() && _detailShow) {
      const openedId = getDetailId(_detailShow);
      setDetailUrl('');
      setDetailUrl(openedId, { push: true });
    }
    _detailShow = show;
    _detailPicked = picked;
    const revision = detailRevisionFor(show);
    _openDetailRevision = revision;
    const token = ++_detailRequestToken;
    const prose = revision ? detailsForRevision(revision)?.details[show.detailIndex] : show;
    content.innerHTML = renderDetail(show, undefined, undefined, prose, Boolean(revision && !prose));
    if (!dialog.open) dialog.showModal();
    if (revision && !prose) void hydrateDetail(show, revision, token);
    const body = content.querySelector?.('.detail-body');
    if (body) body.scrollTop = 0;
    // 内容整个换掉后，原来的焦点已不在；放回关闭按钮，读屏从新节目开头读。连续“换一部”时焦点留在该按钮上。
    if (wasOpen && (push || !dialog.contains?.(document.activeElement))) {
      dialog.querySelector?.(picked && push ? '[data-detail-repick]' : '[data-detail-close]')?.focus?.({ preventScroll: true });
    }
    if (push) {
      // “换一部”只替换当前记录，返回一次就回到列表。
      setDetailUrl(getDetailId(show), { push: !wasOpen || !picked, nested: wasOpen, picked });
      const notice = document.getElementById('detailNotice');
      if (notice) notice.hidden = true;
    }
    return true;
  }

  // 地址变化（返回/前进、打开分享链接）决定详情层的开合。
  function syncDetailFromUrl(state = readUrlState(), { settled = false } = {}) {
    const dialog = getDetailDialog();
    if (!dialog) return;
    const show = findShowById(state.show);
    const missing = Boolean(allData && state.show && !show);
    if (missing) {
      const notice = document.getElementById('detailNotice');
      if (notice) {
        notice.hidden = false;
        notice.textContent = '这个分享链接对应的节目暂不可用，可在下方搜索。';
      }
    } else {
      hideDetailNotice();
    }
    // 最新数据里仍找不到时撤掉地址里的 show=，提示留到下一次切换标签或筛选；
    // 本地缓存可能落后于网络数据，只在数据加载结束后才撤。
    if (missing && settled) setDetailUrl('');
    if (show) {
      if (dialog.open && _detailShow && _openDetailRevision === detailRevisionFor(show) && JSON.stringify(_detailShow) === JSON.stringify(show)) {
        _detailShow = show;
        return;
      }
      if (_detailShow !== show || _openDetailRevision !== detailRevisionFor(show) || !dialog.open) {
        const body = dialog.querySelector?.('.detail-body');
        const sameShow = _detailShow && getDetailId(_detailShow) === getDetailId(show);
        const scroll = sameShow ? body?.scrollTop : undefined;
        const focused = document.activeElement;
        const controlSelector = '.card-mark, [data-want-move], [data-detail-close], [data-detail-share], a[href]';
        const restoreFocus = sameShow && dialog.contains?.(focused) && focused?.matches?.(controlSelector);
        openDetail(show, { push: false, picked: history.state?.picked === true });
        const refreshed = dialog.querySelector?.('.detail-body');
        if (restoreFocus) {
          const controls = [...dialog.querySelectorAll(controlSelector)];
          const match = controls.find(control => control.tagName === focused.tagName &&
            (focused.tagName === 'A' ? control.href === focused.href : control.className === focused.className &&
              control.dataset.mark === focused.dataset.mark && control.dataset.wantMove === focused.dataset.wantMove));
          (match || dialog.querySelector('[data-detail-close]'))?.focus({ preventScroll: true });
        }
        if (refreshed && scroll != null) refreshed.scrollTop = scroll;
      }
    } else if (_detailShow || dialog.open) {
      _detailShow = null;
      if (dialog.open) dialog.close();
    }
  }

  function getDetailShareUrl(show) {
    const url = new URL(typeof location.href === 'string' && location.href ? location.href : 'http://localhost/');
    url.search = '';
    url.searchParams.set('show', getDetailId(show));
    url.hash = show.id.startsWith('hot:') ? 'hot' : show.mediaType === '综艺' ? 'variety' : 'korean';
    return url.href;
  }

  async function shareDetail(button) {
    if (!_detailShow) return;
    const url = getDetailShareUrl(_detailShow);
    const title = `${_detailShow.title} · 剧荒救星`;
    let label = '已复制链接';
    // 手机上直接调出系统分享面板，少一步“去微信里粘贴”；面板打不开时照旧复制链接。
    // 微信内置浏览器的系统分享不可靠，仍用复制。
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' &&
        !/MicroMessenger/iu.test(navigator.userAgent || '') && window.matchMedia?.('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        // 用户取消，或面板已经打开时又点了一次。
        if (['AbortError', 'InvalidStateError'].includes(error?.name)) return;
      }
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
      else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title, url });
        label = '分享';
      } else throw new Error('unsupported');
    } catch (error) {
      // 用户取消系统分享面板不算失败；其余情况给出可手动复制的链接。
      if (error?.name === 'AbortError') return;
      window.prompt?.('复制这个链接分享：', url);
      label = '分享';
    }
    button.textContent = label;
  }

  function bindDetail() {
    const dialog = getDetailDialog();
    if (!dialog) return;
    dialog.addEventListener('click', event => {
      const target = event?.target;
      // 点击面板以外的遮罩关闭。
      if (target === dialog || target?.closest?.('[data-detail-close]')) {
        dialog.close();
        return;
      }
      const retryButton = target?.closest?.('[data-detail-retry]');
      if (retryButton && _detailShow && _openDetailRevision) {
        const pane = dialog.querySelector('[data-detail-prose]');
        if (pane) {
          dialog.querySelector('[data-detail-close]')?.focus({ preventScroll: true });
          pane.innerHTML = '<p class="detail-desc" role="status">正在加载简介…</p>';
        }
        void retryDetail(retryButton.hasAttribute('data-detail-refresh-list'));
        return;
      }
      const markButton = target?.closest?.('.card-mark');
      if (markButton) {
        toggleCardMark(markButton);
        return;
      }
      const moveButton = target?.closest?.('[data-want-move]');
      if (moveButton) {
        if (moveButton.getAttribute('aria-disabled') !== 'true' && _detailShow) moveWantInDetail(getMarkKey(_detailShow), moveButton.dataset.wantMove);
        return;
      }
      const plainClick = !(event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
      const similar = target?.closest?.('[data-detail-similar]');
      if (similar) {
        const show = plainClick && findShowById(similar.dataset.detailSimilar);
        if (show && openDetail(show)) event.preventDefault?.();
        return;
      }
      const explore = target?.closest?.('[data-detail-explore]');
      if (explore) {
        if (!plainClick) return;
        event.preventDefault?.();
        const target = new URL(explore.getAttribute('href'), location.href);
        // 沿用那个分类里已选的排序。
        const targetTab = target.hash.slice(1);
        const sort = targetTab === activeTabName ? document.getElementById('sortBy')?.value : _tabSortPreferences.get(targetTab);
        if (sort && sort !== 'recommend') target.searchParams.set('sort', sort);
        history.pushState(null, '', `${target.pathname}${target.search}${target.hash}`);
        handleUrlStateChange();
        document.getElementById('mainContent')?.scrollIntoView?.({ block: 'start' });
        document.getElementById(`tab-${activeTabName}`)?.focus({ preventScroll: true });
        return;
      }
      if (target?.closest?.('[data-detail-repick]')) {
        pickShow();
        return;
      }
      const shareButton = target?.closest?.('[data-detail-share]');
      if (shareButton) shareDetail(shareButton);
    });
    // 安卓新版 Chrome 的返回键对弹层发的是关闭请求，不是历史后退；看过几部相似推荐时先退回上一部。
    dialog.addEventListener('cancel', event => {
      // 浏览器不允许拦截时（连按两次返回）让它直接关闭，不能再叠加一次后退。
      if (event.cancelable === false || event.target !== dialog || getDetailDepth() < 2 || !window.matchMedia?.('(pointer: coarse)').matches) return;
      event.preventDefault();
      history.back();
    });
    // 关闭按钮、遮罩和 Esc 都走这里：撤掉地址里的 show=，焦点交还给这个节目的卡片。
    dialog.addEventListener('close', () => {
      if (!_detailShow) return;
      const closedShow = _detailShow;
      _detailShow = null;
      const depth = getDetailDepth();
      // 浏览器只能还给打开前的焦点：从分享链接、前进打开，或原卡片已被移出列表时，
      // 关闭瞬间焦点仍在已隐藏的 ✕ 上（或落到 body）。此时改给对应卡片，没有卡片就给当前标签。
      const focused = document.activeElement;
      if (!focused || focused === document.body || dialog.contains?.(focused) || focused.isConnected === false) {
        const card = findCardLink(closedShow);
        (card || document.getElementById(`tab-${activeTabName}`))?.focus({ preventScroll: !card });
      }
      if (depth > 1 && typeof history.go === 'function') history.go(-depth);
      else if (depth && typeof history.back === 'function') history.back();
      else setDetailUrl('');
    });
    dialog.addEventListener('error', event => replaceBrokenPoster(event?.target), true);
  }

  function findCardLink(show) {
    for (const link of document.getElementById('showGrid')?.querySelectorAll?.('.card-open') || []) {
      if (link.dataset?.showId === show.id) return link;
    }
    return null;
  }

  function getAllRecommendationShows() {
    return [...(allData?.koreanDramas || []), ...(allData?.chineseVariety || []),
      ...(allData?.koreanHot?.shows || []).filter(show => show.id.startsWith('hot:'))];
  }

  // ── 快捷筛选标签 ──────────────────────────────────────
  function getQuickGenres() {
    if (activeTabName === 'tvmaze' || !currentShows.length) return _genreFilter && activeTabName !== 'tvmaze' ? [_genreFilter] : [];
    const counts = new Map();
    for (const show of currentShows) {
      for (const genre of new Set(getShowGenres(show))) counts.set(genre, (counts.get(genre) || 0) + 1);
    }
    const genres = [...counts].filter(([, count]) => count >= QUICK_GENRE_MIN_COUNT && count <= currentShows.length * QUICK_GENRE_MAX_SHARE)
      .sort((a, b) => b[1] - a[1]).slice(0, QUICK_GENRE_LIMIT).map(([genre]) => genre);
    // 已选类型即使不在当前分类的常见类型里也要显示，才能取消。
    if (_genreFilter && !genres.includes(_genreFilter)) genres.unshift(_genreFilter);
    return genres;
  }

  function updateQuickFilters(state = readFilterState()) {
    const container = document.getElementById('quickFilters');
    if (!container) return;
    const isSchedule = activeTabName === 'tvmaze';
    const chip = (name, label, pressed, extra = '') =>
      `<button class="chip" type="button" data-chip="${name}"${extra} aria-pressed="${pressed}">${escapeHtml(label)}</button>`;
    const chips = [];
    // 没有对应开关的生效条件（搜索词、已完结、7/9 分门槛）排在最前，点一下单独移除。
    const removable = (name, label) =>
      `<button class="chip chip-remove" type="button" data-chip="${name}">${escapeHtml(label)}<span aria-hidden="true"> ×</span><span class="sr-only">，点击移除</span></button>`;
    if (state.query) chips.push(removable('clearQuery', `搜索“${state.query}”`));
    if (state.status === 'complete') chips.push(removable('clearStatus', '已完结'));
    if (state.score !== '0' && state.score !== '8') chips.push(removable('clearScore', `${state.score} 分以上`));
    if (!isSchedule) chips.push(chip('playable', '可播放', state.playable));
    chips.push(chip('ongoing', '连载中', state.status === 'ongoing'));
    if (!isSchedule) {
      chips.push(chip('score8', '8 分以上', state.score === '8'));
      if (activeTabName !== 'mine' && (state.hideSeen || Object.keys(_marks.seen).length)) chips.push(chip('hideSeen', '隐藏看过', state.hideSeen));
      for (const genre of getQuickGenres()) chips.push(chip('genre', genre, state.genre === genre, ` data-genre="${escapeHtml(genre)}"`));
    }
    const html = chips.join('');
    if (container.innerHTML === html) return;
    // 重写标签会丢失焦点；按标签身份恢复，键盘用户可以连续切换。
    const focused = container.contains?.(document.activeElement) ? document.activeElement : null;
    const focusedChip = focused?.dataset?.chip;
    const focusedGenre = focused?.dataset?.genre;
    container.innerHTML = html;
    if (focusedChip) {
      const sameChip = [...(container.querySelectorAll?.('.chip') || [])]
        .find(button => button.dataset?.chip === focusedChip && button.dataset?.genre === focusedGenre);
      // 被移除的条件标签消失后，焦点交给搜索框。
      (sameChip || document.getElementById('searchInput'))?.focus({ preventScroll: true });
    }
  }

  function bindQuickFilters() {
    document.getElementById('quickFilters')?.addEventListener('click', event => {
      const button = event?.target?.closest?.('.chip');
      if (!button) return;
      const status = document.getElementById('filterStatus');
      const score = document.getElementById('filterScore');
      const playable = document.getElementById('filterPlayable');
      switch (button.dataset?.chip) {
        case 'playable':
          if (playable) playable.checked = !playable.checked;
          break;
        case 'ongoing':
          if (status) status.value = status.value === 'ongoing' ? 'all' : 'ongoing';
          _scheduleHiddenStatus = '';
          break;
        case 'score8':
          if (score) score.value = score.value === '8' ? '0' : '8';
          break;
        case 'hideSeen':
          _marks = loadMarks(_marks);
          _marks.hideSeen = !_marks.hideSeen;
          saveHideSeen();
          break;
        case 'clearQuery': {
          const search = document.getElementById('searchInput');
          if (search) search.value = '';
          break;
        }
        case 'clearStatus':
          if (status) status.value = 'all';
          _scheduleHiddenStatus = '';
          break;
        case 'clearScore':
          if (score) score.value = '0';
          break;
        case 'genre': {
          const genre = normalizeGenre(button.dataset.genre);
          _genreFilter = _genreFilter === genre ? '' : genre;
          break;
        }
        default:
          return;
      }
      syncUrlState();
      applyFilters();
    });
  }

  // ── 工具函数 ──────────────────────────────────────
  function getCurrentDataYear(shows = [...(allData?.koreanDramas || []), ...(allData?.chineseVariety || [])]) {
    const clientYear = new Date().getFullYear();
    // lastUpdated 只表示播放源的健康快照；资料来源可能在跨年后已经收录了新节目。
    // 每种分类独立寻找不超过本年的最新可用年份，未来预告不得主导年份标签。
    const latestYear = shows.reduce((latest, show) => {
      const year = toFiniteNumber(show?.year);
      return Number.isInteger(year) && year >= 1900 && year <= clientYear ? Math.max(latest, year) : latest;
    }, 0);
    return latestYear || clientYear;
  }

  function getValidTime(value) {
    const year = toFiniteNumber(value, NaN);
    if (Number.isInteger(year) && year >= 1900 && year <= 2200) return Date.UTC(year, 0, 1);
    const time = new Date(value || 0).getTime();
    return Number.isNaN(time) ? 0 : time;
  }

  function getNewestSortTime(show) {
    const joined = activeTabName === 'new' && (show?.firstSeenAt || show?.scrapedAt);
    if (joined) return getValidTime(joined);
    const sourceTimes = [show?.firstPublishTime, show?.publishTime]
      .filter(value => typeof value === 'string' && /\d{4}-\d{2}/u.test(value) &&
        !/^\d{4}-01-01(?:[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)?)?$/u.test(value.trim()))
      .map(value => Date.parse(value));
    const releaseTimes = [...sourceTimes, Date.parse(show?.broadcast?.premiereDate)].filter(Number.isFinite);
    return releaseTimes.length ? Math.min(...releaseTimes) : getValidTime(show?.airDate || show?.year);
  }

  function sortRecommendations(shows, key, preferPlayable = true) {
    // 日期只需为每个节目解析一次，播放链接只在主键相同时需要。
    const playable = item => (item.playable ??= isShowPlayable(item.show));
    return shows.map(show => ({ show, value: key(show) }))
      .sort((a, b) => b.value - a.value || (preferPlayable ? playable(b) - playable(a) : 0))
      .map(item => item.show);
  }

  function toFiniteNumber(value, fallback = 0) {
    if (typeof value !== 'number' && typeof value !== 'string') return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function toText(value) {
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  }

  function toSearchText(value) {
    if (Array.isArray(value)) return value.map(toSearchText).join(' ');
    return toText(value);
  }

  function normalizeSearchText(value) {
    return toSearchText(value).normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, '');
  }

  // “金宣虎 爱情”按空格拆成几个词，每个词都要命中；整串连写的查询仍按原样匹配。
  function getSearchTerms(value) {
    return [...new Set(toSearchText(value).split(/\s+/u).map(normalizeSearchText).filter(Boolean))].slice(0, 6);
  }

  // 越小越相关：片名完全一致 0、片名开头 1、片名包含 2、其他字段 3、几个词分别命中 4；没命中为 Infinity。
  function getSearchTier(show, query, terms) {
    const titles = [show.title, show.name, ...(Array.isArray(show.titleAliases) ? show.titleAliases : [])]
      .map(normalizeSearchText).filter(Boolean);
    if (titles.includes(query)) return 0;
    if (titles.some(title => title.startsWith(query))) return 1;
    if (titles.some(title => title.includes(query))) return 2;
    const fields = normalizedShowSearchFields(show);
    if (query && fields.some(value => value.includes(query))) return 3;
    return terms.length > 1 && terms.every(term => fields.some(value => value.includes(term))) ? 4 : Infinity;
  }

  function normalizedShowSearchFields(show) {
    let fields = _searchFields.get(show);
    if (!fields) {
      fields = [show.title, show.name, show.actor, show.contentType, show.network?.name ?? show.network,
        ...(Array.isArray(show.titleAliases) ? show.titleAliases : []), show.genres].map(normalizeSearchText).filter(Boolean);
      _searchFields.set(show, fields);
    }
    return fields;
  }

  function getShowNumber(show, kind) {
    if (kind === 'popular') return getObservedPlayCount(show).count;
    // 爱壹帆未评分（0）的新剧回退到 TMDB 评分，筛选、排序和统计口径一致。
    const candidates = kind === 'recommend'
      ? [show?.recommendScore, show?.rating?.average]
      : [toFiniteNumber(show?.score) > 0 ? show.score : null, show?.tmdbRating, show?.rating?.average, show?.score];
    for (const value of candidates) {
      const number = toFiniteNumber(value, NaN);
      if (Number.isFinite(number)) return number;
    }
    return 0;
  }

  function normalizeAIScore(value) {
    if (value == null || value === '') return NaN;
    const score = toFiniteNumber(value, NaN);
    return Number.isFinite(score) && score >= 0 && score <= 100 ? score : NaN;
  }

  function getRecommendationWidth(show) {
    const score = Math.max(0, getShowNumber(show, 'recommend'));
    const maximum = Math.max(_recommendationMaximum, score);
    return Math.round(Math.max(0, Math.min(100, score / maximum * 100)));
  }

  function isDetailRow(row) {
    return row !== null && typeof row === 'object' && !Array.isArray(row) &&
      Object.keys(row).length > 0 && Object.keys(row).every(field =>
        DETAIL_FIELDS.includes(field) && (row[field] == null || typeof row[field] === 'string'));
  }

  // 简介文件按下标对应列表；坏行置为 null，只让那一个节目的简介显示“暂未加载”，不拖垮其他节目。
  function sanitizeDetailDataset(value, revision) {
    if (typeof revision !== 'string' || !DETAIL_REVISION.test(revision) ||
      value?.detailRevision !== revision || !Array.isArray(value.details) || value.details.length > 2024) return null;
    let dropped = 0;
    const details = value.details.map(row => {
      if (row === null || isDetailRow(row)) return row;
      dropped++;
      return null;
    });
    return { data: dropped ? { ...value, details } : value, dropped };
  }

  // 构建与部署检查使用的严格契约：任何一行不合格都算失败。
  function isDetailDataset(value, revision) {
    return Array.isArray(value?.details) && value.details.every(isDetailRow) &&
      sanitizeDetailDataset(value, revision)?.dropped === 0;
  }

  function createShowRowValidator(value) {
    const isRecord = item => item !== null && typeof item === 'object' && !Array.isArray(item);
    const optionalNumber = item => item == null || (typeof item === 'number' && Number.isFinite(item));
    const optionalText = item => item == null || typeof item === 'string';
    const identity = (item, limit) => typeof item === 'string' && item.length <= limit && !!item.trim() && !/[\uD800-\uDFFF]/u.test(item);
    const date = item => typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(item) &&
      Number.isFinite(Date.parse(item)) && new Date(item).toISOString().slice(0, 10) === item;
    const episode = item => item == null || Number.isInteger(item) && item > 0 && item <= 999;
    const verifiedUrl = item => typeof item === 'string' && item.startsWith('https://') && !!safeExternalUrl(item);
    const broadcast = item => item == null || (isRecord(item) && ['airing', 'ended', 'upcoming', 'unknown'].includes(item.status) &&
      date(item.checkedOn) && (item.premiereDate == null || date(item.premiereDate)) && verifiedUrl(item.sourceUrl) &&
      episode(item.airedEpisodes) && episode(item.totalEpisodes) && !(item.airedEpisodes > item.totalEpisodes));
    const numericFields = ['year', 'score', 'tmdbRating', 'playCount', 'recommendScore', 'aiScore', 'currentEpisode', 'totalEpisodes'];
    const booleanFields = ['isComplete', 'isSerial', 'isStalled', 'isClassic', 'isNew', 'tmdbCoverPending'];
    const textFields = [
      'mediaType', 'regional', 'lang', 'aiReason', 'contentType', 'actor', 'description', 'descriptionSource',
      'coverImg', 'publishTime', 'firstPublishTime', 'airDate', 'firstSeenAt', 'scrapedAt', 'lastLiveAt', 'updateMsg', 'updateStatus', 'primaryUrl',
      'primaryUrlSource', 'yfspUrl', 'tmdbUrl', 'doubanUrl', 'wikipediaUrl', 'imdbUrl',
    ];
    // 网络和本地缓存共用渲染契约；可选字段允许缺省/null，结构值不能进入隐式数值或字符串转换。
    return {
      isRecord, optionalNumber, optionalText, date, verifiedUrl,
      show: show =>
        isRecord(show) && identity(show.id, 200) &&
        (show.detailIndex == null || (Boolean(value.detailRevision) && Number.isSafeInteger(show.detailIndex) && show.detailIndex >= 0 && show.detailIndex < 2024)) &&
        (!value.detailRevision || DETAIL_FIELDS.every(field => !Object.prototype.hasOwnProperty.call(show, field))) &&
        typeof show.title === 'string' && !!show.title.trim() && show.title.length <= 200 &&
        (show.coverQuality == null || ['hd', 'low', 'unknown', 'fallback'].includes(show.coverQuality)) &&
        numericFields.every(field => optionalNumber(show[field])) &&
        booleanFields.every(field => show[field] == null || typeof show[field] === 'boolean') &&
        textFields.every(field => optionalText(show[field])) &&
        ['publicId', 'seedId'].every(field => show[field] == null || identity(show[field], 200)) &&
        ['legacyIds', 'legacyMarkKeys'].every(field => show[field] == null ||
          (Array.isArray(show[field]) && show[field].length <= 32 &&
            show[field].every(key => identity(key, 220)))) &&
        broadcast(show.broadcast) &&
        (show.hotEvidence == null || (Array.isArray(show.hotEvidence) && show.hotEvidence.every(item =>
          isRecord(item) && typeof item.source === 'string' && item.source.length <= 40 &&
          Number.isInteger(item.rank) && item.rank >= 1 && item.rank <= 10 && verifiedUrl(item.url)))) &&
        (show.recentPlays == null || (isRecord(show.recentPlays) && Number.isSafeInteger(show.recentPlays.count) && show.recentPlays.count >= 0 &&
          typeof show.recentPlays.from === 'string' && typeof show.recentPlays.to === 'string' &&
          Number.isFinite(Date.parse(show.recentPlays.from)) && Date.parse(show.recentPlays.to) >= Date.parse(show.recentPlays.from))) &&
        (show.titleAliases == null || (Array.isArray(show.titleAliases) && show.titleAliases.every(alias => typeof alias === 'string'))) &&
        (show.rating == null || (isRecord(show.rating) && optionalNumber(show.rating.average))),
    };
  }

  // 页面加载用的宽松版本：整体结构不对才算失败；单个节目字段异常时只跳过那一条，
  // 其余节目照常显示。返回 { data, dropped }，dropped 为跳过的条数；结构无效返回 null。
  function sanitizeShowDataset(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const check = createShowRowValidator(value);
    if (typeof value.lastUpdated !== 'string' || !Number.isFinite(Date.parse(value.lastUpdated)) ||
      !Array.isArray(value.koreanDramas) || !Array.isArray(value.chineseVariety) ||
      value.koreanDramas.length > 1000 || value.chineseVariety.length > 1000 ||
      ![value.generatedAt, value.sourceStatus].every(check.optionalText) ||
      (value.detailRevision != null && (typeof value.detailRevision !== 'string' || !DETAIL_REVISION.test(value.detailRevision)))) return null;
    let dropped = 0;
    const keep = rows => {
      const valid = rows.filter(check.show);
      dropped += rows.length - valid.length;
      return valid.length === rows.length ? rows : valid;
    };
    const koreanDramas = keep(value.koreanDramas);
    const chineseVariety = keep(value.chineseVariety);
    // 推荐列表原本有内容却一条都不剩，说明是整体损坏，交给网络/缓存恢复路径处理。
    if (!koreanDramas.length && !chineseVariety.length && (value.koreanDramas.length || value.chineseVariety.length)) return null;
    let stats = value.stats;
    if (stats != null && (!check.isRecord(stats) || ![stats.koreanDramas, stats.chineseVariety].every(check.optionalNumber))) {
      stats = undefined;
      dropped++;
    }
    let hot = value.koreanHot;
    if (hot != null) {
      if (!check.isRecord(hot) || !check.date(hot.weekStart) || !check.date(hot.weekEnd) ||
        Date.parse(hot.weekEnd) - Date.parse(hot.weekStart) !== 6 * DAY_MS || !Array.isArray(hot.shows) || hot.shows.length > 24) {
        hot = undefined;
        dropped++;
      } else {
        const rows = hot.shows.filter(show => check.show(show) &&
          Array.isArray(show.hotEvidence) && show.hotEvidence.length >= 1 && show.hotEvidence.length <= 4);
        dropped += hot.shows.length - rows.length;
        if (!rows.length) hot = undefined;
        else if (rows.length !== hot.shows.length) hot = { ...hot, shows: rows };
      }
    }
    if (!dropped) return { data: value, dropped: 0 };
    const data = { ...value, koreanDramas, chineseVariety };
    if (stats === undefined) delete data.stats;
    if (hot === undefined) delete data.koreanHot;
    else data.koreanHot = hot;
    return { data, dropped };
  }

  // 构建与部署检查使用的严格契约：任何一条不合格都算失败。
  function isShowDataset(value) {
    const result = sanitizeShowDataset(value);
    return result?.dropped === 0 && result.data.koreanDramas.length > 0 && result.data.chineseVariety.length > 0;
  }

  function reportDroppedRows(dropped, label) {
    if (dropped > 0 && typeof console !== 'undefined') console.warn(`${label}：已跳过 ${dropped} 条格式异常的数据`);
  }

  function updateSourceInfo(label, value) {
    const element = document.getElementById('updateInfo');
    if (!element) return;
    if (!value) {
      element.textContent = `${label} · 时间未知`;
      return;
    }
    const time = new Date(value);
    element.textContent = Number.isNaN(time.getTime())
      ? `${label} · 时间未知`
      : `${label}: ${time.toLocaleDateString('zh-CN')}`;
  }

  // 文本与属性上下文均安全：textContent→innerHTML 不会转义引号,
  // 而本文件所有输出都插入到双引号属性内(src/href/alt),故需显式转义引号。
  const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function escapeHtml(str) {
    return toText(str).replace(/[&<>"']/g, c => HTML_ESCAPES[c]);
  }

  function safeExternalUrl(value, allowedHosts = null) {
    const url = typeof value === 'string' ? value.trim() : '';
    // 拒绝协议注入、属性逃逸、控制字符和含凭据 URL。
    if (!url || /["<>\u0000-\u001F\u007F]/u.test(url)) return '';
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) return '';
      if (allowedHosts && !allowedHosts.has(parsed.hostname.toLowerCase())) return '';
      // 单引号是合法 URL 路径字符；规范编码后再由渲染层转义属性。
      return parsed.href.replace(/'/g, '%27');
    } catch {
      return '';
    }
  }

  function renderPoster(value, title, index, fallbackIcon, sizes = POSTER_SIZES_FULL) {
    const source = safeExternalUrl(value);
    // 片名在卡片标题里已有可访问文本，占位里的重复文字对读屏隐藏。
    if (!source) return `<div class="placeholder"><span aria-hidden="true">${fallbackIcon}</span><span class="placeholder-title" aria-hidden="true">${escapeHtml(title)}</span></div>`;

    const firstViewport = index < 2;
    let responsive = '';
    try {
      const parsed = new URL(source);
      if (parsed.hostname === 'image.tmdb.org' && /\/t\/p\/(?:original|w\d+)\//u.test(parsed.pathname)) {
        const path185 = parsed.pathname.replace(/\/t\/p\/(?:original|w\d+)\//u, '/t/p/w185/');
        const path342 = parsed.pathname.replace(/\/t\/p\/(?:original|w\d+)\//u, '/t/p/w342/');
        const path500 = parsed.pathname.replace(/\/t\/p\/(?:original|w\d+)\//u, '/t/p/w500/');
        const path780 = parsed.pathname.replace(/\/t\/p\/(?:original|w\d+)\//u, '/t/p/w780/');
        const url185 = `${parsed.origin}${path185}${parsed.search}`;
        const url342 = `${parsed.origin}${path342}${parsed.search}`;
        const url500 = `${parsed.origin}${path500}${parsed.search}`;
        const url780 = `${parsed.origin}${path780}${parsed.search}`;
        // 使用宽度描述符后 src 不参与候选。宽屏网格为 minmax(220px, 1fr)、18px 间距、左右各 20px 留白、
        // 容器最宽 1240px：769–973px 三列，974–1211px 四列，更宽时五列（每列约 220–226px）。
        responsive = ` srcset="${escapeHtml(url185)} 185w, ${escapeHtml(url342)} 342w, ${escapeHtml(url500)} 500w, ${escapeHtml(url780)} 780w" sizes="${sizes}"`;
      }
    } catch {}

    return `<img src="${escapeHtml(source)}"${responsive} alt="" loading="${firstViewport ? 'eager' : 'lazy'}"${firstViewport ? ' fetchpriority="high"' : ''} decoding="async" data-fallback-icon="${fallbackIcon}" data-fallback-title="${escapeHtml(title)}">`;
  }

  function cancelPendingTabRequest() {
    _tabRequestVersion++;
    _isTabLoading = false;
    _tabLoadError = null;
    if (_tabAbortController) {
      clearTimeout(_tabRequestTimeouts.get(_tabAbortController));
      _tabAbortController.abort();
    }
    _tabAbortController = null;
    return _tabRequestVersion;
  }

  function startRemoteTabRequest(requestVersion, preserveReading) {
    if (requestVersion !== _tabRequestVersion) return null;
    const controller = new AbortController();
    _tabRequestTimeouts.set(controller, setTimeout(() => controller.abort(), REMOTE_REQUEST_TIMEOUT_MS));
    _tabAbortController = controller;
    if (preserveReading) return controller;
    _isTabLoading = true;
    currentShows = [];
    _filteredShows = [];
    _visibleShowCount = INITIAL_RENDER_COUNT;
    resetStats();

    renderSkeletons(4, '正在加载时间表...');
    const summary = document.getElementById('resultSummary');
    if (summary) summary.textContent = '正在加载时间表…';
    clearEmptyState();
    return controller;
  }

  function isActiveTabRequest(tab, requestVersion, controller) {
    return activeTabName === tab &&
      requestVersion === _tabRequestVersion &&
      controller === _tabAbortController;
  }

  function completeRemoteTab(tab, requestVersion, controller, shows, preserveReading) {
    if (!isActiveTabRequest(tab, requestVersion, controller)) return false;
    const readingState = preserveReading ? captureReadingState() : null;
    _isTabLoading = false;
    currentShows = Array.isArray(shows) ? shows : [];
    applyFilters(!preserveReading, { preserveVisibleCount: preserveReading });
    if (readingState) restoreReadingState(readingState);
    return true;
  }

  function showRemoteTabStaleFallback(tab, requestVersion, controller, preserveReading) {
    if (!Array.isArray(_tvmazeCache) || !completeRemoteTab(tab, requestVersion, controller, _tvmazeCache, preserveReading)) return false;
    updateSourceInfo(`${REMOTE_TAB_LABELS[tab]}（缓存可能已过期）`, new Date(_tvmazeCachedAt).toISOString());
    return true;
  }

  function showRemoteTabError(tab, requestVersion, controller, message) {
    if (!isActiveTabRequest(tab, requestVersion, controller)) return;
    _isTabLoading = false;
    _tabLoadError = { tab };
    const grid = document.getElementById('showGrid');
    resetRenderedShows();
    grid.innerHTML = '';
    grid.setAttribute('aria-busy', 'false');
    document.getElementById('loading').style.display = 'none';
    currentShows = [];
    resetStats();
    const label = REMOTE_TAB_LABELS[tab] || '远程数据';
    const info = document.getElementById('updateInfo');
    if (info) info.textContent = `${label}加载失败，请重试`;
    setEmptyState(message, '重试', () => switchTab(tab));
  }

  function finishRemoteTabRequest(controller) {
    clearTimeout(_tabRequestTimeouts.get(controller));
    _tabRequestTimeouts.delete(controller);
    if (_tabAbortController === controller) _tabAbortController = null;
  }

  function debounce(fn, delay) {
    let timer;
    const debounced = function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        fn.apply(this, args);
      }, delay);
    };
    debounced.cancel = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    return debounced;
  }

  // ── 外部数据源: TVmaze 韩剧时间表 ─────────────────────────
  let _tvmazeCache = null;
  let _tvmazeCachedAt = 0;
  let _tvmazeCachePartial = false;
  let _tvmazeCacheDate = '';

  function getScheduleDateKey(timestamp = Date.now()) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TVMAZE_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(timestamp));
    const values = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function buildScheduleDateKeys(timestamp = Date.now(), days = 7) {
    const [year, month, day] = getScheduleDateKey(timestamp).split('-').map(Number);
    return Array.from({ length: days }, (_, index) =>
      new Date(Date.UTC(year, month - 1, day - index)).toISOString().slice(0, 10)
    );
  }

  function scheduleTimeInMinutes(value) {
    const match = toText(value).match(/^(\d{1,2}):(\d{2})/u);
    if (!match) return Number.POSITIVE_INFINITY;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59
      ? hours * 60 + minutes
      : Number.POSITIVE_INFINITY;
  }

  function sortTVmazeShows(shows) {
    return [...shows].sort((a, b) => {
      const dateOrder = toText(b?.airDate).localeCompare(toText(a?.airDate));
      if (dateOrder) return dateOrder;
      const timeOrder = scheduleTimeInMinutes(a?.latestEpisode?.airtime) - scheduleTimeInMinutes(b?.latestEpisode?.airtime);
      if (timeOrder) return timeOrder;
      const ratingOrder = toFiniteNumber(b?.rating?.average) - toFiniteNumber(a?.rating?.average);
      if (ratingOrder) return ratingOrder;
      return toText(a?.name).localeCompare(toText(b?.name), 'zh-CN');
    });
  }

  function isTVmazeDrama(show) {
    const type = toText(show?.type).trim().toLowerCase();
    if (type) return type === 'scripted';
    return (Array.isArray(show?.genres) ? show.genres : [])
      .some(genre => toText(genre).trim().toLowerCase() === 'drama');
  }

  function isTVmazeScheduleEntry(entry) {
    const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const isOptionalText = value => value == null || typeof value === 'string';
    const show = entry?.show;
    if (!isRecord(entry) || !isRecord(show) || !Number.isSafeInteger(show.id) || show.id <= 0 ||
      typeof show.name !== 'string' || !show.name.trim() || /[\uD800-\uDFFF]/u.test(show.name)) return false;
    if (![show.type, show.status, show.url, show.summary, entry.airtime].every(isOptionalText)) return false;
    if (show.genres != null && (!Array.isArray(show.genres) || show.genres.some(genre => typeof genre !== 'string'))) return false;
    if (show.rating != null && (!isRecord(show.rating) ||
      (show.rating.average != null && !Number.isFinite(show.rating.average)))) return false;
    for (const [metadata, fields] of [[show.network, ['name']], [show.image, ['medium', 'original']]]) {
      if (metadata != null && (!isRecord(metadata) || fields.some(field => !isOptionalText(metadata[field])))) return false;
    }
    return [entry.season, entry.number].every(value => value == null || (Number.isSafeInteger(value) && value >= 0));
  }

  function formatScheduleDate(value) {
    const match = toText(value).match(/^\d{4}-(\d{2})-(\d{2})$/u);
    return match ? `${Number(match[1])}月${Number(match[2])}日` : '';
  }

  function isScheduleCacheFresh(now = Date.now(), scheduleDate = getScheduleDateKey(now)) {
    const ttl = _tvmazeCachePartial ? REMOTE_PARTIAL_CACHE_TTL_MS : REMOTE_CACHE_TTL_MS;
    return _tvmazeCache !== null && _tvmazeCacheDate === scheduleDate && now - _tvmazeCachedAt < ttl;
  }

  function refreshExpiredSchedule() {
    if (activeTabName === 'tvmaze' && !_tabAbortController && !isScheduleCacheFresh()) {
      // 后台更新保留现有节目和可用的筛选控件，收到结果后才替换。
      void fetchAndRenderTVmaze(cancelPendingTabRequest(), { preserveReading: currentShows === _tvmazeCache });
    }
  }

  function isLaterScheduleEpisode(entry, date, previous) {
    if (!previous || date > previous.airDate) return true;
    if (date < previous.airDate) return false;
    const candidateTime = scheduleTimeInMinutes(entry.airtime);
    const previousTime = scheduleTimeInMinutes(previous.latestEpisode?.airtime);
    if (Number.isFinite(candidateTime) && Number.isFinite(previousTime) && candidateTime !== previousTime) {
      return candidateTime > previousTime;
    }
    const candidateSeason = entry.season ?? 0;
    const previousSeason = previous.latestEpisode?.season ?? 0;
    if (candidateSeason !== previousSeason) return candidateSeason > previousSeason;
    return (entry.number ?? 0) > (previous.latestEpisode?.number ?? 0) ||
      ((entry.number ?? 0) === (previous.latestEpisode?.number ?? 0) && Number.isFinite(candidateTime) && !Number.isFinite(previousTime));
  }

  async function fetchAndRenderTVmaze(requestVersion, { delayMs = 0, preserveReading = false } = {}) {
    const controller = startRemoteTabRequest(requestVersion, preserveReading);
    if (!controller) return;

    try {
      let shows = _tvmazeCache;
      const requestTime = Date.now();
      const scheduleDate = getScheduleDateKey(requestTime);
      if (!isScheduleCacheFresh(requestTime, scheduleDate)) {
        // 以韩国本地日期为准；今天失败时继续回溯，避免单日故障让整个时间表变空。
        const showMap = new Map();
        const dates = buildScheduleDateKeys(requestTime);
        let requestedDays = 0;
        let successfulDays = 0;
        let currentDaySucceeded = false;
        let hasInvalidEntries = false;
        const fetchSchedule = async d => {
          requestedDays++;
          const response = await fetch(`https://api.tvmaze.com/schedule?country=KR&date=${d}`, { signal: controller.signal });
          if (!response.ok) throw new Error(`TVmaze HTTP ${response.status}`);
          const data = await response.json();
          if (!Array.isArray(data)) throw new Error('TVmaze returned invalid data');
          // 按行隔离错型数据；一条坏记录不能拖垮同日已确认的正常节目或写入共享缓存。
          const validEntries = data.filter(isTVmazeScheduleEntry);
          const dayComplete = validEntries.length === data.length;
          if (!dayComplete) hasInvalidEntries = true;
          successfulDays++;
          if (d === dates[0] && dayComplete) currentDaySucceeded = true;
          return { date: d, data: validEntries };
        };
        const addSchedule = ({ date, data }) => {
          for (const entry of data) {
            const show = entry?.show;
            if (!show?.id || !isTVmazeDrama(show) || !isLaterScheduleEpisode(entry, date, showMap.get(show.id))) continue;
            // 仅保留经过类型检查且页面会使用的来源字段，避免额外字段参与通用筛选和排序。
            const { id, name, type, status, genres, rating, network, image, url, summary } = show;
            showMap.set(show.id, {
              id, name, type, status, genres, rating, network, image, url, summary,
              latestEpisode: { season: entry.season, number: entry.number, airtime: entry.airtime },
              airDate: date,
            });
          }
        };

        if (delayMs > 0) {
          // 键盘途经时只显示加载骨架；停留足够久才真正请求，离开时安静放弃。
          await new Promise(resolve => {
            const timer = setTimeout(resolve, delayMs);
            controller.signal.addEventListener?.('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
          });
          if (!isActiveTabRequest('tvmaze', requestVersion, controller)) return;
        }
        try {
          addSchedule(await fetchSchedule(dates[0]));
        } catch (error) {
          if (error?.name === 'AbortError') throw error;
        }
        for (let start = 1; start < dates.length && showMap.size < 5 && !controller.signal.aborted; start += 2) {
          const batch = await Promise.allSettled(dates.slice(start, start + 2).map(fetchSchedule));
          batch.filter(result => result.status === 'fulfilled').forEach(result => addSchedule(result.value));
          const aborted = batch.find(result => result.status === 'rejected' && result.reason?.name === 'AbortError');
          if (aborted) {
            // 补齐超时仍保留已收到的节目，包括同批中较早完成的历史请求。
            if (!showMap.size) throw aborted.reason;
            break;
          }
        }
        // 今天未知且历史没有节目时，保留失败状态或旧缓存，不能当成已确认的空档。
        if (!successfulDays || (!currentDaySucceeded && !showMap.size)) throw new Error('TVmaze schedule unavailable');
        shows = sortTVmazeShows([...showMap.values()]);
        // 超时可保留部分结果；切换标签取消的请求仍不能回写页面或共享缓存。
        if (!isActiveTabRequest('tvmaze', requestVersion, controller)) return;
        _tvmazeCache = shows;
        _tvmazeCachedAt = Date.now();
        _tvmazeCacheDate = scheduleDate;
        _tvmazeCachePartial = controller.signal.aborted || successfulDays < requestedDays || hasInvalidEntries;
      }

      if (!completeRemoteTab('tvmaze', requestVersion, controller, shows, preserveReading)) return;
      const sourceLabel = _tvmazeCachePartial
        ? 'TVmaze 韩剧时间表（部分日期暂不可用，稍后重试） · 韩国电视台'
        : 'TVmaze 韩剧时间表 · 韩国电视台';
      updateSourceInfo(sourceLabel, new Date(_tvmazeCachedAt).toISOString());

      if (!shows.length) {
        setEmptyState('📡 今日暂无韩国电视剧播出');
      }
    } catch (e) {
      if (showRemoteTabStaleFallback('tvmaze', requestVersion, controller, preserveReading)) return;
      const message = e?.name === 'AbortError'
        ? '⌛ TVmaze 请求超时，请稍后重试'
        : '😢 TVmaze 数据加载失败，请稍后刷新';
      showRemoteTabError('tvmaze', requestVersion, controller, message);
    } finally {
      finishRemoteTabRequest(controller);
    }
  }

  function renderTVmazeCard(show, index) {
    const ep = show.latestEpisode;
    const epInfo = ep
      ? [Number.isInteger(ep.season) ? `S${ep.season}` : '', Number.isInteger(ep.number) ? `E${ep.number}` : '特别篇'].join('')
      : '';
    const airtime = ep?.airtime || '';
    const airDate = formatScheduleDate(show.airDate);
    const network = show.network?.name || '';
    const genres = Array.isArray(show.genres) ? show.genres.slice(0, 3) : [];
    const rating = toFiniteNumber(show.rating?.average, NaN);
    const img = safeExternalUrl(show.image?.medium || show.image?.original || '', REMOTE_LINK_HOSTS.tvmazeImage);
    const showUrl = safeExternalUrl(show.url, REMOTE_LINK_HOSTS.tvmaze);
    // 按码点截断，避免把补充平面字符拆成孤立代理项。
    const summary = Array.from(decodeSummaryText(show.summary)).slice(0, 120).join('');
    const complete = isShowComplete(show);
    const statusText = complete ? '已完结' : show.status === 'Running' ? '连载中' : '待定/筹备';
    const posterContent = img
      ? `<img src="${escapeHtml(img)}" alt="" loading="lazy" decoding="async" data-fallback-icon="📺">`
      : '<div class="placeholder"><span aria-hidden="true">📺</span></div>';

    return `
      <article class="show-card source-tvmaze" aria-labelledby="card-${index}-title" style="animation-delay:${Math.min(index * 0.05, 0.5)}s">
        <div class="card-poster">${posterContent}</div>
        <div class="card-body">
          <h3 class="card-title" id="card-${index}-title">${escapeHtml(show.name)}</h3>
          <div class="card-meta">
            ${network ? `<span class="meta-tag region">${escapeHtml(network)}</span>` : ''}
            ${genres.map(g => `<span class="meta-tag">${escapeHtml(g)}</span>`).join('')}
          </div>
          <div class="card-schedule">
            ${airDate ? `<span class="schedule-date">${escapeHtml(airDate)}</span>` : ''}
            ${epInfo ? `<span class="schedule-ep">${escapeHtml(epInfo)}</span>` : ''}
            ${airtime ? `<span class="schedule-time"><span aria-hidden="true">🕐</span> ${escapeHtml(airtime)}（韩国时间）</span>` : ''}
            ${rating > 0 ? `<span class="schedule-rating"><span aria-hidden="true">⭐</span><span class="sr-only">TVmaze 评分</span> ${rating.toFixed(1)}</span>` : ''}
          </div>
          <p class="card-desc">${escapeHtml(summary)}</p>
          <div class="card-footer">
            <span class="card-status ${isShowOngoing(show) ? 'ongoing' : ''}">${statusText}</span>
            <span class="card-source-label"><span aria-hidden="true">📡</span> TVmaze</span>
          </div>
          <div class="card-actions">
            ${showUrl ? `<a class="card-action source-tvmaze-link" href="${escapeHtml(showUrl)}" target="_blank" rel="noopener noreferrer">TVmaze 详情${externalLinkSuffix(show.name)}</a>` : ''}
            <a class="card-action source-tmdb" href="https://www.themoviedb.org/search?query=${encodeURIComponent(show.name)}" target="_blank" rel="noopener noreferrer">TMDB${externalLinkSuffix(show.name)}</a>
          </div>
        </div>
      </article>`;
  }

  function decodeSummaryText(value) {
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', eacute: 'é' };
    // 先去标签、再解码实体，最后由卡片按文本上下文转义；编码的标签始终只是文字。
    let decoder;
    return toText(value).replace(/<[^>]+>/g, '').replace(/&([a-z][a-z\d]+|#\d+|#x[\da-f]+);/giu, (entity, name) => {
      if (name[0] !== '#') {
        if (Object.hasOwn(entities, name)) return entities[name];
        // 仅解析单个实体 token，输入不含标签，不会创建脚本、图片或请求。
        decoder ||= document.createElement('textarea');
        decoder.innerHTML = entity;
        return decoder.value || entity;
      }
      const hexadecimal = name[1].toLowerCase() === 'x';
      const code = parseInt(name.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : entity;
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { isShowDataset, isDetailDataset, sanitizeShowDataset, sanitizeDetailDataset };
})();
