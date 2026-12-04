import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { deployCloudflare, readOriginMainSha } from './deploy-cloudflare.mjs';

const HOOK_URL = 'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/unit-test-secret-token';
const PAGES_ORIGIN = 'https://iyf-5l7.pages.dev';
const CANONICAL_ORIGIN = 'https://iyf.hackx64.eu.org';
const VERIFIED_ORIGINS = [PAGES_ORIGIN, CANONICAL_ORIGIN];
const LAST_UPDATED = '2026-09-30T03:46:36.204Z';
const ARTIFACT_SHA = 'a'.repeat(40);
const NEWER_MAIN_SHA = 'b'.repeat(40);
const digest = body => createHash('sha256').update(body).digest('hex').slice(0, 12);
const CONTENT_TYPES = {
  'index.html': 'text/html',
  'css/style.css': 'text/css',
  'js/app.js': 'application/javascript',
  'data/shows.json': 'application/json',
  'data/details.json': 'application/json',
  'robots.txt': 'text/plain',
  '404.html': 'text/html',
};

function createHarness(t, {
  publicReply,
  triggerReply = () => new Response(JSON.stringify({ success: true }), { status: 200 }),
  timeoutMs = 25,
  pollIntervalMs = 10,
} = {}) {
  const outputRoot = mkdtempSync(join(tmpdir(), 'iyf-cloudflare-test-'));
  t.after(() => rmSync(outputRoot, { recursive: true, force: true }));
  const files = new Map([
    ['css/style.css', '.fixture { color: #123456; }\n'],
    ['js/app.js', 'console.log("部署测试");\n'],
    ['data/shows.json', JSON.stringify({ lastUpdated: LAST_UPDATED, stats: { koreanDramas: 0, chineseVariety: 0 }, koreanDramas: [], chineseVariety: [] }) + '\n'],
    ['data/details.json', '{"details":[]}\n'],
    ['robots.txt', 'User-agent: *\nAllow: /\nDisallow: /data/\n'],
    ['404.html', '<!doctype html><title>页面未找到</title><a href="/">返回首页</a>\n'],
  ]);
  const cssPath = `/css/style.${digest(files.get('css/style.css'))}.css`;
  const jsPath = `/js/app.${digest(files.get('js/app.js'))}.js`;
  files.set('index.html', `<!doctype html><link href="${cssPath.slice(1)}" rel="stylesheet"><script src="${jsPath.slice(1)}"></script>\n`);
  for (const [file, body] of files) {
    const path = join(outputRoot, file === 'css/style.css' ? cssPath.slice(1) : file === 'js/app.js' ? jsPath.slice(1) : file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  const routes = new Map([
    ['/', 'index.html'],
    [cssPath, 'css/style.css'],
    [jsPath, 'js/app.js'],
    ['/data/shows.json', 'data/shows.json'],
    ['/data/details.json', 'data/details.json'],
    ['/robots.txt', 'robots.txt'],
    ['/__deployment_404_check__', '404.html'],
  ]);
  const calls = [];
  const waits = [];
  const logs = [];
  let elapsed = 0;
  let poll = -1;
  const fetchImpl = async (address, options) => {
    const url = new URL(address);
    calls.push({ address, options });
    assert.ok(options.signal instanceof AbortSignal, 'every request must have an abort deadline');
    if (options.method === 'POST') {
      assert.equal(address, HOOK_URL);
      return triggerReply();
    }
    assert.ok(VERIFIED_ORIGINS.includes(url.origin));
    assert.equal(options.cache, 'no-store');
    const file = routes.get(url.pathname + url.search);
    assert.ok(file, `unexpected deployment verification URL: ${address}`);
    if (file === 'index.html' && url.origin === PAGES_ORIGIN) poll++;
    const response = {
      origin: url.origin,
      file,
      poll,
      body: files.get(file),
      status: file === '404.html' ? 404 : 200,
      headers: {
        'content-type': CONTENT_TYPES[file],
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
        'cache-control': ['css/style.css', 'js/app.js'].includes(file) ? 'public, max-age=31536000, immutable' : 'no-cache',
      },
    };
    const override = publicReply?.(response) || {};
    if (override.error) throw override.error;
    return new Response(Buffer.from(override.body ?? response.body), {
      status: override.status ?? response.status,
      headers: override.headers ?? response.headers,
    });
  };
  const run = overrides => deployCloudflare({
    hookUrl: HOOK_URL,
    outputRoot,
    fetchImpl,
    delay: async ms => { waits.push(ms); elapsed += ms; },
    now: () => elapsed,
    timeoutMs,
    pollIntervalMs,
    log: message => logs.push(message),
    ...overrides,
  });
  return { run, calls, waits, logs, files, outputRoot, routes };
}

test('Cloudflare deployment verifies every artifact file with versioned asset URLs', async t => {
  const h = createHarness(t);
  assert.deepEqual(await h.run(), { lastUpdated: LAST_UPDATED, files: 7, origin: PAGES_ORIGIN, verifiedOrigins: VERIFIED_ORIGINS });
  assert.equal(h.calls[0].options.method, 'POST');
  assert.deepEqual(h.calls.slice(1).map(call => call.address).sort(), VERIFIED_ORIGINS.flatMap(origin => [...h.routes.keys()].map(path => `${origin}${path}`)).sort());
  assert.deepEqual(h.waits, []);
  assert.match(h.logs.at(-1), /production matches the validated artifact/);
});

for (const target of ['css/style.css', 'js/app.js']) {
  test(`Cloudflare deployment requires effective immutable caching for ${target}`, async t => {
    for (const cacheControl of [undefined, 'public, max-age=86400', 'public, max-age=31536000',
      'private, max-age=31536000, immutable', 'public, max-age=31536000, immutable, no-cache',
      'public, max-age=31536000, immutable, no-store',
      'public, max-age=31536000, note="prefix, immutable, suffix"',
      'immutable, max-age=31536000, note="prefix, public, suffix"',
      'public, immutable, note="prefix, max-age=31536000, suffix"',
      'public, max-age=31536000, note="prefix, immutable, suffix']) {
      const h = createHarness(t, {
        publicReply: ({ file, headers }) => {
          if (file !== target) return {};
          if (cacheControl === undefined) delete headers['cache-control'];
          else headers['cache-control'] = cacheControl;
          return { headers };
        },
      });
      await assert.rejects(h.run(), error => {
        assert.ok(error.message.includes(`${target}: missing or invalid headers (cache-control)`));
        assert.ok(!error.message.includes(HOOK_URL));
        return true;
      });
    }
  });
}

test('Cloudflare deployment accepts directive case and optional whitespace in immutable cache headers', async t => {
  const h = createHarness(t, {
    publicReply: ({ file, headers }) => ['css/style.css', 'js/app.js'].includes(file)
      ? { headers: { ...headers, 'cache-control': 'PUBLIC, Max-Age = 31536000, IMMUTABLE' } } : {},
  });
  assert.equal((await h.run()).files, h.routes.size);
});

test('Cloudflare deployment rejects CSS served with the wrong MIME type despite matching bytes', async t => {
  const h = createHarness(t, {
    publicReply: ({ file, headers }) => file === 'css/style.css'
      ? { headers: { ...headers, 'content-type': 'text/plain' } } : {},
  });
  await assert.rejects(h.run(), /css\/style\.css: missing or invalid headers \(content-type\)/);
  assert.ok(!h.logs.some(message => message.includes('production matches')));
});

for (const target of Object.keys(CONTENT_TYPES)) {
  for (const contentType of [undefined, 'application/octet-stream']) {
    test(`Cloudflare deployment rejects ${contentType === undefined ? 'missing' : 'incorrect'} MIME type for ${target}`, async t => {
      const h = createHarness(t, {
        publicReply: ({ file, headers }) => {
          if (file !== target) return {};
          if (contentType === undefined) delete headers['content-type'];
          else headers['content-type'] = contentType;
          return { headers };
        },
      });
      await assert.rejects(h.run(), error => {
        assert.match(error.message, /did not match.*deployment timeout/);
        for (const origin of VERIFIED_ORIGINS) {
          assert.ok(error.message.includes(`${origin} ${target}: missing or invalid headers (content-type)`), error.message);
        }
        return true;
      });
      assert.ok(!h.logs.some(message => message.includes('production matches')));
    });
  }
}

for (const javascriptType of ['text/javascript', 'application/javascript']) {
  test(`Cloudflare deployment accepts ${javascriptType}, MIME case variations, and charset parameters`, async t => {
    const h = createHarness(t, {
      publicReply: ({ file, headers }) => {
        const contentType = file === 'js/app.js' ? javascriptType : headers['content-type'];
        return { headers: { ...headers, 'content-type': `${contentType.toUpperCase()} ; charset=UTF-8` } };
      },
    });
    assert.equal((await h.run()).files, h.routes.size);
    assert.deepEqual(h.waits, []);
  });
}

test('Cloudflare MIME diagnostics never disclose sensitive Content-Type values', async t => {
  for (const target of Object.keys(CONTENT_TYPES)) {
    const h = createHarness(t, {
      publicReply: ({ origin, file, headers }) => origin === CANONICAL_ORIGIN && file === target
        ? { headers: { ...headers, 'content-type': HOOK_URL } } : {},
    });
    await assert.rejects(h.run(), error => {
      assert.ok(error.message.includes(`${CANONICAL_ORIGIN} ${target}: missing or invalid headers (content-type)`));
      assert.doesNotMatch(`${error.message}\n${h.logs.join('\n')}`, /unit-test-secret-token|deploy_hooks/);
      return true;
    });
    assert.ok(!h.logs.some(message => message.includes('production matches')));
  }
});

test('Cloudflare deployment rejects invalid hook addresses before sending requests', async t => {
  const h = createHarness(t);
  for (const hookUrl of [
    undefined, '', 'not a URL',
    HOOK_URL.replace('https:', 'http:'),
    HOOK_URL.replace('api.cloudflare.com', 'api.cloudflare.com.evil.example'),
    HOOK_URL.replace('api.cloudflare.com', 'name:password@api.cloudflare.com'),
    HOOK_URL.replace('api.cloudflare.com', 'api.cloudflare.com:8443'),
    'https://api.cloudflare.com/client/v4/accounts/unit-test-secret-token',
    `${HOOK_URL}?secret=unit-test-secret-token`, `${HOOK_URL}#unit-test-secret-token`,
  ]) {
    await assert.rejects(h.run({ hookUrl }), error => {
      assert.match(error.message, /CLOUDFLARE_DEPLOY_HOOK/);
      assert.ok(!error.message.includes('unit-test-secret-token'));
      return true;
    });
  }
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.logs, []);
});

for (const [name, triggerReply, expectedMessage] of [
  ['unreachable hook', () => { throw new Error(`request failed: ${HOOK_URL}`); }, /trigger could not be reached/],
  ['HTTP failure', () => new Response(HOOK_URL, { status: 503 }), /trigger returned HTTP 503/],
  ['provider rejection', () => new Response(JSON.stringify({ success: false, errors: [{ message: HOOK_URL }] })), /rejected the deployment trigger/],
]) {
  test(`Cloudflare ${name} fails without disclosing the deploy hook`, async t => {
    const h = createHarness(t, { triggerReply });
    await assert.rejects(h.run(), error => {
      assert.match(error.message, expectedMessage);
      assert.ok(!String(error).includes(HOOK_URL));
      assert.ok(!String(error).includes('unit-test-secret-token'));
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.equal(h.calls.length, 1, 'a rejected trigger must not start public polling');
    assert.deepEqual(h.logs, []);
  });
}

test('Cloudflare deployment refuses an artifact with unversioned assets before triggering', async t => {
  const h = createHarness(t);
  writeFileSync(join(h.outputRoot, 'index.html'), '<link href="css/style.css"><script src="js/app.js"></script>');
  await assert.rejects(h.run(), /missing versioned CSS\/JS URLs/);
  assert.equal(h.calls.length, 0);
});

test('Cloudflare deployment rejects query-only versions and filename/content mismatches before triggering', async t => {
  const h = createHarness(t);
  const cssPath = [...h.routes.keys()].find(path => path.startsWith('/css/'));
  writeFileSync(join(h.outputRoot, cssPath.slice(1)), 'unexpected asset bytes');
  await assert.rejects(h.run(), /asset filename does not match its contents/);
  writeFileSync(join(h.outputRoot, 'index.html'), '<link href="css/style.css?v=123456789abc"><script src="js/app.js?v=123456789abc"></script>');
  await assert.rejects(h.run(), /missing versioned CSS\/JS URLs/);
  assert.equal(h.calls.length, 0);
});

test('Cloudflare skips an artifact that main superseded before the hook request', async t => {
  const h = createHarness(t);
  const result = await h.run({ artifactSha: ARTIFACT_SHA, readMainSha: async () => NEWER_MAIN_SHA });
  assert.deepEqual(result, { superseded: true, artifactSha: ARTIFACT_SHA, mainSha: NEWER_MAIN_SHA });
  assert.equal(h.calls.length, 0);
  assert.match(h.logs.at(-1), /superseded.*before the build was requested/);
});

test('Cloudflare refuses to trigger the hook if the origin main commit cannot be confirmed', async t => {
  const h = createHarness(t);
  await assert.rejects(h.run({ artifactSha: '', readMainSha: async () => ARTIFACT_SHA }), /ARTIFACT_SHA must be a full commit SHA/);
  await assert.rejects(h.run({
    artifactSha: ARTIFACT_SHA,
    readMainSha: async () => { throw new Error(HOOK_URL); },
  }), { message: 'Could not confirm the current origin/main commit' });
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.logs, []);
});

test('Cloudflare reports a superseded artifact after a content mismatch when main moved during the build', async t => {
  const h = createHarness(t, { publicReply: ({ file }) => file === 'data/shows.json' ? { body: '{}' } : {} });
  let mainReads = 0;
  const result = await h.run({
    artifactSha: ARTIFACT_SHA,
    readMainSha: async () => ++mainReads === 1 ? ARTIFACT_SHA : NEWER_MAIN_SHA,
  });
  assert.deepEqual(result, { superseded: true, artifactSha: ARTIFACT_SHA, mainSha: NEWER_MAIN_SHA });
  assert.equal(mainReads, 2);
  assert.equal(h.calls.filter(call => call.options.method === 'POST').length, 1);
  assert.deepEqual(h.waits, [10, 10, 5]);
  assert.match(h.logs.at(-1), /superseded.*during verification/);
  assert.ok(h.logs.every(message => !message.includes('production matches')));
});

test('Cloudflare reports bad headers even when the response bytes differ and main advances', async t => {
  const h = createHarness(t, { publicReply: ({ origin, file, headers }) => {
    if (file !== 'data/shows.json') return {};
    return { body: '{}', headers: origin === CANONICAL_ORIGIN ? { ...headers, 'content-type': 'text/plain' } : headers };
  } });
  let mainReads = 0;
  await assert.rejects(h.run({
    artifactSha: ARTIFACT_SHA,
    readMainSha: async () => ++mainReads === 1 ? ARTIFACT_SHA : NEWER_MAIN_SHA,
  }), /iyf\.hackx64\.eu\.org data\/shows\.json: missing or invalid headers \(content-type\)/);
  assert.equal(mainReads, 1);
  assert.ok(h.logs.every(message => !message.includes('superseded')));
});

test('Cloudflare carries forward unresolved resource errors when a newer homepage blocks resource checks', async t => {
  const h = createHarness(t, { publicReply: ({ origin, file, poll, body }) => {
    if (poll === 0 && file === 'robots.txt' && origin === CANONICAL_ORIGIN) return { status: 503 };
    if (poll > 0 && file === 'index.html') return { body: `${body}\nnewer build` };
  } });
  let mainReads = 0;
  await assert.rejects(h.run({
    artifactSha: ARTIFACT_SHA,
    readMainSha: async () => ++mainReads === 1 ? ARTIFACT_SHA : NEWER_MAIN_SHA,
  }), /iyf\.hackx64\.eu\.org robots\.txt: HTTP 503/u);
  assert.equal(mainReads, 1);
});

test('Cloudflare allows supersession once a subsequent resource check clears the HTTP error', async t => {
  const h = createHarness(t, { publicReply: ({ origin, file, poll, body }) => {
    if (file === 'robots.txt' && origin === CANONICAL_ORIGIN) {
      return poll === 0 ? { status: 503 } : { body: `${body}\nnewer version` };
    }
  } });
  let mainReads = 0;
  const result = await h.run({
    artifactSha: ARTIFACT_SHA,
    readMainSha: async () => ++mainReads === 1 ? ARTIFACT_SHA : NEWER_MAIN_SHA,
  });
  assert.equal(result.superseded, true);
});

test('Cloudflare deployment never requests future assets while either homepage still serves the old build', async t => {
  let prematureAssetRequest = false;
  const h = createHarness(t, {
    timeoutMs: 100,
    publicReply: ({ origin, file, poll, body }) => {
      if (file === 'index.html' && origin === CANONICAL_ORIGIN && poll < 2) return { body: `${body}\nold build` };
      if (['css/style.css', 'js/app.js'].includes(file) && poll < 2) prematureAssetRequest = true;
      if (prematureAssetRequest && ['css/style.css', 'js/app.js'].includes(file)) return { body: 'poisoned edge cache' };
    },
  });
  assert.equal((await h.run()).files, h.routes.size);
  assert.equal(prematureAssetRequest, false);
  assert.deepEqual(h.waits, [10, 10]);
  assert.equal(h.calls.length, 1 + 2 * 2 + 2 * h.routes.size);
});

test('Cloudflare deployment waits until data and both assets match in the same poll', async t => {
  const h = createHarness(t, {
    timeoutMs: 100,
    publicReply: ({ file, poll, body }) => {
      if ((poll === 0 && file === 'data/shows.json')
        || (poll === 1 && file === 'js/app.js')
        || (poll === 2 && file === 'css/style.css')) return { body: `${body}\n旧版本` };
    },
  });
  assert.deepEqual(await h.run(), { lastUpdated: LAST_UPDATED, files: 7, origin: PAGES_ORIGIN, verifiedOrigins: VERIFIED_ORIGINS });
  assert.equal(h.calls.filter(call => call.options.method === 'POST').length, 1);
  assert.equal(h.calls.length, 1 + 4 * 2 * h.routes.size);
  assert.deepEqual(h.waits, [10, 10, 10]);
});

test('Cloudflare flags a first-round match as unchanged content rather than a verified build', async t => {
  const NOTICE = '::notice::线上内容已与产物一致；本次 Cloudflare 构建是否成功无法从内容判断。';
  const unchanged = createHarness(t);
  await unchanged.run();
  assert.deepEqual(unchanged.logs.filter(line => line.startsWith('::notice::')), [NOTICE]);
  assert.ok(unchanged.logs.indexOf(NOTICE) < unchanged.logs.findIndex(line => /production matches/u.test(line)));

  const rebuilt = createHarness(t, {
    timeoutMs: 100,
    publicReply: ({ file, poll, body }) => (poll === 0 && file === 'index.html' ? { body: `${body}\n旧版本` } : {}),
  });
  await rebuilt.run();
  assert.equal(rebuilt.logs.includes(NOTICE), false, 'a build observed to change the site needs no notice');
  assert.match(rebuilt.logs.at(-1), /production matches the validated artifact/u);
});

test('Cloudflare deployment recovers from a transient verification request failure', async t => {
  const h = createHarness(t, {
    publicReply: ({ file, poll }) => poll === 0 && file === 'data/shows.json' ? { error: new Error('temporary outage') } : {},
  });
  assert.equal((await h.run()).files, h.routes.size);
  assert.deepEqual(h.waits, [10]);
});

for (const [name, publicReply] of [
  ['SPA success status at the missing-page route', ({ file }) => file === '404.html' ? { status: 200 } : {}],
  ['generic 404 body', ({ file }) => file === '404.html' ? { body: '<h1>Not Found</h1>' } : {}],
]) {
  test(`Cloudflare deployment rejects ${name}`, async t => {
    const h = createHarness(t, { publicReply });
    await assert.rejects(h.run(), /did not match.*deployment timeout/);
    assert.deepEqual(h.waits, [10, 10, 5]);
  });
}

for (const header of ['x-content-type-options', 'x-frame-options', 'content-security-policy']) {
  test(`Cloudflare deployment rejects missing ${header} on the homepage`, async t => {
    const h = createHarness(t, {
      publicReply: ({ file, headers }) => {
        if (file !== 'index.html') return {};
        delete headers[header];
        return { headers };
      },
    });
    await assert.rejects(h.run(), /did not match.*deployment timeout/);
  });
}

test('Cloudflare MIME verification does not normalize non-HTTP whitespace into a usable asset type', async t => {
  for (const [target, type] of [['css/style.css', 'text/css'], ['js/app.js', 'application/javascript']]) {
    for (const value of [`\u00a0${type}`, `${type}\u00a0`, `${type}\u00a0; charset=utf-8`]) {
      const h = createHarness(t, { publicReply: ({ file, headers }) => file === target
        ? { headers: { ...headers, 'content-type': value } } : {} });
      await assert.rejects(h.run(), /content-type/u);
    }
  }
});

test('Cloudflare deployment rejects a CSP that does not prevent framing', async t => {
  const h = createHarness(t, {
    publicReply: ({ file, headers }) => file === 'index.html'
      ? { headers: { ...headers, 'content-security-policy': "default-src 'self'" } } : {},
  });
  await assert.rejects(h.run(), /did not match.*deployment timeout/);
});

test('Cloudflare framing verification respects effective directives rather than text fragments', async t => {
  for (const policy of [
    "frame-ancestors https://embed.example; frame-ancestors 'none'",
    "frame-ancestors * \u0080; frame-ancestors 'none'",
    "frame-ancestors 'none' https://embed.example",
    "report-uri /frame-ancestors 'none'",
    "x-frame-ancestors 'none'",
    "x-note \"foo, frame-ancestors *; default-src \"bar; frame-ancestors 'none'",
  ]) {
    const h = createHarness(t, { publicReply: ({ file, headers }) => file === 'index.html'
      ? { headers: { ...headers, 'content-security-policy': policy } } : {} });
    await assert.rejects(h.run(), /content-security-policy/);
  }
});

test('Cloudflare framing verification accepts restrictive first directives and combined policies', async t => {
  for (const policy of [
    "FRAME-ANCESTORS 'NoNe'",
    "frame-ancestors 'none'; frame-ancestors https://embed.example",
    "default-src 'self', frame-ancestors 'none'",
    "frame-ancestors https://embed.example, frame-ancestors 'none'",
    "frame-ancestors 'none', frame-ancestors https://embed.example",
    "report-uri \"value, frame-ancestors 'none'; report-to group\"",
  ]) {
    const h = createHarness(t, { publicReply: ({ file, headers }) => file === 'index.html'
      ? { headers: { ...headers, 'content-security-policy': policy } } : {} });
    await assert.doesNotReject(h.run());
  }
});

for (const target of ['index.html', 'data/shows.json']) {
  test(`Cloudflare deployment requires revalidation cache headers for ${target}`, async t => {
    for (const cacheControl of [undefined, 'public, max-age=86400',
      'public, max-age=31536000, note=no-cache',
      'public, max-age=31536000, note="prefix, no-cache, suffix"',
      'public, max-age=31536000, note="escaped\\\", no-cache, suffix"',
      'public, max-age=31536000, no-cache="Set-Cookie"']) {
      const h = createHarness(t, {
        publicReply: ({ file, headers }) => {
          if (file !== target) return {};
          if (cacheControl === undefined) delete headers['cache-control'];
          else headers['cache-control'] = cacheControl;
          return { headers };
        },
      });
      await assert.rejects(h.run(), /did not match.*deployment timeout/);
    }
  });
}

test('Cloudflare revalidation verification accepts case-insensitive bare no-cache and quoted extensions', async t => {
  for (const cacheControl of ['No-Cache', ' Public, NO-CACHE , note="value, private, tail"']) {
    const h = createHarness(t, { publicReply: ({ file, headers }) => ['index.html', 'data/shows.json'].includes(file)
      ? { headers: { ...headers, 'cache-control': cacheControl } } : {} });
    await assert.doesNotReject(h.run());
  }
});

test('Cloudflare immutable verification keeps quoted extension contents opaque', async t => {
  for (const cacheControl of [
    'public, max-age=31536000, immutable, note="prefix, no-cache, private, suffix"',
    'public, max-age="31536000", immutable, note="escaped\\\", no-cache, tail"',
  ]) {
    const h = createHarness(t, { publicReply: ({ file, headers }) => ['css/style.css', 'js/app.js'].includes(file)
      ? { headers: { ...headers, 'cache-control': cacheControl } } : {} });
    await assert.doesNotReject(h.run());
  }
});

test('Cloudflare deployment times out with stale files and bounds the final polling delay', async t => {
  const h = createHarness(t, { publicReply: ({ file }) => file === 'data/shows.json' ? { body: '{}' } : {} });
  await assert.rejects(h.run({ artifactSha: ARTIFACT_SHA, readMainSha: async () => ARTIFACT_SHA }), /did not match.*deployment timeout/);
  assert.deepEqual(h.waits, [10, 10, 5]);
  assert.equal(h.calls.length, 1 + 3 * 2 * h.routes.size);
  assert.ok(h.logs.every(message => !message.includes('production matches')));
  assert.ok(h.logs.every(message => !message.includes(HOOK_URL)));
});

test('Cloudflare deployment cannot report success after matching requests exceed the polling deadline', async t => {
  const h = createHarness(t);
  let elapsed = 0;
  const result = h.run({
    timeoutMs: 10,
    now: () => elapsed,
    fetchImpl: async (address, options) => {
      if (options.method === 'POST') return new Response('{"success":true}');
      const url = new URL(address);
      const file = h.routes.get(url.pathname + url.search);
      const response = new Response(h.files.get(file), {
        status: file === '404.html' ? 404 : 200,
        headers: {
          'content-type': CONTENT_TYPES[file],
          'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
          'content-security-policy': "frame-ancestors 'none'", 'cache-control': 'no-cache',
        },
      });
      const read = response.arrayBuffer.bind(response);
      response.arrayBuffer = async () => { elapsed = 100; return read(); };
      return response;
    },
  });
  await assert.rejects(result, /deployment timeout/);
  assert.ok(h.logs.every(message => !message.includes('production matches')));
  assert.deepEqual(h.waits, []);
});

test('Cloudflare deployment cannot succeed while only the Pages domain is healthy', async t => {
  const h = createHarness(t, {
    publicReply: ({ origin }) => origin === CANONICAL_ORIGIN ? { status: 503, body: 'Domain unavailable' } : {},
  });
  await assert.rejects(h.run(), /deployment timeout.*iyf\.hackx64\.eu\.org/);
  assert.deepEqual(h.waits, [10, 10, 5]);
});

test('Cloudflare deployment waits for fresh data and security headers on the custom domain', async t => {
  const h = createHarness(t, {
    timeoutMs: 100,
    publicReply: ({ origin, file, poll, body, headers }) => {
      if (origin !== CANONICAL_ORIGIN) return {};
      if (poll === 0 && file === 'data/shows.json') return { body: `${body}\n旧版本` };
      if (poll === 1 && file === 'index.html') return { headers: { ...headers, 'x-frame-options': 'SAMEORIGIN' } };
      return {};
    },
  });
  assert.deepEqual(await h.run(), { lastUpdated: LAST_UPDATED, files: 7, origin: PAGES_ORIGIN, verifiedOrigins: VERIFIED_ORIGINS });
  assert.deepEqual(h.waits, [10, 10]);
});

test('Cloudflare deployment rejects a custom-domain TLS or network failure', async t => {
  const h = createHarness(t, {
    publicReply: ({ origin }) => origin === CANONICAL_ORIGIN ? { error: new Error('TLS verification failed') } : {},
  });
  await assert.rejects(h.run(), /deployment timeout/);
  assert.ok(!h.logs.some(message => message.includes('production matches')));
});

test('Cloudflare deployment identifies stale file hashes without repeating unchanged diagnostics', async t => {
  const h = createHarness(t, { publicReply: ({ file }) => file === 'data/shows.json' ? { body: '{}' } : {} });
  await assert.rejects(h.run(), error => {
    for (const origin of VERIFIED_ORIGINS) assert.ok(error.message.includes(`${origin} data/shows.json: content hash mismatch`));
    assert.ok(error.message.includes(`expected ${digest(h.files.get('data/shows.json'))}`));
    assert.ok(error.message.includes(`received ${digest('{}')}`));
    return true;
  });
  assert.equal(h.logs.filter(message => message.startsWith('Cloudflare verification pending:')).length, 1);
  assert.deepEqual(h.waits, [10, 10, 5]);
});

test('Cloudflare deployment reports HTTP statuses and all failed header names without exposing response contents', async t => {
  const h = createHarness(t, {
    publicReply: ({ origin, file, headers }) => {
      if (origin !== CANONICAL_ORIGIN) return {};
      if (file === 'robots.txt') return { status: 503, body: HOOK_URL };
      if (file !== 'index.html') return {};
      return { headers: Object.fromEntries(Object.keys(headers).map(name => [name, HOOK_URL])) };
    },
  });
  await assert.rejects(h.run(), error => {
    assert.ok(error.message.includes(`${CANONICAL_ORIGIN} robots.txt: HTTP 503 (expected 200)`));
    for (const name of ['content-type', 'x-content-type-options', 'x-frame-options', 'content-security-policy', 'cache-control']) {
      assert.ok(error.message.includes(name), error.message);
    }
    assert.ok(!error.message.includes(HOOK_URL));
    return true;
  });
  assert.ok(!h.logs.some(message => message.includes(HOOK_URL)));
});

test('Cloudflare deployment records changed failures and includes only the latest differences at timeout', async t => {
  const h = createHarness(t, {
    publicReply: ({ file, poll }) => file === 'data/shows.json'
      ? poll === 0 ? { body: '{}' } : { status: 503 } : {},
  });
  await assert.rejects(h.run(), error => {
    assert.match(error.message, /data\/shows\.json: HTTP 503 \(expected 200\)/);
    assert.doesNotMatch(error.message, /content hash mismatch/);
    return true;
  });
  assert.equal(h.logs.filter(message => message.startsWith('Cloudflare verification pending:')).length, 2);
});

test('Cloudflare network diagnostics redact raw errors and include only known transport codes', async t => {
  for (const code of ['ENOTFOUND', HOOK_URL]) {
    const cause = Object.assign(new Error(`sensitive cause ${HOOK_URL}`), { code });
    const error = new Error(`sensitive request ${HOOK_URL}`, { cause });
    const h = createHarness(t, {
      publicReply: ({ origin, file }) => origin === CANONICAL_ORIGIN && file === 'js/app.js' ? { error } : {},
    });
    await assert.rejects(h.run(), rejection => {
      assert.ok(rejection.message.includes(`${CANONICAL_ORIGIN} js/app.js: request failed`));
      assert.equal(rejection.message.includes('(ENOTFOUND)'), code === 'ENOTFOUND');
      assert.equal(rejection.cause, undefined);
      assert.doesNotMatch(`${rejection.message}\n${h.logs.join('\n')}`, /sensitive|unit-test-secret-token|deploy_hooks/);
      return true;
    });
  }
});

test('Cloudflare deployment distinguishes request timeouts without leaking their error messages', async t => {
  const error = Object.assign(new Error(HOOK_URL), { name: 'TimeoutError' });
  const h = createHarness(t, {
    publicReply: ({ file }) => file === 'css/style.css' ? { error } : {},
  });
  await assert.rejects(h.run(), /css\/style\.css: request timed out/);
  assert.ok(!h.logs.some(message => message.includes(HOOK_URL)));
});

test('Cloudflare deployment compares exact bytes even when text decoding would hide a BOM', async t => {
  const h = createHarness(t, {
    publicReply: ({ file, body }) => file === 'css/style.css'
      ? { body: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body)]) } : {},
  });
  await assert.rejects(h.run(), /css\/style\.css: content hash mismatch/);
  assert.ok(!h.logs.some(message => message.includes('production matches')));
});

