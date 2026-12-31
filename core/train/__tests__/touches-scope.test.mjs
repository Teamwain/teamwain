// Parity port of upstream scripts/release/__tests__/touches-scope.test.mjs @ adc4f4b7d587f9ad49330146a7f6c59332001cf9. Same cases and names; the project is the acme/demo fixture (core/fixtures/train-config.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { parseRefs, readTouches, evaluateScope, checkScope, scopeGate, scopeConfig, extendConfig, scopeCommentBody, SCOPE_MARK } from '#core/train/touches-scope.mjs';
import { readyPr } from '#core/train/captain.mjs';

// The project root for data files (`files.workQueue`) = the sample project, as the cwd of a real run is the project repo.
process.env.TEAMWAIN_PROJECT_ROOT = FIXTURE_PROJECT;
const cfg = trainConfig();
const SHA = 'a'.repeat(40);
const v1 = (touches) => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nwindow: any\nrisk: A\ndepends:\ntouches: ${touches}\nbudget: 60\n-->\n# Zadání`;
const noV1 = (touches) => `<!-- prompt-meta\nlabel: MILNIK\nmodel: opus\ntouches: ${touches}\n-->\n# Milník`;

/** Falešný GitHub: issues = { n: body }, files = [...], prBody; `fail` = cesta, která vrátí 500. */
function fakeGh({ issues = {}, files = [], prBody = 'Refs #10', fail = null, comments = [] } = {}) {
  const log = [];
  const err = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  return {
    repo: 'o/r',
    log,
    async call(method, path, body) {
      log.push([method, path, body]);
      if (path === fail) throw err(500);
      if (path === '/pulls/7') return { state: 'open', draft: false, node_id: 'N', title: 'T [docs-skip] jen test kontroly rozsahu', body: prBody, head: { sha: SHA, ref: 'f', repo: { full_name: 'o/r' } }, base: { ref: 'master' }, labels: [{ name: 'ready-to-ship' }] };
      const m = /^\/issues\/(\d+)$/.exec(path);
      if (m && method === 'GET') { if (!(m[1] in issues)) throw err(404); return { body: issues[m[1]] }; }
      return {};
    },
    async raw(method, path, body) { log.push([method, path, body]); return { status: 200, data: {} }; },
    async paginate(path) {
      if (path === fail) throw err(500);
      if (path.endsWith('/files')) return files.map((f) => (typeof f === 'string' ? { filename: f } : f));
      if (path.endsWith('/comments')) return comments;
      return [];
    },
    async graphql() { return {}; },
  };
}
const posts = (gh) => gh.log.filter((l) => l[0] === 'POST' && l[1].endsWith('/comments'));

test('parseRefs: jeden i víc Refs, bez Refs = []', () => {
  assert.deepEqual(parseRefs('Popis\n\nRefs #938'), [938]);
  assert.deepEqual(parseRefs('Refs #1, #2\nrefs: #3 a #4'), [1, 2, 3, 4]);
  assert.deepEqual(parseRefs('Closes #5, žádné odkazy'), []);
  assert.deepEqual(parseRefs(null), []);
});

test('readTouches: hlavička v1, `+` nový soubor, hlavička bez v1 (záložní čtení), viz #N, bez touches', () => {
  assert.deepEqual(readTouches(v1('a.mjs, +b/c.mjs, docs/**')).touches, ['a.mjs', 'b/c.mjs', 'docs/**']);
  assert.deepEqual(readTouches(noV1('+x/y.mjs, z.md')).touches, ['x/y.mjs', 'z.md']);
  assert.deepEqual(readTouches(v1('viz #887')), { touches: null, viz: 887 });
  assert.deepEqual(readTouches('# bez hlavičky'), { touches: null, viz: null });
  assert.deepEqual(readTouches('<!-- jiný komentář -->\n<!-- prompt-meta\ntouches: q.md\n-->').touches, ['q.md'], 'záložní čtení najde první blok prompt-meta i když není první komentář');
});

