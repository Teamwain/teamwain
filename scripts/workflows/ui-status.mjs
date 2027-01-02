#!/usr/bin/env node
// scripts/workflows/ui-status.mjs - the task `ui-status` of `templates/workflows/deploy-pages.yml` (T10e, #259): puts the dashboard into the slot folder that deploy-pages publishes as `teamwain/`.
//   node scripts/workflows/run-task.mjs ui-status
// It copies the page files (`ui/`) into `adapterOptions.deploy-pages.uiDir` (default `.teamwain/ui`) of the CHECKOUT (never committed) and writes `status.json` next to them: the checklist verified with the
// token of the workflow (what it cannot see stays ⚠️, never a false ✅) and the human sentences of the open tasks. The token is `issues: read` + `pull-requests: read` + `contents: read`; no secret is read.
// It NEVER fails the run: a site without a fresh status is better than no site (a `::warning::`, exit 0). Exit 2 only for a missing config.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultResolver } from '#adapters/deploy-pages/lib/domain.mjs';
import { resolveOptions } from '#adapters/deploy-pages/lib/options.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { loadProject } from '#core/init/project.mjs';
import { buildStatus, validateStatus } from '#core/ui/status.mjs';
import { copyUi } from '#core/ui/stage.mjs';

export const STATUS_FILE = 'status.json';

/** @param {{ env?: object, client?: { call: Function }, out?: (line: string) => void, now?: Date }} o `client` / `out` / `resolver` (DNS) are injected by the tests @returns {Promise<number>} */
export async function run({ env = process.env, client, out = console.log, now, resolver = defaultResolver() } = {}) {
  const root = resolve(env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd());
  let project; let uiDir;
  try { project = loadProject(root); uiDir = resolveOptions({ config: project.config }).uiDir; } catch (e) { out(`::error::ui-status: ${String(e.message).split('\n')[0]}`); return 2; }
  const dest = resolve(root, uiDir);
  try { copyUi(dest); } catch (e) { out(`::warning::ui-status: the dashboard files were not copied (${String(e.message).split('\n')[0].slice(0, 160)})`); return 0; }
  try {
    if (!client && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is missing');
    const gh = client ?? ghClient({ token: env.GITHUB_TOKEN, repo: project.config.project.repo });
    const status = await buildStatus({ api: (m, p, b) => gh.call(m, p, b), config: project.config, releaseTrain: project.releaseTrain, root, limited: true, source: 'workflow', now, resolver }); // T18c (#358): `resolver` only matters for the card "Custom domain"
    const problems = validateStatus(status);
    if (problems.length) throw new Error(problems[0]);
    mkdirSync(dest, { recursive: true });
    const tmp = join(dest, `.${STATUS_FILE}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(status, null, 2)}\n`, 'utf8');
    renameSync(tmp, join(dest, STATUS_FILE));
    out(`ui-status: ${uiDir}/${STATUS_FILE} written (${status.progress.done}/${status.progress.total} done, ${status.activity.length} in the queue)`);
  } catch (e) {
    out(`::warning::ui-status: no fresh status.json (${String(e?.message ?? e).split('\n')[0].slice(0, 200)}); the dashboard is published without it.`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await run();
