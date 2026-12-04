import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const hash = value => createHash('sha256').update(value).digest('hex');
const runGit = promisify(execFile);
const pagesOrigin = 'https://iyf-5l7.pages.dev';
const productionOrigins = [pagesOrigin, 'https://iyf.hackx64.eu.org'];
const TRANSPORT_ERROR_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
]);

function requestFailure(error, signal) {
  if (signal?.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'request timed out';
  const code = error?.cause?.code ?? error?.code;
  return `request failed${TRANSPORT_ERROR_CODES.has(code) ? ` (${code})` : ''}`;
}

function validateHook(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('CLOUDFLARE_DEPLOY_HOOK is missing or invalid'); }
  if (url.origin !== 'https://api.cloudflare.com' || url.username || url.password || url.search || url.hash
    || !/^\/client\/v4\/pages\/webhooks\/deploy_hooks\/[\w-]+$/.test(url.pathname)) {
    throw new Error('CLOUDFLARE_DEPLOY_HOOK must be a Cloudflare Pages deploy hook');
  }
  return url.href;
}

const isCommitSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);

// GitHub 偶发的网络抖动不应让发布前后的 main 核对直接失败：最多尝试 3 次，间隔 2 秒，全部失败仍抛错。
export async function readOriginMainSha({
  run = runGit, attempts = 3, backoffMs = 2_000,
  sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms)),
} = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const { stdout } = await run('git', ['ls-remote', '--exit-code', 'origin', 'refs/heads/main'], {
        timeout: 10_000,
      });
      const sha = /^([a-f0-9]{40})\trefs\/heads\/main$/u.exec(String(stdout).trimEnd())?.[1];
      if (sha) return sha;
      lastError = new Error('git ls-remote returned no origin/main commit');
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts) await sleep(backoffMs);
  }
  throw lastError;
}

// HTTP 列表里的 quoted-string 可含逗号和转义引号，扩展参数不能伪造其他指令。
function splitHeaderList(value) {
  const parts = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === ',') { parts.push(value.slice(start, index)); start = index + 1; }
  }
  if (quoted || escaped) return null;
  parts.push(value.slice(start));
  return parts;
}

// RFC 9111 §5.2：名字大小写不敏感；bare no-cache 才要求整份响应重新验证。
// https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2
function parseCacheControl(value) {
  const parts = splitHeaderList(value || '');
  if (!parts) return null;
  const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;
  const trim = text => text.replace(/^[\t ]+|[\t ]+$/gu, '');
  const directives = [];
  for (const part of parts) {
    const text = trim(part);
    if (!text) continue;
    const separator = text.indexOf('=');
    const name = trim(separator < 0 ? text : text.slice(0, separator));
    if (!token.test(name)) return null;
    let argument = separator < 0 ? null : trim(text.slice(separator + 1));
    if (argument !== null && !token.test(argument)) {
      if (!/^"(?:[\t\x20-\x21\x23-\x5b\x5d-\x7e\x80-\xff]|\\[\t\x20-\x7e\x80-\xff])*"$/u.test(argument)) return null;
      argument = argument.slice(1, -1).replace(/\\(.)/gu, '$1');
    }
    directives.push({ name: name.toLowerCase(), argument });
  }
  return directives;
}

function preventsFraming(value) {
  // CSP 的逗号总是分隔策略（引号也不例外）；每个策略只认首条同名指令。
  // 首条值含非 ASCII 时也占用名称，不能跳过后再采信重复指令。
  // https://www.w3.org/TR/CSP3/#parse-serialized-policy
  return (value || '').split(',').some(policy => {
    for (const part of policy.split(';')) {
      const tokens = part.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/gu, '').split(/[\t\n\f\r ]+/u);
      if (tokens[0].toLowerCase() === 'frame-ancestors') {
        return tokens.length === 2 && tokens[1].toLowerCase() === "'none'";
      }
    }
    return false;
  }) || false;
}

