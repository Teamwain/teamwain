// Ported from <upstream> scripts/ops/__tests__/opravar-k-chatu.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): the Dispatcher part (T2l2) - needs-chat blocks until Chat extends the touches and renews the review,
// the paths of the REPORT only through regex + existence, the master tree. NOT ported: (1) the paired files of the validator (PAIRED_TOUCHES are PM paths) and (5) the factory state (#116); see docs/testy-parita-vynechano.json.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mimoTouchesOf, needsChatResolved } from '#core/queue/prompt-issue.mjs';
import { opravarCandidates, recenzentCandidates } from '#core/dispatch/dispatch-work.mjs';
import { fileExistsOf, loadMasterFiles, localExists } from '#core/dispatch/master-files.mjs';
import { ACTORS, OWNER, REPO, labels, repair, wq } from '../../dispatch/__tests__/work-helpers.mjs';

const p = (...seg) => seg.join('/');
const cfg = { repo: REPO };
const SHA = 'e'.repeat(40);
const IN = p('src', 'a.ts');
const OUT = p('src', 'x.mjs');
const own = (b, at, id) => ({ id, user: { login: OWNER }, created_at: at, body: b });
const fix = (at, id) => own(`## RECENZE — oprav\n1. ❌ \`${OUT}:3\`\n<!-- recenzent:${SHA} -->`, at, id);
const report = (at) => own(`## REPORT pro Chat — Opravář\n\n💬 Potřebuje Chat (štítek \`needs-chat\`)\n- mimo-touches: ${OUT}\n`, at, 50);
const meta = (touches) => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: B\ntouches: ${touches}\nbudget: 60\n-->`;
const snapOf = ({ prLabels = ['needs-chat'], touches = IN, issueUpdated = '2026-11-21T09:30:00Z', comments }) => ({
  now: new Date('2026-11-21T12:00:00Z'), repo: REPO, closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0 },
  issues: [{ number: 5, state: 'open', labels: ['prompt', 'prompt:review'], body: meta(touches), updated_at: issueUpdated, comments: [] }],
  prs: [{ number: 9, draft: true, title: 'T', body: 'Refs #5', labels: prLabels, head: { sha: SHA, repoFull: REPO }, acceptShas: [SHA], headDate: '2026-11-21T08:00:00Z', files: [IN], risk: 'B', statuses: [], comments }],
});
const run = (s) => opravarCandidates(s, { repair, labels, wq, fileExists: () => true, actors: ACTORS });
// Časová osa: RECENZE 09:00 → REPORT Opraváře (needs-chat) 09:10 → Chat upraví issue 09:30 → obnovená RECENZE 10:00.
const FIRST = fix('2026-11-21T09:00:00Z', 1);
const REP = report('2026-11-21T09:10:00Z');
const RENEWED = fix('2026-11-21T10:00:00Z', 2);

describe('(2)–(4) Dispečer: needs-chat blokuje, dokud Chat nerozšíří touches a neobnoví RECENZI', () => {
  test('(2) needs-chat bez změny issue → Opravář se nespustí, poznámka pro Chat', () => {
    const r = run(snapOf({ comments: [FIRST, REP], issueUpdated: '2026-11-21T09:05:00Z' }));
    assert.equal(r.candidates.length, 0);
    assert.equal(r.notes[0].kind, 'ceka-na-chat-touches');
    assert.ok(r.notes[0].text.includes('#5'));
  });
  test('(2b) obnovená RECENZE, ale issue neupravené → nespustí', () => {
    assert.equal(run(snapOf({ comments: [FIRST, REP, RENEWED], issueUpdated: '2026-11-21T09:05:00Z', touches: `${IN}, ${OUT}` })).candidates.length, 0);
  });
  test('(2c) issue upravené, ale touches soubor z REPORTu nepokrývá → nespustí', () => {
    assert.equal(run(snapOf({ comments: [FIRST, REP, RENEWED] })).candidates.length, 0);
  });
  test('(2d) touches rozšířené, ale bez obnovené RECENZE → nespustí', () => {
    assert.equal(run(snapOf({ comments: [FIRST, REP], touches: `${IN}, ${OUT}` })).candidates.length, 0);
  });
  test('(3) issue upravené po REPORTu + rozšířené touches + obnovená RECENZE → spustí', () => {
    const r = run(snapOf({ comments: [FIRST, REP, RENEWED], touches: `${IN}, ${OUT}` }));
    assert.equal(r.candidates.length, 1);
    assert.equal(r.candidates[0].keyPart, `${SHA}:2`);
  });
  test('(4) needs-human → nikdy automaticky (ani se splněnými podmínkami)', () => {
    assert.equal(run(snapOf({ prLabels: ['needs-human'], comments: [FIRST, REP, RENEWED], touches: `${IN}, ${OUT}` })).candidates.length, 0);
    assert.equal(run(snapOf({ prLabels: ['needs-human', 'needs-chat'], comments: [FIRST, REP, RENEWED], touches: `${IN}, ${OUT}` })).candidates.length, 0);
  });
  test('Recenzent PR s needs-chat nebere', () => {
    const s = snapOf({ comments: [own('## REPORT pro Chat', '2026-11-21T08:30:00Z', 7)] });
    assert.equal(recenzentCandidates(s, { repair, labels, train: {}, actors: ACTORS }).candidates.length, 0);
  });
});

describe('bezpečnost: cesty z REPORTu jen přes regex a existenci', () => {
  test('mimoTouchesOf odmítne cestu ven z repa, glob, neexistující soubor a omezí počet', () => {
    const t = `- mimo-touches: ../etc/passwd, ${p('src', '*.mjs')}, \`${OUT}\`, ${p('a', 'b.md')}; rm -rf, ${IN}`;
    assert.deepEqual(mimoTouchesOf(t, (f) => f !== p('a', 'b.md')), [OUT, IN]);
    assert.deepEqual(mimoTouchesOf('bez řádku', () => true), []);
  });
  test('needsChatResolved: REPORT bez platné cesty = nevyřízeno (fail closed)', () => {
    const bad = own('## REPORT pro Chat — Opravář\n- mimo-touches: ../x', '2026-11-21T09:10:00Z', 3);
    assert.equal(needsChatResolved({ report: bad, fix: RENEWED, issues: [{ updated_at: '2026-11-21T09:30:00Z' }], touches: ['**'], exists: () => true }), false);
    assert.equal(needsChatResolved({ report: null, fix: RENEWED, issues: [], touches: [] }), false);
  });
});

