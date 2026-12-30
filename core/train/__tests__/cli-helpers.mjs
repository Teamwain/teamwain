// Shared helpers of the captain CLI tests (not a test file): a scripted GitHub (fetch routes), a project copy in a temp dir, `readRef` of that copy as "the default branch". No network.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { copyProject } from '#core/fixtures/project.mjs';
import { ghClient } from '#core/github/gh.mjs';

export const REPO = 'acme/demo';
export const SHA = 'a'.repeat(40);
export const KEY = 'k'.repeat(40);

/** Project copy; `edit(name → mutate(json))` rewrites data files of the DEFAULT BRANCH view (and the checkout, unless `checkoutToo: false`). */
export function project({ edit = {}, checkoutToo = true } = {}) {
  const dir = copyProject();
  const remote = {};
  const files = ['teamwain.config.json', 'deploy/release-train.json', 'deploy/risk.json'];
  for (const f of files) remote[f] = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  for (const [f, fn] of Object.entries(edit)) {
    remote[f] = remote[f] ?? {};
    fn(remote[f]);
    if (checkoutToo) writeFileSync(join(dir, f), JSON.stringify(remote[f], null, 2));
  }
  return { dir, remote, readRef: async (p) => { if (!(p in remote)) throw new Error(`${p}: not on the default branch`); return JSON.stringify(remote[p]); }, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * Scripted fetch: routes = [[method, path-regex, (m, body, url) => data | { status, data }]]; first match wins; anything else = 418 + `unexpected`.
 * `calls` records every request ({ method, path, body }) for assertions ("PUT /merge never called").
 */
export function scripted(routes) {
  const calls = [];
  const unexpected = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? 'GET';
    const path = u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '') + (u.search ? '' : '');
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path, query: u.search, body });
    const page = Number(u.searchParams.get('page') ?? 1);
    for (const [m, re, h] of routes) {
      const hit = m === method && (re instanceof RegExp ? re.exec(path) : (re === path ? [path] : null));
      if (!hit) continue;
      const out = typeof h === 'function' ? await h(hit, body, u) : h;
      const status = out && typeof out === 'object' && 'status' in out && 'data' in out ? out.status : 200;
      const data = out && typeof out === 'object' && 'status' in out && 'data' in out ? out.data : out;
      return new Response(status === 204 ? null : JSON.stringify(Array.isArray(data) && page > 1 ? [] : data), { status, headers: { 'content-type': 'application/json' } });
    }
    unexpected.push(`${method} ${path}`);
    return new Response(JSON.stringify({ message: 'unexpected' }), { status: 418 });
  };
  const has = (method, re) => calls.some((c) => c.method === method && re.test(c.path));
  return { fetchImpl, calls, unexpected, has, makeGh: (over = {}) => ghClient({ token: over.token ?? 'tok', repo: REPO, fetchImpl, retries: 0, backoffMs: 0 }) };
}

/** Env of a job: temp GITHUB_OUTPUT / GITHUB_STEP_SUMMARY, repo, token. `outputs()` parses the written outputs. */
export function jobEnv(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cli-env-'));
  const out = join(dir, 'out');
  writeFileSync(out, '');
  const env = { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: join(dir, 'sum'), GITHUB_REPOSITORY: REPO, GH_TOKEN: 'tok', GITHUB_RUN_ID: '9', GITHUB_RUN_ATTEMPT: '1', ...extra };
  const outputs = () => Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return { env, outputs, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Silences console.log of a command and returns the lines. */
export async function quiet(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { return { result: await fn(), lines }; } finally { console.log = orig; }
}

export const pull = (over = {}) => ({ number: 7, state: 'open', title: 'T2 x', draft: false, labels: [{ name: 'ready-to-ship' }], head: { sha: SHA, ref: 'feat', repo: { full_name: REPO } }, base: { ref: 'main' }, html_url: 'https://github.com/acme/demo/pull/7', body: '', ...over });
