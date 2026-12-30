// Parity port of upstream scripts/ops/__tests__/hlidka-fakta.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (HARNESS-1D #1631: verdict and facts from fixtures, no network).
// Port change (T4c): the owner is `actors` (trust.actors) instead of the constant login; extra cases for an empty list and isOwnDraft.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verdictOf, buildFacts, over350Of, checksOf, reviewKind, withFallback, isOwnDraft, collectFacts } from '../bin/hlidka-fakta.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const OWNER = 'acme-owner';
const ACTORS = [OWNER];
const H = 'a'.repeat(40);
const NOW = new Date('2026-11-23T12:00:00Z');
const at = (minAgo) => new Date(NOW.getTime() - minAgo * 60000).toISOString();
const cm = (id, body, minAgo) => ({ id, body, created_at: at(minAgo), updated_at: at(minAgo), user: { login: OWNER } });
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

describe('T236 (#1520): zastavená změna rizika A → jedna zpráva člověku', () => {
  const nc = (minAgo, id = 3, sha = H) => cm(id, `## RECENZE — potřebuje Chat\n<!-- recenzent:${sha} -->`, minAgo);
  const told = (minAgo, sha = H) => cm(8, `🖐️ Potřebuje člověka\n<!-- hlidka-clovek:${sha} -->`, minAgo);
  const verdict = (comments, over = {}) => facts({ risk: 'A', comments: [report, ...comments], ...over }).verdict;
  test('vlastní verdikt bez ohledu na stáří recenze a stav kontrol', () => {
    for (const age of [15, 45]) assert.equal(verdict([nc(age)]), 'upozornit-cloveka', `${age} min`);
    assert.equal(verdict([nc(45)], { runs: [] }), 'upozornit-cloveka');
  });
  test('podruhé na téže hlavě, po Rozhodnutí Chatu, na nové hlavě ani se štítkem nic', () => {
    assert.equal(verdict([nc(45), told(20)]), 'nic');
    assert.equal(verdict([nc(45), told(40), nc(35, 9)]), 'nic', 'další „potřebuje Chat“ na téže hlavě');
    assert.equal(verdict([nc(45), told(20, 'b'.repeat(40))]), 'upozornit-cloveka', 'zpráva k jiné hlavě se nepočítá');
    assert.equal(verdict([nc(45), { ...told(20), user: { login: 'someone' } }]), 'upozornit-cloveka', 'zpráva cizího účtu se nepočítá');
    assert.equal(verdict([nc(45), cm(9, '## Rozhodnutí Chatu\nsplněné', 20)]), 'nic');
    assert.equal(verdict([nc(45, 3, 'b'.repeat(40))]), 'nic');
    for (const l of ['needs-human', 'needs-rebase', 'ready-to-ship', 'ship-blocked']) assert.equal(verdict([nc(45)], { pull: pull([l]) }), 'nic', l);
  });
  test('značka platí jen na 2. řádku zprávy: citace v REPORTu ani v jiném textu není zpráva člověku', () => {
    const mark = `<!-- hlidka-clovek:${H} -->`;
    for (const body of [`## REPORT pro Chat\nZnačka ${mark}`, `## REPORT pro Chat\n${mark}`, `Text\n> ${mark}`, `Text\n\nznačka\n${mark}`, `Text ${mark}`, mark]) assert.equal(verdict([nc(45), cm(8, body, 20)]), 'upozornit-cloveka', body);
    assert.equal(verdict([nc(45), cm(8, `🖐️ Potřebuje člověka\r\n${mark}\r\n- x`, 20)]), 'nic', 'CRLF');
  });
  test('riziko B a neznámé riziko bez chat-ok zůstávají jako dřív', () => {
    for (const risk of ['B', null]) { assert.equal(verdict([nc(15)], { risk }), 'cekat'); assert.equal(verdict([nc(45)], { risk }), 'nic'); }
  });
  test('collectFacts: riziko zastavené změny je stejné jako u Dispečera (obsah souborů, [shared])', async () => {
    const cfg = loadRisk(fileURLToPath(new URL('../../fixtures/project', import.meta.url)));
    const riskCfg = { ...cfg, b: { ...cfg.b, contentScope: ['src/**'], contentPatterns: ['onCall'] } };
    const go = async (text, title = 'T') => {
      const pr = { ...pull(), title, head: { sha: H }, base: { sha: 'b'.repeat(40) } };
      const gh = {
        call: async (_m, p) => {
          if (p.includes('/check-runs')) return { check_runs: green };
          if (p.startsWith('/commits/')) return { sha: H, parents: [], commit: { committer: { date: at(120) } } };
          if (p.startsWith('/contents/')) return { type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64'), size: text.length };
          if (p.startsWith('/issues/')) return { number: 1, body: '' };
          throw new Error(p);
        },
        paginate: async (p) => (p.endsWith('/files') ? [{ filename: 'src/a.ts', status: 'modified', additions: 1, deletions: 1 }] : p === '/issues/7/comments' ? [report, nc(45)] : []),
      };
      return collectFacts(gh, 7, { pull: pr, riskCfg, train: trainConfig(), now: NOW, actors: ACTORS, defaultBranch: 'main' });
    };
    const plain = await go('export const a = 1;');
    assert.deepEqual([plain.risk, plain.verdict], ['A', 'upozornit-cloveka'], plain.reason);
    assert.equal((await go('onCall(1)')).risk, 'B');
    assert.equal((await go('export const a = 1;', '[shared] T')).verdict, 'nic');
  });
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
