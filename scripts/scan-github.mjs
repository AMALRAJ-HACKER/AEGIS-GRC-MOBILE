#!/usr/bin/env node
/**
 * Local GitHub deterministic check runner (no database access, no token logging).
 *
 * Required env:
 *   GH_OWNER=...
 *   GH_REPO=...
 * Optional env:
 *   GH_ORG=...     (defaults to GH_OWNER)
 *   GH_TOKEN=...   (transient read-only token; never stored or logged)
 *
 * Prerequisite: run `npx tsc -p tsconfig.test.json` (or `npm test`) so
 * `.cache/test-build/src/lib/checkEngine` is compiled.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const compiledEnginePath = path.join(rootDir, '.cache/test-build/src/lib/checkEngine/index.js');

if (!fs.existsSync(compiledEnginePath)) {
  console.error('Check engine build not found. Run `npx tsc -p tsconfig.test.json` first.');
  process.exit(1);
}

const owner = (process.env.GH_OWNER || '').trim();
const repo = (process.env.GH_REPO || '').trim();
const org = (process.env.GH_ORG || owner).trim();
const token = (process.env.GH_TOKEN || '').trim();

if (!owner || !repo || !token) {
  console.error('Missing required environment variables: GH_OWNER, GH_REPO, and GH_TOKEN (anonymous GitHub scans are disabled).');
  process.exit(1);
}

const require = createRequire(import.meta.url);
const { fetchGitHubCheckPayload, redactGitHubSecrets, runChecks } = require(compiledEnginePath);

async function main() {
  const payload = await fetchGitHubCheckPayload({ owner, repo, org, token });
  const output = runChecks({
    organizationId: 'local-cli',
    source: 'github',
    accountRepoId: `${owner}/${repo}`,
    rawPayload: payload,
  });

  console.log(`Target: ${owner}/${repo} | Evidence SHA-256: ${output.evidence.sha256_hash}`);
  for (const row of output.results) {
    console.log(`${row.check_id} (${row.control_code}, v${row.rule_version}): ${row.result} — ${redactGitHubSecrets(row.reason)}`);
  }
}

main().catch((err) => {
  console.error(redactGitHubSecrets(String(err?.message ?? err)));
  process.exit(1);
});
