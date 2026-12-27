// Parity port of the CLI part of upstream prompt-queue.test.mjs (check / list / reviews / risk / stats / labels / parseArgs) against a fake GitHub.
// Ported @ f10df66ff0732660f2eca10cd23e7910af356701. Project identity comes from the sample project; the queue config is a temp copy (see queue-cli-helpers.mjs).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectFile } from '#core/config/index.mjs';
import { hasReviewFor, main, parseArgs, requiredLabels } from '#core/queue/bin/prompt-queue.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { body } from './parity-helpers.mjs';
import { queueProject, runCli } from './queue-cli-helpers.mjs';

const ROOT = queueProject((wq) => { wq.review.checks = ['brana/check-full', 'Docs Verify']; }); // upstream check names; the sample project has its own
const cfg = loadWorkQueue(ROOT);
const docP = (p) => `docs/${p}`;

// ── CLI s falešným GitHubem ─────────────────────────────────────────────────────────────────────────────────────────────────

const run = (argv, scenario) => runCli(main, ROOT, argv, scenario);
const iss = (b, labels = ['prompt', 'prompt:pripraveno'], extra = {}) => ({ body: b, labels, ...extra });

test('štítky se neduplikují s pr-repair.json a release-train.json; needs-human hlídá příkaz labels', () => {
  const repair = loadProjectFile('prRepair', ROOT).labels;
  const train = loadProjectFile('releaseTrain', ROOT).labels;
  const own = [cfg.labels.prompt, ...Object.values(cfg.labels.state), cfg.labels.needsChanges];
  for (const l of [...Object.values(repair).flat(), ...Object.values(train)]) assert.equal(own.includes(l), false, l);
  const all = requiredLabels(cfg);
  assert.ok(all.includes('needs-human') && all.includes('prompt:bezi') && all.includes('needs-changes'));
  assert.equal(new Set(all).size, all.length);
});

