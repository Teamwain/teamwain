// Parity port of upstream day-claim.test.mjs (claim --day: window, model of the Routine, forbiddenTouches) + new fail-closed cases for trust.actors.
// Ported @ f10df66ff0732660f2eca10cd23e7910af356701, previously updated to 52b4414 (SAMOCHOD-5 opusOnlyTouches, #938 dispatchedRoutineModels, Haiku Routine). The sample project has its own forbiddenTouches list (core/fixtures/project/deploy/work-queue.json), so the touched paths differ from upstream.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { validateWorkQueue } from '#core/queue/prompt-issue.mjs';
import { dayClaimProblems, forbiddenTouches, inDayWindow, pickDayClaim } from '#core/queue/day-claim.mjs';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { cfg, review, SECTIONS } from './parity-helpers.mjs';
import { ACTOR, queueProject } from './queue-cli-helpers.mjs';

const ROOT = queueProject();
const DAY = '2026-10-27T10:00:00Z';   // 11:00 Prague (winter time)
const NIGHT = '2026-10-27T22:00:00Z'; // 23:00 Prague

function body({ meta = {}, model = 'Sonnet' } = {}) {
  const m = { label: 'DEN', model: 'sonnet', priority: '2', risk: 'B', touches: 'api/site/a.ts', budget: '60', ...meta };
  const head = Object.entries(m).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n');
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# název', `MODEL: ${model}`, ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
}
const dayReview = (b) => review(b, { created_at: '2026-10-27T08:00:00Z', updated_at: '2026-10-27T08:00:00Z' });
const issue = (number, over = {}, b = body()) => ({ number, state: 'open', user: { login: ACTOR }, body: b, labels: ['prompt', 'prompt:pripraveno'], author_association: 'OWNER', comments: [dayReview(b)], ...over });
const decide = (issues, n, routineModel = 'sonnet', extra = {}) => dayClaimProblems(issues, { n, routineModel, now: new Date(DAY), actors: [ACTOR], ...extra }, cfg);

describe('work-queue.json limits.day', () => {
  test('konfigurace projde validací a má modely Routines', () => {
    validateWorkQueue(cfg);
    assert.deepEqual(cfg.limits.day.routineModels.sonnet, ['sonnet', 'haiku']);
    assert.deepEqual(cfg.limits.day.routineModels.opus, ['opus']);
    assert.deepEqual(cfg.limits.day.routineModels.haiku, ['haiku']);
  });
  test('okno Implementátora je nepřetržité: 11:00, 23:00 i 03:00 Praha ano, neplatný čas ne', () => {
    assert.equal(cfg.limits.day.start, '00:00');
    assert.equal(cfg.limits.day.lastStart, '23:59');
    assert.equal(inDayWindow(new Date(DAY), cfg), true);
    assert.equal(inDayWindow(new Date(NIGHT), cfg), true);
    assert.equal(inDayWindow(new Date('2026-10-27T02:00:00Z'), cfg), true);
    assert.equal(inDayWindow(new Date('nesmysl'), cfg), false);
  });
  test('zúžené okno (07:00–21:30) mimo něj odmítne', () => {
    const narrow = { ...cfg, limits: { ...cfg.limits, day: { ...cfg.limits.day, start: '07:00', lastStart: '21:30' } } };
    assert.equal(inDayWindow(new Date(DAY), narrow), true);
    assert.equal(inDayWindow(new Date(NIGHT), narrow), false);
  });
});

