// Parity port of upstream issue-gate.test.mjs (DISPECER-AUTO-1 řez 2 #999 + DLUH-123 removes) @ f10df66ff0732660f2eca10cd23e7910af356701:
// validator gate (pure), the day-claim path without a review, inputs over the REST API, `claim --day <model> N --repo-root`, loadRepoInputs.
// Omitted → T2l (see docs/testy-parita-vynechano.json): Dispatcher tests (loadGates, selectWork, API saving of the tick). Sample-project paths replace the product paths.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { validateWorkQueue } from '#core/queue/prompt-issue.mjs';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { dayClaimProblems, pickDayClaim } from '#core/queue/day-claim.mjs';
import { gateProblems, blockingWarning, gateFromClone, rejectedReview } from '#core/queue/issue-gate.mjs';
import { gateViaApi, loadMasterTree, commitInMasterApi, maxGateFiles } from '#core/queue/issue-gate-api.mjs';
import { loadRepoInputs } from '#core/queue/bin/repo-inputs.mjs';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { cfg as baseCfg, SECTIONS } from './parity-helpers.mjs';
import { ACTOR, queueProject } from './queue-cli-helpers.mjs';

const VALIDATOR = { enabled: true, label: 'prompt:pripraveno', labelActor: ACTOR, toleranceSec: 60 };
const withV = (c, v) => ({ ...c, limits: { ...c.limits, day: { ...c.limits.day, reviewByValidator: v } } });
const cfg = withV(baseCfg, VALIDATOR);
const off = withV(baseCfg, { ...VALIDATOR, enabled: false });
const NOW = new Date('2026-11-06T10:00:00Z');
const FILES = ['api/a.ts', 'api/auth/login.ts', 'docs/guide/guide.md'];
function body({ meta = {}, sections = SECTIONS, criteria = '- text' } = {}) {
  const m = { label: 'G', model: 'sonnet', priority: '2', risk: 'B', touches: 'api/a.ts', budget: '60', ...meta };
  const head = Object.entries(m).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n');
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# název', m.model === 'opus' ? 'MODEL: Opus' : 'MODEL: Sonnet', ...sections.flatMap((s) => [s, s === '## Kritéria přijetí' ? criteria : '- text'])].join('\n');
}
const issue = (number, b = body(), over = {}) => ({ number, state: 'open', user: { login: ACTOR }, body: b, labels: ['prompt', 'prompt:pripraveno'], author_association: 'OWNER', comments: [], ...over });
const inputs = (over = {}) => ({ repoFiles: FILES, issues: {}, commitInMaster: () => true, readFile: () => 'const a = 1;', criticalFunctions: [], shared: null, ...over });
const gate = (i, over, c = cfg) => gateProblems(i, { cfg: c, repoInputs: inputs(over) });
const decide = (i, opts = {}, c = cfg) => dayClaimProblems([i], { n: i.number, routineModel: 'sonnet', now: NOW, actors: [ACTOR], ...opts }, c);
const review = (b) => ({ id: 1, author_association: 'OWNER', user: { login: 'acme-owner' }, created_at: '2026-11-06T08:00:00Z', updated_at: '2026-11-06T08:00:00Z', body: ['## REVIZE ZADÁNÍ', `- body-sha256: ${bodySha256(b)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n') });

describe('konfigurace limits.day.reviewByValidator', () => {
  test('neplatná položka = výjimka při načtení (fail closed); chybějící = brána vypnutá', () => {
    for (const bad of [{ enabled: 'yes', label: 'x', labelActor: 'y', toleranceSec: 1 }, { enabled: true, label: '', labelActor: 'y', toleranceSec: 1 }, { enabled: true, label: 'x', toleranceSec: 1 }, null, { ...VALIDATOR, toleranceSec: -1 }]) {
      assert.throws(() => validateWorkQueue(withV(baseCfg, bad)), /reviewByValidator/);
    }
    validateWorkQueue(cfg);
    const missing = withV(baseCfg, undefined);
    validateWorkQueue(missing);
    assert.match(decide(issue(5), { gates: { 5: { problems: [] } } }, missing).reasons.join(' '), /chybí revize zadání/);
  });
});

describe('gateProblems (čistá funkce)', () => {
  test('platné zadání bez revize → bez problému', () => assert.deepEqual(gate(issue(5)).problems, []));
  test('chybí sekce, budget 91, touches neexistuje bez +, citlivý kód bez bezpečnostního kritéria → blokuje', () => {
    assert.match(gate(issue(5, body({ sections: SECTIONS.filter((s) => s !== '## STOP') }))).problems.join(' '), /## STOP/);
    assert.ok(gate(issue(5, body({ meta: { budget: '91' } }))).problems.length > 0, 'budget 91');
    assert.match(gate(issue(5, body({ meta: { touches: 'api/neni.ts' } }))).problems.join(' '), /neexistuje/);
    assert.deepEqual(gate(issue(5, body({ meta: { touches: '+api/novy.ts' } }))).problems, [], 'nový soubor s +');
    assert.match(gate(issue(5, body({ meta: { touches: 'api/auth/login.ts' } }))).problems.join(' '), /citlivý kód/);
    assert.match(gate(issue(5, body({ meta: { touches: 'api/a.ts' } })), { readFile: () => 'export const handler = (h) => 1; handler(x);' }).problems.join(' '), /citlivý kód/);
    assert.deepEqual(gate(issue(5, body({ meta: { touches: 'api/auth/login.ts' }, criteria: '- ověření volajícího (auth)' }))).problems, [], 's kritériem ok');
  });
  test('„nejde ověřit“ blokuje; ostatní varování ne; chybějící vstupy / výjimka = blokuje', () => {
    assert.match(gate(issue(5, body({ meta: { depends: '7' } })), { issues: { 7: { unverifiable: true, error: 'HTTP 503' } } }).problems.join(' '), /nejde ověřit/);
    assert.deepEqual(gate(issue(5, body({ meta: { depends: '7' } })), { issues: { 7: { state: 'open', labels: [] } } }).problems, [], 'jen varování „fronta ji neuvidí“');
    assert.equal(blockingWarning('závislost #7 blokuje frontu: …'), false);
    assert.match(gateProblems(issue(5), { cfg }).problems.join(' '), /chybí vstupy repa/);
    assert.match(gate(issue(5, body({ meta: { touches: 'api/a.ts' } })), { readFile: () => { throw new Error('HTTP 403'); } }).problems.join(' '), /fail closed/);
  });
  test('štítek: bez prompt:pripraveno ne; labelActor z událostí (poslední labeled) musí sedět', () => {
    assert.match(gate(issue(5, body(), { labels: ['prompt'] })).problems.join(' '), /prompt:pripraveno/);
    const ev = (login) => ({ event: 'labeled', label: { name: 'prompt:pripraveno' }, actor: { login } });
    assert.deepEqual(gateProblems(issue(5), { cfg, repoInputs: inputs(), labelEvents: [ev(ACTOR)] }).problems, []);
    assert.match(gateProblems(issue(5), { cfg, repoInputs: inputs(), labelEvents: [ev(ACTOR), ev('cizi')] }).problems.join(' '), new RegExp(`nedal ${ACTOR}`));
    assert.match(gateProblems(issue(5), { cfg, repoInputs: inputs(), labelEvents: [] }).problems.join(' '), new RegExp(`nedal ${ACTOR}`));
  });
  test('enabled: false → brána vypnutá; rejectedReview jen u verdiktu ≠ OK', () => {
    assert.match(gate(issue(5), {}, off).problems.join(' '), /vypnutá/);
    assert.equal(rejectedReview(['revize nemá verdikt OK']), true);
    assert.equal(rejectedReview(['chybí revize zadání']), false);
  });
});

describe('dayClaimProblems: cesta bez revize (#999)', () => {
  const ok = { gates: { 5: { problems: [] } } };
  test('s N od Dispečera a čistou bránou → ok; bez N (fronta) ne; Dispečerův výběr (dispatched) ano', () => {
    assert.deepEqual(decide(issue(5), ok), { ok: true, reasons: [] });
    assert.match(decide(issue(5), { ...ok, fromPick: true }).reasons.join(' '), /jen Routine s N od Dispečera/);
    assert.equal(pickDayClaim([issue(5)], { routineModel: 'sonnet', now: NOW, gates: ok.gates, actors: [ACTOR] }, cfg).number, null, 'záloha plánem nikdy');
    assert.equal(pickDayClaim([issue(5)], { routineModel: 'sonnet', now: NOW, gates: ok.gates, dispatched: true, actors: [ACTOR] }, cfg).number, 5);
  });
  test('brána nespočtená / s problémem → ne; autor není OWNER → ne; cizí autor (trust.actors) → ne i s čistou bránou', () => {
    assert.match(decide(issue(5)).reasons.join(' '), /nebyla spočtena/);
    assert.match(decide(issue(5), { gates: { 5: { problems: ['x'] } } }).reasons.join(' '), /brána validátoru: x/);
    assert.match(decide(issue(5, body(), { author_association: 'CONTRIBUTOR' }), ok).reasons.join(' '), /autor issue není OWNER/);
    assert.match(decide(issue(5, body(), { user: { login: 'mallory' } }), ok).reasons.join(' '), /trust\.actors/);
    assert.match(decide(issue(5), { ...ok, actors: [] }).reasons.join(' '), /trust\.actors/);
  });
  test('svěžest bez času (Chat 6. 11.): komentář po štítku ok, změna těla → rozhoduje brána na aktuálním těle', () => {
    const c = { id: 9, author_association: 'OWNER', user: { login: 'acme-owner' }, created_at: '2026-11-06T09:00:00Z', updated_at: '2026-11-06T09:00:00Z', body: 'doplnění' };
    assert.equal(decide(issue(5, body(), { comments: [c] }), ok).ok, true);
    const changed = issue(5, body({ meta: { touches: 'api/neni.ts' } }));
    assert.equal(decide(changed, { gates: { 5: gate(changed) } }).ok, false, 'nové tělo bránou neprojde');
  });
  test('zamítnutá revize (verdikt ≠ OK) dál blokuje, brána ji nenahradí; enabled: false = starý stav; stará revize funguje', () => {
    const b = body();
    const rejected = { ...review(b), body: review(b).body.replace('**OK**', '**NE**') };
    assert.equal(decide(issue(5, b, { comments: [rejected] }), ok).ok, false);
    assert.match(decide(issue(5), ok, off).reasons.join(' '), /chybí revize zadání/);
    assert.deepEqual(decide(issue(5, b, { comments: [review(b)] })), { ok: true, reasons: [] });
    assert.equal(pickDayClaim([issue(5, b, { comments: [review(b)] })], { routineModel: 'sonnet', now: NOW, actors: [ACTOR] }, cfg).number, 5);
  });
});

describe('vstupy přes API (Dispečer bez klonu)', () => {
  const gh = (sc = {}) => {
    const calls = [];
    const res = (status, data) => ({ status, ok: status < 300, data });
    const call = async (m, path) => {
      calls.push(path);
      if (path.startsWith('/git/trees/')) return sc.tree ?? { truncated: false, tree: FILES.map((p) => ({ path: p, type: 'blob', sha: `sha-${p}` })) };
      if (path.startsWith('/compare/')) { if (sc.compare === 404) throw Object.assign(new Error('nf'), { status: 404 }); if (sc.compare === 500) throw Object.assign(new Error('x'), { status: 500 }); return { status: sc.compare ?? 'behind' }; }
      throw Object.assign(new Error('nf'), { status: 404 });
    };
    const raw = async (m, path) => {
      calls.push(path);
      const f = decodeURIComponent(path.replace(/^\/contents\//, '').replace(/\?.*$/, ''));
      if (sc.files?.[f] === 'ERR') return res(403, null);
      return sc.files?.[f] === undefined ? res(404, null) : res(200, { encoding: 'base64', content: Buffer.from(sc.files[f]).toString('base64') });
    };
    const paginate = async (path) => { calls.push(path); return path.endsWith('/events') ? (sc.events ?? [{ event: 'labeled', label: { name: 'prompt:pripraveno' }, actor: { login: ACTOR } }]) : []; };
    return { call, raw, paginate, calls };
  };
  const ctxOf = async (g) => ({ ref: 'main', repoFiles: await loadMasterTree(g, 'main'), criticalFunctions: [], shared: null });
  test('strom truncated = výjimka; compare behind / identical = v masteru, 404 ne, 500 výjimka; ref jde z configu, ne natvrdo', async () => {
    await assert.rejects(loadMasterTree(gh({ tree: { truncated: true, tree: [] } }), 'main'), /truncated/);
    assert.equal(await commitInMasterApi(gh({ compare: 'identical' }), 'abc1234', 'main'), true);
    assert.equal(await commitInMasterApi(gh({ compare: 'diverged' }), 'abc1234', 'main'), false);
    assert.equal(await commitInMasterApi(gh({ compare: 404 }), 'abc1234', 'main'), false);
    await assert.rejects(commitInMasterApi(gh({ compare: 500 }), 'abc1234', 'main'));
    const g = gh();
    await loadMasterTree(g, 'trunk');
    await commitInMasterApi(g, 'abc1234', 'trunk');
    assert.deepEqual(g.calls, ['/git/trees/trunk?recursive=1', '/compare/trunk...abc1234']);
  });
  test('gateViaApi: platné ok; kód citlivý bez kritéria blokuje; nečitelný obsah a cizí štítek blokují', async () => {
    const g = gh();
    assert.deepEqual((await gateViaApi(g, issue(5), { cfg, ctx: await ctxOf(g) })).problems, []);
    const fi = issue(6, body({ meta: { touches: 'api/a.ts' } }));
    const g2 = gh({ files: { 'api/a.ts': 'export const handler = (h) => 1; handler(x);' } });
    assert.match((await gateViaApi(g2, fi, { cfg, ctx: await ctxOf(g2) })).problems.join(' '), /citlivý kód/);
    const g3 = gh({ files: { 'api/a.ts': 'ERR' } });
    assert.match((await gateViaApi(g3, fi, { cfg, ctx: await ctxOf(g3) })).problems.join(' '), /fail closed/);
    const g4 = gh({ events: [{ event: 'labeled', label: { name: 'prompt:pripraveno' }, actor: { login: 'cizi' } }] });
    assert.match((await gateViaApi(g4, issue(5), { cfg, ctx: await ctxOf(g4) })).problems.join(' '), /nedal/);
    assert.match((await gateViaApi(g, issue(5), { cfg, ctx: new Error('strom') })).problems.join(' '), /fail closed/);
  });
  test('strop kódových souborů (#1003): nad maxGateFiles blok „nejde ověřit“ bez stahování obsahu', async () => {
    const many = Array.from({ length: maxGateFiles + 1 }, (_, i) => `api/m${i}.ts`);
    const g = gh({ tree: { truncated: false, tree: many.map((p) => ({ path: p, type: 'blob', sha: p })) } });
    const r = await gateViaApi(g, issue(5, body({ meta: { touches: 'api/**' } })), { cfg, ctx: await ctxOf(g) });
    assert.match(r.problems.join(' '), /příliš velké touches/);
    assert.ok(!g.calls.some((c) => c.startsWith('/contents/')));
  });
});

describe('claim --day <model> N --repo-root (session): git IO se vkládá', () => {
  const repo = () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-'));
    cpSync(queueProject((wq) => { wq.limits.day.reviewByValidator = VALIDATOR; }), dir, { recursive: true });
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    mkdirSync(join(dir, 'api'), { recursive: true });
    writeFileSync(join(dir, 'api', 'a.ts'), 'export const a = 1;\n');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'i');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    return dir;
  };
  const file = (data) => { const d = mkdtempSync(join(tmpdir(), 'gate-')); const f = join(d, 'i.json'); writeFileSync(f, JSON.stringify(data)); return f; };
  const cli = async (root, argv, extra = {}) => { const out = []; const code = await main(argv, { write: (s) => out.push(s), root, ...extra }); return { code, out: out.join('\n') }; };
  test('platné zadání bez revize s N → exit 0; bez N → exit 2; neexistující touches → exit 2; klon bez origin/main → exit 2', async () => {
    const root = repo();
    const f = file({ issues: [issue(5)], dependencies: {} });
    const base = ['claim', '--day', 'sonnet'];
    const tail = ['--now', NOW.toISOString(), '--issues-json'];
    const ok = await cli(root, [...base, '5', ...tail, f, '--repo-root', root]);
    assert.equal(ok.code, 0, ok.out);
    assert.equal(ok.out, '5');
    assert.equal((await cli(root, [...base, ...tail, f, '--repo-root', root])).code, 2);
    const bad = file({ issues: [issue(5, body({ meta: { touches: 'api/neni.ts' } }))], dependencies: {} });
    assert.match((await cli(root, [...base, '5', ...tail, bad, '--repo-root', root])).out, /brána validátoru: touches/);
    const noOrigin = mkdtempSync(join(tmpdir(), 'gate-x-'));
    assert.equal((await cli(root, [...base, '5', ...tail, f, '--repo-root', noOrigin])).code, 2);
  });
  test('trust.actors platí i pro cestu přes bránu (cizí autor → exit 2); bez vloženého loadInputs brána blokuje (fail closed)', async () => {
    const root = repo();
    const args = (f) => ['claim', '--day', 'sonnet', '5', '--now', NOW.toISOString(), '--issues-json', f, '--repo-root', root];
    assert.equal((await cli(root, args(file({ issues: [issue(5, body(), { user: { login: 'mallory' } })], dependencies: {} })))).code, 2);
    const noLoader = await cli(root, args(file({ issues: [issue(5)], dependencies: {} })), { loadInputs: null });
    assert.equal(noLoader.code, 2);
    assert.match(noLoader.out, /loadInputs/);
    const r = await gateFromClone(issue(5), { client: {}, cfg, root });
    assert.match(r.problems.join(' '), /loadInputs/);
  });
});

describe('DLUH-123 (#1181): removes v bráně a loadRepoInputs (git IO v bin/)', () => {
  const b = body({ meta: { removes: 'abc' } });
  const clone = (files) => {
    const dir = mkdtempSync(join(tmpdir(), 'gate-io-'));
    cpSync(queueProject(), dir, { recursive: true });
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'i');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    return dir;
  };
  test('varování „removes nejde ověřit bez klonu“ bránu neblokuje; nález mimo touches ano', () => {
    assert.equal(blockingWarning('removes nejde ověřit bez klonu (API režim)'), false);
    assert.equal(blockingWarning('depends: #5 nejde ověřit (x)'), true);
    assert.deepEqual(gate(issue(7, b)).problems.filter((p) => /removes/.test(p)), []);
    assert.match(gate(issue(7, b), { grepFiles: () => [FILES[2]] }).problems.join('\n'), /removes: „abc“ je i v docs\/guide\/guide\.md/);
    assert.deepEqual(gate(issue(7, b), { grepFiles: () => [FILES[0]] }).problems, []);
  });
  test('(f) grepFiles nad skutečným origin/main: doslovně, ne regex; token nad 200 znaků = null', async () => {
    const needle = ['uniq', String(process.pid), 'zz'].join('-');
    const dir = clone({ 'a.txt': `řádek ${needle} (a.b)\n` });
    const r = await loadRepoInputs({ call: async () => null }, cfg, { depends: [] }, dir);
    assert.deepEqual(r.grepFiles(needle), ['a.txt']);
    assert.deepEqual(r.grepFiles('a.b'), ['a.txt']);
    assert.deepEqual(r.grepFiles('neexistuje-nesmysl-qq'), []);
    assert.deepEqual(r.grepFiles('a.*b'), []);
    assert.equal(r.grepFiles('x'.repeat(201)), null);
  });
  test('(g) readFile čte kód (cat-file --batch) i JSON z origin/main a null pro neexistující cestu', async () => {
    const dir = clone({ 'module.mjs': 'export const x = 1;\n', 'data.json': '{"a":1}\n' });
    const r = await loadRepoInputs({ call: async () => null }, cfg, { depends: [] }, dir);
    assert.equal(r.readFile('module.mjs'), 'export const x = 1;\n');
    assert.equal(r.readFile('data.json'), '{"a":1}\n');
    assert.equal(r.readFile('missing-zz.mjs'), null);
    assert.equal(r.readFile('missing-zz.json'), null);
  });
});
