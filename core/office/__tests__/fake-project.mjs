// T132 (#1288), T144 (#1312): a made-up project on GitHub for the workflow of the office: tasks, comments, files, branches, pull requests, and the workflow itself job by job. Nothing goes out.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OFFICE_LABEL, SETUP_KEY } from '../actions.mjs';
import { run } from '../bin/office-actions.mjs';
import { ADMIN, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';

export const REPO = 'acme/stock', BOT = { login: 'github-actions[bot]', type: 'Bot' }, OWNER = { login: 'owner', type: 'User' }, STRANGER = { login: 'stranger', type: 'User' };
const dir = mkdtempSync(join(tmpdir(), 'office-actions-')); after(() => rmSync(dir, { recursive: true, force: true }));
export const SETUP = { what: 'company desk', admin: ADMIN }, APP = { what: 'app with shared data', admin: ADMIN, name: 'stock', title: 'Stock', about: 'What is where', sensitive: false };

/** A project with its tasks. Every body anybody wrote is kept, also the ones of the summary. */
export function project({ visibility = 'private', config = {}, cf = fakeCloudflare(), keys = { [SETUP_KEY]: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY } } = {}) {
  const s = { cf, keys, visibility, issues: new Map(), log: [], argv: [], n: 0, id: 100, files: { main: {} }, pulls: [], prs: true, writes: true, rules: false, guarded: false, versions: 1, elsewhere: {}, notes: [], summary: join(dir, `summary-${Math.random()}`), root: mkdtempSync(join(dir, 'p-')) }; let clock = Date.parse('2026-12-27T20:00:00Z');
  writeFileSync(s.summary, '');
  writeFileSync(join(s.root, 'teamwain.config.json'), JSON.stringify({ ...BASE, office: { actions: true }, ...config }));
  const stamp = () => new Date(clock += 1000).toISOString();
  s.comment = (number, body, user = OWNER, more = {}) => { const at = stamp(), c = { id: (s.id += 1), body, user, created_at: at, updated_at: at, performed_via_github_app: null, ...more }; s.issues.get(number).comments.push(c); return c; };
  s.issue = (body, user = OWNER, labels = [OFFICE_LABEL], title = 'Desk') => { const number = (s.n += 1); s.issues.set(number, { number, title, body, user, labels: labels.map((name) => ({ name })), state: 'open', comments: [] }); return number; };
  /** The part of GitHub with files: `s.files` = what is in which branch, `s.prs` = may a run open a pull request, `s.writes` = may this job write at all, `s.rules` = the rules refuse a new branch, `s.guarded` = the status with which they refuse a write into the default branch, `s.versions` = how many times somebody has changed the app (1 = only the installation), `s.elsewhere` = the same for other folders than `src`. */
  const files = (path, query, method, body) => {
    const no = (status) => Response.json({ message: 'no' }, { status }), at = (ref) => s.files[ref === 'sha-of-main' ? 'main' : ref]?.['wrangler.toml'];
    if (path === '/commits') { assert.deepEqual([method, query.get('path'), query.get('sha')], ['GET', query.get('path'), 'main']); return Response.json(Array.from({ length: Math.min(query.get('path') === 'src' ? s.versions : s.elsewhere[query.get('path')] ?? 0, Number(query.get('per_page'))) }, () => ({}))); }
    if (path === '/git/ref/heads/main') return Response.json({ object: { sha: 'sha-of-main' } });
    if (path.startsWith('/compare/sha-of-main...')) { const there = s.files[path.slice(23)]; return there ? Response.json({ files: [...new Set([...Object.keys(there), ...Object.keys(s.files.main)])].filter((f) => there[f] !== s.files.main[f]).map((filename) => ({ filename })) }) : no(404); }
    if (path === '/contents/wrangler.toml' && method === 'GET') { const text = at(query.get('ref')); return text === undefined ? no(404) : Response.json({ type: 'file', encoding: 'base64', sha: `blob-${text.length}`, content: Buffer.from(text).toString('base64') }); }
    if (path === '/git/refs' || path === '/contents/wrangler.toml') { if (!s.writes) return no(403); }
    if (path === '/git/refs') { const name = body.ref.replace('refs/heads/', ''); assert.equal(body.sha, 'sha-of-main'); if (s.files[name] || s.rules) return no(422); s.files[name] = { ...s.files.main }; return Response.json({}); }
    if (path === '/contents/wrangler.toml') { assert.ok(body.branch); if (body.branch === 'main' && s.guarded) return no(s.guarded); assert.equal(body.sha, `blob-${at(body.branch).length}`); s.files[body.branch]['wrangler.toml'] = Buffer.from(body.content, 'base64').toString(); return Response.json({}); }
    if (path === '/pulls' && method === 'GET') return Response.json(s.pulls.filter((p) => p.state === 'open' && `acme:${p.head}` === query.get('head')));
    if (path === '/pulls') { if (!s.prs) return no(403); const pr = { ...body, state: 'open', html_url: `https://github.com/${REPO}/pull/${900 + s.pulls.length}` }; s.pulls.push(pr); return Response.json(pr); }
    return null;
  };
  const github = async (href, init = {}) => {
    const path = new URL(href).pathname.replace(`/repos/${REPO}`, ''), body = init.body ? JSON.parse(init.body) : null, m = /^\/issues\/(\d+)(\/comments)?$/.exec(path), issue = m && s.issues.get(Number(m[1])); assert.equal(init.headers.Authorization, 'Bearer made-up-run-token');
    if (init.method !== 'GET') s.log.push(`${init.method} ${path}`);
    const git = files(path, new URL(href).searchParams, init.method, body); if (git) return git;
    if (path === '') return s.visibility ? Response.json({ private: s.visibility !== 'public', visibility: s.visibility }) : new Response('{}', { status: 404 });
    if (path === '/issues' && init.method === 'POST') return Response.json({ number: s.issue(body.body, BOT, body.labels, body.title) });
    if (m?.[2]) return init.method === 'GET' ? Response.json(issue.comments) : Response.json(s.comment(issue.number, body.body, { ...BOT }, { performed_via_github_app: { slug: 'github-actions' } }));
    if (issue && init.method === 'PATCH') { Object.assign(issue, body); return Response.json(issue); }
    if (issue) return Response.json(issue);
    throw new Error(`the made-up GitHub does not know ${init.method} ${path}`);
  };
  /** One run of the workflow: its three steps with exactly the environment each of them has. */
  s.go = async (name, event, attempt = 1) => {
    const eventFile = join(s.root, 'event.json'), output = join(s.root, 'output'); writeFileSync(eventFile, JSON.stringify(event)); const out = [];
    const env = { TEAMWAIN_PROJECT_ROOT: s.root, GITHUB_REPOSITORY: REPO, GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: s.summary, GITHUB_RUN_ID: '7', GITHUB_RUN_ATTEMPT: String(attempt), GH_TOKEN: 'made-up-run-token' };
    const step = async (mode, more = {}) => { writeFileSync(output, ''); const code = await run({ argv: [mode], env: { ...env, ...more }, fetchImpl: github, out: (l) => out.push(l), deps: { fetchImpl: s.cf.fetchImpl, run: async (cmd, args, o) => { s.argv.push([cmd, ...args].join(' ')); return s.cf.run(cmd, args, o); }, wait: async () => {}, trials: s.trials } }); const said = readFileSync(output, 'utf8'); return { code, proceed: said === 'proceed=true\n', database: /^result=(.+)$/m.exec(said)?.[1] }; };
    let last = 'check', r = await step('--check'); if (r.proceed) { last = 'gate'; r = await step('--gate'); } if (r.proceed) { last = 'run'; r = await step('--run', s.keys); }
    if (r.database) { assert.equal(await run({ argv: ['--record'], env: { ...env, ...s.keys, OFFICE_DATABASE: r.database }, out: () => {}, fetchImpl: () => assert.fail('the job that writes never works with a key') }), 2); const had = s.id; s.record = await step('--record', { OFFICE_DATABASE: r.database }); s.notes.push(...Array.from({ length: s.id - had }, (_, i) => had + 1 + i)); }
    const seen = [...out, readFileSync(s.summary, 'utf8'), ...s.argv, ...[...s.issues.values()].flatMap((i) => [i.title, i.body, ...i.comments.map((c) => `${c.body}\n${Buffer.from(/v1 (\S+) -->/.exec(c.body)?.[1] ?? '', 'base64url')}`)])].join('\n');
    for (const key of [TOKEN, DEPLOY]) assert.ok(!seen.includes(key), 'a key is nowhere to be seen');
    return { code: r.code, last, out: out.join('\n') };
  };
  s.hand = (inputs) => s.go('workflow_dispatch', { inputs });
  s.label = (number) => s.go('issues', { action: 'labeled', label: { name: OFFICE_LABEL }, issue: s.issues.get(number) });
  s.say = (body, { user, number = s.n, ...more } = {}) => { const comment = s.comment(number, body, user, more); return s.go('issue_comment', { action: 'created', issue: s.issues.get(number), comment }); };
  /** What the run with the keys said last; `s.noted()` = what the job that opens the change said last. */
  s.last = (number = s.n) => s.issues.get(number).comments.findLast((c) => !s.notes.includes(c.id)).body;
  s.noted = (number = s.n) => s.issues.get(number).comments.findLast((c) => s.notes.includes(c.id))?.body;
  return s;
}
const BASE = { schemaVersion: 1, app: { profile: 'web-pwa' }, project: { repo: REPO, defaultBranch: 'main', language: 'en', timezone: 'Europe/Prague' }, trust: { actors: ['owner', 'worker'], roles: { approvers: ['owner'] } } };
/** With the desk, and with the first version of an app in the project. */
export const ready = async (o) => { const s = project(o); await s.hand(SETUP); assert.equal((await s.say('yes')).code, 0, s.last()); s.cf.log.length = 0; s.cf.deployed.length = 0; s.files.main['wrangler.toml'] = 'name = "stock"\n'; return s; };
