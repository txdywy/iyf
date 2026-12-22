import fs from 'node:fs';
const src = fs.readFileSync('scripts/scrape.mjs', 'utf8');
const bases = [...src.match(/const API_BASES = \[([\s\S]*?)\]/)[1].matchAll(/'(https:[^']+)'/g)].map(m => m[1]);
const known = new Set(JSON.parse(fs.readFileSync('data/shows.json')).chineseVariety.map(s => s.title.replace(/\s/g, '')));
const base0 = bases[0];
async function get(path) {
  for (const base of bases) {
    try {
      const r = await fetch(base + path, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', Accept: 'application/json', Referer: base.replace('api.', 'www.') + '/' } });
      if (r.ok) return await r.json();
      console.log(new URL(base).hostname, r.status);
    } catch (e) { console.log(new URL(base).hostname, e.name); }
  }
}
const list = async (ids, page, tag) => {
  const d = await get(`/api/list/getconditionfilterdata?titleid=variety&ids=${ids}&page=${page}&size=36&cinema=1&isfree=-1`);
  const rows = Array.isArray(d?.data?.list) ? d.data.list : [];
  console.log(`PROBE ${tag} ids=${ids} p${page} n=${rows.length} ` + rows.map(r => `${known.has(String(r.title).replace(/\s/g, '')) ? '' : '+'}${r.title}/${String(r.publishTime || r.date || '').slice(0, 10)}/${r.score}/${r.hot ?? r.playCount}/${r.updateStatus}`).join(' ; '));
  if (tag === 'first') console.log('PROBE keys ' + JSON.stringify(rows[0]).slice(0, 1800), Object.keys(d.data));
  await new Promise(r => setTimeout(r, 700));
};
await list('0,,1,,,', 1, 'first');
for (const s of [1, 2, 3]) await list(`${s},,1,,,`, 1, `sort${s}`);
await list('0,,1,,2026,', 1, 'year');
await list('1,,1,,2026,', 1, 'year-s1');
await list('2,,1,,2026,', 1, 'year-s2');
await list('0,,1,,,', 2, 'cn');
await list('0,,1,,,', 3, 'cn');
await list('0,,5,,,', 2, 'kr');
for (const p of ['/api/list/getconditionfilter?titleid=variety', '/api/list/getfiltertagsdata?titleid=variety', '/api/list/getfiltertagsdata?SecondaryCode=variety']) console.log('PROBE meta', p, JSON.stringify(await get(p)).slice(0, 2500));
