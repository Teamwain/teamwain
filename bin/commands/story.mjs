// bin/commands/story.mjs — `teamwain story [--repo owner/name] [--issue N] [--json] [--dir P] [--language en|cs|de]` (T131, #1287): how long an app took, how often the work came back, how often a person had to step in. Reads GitHub only (GH_TOKEN), writes nothing.
// Prints numbers, never a text, a name or a file. Exit: 0 done (also with numbers that are not known), 1 GitHub did not answer, 2 bad usage / no project / no such issue.
import { CONFIG_FILE, loadProjectConfig } from '#core/config/index.mjs';
import { approvalAppId } from '#core/approval/overview-app.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';
import { loadStory } from '#core/story/load.mjs';
import { storyLines } from '#core/story/report.mjs';
import { buildStory } from '#core/story/story.mjs';
import { clientOf, parse, prNumber, rootOf } from './common.mjs';

export const USAGE = 'teamwain story [--repo owner/name] [--issue N] [--json] [--dir P] [--language en|cs|de]';
const OPTIONS = { repo: { type: 'string' }, issue: { type: 'string' }, json: { type: 'boolean', default: false }, language: { type: 'string' } };
const REPO = /^[A-Za-z0-9-]{1,39}\/(?!\.{1,2}$)[\w.-]{1,100}$/;
const DATA = Object.freeze({ train: ['releaseTrain', 'deploy/release-train.json'], wq: ['workQueue', 'deploy/work-queue.json'] });

/** A JSON file of the default branch; null = it is not there. */
async function jsonOf(client, path) {
  try { return JSON.parse(Buffer.from(String((await client.call('GET', `/contents/${path.split('/').map(encodeURIComponent).join('/')}`))?.content ?? ''), 'base64').toString('utf8')); } catch (err) { if (err?.status === 404) return null; throw err; }
}

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values = {}, positionals = [], error } = parse(argv, OPTIONS), issue = values.issue === undefined ? null : prNumber(values.issue);
  const wrong = error ?? (positionals.length ? `unknown argument: ${positionals.join(' ')}` : values.repo !== undefined && !REPO.test(values.repo) ? '--repo owner/name expected' : values.issue !== undefined && !issue ? '--issue: a number expected' : values.language && !isLanguage(values.language) ? `unknown language: ${values.language}` : null);
  if (wrong) { write(`${wrong}\nusage: ${USAGE}`); return 2; }
  let local = null;
  try { local = loadProjectConfig(rootOf(values, env)); } catch { /* with --repo no project has to be here */ }
  const repo = values.repo ?? local?.project?.repo;
  let lang = values.language ?? pickLanguage({ config: local ?? undefined });
  if (!repo) { write(t('story.noProject', { file: CONFIG_FILE }, lang)); return 2; }
  if (!deps.gh && !env.GH_TOKEN) { write(t('story.noToken', {}, lang)); return 2; }
  try {
    const client = clientOf(deps, env, repo), config = await jsonOf(client, CONFIG_FILE); // the rules of the project the story is about, not of the folder we stand in
    if (!config) { write(t('story.noProject', { file: CONFIG_FILE }, lang)); return 2; }
    lang = values.language ?? pickLanguage({ config });
    const [train, wq] = await Promise.all(Object.values(DATA).map(([key, path]) => jsonOf(client, config.files?.[key] ?? path)));
    const data = await loadStory(client, { issue, config, train: train ?? {}, wq: wq ?? undefined });
    if (!data) { write(t('story.noIssue', { n: issue }, lang)); return 2; }
    const story = buildStory(data, { actors: config.trust?.actors ?? [], approvalAppId: approvalAppId(config.trust), wq: wq ?? undefined, now: deps.now ?? Date.now() });
    for (const line of values.json ? [JSON.stringify(story, null, 2)] : storyLines(story, lang)) write(line);
    return 0;
  } catch (err) { if (err?.status === 401) { write(t('story.noToken', {}, lang)); return 2; } write(t('story.failed', { status: Number.isInteger(err?.status) ? `HTTP ${err.status}` : '-' }, lang)); return 1; } // never the message: it can quote what GitHub returned
}