test('evaluateScope: ok, outside, `+` nový soubor, složka a `**`, alwaysAllowed', () => {
  const issues = [{ n: 10, touches: ['scripts/release/lib/a.mjs', 'scripts/ops/lib', 'docs/**'] }];
  assert.equal(evaluateScope({ files: ['scripts/release/lib/a.mjs', 'scripts/ops/lib/x/y.mjs', 'docs/p/q.md'], issues }).status, 'ok');
  const out = evaluateScope({ files: ['scripts/release/lib/a.mjs', 'site/x.ts', 'deploy/fingerprints/default.json'], issues });
  assert.equal(out.status, 'outside');
  assert.deepEqual(out.outside, ['deploy/fingerprints/default.json', 'site/x.ts']);
  const allowed = evaluateScope({ files: ['scripts/release/lib/a.mjs', 'deploy/fingerprints/default.json'], issues, alwaysAllowed: ['deploy/fingerprints/**'] });
  assert.equal(allowed.status, 'ok');
  assert.equal(evaluateScope({ files: ['scripts/release/lib/ab.mjs'], issues }).status, 'outside', 'prefix názvu souboru není složka');
  // POUCENI(#938): glob `**/…` nesmí pokrýt libovolný soubor (entriesCollide by ho bral jako možnou složku).
  assert.equal(evaluateScope({ files: ['site/x.ts'], issues: [{ n: 1, touches: ['a.md'] }], alwaysAllowed: ['**/package-lock.json'] }).status, 'outside');
  assert.equal(evaluateScope({ files: ['site/package-lock.json'], issues: [{ n: 1, touches: ['a.md'] }], alwaysAllowed: ['**/package-lock.json'] }).status, 'ok');
  assert.equal(evaluateScope({ files: ['scripts/ops/lib/a.mjs'], issues: [{ n: 1, touches: ['scripts/ops/*.mjs'] }] }).status, 'outside');
});

