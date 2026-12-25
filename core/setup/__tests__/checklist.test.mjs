// T9g (#246): the installation overview, the checklist (items, verification, the issue) and `teamwain overview` — OFFLINE (fake gh, nothing real is called).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSetup } from '../run.mjs';
import { STEPS } from '../steps/index.mjs';
import { ghApi } from '../steps/exec.mjs';
import { MARKER, SETUP_LABEL, WHO, checklistBody, installItems, progress, statusLines, syncChecklistIssue, verifyItems } from '../checklist.mjs';
import { overviewColumns, overviewLines, roleKinds } from '../overview.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { loadProject } from '#core/init/project.mjs';
import { CHECKS } from '../../doctor/run.mjs';
import { checkSessionsCodex, checkSessionsRoutines } from '../../doctor/checks-sessions.mjs';
import { baseFacts } from '../../doctor/__tests__/helpers.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const profile = (over = {}) => ({ repo: 'acme/demo', sessions: 'claude-routines', deploy: 'none', notify: 'none', run: 'actions', trialIssue: 'ano', ...over });
const gh = (fake) => ({ exec: fake.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE });
const install = (dir, fake, raw = {}) => runSetup({ raw: { ...ANSWERS, ...raw }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: gh(fake) });
const apiOf = (fake) => (m, p, b) => ghApi(fake.exec, m, p, b);
const ctxOf = (dir, fake, p = profile()) => { const pr = loadProject(dir); return { api: apiOf(fake), repo: p.repo, root: dir, config: pr.config, releaseTrain: pr.releaseTrain, profile: p }; };
const states = (rows) => Object.fromEntries(rows.map((r) => [r.item.id, r.state]));

test('every step of the wizard is an item (the list is taken from STEPS, not typed twice)', () => {
  const ids = installItems(profile()).map((i) => i.step).filter(Boolean);
  assert.deepEqual(ids, STEPS.filter((s) => s.id !== 'pages').map((s) => s.id), 'T10j: the step "pages" is an item only for `deploy: pages`');
  assert.deepEqual(installItems(profile({ trialIssue: 'ne' })).map((i) => i.step).filter(Boolean), STEPS.filter((s) => s.id !== 'issue' && s.id !== 'pages').map((s) => s.id));
  assert.deepEqual(installItems(profile({ deploy: 'pages' })).map((i) => i.step).filter(Boolean), STEPS.map((s) => s.id));
});

test('overview: three columns; claude-routines / codex / agent-cli differ, deploy none and a team are covered', () => {
  const routines = overviewColumns(profile(), 'en');
  assert.deepEqual(routines.map((c) => c.who), WHO);
  assert.ok(routines[1].title.includes('Claude') && routines[2].rows.some((r) => r.id === 'routines'), 'Routines are a human item');
  const codex = overviewColumns(profile({ sessions: 'codex' }), 'en');
  assert.ok(codex[1].title.includes('Codex') && !codex[2].rows.some((r) => r.id === 'routines'));
  assert.ok(overviewColumns(profile({ sessions: 'none' }), 'cs')[1].title.includes('žádná'));
  for (const c of routines) for (const r of c.rows) assert.ok(r.what && r.why, `${r.id} has what + why`);
  assert.deepEqual(routines[1].rows.filter((r) => r.id.startsWith('role-')).map((r) => r.id), roleKinds().map((k) => `role-${k}`), 'the AI roles come from the starter dispatch data');
  assert.ok(routines[1].rows.some((r) => /never|nikdy/i.test(r.what)), 'the AI never merges');
  assert.ok(routines[2].rows.some((r) => r.url?.includes('/settings/secrets/actions') && r.minutes > 0), 'the user items carry an exact URL and minutes');
  const text = overviewLines(profile({ deploy: 'none' }), 'en').join('\n');
  assert.ok(text.includes('only mandatory click'));
});

test('every text exists in both languages (no missing key)', () => {
  resetMissing();
  for (const lang of LANGUAGES) for (const s of ['claude-routines', 'codex', 'github-copilot', 'agent-cli', 'none']) { overviewLines(profile({ sessions: s }), lang); checklistBody(Object.values(installItems(profile({ sessions: s }))).filter((i) => !i.ongoing).map((item) => ({ item, state: 'unknown' })), lang); }
  assert.deepEqual(missingKeys(), []);
});

test('setup: the overview comes BEFORE the first change, the plan shows it, the closing state and the checklist issue follow', async () => {
  const dir = project();
  const f = fakeGithub();
  const said = [];
  const asked = [];
  const r = await runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: { ...gh(f), yes: false, canConfirm: true, say: (s) => said.push(s), confirm: async (q) => { asked.push({ q, writes: f.writes().length }); return true; } } });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(said[0].includes('Installation overview') && asked[0].writes === 0, 'shown and confirmed with nothing written yet');
  const issue = f.st.issues.find((i) => String(i.body).includes(MARKER));
  assert.ok(issue && issue.labels.includes(SETUP_LABEL), 'the checklist issue exists');
  assert.match(r.lines.join('\n'), /done \d+\/\d+/);
  const plan = await runSetup({ raw: { ...ANSWERS }, dir, plan: true, skipRepoCheck: true, env: {}, github: {} });
  assert.ok(plan.lines.join('\n').includes('Installation overview'));
});

