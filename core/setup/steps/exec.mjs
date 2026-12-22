// core/setup/steps/exec.mjs — the ONE place where `teamwain setup` talks to `gh` and `git` (T6b, issue #182).
// `exec(cmd, args, { input, cwd })` -> { status, stdout, stderr } is injectable, so the tests record every call and nothing touches GitHub.
// Rules: no shell, request bodies and secret values go through STDIN (never argv), messages are cut to one short line.
import { spawnSync } from 'node:child_process';
import { redactLine } from '#core/redact/index.mjs';
import { LEGACY_LANGUAGE, translator } from '#core/i18n/index.mjs';

/** T7d: `tr(key, vars)` of the language of the wizard run (`ctx.lang`; none = the legacy language, cs). Only texts for people go through it; `lines` for developers stay English. */
export const stepT = (ctx) => translator(ctx?.lang ?? LEGACY_LANGUAGE);

/** The real executor (no shell; the login of the person comes from `gh auth`, no token is handled here). */
export function realExec(cmd, args, { input, cwd } = {}) {
  const r = spawnSync(cmd, args, { input, cwd, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? r.error?.message ?? '' };
}

/** One short line without anything that looks like a token. */
export const brief = (t) => redactLine(t, { max: 200, marker: '[redacted]' });

/** `gh api` call; a JSON body goes through stdin (`--input -`). Throws an Error with `status` (HTTP code when `gh` printed it). @returns {any} parsed JSON or null */
export function ghApi(exec, method, path, body) {
  const args = ['api', '-X', method, path];
  if (body !== undefined) args.push('--input', '-');
  const r = exec('gh', args, body === undefined ? {} : { input: JSON.stringify(body) });
  if (r.status !== 0) {
    const e = new Error(`${method} ${path.split('?')[0]}: ${brief(r.stderr) || brief(r.stdout) || `exit ${r.status}`}`);
    e.status = Number((/HTTP (\d{3})/.exec(`${r.stderr}${r.stdout}`) ?? [])[1]) || undefined;
    throw e;
  }
  const t = String(r.stdout ?? '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch { return t; }
}

/** All pages of a list (per_page=100, at most 30 pages: a longer list is an error, never a silent cut). */
export function ghList(exec, path) {
  const out = [];
  for (let page = 1; page <= 30; page += 1) {
    const items = ghApi(exec, 'GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    const list = Array.isArray(items) ? items : (items?.environments ?? items?.secrets ?? []);
    out.push(...list);
    if (list.length < 100) return out;
  }
  throw new Error(`${path}: more than 30 pages`);
}

/**
 * T9c: the login is verified by a REST read (`gh api user`), NOT by `gh auth status`: behind a proxy `gh auth status` reports an invalid token while REST works.
 * Passing REST = logged in. @returns {string|null} a problem text or null
 */
export function authProblem(exec) {
  const r = exec('gh', ['api', 'user']);
  return r.status === 0 ? null : 'gh is not logged in: run `gh auth login` (your own login, no personal token in the repo) and start `teamwain setup` again';
}

/** T9c: the repository check over REST (`GET /repos/{repo}`; `gh repo view` is GraphQL, blocked behind proxies). Needs admin rights (the wizard writes settings). @returns {string|null} a problem text or null */
export function repoProblem(exec, repo) {
  const r = exec('gh', ['api', `repos/${repo}`]);
  if (r.status !== 0) return `repository ${repo} was not found or \`gh\` is not logged in (run \`gh auth login\`; --skip-repo-check skips this)`;
  let data = null;
  try { data = JSON.parse(String(r.stdout)); } catch { /* an unreadable body is judged below */ }
  if (data?.permissions?.admin !== true) return `no admin rights to ${repo}: the wizard sets environments, rules and labels, which needs the admin role (ask the owner, or use --no-github for the files only)`;
  return null;
}

/** T9c: a 403 / "not permitted" is a limit of the session or its proxy (not a bug, not a bad answer): the step becomes a MANUAL step. */
export const isForbidden = (e) => e?.status === 403 || /not permitted|forbidden/i.test(String(e?.message ?? ''));

/** T9c: where the person finishes a step by hand (GitHub pages of the repository); one source for the manual lines of a refused step. */
export const stepUrl = (repo, id, name = '') => ({
  labels: `https://github.com/${repo}/labels`,
  environments: `https://github.com/${repo}/settings/environments/new`,
  ruleset: `https://github.com/${repo}/settings/rules`,
  actions: `https://github.com/${repo}/settings/actions`,
  secrets: `https://github.com/${repo}/settings/secrets/actions`,
  'secret-protection': `https://github.com/${repo}/settings/security_analysis`,
  files: `https://github.com/${repo}/pulls`,
  issue: `https://github.com/${repo}/issues/new`,
}[id] ?? `https://github.com/${repo}/settings${name ? `#${name}` : ''}`);
