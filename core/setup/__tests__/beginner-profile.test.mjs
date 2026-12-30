// T10c (#258): the BEGINNER profile — the minimum of Routines, a repository secret, optional "security for advanced", at most three manual steps. OFFLINE (fake gh / fake api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSetup } from '../run.mjs';
import { BEGINNER_MAX_MANUAL, BEGINNER_OPTIONAL, BEGINNER_PRE_STEPS, checklistBody, installItems, isBeginnerConfig, isBeginnerProfile, manualStepCount, profileOfConfig, progress, statusLines, syncChecklistIssue, verifyItems } from '../checklist.mjs';
import { beginnerSteps, overviewColumns, overviewLines, overviewMarkdown, roleKinds } from '../overview.mjs';
import { isEnabledRoutine, kindsOf, rolesOf, sharedRolesOf } from '../routines.mjs';
import { LANGUAGES, missingKeys, resetMissing, t } from '#core/i18n/index.mjs';
import { loadProject } from '#core/init/project.mjs';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';
import { BEGINNER } from '#core/template/profile.mjs';

const beginner = (over = {}) => ({ repo: 'acme/demo', sessions: 'claude-routines', deploy: 'none', notify: 'none', run: 'actions', trialIssue: 'ano', beginner: true, ...over });
const classic = (over = {}) => beginner({ beginner: undefined, ...over });
const starter = () => JSON.parse(readFileSync(join(TEMPLATES_DIR, 'starter', 'dispatch.json'), 'utf8'));
const ids = (items) => items.map((i) => i.id);

test('starter data (T28b): ONE Routine (the implementer\'s); the reviewer A and the idea role share it; the rest stays in the file, switched off', () => {
  const r = starter().routines;
  const all = Object.entries(r).filter(([, x]) => isEnabledRoutine(x));
  const on = all.filter(([k]) => rolesOf(starter()).includes(k)); // T10h (#281): a role with `sharesWith` has no Routine of its own
  assert.equal(on.length, 1, `exactly 1 Routine on, got ${on.length}`);
  assert.deepEqual(on.map(([, x]) => x.druh), ['implementator'], 'the Routine belongs to the implementer');
  assert.deepEqual(all.map(([, x]) => x.druh).sort(), ['implementator', 'recenzent', 'zadavatel'], 'the flow issue -> PR -> review and the idea role are all on, in that one Routine');
  assert.equal(r['zadavatel-sonnet'].sharesWith, 'implementator-sonnet');
  assert.equal(r['recenzent-a'].sharesWith, 'implementator-sonnet');
  assert.deepEqual(sharedRolesOf(starter()), { 'recenzent-a': 'implementator-sonnet', 'zadavatel-sonnet': 'implementator-sonnet' }, 'no chain: both share the owner directly');
  assert.deepEqual(kindsOf(starter(), 'implementator-sonnet'), ['implementator', 'recenzent', 'zadavatel']);
  assert.equal(all.find(([, x]) => x.druh === 'recenzent')[1].riziko, 'A', 'risk A is the flow of the beginner');
  for (const [k, x] of Object.entries(r)) if (!isEnabledRoutine(x)) assert.equal(x.enabled, false, `${k}: switched off by the one line "enabled": false`);
  assert.ok(Object.keys(r).length > on.length, 'the switched-off roles are still there: switching one on is one line');
});

test('rolesOf = the enabled roles only; flipping `enabled` is the one line that brings a role back; roleKinds follows', () => {
  const data = starter();
  assert.deepEqual(rolesOf(data), ['implementator-sonnet']);
  assert.deepEqual(roleKinds(), ['implementator', 'recenzent', 'zadavatel']);
  data.routines['opravar-sonnet'].enabled = true;
  assert.deepEqual(rolesOf(data), ['implementator-sonnet', 'opravar-sonnet']);
  assert.deepEqual(rolesOf({ routines: { a: { druh: 'chat' } } }), ['a'], 'no `enabled` = on (the Dispatcher rule)');
  assert.deepEqual(rolesOf(null), []);
});

test('the beginner profile is explicit: only `beginner: true` / the repo-less workflows marker of a config switch it on', () => {
  assert.equal(isBeginnerProfile(beginner()), true);
  assert.equal(isBeginnerProfile(classic()), false, 'the same four choices made by hand keep the classic checklist');
  assert.equal(isBeginnerConfig({ workflows: { repoRef: BEGINNER.repoRef } }), true);
  assert.equal(isBeginnerConfig({ workflows: {} }), false);
  assert.equal(isBeginnerConfig({}), false);
  const cfg = { project: { repo: 'acme/demo' }, adapters: { sessions: 'claude-routines' }, workflows: { repoRef: BEGINNER.repoRef } };
  assert.equal(profileOfConfig(cfg).beginner, true);
  assert.equal(profileOfConfig({ ...cfg, workflows: {} }).beginner, false);
});

