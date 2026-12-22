// Run with PLAYWRIGHT_MODULE pointing to the pinned Playwright installation.
// Browser traffic stays local; fixture image failures are intentional.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium, webkit, devices } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(process.argv[2] || 'site');
const publicData = JSON.parse(fs.readFileSync(path.join(root, 'data/shows.json'), 'utf8'));
const details = JSON.parse(fs.readFileSync(path.join(root, 'data/details.json'), 'utf8'));
const example = publicData.koreanDramas.find(item => details.details[item.detailIndex]?.description);
assert.ok(example, 'expected at least one Korean drama with an on-demand description');
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname.replace(/^\/iyf(?=\/)/u, '');
  const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
  if (!file.startsWith(root + path.sep) || !mime[path.extname(file)]) return res.writeHead(404).end();
  fs.readFile(file, (error, content) => {
    if (error) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)], 'Cache-Control': 'no-cache' }).end(content);
  });
});

const wantKeys = publicData.koreanDramas.slice(0, 3).map(item => `id:${item.publicId || item.seedId || item.id}`);
const cardKeys = page => page.$$eval('#showGrid .show-card', cards => cards.map(card => card.dataset.markKey));

async function dragHandle(page, mode, fromKey, toKey) {
  const handle = await page.locator(`#showGrid .show-card[data-mark-key="${fromKey}"] .card-drag`).boundingBox();
  const target = await page.locator(`#showGrid .show-card[data-mark-key="${toKey}"] .card-poster`).boundingBox();
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  // 先往上绕一段再落到目标上：触屏时页面若跟着滚动，scrollY 会变。
  const path = [{ x: start.x, y: start.y - 90 }, { x: target.x + target.width / 2, y: target.y + target.height / 2 }];
  if (mode === 'touch') {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ x: point.x, y: point.y }] : [] });
    await touch('touchStart', start);
    let from = start;
    for (const point of path) {
      for (let step = 1; step <= 8; step++) {
        await touch('touchMove', { x: from.x + (point.x - from.x) * step / 8, y: from.y + (point.y - from.y) * step / 8 });
      }
      from = point;
    }
    await touch('touchEnd');
    await cdp.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (const point of path) await page.mouse.move(point.x, point.y, { steps: 8 });
    await page.mouse.up();
  }
}

// 片单：想看置顶、拖动排序后刷新仍保持；键盘和详情层按钮是不能拖时的兜底。
async function exerciseWantOrder(page, homepage, mode) {
  await page.evaluate(keys => keys.forEach((key, index) =>
    localStorage.setItem(`iyf:mark:v2:${key}`, JSON.stringify({ kind: 'want', at: index + 1 }))), wantKeys);
  // 只改地址里的 # 不会重新加载页面，需要刷新才能读到刚写入的标记。
  await page.goto(homepage + '#mine');
  await page.reload();
  await page.locator('#showGrid .card-drag').nth(2).waitFor();
  assert.deepEqual(await cardKeys(page), wantKeys);
  await page.evaluate(() => {
    const grid = document.querySelector('#showGrid');
    window.scrollTo(0, grid.getBoundingClientRect().top + scrollY - 180);
  });
  const scrollY = await page.evaluate(() => scrollY);
  await dragHandle(page, mode, wantKeys[2], wantKeys[0]);
  const dragged = [wantKeys[2], wantKeys[0], wantKeys[1]];
  await page.waitForFunction(expected => [...document.querySelectorAll('#showGrid .show-card')].map(card => card.dataset.markKey).join() === expected, dragged.join());
  assert.equal(await page.evaluate(() => scrollY), scrollY, 'dragging the handle must not scroll the page');
  assert.equal(await page.locator('dialog[open]').count(), 0, 'dropping must not open the detail sheet');
  await page.reload();
  await page.locator('#showGrid .card-drag').nth(2).waitFor();
  assert.deepEqual(await cardKeys(page), dragged, 'the dragged order survives a reload');

  await page.locator(`#showGrid .show-card[data-mark-key="${wantKeys[1]}"] .card-drag`).focus();
  await page.keyboard.press('Home');
  assert.deepEqual(await cardKeys(page), [wantKeys[1], wantKeys[2], wantKeys[0]]);
  assert.match(await page.locator('#wantOrderStatus').textContent(), /排在想看第 1 位，共 3 部/u);

  await page.locator(`#showGrid .show-card[data-mark-key="${wantKeys[0]}"] .card-open`).click();
  const order = page.locator('dialog[open] [data-want-order]');
  await order.waitFor();
  assert.match(await order.textContent(), /想看第 3 \/ 3 位/u);
  await order.locator('[data-want-move="top"]').click();
  assert.match(await order.textContent(), /想看第 1 \/ 3 位/u);
  await page.locator('dialog[open] [data-detail-close]').click();
  // 关闭详情会异步返回片单地址，等历史记录恢复后再切换分类。
  await page.waitForURL(homepage + '#mine');
  assert.deepEqual(await cardKeys(page), [wantKeys[0], wantKeys[1], wantKeys[2]]);

  // 想看的节目在推荐标签里也排在最前。
  await page.goto(homepage + '#korean');
  await page.waitForFunction(() => document.querySelector('#showGrid')?.getAttribute('aria-busy') === 'false');
  assert.deepEqual((await cardKeys(page)).slice(0, 3), [wantKeys[0], wantKeys[1], wantKeys[2]]);
}

