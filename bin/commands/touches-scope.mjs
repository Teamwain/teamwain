// bin/commands/touches-scope.mjs — `teamwain touches-scope <PR> [--repo owner/repo] [--json] [--transport auto|fetch|gh] [--dir P]` — READ ONLY.
// Is the diff of the PR inside the `touches` of the issue(s) from `Refs #N`? Thin wrapper over checkScope (core/train/touches-scope.mjs); the only own code is the `gh api`
// transport (a cloud session has a token that works only through the proxy of `gh`, a direct fetch gets 401).
// Exit: 0 = ok, 1 = outside (the files are listed), 2 = unknown (no Refs, no touches, read error, bad argument).
import { execFileSync } from 'node:child_process';
import { checkScope, scopeConfig, scopeLine } from '#core/train/touches-scope.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { clientOf, configOf, parse, prNumber, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain touches-scope <PR> [--repo owner/repo] [--json] [--transport auto|fetch|gh] [--dir P]';
const OPTIONS = { repo: { type: 'string' }, json: { type: 'boolean', default: false }, transport: { type: 'string', default: 'auto' } };
const MAX_PAGES = 30;

/** The same two methods as ghClient (`call`, `paginate`), GET only, through the `gh` CLI. */
export function ghCliClient(repo, exec = execFileSync) {
  const call = async (method, path) => {
    if (method !== 'GET') throw new Error('touches-scope is read-only');
    try { return JSON.parse(exec('gh', ['api', `repos/${repo}${path}`], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })); } catch (err) {
      const m = /HTTP (\d{3})/.exec(String(err?.stderr ?? err?.message ?? ''));
      const e = new Error(`gh api ${path} failed`); e.status = m ? Number(m[1]) : 'gh'; throw e;
    }
  };
  const paginate = async (path) => {
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const items = await call('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      out.push(...(Array.isArray(items) ? items : []));
      if (!Array.isArray(items) || items.length < 100) break;
    }
    return out;
  };
  return { repo, call, paginate };
}

const denied = (r) => r.status === 'unknown' && /\((401|403)\)/.test(r.reason);

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  const n = prNumber(positionals?.[0]);
  if (error || n === null || positionals.length !== 1 || !['auto', 'fetch', 'gh'].includes(values.transport)) { write(`${error ?? 'a PR number is required'}\nusage: ${USAGE}`); return 2; }
  let result;
  try {
    const root = rootOf(values, env);
    const config = configOf(root);
    const repo = values.repo ?? env.GITHUB_REPOSITORY ?? config.project.repo;
    let train = {};
    try { train = loadProjectFile('releaseTrain', root); } catch { /* no data = no scope config: checkScope then uses its defaults */ }
    const sc = scopeConfig(train, undefined, root) ?? { alwaysAllowed: [] };
    const check = (gh) => checkScope(gh, n, { alwaysAllowed: sc.alwaysAllowed, root });
    const cli = () => (deps.cliGh ?? ghCliClient(repo));
    if (!deps.gh && (values.transport === 'gh' || (values.transport === 'auto' && !env.GH_TOKEN))) result = await check(cli());
    else {
      result = await check(clientOf(deps, env, repo));
      if (!deps.gh && values.transport === 'auto' && denied(result)) result = await check(cli());
    }
  } catch (e) { result = { status: 'unknown', outside: [], reason: `error (${redact(e).slice(0, 120)})`, issues: [] }; }
  if (values.json) write(JSON.stringify({ pr: n, ...result }));
  else { write(`PR #${n}: ${scopeLine(result)}`); for (const f of result.outside) write(`  mimo: ${f}`); }
  return result.status === 'ok' ? 0 : result.status === 'outside' ? 1 : 2;
}
