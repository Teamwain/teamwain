// Helpers shared by the captain CLI commands (T2c2b2). Commands are `main({ argv, env, deps }) → exit code`; real I/O (GitHub client, git, notify adapter,
// process.exit) is injected through `deps` so tests never touch the network. Output files: GITHUB_OUTPUT / GITHUB_STEP_SUMMARY from `env`.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertNotifyAdapter, assertApproveAdapter } from '#core/adapters/contract.mjs';
import { ADAPTERS_DIR } from '#core/adapters/load.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { parseArgs } from '#core/github/cli.mjs';
import { announceDone } from '#core/events/send.mjs';

export { parseArgs };

/** GITHUB_OUTPUT writer bound to `env` (one-line values, like core/github/cli.mjs › setOutputs, but not tied to process.env). */
export const outputsTo = (env) => (obj) => {
  if (!env.GITHUB_OUTPUT) return;
  const text = Object.entries(obj).map(([k, v]) => `${k}=${String(v ?? '').replace(/[\r\n]+/g, ' ')}`).join('\n');
  appendFileSync(env.GITHUB_OUTPUT, `${text}\n`);
};
export const summaryTo = (env) => (line) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); };
export const runUrlOf = (env) => (env.GITHUB_RUN_ID && env.GITHUB_REPOSITORY ? `${env.GITHUB_SERVER_URL || 'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : '');
export const parseJson = (s, d) => { try { return JSON.parse(s || ''); } catch { return d; } };

/** GitHub client from `deps.gh` (tests) or the real one on `env` (token/repo from the job environment). */
export const clientOf = (deps, env, over = {}) => (deps.makeGh ? deps.makeGh(over) : ghClient({ token: over.token ?? env.GH_TOKEN, repo: env.GITHUB_REPOSITORY || undefined, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) }));

/** Notify adapter named in the project config (`adapters.notify`); `deps.notify` wins (tests). Fail closed on a bad name or contract. */
export async function loadNotify(project, deps = {}) {
  if (deps.notify) return deps.notify;
  const name = project?.adapters?.notify ?? 'console';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`adapters.notify: invalid adapter name ${JSON.stringify(name)}`);
  const mod = await import(pathToFileURL(resolve(deps.adaptersDir ?? ADAPTERS_DIR, `notify-${name}`, 'index.mjs')).href);
  return assertNotifyAdapter(mod.default, name);
}

/** Approve adapter named in the project config (`adapters.approve`); `deps.approve` wins (tests). Fail closed on a bad name or contract. */
export async function loadApprove(project, deps = {}) {
  if (deps.approve) return deps.approve;
  const name = project?.adapters?.approve ?? 'none';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`adapters.approve: invalid adapter name ${JSON.stringify(name)}`);
  const mod = await import(pathToFileURL(resolve(deps.adaptersDir ?? ADAPTERS_DIR, `approve-${name}`, 'index.mjs')).href);
  return assertApproveAdapter(mod.default, name);
}

/**
 * Sends one message through the adapter: the text is ALWAYS passed through the adapter's own `redact` first (T2c2b1 review D4: a detail may carry
 * `JSON.stringify(r.data)` from GitHub), and a failure of the channel never fails the command (a notification is information).
 */
export function makeNotify(adapter, { log = console.log } = {}) {
  return async (text, { level = 'info', links = [], detail = '', attention } = {}) => {
    if (!text && !detail) return { sent: false };
    try { return await adapter.send({ level, text: adapter.redact(String([text, detail].filter(Boolean).join('\n'))), links, ...(attention ? { attention } : {}) }); } catch (err) { log(`::warning::notify selhalo (${String(err?.message ?? err).slice(0, 80)})`); return { sent: false }; }
  };
}

/**
 * T94c (#904): tells the project's own dashboard that a request is settled (`kind`: b | newfn | workflows | release). Call it LAST, and only after the result was written: it never throws and never changes the
 * exit code or an output. Without `events` in the config nothing is sent. `deps.eventFetch` = the network of the tests.
 */
export const announceSettled = ({ kind, nonce, ctx, env, deps = {} }) => announceDone({ kind, nonce }, { config: ctx.project, env, ...(deps.eventFetch ? { fetchImpl: deps.eventFetch } : {}) });

/** Standard bin wrapper: runs `main()` and maps a failure to exit 1 (never an unhandled rejection). */
export const runBin = (name, main) => main({ argv: process.argv.slice(2), env: process.env, deps: {} }).then((code) => process.exit(code), (e) => { console.error(`${name} failed:`, e.message); process.exit(1); });
