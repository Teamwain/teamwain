// T95c2 (#924): the parts under the command: times of the approval, the watching, the settings, the start of "what is new".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MR_CONTEXT, MR_TTL_MS, OK_TTL_MS, applyTap, checkApproved, checkPending, requestApproval } from '../approval.mjs';
import { createTag, tagSha } from '../create-tag.mjs';
import { gateProblem } from '../gate.mjs';
import { higherVersion, previousTag } from '../tag.mjs';
import { releaseSettings, settingsProblems } from '../settings.mjs';
import { POLL_MS, watchBuild } from '../watch.mjs';

const SHA = 'a'.repeat(40), KEY = 'k'.repeat(40), NOW = Date.parse('2026-12-23T09:00:00Z');
const BOT = { login: 'github-actions[bot]' };
/** A GitHub with the statuses of one commit; `at` = the time GitHub writes. */
function commit() {
  const statuses = [];
  const c = { statuses, at: NOW, repo: 'acme/demo', paginate: async () => statuses, call: async (m, path, body) => { statuses.unshift({ ...body, creator: BOT, created_at: new Date(c.at).toISOString() }); } };
  return c;
}
async function asked(o = {}) {
  const gh = commit();
  let tokens;
  const r = await requestApproval(gh, { version: '1.4.3', tag: 'v1.4.3-rc1', sha: SHA, key: KEY, runId: '100', now: NOW, deliver: async (req) => { tokens = req.tokens; return { sent: true }; }, ...o });
  return { gh, tokens, r };
}
const tapOf = (tokens, action = 'approve') => ({ repo: 'acme/demo', key: KEY, sha: SHA, action, nonce: tokens[action], run: '100' });
const doTap = (gh, tokens, o = {}) => applyTap(gh, { ...tapOf(tokens), runId: '200', now: NOW, recheck: async () => null, usedBefore: async () => false, ...o });

test('a request lasts 12 hours, not a minute more, and never comes from the future', async () => {
  const { gh, tokens } = await asked();
  const at = (now) => checkPending(gh.statuses, tapOf(tokens), { now }).reason;
  assert.equal(at(NOW + MR_TTL_MS), undefined);
  assert.equal(at(NOW + MR_TTL_MS + 1000), 'expired');
  assert.equal(at(NOW - 6 * 60_000), 'expired');
});

test('each button opens its own action only; a foreign author of the status or another run opens none', async () => {
  const { gh, tokens } = await asked();
  const ask = (o) => checkPending(gh.statuses, { ...tapOf(tokens), ...o }, { now: NOW });
  assert.equal(ask({}).ok, true);
  assert.equal(ask({ nonce: tokens.reject }).ok, false);
  assert.equal(ask({ action: 'reject' }).ok, false);
  assert.equal(ask({ run: '101' }).ok, false);
  assert.equal(ask({ sha: 'b'.repeat(40) }).ok, false, 'another commit');
  const honest = gh.statuses[0].description;
  for (const [a, b] of [['v=1.4.3', 'v=1.4.4'], ['g=v1.4.3-rc1', 'g=v1.4.3-rc2'], [/ t=\d+/, ` t=${NOW / 1000 + 1}`]]) {
    gh.statuses[0].description = honest.replace(a, b);
    assert.equal(ask({}).ok, false, String(b));
  }
  gh.statuses[0].description = honest;
  gh.statuses[0].creator = { login: 'someone' };
  assert.equal(ask({}).ok, false);
});

test('an answered request cannot be brought back by writing the old pending status again', async () => {
  const { gh, tokens } = await asked();
  const old = gh.statuses[0];
  await doTap(gh, tokens, { action: 'reject', nonce: tokens.reject });
  gh.statuses.unshift({ ...old });
  assert.equal((await doTap(gh, tokens)).reason, 'used');
  gh.statuses[1].created_at = 'x';
  assert.equal((await doTap(gh, tokens)).reason, 'used', 'a final status without a readable time counts');
});

test('a used button speaks up after the request ran out as well; a foreign code still learns nothing', async () => {
  const { gh, tokens } = await asked();
  const late = (o = {}) => doTap(gh, tokens, { now: NOW + MR_TTL_MS + 1000, usedBefore: async () => 'done', ...o });
  assert.equal((await late()).reason, 'dead');
  assert.equal((await late({ nonce: 'x'.repeat(22) })).reason, 'used');
  assert.equal((await late({ usedBefore: async () => 'running' })).reason, 'used');
  assert.equal((await late({ usedBefore: async () => null })).reason, 'expired');
});

