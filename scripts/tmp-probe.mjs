import fs from 'node:fs';
import { YFSP_SITE_DOMAINS } from './korean-drama-sources.mjs';
const bases = YFSP_SITE_DOMAINS.map(d => `https://api.${d}`);
const known = new Set(JSON.parse(fs.readFileSync('data/shows.json')).chineseVariety.map(s => s.title.replace(/\s/g, '')));
async function get(path) {
  for (const base of bases) {
    try {
      const r = await fetch(base + path, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', Accept: 'application/json', Referer: base.replace('api.', 'www.') + '/' } });
      if (r.ok) return await r.json();
      console.log(new URL(base).hostname, r.status);
    } catch (e) { console.log(new URL(base).hostname, e.name); }
  }
}
import zlib from 'node:zlib';
const out = {};
for (const [region, sort, pages] of [[1, 0, 4], [5, 0, 3], [1, 2, 3], [5, 2, 2], [1, 1, 1]]) for (let page = 1; page <= pages; page++) {
  const d = await get(`/api/list/getconditionfilterdata?titleid=variety&ids=${sort},,${region},,,&page=${page}&size=36&cinema=1&isfree=-1`);
  out[`${region}-${sort}-${page}`] = (d?.data?.list || []).map(({ introduce, coverImgUrl, ...r }) => { const o = { coverImgUrl }; for (const [k, v] of Object.entries(r)) if (v && k !== 'uniqueID') o[k] = v; return o; });
  await new Promise(r => setTimeout(r, 600));
}
const b = zlib.gzipSync(JSON.stringify(out)).toString('base64');
for (let i = 0; i < b.length; i += 8000) console.log(`PDATA ${b.slice(i, i + 8000)}`);