describe('dayClaimProblems', () => {
  test('platné issue rizika B, revize OK, model sedí → ok', () => {
    assert.deepEqual(decide([issue(10)], 10), { ok: true, reasons: [] });
  });
  test('haiku issue bere Sonnet Routine (záloha), opus jen Opus Routine; bez čísla (výběr z fronty) platí routineModels', () => {
    const h = issue(11, {}, body({ meta: { model: 'haiku' }, model: 'Haiku' }));
    assert.equal(decide([h], 11, 'sonnet').ok, true);
    const o = issue(12, {}, body({ meta: { model: 'opus', modelReason: 'audit' }, model: 'Opus' }));
    assert.equal(decide([o], 12, 'opus').ok, true);
    assert.equal(pickDayClaim([o], { routineModel: 'sonnet', now: new Date(DAY), actors: [ACTOR] }, cfg).number, null);
    assert.equal(pickDayClaim([issue(10)], { routineModel: 'opus', now: new Date(DAY), actors: [ACTOR] }, cfg).number, null);
  });
  test('TOVÁRNA #938: s číslem od Dispečera smí Sonnet vzít opus a Opus sonnet (dispatchedRoutineModels); Haiku nikdy', () => {
    const o = issue(12, {}, body({ meta: { model: 'opus', modelReason: 'audit' }, model: 'Opus' }));
    assert.equal(decide([o], 12, 'sonnet').ok, true);
    assert.equal(decide([issue(10)], 10, 'opus').ok, true);
    assert.match(decide([issue(10)], 10, 'haiku').reasons.join(' '), /chce model „sonnet“/);
  });
  test('Routine Haiku bere jen haiku issue, Sonnet Routine dál bere haiku (záloha)', () => {
    const h = issue(11, {}, body({ meta: { model: 'haiku' }, model: 'Haiku' }));
    assert.deepEqual(decide([h], 11, 'haiku'), { ok: true, reasons: [] });
    assert.equal(decide([h], 11, 'sonnet').ok, true);
    assert.match(decide([issue(10)], 10, 'haiku').reasons.join(' '), /chce model „sonnet“/);
    const o = issue(12, {}, body({ meta: { model: 'opus', modelReason: 'audit' }, model: 'Opus' }));
    assert.match(decide([o], 12, 'haiku').reasons.join(' '), /chce model „opus“/);
  });
  test('neznámý model Routine → ne', () => {
    assert.match(decide([issue(10)], 10, 'gpt').reasons.join(' '), /neznámý model Routine/);
  });
  test('mimo okno → ne (zúžené okno); v noci s nepřetržitým oknem → ok', () => {
    const narrow = { ...cfg, limits: { ...cfg.limits, day: { ...cfg.limits.day, start: '07:00', lastStart: '21:30' } } };
    assert.match(dayClaimProblems([issue(10)], { n: 10, routineModel: 'sonnet', now: new Date(NIGHT), actors: [ACTOR] }, narrow).reasons.join(' '), /mimo denní okno/);
    assert.deepEqual(dayClaimProblems([issue(10)], { n: 10, routineModel: 'sonnet', now: new Date(NIGHT), actors: [ACTOR] }, cfg), { ok: true, reasons: [] });
  });
  test('cizí autor, chybějící revize, změněný text po revizi → ne', () => {
    assert.match(decide([issue(10, { author_association: 'CONTRIBUTOR' })], 10).reasons.join(' '), /autor issue není OWNER/);
    assert.match(decide([issue(10, { comments: [] })], 10).reasons.join(' '), /chybí revize zadání/);
    const changed = issue(10, { body: body({ meta: { budget: '61' } }) });
    assert.match(decide([changed], 10).reasons.join(' '), /body-sha256 nesedí/);
  });
  test('bez prompt:pripraveno nebo s prompt:bezi → ne', () => {
    assert.match(decide([issue(10, { labels: ['prompt'] })], 10).reasons.join(' '), /prompt:pripraveno/);
    assert.match(decide([issue(10, { labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'] })], 10).reasons.join(' '), /prompt:bezi/);
  });
  test('nesplněná závislost → ne; splněná → ok', () => {
    const d = issue(10, {}, body({ meta: { depends: '5' } }));
    assert.match(decide([d], 10).reasons.join(' '), /závislost #5/);
    assert.equal(decide([d], 10, 'sonnet', { closedOrMerged: new Set([5]) }).ok, true);
  });
  test('kolize touches s běžícím issue a strop 3 souběžných → ne', () => {
    const run = (n, t) => issue(n, { labels: ['prompt', 'prompt:bezi'] }, body({ meta: { touches: t } }));
    assert.match(decide([issue(10), run(20, 'api/site/a.ts')], 10).reasons.join(' '), /překryv touches s běžícím #20/);
    const three = [run(21, 'x/1.ts'), run(22, 'x/2.ts'), run(23, 'x/3.ts')];
    assert.match(decide([issue(10), ...three], 10).reasons.join(' '), /běží už 3 session/);
  });
  test('issue mimo seznam nebo pull request → ne', () => {
    assert.match(decide([issue(10)], 99).reasons.join(' '), /není mezi otevřenými/);
    assert.match(decide([issue(10, { pull_request: {} })], 10).reasons.join(' '), /není mezi otevřenými/);
  });
  // SAMOCHOD-5 (#1127): jen cesty z opusOnlyTouches → jen Opus s N. Řídicí soubory projektu zůstávají zakázané VŽDY (review PR #28, port hardening).
  test('touches na opusOnlyTouches → Sonnet ne (jen Routine Opus s N od Dispečera)', () => {
    for (const t of ['.github/workflows/release-tap.yml', '+.claude/settings.local.json', 'core/approval/hmac.mjs', 'deploy/approval-tiers.json', 'CLAUDE.md', 'sub/CLAUDE.md', '+x/CLAUDE.md', 'core//approval/x.mjs', './core/approval/x.mjs', 'core\\approval\\x.mjs']) {
      const b = body({ meta: { touches: `api/a.ts, ${t}` } });
      assert.match(decide([issue(10, {}, b)], 10).reasons.join(' '), /jen Routine Opus s N od Dispečera/, t);
    }
  });
  test('zbytek Teamwain (workflowy mimo -tap, routines, core/queue, core/merge, package.json) → Sonnet smí (#1127)', () => {
    for (const t of ['.github/workflows/deploy.yml', '+.claude/routines/novy.md', 'core/queue/lib/after.mjs', 'core/merge/x.mjs', 'package.json']) {
      const b = body({ meta: { touches: `api/a.ts, ${t}` } });
      assert.deepEqual(decide([issue(10, {}, b)], 10), { ok: true, reasons: [] }, t);
    }
  });
  test('řídicí soubory projektu (teamwain.config.json, files.*) nesmí ani Opus s N (hardening z PR #28 zůstává)', () => {
    for (const t of ['teamwain.config.json', 'deploy/work-queue.json', 'deploy/risk.json']) {
      const b = body({ meta: { touches: `api/a.ts, ${t}`, model: 'opus', modelReason: 'x' }, model: 'Opus' });
      assert.match(decide([issue(10, {}, b)], 10, 'opus').reasons.join(' '), /řídicí soubory Teamwain/, t);
    }
  });
  test('riziko B mimo zakázané cesty (funkce, web, nový soubor) → ok', () => {
    const b = body({ meta: { touches: 'api/site/collectEmail.ts, src/pages/index.astro, +api/email/optinGuards.ts, docs/phrases.json' } });
    assert.deepEqual(decide([issue(10, {}, b)], 10), { ok: true, reasons: [] });
  });
  // FORBIDDEN-GLOB-1 (#832): `**/CLAUDE.md` se překrýval s každým `…/**`.
  test('složky a globy bez CLAUDE.md nejsou zakázané kvůli CLAUDE.md; CLAUDE.md kdekoli (i nový, i s +) ano', () => {
    const patterns = cfg.limits.day.opusOnlyTouches;
    for (const t of ['src/email/__tests__/**', 'docs/content/quiz/**', '+docs/pages/index.astro']) assert.deepEqual(forbiddenTouches([t], patterns), [], t);
    for (const t of ['CLAUDE.md', 'pkg/CLAUDE.md', '+docs/CLAUDE.md', 'x/y/CLAUDE.md', './a\\CLAUDE.md']) assert.equal(forbiddenTouches([t], patterns).length, 1, t);
    assert.deepEqual(forbiddenTouches(['docs/CLAUDE.md.bak', 'docs/MYCLAUDE.md'], patterns), []);
  });
  // DISPECER-AUTO-1 (#999) + POUCENI(#999): zakázané touches jen Routine Opus s výslovným N.
  test('opusOnlyTouches: Opus s N ok; Opus bez N (fronta), Sonnet / Haiku s N ne', () => {
    const b = body({ meta: { touches: 'api/a.ts, core/approval/x.mjs', model: 'sonnet' } });
    assert.deepEqual(decide([issue(10, {}, b)], 10, 'opus'), { ok: true, reasons: [] });
    assert.match(decide([issue(10, {}, b)], 10, 'opus', { fromPick: true }).reasons.join(' '), /jen Routine Opus s N od Dispečera/);
    assert.equal(pickDayClaim([issue(10, {}, b)], { routineModel: 'opus', now: new Date(DAY), actors: [ACTOR] }, cfg).number, null, 'výběr z fronty bez N nikdy');
    for (const rm of ['sonnet', 'haiku']) assert.equal(decide([issue(10, {}, b)], 10, rm).ok, false, rm);
    assert.equal(decide([issue(10, { author_association: 'CONTRIBUTOR' }, b)], 10, 'opus').ok, false);
    assert.equal(decide([issue(10, { labels: ['prompt'] }, b)], 10, 'opus').ok, false);
    assert.equal(decide([issue(10, { comments: [] }, b)], 10, 'opus').ok, false);
  });
  test('chybí opusOnlyTouches i forbiddenTouches → fail closed; chybí jen opusOnlyTouches → záloha forbiddenTouches', () => {
    const day = (over) => ({ ...cfg, limits: { ...cfg.limits, day: { ...cfg.limits.day, ...over } } });
    const noList = day({ forbiddenTouches: undefined, opusOnlyTouches: undefined });
    assert.match(dayClaimProblems([issue(10)], { n: 10, routineModel: 'sonnet', now: new Date(DAY), actors: [ACTOR] }, noList).reasons.join(' '), /opusOnlyTouches ani forbiddenTouches.*fail closed/);
    const b = body({ meta: { touches: 'api/a.ts, core/queue/x.mjs' } });
    assert.match(dayClaimProblems([issue(10, {}, b)], { n: 10, routineModel: 'sonnet', now: new Date(DAY), actors: [ACTOR] }, day({ opusOnlyTouches: undefined })).reasons.join(' '), /jen Routine Opus s N od Dispečera/);
    assert.equal(decide([issue(10, {}, b)], 10).ok, true, 's opusOnlyTouches Sonnet smí');
  });
});

describe('pickDayClaim (bez čísla)', () => {
  test('vybere první spustitelné issue podle pořadí fronty a modelu Routine', () => {
    const p1 = issue(30, {}, body({ meta: { priority: '1', touches: 'x/a.ts' } }));
    const p3 = issue(20, {}, body({ meta: { priority: '3', touches: 'x/b.ts' } }));
    const opus = issue(10, {}, body({ meta: { model: 'opus', modelReason: 'audit', priority: '1', touches: 'x/c.ts' }, model: 'Opus' }));
    assert.equal(pickDayClaim([p3, p1, opus], { routineModel: 'sonnet', now: new Date(DAY), actors: [ACTOR] }, cfg).number, 30);
    assert.equal(pickDayClaim([p3, p1, opus], { routineModel: 'opus', now: new Date(DAY), actors: [ACTOR] }, cfg).number, 10);
  });
  test('nic spustitelného → null s důvody', () => {
    const r = pickDayClaim([issue(10, { labels: ['prompt'] })], { routineModel: 'sonnet', now: new Date(DAY), actors: [ACTOR] }, cfg);
    assert.equal(r.number, null);
    assert.match(r.rows[0].reasons.join(' '), /prompt:pripraveno/);
  });
});


describe('trust.actors (fail closed)', () => {
  test('autor mimo trust.actors se nevezme; prázdný seznam = nikdo', () => {
    assert.match(decide([issue(10, { user: { login: 'someone-else' } })], 10).reasons.join(' '), /není v trust\.actors/);
    assert.match(decide([issue(10, { user: undefined })], 10).reasons.join(' '), /není v trust\.actors/);
    assert.match(decide([issue(10)], 10, 'sonnet', { actors: [] }).reasons.join(' '), /není v trust\.actors/);
    assert.equal(pickDayClaim([issue(10)], { routineModel: 'sonnet', now: new Date(DAY), actors: [] }, cfg).number, null);
  });
  test('actors se čtou z teamwain.config.json projektu, když je volající nepředá', () => {
    assert.deepEqual(dayClaimProblems([issue(10)], { n: 10, routineModel: 'sonnet', now: new Date(DAY) }, cfg), { ok: true, reasons: [] }, 'sample project: acme-owner');
  });
  test('CLI: issue od aktéra mimo trust.actors → exit 2; projekt s prázdným trust.actors → exit 2; projekt mimo strom kódu', async () => {
    const f = (data) => { const d = mkdtempSync(join(tmpdir(), 'day-')); const p = join(d, 'i.json'); writeFileSync(p, JSON.stringify(data)); return p; };
    const run = async (root, data) => { const out = []; const code = await main(['claim', '--day', 'sonnet', '10', '--now', DAY, '--issues-json', f(data)], { write: (s) => out.push(s), root }); return { code, out: out.join('\n') }; };
    assert.equal((await run(ROOT, { issues: [issue(10)], dependencies: {} })).code, 0);
    const stranger = await run(ROOT, { issues: [issue(10, { user: { login: 'mallory' } })], dependencies: {} });
    assert.equal(stranger.code, 2);
    assert.match(stranger.out, /trust\.actors/);
    const empty = queueProject();
    const cfgFile = join(empty, 'teamwain.config.json');
    writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(readFileSync(cfgFile, 'utf8')), trust: { actors: [] } }));
    assert.equal((await run(empty, { issues: [issue(10)], dependencies: {} })).code, 2);
  });
  test('chybějící limits.day.forbiddenTouches v projektu → CLI nic nevezme', async () => {
    const root = queueProject((wq) => { delete wq.limits.day.forbiddenTouches; delete wq.limits.day.opusOnlyTouches; });
    const d = mkdtempSync(join(tmpdir(), 'day-')); const p = join(d, 'i.json'); writeFileSync(p, JSON.stringify({ issues: [issue(10)], dependencies: {} }));
    const out = [];
    assert.equal(await main(['claim', '--day', 'sonnet', '--now', DAY, '--issues-json', p], { write: (s) => out.push(s), root }), 2);
    assert.match(out.join('\n'), /opusOnlyTouches ani forbiddenTouches/);
  });
});

describe('CLI claim --day', () => {
  const file = (data) => { const d = mkdtempSync(join(tmpdir(), 'day-')); const f = join(d, 'i.json'); writeFileSync(f, JSON.stringify(data)); return f; };
  async function cli(argv, client) {
    const out = [];
    const code = await main(argv, { client, write: (s) => out.push(s), root: ROOT });
    return { code, out: out.join('\n') };
  }
  test('--issues-json: spustitelné → exit 0 a číslo; nespustitelné → exit 2 s důvody', async () => {
    const ok = await cli(['claim', '--day', 'sonnet', '10', '--now', DAY, '--issues-json', file({ issues: [issue(10)], dependencies: {} })]);
    assert.equal(ok.code, 0);
    assert.equal(ok.out, '10');
    const no = await cli(['claim', '--day', 'haiku', '10', '--now', DAY, '--issues-json', file({ issues: [issue(10)], dependencies: {} })]);
    assert.equal(no.code, 2);
    assert.match(no.out, /Nic ke spuštění/);
    const pick = await cli(['claim', '--day', 'sonnet', '--now', DAY, '--issues-json', file({ issues: [issue(10)], dependencies: {} })]);
    assert.equal(pick.code, 0);
    assert.equal(pick.out, '10');
  });
  test('bez --night i --day, nebo s oběma → chyba', async () => {
    const f = file({ issues: [], dependencies: {} });
    assert.equal((await cli(['claim', '--issues-json', f])).code, 1);
    assert.equal((await cli(['claim', '--night', '--day', 'sonnet', '--issues-json', f])).code, 1);
  });
  test('--apply přes API zapíše jen prompt:bezi k danému issue', async () => {
    const scenario = { issues: { 10: issue(10) } };
    scenario.comments = { 10: scenario.issues[10].comments };
    const fake = fakeGithub(scenario);
    const client = ghClient({ token: 'test-token-nesmi-uniknout', repo: 'o/r', fetchImpl: fake.fetchImpl, retries: 0 });
    const r = await cli(['claim', '--day', 'sonnet', '10', '--now', DAY, '--apply'], client);
    assert.equal(r.code, 0);
    const writes = fake.calls.filter((c) => c.method !== 'GET');
    assert.deepEqual(writes.map((c) => `${c.method} ${c.path}`), ['POST /issues/10/labels']);
    assert.deepEqual(writes[0].body, { labels: ['prompt:bezi'] });
  });
});

describe('CLI mimo strom kódu (TEAMWAIN_PROJECT_ROOT)', () => {
  test('bin/prompt-queue.mjs čte projekt z TEAMWAIN_PROJECT_ROOT, ne z cwd; actors z jeho teamwain.config.json', async () => {
    const { spawnSync } = await import('node:child_process');
    const bin = join(import.meta.dirname, '..', 'bin', 'prompt-queue.mjs');
    const cwd = mkdtempSync(join(tmpdir(), 'elsewhere-'));
    const file = join(cwd, 'i.json');
    writeFileSync(file, JSON.stringify({ issues: [issue(10)], dependencies: {} }));
    const env = { ...process.env, TEAMWAIN_PROJECT_ROOT: ROOT };
    delete env.GH_TOKEN;
    const ok = spawnSync(process.execPath, [bin, 'claim', '--day', 'sonnet', '--now', DAY, '--issues-json', file], { cwd, env, encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout.trim(), '10');
    writeFileSync(file, JSON.stringify({ issues: [issue(10, { user: { login: 'mallory' } })], dependencies: {} }));
    const no = spawnSync(process.execPath, [bin, 'claim', '--day', 'sonnet', '--now', DAY, '--issues-json', file], { cwd, env, encoding: 'utf8' });
    assert.equal(no.status, 2);
    assert.match(no.stdout, /trust\.actors/);
  });
});
