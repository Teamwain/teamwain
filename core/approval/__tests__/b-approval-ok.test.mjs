// Ported from <upstream> scripts/release/__tests__/b-approval-ok.test.mjs @ 8e2a265 (UPSTREAM.md); fixtures: acme/demo.
// VETO-B2-1 (#1006): klepnutí Schválit (`ok=`) vázané na konkrétní běh tapu, platnost 24 h, žádné `b-reject` (lib/b-approval-ok.mjs) — node --test, bez sítě.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ghClient } from '#core/github/gh.mjs';
import * as ok from '#core/approval/b-approval-ok.mjs';
import { B_CONTEXT, B_CREATOR, B_KEY_NAME, checkApproved, bApprovalOk, approvedHint, bOkMark, approvedDescription, B_OK_TTL_MS, B_REJECT_CONTEXT } from '#core/approval/b-approval.mjs';
import { KEY, SHA, OTHER, NOW, AT, TAP_RUN, TAP_URL, REPO, OK_MARK, pending, success, successFor } from './helpers.mjs';

const HOUR = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const check = (statuses, over = {}) => checkApproved(statuses, { key: KEY, n: 7, sha: SHA, repo: REPO, now: NOW, ...over });
const failure = (ms) => ({ context: B_CONTEXT, state: 'failure', description: 'Zamítnuto klepnutím', created_at: iso(ms), creator: { login: B_CREATOR } });
const veto = (over = {}) => ({ context: B_REJECT_CONTEXT, state: 'failure', description: 'veto', created_at: iso(NOW - HOUR), creator: { login: 'pm-dispecer[bot]' }, ...over });