test('origin/main lookup retries transient git ls-remote failures with a fixed backoff', async () => {
  const sha = 'a'.repeat(40);
  const sleeps = [];
  let calls = 0;
  const run = async (command, args) => {
    assert.equal(command, 'git');
    assert.deepEqual(args, ['ls-remote', '--exit-code', 'origin', 'refs/heads/main']);
    if (++calls < 3) throw new Error('transient network failure');
    return { stdout: `${sha}\trefs/heads/main\n` };
  };
  assert.equal(await readOriginMainSha({ run, sleep: async ms => { sleeps.push(ms); } }), sha);
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [2000, 2000]);
});

test('origin/main lookup still fails after three unsuccessful attempts', async () => {
  const sleeps = [];
  let calls = 0;
  const run = async () => { calls++; throw new Error('remote unavailable'); };
  await assert.rejects(readOriginMainSha({ run, sleep: async ms => { sleeps.push(ms); } }), /remote unavailable/);
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [2000, 2000]);

  calls = 0;
  const malformed = async () => { calls++; return { stdout: 'not a ref\n' }; };
  await assert.rejects(readOriginMainSha({ run: malformed, sleep: async () => {} }), /no origin\/main commit/);
  assert.equal(calls, 3);
});

test('Cloudflare verification rejects a canonical redirect to the Pages host', async t => {
  const h = createHarness(t, { publicReply: ({ origin }) => origin === CANONICAL_ORIGIN
    ? { status: 301, headers: { location: PAGES_ORIGIN } } : {} });
  await assert.rejects(h.run(), /HTTP 301/u);
  assert.ok(h.calls.slice(1).every(call => call.options.redirect === 'manual'));
});

test('read-only probe checks details and never calls the deploy hook', async t => {
  const h = createHarness(t);
  const result = await h.run({ probeOnly: true, hookUrl: undefined, artifactSha: ARTIFACT_SHA, readMainSha: async () => ARTIFACT_SHA });
  assert.equal(result.verifiedOrigins.length, 2);
  assert.equal(h.calls.filter(x => x.address.endsWith('/data/details.json')).length, 2);
  assert.ok(h.calls.every(x => x.options.method !== 'POST'));
  const stale = createHarness(t, { publicReply: ({ file }) => file === 'data/details.json' ? { status: 404 } : {} });
  await assert.rejects(stale.run({ probeOnly: true, hookUrl: undefined }), /data\/details\.json: HTTP 404/);
  assert.deepEqual(stale.waits, []);
});
