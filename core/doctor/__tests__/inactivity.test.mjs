// T41g (#864): `doctor --online` says when GitHub switched off the scheduled workflows after two months without a change. OFFLINE (fake client), GET only.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LANGUAGES, t, translator } from '#core/i18n/index.mjs';
import { checkInactivityOnline, workflowUrl } from '../checks-inactivity.mjs';
import { SCHED_FILES } from '#core/init/sched-trigger.mjs';
import { onlineChecks } from '../online.mjs';
import { baseFacts, ids } from './helpers.mjs';

const CRON = "on:\n  schedule:\n    - cron: '17 3 * * 1'\n";
const FILES = { 'backend-keepalive.yml': CRON, 'night-summary.yml': CRON, 'pr-tests.yml': 'on: pull_request\n' };
const facts = (over = {}, cfg) => baseFacts({ workflows: FILES, ...over }, cfg);
const wf = (file, state) => ({ name: 'any', path: `.github/workflows/${file}`, state });
const client = (answer) => { const calls = []; return { calls, call: async (m, p) => { calls.push(`${m} ${p}`); const r = typeof answer === 'function' ? answer(p) : answer; if (r instanceof Error) throw r; return r; } }; };
const list = (...workflows) => client({ total_count: workflows.length, workflows });
const url = (file) => `https://github.com/acme/demo/actions/workflows/${file}`;

