// Parity port of upstream issue-repo-check.test.mjs: checkIssueAgainstRepo (pure), `check --repo`, `check --issue-json`, loadRepoInputs.
// Ported @ f10df66ff0732660f2eca10cd23e7910af356701. Paths are generic sample-project paths (tools/queue/*, core/*, api/*, docs/guide/*): the project's own security and haiku-forbidden
// lists come from core/fixtures/project/deploy/work-queue.json (repoCheck). The upstream regression samples keep their meaning, not their product paths.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { parseMeta, validateIssue } from '#core/queue/prompt-issue.mjs';
import { checkIssueAgainstRepo, touchExists } from '#core/queue/issue-repo-check.mjs';
import { main, loadRepoInputs } from '#core/queue/bin/prompt-queue.mjs';
import { cfg, SECTIONS } from './parity-helpers.mjs';
import { queueProject } from './queue-cli-helpers.mjs';

const ROOT = queueProject();
const FILES = ['tools/queue/prompt-queue.mjs', 'tools/queue/lib/prompt-issue.mjs', 'core/approval/approval.mjs', 'core/train/captain.mjs', '.github/workflows/ci.yml', 'docs/guide/guide.md', 'infra/monitoring/metrics/a.json', 'infra/server/README.md', 'api/auth/login.ts', 'api/auth/session.ts', 'api/other/plain.ts', 'rules/db.rules'];

/** A real git clone-like root (origin/main exists) holding the sample project plus the files the default issue touches. */
const GIT_ROOT = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'repo-check-'));
  cpSync(queueProject(), dir, { recursive: true });
  execFileSync('mkdir', ['-p', join(dir, 'tools', 'queue')]);
  writeFileSync(join(dir, 'tools', 'queue', 'prompt-queue.mjs'), 'x');
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'i');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return dir;
})();

/** Tělo issue; `criteria` jsou řádky v Kritériích přijetí, `extra` se přidá na konec KONTEXTU. */
function body({ meta = {}, criteria = '- testy zelené', extra = '', model = 'Sonnet' } = {}) {
  const m = { label: 'X', model: 'sonnet', priority: '1', depends: '', window: 'any', risk: 'A', touches: 'tools/queue/prompt-queue.mjs', budget: '60', ...meta };
  const head = Object.entries(m).map(([k, v]) => `${k}: ${v}`).join('\n');
  const text = SECTIONS.map((s) => (s === '## Kritéria přijetí' ? `${s}\n${criteria}` : s === '## KONTEXT' ? `${s}\n- text\n${extra}` : `${s}\n- text`));
  return `<!-- prompt-meta v1\n${head}\n-->\n\n# X\nMODEL: ${model}\n${text.join('\n')}`;
}
const check = (b, over = {}) => {
  const { meta, errors } = parseMeta(b, cfg);
  assert.deepEqual(errors, []);
  return checkIssueAgainstRepo(meta, { body: b, repoFiles: FILES, ...over }, cfg);
};
const open = (labels) => ({ state: 'open', labels });

describe('touches: existence a značka nového souboru', () => {
  test('parseMeta odstraní + a zapíše newFiles; validateIssue projde', () => {
    const b = body({ meta: { touches: 'tools/queue/prompt-queue.mjs, +tools/queue/lib/new.mjs' } });
    const { meta } = parseMeta(b, cfg);
    assert.deepEqual(meta.touches, ['tools/queue/prompt-queue.mjs', 'tools/queue/lib/new.mjs']);
    assert.deepEqual(meta.newFiles, ['tools/queue/lib/new.mjs']);
    assert.deepEqual(validateIssue(b, cfg), []);
  });
  test('soubor, složka a glob v masteru = OK', () => {
    for (const t of ['tools/queue/prompt-queue.mjs', 'tools/queue/lib/', 'tools/queue', 'infra/monitoring/**', 'docs/guide/*.md']) assert.equal(touchExists(t, FILES), true, t);
    for (const t of ['tools/nope.mjs', 'docs/guide/*.txt', 'tools/qu']) assert.equal(touchExists(t, FILES), false, t);
  });
  test('neexistující cesta bez značky = chyba; se značkou OK; značka u existujícího = varování', () => {
    const bad = check(body({ meta: { touches: 'tools/queue/prompt-queue.mjs, tools/queue/revizor.mjs' } }));
    assert.equal(bad.errors.length, 1);
    assert.match(bad.errors[0], /revizor\.mjs.*neexistuje.*\+tools/);
    assert.deepEqual(check(body({ meta: { touches: '+tools/queue/revizor.mjs, tools/queue/prompt-queue.mjs' } })).errors, []);
    const stale = check(body({ meta: { touches: '+tools/queue/prompt-queue.mjs' } }));
    assert.deepEqual(stale.errors, []);
    assert.match(stale.warnings[0], /už existuje/);
  });
});