describe('CLI check', () => {
  test('exit 0: platné a spustitelné', async () => {
    const { code, out } = await run(['check', '100'], { issues: { 100: iss(body()) } });
    assert.equal(code, 0);
    assert.match(out, /spustitelné/);
  });
  test('exit 1: neplatné', async () => {
    const { code, out } = await run(['check', '100'], { issues: { 100: iss(body({ omit: ['## STOP'] })) } });
    assert.equal(code, 1);
    assert.match(out, /STOP/);
  });
  test('exit 2: platné, ale nespustitelné (otevřená závislost, běžící kolize)', async () => {
    const dep = await run(['check', '100'], { issues: { 100: iss(body({ meta: { depends: '#7' } })), 7: iss(body(), ['prompt', 'prompt:review']) } });
    assert.equal(dep.code, 2);
    assert.match(dep.out, /#7/);
    const clash = await run(['check', '100'], { issues: { 100: iss(body()), 55: iss(body({ meta: { touches: 'scripts/ops/' } }), ['prompt', 'prompt:bezi']) } });
    assert.equal(clash.code, 2);
    assert.match(clash.out, /překryv touches s běžícím #55/);
  });
  test('závislost zavřená jako completed nebo prompt:slouceno je splněná; not_planned ne', async () => {
    const closed = await run(['check', '100'], { issues: { 100: iss(body({ meta: { depends: '#7' } })), 7: iss(body(), ['prompt'], { state: 'closed' }) } });
    assert.equal(closed.code, 0);
    const notPlanned = await run(['check', '100'], { issues: { 100: iss(body({ meta: { depends: '#7' } })), 7: iss(body(), ['prompt'], { state: 'closed', state_reason: 'not_planned' }) } });
    assert.equal(notPlanned.code, 1, 'HARNESS-1E: dead dependency = NEPLATNÉ (formerly exit 2)');
    assert.match(notPlanned.out, /#7/);
    const unknownReason = await run(['check', '100'], { issues: { 100: iss(body({ meta: { depends: '#7' } })), 7: iss(body(), ['prompt'], { state: 'closed', state_reason: 'duplicate' }) } });
    assert.equal(unknownReason.code, 1, 'jiný důvod než completed = mrtvá závislost');
    const notPlannedMerged = await run(['check', '100'], { issues: { 100: iss(body({ meta: { depends: '#7' } })), 7: iss(body(), ['prompt', 'prompt:slouceno'], { state: 'closed', state_reason: 'not_planned' }) } });
    assert.equal(notPlannedMerged.code, 2, 'zavřeno jako not_planned nepřebije štítek slouceno');
    const merged = await run(['check', '100'], { issues: { 100: iss(body({ meta: { depends: '#7' } })), 7: iss(body(), ['prompt', 'prompt:slouceno']) } });
    assert.equal(merged.code, 0);
  });
  test('exit 1: neexistující issue, PR místo issue, špatné parametry; token se nevypíše', async () => {
    assert.equal((await run(['check', '999'], { issues: {} })).code, 1);
    assert.equal((await run(['check', '5'], { issues: { 5: iss(body(), [], { pull_request: {} }) } })).code, 1);
    for (const argv of [['check', 'abc'], ['check', '1', '--bogus'], ['neznámý'], []]) {
      const r = await run(argv, { issues: {} });
      assert.equal(r.code, 1, argv.join(' '));
      assert.equal(r.out.includes('test-token'), false);
    }
  });
  test('FRONTA-BEZ-KOLIZE-1: check bez čísla = souhrn fronty (X z Y), exit 0', async () => {
    const r = await run(['check'], { issues: { 100: iss(body()) } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /spustitelných hned: \d+ z 1/);
  });
  test('--night uplatní noční pravidla', async () => {
    const r = await run(['check', '100', '--night', '--now', '2026-10-16T12:00:00+02:00'], { issues: { 100: iss(body()) } });
    assert.equal(r.code, 2);
    assert.match(r.out, /mimo noční směnu/);
    const r2 = await run(['check', '100', '--night', '--now', '2026-10-16T01:00:00+02:00'], { issues: { 100: iss(body()) } });
    assert.equal(r2.code, 0);
  });
  test('jen čtení: žádný zápis na GitHub', async () => {
    const { fake } = await run(['check', '100'], { issues: { 100: iss(body()) } });
    assert.deepEqual(fake.calls.filter((c) => c.method !== 'GET'), []);
    assert.deepEqual(fake.unexpected, []);
  });
});

describe('CLI list / reviews / risk / stats', () => {
  test('list --json: seřazeno podle priorityOrder, s důvody', async () => {
    const { code, out } = await run(['list', '--json'], {
      issues: {
        20: iss(body({ meta: { label: 'P5', touches: 'a/' } })),
        10: iss(body({ meta: { label: 'C8-R2', touches: 'b/' } })),
        30: iss(body({ meta: { label: 'P3', touches: 'c/' } }), ['prompt', 'prompt:navrh', 'hotfix']),
        35: iss(body({ meta: { label: 'P0-FIX', touches: 'd/' } })),
        40: iss('bez hlavičky'),
        50: iss(body(), ['jiný štítek']),
      },
    });
    assert.equal(code, 0);
    const rows = JSON.parse(out);
    assert.deepEqual(rows.map((r) => r.number), [30, 10, 20, 35, 40]);
    assert.equal(rows[0].class, 'oprava-produkce');
    assert.equal(rows[3].class, 'ostatni', 'prefix P0 sám nestačí');
    assert.equal('labels' in rows[0], false);
    assert.equal(rows[0].runnable, false);
    assert.equal(rows[0].state, 'navrh');
    assert.equal(rows[1].runnable, true);
    assert.equal(rows[4].runnable, false);
    assert.ok(rows[4].reasons.length > 0);
  });
  test('list: textový výstup a prázdná fronta', async () => {
    assert.match((await run(['list'], { issues: {} })).out, /prázdná/);
    assert.match((await run(['list'], { issues: { 20: iss(body()) } })).out, /#20 .*P2/);
  });
  test('reviews: PR s Refs #N bez komentáře „## Review <SHA>“ + stav kontrol', async () => {
    const sha = 'a'.repeat(40);
    const sha2 = 'b'.repeat(40);
    const sha3 = 'c'.repeat(40);
    const { code, out } = await run(['reviews', '--json'], {
      pulls: {
        1: { body: 'Refs #536', pull: { head: { sha } } },
        2: { body: 'Refs #537', pull: { head: { sha: sha2 } } },
        3: { body: 'bez odkazu', pull: { head: { sha: sha3 } } },
      },
      comments: { 2: [{ body: `## Review ${sha2.slice(0, 8)}\nvše ok` }] },
      checkRuns: { [sha]: [{ name: 'brana/check-full', status: 'completed', conclusion: 'success' }] },
      statuses: { [sha]: [{ context: 'Docs Verify', state: 'pending' }] },
    });
    assert.equal(code, 0);
    const rows = JSON.parse(out);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].pr, 1);
    assert.deepEqual(rows[0].checks, { 'brana/check-full': 'success', 'Docs Verify': 'pending' });
  });
  test('hasReviewFor: starý SHA a příliš krátký token se nepočítají', () => {
    const sha = 'd'.repeat(40);
    const h = cfg.review.commentHeading;
    assert.equal(hasReviewFor([{ body: `${h} ${sha}` }], sha, h), true);
    assert.equal(hasReviewFor([{ body: `${h} ${'e'.repeat(40)}` }], sha, h), false);
    assert.equal(hasReviewFor([{ body: `${h} ddd` }], sha, h), false);
    assert.equal(hasReviewFor([{ body: 'komentář' }], sha, h), false);
  });
  test('risk: skutečné soubory PR → B pro workflow, A pro docs; přejmenování bere původní cestu', async () => {
    const pull = (files, extra = {}) => ({ pull: { head: { sha: 'f'.repeat(40) }, changed_files: files.length, ...extra }, files });
    const b = await run(['risk', '7'], { pulls: { 7: pull([{ filename: '.github/workflows/x.yml' }, { filename: docP('a.md') }]) } });
    assert.equal(b.code, 0);
    assert.match(b.out, /úroveň B/);
    const a = await run(['risk', '8'], { pulls: { 8: pull([{ filename: docP('a.md') }]) } });
    assert.match(a.out, /úroveň A/);
    const ren = await run(['risk', '9'], { pulls: { 9: pull([{ filename: docP('nove.md'), previous_filename: 'rules/db.rules' }], { changed_files: 1 }) } });
    assert.match(ren.out, /úroveň B/);
  });
  test('risk: soubor s endpointem se posuzuje podle OBSAHU hlavy PR (contents API), ne podle pracovního stromu', async () => {
    const head = 'a'.repeat(40);
    const base = 'b'.repeat(40);
    const pr = (path, extra = {}) => ({ pull: { head: { sha: head }, base: { sha: base }, changed_files: 1 }, files: [{ filename: path, ...extra }] });
    const f = 'api/comments/novy.ts';
    const withEndpoint = await run(['risk', '10'], { pulls: { 10: pr(f) }, contents: { [head]: { [f]: "export const x = onRequest({}, async () => {});" } } });
    assert.match(withEndpoint.out, /úroveň B[\s\S]*obsahuje endpoint/);
    assert.ok(withEndpoint.fake.calls.some((c) => c.path === `/contents/${f}` && c.query === `?ref=${head}`), 'čte se hlava PR');
    const clean = await run(['risk', '11'], { pulls: { 11: pr(f) }, contents: { [head]: { [f]: 'export const helper = 1;' }, [base]: { [f]: 'export const helper = 0;' } } });
    assert.match(clean.out, /úroveň A/);
    const removed = await run(['risk', '12'], { pulls: { 12: pr(f) }, contents: { [head]: { [f]: 'export const helper = 1;' }, [base]: { [f]: 'export const a = onCall({}, h);' } } });
    assert.match(removed.out, /úroveň B[\s\S]*původně obsahoval endpoint/);
    const deleted = await run(['risk', '13'], { pulls: { 13: pr(f) }, contents: { [base]: { [f]: 'export const a = onCall({}, h);' } } });
    assert.match(deleted.out, /úroveň B/);
    assert.equal(withEndpoint.fake.unexpected.length, 0);
  });
  test('risk: chyba čtení obsahu (403) nebo chybějící SHA → B (fail closed)', async () => {
    const head = 'a'.repeat(40);
    const f = 'api/comments/novy.ts';
    const denied = await run(['risk', '14'], { pulls: { 14: { pull: { head: { sha: head }, base: { sha: 'b'.repeat(40) }, changed_files: 1 }, files: [{ filename: f }] } }, contents: { [head]: { [f]: 'ERR' } } });
    assert.match(denied.out, /úroveň B[\s\S]*fail closed/);
    const noSha = await run(['risk', '15'], { pulls: { 15: { pull: { head: {}, changed_files: 1 }, files: [{ filename: f }] } } });
    assert.match(noSha.out, /úroveň B/);
  });
  test('risk: neúplný seznam souborů nebo neexistující PR → B a exit 1 (fail closed)', async () => {
    const trunc = await run(['risk', '7'], { pulls: { 7: { pull: { head: { sha: 'f'.repeat(40) }, changed_files: 5 }, files: [{ filename: docP('a.md') }] } } });
    assert.equal(trunc.code, 1);
    assert.match(trunc.out, /úroveň B/);
    const none = await run(['risk', '404'], { pulls: {} });
    assert.equal(none.code, 1);
    assert.match(none.out, /úroveň B/);
  });
  test('stats: napoprvé / s Opravářem / needs-human', async () => {
    const xref = (n) => ({ event: 'cross-referenced', source: { issue: { number: n, pull_request: {} } } });
    const lab = (name) => ({ event: 'labeled', label: { name } });
    const closed = { state: 'closed', closed_at: '2026-10-14T10:00:00Z' };
    const { code, out } = await run(['stats', '--json'], {
      issues: {
        1: iss('x', ['prompt'], closed), 2: iss('x', ['prompt'], closed), 3: iss('x', ['prompt'], closed),
        4: iss('x', ['prompt'], { ...closed, closed_at: '2026-09-01T10:00:00Z' }),
        101: iss('', [], { pull_request: {} }), 102: iss('', [], { pull_request: {} }), 103: iss('', [], { pull_request: {} }),
      },
      timelines: { 1: [xref(101)], 2: [xref(102)], 3: [xref(103)], 102: [lab('opravar-1')], 103: [lab('opravar-1'), lab('opravar-2'), lab('needs-human')] },
    });
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(out), { issues: 4, firstTime: 2, withRepair: 1, needsHuman: 1 });
    const since = await run(['stats', '--since', '2026-10-01', '--json'], { issues: { 4: iss('x', ['prompt'], { ...closed, closed_at: '2026-09-01T10:00:00Z' }) } });
    assert.equal(JSON.parse(since.out).issues, 0);
    assert.equal((await run(['stats', '--since', 'včera'], {})).code, 1);
  });
});

describe('CLI labels', () => {
  test('bez --apply vypíše chybějící štítky a nic nezakládá', async () => {
    const { code, out, fake } = await run(['labels'], { labels: ['prompt', 'prompt:navrh', 'ready-to-ship'] });
    assert.equal(code, 0);
    assert.match(out, /prompt:bezi/);
    assert.match(out, /needs-human/);
    assert.doesNotMatch(out, /- prompt:navrh/);
    assert.deepEqual(fake.calls.filter((c) => c.method !== 'GET'), []);
  });
  test('s --apply založí jen chybějící štítky', async () => {
    const all = requiredLabels(cfg);
    const { code, fake } = await run(['labels', '--apply'], { labels: all.filter((l) => l !== 'needs-human') });
    assert.equal(code, 0);
    const posts = fake.calls.filter((c) => c.method === 'POST');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].body.name, 'needs-human');
  });
  test('všechny štítky existují → nic', async () => {
    const { out, fake } = await run(['labels', '--apply'], { labels: requiredLabels(cfg) });
    assert.match(out, /existují/);
    assert.equal(fake.calls.filter((c) => c.method === 'POST').length, 0);
  });
});

test('parseArgs: přepínače a chyby', () => {
  assert.deepEqual({ ...parseArgs(['list', '--json']) }.json, true);
  assert.equal(parseArgs(['stats', '--since', '2026-10-01']).since, '2026-10-01');
  assert.throws(() => parseArgs(['list', '--zzz']), /neznámý/);
  assert.throws(() => parseArgs(['stats', '--since']), /hodnotu/);
  assert.throws(() => parseArgs(['check', '1', '--now', 'nesmysl']), /ISO/);
});