test('at most four manual steps: the template, the form, ONE token and the lock of the main branch (the test that keeps the cap)', () => {
  assert.deepEqual(BEGINNER_PRE_STEPS, ['template', 'form']);
  assert.ok(BEGINNER_MAX_MANUAL <= 4);
  assert.ok(manualStepCount(beginner()) <= BEGINNER_MAX_MANUAL, `got ${manualStepCount(beginner())}`);
  const user = installItems(beginner()).filter((i) => i.who === 'user' && !i.optional && !i.ongoing);
  assert.deepEqual(ids(user), ['routines', 'step-ruleset'], 'the token, then (T88d) the lock of the main branch');
  assert.equal(user[0].variant, 'beginner');
  assert.ok(user[0].url.endsWith('/settings/secrets/actions'), 'it points at the REPOSITORY secrets page');
  // the classic profile is as before (more manual items), so the cap is a property of the beginner profile
  assert.ok(manualStepCount(classic()) > BEGINNER_MAX_MANUAL);
  assert.ok(ids(installItems(classic())).includes('step-secrets'));
});

test('environments, approvers (and admin / merge) are optional ⚪; the step "secrets" is folded into the token item', () => {
  const items = installItems(beginner());
  assert.deepEqual(ids(items.filter((i) => i.optional)).sort(), [...BEGINNER_OPTIONAL].sort());
  assert.ok(!ids(items).includes('step-secrets'));
  assert.ok(ids(items).includes('routines') && ids(items).includes('first-run'));
  assert.equal(items.filter((i) => i.optional).some((i) => i.ongoing), false);
  for (const lang of LANGUAGES) for (const i of items.filter((x) => x.optional)) assert.ok(t(`overview.optional.${i.id}`, {}, lang).length > 20, `${lang}: a risk sentence for ${i.id}`);
  // the classic profile has no optional item at all
  assert.equal(installItems(classic()).some((i) => i.optional), false);
  // not claude-routines: nothing to fold the secret into, so the step stays
  assert.ok(ids(installItems(beginner({ sessions: 'codex' }))).includes('step-secrets'));
});

test('optional rows are shown (⚪, or ✅ when done) but never counted in done X/Y', () => {
  const rows = installItems(beginner()).filter((i) => !i.ongoing).map((item) => ({ item, state: item.optional ? 'todo' : 'done' }));
  const p = progress(rows);
  assert.equal(p.total, rows.filter((r) => !r.item.optional).length);
  assert.equal(p.done, p.total, 'all required done = ready, whatever the optional ones say');
  const lines = statusLines(rows, 'en');
  assert.match(lines[0], new RegExp(`done ${p.done}/${p.total}`));
  assert.ok(lines.slice(1).some((l) => l.startsWith('⚪')), 'an open optional row is ⚪, not ⬜ or ⚠️');
  const done = statusLines(rows.map((r) => (r.item.optional ? { ...r, state: 'done' } : r)), 'en');
  assert.ok(done.slice(1).every((l) => !l.startsWith('⚪')), 'a done optional row is ✅');
  const unknown = statusLines(rows.map((r) => (r.item.optional ? { ...r, state: 'unknown' } : r)), 'en');
  assert.ok(unknown.every((l) => !/verify by hand|ověř ručně/.test(l) || !l.startsWith('⚪')), 'nothing waits for an optional row, so no "verify by hand"');
});

