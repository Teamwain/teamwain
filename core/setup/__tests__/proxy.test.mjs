// T9c (#240, #238, #239): `teamwain setup` behind a proxy / without rights — OFFLINE tests with the fake `gh` of fake-gh.mjs. Nothing leaves the process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSetup, ghRepoView } from '../run.mjs';
import { authProblem, isForbidden, repoProblem } from '../steps/exec.mjs';
import { runDoctor, formatText } from '../../doctor/run.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const gh = (fake, extra = {}) => ({ exec: fake.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE, ...extra });
const run = (dir, fake, o = {}) => runSetup({ raw: { ...ANSWERS, ...(o.raw ?? {}) }, dir, skipRepoCheck: o.skipRepoCheck ?? true, checkRepo: o.checkRepo, doctor: o.doctor ?? noDoctor, env: {}, github: gh(fake) });
const text = (r) => r.lines.join('\n');
/** Paths the proxy refuses with 403 (writes only): environments, rulesets. */
const PROXY = [/\/environments\//, /\/rulesets$/];

test('login: `gh auth status` fails (proxy) but REST `gh api user` works → the wizard goes on', async () => {
  const f = fakeGithub({ authStatusBroken: true });
  assert.equal(authProblem(f.exec), null);
  const r = await run(project(), f);
  assert.equal(r.code, 0, text(r));
  assert.ok(f.writes().length > 0, 'the GitHub steps ran');
  assert.ok(!f.calls.some((c) => c.args[0] === 'auth' && c.args[1] === 'status'), '`gh auth status` is never asked');
});

test('login: REST fails too → today\'s message, exit 2, nothing written', async () => {
  const f = fakeGithub({ authed: false });
  assert.match(authProblem(f.exec), /gh auth login/);
  const r = await run(project(), f);
  assert.equal(r.code, 2);
  assert.ok(text(r).includes('gh auth login'));
  assert.deepEqual(f.writes(), []);
});

test('repo check: REST instead of GraphQL (`gh repo view` is never called); admin right is required', async () => {
  const f = fakeGithub();
  assert.equal(repoProblem(f.exec, 'acme/demo'), null);
  assert.equal(ghRepoView('acme/demo', f.exec), null);
  assert.ok(f.calls.every((c) => c.args[0] === 'api' && c.args.join(' ').includes('repos/acme/demo')) && !f.calls.some((c) => c.args[0] === 'repo'));
  assert.match(repoProblem(fakeGithub({ admin: false }).exec, 'acme/demo'), /no admin rights to acme\/demo/);
  assert.match(repoProblem(fakeGithub({ repoMissing: true }).exec, 'acme/demo'), /not found/);
});

test('repo check in the run: no admin → exit 2 and nothing is written; --skip-repo-check still skips it', async () => {
  const f = fakeGithub({ admin: false });
  const r = await run(project(), f, { skipRepoCheck: false, checkRepo: (repo) => repoProblem(f.exec, repo) });
  assert.equal(r.code, 2);
  assert.ok(text(r).includes('no admin rights'));
  assert.deepEqual(f.writes(), []);
  const g = fakeGithub({ admin: false });
  assert.equal((await run(project(), g)).code, 0, 'skipped');
});

test('403 "not permitted through this proxy" at environment + ruleset → manual steps with URLs, the rest goes on, exit 0', async () => {
  const f = fakeGithub({ forbidden: PROXY });
  const r = await run(project(), f);
  const out = text(r);
  assert.equal(r.code, 0, out);
  assert.match(out, /by hand: environments, ruleset · failed: -/, out);
  assert.match(out, /Done: .*labels.*files/, out);
  assert.ok(out.includes('https://github.com/acme/demo/settings/environments/new') && out.includes('https://github.com/acme/demo/settings/rules'), out);
  assert.ok(out.includes('teamwain-dispatch') && /only for the default branch `main`/.test(out) || /`main`/.test(out), 'what to set: the dispatch environment only for the default branch');
  assert.ok(out.includes('actions: https://github.com/acme/demo/settings/actions'), 'the Actions settings page is among the links');
  assert.equal(f.st.prs.length, 1, 'the draft PR was still opened');
  assert.ok(f.st.issues.filter((i) => !String(i.body).includes('teamwain-setup-checklist')).length === 1, 'the trial issue too');
});

test('a real error (HTTP 500) stays `failed` (exit 3); 403 is only the proxy / rights limit', async () => {
  const f = fakeGithub();
  const orig = f.exec;
  const exec = (cmd, args, o) => (args[0] === 'api' && args[2] === 'PUT' ? { status: 1, stdout: '', stderr: 'gh: Server Error (HTTP 500)' } : orig(cmd, args, o));
  const r = await runSetup({ raw: ANSWERS, dir: project(), skipRepoCheck: true, doctor: noDoctor, env: {}, github: gh({ exec }) });
  assert.equal(r.code, 3, text(r));
  assert.match(text(r), /failed: environments/);
  assert.ok(!isForbidden(new Error('HTTP 500')) && isForbidden(Object.assign(new Error('x'), { status: 403 })) && isForbidden(new Error('not permitted through this proxy')));
});

test('a step that throws a 403 outside its own handling (labels list) becomes manual too', async () => {
  const f = fakeGithub();
  const orig = f.exec;
  const exec = (cmd, args, o) => (args[0] === 'api' && /\/labels/.test(args[3] ?? '') ? { status: 1, stdout: '', stderr: 'gh: not permitted through this proxy (HTTP 403)' } : orig(cmd, args, o));
  const r = await runSetup({ raw: ANSWERS, dir: project(), skipRepoCheck: true, doctor: noDoctor, env: {}, github: gh({ exec }) });
  assert.equal(r.code, 0, text(r));
  assert.ok(text(r).includes('https://github.com/acme/demo/labels'), text(r));
  assert.match(text(r), /by hand: labels/);
});

/** An online doctor stub that returns the structured `online-pin` finding the real doctor produces. */
const pinDoctor = (level) => async ({ online }) => (online ? { code: level === 'error' ? 1 : 0, lines: ['(online doctor stub)'], findings: [{ id: 'online-pin', level, message: 'x', slug: 'acme/teamwain', ref: 'v0.1.0' }] } : { code: 0, lines: ['(doctor stub)'] });

test('missing tag of the teamwain repo → an exact manual item (release as in docs/vydani.md); unreadable → check by hand with the tags URL', async () => {
  const missing = await run(project(), fakeGithub(), { doctor: pinDoctor('error') });
  assert.ok(text(missing).includes('The tag `v0.1.0` is missing in the Teamwain repository (acme/teamwain)') && text(missing).includes('docs/vydani.md'), text(missing));
  const unreadable = await run(project(), fakeGithub(), { doctor: pinDoctor('warn') });
  assert.ok(text(unreadable).includes('Check by hand that the tag `v0.1.0` exists: https://github.com/acme/teamwain/tags'), text(unreadable));
});

test('doctor offline: an info line "pinned ref is not verified offline" — no error, no warning, exit 0', async () => {
  const dir = project();
  await runSetup({ raw: ANSWERS, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: null });
  const d = await runDoctor({ dir, online: false, json: false, env: {} });
  const lines = d.lines.filter((l) => l.includes('[teamwain-pin-offline]'));
  assert.ok(lines.length >= 1 && lines.every((l) => l.startsWith('i info') && l.includes('doctor --online')), d.lines.join('\n'));
  assert.ok(d.findings.filter((x) => x.id === 'teamwain-pin-offline').every((x) => x.level === 'info' && x.slug && x.ref));
  assert.equal(formatText([{ id: 'x', level: 'info', message: 'm' }]).at(-1), 'doctor: 0 error(s), 0 warning(s) — nothing found');
});

test('T9d: both missing tags (v0.1.0 and the moving v0) are listed in the manual summary', async () => {
  const both = async ({ online }) => (online ? { code: 1, lines: ['(online doctor stub)'], findings: ['v0.1.0', 'v0'].map((ref) => ({ id: 'online-pin', level: 'error', message: 'x', slug: 'acme/teamwain', ref })) } : { code: 0, lines: ['(doctor stub)'] });
  const out = text(await run(project(), fakeGithub(), { doctor: both }));
  assert.ok(out.includes('The tag `v0.1.0` is missing') && out.includes('The tag `v0` is missing'), out);
});

test('T9d: offline info mentions both the full tag and the moving tag', async () => {
  const dir = project();
  await runSetup({ raw: ANSWERS, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: null });
  const d = await runDoctor({ dir, online: false, json: false, env: {} });
  const refs = d.findings.filter((x) => x.id === 'teamwain-pin-offline').map((x) => x.ref);
  const v = 'v' + JSON.parse((await import('node:fs')).readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
  assert.ok(refs.includes(v) && refs.includes('v0'), refs.join(','));
});
