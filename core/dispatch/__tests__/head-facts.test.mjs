// Ported from <upstream> scripts/ops/__tests__/head-facts.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): the pure facts for the head (acceptShasOf, reviewsForHead, chatOksForHead, freshReportFor, cueOf)
// and the check-run helpers. `resolveRealHead` tests live in core/train/__tests__/real-head.test.mjs (T2g2b). Port change (T2l2): the owner login = `actors` (the last parameter); an empty list = nobody.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { acceptShasOf, chatOksForHead, freshReportFor, reviewsForHead, cueOf, headChecks, docsVerifyDone, prTestsDone, newest, reportAfter } from '../head-facts.mjs';

const sha = (c) => c.repeat(40);
const H = sha('1'); const X = sha('2'); const F = sha('5');
const ACTORS = ['acme-owner'];
describe('fakta pro hlavu (čisté funkce)', () => {
  const owner = (body, at, id) => ({ id, user: { login: 'acme-owner' }, body, created_at: at, updated_at: at });
  const base = { number: 986, head: { sha: H }, acceptShas: [H, X], headDate: '2026-11-06T09:09:53Z' };
  test('acceptShasOf: vždy obsahuje H; bez acceptShas jen [H]', () => {
    assert.deepEqual(acceptShasOf({ head: { sha: H } }), [H]);
    assert.deepEqual(acceptShasOf({ head: { sha: H }, acceptShas: [X] }), [H, X]);
  });
  test('recenze, chat-ok a REPORT platí pro X; cizí autor a SHA mimo acceptShas ne', () => {
    const comments = [
      owner('## REPORT pro Chat — opravy', '2026-11-06T09:11:21Z', 1),
      owner(`## RECENZE — OK (Chat, riziko B)\n\n<!-- chat-ok:${X} -->`, '2026-11-06T10:09:27Z', 2),
      owner(`## RECENZE — riziko B, review dělá Chat\n<!-- recenzent:${X} -->`, '2026-11-06T10:16:41Z', 3),
      { id: 4, user: { login: 'evil' }, body: `## RECENZE — OK\n<!-- chat-ok:${H} -->`, created_at: '2026-11-06T11:00:00Z' },
      owner(`## RECENZE — OK\n<!-- chat-ok:${F} -->`, '2026-11-06T11:00:00Z', 5),
    ];
    const p = { ...base, comments };
    assert.deepEqual(reviewsForHead(p, ACTORS).map((c) => c.id), [3]);
    assert.deepEqual(chatOksForHead(p, ACTORS).map((c) => c.id), [2]);
    assert.equal(freshReportFor(p, '## REPORT pro Chat', ACTORS).id, 1);
    assert.equal(freshReportFor({ ...p, acceptShas: [H], headDate: '2026-11-06T10:50:00Z' }, '## REPORT pro Chat', ACTORS), null, 'strikt: REPORT starší než H');
  });
  test('REPORT z issue: SHA X v těle nebo odkaz na PR; jinak ne', () => {
    const r = (body) => freshReportFor({ ...base, comments: [], issueReports: [owner(body, '2026-11-06T09:30:00Z', 9)] }, '## REPORT pro Chat', ACTORS);
    assert.equal(r(`## REPORT pro Chat\nHEAD ${X}`)?.id, 9);
    assert.equal(r('## REPORT pro Chat\nPR #986')?.id, 9);
    assert.equal(r('## REPORT pro Chat\nPR #9861'), null);
  });
  test('cueOf: id komentáře, bez id čas; nikdy text', () => {
    assert.equal(cueOf({ id: 42, body: 'tajné' }), '42');
    assert.equal(cueOf({ created_at: '2026-11-06T10:00:00Z', body: 'tajné' }), String(Date.parse('2026-11-06T10:00:00Z')));
    assert.equal(cueOf(null), 'x');
  });
});

// V34 (#1644, POUCENI(#1543)): REPORT po hlavě A platí i po update-branch (nová hlava B = čistý merge masteru do A); nový commit autora ne.
describe('freshReportFor po update-branch (V34)', () => {
  const A = sha('a'); const B = sha('b');
  const report = { id: 7, user: { login: 'acme-owner' }, created_at: '2026-11-21T14:00:00Z', body: '## REPORT pro Chat\nhotovo' };
  const base = { number: 1543, comments: [report] };
  test('B = merge masteru do A (acceptShas [B, A], headDate = datum A) → REPORT platí', () => {
    const r = freshReportFor({ ...base, head: { sha: B }, acceptShas: [B, A], headDate: '2026-11-21T13:50:00Z' }, '## REPORT pro Chat', ACTORS);
    assert.equal(r?.id, 7);
  });
  test('B = nový commit autora (acceptShas [B], headDate = datum B) → null', () => {
    assert.equal(freshReportFor({ ...base, head: { sha: B }, acceptShas: [B], headDate: '2026-11-21T16:05:00Z' }, '## REPORT pro Chat', ACTORS), null);
  });
});

