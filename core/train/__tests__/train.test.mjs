// Ported from <upstream> scripts/release/__tests__/train.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Ordering, caps and [docs-skip] of the merge captain — node --test, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPr, planWindow, ensureDocsSkip, squashSubject } from '#core/train/train.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const cfg = loadProjectFile('releaseTrain', FIXTURE_PROJECT);
const pr = (number, title, files) => ({ number, title, files });
const DOCS = ['docs/guide/x.md'];
const CODE = ['src/app/foo.js'];
const SHARED = ['packages/shared/src/a.js'];

test('docs-only: only .md under docs/ or listed root files', () => {
  assert.equal(classifyPr(pr(1, 'a', [...DOCS, 'README.md']), cfg).kind, 'docs');
  assert.equal(classifyPr(pr(1, 'a', [...DOCS, 'src/a.js']), cfg).kind, 'code');
  assert.equal(classifyPr(pr(1, 'a', []), cfg).kind, 'code'); // no files: assume nothing
});

test('workflow and scripts are never docs-only', () => {
  assert.equal(classifyPr(pr(1, 'a', ['.github/workflows/x.yml']), cfg).kind, 'code');
  assert.equal(classifyPr(pr(1, 'a', ['scripts/x.mjs']), cfg).kind, 'code');
});

test('shared module by file even without [shared] in the title (and reports the missing tag)', () => {
  const c = classifyPr(pr(1, 'T-1', SHARED), cfg);
  assert.equal(c.kind, 'shared');
  assert.equal(c.missingTitleTag, true);
  assert.equal(classifyPr(pr(1, 'x', ['lib/core-lib.js']), cfg).kind, 'shared');
});

test('[shared] in the title makes a code PR shared, a docs-only PR stays docs', () => {
  assert.equal(classifyPr(pr(1, '[shared] x', CODE), cfg).kind, 'shared');
  assert.equal(classifyPr(pr(1, '[shared] x', DOCS), cfg).kind, 'docs');
  assert.equal(classifyPr(pr(1, '[shared] x', SHARED), cfg).missingTitleTag, false);
});

test('pořadí: docs → kód → sdílené, uvnitř podle čísla PR', () => {
  const { order } = planWindow([pr(30, 's', SHARED), pr(12, 'c2', CODE), pr(9, 'd2', DOCS), pr(5, 'c1', CODE), pr(3, 'd1', DOCS)], cfg);
  assert.deepEqual(order.map((p) => p.number), [3, 9, 5, 12, 30]);
  assert.deepEqual(order.map((p) => p.rank), [1, 2, 3, 4, 5]);
});

test('strop: nejvýš 1 sdílený PR na okno, druhý se odloží s důvodem', () => {
  const { order, deferred } = planWindow([pr(1, 'a', SHARED), pr(2, 'b', SHARED), pr(3, 'c', CODE)], cfg);
  assert.deepEqual(order.map((p) => p.number), [3, 1]);
  assert.equal(deferred.length, 1);
  assert.equal(deferred[0].number, 2);
  assert.match(deferred[0].reason, /nejvýš 1 PR se sdíleným modulem/);
});

test('strop: nejvýš 8 PR na okno, zbytek se odloží; sdílený PR nezabere místo, pokud se stejně odloží', () => {
  const prs = Array.from({ length: 10 }, (_, i) => pr(i + 1, `c${i}`, CODE));
  const { order, deferred } = planWindow(prs, cfg);
  assert.equal(order.length, 8);
  assert.deepEqual(deferred.map((p) => p.number), [9, 10]);
  assert.match(deferred[0].reason, /strop 8 PR/);
});

test('sdílené PR jde jako poslední, takže docs a kód se vejdou před něj', () => {
  const prs = [...Array.from({ length: 8 }, (_, i) => pr(i + 1, `c${i}`, CODE)), pr(50, 's', SHARED)];
  const { order, deferred } = planWindow(prs, cfg);
  assert.equal(order.at(-1).number, 8);
  assert.deepEqual(deferred.map((p) => p.number), [50]);
});

test('[docs-skip]: titulek bez tagu, commit s tagem → doplní z commitu včetně důvodu', () => {
  const r = ensureDocsSkip('T-3: deploy scripts', ['feat: x [docs-skip] write fingerprints after deploy from laptop (#7)']);
  assert.equal(r.changed, true);
  assert.equal(r.title, 'T-3: deploy scripts [docs-skip] write fingerprints after deploy from laptop');
});

test('[docs-skip]: titulek už tag má → beze změny; commit bez tagu → beze změny', () => {
  assert.deepEqual(ensureDocsSkip('x [docs-skip] a b c d e', ['y [docs-skip] a b c d e']), { title: 'x [docs-skip] a b c d e', changed: false });
  assert.deepEqual(ensureDocsSkip('x', ['y', 'z']), { title: 'x', changed: false });
});

test('[docs-skip] #1366: dřívější krátký WIP + pozdější platný → bere se platný, bez problému', () => {
  const r = ensureDocsSkip('x', ['a [docs-skip] wip', 'b [docs-skip] opraveny testy bez dopadu na dokumentaci']);
  assert.equal(r.changed, true);
  assert.equal(r.problem, undefined);
  assert.equal(r.title, 'x [docs-skip] opraveny testy bez dopadu na dokumentaci');
});

test('[docs-skip] #1366: jen krátký WIP → problem s nejnovějším takovým commitem', () => {
  const r = ensureDocsSkip('x', ['a [docs-skip] wip', 'b [docs-skip] taky wip']);
  assert.equal(r.changed, false);
  assert.match(r.problem, /aspoň z 5 slov/);
  assert.match(r.problem, /taky wip/);
});

test('[docs-skip] #1366: dva platné → nejnovější; důvod s (#123) se ořízne', () => {
  const r = ensureDocsSkip('x', ['a [docs-skip] první platný důvod o pěti slovech', 'b [docs-skip] druhý platný důvod o pěti slovech (#123)']);
  assert.equal(r.title, 'x [docs-skip] druhý platný důvod o pěti slovech');
});

test('[docs-skip]: důvod kratší než 5 slov → nic nedoplňuje a hlásí problém', () => {
  const r = ensureDocsSkip('x', ['y [docs-skip] jen tři slova']);
  assert.equal(r.changed, false);
  assert.match(r.problem, /aspoň z 5 slov/);
});

test('squashSubject přidá (#N) jen jednou', () => {
  assert.equal(squashSubject('a b', 12), 'a b (#12)');
  assert.equal(squashSubject('a b (#12)', 12), 'a b (#12)');
});

test('štítek hotfix řadí PR první, i před docs; stropy platí dál', () => {
  const hot = { ...pr(40, 'oprava', CODE), labels: ['hotfix'] };
  const { order } = planWindow([pr(3, 'd', DOCS), hot, pr(5, 'c', CODE)], cfg);
  assert.deepEqual(order.map((p) => p.number), [40, 3, 5]);
  assert.equal(order[0].hotfix, true);
});