// 详情里接着逛：相似推荐逐步返回，关闭一次退回列表；演员链接回到搜索结果，返回手势再回详情。
async function exerciseDiscovery(page, homepage) {
  await page.evaluate(() => localStorage.clear());
  await page.goto(homepage + '#korean');
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#showGrid')?.getAttribute('aria-busy') === 'false');
  const title = page.locator('dialog[open] #detailTitle');
  await page.locator('#showGrid .card-open').first().click();
  const first = await title.textContent();
  const similar = page.locator('dialog[open] [data-detail-similar]').first();
  const second = (await similar.locator('.similar-title').textContent()).trim();
  await similar.click();
  await page.waitForFunction(expected => document.querySelector('#detailTitle')?.textContent === expected, second);
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-detail-close')), true, 'focus moves to the new sheet');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.ok(await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const poster = box('.detail-poster');
    return [box('.detail-text'), box('.detail-similar')].every(item => item.top >= poster.bottom || item.left >= poster.right);
  }), 'the poster never covers the synopsis or the similar shows');
  assert.ok(await page.evaluate(() => { const body = document.querySelector('.detail-body'); return body.scrollWidth <= body.clientWidth; }), 'only the poster row scrolls sideways');
  await page.goBack();
  await page.waitForFunction(expected => document.querySelector('#detailTitle')?.textContent === expected, first);
  await page.locator('dialog[open] [data-detail-similar]').first().click();
  await page.waitForFunction(expected => document.querySelector('#detailTitle')?.textContent === expected, second);
  await page.locator('dialog[open] [data-detail-close]').click();
  await page.waitForURL(homepage + '#korean');
  assert.equal(await page.locator('dialog[open]').count(), 0, 'closing leaves every step at once');

  const counts = new Map();
  for (const show of [...publicData.koreanDramas, ...publicData.chineseVariety])
    for (const actor of new Set((show.actor || '').split(',').map(item => item.trim()).filter(Boolean))) counts.set(actor, (counts.get(actor) || 0) + 1);
  const star = publicData.koreanDramas.find(show => counts.get((show.actor || '').split(',')[0].trim()) > 1);
  const actor = star.actor.split(',')[0].trim();
  await page.goto(`${homepage}?show=${encodeURIComponent(star.publicId || star.seedId || star.id)}#korean`);
  await page.locator('dialog[open] .detail-explore').first().click();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await page.locator('#searchInput').inputValue(), actor);
  assert.ok(await page.locator('#showGrid .show-card').count() > 1);
  await page.goBack();
  await page.waitForFunction(expected => document.querySelector('dialog[open] #detailTitle')?.textContent === expected, star.title);
  // 分享链接打开的详情：点相似推荐后返回，仍在这部，不离开网站。
  await page.locator('dialog[open] [data-detail-similar]').first().click();
  await page.waitForFunction(expected => document.querySelector('#detailTitle')?.textContent !== expected, star.title);
  await page.goBack();
  await page.waitForFunction(expected => document.querySelector('dialog[open] #detailTitle')?.textContent === expected, star.title);
  assert.equal(await page.evaluate(() => document.querySelector('dialog').contains(document.activeElement)), true, 'focus stays in the sheet after Back');
  await page.locator('dialog[open] [data-detail-close]').click();

  await page.goto(homepage + '#korean');
  await page.waitForFunction(() => document.querySelector('#showGrid')?.getAttribute('aria-busy') === 'false');
  await page.locator('#pickShow').click();
  const picked = await title.textContent();
  await page.locator('dialog[open] [data-detail-repick]').click();
  await page.waitForFunction(before => document.querySelector('#detailTitle')?.textContent !== before, picked);
  await page.locator('dialog[open] [data-detail-close]').click();
  await page.waitForURL(homepage + '#korean');
}