test('the approval opens the tag for an hour and in its own run only; a later status closes it', async () => {
  const { gh, tokens } = await asked();
  assert.equal((await doTap(gh, tokens)).ok, true);
  const open = (o = {}) => checkApproved(gh.statuses, { key: KEY, sha: SHA, repo: 'acme/demo', runId: '200', now: NOW, ...o });
  assert.deepEqual([open().ok, open().version, open().tag], [true, '1.4.3', 'v1.4.3-rc1']);
  assert.equal(open({ now: NOW + OK_TTL_MS + 1000 }).reason, 'expired');
  assert.equal(open({ now: NOW - 6 * 60_000 }).reason, 'expired', 'an approval from the future');
  assert.equal(checkApproved([{ ...gh.statuses[0], creator: { login: 'someone' } }], { key: KEY, sha: SHA, repo: 'acme/demo', runId: '200', now: NOW }).ok, false, 'written by somebody else');
  for (const o of [{ runId: '201' }, { sha: 'b'.repeat(40) }, { repo: 'evil/demo' }]) assert.equal(open(o).ok, false, JSON.stringify(o));
  for (const state of ['pending', 'failure', 'error']) assert.equal(checkApproved([{ ...gh.statuses[0], state }], { key: KEY, sha: SHA, repo: 'acme/demo', runId: '200', now: NOW }).ok, false, state);
  gh.statuses.unshift({ context: MR_CONTEXT, state: 'failure', creator: BOT });
  assert.equal(open().ok, false);
});

test('the request: no key = nothing written; too long = nothing written; equal codes = an error', async () => {
  const none = await asked({ key: '' });
  assert.deepEqual([none.r.status, none.gh.statuses.length], ['noKey', 0]);
  const long = await asked({ tag: `release/${'x'.repeat(40)}-1` });
  assert.deepEqual([long.r.status, long.gh.statuses.length], ['tooLong', 0]);
  await assert.rejects(asked({ rand: (n) => Buffer.alloc(n) }), /same code twice/);
});

test('createTag: an answer that is not clear is never a success', async () => {
  const gh = (get, post) => ({ raw: async (m) => (m === 'GET' ? get.shift() : post) });
  const none = { status: 404 }, on = (sha) => ({ status: 200, data: { ref: 'refs/tags/v1', object: { type: 'commit', sha } } });
  assert.deepEqual(await createTag(gh([none, on(SHA)], { status: 502 }), { tag: 'v1', sha: SHA }), { ok: true });
  const other = 'b'.repeat(40);
  const make = (get, post) => createTag(gh(get, post), { tag: 'v1', sha: SHA });
  assert.deepEqual(await make([none, none], { status: 403 }), { ok: false, reason: 'tagRefused' });
  assert.deepEqual(await make([none, none], { status: 422 }), { ok: false, reason: 'tagRefused' });
  assert.deepEqual(await make([none, none], { status: 429 }), { ok: false, reason: 'tagBusy' }, 'a limit of GitHub says nothing about the rules of the project');
  assert.deepEqual(await make([none, none], { status: 403, data: { message: 'You have exceeded a secondary rate limit' } }), { ok: false, reason: 'tagBusy' });
  assert.deepEqual(await make([none, on(SHA)], { status: 429 }), { ok: false, reason: 'tagExists' });
  assert.deepEqual(await make([none, on(SHA)], { status: 422 }), { ok: false, reason: 'tagExists' }, 'made by somebody faster, even on our commit');
  assert.deepEqual(await make([none, on(other)], { status: 201, data: { object: { sha: other } } }), { ok: false, reason: 'tagFailed' });
  assert.deepEqual(await make([none, none], { status: 502 }), { ok: false, reason: 'tagFailed' });
  assert.deepEqual(await make([none, { status: 500 }], { status: 502 }), { ok: false, reason: 'tagFailed' });
  const annotated = { status: 200, data: { ref: 'refs/tags/v1', object: { type: 'tag', sha: SHA } } };
  assert.equal(await tagSha(gh([annotated]), 'v1'), 'other', 'an annotated tag is not our tag, whatever its number says');
  assert.deepEqual(await make([none, annotated], { status: 502 }), { ok: false, reason: 'tagFailed' });
  await assert.rejects(createTag(gh([{ status: 500 }], { status: 201 }), { tag: 'v1', sha: SHA }));
});