export async function deployCloudflare({
  hookUrl, outputRoot = 'site', fetchImpl = fetch, artifactSha, readMainSha = () => readOriginMainSha(),
  delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms)),
  now = Date.now, timeoutMs = 600_000, pollIntervalMs = 10_000, log = console.log, probeOnly = false,
} = {}) {
  if (artifactSha !== undefined && !isCommitSha(artifactSha)) throw new Error('ARTIFACT_SHA must be a full commit SHA');
  const hook = probeOnly ? null : validateHook(hookUrl);
  const read = file => readFileSync(resolve(outputRoot, file));
  const index = read('index.html').toString('utf8');
  const assetUrls = new Map([...index.matchAll(/(?:href|src)="((css\/style|js\/app)\.([a-f0-9]{12})\.(css|js))"/g)]
    .map(m => [`${m[2]}.${m[4]}`, `/${m[1]}`]));
  if (assetUrls.size !== 2) throw new Error('Validated artifact is missing versioned CSS/JS URLs');
  for (const [file, path] of assetUrls) {
    if (!['css/style.css', 'js/app.js'].includes(file) ||
      !path.includes(`.${hash(read(path.slice(1))).slice(0, 12)}.`)) {
      throw new Error('Validated artifact asset filename does not match its contents');
    }
  }
  const expected = [
    ['index.html', ['text/html']],
    ['css/style.css', ['text/css']],
    ['js/app.js', ['text/javascript', 'application/javascript']],
    ['data/shows.json', ['application/json']],
    ['data/details.json', ['application/json']],
    ['robots.txt', ['text/plain']],
    ['404.html', ['text/html']],
  ].map(([file, contentTypes]) => ({
    file, contentTypes, digest: hash(read(assetUrls.get(file)?.slice(1) || file)),
    path: file === 'index.html' ? '/' : file === '404.html' ? '/__deployment_404_check__' : assetUrls.get(file) || `/${file}`,
    status: file === '404.html' ? 404 : 200,
  }));
  const lastUpdated = JSON.parse(read('data/shows.json').toString('utf8')).lastUpdated;

  const readSupersedingMainSha = async () => {
    if (artifactSha === undefined) return null;
    let mainSha;
    try { mainSha = await readMainSha(); } catch {}
    if (!isCommitSha(mainSha)) throw new Error('Could not confirm the current origin/main commit');
    return mainSha === artifactSha ? null : mainSha;
  };
  const reportSuperseded = (mainSha, phase) => {
    log(`::notice::Cloudflare artifact ${artifactSha} was superseded by main at ${mainSha} ${phase}.`);
    return { superseded: true, artifactSha, mainSha };
  };
  // Cloudflare Hook 自行读取 main，Actions 产物仅用于比对。触发前核对产物提交与远端 main。
  const supersedingBeforeTrigger = await readSupersedingMainSha();
  if (supersedingBeforeTrigger) return reportSuperseded(supersedingBeforeTrigger, 'before the build was requested');

  if (!probeOnly) {
    let trigger;
    try { trigger = await fetchImpl(hook, { method: 'POST', signal: AbortSignal.timeout(25_000) }); }
    catch { throw new Error('Cloudflare deployment trigger could not be reached'); }
    if (!trigger.ok) throw new Error(`Cloudflare deployment trigger returned HTTP ${trigger.status}`);
    const result = await trigger.json().catch(() => null);
    if (result?.success === false) throw new Error('Cloudflare rejected the deployment trigger');
    log('Cloudflare build requested; waiting for the published files to match the validated artifact.');
  }

  const deadline = now() + timeoutMs;
  let lastFailures = ['verification deadline expired before a complete polling round'];
  let previousFailureSummary = '';
  let onlyDigestMismatches = false;
  let round = 0;
  const unresolvedFailures = new Map();
  while (now() < deadline) {
    round++;
    const readyOrigins = new Set();
    const verify = async (origin, item) => {
      const failure = reason => ({ reason });
      let signal;
      try {
        const remaining = deadline - now();
        if (remaining <= 0) return failure('verification deadline expired');
        signal = AbortSignal.timeout(Math.min(25_000, Math.ceil(remaining)));
        const response = await fetchImpl(`${origin}${item.path}`, { signal, cache: 'no-store', redirect: 'manual' });
        if (response.status !== item.status) {
          // 轮询期间旧部署会持续返回非预期状态；释放未读正文，避免连接堆积到截止时间。
          await response.body?.cancel?.().catch(() => {});
          return failure(`HTTP ${response.status} (expected ${item.status})`);
        }
        const digest = hash(Buffer.from(await response.arrayBuffer()));
        if (item.file === 'index.html' && digest === item.digest) readyOrigins.add(origin);
        const failedHeaders = [];
        const contentType = response.headers.get('content-type')?.split(';', 1)[0].replace(/^[\t\n\r ]+|[\t\n\r ]+$/gu, '').toLowerCase();
        const cacheDirectives = parseCacheControl(response.headers.get('cache-control'));
        if (!item.contentTypes.includes(contentType)) failedHeaders.push('content-type');
        if (item.file === 'index.html') {
          if (response.headers.get('x-content-type-options') !== 'nosniff') failedHeaders.push('x-content-type-options');
          if (response.headers.get('x-frame-options') !== 'DENY') failedHeaders.push('x-frame-options');
          if (!preventsFraming(response.headers.get('content-security-policy'))) failedHeaders.push('content-security-policy');
        }
        if (['index.html', 'data/shows.json', 'data/details.json'].includes(item.file)
          && !cacheDirectives?.some(directive => directive.name === 'no-cache' && directive.argument === null)) failedHeaders.push('cache-control');
        if (['css/style.css', 'js/app.js'].includes(item.file)) {
          const bare = name => cacheDirectives?.some(directive => directive.name === name && directive.argument === null);
          const maxAges = cacheDirectives?.filter(directive => directive.name === 'max-age') || [];
          if (!bare('public') || !bare('immutable') || maxAges.length !== 1 ||
            !/^\d+$/u.test(maxAges[0].argument || '') || Number(maxAges[0].argument) < 31536000 ||
            cacheDirectives?.some(directive => ['no-cache', 'no-store', 'private'].includes(directive.name))) {
            failedHeaders.push('cache-control');
          }
        }
        // 内容不同的响应也必须先判定响应头，避免将响应头故障归为单纯的版本差异。
        if (failedHeaders.length) return failure(`missing or invalid headers (${failedHeaders.join(', ')})`);
        if (digest !== item.digest) {
          return { digestMismatch: true, reason: `content hash mismatch (expected ${item.digest.slice(0, 12)}, received ${digest.slice(0, 12)})` };
        }
        return null;
      } catch (error) { return failure(requestFailure(error, signal)); }
    };
    const check = async (origin, item) => {
      const label = `${origin} ${item.file}`;
      const result = await verify(origin, item);
      if (result && !result.digestMismatch) unresolvedFailures.set(label, `${label}: ${result.reason}`);
      else unresolvedFailures.delete(label);
      return result?.digestMismatch ? `${label}: ${result.reason}` : null;
    };
    // 先确认两个域名的首页都已切到本次版本，避免在旧部署上提前请求未来的资源地址。
    const homepage = expected.find(item => item.file === 'index.html');
    const homeChecks = await Promise.all(productionOrigins.map(origin => check(origin, homepage)));
    const checks = readyOrigins.size !== productionOrigins.length ? homeChecks : [
      ...homeChecks,
      ...await Promise.all(productionOrigins.flatMap(origin => expected.filter(item => item !== homepage).map(item => check(origin, item)))),
    ];
    const digestFailures = checks.filter(Boolean);
    // 首页切换版本后可能暂不复查资源；仍保留这些资源上次确认的 HTTP 或响应头故障。
    lastFailures = [...digestFailures, ...[...unresolvedFailures.values()].sort()];
    onlyDigestMismatches = digestFailures.length > 0 && unresolvedFailures.size === 0;
    if (now() >= deadline) {
      if (!lastFailures.length) lastFailures = ['matching files arrived after the verification deadline'];
      break;
    }
    if (!lastFailures.length) {
      // 触发后第一轮就完全一致，说明线上原本就是这些字节（例如跳过抓取的运行），新构建不可能这么快完成。
      // 这只证明线上内容正确，不能证明本次 Hook 触发的构建成功；以 notice 标明，避免误读为构建已验收。
      if (round === 1 && !probeOnly) log('::notice::线上内容已与产物一致；本次 Cloudflare 构建是否成功无法从内容判断。');
      log(`Cloudflare production matches the validated artifact (lastUpdated: ${lastUpdated}).`);
      return { lastUpdated, files: expected.length, origin: pagesOrigin, verifiedOrigins: [...productionOrigins] };
    }
    // 仅记录受控状态、摘要和头名称；正文、头值与原始异常可能包含凭据。
    const summary = lastFailures.join('; ');
    if (summary !== previousFailureSummary) {
      log(`Cloudflare verification pending: ${summary}`);
      previousFailureSummary = summary;
    }
    if (probeOnly) break;
    await delay(Math.min(pollIntervalMs, Math.max(0, deadline - now())));
  }
  // 只在确认 main 已推进且最后一轮只有内容差异时，返回已被取代的结果。产物匹配才算验收通过。
  if (onlyDigestMismatches && !probeOnly) {
    const supersedingAfterTrigger = await readSupersedingMainSha().catch(() => null);
    if (supersedingAfterTrigger) return reportSuperseded(supersedingAfterTrigger, 'during verification');
  }
  throw new Error(`Cloudflare production did not match the validated artifact before the deployment timeout (${productionOrigins.join(', ')}). Last verification differences: ${lastFailures.join('; ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  deployCloudflare({ hookUrl: process.env.CLOUDFLARE_DEPLOY_HOOK, artifactSha: process.env.ARTIFACT_SHA }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