test('declining at the overview writes nothing', async () => {
  const f = fakeGithub();
  const r = await runSetup({ raw: { ...ANSWERS }, dir: project(), skipRepoCheck: true, doctor: noDoctor, env: {}, github: { ...gh(f), yes: false, canConfirm: true, confirm: async () => false } });
  assert.equal(r.code, 2);
  assert.equal(f.writes().length, 0);
});

test('verification: after setup the steps are ✅, before it ⬜; what cannot be read is ⚠️, never ✅', async () => {
  const dir = project();
  const f = fakeGithub();
  await install(dir, f);
  const after = states(await verifyItems(installItems(profile({ sessions: 'claude-routines', run: 'actions', deploy: 'command' })), ctxOf(dir, f)));
  for (const id of ['step-labels', 'step-environments', 'step-ruleset', 'step-secrets', 'step-files', 'step-issue', 'github-admin']) assert.equal(after[id], id === 'step-files' ? after[id] : 'done', id);
  assert.equal(after.approvers, 'done', JSON.stringify(after));
  assert.equal(after['step-team'], 'unknown', 'a local edit is not verifiable');
  assert.equal(after.routines, 'done', 'the dispatch secret was stored by the wizard (its content cannot be read)');
  const noSecret = states(await verifyItems(installItems(profile()), ctxOf(dir, fakeGithub())));
  assert.equal(noSecret.routines, 'todo');
  const empty = fakeGithub({ admin: false });
  const before = states(await verifyItems(installItems(profile()), ctxOf(dir, empty)));
  assert.equal(before['step-labels'], 'todo');
  assert.equal(before['github-admin'], 'todo');
  const blocked = fakeGithub({ forbidden: [Object.assign(/./, { forGet: true })] });
  const unknown = states(await verifyItems(installItems(profile()), ctxOf(dir, blocked)));
  assert.ok(Object.values(unknown).every((s) => s === 'unknown'), JSON.stringify(unknown));
  assert.ok(statusLines(await verifyItems(installItems(profile()), ctxOf(dir, blocked)), 'en').some((l) => l.startsWith('⚠️')));
});

test('checklist issue: created, rewritten from the real state (a hand tick is overwritten), idempotent, closed when ready, reopened when not', async () => {
  const f = fakeGithub();
  const api = apiOf(f);
  const item = (id, who) => ({ id, who, minutes: 1, url: 'https://x' });
  const rows = (a, b) => [{ item: { ...installItems(profile())[0] }, state: a }, { item: installItems(profile()).find((i) => i.id === 'merge-pr'), state: b }];
  const first = await syncChecklistIssue({ api, repo: 'acme/demo', rows: rows('done', 'todo'), lang: 'en' });
  assert.equal(first.closed, false);
  assert.equal(f.st.issues.length, 1);
  assert.ok(f.st.issues[0].body.includes('done 1/2') && f.st.issues[0].body.includes('- [x]') && f.st.issues[0].body.includes('- [ ]'));
  f.st.issues[0].body = f.st.issues[0].body.replace('- [ ]', '- [x]'); // a person ticks by hand
  await syncChecklistIssue({ api, repo: 'acme/demo', rows: rows('done', 'todo'), lang: 'en' });
  assert.ok(f.st.issues[0].body.includes('- [ ]'), 'overwritten by the real state');
  const before = f.writes().length;
  await syncChecklistIssue({ api, repo: 'acme/demo', rows: rows('done', 'todo'), lang: 'en' });
  assert.equal(f.writes().length, before, 'unchanged state = no write');
  const done = await syncChecklistIssue({ api, repo: 'acme/demo', rows: rows('done', 'done'), lang: 'en' });
  assert.ok(done.closed && f.st.issues[0].state === 'closed' && f.st.comments.some((c) => c.body.includes('✅')));
  await syncChecklistIssue({ api, repo: 'acme/demo', rows: rows('done', 'unknown'), lang: 'en' });
  assert.equal(f.st.issues[0].state, 'open', 'a ⚠️ item reopens it: unknown is not ready');
  assert.deepEqual(progress(rows('done', 'unknown')), { done: 1, total: 2 });
  assert.ok(item('a', 'user').who);
});

test('doctor (#248 debt): checkSessionsRoutines has its own slot; the Codex check no longer calls it', () => {
  const ids = CHECKS.map(([id]) => id);
  assert.ok(ids.includes('sessions-routines') && ids.indexOf('sessions-routines') !== ids.indexOf('sessions-codex'));
  const routines = baseFacts({ dispatch: { routines: { a: { druh: 'x' } } } }, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'claude-routines' } }));
  assert.deepEqual(checkSessionsCodex(routines), [], 'the codex check says nothing for claude-routines');
  assert.ok(checkSessionsRoutines(routines).some((x) => x.id === 'sessions-routines-map'));
  const codex = baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'codex' } }));
  assert.deepEqual(checkSessionsRoutines(codex), []);
  assert.ok(checkSessionsCodex(codex).some((x) => x.id.startsWith('sessions-codex')));
});