describe('depends', () => {
  const dep = (issues) => check(body({ meta: { depends: '560' } }), { issues });
  test('neexistuje = chyba; zavřená completed a otevřená s prompt:* štítkem = OK', () => {
    assert.match(dep({ 560: null }).errors[0], /#560 neexistuje/);
    assert.deepEqual(dep({ 560: { state: 'closed', state_reason: 'completed', labels: [] } }), { errors: [], warnings: [] });
    assert.deepEqual(dep({ 560: open(['prompt', 'prompt:review']) }), { errors: [], warnings: [] });
  });
  test('otevřená bez prompt:* štítku a zavřená not_planned = varování „blokuje frontu“', () => {
    assert.match(dep({ 560: open(['prompt']) }).warnings[0], /#560 blokuje frontu/);
    assert.match(dep({ 560: { state: 'closed', state_reason: 'not_planned', labels: [] } }).warnings[0], /blokuje frontu/);
  });
});

describe('model haiku × zakázané cesty (CLAUDE.md § Pravidlo modelů)', () => {
  // Only the errors of rule (c); paths for Opus only (c2) are covered by the block „model × opusOnlyTouches“ (#1104, #1127).
  const haikuErr = (r) => r.errors.filter((e) => e.startsWith('model haiku'));
  const haiku = (touches) => haikuErr(check(body({ model: 'Haiku', meta: { model: 'haiku', touches } })));
  test('chyba pro vlak, nasazování, schvalování, workflowy i rules; sonnet smí', () => {
    for (const t of ['core/train/captain.mjs', 'core/approval/approval.mjs', '.github/workflows/ci.yml', 'core/**', '.github/**']) assert.equal(haiku(t).length, 1, t);
    assert.deepEqual(haikuErr(check(body({ meta: { touches: 'core/train/captain.mjs' } }))), []);
  });
  test('docs a ostatní skripty haiku smí', () => {
    for (const t of ['docs/guide/guide.md', 'tools/queue/lib/prompt-issue.mjs', 'infra/monitoring/metrics/a.json']) assert.deepEqual(haiku(t), [], t);
  });
});

describe('„main must contain …“', () => {
  const sha = '3a2b357';
  const b = body({ extra: `- main must contain **${sha}** nebo novější.` });
  test('commit v masteru OK, jinak chyba', () => {
    assert.deepEqual(check(b, { commitInMaster: (s) => s === sha }).errors, []);
    assert.match(check(b, { commitInMaster: () => false }).errors[0], /3a2b357.*není v masteru/);
  });
  test('bez takového řádku se commit nekontroluje', () => assert.deepEqual(check(body(), { commitInMaster: () => false }).errors, []));
});

describe('bezpečnostní kritérium (doplnění Chatu 19. 10.)', () => {
  const SEC = '- ověření volajícího (auth), hodnoty z klienta se nevěří, limit volání';
  test('rules a cesta s Premium bez kritéria = varování; s kritériem OK', () => {
    for (const t of ['api/auth/login.ts', 'api/auth/session.ts']) {
      assert.equal(check(body({ meta: { touches: t } })).warnings.length, 1, t);
      assert.deepEqual(check(body({ meta: { touches: t }, criteria: SEC })).warnings, [], t);
    }
  });
  test('soubor s onCall/onRequest (obsah z readFile) bez kritéria = varování', () => {
    const readFile = (f) => (f === 'api/other/plain.ts' ? 'export const x = handler(async () => 1);' : 'export const y = 1;');
    const b = body({ meta: { touches: 'api/other/plain.ts' } });
    assert.match(check(b, { readFile }).warnings[0], /onCall\/onRequest/);
    assert.deepEqual(check(b, { readFile: () => 'const a = 1;' }).warnings, []);
    assert.deepEqual(check(body({ meta: { touches: 'api/other/plain.ts' }, criteria: SEC }), { readFile }).warnings, []);
  });
  test('kritérium mimo sekci Kritéria přijetí se nepočítá', () => {
    const b = body({ meta: { touches: 'api/auth/login.ts' }, extra: SEC });
    assert.equal(check(b).warnings.length, 1);
  });
});

describe('regresní vzorky: zadání z 16. 10., která validátor pustil', () => {
  // MK1-E #575: haiku, depends: 560, na GitHubu byl #560 otevřený a bez štítku prompt:*
  const mk1e = body({ model: 'Haiku', meta: { label: 'MK1-E', model: 'haiku', priority: '2', depends: '560', risk: 'B', touches: 'infra/monitoring/metrics/**, docs/guide/guide.md, tools/queue/lib/prompt-issue.mjs', budget: '60' }, extra: '- Ověřeno na master 21caa09.' });
  test('#575: závislost na otevřeném #560 je varování; hlavička jinak projde', () => {
    assert.deepEqual(validateIssue(mk1e, cfg), []);
    const r = check(mk1e, { issues: { 560: open(['prompt']) } });
    assert.deepEqual(r.errors, []);
    assert.match(r.warnings.join('\n'), /závislost #560 blokuje frontu/);
  });
  test('#575 kdyby sahalo na scripts/release (haiku) = chyba', () => {
    const r = check(mk1e.replace('tools/queue/lib/prompt-issue.mjs', 'core/train/captain.mjs'), { issues: { 560: open(['prompt:review']) } });
    assert.match(r.errors[0], /haiku/);
  });
  // SRV-2 #564: touches infra/server/** existuje; chybějící „doplnění z review“ a odhad URI bucketu stroj nepozná → Revizor zadání
  const srv2 = body({ meta: { label: 'SRV-2', priority: '2', touches: 'infra/server/**', budget: '30' } });
  test('#564: strojová kontrola nic nenamítá (doplnění z review a odhad URI hlídá až Revizor zadání)', () => {
    assert.deepEqual(validateIssue(srv2, cfg), []);
    assert.deepEqual(check(srv2), { errors: [], warnings: [] });
  });
});

describe('CLI check --repo', () => {
  const inputs = (over = {}) => ({ repoFiles: FILES, issues: {}, commitInMaster: () => true, readFile: () => null, ...over });
  async function run(argv, issues, repoInputs) {
    const fake = fakeGithub({ issues });
    const out = [];
    const code = await main(argv, { client: ghClient({ token: 't', repo: 'o/r', fetchImpl: fake.fetchImpl, retries: 0 }), write: (s) => out.push(s), repoInputs, root: ROOT });
    return { code, out: out.join('\n'), fake };
  }
  const iss = (b) => ({ body: b, labels: ['prompt', 'prompt:pripraveno'] });
  test('bez --repo se kontrola proti masteru nespouští', async () => {
    const r = await run(['check', '1'], { 1: iss(body({ meta: { touches: 'neexistuje.mjs' } })) });
    assert.equal(r.code, 0);
  });
  test('--repo: chyba → exit 1; čisté → exit 0; varování na výstup', async () => {
    const bad = await run(['check', '1', '--repo'], { 1: iss(body({ meta: { touches: 'neexistuje.mjs' } })) }, inputs());
    assert.equal(bad.code, 1);
    assert.match(bad.out, /neexistuje\.mjs/);
    const ok = await run(['check', '1', '--repo'], { 1: iss(body()) }, inputs());
    assert.equal(ok.code, 0);
    const warn = await run(['check', '1', '--repo'], { 1: iss(body({ meta: { touches: 'api/auth/login.ts' } })) }, inputs());
    assert.equal(warn.code, 1); // HARNESS-1B: a blocking gate warning = NEPLATNÉ
    assert.match(warn.out, /NEPLATNÉ \(brána Dispečera\)[\s\S]*bezpečnostní kritérium/);
    const soft = await run(['check', '1', '--repo'], { 1: iss(body({ meta: { touches: 'api/other/plain.ts' } })) }, inputs());
    assert.equal(soft.code, 0, soft.out);
    assert.doesNotMatch(soft.out, /brána Dispečera/);
  });
  test('--repo: dnešní vzorek #575 ukáže závislost; jen čtení', async () => {
    const mk = body({ model: 'Haiku', meta: { model: 'haiku', depends: '560', touches: 'infra/monitoring/metrics/**' } });
    const r = await run(['check', '575', '--repo'], { 575: iss(mk), 560: { body: '', labels: ['prompt'] } }, inputs({ issues: { 560: open(['prompt']) } }));
    assert.match(r.out, /závislost #560/);
    assert.deepEqual(r.fake.calls.filter((c) => c.method !== 'GET'), []);
  });
});

describe('CLI check --issue-json (Revizor bez GH_TOKEN)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'issue-json-'));
  const file = (name, data) => { const f = join(dir, name); writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };
  const inputs = { repoFiles: FILES, issues: {}, commitInMaster: () => true, readFile: () => null };
  /** Bez klienta a bez GH_TOKEN: jakékoli sahání na GitHub API by skončilo chybou. */
  async function run(argv, repoInputs) {
    const saved = { GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
    delete process.env.GH_TOKEN; delete process.env.GITHUB_TOKEN;
    const out = [];
    try { return { code: await main(argv, { write: (s) => out.push(s), repoInputs, root: argv.includes('dep.json') || argv.some((a) => String(a).endsWith('dep.json')) ? GIT_ROOT : ROOT }), out: out.join('\n') }; } finally {
      for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
    }
  }
  test('platné issue ze souboru: exit 0 bez tokenu a bez API', async () => {
    const r = await run(['check', '7', '--repo', '--issue-json', file('ok.json', { number: 7, body: body(), labels: ['prompt', 'prompt:navrh'] })], inputs);
    assert.equal(r.code, 2, 'chybí prompt:pripraveno → nespustitelné, ale bez chyby tokenu');
    assert.match(r.out, /chybí štítek prompt:pripraveno/);
    assert.match(r.out, /bez GitHub API/);
    const ok = await run(['check', '7', '--issue-json', file('ok2.json', { body: body(), labels: [{ name: 'prompt' }, { name: 'prompt:pripraveno' }] })]);
    assert.equal(ok.code, 0);
  });
  test('--repo chyba ze souboru → exit 1; závislosti ze souboru, chybějící = varování', async () => {
    const bad = await run(['check', '7', '--repo', '--issue-json', file('bad.json', { body: body({ meta: { touches: 'neexistuje.mjs' } }), labels: [] })], inputs);
    assert.equal(bad.code, 1);
    assert.match(bad.out, /neexistuje\.mjs/);
    const b = body({ meta: { depends: '560, 561' } });
    const dep = await run(['check', '7', '--repo', '--issue-json', file('dep.json', { body: b, labels: ['prompt', 'prompt:pripraveno'], dependencies: { 560: { state: 'open', labels: ['prompt'] } } })]); // skutečný git: origin/master tohoto klonu
    assert.equal(dep.code, 2);
    assert.match(dep.out, /závislost #560 blokuje frontu/);
    assert.match(dep.out, /#561 není v --issue-json/);
  });
  test('špatný soubor, jiné číslo issue a PR = exit 1', async () => {
    for (const f of [join(dir, 'neni.json'), file('x.json', '{nejson'), file('nobody.json', { labels: [] }), file('other.json', { number: 8, body: body() }), file('pr.json', { body: body(), pull_request: {} })]) {
      const r = await run(['check', '7', '--issue-json', f]);
      assert.equal(r.code, 1, f);
    }
  });
});

describe('KONTROLY-DROBNE-1 (#643)', () => {
  const sec = (text) => ({ readFile: () => text });
  test('bod 1: bezpečnostní kontrola čte všechny soubory, ne jen prvních 500', () => {
    const many = Array.from({ length: 600 }, (_, i) => `api/many/f${i}.ts`);
    const b = body({ meta: { touches: 'api/many/' } });
    const readFile = (f) => (f === 'api/many/f599.ts' ? 'export const x = handler(() => 1);' : 'const a = 1;');
    assert.match(check(b, { repoFiles: [...FILES, ...many], readFile }).warnings[0], /f599\.ts.*onCall\/onRequest/);
  });
  test('bod 2: handler( se chytí; samotný název ne', () => {
    const b = body({ meta: { touches: 'api/other/plain.ts' } });
    for (const code of ['handler(opts, h)', 'handler\n(h)', 'export default handler (req, res)']) assert.equal(check(b, sec(code)).warnings.length, 1, code);
    for (const code of ['const handlerName = 1;', 'import { handler } from "x";']) assert.deepEqual(check(b, sec(code)).warnings, [], code);
  });
  test('bod 3: selhání API u závislosti = varování „nejde ověřit“, ne „neexistuje“', () => {
    const r = check(body({ meta: { depends: '560' } }), { issues: { 560: { unverifiable: true, error: 'HTTP 503' } } });
    assert.deepEqual(r.errors, []);
    assert.match(r.warnings[0], /#560 nejde ověřit.*HTTP 503/);
  });
  test('bod 3+4: loadRepoInputs — 404 = neexistuje, jiné selhání = nejde ověřit; bez origin/master chyba', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'repo-inputs-'));
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    cpSync(FIXTURE_PROJECT, dir, { recursive: true });
    writeFileSync(join(dir, 'a.txt'), 'x');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'i');
    const client = { call: async (_m, path) => { const e = new Error('x'); e.status = path.endsWith('/1') ? 404 : 503; throw e; } };
    await assert.rejects(loadRepoInputs(client, cfg, { depends: [] }, dir), /origin\/main/); // lokální větev se nepoužije
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const r = await loadRepoInputs(client, cfg, { depends: ['1', '2'] }, dir);
    assert.equal(r.issues[1], null);
    assert.equal(r.issues[2].unverifiable, true);
    assert.ok(r.repoFiles.includes('a.txt') && r.repoFiles.includes('teamwain.config.json'));
  });
  const hk = (touches, over) => check(body({ model: 'Haiku', meta: { model: 'haiku', touches } }), over);
  test('bod 5: haiku × critical funkce a [shared] modul = chyba; sonnet a normální funkce smí', () => {
    const files = [...FILES, 'api/site/collectEmail.ts', 'api/site/plain.ts', 'api/services/llmRouter.ts'];
    const opts = { repoFiles: files, criticalFunctions: ['collectEmail'], shared: { basenames: ['llmRouter'], prefixes: ['packages/shared/src/'] }, readFile: (f) => (f.endsWith('collectEmail.ts') ? 'export const collectEmail = handler(h);' : 'export const other = 1;') };
    assert.match(hk('api/site/collectEmail.ts', opts).errors[0], /critical funkci collectEmail/);
    assert.match(hk('api/services/llmRouter.ts', opts).errors[0], /\[shared\]/);
    assert.deepEqual(hk('api/site/plain.ts', opts).errors, []);
    assert.deepEqual(check(body({ meta: { touches: 'api/site/collectEmail.ts' } }), opts).errors, []);
  });
});
