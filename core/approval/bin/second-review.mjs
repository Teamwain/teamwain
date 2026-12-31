#!/usr/bin/env node
// core/approval/bin/second-review.mjs — T240 (#1534): should the reviewer ask a second AI, wait for it, or use its answer. READ ONLY, prints one JSON (shape: `answer` in core/approval/second-review.mjs).
//   node core/approval/bin/second-review.mjs --repo <owner/name> --pr <N> --head <40 hex sha> --risk <A|B>
// GitHub is read with GH_TOKEN; without it, or when it is refused, through `gh` (a cloud session has only that), the same way as `teamwain touches-scope`.
// Run it from a copy of the default branch (TEAMWAIN_PROJECT_ROOT), never from the branch of the change: the settings decide whose answer counts.
// 🔴 A fault never stops the review: GitHub silent, unreadable settings = `unasked` and the reason. Exit: 0 decided (also `unasked`), 1 bad arguments.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ghCliClient } from '#bin/commands/touches-scope.mjs';
import { answer, before, decide } from '#core/approval/second-review.mjs';
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';

const TIMEOUT_MS = 20_000;
/** `ghCliClient` stops after 30 pages of 100 without a word. */
const CLI_LIST_MAX = 3000;

/** `fetch` that can only read and never waits for ever. */
export const readFetch = (fetchImpl = fetch) => async (url, init = {}) => {
  if ((init.method ?? 'GET') !== 'GET') throw new Error(`second-review is read only: ${init.method} refused`);
  return fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
};

export function parse(argv) {
  let v;
  try { ({ values: v } = parseArgs({ args: argv, options: { repo: { type: 'string' }, pr: { type: 'string' }, head: { type: 'string' }, risk: { type: 'string' } } })); } catch { return null; }
  const ok = /^[\w.-]+\/[\w.-]+$/.test(v.repo ?? '') && /^[1-9][0-9]{0,9}$/.test(v.pr ?? '') && /^[0-9a-f]{40}$/.test(v.head ?? '') && /^[AB]$/.test(v.risk ?? '');
  return ok ? v : null;
}

/**
 * The project data. The Dispatcher data only say which AIs work here and a project may have none. The copy the instructions make from the default branch holds only the config: when that names Dispatcher data
 * that are not there, `dispatchMissing` says so, because the one AI in the config may not be the only one. Then only the account or the description of the change may say who wrote it.
 */
export function loadData({ config = loadProjectConfig, file = loadProjectFile } = {}) {
  const c = config();
  if (!c.files?.dispatch) return { config: c };
  try { return { config: c, dispatch: file('dispatch') }; } catch { return { config: c, dispatchMissing: true }; }
}

/** Reads through the `gh` CLI. */
export function cliClient(repo, exec = execFileSync) {
  const gh = ghCliClient(repo, (cmd, args, opts) => exec(cmd, args, { ...opts, timeout: TIMEOUT_MS }));
  const paginate = async (path) => {
    const all = await gh.paginate(path);
    if (all.length >= CLI_LIST_MAX) throw new Error('the list is cut short');
    return all;
  };
  return { ...gh, paginate };
}

async function readChange(gh, pr) {
  const list = (path) => gh.paginate(path, { strict: true }); // a list cut short could hide our request or a newer answer
  const [change, reviews, reviewComments, comments] = await Promise.all([gh.call('GET', `/pulls/${pr}`), list(`/pulls/${pr}/reviews`), list(`/pulls/${pr}/comments`), list(`/issues/${pr}/comments`)]);
  return { pr: change, reviews, reviewComments, comments };
}

/** With the token, and through `gh` when there is none or GitHub refuses it. */
async function readGitHub({ repo, pr, token, fetchImpl, exec }) {
  if (token) {
    try { return await readChange(ghClient({ token, repo, fetchImpl: readFetch(fetchImpl), retries: 1 }), pr); } catch (e) { if (![401, 403].includes(e?.status)) throw e; }
  }
  return readChange(cliClient(repo, exec), pr);
}

/** @param {{ repo: string, pr: string, head: string, risk: string }} args @param {object} [o] injected in tests */
export async function run({ repo, pr, head, risk }, { load = loadData, client, fetchImpl, exec, env = process.env, now = () => new Date(), addons } = {}) {
  let data;
  try { data = load(); } catch { return answer('unasked', 'the settings of the project cannot be read'); }
  const first = before({ config: data.config, head, risk, addons });
  if (first.done) return first.done;
  try {
    const read = await (client ? readChange(client, pr) : readGitHub({ repo, pr, token: env.GH_TOKEN, fetchImpl, exec }));
    return decide({ ...data, ...read, settings: first.settings, head, now: now() });
  } catch (e) {
    const { provider, name } = first.settings;
    const why = Number.isInteger(e?.status) ? ` (HTTP ${e.status})` : e?.status === 'gh' ? ' (no usable GH_TOKEN and `gh` did not work either)' : '';
    return answer('unasked', `GitHub could not be read${why}`, { provider, name });
  }
}

export async function main(argv, { write = (s) => console.log(s), ...o } = {}) {
  const args = parse(argv);
  write(JSON.stringify(args ? await run(args, o) : answer('unasked', 'usage: second-review.mjs --repo <owner/name> --pr <N> --head <40 hex sha> --risk <A|B>')));
  return args ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