const NAME = { android: 'Android app', ios: 'iPhone app' };
const settings = { ...releaseSettings({ mobile: { release: { enabled: true, service: { app: { slug: 'svc' }, checks: { android: { name: NAME.android, delivery: 'testers' }, ios: { name: NAME.ios, delivery: 'testers' } } } } } }), startMinutes: 15, watchMinutes: 60 };
const run = (platform, conclusion) => ({ id: 1, name: NAME[platform], head_sha: SHA, app: { slug: 'svc' }, status: conclusion ? 'completed' : 'in_progress', conclusion, started_at: new Date(NOW).toISOString() });
async function watch(timeline, tagSha = SHA) {
  let clock = NOW;
  const told = [];
  const minute = () => (clock - NOW) / 60_000;
  const rows = await watchBuild({
    settings, release: { sha: SHA, tag: 'v1.4.3-rc1', tagAt: new Date(NOW) }, now: () => clock, sleep: async (ms) => { clock += ms; },
    read: async () => ({ checks: timeline(minute()), tagSha: typeof tagSha === 'function' ? tagSha(minute()) : tagSha }), onNotStarted: async (list) => { told.push([minute(), list]); },
  });
  return { rows, told, minutes: minute() };
}

test('watching: waits for the slower platform, a failure of one does not end the other', async () => {
  const r = await watch((m) => [run('android', 'failure'), run('ios', m >= 40 ? 'success' : null)]);
  assert.deepEqual([r.rows.android.state, r.rows.ios.state, r.minutes, r.told.length], ['selhalo', 'u-testeru', 40, 0]);
});

test('watching: no check in time = told once, exactly for the platform that is missing; the end is never later than the limit and never a success', async () => {
  const none = await watch(() => []);
  assert.deepEqual(none.told, [[15, ['android', 'ios']]]);
  assert.equal(none.minutes, 60);
  assert.deepEqual(Object.values(none.rows).map((r) => r.state), ['nezname', 'nezname']);
  assert.deepEqual((await watch(() => [run('ios', 'success')])).told, [[15, ['android']]]);
  const stuck = await watch(() => [run('android', null), run('ios', null)]);
  assert.deepEqual([stuck.rows.android.state, stuck.told.length, stuck.minutes], ['nezname', 0, 60]);
});

test('watching: a failed reading is tried again; a tag on another commit ends it at once, a missing one when it is seen twice', async () => {
  const r = await watch((m) => { if (m < 3) throw new Error('down'); return [run('android', 'success'), run('ios', 'success')]; });
  assert.deepEqual([r.rows.ios.state, r.minutes], ['u-testeru', 3 * (POLL_MS / 60_000)]);
  const moved = await watch(() => [run('android', 'success'), run('ios', 'success')], 'b'.repeat(40));
  assert.deepEqual([moved.rows.ios.reason, moved.minutes], ['tagMoved', 0]);
  const gone = await watch(() => [run('android', 'success'), run('ios', 'success')], null);
  assert.deepEqual([gone.rows.ios.reason, gone.minutes], ['tagMoved', POLL_MS / 60_000]);
  const late = await watch(() => [run('android', 'success'), run('ios', 'success')], (m) => (m === 0 ? null : SHA));
  assert.deepEqual([late.rows.ios.state, late.told.length], ['u-testeru', 0], 'a tag that is not visible in the first second is not a deleted tag');
});

test('watching: nothing is said about a missing start without a fresh reading', async () => {
  const r = await watch((m) => { if (m >= 10 && m < 30) throw new Error('down'); return []; });
  assert.deepEqual(r.told, [[30, ['android', 'ios']]]);
  assert.deepEqual((await watch((m) => { if (m >= 10) throw new Error('down'); return []; })).told, []);
});

test('the build service is recognised by every given part of its identity, the same way everywhere', () => {
  const red = { id: 1, name: 'x', head_sha: SHA, status: 'completed', conclusion: 'failure', app: { id: 7, slug: 'svc' } };
  const green = { id: 2, name: 'Tests', head_sha: SHA, status: 'completed', conclusion: 'success', app: { id: 15368, slug: 'github-actions' } };
  const of = (serviceApp) => gateProblem({ checks: [red, green], statuses: [], tests: ['Tests'], serviceApp, sha: SHA }).ok;
  assert.deepEqual([{ id: 7 }, { slug: 'svc' }, { id: 7, slug: 'svc' }, { id: 7, slug: 'other' }, { id: 8, slug: 'svc' }, {}].map(of), [true, true, true, false, false, false]);
});

