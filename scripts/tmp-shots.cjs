const { chromium, devices } = require(process.env.PLAYWRIGHT_MODULE);
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((q, r) => { const p = new URL(q.url, 'http://x').pathname; const f = path.join('site', p === '/' ? 'index.html' : p); fs.readFile(f, (e, c) => e ? r.writeHead(404).end() : r.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'text/plain' }).end(c)); });
(async () => {
  await new Promise(r => server.listen(8799, r)); const b = await chromium.launch(); const base = 'http://127.0.0.1:8799/';
  for (const [n, o] of [['m', { ...devices['Pixel 7'], deviceScaleFactor: 1 }], ['s', { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true }], ['d', { viewport: { width: 1280, height: 860 } }]]) {
    const c = await b.newContext({ ...o, locale: 'zh-CN' }); const p = await c.newPage();
    const shot = async t => { await p.waitForTimeout(1500); console.log(`SHOT ${n}-${t} ${(await p.screenshot({ type: 'jpeg', quality: 60 })).toString('base64')}`); };
    await p.goto(base); await p.waitForTimeout(1500); if (n !== 's') await shot('home');
    await p.locator('.card-open').first().click(); await shot('detail');
    await p.evaluate(() => document.querySelector('.detail-body').scrollTo(0, 9999)); await shot('similar');
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    await p.locator('#pickShow').click(); await shot('pick'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    if (n !== 's') { await p.goto(base + '#variety'); await shot('variety'); }
    await c.close();
  }
  await b.close(); server.close();
})();
