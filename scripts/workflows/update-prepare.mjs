#!/usr/bin/env node
// scripts/workflows/update-prepare.mjs - task `update-prepare` of `teamwain-lib-update.yml` (T31a, #645): decides whether the new version is rendered for a pull request with the whole `sync`.
// Runs WITHOUT the update token. Output `ok=true` + `target=<exact tag vX.Y.Z>` only when (a) the project has the optional token (a boolean from the workflow, never its value),
// (b) the latest release has an exact tag and (c) some exact pin of the checkout or the version in `.teamwain/manifest.json` is older (T262: Dependabot moved only the pins). Anything else: no output, exit 0 (the update step then does what it did before).
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fetchLatest } from './update.mjs';
import { readWorkflows } from '#core/update/workflow-files.mjs';
import { classifyProject, manifestVersion } from '#core/update/installed.mjs';

export async function run({ env = process.env, fetchImpl, out = console.log, setOutput } = {}) {
  if (env.HAS_UPDATE_TOKEN !== 'true') { out('update-prepare: no update token, the full sync is not prepared'); return 0; }
  const release = await fetchLatest(fetchImpl);
  if (!release) { out('::warning::update-prepare: the latest release cannot be read'); return 0; }
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  const pins = classifyProject(readWorkflows(root), release.tag, manifestVersion(root), { warn: (text) => out(`::warning::update-prepare: ${text}`) });
  if (pins.status !== 'outdated') { out('update-prepare: nothing to update'); return 0; }
  setOutput?.('ok', 'true');
  setOutput?.('target', release.tag);
  out(`update-prepare: ${release.tag} will be rendered without the token`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_OUTPUT;
  process.exitCode = await run({ setOutput: file ? (k, v) => appendFileSync(file, `${k}=${v}\n`) : undefined });
}
