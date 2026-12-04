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

async function exercise(engine, name, device, host, prefix) {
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
    await context.close();
  } finally { await browser.close(); }
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const host = `http://127.0.0.1:${server.address().port}`;
    if (process.env.IYF_BROWSER !== 'webkit')
      await exercise(chromium, 'Chromium desktop', { viewport: { width: 1440, height: 900 } }, host, '/');
    if (process.env.IYF_BROWSER !== 'chromium')
      await exercise(webkit, 'WebKit iPhone 13', devices['iPhone 13'], host, '/iyf/');
  } finally { server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