describe('doctor: regular jobs switched off by GitHub (online)', () => {
  test('keepalive = an error with the link; another workflow = a warning with its name and link', async () => {
    const out = await checkInactivityOnline(list(wf('backend-keepalive.yml', 'disabled_inactivity'), wf('night-summary.yml', 'disabled_inactivity')), facts());
    assert.deepEqual(ids(out), ['error:schedule-inactivity', 'warn:schedule-inactivity']);
    assert.ok(out[0].message.includes(url('backend-keepalive.yml')) && /database/.test(out[0].message));
    assert.ok(out[1].message.includes(url('night-summary.yml')) && out[1].message.includes('night-summary') && !/database/.test(out[1].message));
  });
  test('active = nothing; switched off by hand = a note, only for a workflow with a schedule; a generated workflow of GitHub is ignored', async () => {
    assert.deepEqual(await checkInactivityOnline(list(wf('backend-keepalive.yml', 'active'), { path: 'dynamic/pages/pages-build-deployment', state: 'disabled_inactivity' }), facts()), []);
    const out = await checkInactivityOnline(list(wf('backend-keepalive.yml', 'disabled_manually'), wf('pr-tests.yml', 'disabled_manually')), facts());
    assert.deepEqual(ids(out), ['info:schedule-inactivity']);
    assert.ok(out[0].message.includes(url('backend-keepalive.yml')));
  });
  test('an error of the API, an answer of another shape or an endless list = the warning "cannot verify", never silence', async () => {
    const full = { workflows: Array.from({ length: 100 }, () => wf('a.yml', 'active')) };
    for (const bad of [Object.assign(new Error('x'), { status: 403 }), new Error('no network'), {}, null, full]) {
      const out = await checkInactivityOnline(client(bad), facts());
      assert.deepEqual(ids(out), ['warn:schedule-inactivity']);
      assert.match(out[0].message, /Cannot verify/);
    }
  });
  test('the second page is read', async () => {
    const gh = client((p) => (p.endsWith('&page=2') ? { workflows: [wf('night-summary.yml', 'disabled_inactivity')] } : { workflows: Array.from({ length: 100 }, () => wf('a.yml', 'active')) }));
    assert.deepEqual(ids(await checkInactivityOnline(gh, facts())), ['warn:schedule-inactivity']);
    assert.equal(gh.calls.length, 2);
  });
  test('schedules.trigger: worker = silence for the files the Worker starts, the other jobs are reported; no other job = GitHub is not asked', async () => {
    const worker = (c) => ({ ...c, schedules: { trigger: 'worker' } });
    const gh = list(...SCHED_FILES.map((f) => wf(f, 'disabled_inactivity')), wf('night-summary.yml', 'disabled_inactivity'));
    const out = await checkInactivityOnline(gh, facts({}, worker));
    assert.deepEqual(ids(out), ['warn:schedule-inactivity']);
    assert.ok(out[0].message.includes(url('night-summary.yml')));
    const none = list(wf('backend-keepalive.yml', 'disabled_inactivity'));
    assert.deepEqual(await checkInactivityOnline(none, facts({ workflows: { 'backend-keepalive.yml': CRON, 'pr-tests.yml': 'on: pull_request\n' } }, worker)), []);
    assert.deepEqual(none.calls, []);
  });
  test('no workflow with a schedule = silence without a request; workflows that could not be read locally are asked about', async () => {
    const gh = list(wf('backend-keepalive.yml', 'disabled_inactivity'));
    assert.deepEqual(await checkInactivityOnline(gh, facts({ workflows: { 'pr-tests.yml': 'on: pull_request\n' } })), []);
    assert.deepEqual(gh.calls, []);
    assert.deepEqual(ids(await checkInactivityOnline(gh, facts({ workflows: {}, errors: { workflows: 'EACCES' } }))), ['error:schedule-inactivity']);
  });
  test('a project whose app type has no free database is not told that its database sleeps', async () => {
    const run = async (profile) => checkInactivityOnline(list(wf('backend-keepalive.yml', 'disabled_inactivity')), facts({}, (c) => ({ ...c, app: { ...c.app, profile } })));
    assert.deepEqual(ids(await run('web-auth')), ['error:schedule-inactivity']);
    const other = await run('expo');
    assert.deepEqual(ids(other), ['warn:schedule-inactivity']);
    assert.doesNotMatch(other[0].message, /database/);
  });
  test('wired into onlineChecks, which stays read-only (GET only)', async () => {
    const gh = client((p) => (p.includes('/actions/workflows') ? { workflows: [wf('backend-keepalive.yml', 'disabled_inactivity')] } : {}));
    assert.ok(ids(await onlineChecks(facts(), gh)).includes('error:schedule-inactivity'));
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
  test('texts exist in every language and the first sentence has no technical word', async () => {
    for (const lang of LANGUAGES) for (const k of ['keepalive', 'off', 'manual', 'unreadable']) {
      const text = t(`doctor.inactivity.${k}`, { name: 'n', url: 'u', status: '403' }, lang);
      assert.ok(text.length > 60 && !/\{\w+\}/.test(text), `${lang} ${k}`);
      assert.doesNotMatch(text.split('. ')[0], /workflow|cron|schedule|API|repo|keepalive|disabled/i, `${lang} ${k}`);
    }
    const [f] = await checkInactivityOnline(list(wf('backend-keepalive.yml', 'disabled_inactivity')), facts({ tr: translator('cs') }));
    assert.match(f.message, /supabase\.com a obnovte ho\.$/);
    assert.match(f.message, /^GitHub vypnul pravidelné úlohy, protože se v projektu dva měsíce nic nezměnilo\./);
  });
  test('a file name cannot break out of the link', () => assert.equal(workflowUrl('a/b', 'x y/../?.yml'), 'https://github.com/a/b/actions/workflows/x%20y%2F..%2F%3F.yml'));
});

describe('mutations', () => {
  const file = fileURLToPath(new URL('../checks-inactivity.mjs', import.meta.url));
  const src = readFileSync(file, 'utf8');
  const mutant = async (name, from, to) => {
    assert.ok(src.includes(from), 'the mutated code exists');
    const path = fileURLToPath(new URL(`../checks-inactivity.mut-${name}-${process.pid}.mjs`, import.meta.url));
    writeFileSync(path, src.replace(from, to));
    try { return await import(path); } finally { rmSync(path, { force: true }); }
  };
  test('without the difference of keepalive the error disappears', async () => {
    const m = await mutant('a', 'file === KEEPALIVE_FILE && usesKeepalive(config)', 'false');
    assert.deepEqual(ids(await m.checkInactivityOnline(list(wf('backend-keepalive.yml', 'disabled_inactivity')), facts())), ['warn:schedule-inactivity']);
  });
  test('"all fine" on an error of the API would be silent', async () => {
    const m = await mutant('b', "return [warn(ID, t('doctor.inactivity.unreadable'", "return [] || [warn(ID, t('doctor.inactivity.unreadable'");
    assert.deepEqual(await m.checkInactivityOnline(client(new Error('x')), facts()), []);
  });
});
