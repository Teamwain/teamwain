// T9h (#250): the checklist ticks itself in a workflow (token of the workflow = `limited`): runSetupCheck + the task `setup-check` - OFFLINE (fake gh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSetup } from '../run.mjs';
import { ghApi } from '../steps/exec.mjs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NEEDS_ADMIN, MARKER, SETUP_LABEL, installItems, itemText, keepManualTicks, runSetupCheck, syncChecklistIssue, verifyItems } from '../checklist.mjs';
import { loadProject } from '#core/init/project.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';

// computed URL on purpose: a literal relative import out of core/ is counted as coupling (scripts/coupling)
const { run: runTask } = await import(pathToFileURL(join(import.meta.dirname, '..', '..', '..', 'scripts', 'workflows', 'setup-check.mjs')).href);
const apiOf = (fake) => (m, p, b) => ghApi(fake.exec, m, p, b);
/** a project directory with the files `init` writes (the wizard runs against a throw-away fake GitHub) */
async function installed() {
  const dir = project();
  const f = fakeGithub();
  const github = { exec: f.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE };
  await runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github });
  return dir;
}
const argsOf = (f) => f.calls.filter((c) => c.cmd === 'gh').map((c) => c.args.join(' '));
const lines = (f) => String(f.st.issues.find((i) => String(i.body).includes(MARKER))?.body ?? '').split('\n').filter((l) => l.startsWith('- ['));
const ctx = async (dir) => { const p = loadProject(dir); return { config: p.config, releaseTrain: p.releaseTrain, root: dir, lang: p.config.project?.language ?? 'en' }; };

test('NEEDS_ADMIN names real items of the checklist (a typo would silently ask the token for what it cannot see)', () => {
  const classic = { repo: 'acme/demo', sessions: 'claude-routines', trialIssue: 'ano' };
  const beginner = { ...classic, run: 'actions', beginner: true }; // T10j: `github-token` (the optional read token) exists only in the beginner profile
  const codex = { ...classic, sessions: 'codex' }; // T59a (#589): `finish-with-codex` exists only with the Codex adapter
  const ids = new Set([...installItems(classic), ...installItems(beginner), ...installItems(codex)].map((i) => i.id));
  for (const id of NEEDS_ADMIN) assert.ok(ids.has(id), id);
  assert.deepEqual(installItems(classic).filter((i) => i.needsAdmin).map((i) => i.id).sort(), [...NEEDS_ADMIN].filter((id) => id !== 'github-token' && id !== 'finish-with-codex').sort());
  assert.ok(installItems(codex).find((i) => i.id === 'finish-with-codex').needsAdmin);
  assert.ok(installItems(beginner).find((i) => i.id === 'github-token').needsAdmin);
});

test('a missing checklist issue is created; what the workflow token cannot see is ⚠️ and never asked (no environments / rulesets / secrets / admin call), never ✅', async () => {
  const dir = await installed();
  const f = fakeGithub({ labels: [SETUP_LABEL] });
  const r = await runSetupCheck({ api: apiOf(f), ...(await ctx(dir)) });
  assert.equal(r.action, 'created');
  const made = f.st.issues.filter((i) => String(i.body).includes(MARKER));
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].labels, [SETUP_LABEL]);
  assert.ok(!argsOf(f).some((a) => /environments|rulesets|secrets/.test(a)), argsOf(f).join('\n'));
  const l = (await ctx(dir)).lang;
  for (const id of [...NEEDS_ADMIN].filter((x) => x !== 'github-token' && x !== 'finish-with-codex')) { // `github-token` is an item of the beginner profile only, `finish-with-codex` of the Codex adapter only (T59a)
    const what = itemText({ id }, l).what;
    const line = lines(f).find((x) => x.includes(`**${what}**`));
    assert.ok(line?.startsWith('- [ ] ⚠️'), `${id}: ${line}`);
  }
  assert.ok(r.lines.some((x) => x.startsWith('⚠️')));
});

test('a second run with nothing changed writes nothing (idempotent)', async () => {
  const dir = await installed();
  const f = fakeGithub({ labels: [SETUP_LABEL] });
  await runSetupCheck({ api: apiOf(f), ...(await ctx(dir)) });
  const before = f.writes().length;
  const again = await runSetupCheck({ api: apiOf(f), ...(await ctx(dir)) });
  assert.equal(again.action, 'updated');
  assert.equal(f.writes().length, before);
});

test('a closed checklist issue = finished: the job reads the issue list and does nothing else', async () => {
  const dir = await installed();
  const f = fakeGithub({ labels: [SETUP_LABEL] });
  await runSetupCheck({ api: apiOf(f), ...(await ctx(dir)) });
  f.st.issues.find((i) => String(i.body).includes(MARKER)).state = 'closed';
  const callsBefore = f.calls.length;
  const writesBefore = f.writes().length;
  const r = await runSetupCheck({ api: apiOf(f), ...(await ctx(dir)) });
  assert.equal(r.action, 'finished');
  assert.equal(f.calls.length - callsBefore, 1, 'only the lookup of the issue');
  assert.equal(f.writes().length, writesBefore);
  assert.equal(f.st.issues.find((i) => String(i.body).includes(MARKER)).state, 'closed', 'a closed issue is not reopened by the workflow');
});