test('konstanty: b-approval.mjs reexportuje stejná jména; kontext/tvůrce/klíč sedí; bez cyklického importu; TTL 24 h', () => {
  for (const name of ['bOkMark', 'approvedDescription', 'checkApproved', 'bApprovalOk', 'approvedHint', 'latestOf', 'B_OK_TTL_MS', 'B_REJECT_CONTEXT']) {
    assert.equal(ok[name] !== undefined, true, name);
  }
  assert.equal(checkApproved, ok.checkApproved);
  assert.equal(bApprovalOk, ok.bApprovalOk);
  assert.equal(B_OK_TTL_MS, 24 * HOUR);
  assert.equal(B_REJECT_CONTEXT, 'release-train/b-reject');
  const src = readFileSync(new URL('../b-approval-ok.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from '\.\/b-approval\.mjs'/, 'b-approval-ok.mjs z b-approval.mjs neimportuje');
  assert.ok(src.includes(`const CONTEXT = '${B_CONTEXT}';`), 'kontext = B_CONTEXT');
  assert.ok(src.includes(`const CREATOR = '${B_CREATOR}';`), 'tvůrce = B_CREATOR');
  assert.ok(src.includes(`const KEY_NAME = '${B_KEY_NAME}';`), 'jméno klíče = B_KEY_NAME');
  assert.ok(approvedDescription({ mark: OK_MARK, run: '9'.repeat(15), at: AT }).length <= 140, 'popis ≤ 140 znaků');
  assert.match(success().description, new RegExp(` ok=${OK_MARK} r=${TAP_RUN} at=${AT}$`));
  assert.equal(bOkMark(KEY, { n: 7, sha: SHA, run: TAP_RUN, at: AT }), OK_MARK, 'otisk spočítaný nezávisle (helpers.mjs)');
});

test('(h) platné klepnutí → ano; nejnovější status rozhoduje', () => {
  assert.deepEqual(check([success(), pending({ created_at: '2026-10-20T09:30:00Z' })]), { ok: true });
  assert.equal(check([successFor({ at: Math.floor((NOW - 23 * HOUR) / 1000) })]).ok, true, '23 h → ještě platí');
});

test('(a) Zamítnout → pak success se starým ok= → ne', () => {
  // vlastník klepl Schválit (AT), pak nová žádost a Zamítnout; workflow z PR znovu zapíše starý success (stejný popis i odkaz, čerstvé created_at).
  const replay = success({ created_at: iso(NOW - 60_000) });
  const stack = [replay, failure(AT * 1000 + HOUR), pending({ created_at: iso(AT * 1000 + 30 * 60_000) }), success()];
  assert.match(check(stack).reason, /zamítnuto \(failure/, 'Zamítnout je veto (#1013)');
  assert.equal(approvedHint(stack, { now: NOW }), false);
  // Jednorázovost i bez failure: po klepnutí nová žádost, pak znovu zapsaný starý success → ne.
  const noFail = [replay, pending({ created_at: iso(AT * 1000 + 30 * 60_000) }), success()];
  assert.match(check(noFail).reason, /po klepnutí vznikl na hlavě jiný status/);
  assert.equal(approvedHint(noFail, { now: NOW }), false);
  // #1013 (rozhodnutí Chatu): Zamítnout (failure) na hlavě je veto odolné vůči pořadí — ani novější platné klepnutí ho nepřebije.
  const at2 = AT + 2 * 3600;
  assert.match(check([successFor({ run: '6000', at: at2 }), failure(AT * 1000 + HOUR), success()]).reason, /zamítnuto \(failure/);
  // Status bez čitelného času = vznikl po klepnutí (fail closed).
  assert.equal(check([success(), { ...failure(0), created_at: 'nesmysl' }]).ok, false);
});

test('(b) ok= z jiného r / at / PR / sha → ne', () => {
  const swap = (over) => success({ description: approvedDescription({ mark: OK_MARK, run: TAP_RUN, at: AT, ...over }) });
  assert.match(check([swap({ run: '5152' })]).reason, /neplatný otisk/, 'jiný běh');
  assert.match(check([swap({ at: AT + 60 })]).reason, /neplatný otisk/, 'jiný čas');
  assert.match(check([success()], { n: 8 }).reason, /neplatný otisk/);
  assert.match(check([success()], { sha: OTHER }).reason, /neplatný otisk/);
  assert.match(check([success({ description: approvedDescription({ mark: '0'.repeat(32), run: TAP_RUN, at: AT }) })]).reason, /neplatný otisk/, 'bez klíče');
});

test('(c) at starší 24 h → ne; (d) at z budoucnosti → ne', () => {
  assert.match(check([success()], { now: AT * 1000 + B_OK_TTL_MS + 1000 }).reason, /vypršela/);
  assert.equal(check([success()], { now: AT * 1000 + B_OK_TTL_MS - 1000 }).ok, true, 'těsně před 24 h ještě platí');
  assert.match(check([success()], { now: AT * 1000 - 6 * 60_000 }).reason, /budoucnosti/);
  assert.equal(check([success()], { now: AT * 1000 - 4 * 60_000 }).ok, true, 'tolerance 5 min (hodiny runneru)');
});

test('(e) po platném success jiný status kontextu → ne', () => {
  assert.match(check([pending({ created_at: iso(NOW - 60_000) }), success()]).reason, /stav pending/);
  assert.match(check([failure(NOW - 60_000), success()]).reason, /zamítnuto \(failure/);
  assert.match(check([success({ creator: { login: 'evil' } }), success()]).reason, /nezaložil kapitán/);
});

test('(f) release-train/b-reject v jakémkoli stavu, od kohokoli → ne (i pro cestu Schválit)', () => {
  for (const state of ['success', 'failure', 'error', 'pending']) {
    assert.match(check([success(), veto({ state })]).reason, /veto/, state);
    assert.equal(approvedHint([success(), veto({ state })], { now: NOW }), false, state);
  }
  assert.match(check([veto({ creator: { login: 'github-actions[bot]' }, created_at: '2020-01-01T00:00:00Z' }), success()]).reason, /veto/, 'i starší než klepnutí');
});

test('(g) target_url chybí / jiný běh / jiné repo → ne', () => {
  const { target_url: _drop, ...noUrl } = success();
  assert.match(check([noUrl]).reason, /odkaz statusu/);
  assert.match(check([success({ target_url: `https://github.com/${REPO}/actions/runs/5152` })]).reason, /odkaz statusu/);
  assert.match(check([success({ target_url: `https://github.com/evil/r/actions/runs/${TAP_RUN}` })]).reason, /odkaz statusu/);
  assert.match(check([success()], { repo: undefined }).reason, /odkaz statusu/, 'bez repa fail closed');
  assert.equal(success().target_url, TAP_URL);
});

test('(i) starý tvar (ok= bez r=/at=) → ne, i v nápovědě plánu', () => {
  const old = success({ description: `Schváleno klepnutím · ok=${'2'.repeat(32)}` });
  assert.match(check([old]).reason, /starý tvar neplatí/);
  assert.equal(approvedHint([old], { now: NOW }), false);
});

test('approvedHint (plán bez klíče): čerstvý → true; starý / prošlý / z budoucnosti / s b-reject / po klepnutí jiný status → false', () => {
  assert.equal(approvedHint([success()], { now: NOW }), true);
  assert.equal(approvedHint([success()], { now: AT * 1000 + B_OK_TTL_MS + 1000 }), false, 'prošlý');
  assert.equal(approvedHint([success()], { now: AT * 1000 - HOUR }), false, 'z budoucnosti');
  assert.equal(approvedHint([success(), veto()], { now: NOW }), false);
  assert.equal(approvedHint([success({ created_at: iso(NOW) }), failure(NOW - HOUR), success()], { now: NOW }), false);
  assert.equal(approvedHint([pending()], { now: NOW }), false);
});

/** Skutečný ghClient nad falešným fetch: statusy hlavy po stránkách 100 (nejnovější první). */
function pagedGh(list) {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    const page = Number(new URL(url).searchParams.get('page') ?? 1);
    return { status: 200, ok: true, headers: new Map(), text: async () => JSON.stringify(list.slice((page - 1) * 100, page * 100)) };
  };
  return { gh: ghClient({ token: 't', repo: REPO, fetchImpl, retries: 0 }), seen };
}
const noise = (k) => Array.from({ length: k }, (_, i) => ({ context: `ci/x-${i}`, state: 'success', description: 'x', created_at: iso(NOW - 60_000), creator: { login: 'evil' } }));

test('bApprovalOk: statusy strict po všech stránkách (> 100 statusů, schválení na 2. stránce); b-reject na 2. stránce → ne', async () => {
  const a = pagedGh([...noise(150), success()]);
  assert.equal(await bApprovalOk(a.gh, { key: KEY, n: 7, sha: SHA, now: NOW }), true);
  assert.equal(a.seen.length, 2, 'dvě stránky');
  const b = pagedGh([success(), ...noise(120), veto()]);
  assert.equal(await bApprovalOk(b.gh, { key: KEY, n: 7, sha: SHA, now: NOW }), false, 'veto na 2. stránce');
  const c = pagedGh([success(), ...noise(3000)]);
  await assert.rejects(() => bApprovalOk(c.gh, { key: KEY, n: 7, sha: SHA, now: NOW }), /víc než 30 stránek/, 'oříznutý výpis = výjimka (PR se přeskočí)');
  assert.equal(await bApprovalOk(pagedGh([success()]).gh, { key: KEY, n: 7, sha: SHA, now: AT * 1000 + B_OK_TTL_MS + 1 }), false, 'prošlé');
  assert.equal(await bApprovalOk(a.gh, { key: '', n: 7, sha: SHA, now: NOW }), false, 'bez klíče');
  assert.equal(await bApprovalOk(a.gh, { key: KEY, n: 7, sha: 'x', now: NOW }), false, 'neplatné SHA');
});
