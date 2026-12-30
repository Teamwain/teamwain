#!/usr/bin/env node
// scripts/workflows/setup-check.mjs - the task `setup-check` of `teamwain-lib-setup-check.yml` (T9h, #250): verifies the installation checklist of the project and rewrites its issue.
//   node scripts/workflows/run-task.mjs setup-check
// The token is the one of the workflow (`GITHUB_TOKEN`, `issues: write` + `contents: read`): what it cannot verify (environments, secrets, rulesets, admin rights) stays ⚠️, never a false ✅
// (core/setup/checklist.mjs `limited`). A closed checklist issue = finished: nothing is read or written. Project data come from TEAMWAIN_PROJECT_ROOT / GITHUB_WORKSPACE.
// Exit codes: 0 = ok / finished / a write refused by GitHub (a ::warning::, a daily red run would only train people to ignore it), 2 = bad input (no token, repo mismatch, no config).
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { DEFAULT_LANGUAGE, isLanguage } from '#core/i18n/index.mjs';
import { loadProject } from '#core/init/project.mjs';
import { runSetupCheck } from '#core/setup/checklist.mjs';

/**
 * @param {{ env?: object, client?: { call: Function }, out?: (line: string) => void, summary?: (text: string) => void }} o  `client` / `out` are injected by the tests
 * @returns {Promise<number>} the exit code
 */
export async function run({ env = process.env, client, out = console.log, summary } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  let project;
  try { project = loadProject(root); } catch (e) { out(`::error::setup-check: ${String(e.message).split('\n')[0]}`); return 2; }
  const { config, releaseTrain } = project;
  const repo = config.project.repo;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== repo.toLowerCase()) { out(`::error::setup-check: this run is in ${env.GITHUB_REPOSITORY}, the config is for ${repo}`); return 2; }
  let gh = client;
  if (!gh) {
    if (!env.GITHUB_TOKEN) { out('::error::setup-check: GITHUB_TOKEN is missing'); return 2; }
    gh = ghClient({ token: env.GITHUB_TOKEN, repo });
  }
  const lang = isLanguage(config.project?.language) ? config.project.language : DEFAULT_LANGUAGE;
  try {
    const r = await runSetupCheck({ api: (m, p, b) => gh.call(m, p, b), config, releaseTrain, root, lang });
    for (const l of r.lines) out(l);
    summary?.(`### teamwain setup check (${r.action})\n\n${r.lines.map((l) => `- ${l}`).join('\n')}\n`);
    return 0;
  } catch (e) {
    const why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
    out(`::warning::setup-check: the checklist issue was not updated (${why}). The workflow needs \`issues: write\` and \`contents: read\`.`);
    summary?.(`### teamwain setup check\n\nThe checklist issue was not updated: ${why}\n`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
