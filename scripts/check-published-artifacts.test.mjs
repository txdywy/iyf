import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPublishedArtifacts } from './check-published-artifacts.mjs';

const base = {
  artifactSha: '1'.repeat(40), backupRoot: 'test-backup',
  cloudflare: async options => {
    assert.equal(options.probeOnly, true);
    assert.equal(options.artifactSha, '1'.repeat(40));
    return { verifiedOrigins: ['primary', 'alias'] };
  },
  backup: async options => {
    assert.equal(options.probeOnly, true);
    assert.equal(options.outputRoot, 'test-backup');
    return { url: 'backup' };
  },
};
test('only both verified deployments can suppress repeat publishing', async () => {
  assert.equal(await checkPublishedArtifacts(base), true);
  assert.equal(await checkPublishedArtifacts({ ...base, artifactSha: '' }), false);
  assert.equal(await checkPublishedArtifacts({ ...base, cloudflare: () => ({ superseded: true }) }), false);
  assert.equal(await checkPublishedArtifacts({ ...base, cloudflare: () => ({ verifiedOrigins: ['only one'] }) }), false);
  assert.equal(await checkPublishedArtifacts({ ...base, backup: () => { throw new Error('timed out'); } }), false);
});