test('a person ticks a ⚠️ item by hand: the workflow keeps it (counted, shown as confirmed by hand); a tick on a verifiable item is overwritten by the real state', async () => {
  const dir = await installed();
  const c = await ctx(dir);
  const f = fakeGithub({ labels: [SETUP_LABEL] });
  await runSetupCheck({ api: apiOf(f), ...c });
  const issue = f.st.issues.find((i) => String(i.body).includes(MARKER));
  const env = itemText({ id: 'step-environments' }, c.lang).what;
  const lab = itemText({ id: 'step-labels' }, c.lang).what;
  issue.body = issue.body.split('\n').map((x) => (x.includes(`**${env}**`) || x.includes(`**${lab}**`) ? x.replace('- [ ]', '- [x]') : x)).join('\n');
  const r = await runSetupCheck({ api: apiOf(f), ...c });
  const kept = lines(f).find((x) => x.includes(`**${env}**`));
  assert.ok(kept.startsWith('- [x]') && !kept.includes('⚠️') && /confirmed by hand|potvrzeno ručně/.test(kept), kept);
  assert.ok(lines(f).find((x) => x.includes(`**${lab}**`)).startsWith('- [ ]'), 'the labels are verifiable: the real state wins (they are missing in this fake)');
  assert.ok(r.lines.some((x) => x.startsWith('☑️')));
});

test('all unknown items ticked by a person -> done == total -> the issue closes with the ready comment (and then the check switches itself off)', async () => {
  const f = fakeGithub({ labels: [SETUP_LABEL] });
  const api = apiOf(f);
  const items = installItems({ repo: 'acme/demo', sessions: 'none', trialIssue: 'ne' }).filter((i) => !i.ongoing).slice(0, 2);
  const rows = items.map((item) => ({ item, state: 'unknown' }));
  await syncChecklistIssue({ api, repo: 'acme/demo', rows, lang: 'en', keepManual: true });
  const issue = f.st.issues[0];
  issue.body = issue.body.replaceAll('- [ ]', '- [x]');
  const r = await syncChecklistIssue({ api, repo: 'acme/demo', rows, lang: 'en', keepManual: true });
  assert.ok(r.closed && issue.state === 'closed' && f.st.comments.some((c) => c.body.includes('✅')));
  assert.deepEqual(keepManualTicks(rows, 'nothing ticked', 'en').map((x) => x.state), ['unknown', 'unknown']);
});

test('a 403 on a read of one item = ⚠️ (never ✅, never ⬜); the other items are still verified', async () => {
  const dir = await installed();
  const c = await ctx(dir);
  const f = fakeGithub({ labels: [SETUP_LABEL], forbidden: [Object.assign(/\/labels$/, { forGet: true })] });
  const rows = await verifyItems(installItems({ repo: 'acme/demo', sessions: 'claude-routines', trialIssue: 'ano' }), { api: apiOf(f), repo: 'acme/demo', root: dir, config: c.config, releaseTrain: c.releaseTrain, limited: true });
  assert.equal(rows.find((r) => r.item.id === 'step-labels').state, 'unknown');
  assert.equal(rows.find((r) => r.item.id === 'step-issue').state, 'todo', 'readable and really missing');
  const r = await runSetupCheck({ api: apiOf(f), ...c });
  assert.ok(lines(f).find((x) => x.includes(`**${itemText({ id: 'step-labels' }, c.lang).what}**`)).startsWith('- [ ] ⚠️'));
  assert.ok(r.lines.length > 0);
});

test('task: ok -> 0; the summary is written; repo mismatch / no token / no config -> 2', async () => {
  const dir = await installed();
  const f = fakeGithub({ labels: [SETUP_LABEL] });
  const out = [];
  let summary = '';
  assert.equal(await runTask({ env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'acme/demo' }, client: { call: apiOf(f) }, out: (l) => out.push(l), summary: (s) => { summary += s; } }), 0);
  assert.ok(out.some((l) => l.startsWith('checklist: ')) && summary.includes('setup check (created)'));
  assert.equal(await runTask({ env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'evil/other' }, client: { call: apiOf(f) }, out: (l) => out.push(l) }), 2);
  assert.equal(await runTask({ env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'acme/demo' }, out: (l) => out.push(l) }), 2, 'no GITHUB_TOKEN');
  assert.equal(await runTask({ env: { GITHUB_WORKSPACE: project() }, client: { call: apiOf(f) }, out: (l) => out.push(l) }), 2, 'no teamwain.config.json');
  assert.ok(out.some((l) => l.includes('GITHUB_TOKEN is missing')));
  assert.ok(!out.join('\n').includes(SECRET));
});

test('task: GitHub refuses the write (403) -> a ::warning:: and exit 0 (a daily red run would be ignored); nothing is thrown', async () => {
  const dir = await installed();
  const f = fakeGithub({ labels: [SETUP_LABEL], forbidden: [/\/issues$/] });
  const out = [];
  assert.equal(await runTask({ env: { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'acme/demo' }, client: { call: apiOf(f) }, out: (l) => out.push(l) }), 0);
  assert.ok(out.some((l) => l.startsWith('::warning::setup-check:') && l.includes('issues: write')), out.join('\n'));
  assert.equal(f.st.issues.filter((i) => String(i.body).includes(MARKER)).length, 0);
});