test('evaluateScope: víc Refs = sjednocení; bez Refs a issue bez touches = unknown', () => {
  const issues = [{ n: 1, touches: ['a.md'] }, { n: 2, touches: ['b.md'] }];
  assert.equal(evaluateScope({ files: ['a.md', 'b.md'], issues }).status, 'ok');
  assert.equal(evaluateScope({ files: ['a.md'], issues: [] }).status, 'unknown');
  const r = evaluateScope({ files: ['a.md'], issues: [{ n: 3, touches: null }] });
  assert.equal(r.status, 'unknown');
  assert.match(r.reason, /#3 nemá touches/);
});

test('checkScope: `+` nový soubor, hlavička bez v1, viz #N (jedna úroveň), přejmenování počítá obě cesty', async () => {
  const gh = fakeGh({ issues: { 10: noV1('+scripts/new.mjs, viz/old.md') }, files: ['scripts/new.mjs', { filename: 'viz/new.md', previous_filename: 'viz/old.md' }] });
  const r = await checkScope(gh, 7);
  assert.equal(r.status, 'outside');
  assert.deepEqual(r.outside, ['viz/new.md']);
  const viz = await checkScope(fakeGh({ issues: { 10: v1('viz #887'), 887: v1('+scripts/new.mjs') }, files: ['scripts/new.mjs'] }), 7);
  assert.equal(viz.status, 'ok');
  const deep = await checkScope(fakeGh({ issues: { 10: v1('viz #887'), 887: v1('viz #886'), 886: v1('a') }, files: ['a'] }), 7);
  assert.equal(deep.status, 'unknown', 'odkaz v odkazu = unknown');
});

test('checkScope: bez Refs → unknown; chyba API (PR soubory, issue) → unknown, nehází', async () => {
  assert.equal((await checkScope(fakeGh({ prBody: 'bez odkazu', files: ['a'] }), 7)).status, 'unknown');
  assert.match((await checkScope(fakeGh({ files: ['a'], fail: '/pulls/7/files' }), 7)).reason, /chyba čtení PR #7 \(500\)/);
  assert.match((await checkScope(fakeGh({ issues: {}, files: ['a'] }), 7)).reason, /chyba čtení issue #10 \(404\)/);
});

test('scopeConfig: chybějící nebo neznámý mode = report; vypnuto = null', () => {
  assert.equal(scopeConfig({ scopeCheck: { mode: 'blok' } }).mode, 'report');
  assert.equal(scopeConfig({ scopeCheck: {} }).mode, 'report');
  assert.equal(scopeConfig({}), null);
  assert.equal(scopeConfig(cfg).mode, 'report', 'v repu je report (block rozhodne Chat s vlastníkem po týdnu dat)');
});

test('scopeGate report: outside → jeden komentář na hlavu, nikdy blokace; unknown a ok bez komentáře', async () => {
  const gh = fakeGh({ issues: { 10: v1('a.md') }, files: ['a.md', 'site/x.ts'] });
  const pull = await gh.call('GET', '/pulls/7');
  const g = await scopeGate(gh, cfg, 7, pull);
  assert.equal(g.block, false);
  assert.equal(posts(gh).length, 1);
  assert.ok(posts(gh)[0][2].body.startsWith(`${SCOPE_MARK}${SHA} -->`));
  assert.match(posts(gh)[0][2].body, /`site\/x\.ts`/);
  const again = fakeGh({ issues: { 10: v1('a.md') }, files: ['a.md', 'site/x.ts'], comments: [{ body: `${SCOPE_MARK}${SHA} -->\n…` }] });
  await scopeGate(again, cfg, 7, pull);
  assert.equal(posts(again).length, 0, 'stejná hlava = žádný druhý komentář');
  for (const gh2 of [fakeGh({ prBody: '', files: ['a'] }), fakeGh({ issues: { 10: v1('a.md') }, files: ['a.md'] })]) {
    const r = await scopeGate(gh2, cfg, 7, pull);
    assert.equal(r.block, false);
    assert.equal(posts(gh2).length, 0);
  }
});

test('scopeGate block: outside → block s důvodem; unknown nikdy neblokuje', async () => {
  const bcfg = { ...cfg, scopeCheck: { mode: 'block', alwaysAllowed: [] } };
  const gh = fakeGh({ issues: { 10: v1('a.md') }, files: ['a.md', 'site/x.ts'] });
  const g = await scopeGate(gh, bcfg, 7, await gh.call('GET', '/pulls/7'));
  assert.equal(g.block, true);
  assert.match(g.reason, /^soubory mimo touches #10: site\/x\.ts/);
  const u = fakeGh({ prBody: 'bez Refs', files: ['site/x.ts'] });
  assert.equal((await scopeGate(u, bcfg, 7, await u.call('GET', '/pulls/7'))).block, false);
});

test('readyPr: report nikdy neblokuje (PR jde dál), block vrátí ok:false PŘED zápisem draft → ready', async () => {
  const gh = fakeGh({ issues: { 10: v1('a.md') }, files: ['site/x.ts'] });
  const r = await readyPr(gh, cfg, 7, { verifiedSha: SHA });
  assert.equal(r.ok, true);
  const bcfg = { ...cfg, scopeCheck: { mode: 'block', alwaysAllowed: [] } };
  const b = fakeGh({ issues: { 10: v1('a.md') }, files: ['site/x.ts'] });
  const rb = await readyPr(b, bcfg, 7, { verifiedSha: SHA });
  assert.equal(rb.ok, false);
  assert.match(rb.reason, /soubory mimo touches #10/);
  assert.deepEqual(b.log.filter((l) => l[0] !== 'GET'), [], 'v block režimu se před vrácením nic nezapíše (komentář dá blockPr volajícího)');
});

// DLUH-124 (#1182): rozšíření rozsahu o testy / data testů / návody. Cesty jsou existující soubory repa (Docs Verify hardcoded-paths).
const queue = loadProjectFile('workQueue', FIXTURE_PROJECT);
const ext = extendConfig(cfg, queue);
const T = { n: 10, touches: ['scripts/release/lib/touches-scope.mjs'] };
const ownTest = 'scripts/release/__tests__/touches-scope.test.mjs';
const guide = ['docs', 'guides', '40-page.md'].join('/');
const fixture = ['scripts', 'ops', '__tests__', 'fixtures', 'issue-1092.json'].join('/');
const opusTest = ['core', 'approval', '__tests__', 'x.test.mjs'].join('/');
const run = (files, deleted = [], autoExtend = ext) => evaluateScope({ files: [T.touches[0], ...files], issues: [T], autoExtend, deleted });

test('autoExtend v repu: platná konfigurace, opusOnly z work-queue; neplatné = null', () => {
  assert.ok(ext && ext.patterns.includes('**/__tests__/**') && ext.patterns.includes('docs/guides/**'));
  assert.ok(ext.opusOnly.includes('core/approval/**'));
  assert.equal(extendConfig({ scopeCheck: { autoExtend: ['**'] } }, queue), null, 'příliš široký vzor = celé neplatné');
  assert.equal(extendConfig({ scopeCheck: { autoExtend: 'x' } }, queue), null);
  assert.equal(extendConfig(cfg, {}), null, 'bez opusOnly nejde zaručit výjimku → bez rozšíření');
  assert.deepEqual(scopeConfig(cfg, queue).autoExtend, ext);
});

test('(a) test mimo touches odpovídající autoExtend → ok + extended; (b) kód mimo touches → outside', () => {
  const a = run([ownTest.replace('touches-scope', 'captain'), 'e2e/routes.json', guide]);
  assert.equal(a.status, 'ok');
  assert.deepEqual(a.extended, ['e2e/routes.json', guide, 'scripts/release/__tests__/captain.test.mjs'].sort());
  const b = run(['scripts/release/lib/captain.mjs', guide]);
  assert.equal(b.status, 'outside');
  assert.deepEqual(b.outside, ['scripts/release/lib/captain.mjs']);
  assert.deepEqual(b.extended, [guide]);
});

test('(c) opusOnly a NEVER_EXTEND mají přednost před autoExtend → outside', () => {
  const c = run([opusTest]);
  assert.equal(c.status, 'outside', 'opusOnly core/approval/** přebije **/__tests__/**');
  assert.deepEqual(c.extended, []);
  for (const f of [['.github', 'workflows', '__tests__', 'a.test.mjs'], ['deploy', '__tests__', 'a.test.mjs'], ['.claude', 'fixtures', 'a.md']].map((x) => x.join('/'))) {
    assert.equal(run([f]).status, 'outside', f);
  }
});

test('(d) smazaný test → outside; smazaný návod a fixture → extended; přejmenovaný test = smazání původní cesty', async () => {
  assert.equal(run([ownTest], [ownTest]).status, 'outside');
  const fx = ['scripts', 'ops', 'fixtures', 'issue-1092.json'].join('/');
  const d = run([guide, fx], [guide, fx]);
  assert.equal(d.status, 'ok');
  assert.deepEqual(d.extended, [guide, fx].sort());
  assert.equal(run([fixture], [fixture]).status, 'outside', 'fixture pod __tests__ = smazání testu (fail closed)');
  const gh = fakeGh({ issues: { 10: v1(T.touches[0]) }, files: [T.touches[0], { filename: ownTest, status: 'removed' }, { filename: 'scripts/release/__tests__/captain.test.mjs', previous_filename: 'scripts/ops/__tests__/risk.test.mjs', status: 'renamed' }] });
  const r = await checkScope(gh, 7, { autoExtend: ext });
  assert.deepEqual(r.outside, ['scripts/ops/__tests__/risk.test.mjs', ownTest]);
  assert.deepEqual(r.extended, ['scripts/release/__tests__/captain.test.mjs']);
});

test('(e) bez autoExtend nebo bez seznamu smazaných → beze změny; (f) alwaysAllowed beze změny', async () => {
  for (const r of [run([ownTest], [], null), evaluateScope({ files: [ownTest], issues: [T], autoExtend: ext })]) {
    assert.equal(r.status, 'outside');
    assert.deepEqual(r.outside, [ownTest]);
    assert.deepEqual(r.extended, []);
  }
  assert.deepEqual(scopeConfig(cfg).alwaysAllowed, ['deploy/fingerprints/**', '**/package-lock.json', 'docs/audit/skip-log.jsonl']);
  const f = run(['deploy/fingerprints/default.json']);
  assert.equal(evaluateScope({ files: [T.touches[0], 'deploy/fingerprints/default.json'], issues: [T], alwaysAllowed: scopeConfig(cfg).alwaysAllowed, autoExtend: ext, deleted: [] }).status, 'ok');
  assert.equal(f.status, 'outside', 'otisky jdou přes alwaysAllowed, ne přes autoExtend (deploy/** nikdy)');
  assert.equal((await checkScope(fakeGh({ issues: { 10: v1(T.touches[0]) }, files: [T.touches[0], ownTest] }), 7, { autoExtend: null })).status, 'outside');
});

test('kapitán: ok s rozšířením → komentář jednou na hlavu s výpisem; scopeLine ho zmíní', async () => {
  const gh = fakeGh({ issues: { 10: v1(T.touches[0]) }, files: [T.touches[0], guide] });
  const pull = await gh.call('GET', '/pulls/7');
  const g = await scopeGate(gh, cfg, 7, pull);
  assert.equal(g.block, false);
  assert.equal(g.result.status, 'ok');
  assert.match(g.line, /rozšířeno o testy \/ návody: docs\/guides\//);
  assert.equal(posts(gh).length, 1);
  assert.match(posts(gh)[0][2].body, /Rozšířeno o testy \/ návody/);
  assert.match(scopeCommentBody({ status: 'outside', outside: ['a'], extended: [guide], issues: [10] }, SHA), /mimo `touches`[\s\S]*Rozšířeno/);
});

// STITKY-MENE-1 upstream. T94d: the log belongs to a commit hook of the upstream project, so it is no default of ours; a project adds its own log to `scopeCheck.alwaysAllowed`.
test('(i) log háku docs/audit/unresolved-files.jsonl mimo touches → ok přes alwaysAllowed z masterového release-train.json', () => {
  const hookLog = 'docs/audit/unresolved-files.jsonl';
  const withLog = { ...cfg, scopeCheck: { ...cfg.scopeCheck, alwaysAllowed: [...cfg.scopeCheck.alwaysAllowed, hookLog] } };
  const scope = (c) => evaluateScope({ files: [T.touches[0], hookLog], issues: [T], alwaysAllowed: scopeConfig(c).alwaysAllowed, autoExtend: ext, deleted: [] });
  assert.equal(scope(withLog).status, 'ok');
  assert.deepEqual(scope(withLog).outside, []);
  assert.deepEqual(scope(withLog).extended, [], 'log jde přes alwaysAllowed, ne přes rozšíření');
  assert.equal(scope(cfg).status, 'outside', 'bez položky v alwaysAllowed = outside');
});
