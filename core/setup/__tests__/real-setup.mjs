// Test helper: the REAL `runSetup` with a REAL git and a local bare repository; only GitHub is made up (review of #1620, round 2). Tests that called the step "files" alone gave it a fixed list
// of files, the real run gives it only what that run wrote, so they could not see the second run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runSetup } from '../run.mjs';
import { fakeGithub, noDoctor } from './fake-gh.mjs';

export const CONFIG = 'teamwain.config.json', DAY = '2026-12-10', BRANCH = `teamwain/setup-${DAY}`;
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_EDITOR: 'true', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com',
  // No tidying in the background: a newer git repacks while the next command already copies the folder ("hardlink different from source", CI of #1637).
  GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete ENV[k];
/** The commands of an advice, exactly as a person would copy them. */
export const commandsIn = (text) => [...text.matchAll(/`git ([^`]+)`/g)].map((m) => m[1].match(/"[^"]*"|\S+/g).map((w) => w.replaceAll('"', '')));

export function world({ def = 'main', github: settings } = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-real-'))), origin = join(top, 'acme', 'demo.git'), prs = [], asked = [], pushed = [];
  const raw = (args, cwd, input) => spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8', input });
  const must = (args, cwd) => { const r = raw(args, cwd); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  const head = (branch) => raw(['rev-parse', '-q', '--verify', `refs/heads/${branch}`], origin).stdout.trim() || undefined;
  const w = { top, prs, asked, pushed, pushFails: false, prFails: false, lsFails: false, fetchFails: null };
  /** Another copy of the project (`args` of `git clone`); it becomes the one we work in. */
  w.clone = (name, ...args) => { w.root = join(top, name); must(['clone', '-q', ...args, `file://${origin}`, w.root], top); };
  w.git = (...args) => must(args, w.root); w.raw = (...args) => raw(args, w.root);
  w.write = (text, file) => { mkdirSync(dirname(join(w.root, file)), { recursive: true }); writeFileSync(join(w.root, file), text); };
  w.here = (file = CONFIG) => (existsSync(join(w.root, file)) ? readFileSync(join(w.root, file), 'utf8') : null);
  w.config = () => JSON.parse(w.here());
  w.edit = (change) => { const c = w.config(); change(c); w.write(`${JSON.stringify(c, null, 2)}\n`, CONFIG); };
  w.zone = (timezone) => w.edit((c) => { c.project.timezone = timezone; });
  w.commit = (text, ...files) => { w.git('add', '--', ...files); w.git('commit', '-qm', text, '--', ...files); };
  w.head = head;
  w.onGithub = (branch, file = CONFIG) => { const r = raw(['show', `${branch}:${file}`], origin); return r.status === 0 ? r.stdout : null; };
  w.sent = (branch = BRANCH) => JSON.parse(w.onGithub(branch) ?? 'null');
  /** The person merges the PR on GitHub (one commit, as our captain does) or closes it. */
  w.close = (pr, { merge = true } = {}) => {
    pr.head.sha = head(pr.head.ref); pr.state = 'closed'; if (!merge) return;
    const there = join(top, `merge-${prs.indexOf(pr)}-${prs.length}`); must(['clone', '-q', '-b', def, `file://${origin}`, there], top);
    must(['fetch', '-q', 'origin', pr.head.ref], there); must(['merge', '-q', '--squash', 'FETCH_HEAD'], there); must(['commit', '-qm', 'merged'], there); must(['push', '-q', 'origin', def], there);
  };
  /** A branch is deleted on GitHub; its commits can still be asked for, as on the real one. */
  w.keep = (branch) => { must(['config', 'uploadpack.allowAnySHA1InWant', 'true'], origin); must(['update-ref', 'refs/pull/1/head', `refs/heads/${branch}`], origin); must(['update-ref', '-d', `refs/heads/${branch}`], origin); };
  /** Somebody else adds a commit to a branch on GitHub. */
  w.other = (branch, file, text) => { const there = join(top, `other-${file}`); must(['clone', '-q', '-b', branch, `file://${origin}`, there], top); writeFileSync(join(there, file), text); must(['add', '.'], there); must(['commit', '-qm', 'theirs'], there); must(['push', '-q', 'origin', branch], there); };
  const github = fakeGithub(settings), json = (v) => ({ status: 0, stdout: JSON.stringify(v), stderr: '' });
  const exec = (cmd, args, opts = {}) => {
    if (cmd === 'git') {
      if (args[0] === 'push') { pushed.push(args); if (w.pushFails) return { status: 1, stdout: '', stderr: 'could not resolve host' }; }
      if (args[0] === 'ls-remote' && w.lsFails) return { status: 128, stdout: '', stderr: 'could not resolve host' };
      if (args[0] === 'fetch' && w.fetchFails?.(args)) return { status: 128, stdout: '', stderr: 'could not resolve host' };
      return raw(args, opts.cwd, opts.input);
    }
    const [path, query] = (args[3] ?? '').split('?'); if (args[0] !== 'api' || !path.endsWith('/pulls')) return github.exec(cmd, args, opts);
    if (args[2] === 'POST') {
      if (w.prFails) return { status: 1, stdout: '', stderr: 'gh: Server Error (HTTP 502)' };
      const b = JSON.parse(opts.input), pr = { html_url: `https://github.com/acme/demo/pull/${prs.length + 1}`, state: 'open', draft: b.draft, head: { ref: b.head, repo: { full_name: 'acme/demo' } }, base: b.base }; prs.unshift(pr); return json(pr);
    }
    const q = new URLSearchParams(query);
    return json(prs.filter((p) => (q.get('state') === 'all' || p.state === 'open') && (!q.has('head') || q.get('head') === `acme:${p.head.ref}`)).map((p) => ({ ...p, head: { sha: head(p.head.ref), ...p.head } })));
  };
  const answers = { repo: 'acme/demo', owner: 'acme-owner', sessions: 'claude-routines', trialIssue: 'ne' };
  /** One `teamwain setup` of a person. */
  w.setup = async (more = {}, { date = DAY, yes = true } = {}) => {
    const r = await runSetup({ raw: { ...answers, ...more }, dir: w.root, skipRepoCheck: true, doctor: noDoctor, env: {}, github: { exec, yes, canConfirm: true, readSecret: async () => null, date, confirm: async (text) => { asked.push(text); return !/branch|větev/i.test(text) || w.confirms !== false; } } });
    r.text = r.lines.join('\n'); r.files = r.results?.find((x) => x.id === 'files')?.status; r.said = r.lines.filter((l) => /^\s+files: /.test(l)).join('\n'); r.advice = (r.manual ?? []).filter((l) => /`git /.test(l)).join('\n');
    return r;
  };
  /** Goes through the advice, command after command; every one has to pass. */
  w.follow = (r) => { const list = commandsIn(r.advice); assert.ok(list.length, `no advice in:\n${r.text}`); for (const c of list) w.git(...c); return list; };
  w.end = () => rmSync(top, { recursive: true, force: true });
  raw(['init', '--bare', '-q', '-b', def, origin], (mkdirSync(join(top, 'acme')), top)); for (const k of ['receive.autogc', 'maintenance.auto']) must(['config', k, 'false'], origin); // git drops the variables above on its way to another repository
  w.clone('here'); w.git('checkout', '-q', '-B', def); w.write('x', 'README.md'); w.commit('first', 'README.md'); w.git('push', '-q', '-u', 'origin', def);
  return w;
}
export const within = async (options, work) => { const w = world(options); try { await work(w); } finally { w.end(); } };