async function exercise(engine, name, device, host, prefix, mode = 'mouse') {
  const launchOptions = engine === chromium && process.env.CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-proxy-server'] } : {};
  const browser = await engine.launch(launchOptions);
  try {
    const context = await browser.newContext(device);
    let offline = false;
    const calls = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== host) return route.abort();
      if (url.pathname.endsWith('.json')) {
        calls.push(url.pathname);
        if (offline) return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const homepage = host + prefix;
    await page.goto(homepage);
    const grid = page.locator('#showGrid');
    const dialog = page.locator('dialog[open]');
    await page.waitForFunction(() => document.querySelector('#showGrid')?.getAttribute('aria-busy') === 'false');
    await grid.locator('.show-card .placeholder').first().waitFor();
    assert.ok(calls.some(url => url.endsWith('/data/shows.json')));
    assert.ok(!calls.some(url => url.endsWith('/data/details.json')), 'cold homepage must not fetch details');
    const id = example.publicId || example.id;
    const url = homepage + '?show=' + encodeURIComponent(id);
    await page.goto(url);
    await dialog.waitFor();
    const expectedDescription = details.details[example.detailIndex].description.trim();
    await page.waitForFunction(expected => document.querySelector('dialog[open] .detail-desc')?.textContent.includes(expected), expectedDescription);
    assert.ok(calls.some(url => url.endsWith('/data/details.json')));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    offline = true;
    await page.reload();
    await dialog.waitFor();
    await page.waitForFunction(() => document.querySelector('#updateInfo')?.textContent.includes('本地缓存'));
    await page.waitForFunction(expected => document.querySelector('dialog[open] .detail-desc')?.textContent.includes(expected), expectedDescription);
    await dialog.locator('[data-detail-close]').click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    assert.ok(await grid.locator('.show-card').count() > 0);
    assert.deepEqual(errors, []);
    console.log(`${name}: cold list, broken poster, deep link, on-demand detail and offline list passed.`);
    offline = false;
    await exerciseWantOrder(page, homepage, mode);
    assert.deepEqual(errors, []);
    console.log(`${name}: want shows pinned, ${mode} drag reorder saved, keyboard and detail fallbacks passed.`);
    await exerciseDiscovery(page, homepage);
    assert.deepEqual(errors, []);
    console.log(`${name}: similar shows, actor links and picking another show passed.`);
    await context.close();
  } finally { await browser.close(); }
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const host = `http://127.0.0.1:${server.address().port}`;
    if (process.env.IYF_BROWSER !== 'webkit')
      await exercise(chromium, 'Chromium desktop', { viewport: { width: 1440, height: 900 } }, host, '/');
    if (process.env.IYF_BROWSER !== 'webkit')
      await exercise(chromium, 'Chromium Android touch', devices['Pixel 7'], host, '/', 'touch');
    if (process.env.IYF_BROWSER !== 'chromium')
      await exercise(webkit, 'WebKit iPhone 13', devices['iPhone 13'], host, '/iyf/');
  } finally { server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