test('higherVersion: only a higher one, compared as numbers', () => {
  const tags = ['v1.9.0-rc4', 'v1.10.0-rc1', 'v9', 'x'];
  assert.deepEqual(['1.9.1', '1.10.0', '1.10', '2.0.0'].map((version) => higherVersion({ version, tags })), ['1.10.0', null, null, null]);
  assert.equal(higherVersion({ version: '1.0.0', tags: [] }), null);
});

test('previousTag: the newest attempt of the newest older version', () => {
  const tags = ['v1.9.0-rc1', 'v1.10.0-rc2', 'v1.10.0-rc10', 'v1.11.0-rc1', 'v2.0.0-rc1', 'x', 'v1.10.0'];
  assert.equal(previousTag({ version: '1.11.0', tags }), 'v1.10.0-rc10');
  assert.equal(previousTag({ version: '1.9.0', tags }), null);
  assert.equal(previousTag({ version: '3.0', tags: ['build+7/2.0', 'buildd7/2.5'], pattern: 'build+{n}/{version}' }), 'build+7/2.0');
});

test('settings: off without `enabled: true`; every missing or dangerous part has its own code and no value', () => {
  for (const mobile of [undefined, {}, { release: {} }, { release: { enabled: false } }, { release: { enabled: 'true' } }]) assert.equal(releaseSettings({ mobile }), null);
  assert.deepEqual(settingsProblems(null), ['off']);
  const good = { enabled: true, versionFiles: ['android/app/build.gradle'], tests: ['Tests'], service: { app: { id: 5 }, checks: { android: { name: 'a' }, ios: { name: 'b' } } } };
  const of = (o) => settingsProblems(releaseSettings({ mobile: { release: { ...good, ...o } } }));
  assert.deepEqual(of({}), []);
  assert.deepEqual(of({ platforms: ['ios'], service: { app: { slug: 's' }, checks: { ios: { name: 'b' } } } }), []);
  const token = ['ghp', '_0123456789abcdefghijABCDEFGHIJ'].join('');
  for (const [o, code] of [
    [{ platforms: [] }, 'platforms'], [{ versionFiles: ['../pubspec.yaml'] }, 'versionFiles'], [{ versionFiles: ['other.txt'] }, 'versionFiles'], [{ tests: [] }, 'tests'], [{ tagPattern: 'v{version}' }, 'tagPattern'],
    [{ service: { ...good.service, app: {} } }, 'app'], ...[{ slug: 'github-actions' }, { slug: 'GitHub-Actions' }, { id: 15368 }].map((app) => [{ service: { ...good.service, app } }, 'actionsApp']), [{ service: { ...good.service, checks: { android: { name: 'a' } } } }, 'checks'],
    ...['http://b.example.test', 'https://u:p@b.example.test', 'https://b.example.test/?k=1'].map((url) => [{ service: { ...good.service, url } }, 'url']),
    [{ startMinutes: 30, watchMinutes: 30 }, 'minutes'], [{ tests: [token] }, 'secret'],
  ]) assert.ok(of(o).includes(code), `${code}: ${JSON.stringify(of(o))}`);
});

test('a request and an approval belong to one repository, also with the same key, commit and run (a copy of a project)', async () => {
  const { gh, tokens } = await asked();
  const ask = (repo) => checkPending(gh.statuses, { ...tapOf(tokens), repo }, { now: NOW });
  assert.deepEqual([ask('acme/demo').ok, ask('Acme/Demo').ok, ask('acme/copy').reason], [true, true, 'foreign']);
  const copy = { ...commit(), repo: 'acme/copy' };
  copy.statuses.push(...gh.statuses);
  copy.paginate = async () => copy.statuses;
  assert.equal((await doTap(copy, tokens)).reason, 'foreign');
  await doTap(gh, tokens);
  const moved = gh.statuses.map((s) => ({ ...s, target_url: s.target_url?.replace('acme/demo', 'acme/copy') }));
  const open = (repo, statuses) => checkApproved(statuses, { key: KEY, sha: SHA, repo, runId: '200', now: NOW });
  assert.equal(open('acme/demo', gh.statuses).ok, true);
  assert.equal(open('acme/copy', moved).reason, 'notApproved', 'the address of the run alone proves nothing');
  await assert.rejects(asked({}).then(() => requestApproval({ ...commit(), repo: undefined }, { version: '1.4.3', tag: 'v1.4.3-rc1', sha: SHA, key: KEY, runId: '100', now: NOW, deliver: async () => ({ sent: true }) })), /name of the repository/);
});
