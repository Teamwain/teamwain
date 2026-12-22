// Parity port of upstream scripts/ops/__tests__/hlidka-fakta.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (HARNESS-1D #1631: verdict and facts from fixtures, no network).
// Port change (T4c): the owner is `actors` (trust.actors) instead of the constant login; extra cases for an empty list and isOwnDraft.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verdictOf, buildFacts, over350Of, checksOf, reviewKind, withFallback, isOwnDraft } from '../bin/hlidka-fakta.mjs';

const OWNER = 'acme-owner';
const ACTORS = [OWNER];
const H = 'a'.repeat(40);
const NOW = new Date('2026-11-23T12:00:00Z');
const at = (minAgo) => new Date(NOW.getTime() - minAgo * 60000).toISOString();
const cm = (id, body, minAgo) => ({ id, body, created_at: at(minAgo), user: { login: OWNER } });
const pull = (labels = []) => ({ number: 7, body: 'Refs #1', head: { sha: H }, labels: labels.map((name) => ({ name })) });
const real = { shas: [H], date: at(120), derived: false };
const green = [{ name: 'ci', status: 'completed', conclusion: 'success' }];
const base = { pull: pull(), real, runs: green, rawFiles: [], scope: { status: 'ok', outside: [] }, now: NOW, actors: ACTORS };
const report = cm(1, '## REPORT pro Chat\nhotovo', 60);
const facts = (over) => buildFacts({ ...base, ...over });

describe('verdictOf / buildFacts', () => {
  test('ready-to-ship → nic', () => assert.equal(facts({ pull: pull(['ready-to-ship']), comments: [report] }).verdict, 'nic'));
  test('needs-human / needs-rebase → nic', () => {
    assert.equal(facts({ pull: pull(['needs-human']), comments: [report] }).verdict, 'nic');
    assert.equal(facts({ pull: pull(['needs-rebase']), comments: [report] }).verdict, 'nic');
  });
  test('checks pending → cekat', () => assert.equal(facts({ runs: [{ name: 'ci', status: 'in_progress' }], comments: [report] }).verdict, 'cekat'));
  test('red + čerstvý REPORT → recenzovat', () => {
    const f = facts({ runs: [{ name: 'ci', status: 'completed', conclusion: 'failure' }], comments: [report] });
    assert.equal(f.verdict, 'recenzovat'); assert.deepEqual(f.checksFailed, ['ci']);
  });
  test('red bez REPORTu → cekat', () => assert.equal(facts({ runs: [{ name: 'ci', status: 'completed', conclusion: 'failure' }], comments: [] }).verdict, 'cekat'));
  test('zelené + REPORT, bez recenze → recenzovat', () => assert.equal(facts({ comments: [report] }).verdict, 'recenzovat'));
  test('RECENZE před 10 min → cekat', () => assert.equal(facts({ comments: [report, cm(2, '## RECENZE — oprav\n<!-- recenzent:' + H + ' -->', 10)] }).verdict, 'cekat'));
  test('„potřebuje Chat“ před 10 min po chat-ok → recenzovat', () => {
    const ok = cm(2, `## RECENZE — OK (Chat, riziko B)\n<!-- chat-ok:${H} -->`, 40);
    const nc = cm(3, `## RECENZE — potřebuje Chat\n<!-- recenzent:${H} -->`, 10);
    const f = facts({ comments: [report, ok, nc] });
    assert.equal(f.verdict, 'recenzovat'); assert.equal(f.lastReview.kind, 'potřebuje Chat');
  });
  test('oprav bez značky → doplnit-znacku', () => {
    const f = facts({ comments: [report, cm(5, '## RECENZE — oprav\nopravit X', 15)] });
    assert.equal(f.verdict, 'doplnit-znacku'); assert.equal(f.fixWithoutMark, 5);
  });
  test('oprav se značkou, starší 30 min → nic (čeká se na opravu)', () => {
    assert.equal(facts({ comments: [report, cm(5, `## RECENZE — oprav\n<!-- recenzent:${H} -->`, 45)] }).verdict, 'nic');
  });
  test('chat-ok pro hlavu → nic', () => assert.equal(facts({ comments: [report, cm(2, `## RECENZE — OK\n<!-- chat-ok:${H} -->`, 45)] }).verdict, 'nic'));
  test('komentář cizího autora se ignoruje', () => {
    const fake = { ...report, user: { login: 'someone' } };
    assert.equal(facts({ comments: [fake] }).verdict, 'cekat');
  });
  test('soubor mimo touches v outsideTouches', () => assert.deepEqual(facts({ comments: [report], scope: { status: 'outside', outside: ['x/y.mjs'] } }).outsideTouches, ['x/y.mjs']));
  test('verdictOf přímo: bez větve štítků by ready-to-ship neprošlo', () => assert.equal(verdictOf({ labels: ['ready-to-ship'], checks: 'green', reportFresh: true }).verdict, 'nic'));
});