describe('NEEDS-CHAT-EXISTS-1 (#1593): existence cest z REPORTu = strom masteru, ne snímek serveru', () => {
  const CAP = p('src', 'lib', 'plan.mjs'); // existující soubor mimo snímek serveru (#1589)
  const rep = own(`## REPORT pro Chat — Opravář\n\n- mimo-touches: ${CAP}\n`, '2026-11-21T09:10:00Z', 51);
  const tree = (paths, extra = {}) => ({ call: async (m, path) => { assert.equal(m, 'GET'); assert.ok(path.startsWith('/git/trees/')); return { tree: paths.map((x) => ({ path: x, type: 'blob', sha: 'a' })).concat([{ path: p('src', 'lib'), type: 'tree' }]), ...extra }; } });
  const runWith = async (gh, comments, touches = `${IN}, ${CAP}`) => {
    const snap = { ...snapOf({ comments, touches }), ...(await loadMasterFiles(gh, { ref: 'main' })) };
    return opravarCandidates(snap, { repair, labels, wq, fileExists: fileExistsOf(snap, () => false), actors: ACTORS });
  };
  test('cesta ve stromu masteru + rozšířené touches + nová RECENZE → vyřešeno, Opravář se spustí', async () => {
    const r = await runWith(tree([IN, CAP]), [FIRST, rep, RENEWED]);
    assert.equal(r.candidates.length, 1);
    assert.ok(!r.notes.some((n) => n.kind === 'ceka-na-chat-touches'));
  });
  test('mutace: cesta ve stromu chybí → nevyřešeno (needs-chat platí)', async () => {
    const r = await runWith(tree([IN]), [FIRST, rep, RENEWED]);
    assert.equal(r.candidates.length, 0);
    assert.equal(r.notes[0].kind, 'ceka-na-chat-touches');
  });
  test('mutace: glob nebo `..` v REPORTu → nevyřešeno, i když je strom „má“', async () => {
    for (const bad of [p('src', 'lib', '*.mjs'), p('..', 'etc', 'passwd.txt')]) {
      const b = own(`## REPORT pro Chat — Opravář\n- mimo-touches: ${bad}\n`, '2026-11-21T09:10:00Z', 52);
      const r = await runWith(tree([IN, bad]), [FIRST, b, RENEWED], `${IN}, ${bad}`);
      assert.equal(r.candidates.length, 0, bad);
    }
  });
  test('strom truncated → fallback na lokální existsSync + poznámka do journalu', async () => {
    const m = await loadMasterFiles(tree([IN, CAP], { truncated: true }), { ref: 'main' });
    assert.equal(m.masterFiles, null);
    assert.ok(m.masterFilesError.includes('truncated'));
    assert.equal(fileExistsOf(m), localExists);
    assert.equal(fileExistsOf(m)('teamwain.config.json'), true, 'lokálně (v repu projektu) soubor existuje');
  });
  test('chyba API → fallback, tick nepadá', async () => {
    const m = await loadMasterFiles({ call: async () => { throw Object.assign(new Error('GET /git/trees → HTTP 502'), { status: 502 }); } }, { ref: 'main' });
    assert.equal(m.masterFiles, null);
    assert.ok(m.masterFilesError.includes('502'));
    assert.equal(fileExistsOf(m), localExists);
  });
  test('strom: jen bloby; existence proti stromu, ne lokálně', async () => {
    const m = await loadMasterFiles(tree([CAP]), { ref: 'main' });
    assert.equal(m.masterFiles.size, 1);
    assert.equal(fileExistsOf(m)(p('src', 'lib')), false, 'adresář (type tree) není soubor');
    assert.equal(fileExistsOf(m)(IN), false, 'mimo strom = neexistuje, i kdyby lokálně byl');
  });
});

