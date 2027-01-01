// Test helper of the timer / pulse tests: a fake GitHub (a `fetch` over a router, no socket), a config with `servers.releaseTimer`, a token file. No network, no systemd.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { timerValues } from '../release-timer-config.mjs';
import { runTimer } from '../release-timer.mjs';

export const SECRET = 'TESTTOKEN-not-a-real-secret-123';
export const API = 'https://api.example.test';
export const dir = mkdtempSync(join(tmpdir(), 'release-timer-'));
export const tokenFile = join(dir, 'github-token');
writeFileSync(tokenFile, `${SECRET}\n`); chmodSync(tokenFile, 0o600);

export const projectConfig = (servers = { releaseTimer: {} }) => parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'none' }), server: {}, servers });
export const state = { calls: [], dispatchStatus: 204, runsStatus: 200, runs: [], runsByWorkflow: null };
export const reset = (over = {}) => Object.assign(state, { calls: [], dispatchStatus: 204, runsStatus: 200, runs: [], runsByWorkflow: null }, over);

/** The fake GitHub: records every call; GET of a run list answers state.runs (or per workflow), POST answers state.dispatchStatus. */
export async function fakeFetch(url, opts = {}) {
  const u = String(url);
  const method = opts.method ?? 'GET';
  state.calls.push({ method, url: u.replace(API, ''), auth: opts.headers?.Authorization, body: opts.body ? JSON.parse(opts.body) : null });
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
  if (method === 'GET') {
    const wf = /workflows\/([^/]+)\/runs/.exec(u)?.[1];
    return json(state.runsStatus, { workflow_runs: state.runsByWorkflow ? (state.runsByWorkflow[wf] ?? []) : state.runs });
  }
  if (state.dispatchStatus === 204) return { ok: true, status: 204, headers: { get: () => null }, text: async () => '' };
  return json(state.dispatchStatus, { message: state.dispatchStatus === 403 ? 'Resource not accessible by personal access token' : 'error' });
}

export const posts = () => state.calls.filter((c) => c.method === 'POST');

/** One timer run in process: `{ code, stdout, stderr }`. */
export async function dispatch(args, env = {}, { notify, fetchImpl = fakeFetch, servers, train = trainConfig() } = {}) {
  state.calls = [];
  const project = projectConfig(servers);
  const out = []; const err = [];
  const code = await runTimer({
    argv: args, project, values: { ...timerValues(project), tokenFile }, train, notify, fetchImpl,
    env: { GITHUB_API_URL: API, TEAMWAIN_RELEASE_NOW: '2026-10-09T09:30:05Z', ...env },
    log: { info: (m) => out.push(m), error: (m) => err.push(m) },
  });
  return { code, stdout: out.join('\n'), stderr: err.join('\n') };
}