describe('over350Of / pomocné', () => {
  const f = (filename, additions, deletions = 0, status = 'modified') => ({ filename, additions, deletions, status });
  test('.md nad 350 řádků není v over350', () => assert.deepEqual(over350Of([f('a.md', 900, 0, 'added')]).over, []));
  test('nový .mjs nad 350 je v over350', () => assert.deepEqual(over350Of([f('a.mjs', 400, 0, 'added')]).over, [{ file: 'a.mjs', lines: 400 }]));
  test('upravený rostoucí soubor bez počtu = unchecked, s počtem se změří', () => {
    assert.deepEqual(over350Of([f('b.mjs', 5, 1)]).unchecked, ['b.mjs']);
    assert.deepEqual(over350Of([f('b.mjs', 5, 1)], { 'b.mjs': 351 }).over, [{ file: 'b.mjs', lines: 351 }]);
  });
  test('zmenšující se soubor se neměří', () => assert.deepEqual(over350Of([f('b.mjs', 1, 5)]), { over: [], unchecked: [] }));
  test('checksOf a reviewKind', () => {
    assert.equal(checksOf(green).checks, 'green'); assert.equal(checksOf([]).checks, 'pending');
    assert.equal(reviewKind({ body: '## RECENZE — OK (Chat) — hlava' }), 'OK');
  });
});

test('zdroj skriptu je jen pro čtení (žádné zapisovací HTTP metody)', () => {
  const src = readFileSync(new URL('../bin/hlidka-fakta.mjs', import.meta.url), 'utf8');
  assert.equal(/\b(POST|PATCH|DELETE|PUT)\b/.test(src), false);
  assert.ok(src.split('\n').length <= 350);
});

test('withFallback: 401/403 z fetch → gh, jiná chyba se nepřepíná', async () => {
  const fail = (status) => ({ repo: 'r', call: async () => { const e = new Error('x'); e.status = status; throw e; }, paginate: async () => { const e = new Error('x'); e.status = status; throw e; } });
  const ok = { repo: 'r', call: async () => 'gh', paginate: async () => ['gh'] };
  assert.equal(await withFallback(fail(401), () => ok).call('GET', '/x'), 'gh');
  assert.deepEqual(await withFallback(fail(403), () => ok).paginate('/x'), ['gh']);
  await assert.rejects(withFallback(fail(500), () => ok).call('GET', '/x'));
});

test('an empty / missing actors list = nobody counts (no REPORT -> cekat), never a silent guess', () => {
  assert.equal(facts({ comments: [report], actors: [] }).verdict, 'cekat');
  assert.equal(facts({ comments: [report], actors: undefined }).verdict, 'cekat');
});

test('isOwnDraft: a draft of an actor from this repo only', () => {
  const p = { draft: true, user: { login: OWNER }, head: { repo: { full_name: 'o/r' } } };
  assert.equal(isOwnDraft(p, 'o/r', ACTORS), true);
  assert.equal(isOwnDraft(p, 'o/other', ACTORS), false);
  assert.equal(isOwnDraft({ ...p, draft: false }, 'o/r', ACTORS), false);
  assert.equal(isOwnDraft({ ...p, user: { login: 'x' } }, 'o/r', ACTORS), false);
  assert.equal(isOwnDraft(p, 'o/r', []), false);
});