// New in the port (T2l2): the author is `actors`, nobody when the list is empty; the newest / report-after helpers; the check-run helpers (upstream covered them in model-uspora.test.mjs).
describe('actors a pomocníci (T2l2)', () => {
  const own = (id, body, at, login = 'acme-owner') => ({ id, user: { login }, body, created_at: at, updated_at: at });
  const p = { number: 5, head: { sha: H }, headDate: '2026-11-06T09:00:00Z', comments: [own(1, `## RECENZE — OK\n<!-- chat-ok:${H} -->`, '2026-11-06T10:00:00Z'), own(2, '## REPORT pro Chat', '2026-11-06T10:05:00Z')] };
  test('prázdný nebo chybějící seznam actors = nikdo (žádná značka neplatí)', () => {
    for (const actors of [[], undefined]) {
      assert.deepEqual(chatOksForHead(p, actors), []);
      assert.equal(freshReportFor(p, '## REPORT pro Chat', actors), null);
      assert.deepEqual(reviewsForHead(p, actors), []);
    }
    assert.equal(chatOksForHead(p, ACTORS).length, 1);
  });
  test('cizí autor (mimo actors) se nepočítá, ani jméno jako podřetězec', () => {
    const q = { ...p, comments: p.comments.map((c) => ({ ...c, user: { login: 'acme-owner-fake' } })) };
    assert.deepEqual(chatOksForHead(q, ACTORS), []);
  });
  test('newest: čas, při shodě vyšší id; reportAfter jen po komentáři since', () => {
    const a = own(1, 'x', '2026-11-06T10:00:00Z'); const b = own(2, 'x', '2026-11-06T10:00:00Z');
    assert.equal(newest([a, b]).id, 2);
    assert.equal(newest([]), null);
    assert.equal(reportAfter(p, '## REPORT pro Chat', p.comments[0], ACTORS).id, 2);
    assert.equal(reportAfter(p, '## REPORT pro Chat', p.comments[1], ACTORS), null);
  });
  /** Fake GitHub: the workflow runs and the check runs of the head (an Error = the API error of that read), the called paths in `calls`. */
  const gh = (workflowRuns, checkRuns = []) => {
    const calls = [];
    const give = (v, key) => { if (v instanceof Error) throw v; return { [key]: v }; };
    return { calls, call: async (m, path) => {
      calls.push(path);
      if (path.startsWith('/actions/runs?')) return give(workflowRuns, 'workflow_runs');
      if (path.startsWith(`/commits/${H}/check-runs`)) return give(checkRuns, 'check_runs');
      throw new Error(path);
    } };
  };
  const e403 = Object.assign(new Error('HTTP 403'), { status: 403 });
  const done = (name) => ({ name, status: 'completed' });
  test('POUCENI(#2228): token bez práva Checks (check-runs = 403) → stav z běhů workflowů, jediné čtení', async () => {
    for (const status of ['queued', 'pending', 'waiting', 'in_progress', 'requested']) {
      const a = gh([done('PR Tests'), { name: 'PR Tests', status }, done('Docs Verify')], e403);
      assert.deepEqual(await headChecks(a, H), { docsVerifyDone: true, prTestsDone: false }, status);
      assert.equal(a.calls.length, 1);
      assert.deepEqual(await headChecks(gh([done('Docs Verify'), { name: 'Docs Verify', status }, done('PR Tests')], e403), H), { docsVerifyDone: false, prTestsDone: true }, status);
    }
    assert.equal(await docsVerifyDone(gh([{ name: 'Docs Verify', status: 'queued' }], e403), H), false);
  });
  test('check run volaného workflowu „pr-tests / PR testy“ dokončený, novější běh PR Tests čeká → false', async () => {
    assert.equal(await prTestsDone(gh([{ name: 'PR Tests', status: 'queued' }], [done('pr-tests / PR testy')]), H), false);
  });
  test('T12b2: ručně spuštěné PR Tests (workflow_dispatch, revert PR) se počítají — dotaz bez filtru event', async () => {
    const g = gh([]);
    g.call = async (m, path) => (path.startsWith('/actions/runs?') ? { workflow_runs: /event=/.test(path) ? [] : [{ name: 'PR Tests', event: 'workflow_dispatch', status: 'in_progress' }] } : { check_runs: [] });
    assert.equal(await prTestsDone(g, H), false);
  });
  test('jinak pojmenovaný workflow projektu → záloha podle jména jobu (dřívější chování), i při chybě actions/runs', async () => {
    const jobs = [{ name: 'Docs Verify (x)', status: 'in_progress' }, { name: 'PR testy', status: 'queued' }];
    for (const runs of [[{ name: 'CI', status: 'in_progress' }], e403]) assert.deepEqual(await headChecks(gh(runs, jobs), H), { docsVerifyDone: false, prTestsDone: false });
    assert.deepEqual(await headChecks(gh([done('PR Tests')], jobs), H), { docsVerifyDone: false, prTestsDone: true });
    assert.deepEqual(await headChecks(gh([], [done('Docs Verify (x)'), done('PR testy')]), H), { docsVerifyDone: true, prTestsDone: true });
  });
  test('žádný běh / cizí jméno / neznámý tvar / chyba obou čtení → true (žádné tiché zablokování)', async () => {
    for (const g of [gh([]), gh([{ name: 'PR Tests (x)', status: 'queued' }]), gh(null, null), gh(e403, e403)]) {
      assert.deepEqual(await headChecks(g, H), { docsVerifyDone: true, prTestsDone: true });
    }
  });
});
