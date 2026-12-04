import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deployCloudflare } from './deploy-cloudflare.mjs';
import { verifyGitHubPages } from './verify-github-pages.mjs';

// A fresh-data schedule is a no-op only after verifying both independent deployments.
// No credentials or writes. A mismatch, network error, or newer main keeps publishing enabled.
export async function checkPublishedArtifacts({
  artifactSha, backupRoot, cloudflare = deployCloudflare, backup = verifyGitHubPages, log = console.log,
} = {}) {
  if (!/^[a-f0-9]{40}$/u.test(artifactSha || '') || !backupRoot) return false;
  const results = await Promise.allSettled([
    Promise.resolve().then(() => cloudflare({ probeOnly: true, artifactSha, timeoutMs: 35_000, log })),
    Promise.resolve().then(() => backup({ probeOnly: true, outputRoot: backupRoot, timeoutMs: 25_000, log })),
  ]);
  const [primary, secondary] = results;
  return primary.status === 'fulfilled' && primary.value?.verifiedOrigins?.length === 2 &&
    secondary.status === 'fulfilled' && Boolean(secondary.value?.url);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const matched = await checkPublishedArtifacts({
    artifactSha: process.env.ARTIFACT_SHA, backupRoot: process.argv[2],
  });
  appendFileSync(process.env.GITHUB_OUTPUT, `matched=${matched}\n`);
  const message = matched
    ? 'Skipped scraping and redeploying: the exact artifact is already verified on Cloudflare and GitHub Pages.'
    : 'The exact artifact could not be verified on both hosts; continuing normal deployment without scraping.';
  console.log(`::notice::${message}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${message}\n`);
}