test('the checklist issue: the optional items are plain bullets under their own heading; the issue closes when the required ones are done', async () => {
  const rows = (open) => installItems(beginner()).filter((i) => !i.ongoing).map((item) => ({ item, state: item.optional ? 'todo' : open ? 'todo' : 'done' }));
  const body = checklistBody(rows(false), 'en');
  assert.match(body, /## ⚪ Optional/);
  const optionalPart = body.slice(body.indexOf('## ⚪'));
  assert.doesNotMatch(optionalPart, /- \[[ x]\]/, 'no checkbox: the GitHub counter "x of y tasks" must not count them');
  for (const i of installItems(beginner()).filter((x) => x.optional)) assert.ok(optionalPart.includes(t(`overview.optional.${i.id}`, {}, 'en')), `risk of ${i.id}`);
  assert.match(checklistBody(rows(false), 'cs'), /## ⚪ Volitelné/);
  // an issue of an API double: created closed when only optional rows are open
  const issues = [];
  const calls = [];
  const api = async (m, p, b) => { calls.push(`${m} ${p}`); if (m === 'GET' && /\/labels\//.test(p)) return {}; if (m === 'POST' && /\/issues$/.test(p)) { issues.push(b); return { number: 7, html_url: 'https://x/7' }; } return {}; };
  const r = await syncChecklistIssue({ api, repo: 'acme/demo', rows: rows(false), lang: 'en', found: null });
  assert.equal(r.closed, true, 'ready = every REQUIRED item done');
  assert.ok(calls.some((c) => /^PATCH .*\/issues\/7$/.test(c)), 'and the issue is closed');
  const open = await syncChecklistIssue({ api, repo: 'acme/demo', rows: rows(true), lang: 'en', found: null });
  assert.equal(open.closed, false);
});

test('verification of the token item: a repository secret counts, an environment secret counts, neither is todo, an unreadable page is ⚠️ (never a false ✅)', async () => {
  const dir = project();
  const f = fakeGithub();
  await runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: { exec: f.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE } });
  const pr = loadProject(dir);
  const ctx = (api, p = beginner({ repo: 'acme/demo' })) => ({ api, repo: p.repo, root: dir, config: pr.config, releaseTrain: pr.releaseTrain, profile: p });
  const NAME = 'TEAMWAIN_DISPATCH_ENV';
  const notFound = () => Object.assign(new Error('Not Found'), { status: 404 });
  const apiOf = ({ repo, env }) => async (m, p) => {
    if (/\/actions\/secrets/.test(p)) return { secrets: (repo ?? []).map((name) => ({ name })) };
    if (/\/environments\/[^/]+\/secrets/.test(p)) { if (env === null) throw notFound(); return { secrets: (env ?? []).map((name) => ({ name })) }; }
    throw notFound();
  };
  const state = async (api, p) => (await verifyItems(installItems(p ?? beginner()), ctx(api, p))).find((r) => r.item.id === 'routines').state;
  assert.equal(await state(apiOf({ repo: [NAME], env: null })), 'done', 'repository secret, no environment at all');
  assert.equal(await state(apiOf({ repo: [], env: [NAME] })), 'done', 'environment secret (the classic place) is accepted too');
  assert.equal(await state(apiOf({ repo: ['OTHER'], env: null })), 'todo');
  assert.equal(await state(apiOf({ repo: [], env: [] })), 'todo');
  assert.equal(await state(async () => { throw Object.assign(new Error('Forbidden'), { status: 403 }); }), 'unknown');
  // the classic profile still reads only the environment (unchanged)
  assert.equal(await state(apiOf({ repo: [NAME], env: null }), classic()), 'todo');
  assert.equal(await state(apiOf({ repo: [], env: [NAME] }), classic()), 'done');
});

test('overview: the beginner sees "4 things", the optional group with a risk each, only the enabled AI roles; every text exists in en and cs', () => {
  for (const lang of LANGUAGES) {
    const cols = overviewColumns(beginner(), lang);
    assert.deepEqual(cols.map((c) => c.who), ['auto', 'ai', 'user', 'optional']);
    const opt = cols.find((c) => c.who === 'optional');
    assert.deepEqual(opt.rows.map((r) => r.id).sort(), [...BEGINNER_OPTIONAL].sort());
    for (const r of opt.rows) assert.ok(r.what && r.why, `${lang}: ${r.id}`);
    assert.deepEqual(cols.find((c) => c.who === 'ai').rows.filter((r) => r.id.startsWith('role-')).map((r) => r.id), ['role-implementator', 'role-recenzent', 'role-zadavatel']); // T10h: the idea role is listed (it lives in the one Routine of the implementer)
    assert.deepEqual(cols.find((c) => c.who === 'user').rows.map((r) => r.id), ['routines', 'step-ruleset', 'risk-b'], 'the token, the lock, and the standing duty (risk B) that is not a step');
  }
  const text = overviewLines(beginner(), 'en').join('\n');
  assert.match(text, /You do 4 things/);
  assert.doesNotMatch(text, /only mandatory click/, 'the classic sentence about merging does not apply');
  assert.equal(beginnerSteps(beginner(), 'cs').length, BEGINNER_MAX_MANUAL);
  assert.match(overviewMarkdown(beginner(), 'cs').join('\n'), /Uděláte 4 věci/);
  assert.deepEqual(beginnerSteps(classic(), 'en'), [], 'the classic profile has no such promise');
  assert.ok(overviewLines(classic(), 'en').join('\n').includes('only mandatory click'), 'classic unchanged');
  resetMissing();
  for (const lang of LANGUAGES) { overviewLines(beginner(), lang); overviewMarkdown(beginner(), lang); checklistBody(installItems(beginner()).filter((i) => !i.ongoing).map((item) => ({ item, state: 'unknown' })), lang); }
  assert.deepEqual(missingKeys(), []);
});

test('no secret value anywhere in the beginner texts (names of secrets only)', () => {
  const all = [...LANGUAGES.flatMap((l) => [...overviewLines(beginner(), l), ...overviewMarkdown(beginner(), l), checklistBody(installItems(beginner()).filter((i) => !i.ongoing).map((item) => ({ item, state: 'todo' })), l)])].join('\n');
  assert.doesNotMatch(all, /sk-ant-|trig_|ghp_|github_pat_/);
  assert.match(all, /TEAMWAIN_DISPATCH_ENV/);
});
