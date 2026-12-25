#!/usr/bin/env node
// scripts/workflows/takeover-compare.mjs - the task `takeover-compare` of `teamwain-lib-takeover-compare.yml` (T94g2, #922): compares the ONE pull request that was just closed with what Teamwain would have decided
// and writes the answer to the summary of the run. Reads only (the reader of core/takeover/replay refuses everything but GET). The number comes from the event payload, the rules from the checked-out default branch.
// Exit codes: 0 = compared, or a ::warning:: when it could not be (a red run on a pull request would look like a failed check of the project), 2 = the workflow is wired wrongly (no config, another repository, no token, no number).
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadProjectConfig } from '#core/config/index.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { redactSecrets } from '#core/redact/index.mjs';
import { CompareError, compareProject } from '#core/takeover/replay/replay.mjs';
import { compareLines } from '#core/takeover/replay/texts.mjs';

const fail = (out, why) => { out(`::error::takeover-compare: ${why}`); return 2; };
const oneLine = (e, token) => redactSecrets(String(e?.message ?? e).replaceAll(token, '[redacted]'), { marker: '[redacted]' }).split('\n')[0].slice(0, 200);

/** @param {{ env?: object, out?: (line: string) => void, summary?: (text: string) => void, fetchImpl?: typeof fetch, backoffMs?: number }} o injected by the tests @returns {Promise<number>} */
export async function run({ env = process.env, out = console.log, summary = () => {}, fetchImpl, backoffMs } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  let config;
  try { config = loadProjectConfig(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
  const { repo } = config.project;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${repo}`);
  if (config.takeover?.compare !== 'on') { out('takeover-compare: takeover.compare is not "on", nothing to do'); return 0; }
  if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
  let pull;
  try { pull = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? '', 'utf8')).pull_request?.number; } catch { return fail(out, 'the event payload (GITHUB_EVENT_PATH) cannot be read'); }
  if (!Number.isSafeInteger(pull) || pull < 1) return fail(out, 'the event has no pull request number');

  const lang = pickLanguage({ config });
  const say = (key, vars) => t(`takeover.compare.${key}`, vars, lang);
  let lines;
  try {
    const report = await compareProject({ root, token: env.GITHUB_TOKEN, pull, fetchImpl, backoffMs });
    lines = compareLines(report, lang);
    if (!report.complete) out('::warning::takeover-compare: not compared, the limit of GitHub is nearly used up');
  } catch (e) {
    const why = e instanceof CompareError ? say(`error.${e.code}`, e.vars) : say('error.failed', { why: oneLine(e, env.GITHUB_TOKEN) });
    out(`::warning::takeover-compare: ${why}`);
    lines = [say('titlePull', { number: pull }), why];
  }
  for (const l of lines) out(l);
  const [title, ...rest] = lines;
  summary(`### ${title}\n\n${rest.map((l) => `- ${l}`).join('\n')}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
