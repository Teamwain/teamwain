// core/team/api.mjs — the read-only GitHub transport of `teamwain team` (T8e). GET only, through the `gh` CLI (a cloud session token works only through its proxy).
// Same two methods as ghClient (`call`, `paginate`) but PATHS ARE ABSOLUTE (`/repos/o/r/...`, `/orgs/o/teams/...`): the team view also reads organization endpoints.
// Any other method throws before anything is executed — a test pins that (and that the argument list of `gh` is exactly `['api', path]`).
import { execFileSync } from 'node:child_process';

const MAX_PAGES = 30;
const PAGE = 100;

/** Error of a read: `status` = HTTP status, or `'nogh'` (the CLI is missing), `'auth'` (not logged in / no token), `'gh'` (anything else). */
export function readError(status, what) { const e = new Error(`${what} failed`); e.status = status; return e; }

/** Classify the failure of one `gh api` run. */
export function statusOf(err) {
  if (err?.code === 'ENOENT') return 'nogh';
  const text = String(err?.stderr ?? err?.message ?? '');
  const m = /HTTP (\d{3})/.exec(text);
  if (m) return Number(m[1]);
  if (/gh auth login|GH_TOKEN|authentication/i.test(text)) return 'auth';
  return 'gh';
}

/** The items of one list response: a bare array, or the first array property (`environments`, `workflow_runs`, ...). */
export const itemsOf = (data) => (Array.isArray(data) ? data : (Object.values(data ?? {}).find(Array.isArray) ?? []));

/** `{ call(method, path), paginate(path) }` over `gh api`. `exec` = execFileSync (tests inject a fake). */
export function ghGetApi(exec = execFileSync) {
  const call = async (method, path) => {
    if (method !== 'GET') throw new Error('teamwain team is read-only: only GET is allowed');
    try { return JSON.parse(exec('gh', ['api', path.replace(/^\//, '')], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })); } catch (err) { throw readError(statusOf(err), `gh api ${path}`); }
  };
  const paginate = async (path) => {
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const items = itemsOf(await call('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${page}`));
      out.push(...items);
      if (items.length < PAGE) break;
    }
    return out;
  };
  return { call, paginate };
}
