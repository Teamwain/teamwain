// Parity port of upstream prompt-queue.test.mjs (pure parts): parseMeta / validateIssue / runnable / ordering. Names of the upstream tests are kept.
// Project identity comes from the sample project (core/fixtures/project); the CLI part of the upstream file is listed in docs/parity-skip/queue.json.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { inNightWindow, modelFromBody, parseMeta, priorityClass, runnable, sortQueue, validateIssue, validateMeta, validateWorkQueue } from '#core/queue/prompt-issue.mjs';
import { body, cfg, day } from './parity-helpers.mjs';

const docP = (p) => `docs/${p}`;
const issue = (over = {}) => ({ number: 100, state: 'open', labels: ['prompt', 'prompt:pripraveno'], body: body(), ...over });

describe('deploy/work-queue.json', () => {
  test('validuje; limity a štítky odpovídají zadání', () => {
    assert.doesNotThrow(() => validateWorkQueue(cfg));
    assert.equal(cfg.limits.maxParallelSessions, 3);
    assert.equal(cfg.limits.opravarMaxRunsPerIssue, 4);
    assert.deepEqual(cfg.limits.night, { start: '22:00', lastStart: '05:00', maxIssues: 3, models: ['sonnet'], risks: ['A'] });
    assert.equal(cfg.labels.state.bezi, 'prompt:bezi');
    assert.equal(cfg.startPhrase, 'Execute issue #{n} in acme/demo');
    assert.deepEqual(cfg.priorityOrder.order, ['oprava-produkce', 'deadline', 'c8', 'ostatni']);
  });
  test('neplatná konfigurace se odmítne', () => {
    assert.throws(() => validateWorkQueue({}), /schemaVersion/);
    assert.throws(() => validateWorkQueue({ ...cfg, startPhrase: 'bez čísla' }), /startPhrase/);
    assert.throws(() => validateWorkQueue({ ...cfg, limits: { ...cfg.limits, night: undefined } }), /night/);
    const withMatch = (match) => ({ ...cfg, priorityOrder: { ...cfg.priorityOrder, match } });
    assert.throws(() => validateWorkQueue(withMatch({ c8: cfg.priorityOrder.match.c8 })), /releaseTrainLabel/);
    assert.throws(() => validateWorkQueue(withMatch({ ...cfg.priorityOrder.match, c8: { labelPattern: '(' } })), /regulární výraz/);
  });
});

describe('parseMeta / validateIssue', () => {
  test('platné issue (i skutečný tvar z issue #536)', () => {
    assert.deepEqual(validateIssue(body(), cfg), []);
    const { meta, errors } = parseMeta(body(), cfg);
    assert.deepEqual(errors, []);
    assert.equal(meta.priority, 1);
    assert.equal(meta.budget, 90);
    assert.deepEqual(meta.touches, ['scripts/ops/a.mjs', 'scripts/ops/lib/']);
    assert.deepEqual(meta.depends, []);
  });
  test('chybí hlavička', () => {
    const errs = validateIssue(body().replace(/<!--[\s\S]*?-->/, ''), cfg);
    assert.ok(errs.some((e) => /hlavička/.test(e)));
    assert.ok(parseMeta('jen text', cfg).errors.length > 0);
  });
  test('první komentář musí být prompt-meta; špatná verze; neukončený komentář', () => {
    assert.ok(parseMeta('<!-- jiný komentář -->\n' + body(), cfg).errors.some((e) => /prompt-meta/.test(e)));
    assert.ok(parseMeta(body().replace('prompt-meta v1', 'prompt-meta v2'), cfg).errors.some((e) => /verze/.test(e)));
    assert.ok(parseMeta('<!-- prompt-meta v1\nlabel: P2', cfg).errors.some((e) => /ukončená/.test(e)));
  });
  test('neznámý model (i s velikostí písmen: Sonnet je v pořádku)', () => {
    assert.ok(validateIssue(body({ meta: { model: 'gpt4' }, model: 'gpt4' }), cfg).some((e) => /model „gpt4“/.test(e)));
    assert.deepEqual(validateIssue(body({ meta: { model: 'Sonnet' } }), cfg), []);
  });
  test('priority: 4, risk: C, window, deadline, budget mimo rozsah', () => {
    assert.ok(validateIssue(body({ meta: { priority: '4' } }), cfg).some((e) => /priority/.test(e)));
    assert.ok(validateIssue(body({ meta: { risk: 'C' } }), cfg).some((e) => /risk/.test(e)));
    assert.ok(validateIssue(body({ meta: { window: 'night' } }), cfg).some((e) => /window/.test(e)));
    assert.ok(validateIssue(body({ meta: { deadline: '2026-02-30' } }), cfg).some((e) => /deadline/.test(e)));
    assert.deepEqual(validateIssue(body({ meta: { deadline: '2026-10-30' } }), cfg), []);
    for (const b of ['0', '91', '1.5', 'x']) assert.ok(validateIssue(body({ meta: { budget: b } }), cfg).some((e) => /budget/.test(e)), b);
  });
  test('chybí povinné pole a neznámé pole', () => {
    assert.ok(validateIssue(body({ meta: { touches: undefined } }), cfg).some((e) => /touches/.test(e)));
    assert.ok(validateIssue(body({ meta: { barva: 'modrá' } }), cfg).some((e) => /neznámé pole/.test(e)));
  });
  test('chybí sekce „Kritéria přijetí“; „## KROK 0 — stav“ vyhovuje „## KROK 0“', () => {
    const errs = validateIssue(body({ omit: ['## Kritéria přijetí'] }), cfg);
    assert.ok(errs.some((e) => /Kritéria přijetí/.test(e)));
    assert.equal(errs.length, 1);
    assert.equal(validateIssue(body().replace('## KROK 0 — stav', '## KROK 01'), cfg).some((e) => /KROK 0/.test(e)), true, 'KROK 01 není KROK 0');
  });
  test('nadpis uvnitř bloku ``` se nepočítá', () => {
    const b = body({ omit: ['## STOP'] }) + '\n```\n## STOP\n```\n';
    assert.ok(validateIssue(b, cfg).some((e) => /STOP/.test(e)));
  });
  test('touches s .., absolutní a zpětné lomítko', () => {
    for (const t of ['../x.mjs', '/etc/passwd', 'scripts\\ops', 'a/../b']) assert.ok(validateIssue(body({ meta: { touches: t } }), cfg).some((e) => /touches/.test(e)), t);
  });
  test('neshoda modelu v hlavičce a v MODEL:; chybí řádek MODEL:', () => {
    assert.ok(validateIssue(body({ model: 'Opus (těžké)' }), cfg).some((e) => /nesouhlasí/.test(e)));
    assert.ok(validateIssue(body().replace(/^MODEL:.*\n/m, ''), cfg).some((e) => /MODEL:/.test(e)));
    assert.equal(modelFromBody(body(), cfg), 'sonnet');
  });
  test('MODEL: bez mezery, tučně, s verzí', () => {
    const withLine = (line) => body().replace(/^MODEL:.*$/m, line);
    assert.equal(modelFromBody(withLine('MODEL:Sonnet'), cfg), 'sonnet');
    assert.equal(modelFromBody(withLine('**MODEL: Haiku 5.5**'), cfg), 'haiku');
    assert.equal(modelFromBody(withLine('**MODEL:** Opus 5.5 (těžké)'), cfg), 'opus');
    assert.equal(modelFromBody(withLine('MODEL: Sonnet 5.5 · ~30 min'), cfg), 'sonnet');
    assert.deepEqual(validateIssue(withLine('**MODEL: Sonnet 5.5**'), cfg), []);
    assert.ok(validateIssue(withLine('**MODEL: Haiku 5.5**'), cfg).some((e) => /nesouhlasí/.test(e)), 'neshoda s hlavičkou se pořád hlásí');
    assert.equal(modelFromBody(withLine('MODELÁŘ: Sonnet'), cfg), null);
  });
  test('CRLF = LF', () => {
    assert.deepEqual(validateIssue(body({ nl: '\r\n' }), cfg), []);
    assert.deepEqual(parseMeta(body({ nl: '\r\n' }), cfg), parseMeta(body(), cfg));
  });
  test('závislost musí být číslo issue', () => {
    assert.deepEqual(validateIssue(body({ meta: { depends: '#12, 13' } }), cfg), []);
    assert.ok(validateIssue(body({ meta: { depends: 'abc' } }), cfg).some((e) => /depends/.test(e)));
  });
});

describe('model: opus vyžaduje modelReason', () => {
  const opus = (extra = {}) => body({ meta: { model: 'opus', ...extra }, model: 'Opus (těžké)' });
  test('opus bez důvodu = chyba', () => {
    assert.ok(validateIssue(opus(), cfg).some((e) => /modelReason/.test(e)));
    assert.ok(validateMeta({ ...parseMeta(opus(), cfg).meta }, cfg).some((e) => /modelReason/.test(e)));
  });
  test('opus s důvodem = OK; prázdný důvod = chyba; sonnet důvod nepotřebuje', () => {
    assert.deepEqual(validateIssue(opus({ modelReason: 'Architektonické rozhodnutí napříč moduly.' }), cfg), []);
    assert.ok(validateIssue(opus({ modelReason: '   ' }), cfg).some((e) => /modelReason/.test(e)));
    assert.deepEqual(validateIssue(body(), cfg), []);
  });
});

describe('runnable', () => {
  const ok = (over, ctx) => runnable(issue(over), ctx, cfg);
  test('vše splněno → ok', () => {
    assert.deepEqual(ok(), { ok: true, reasons: [] });
  });
  test('otevřená závislost; splněná závislost', () => {
    const dep = { body: body({ meta: { depends: '#7, 8' } }) };
    const r = ok(dep, { closedOrMerged: new Set([7]) });
    assert.equal(r.ok, false);
    assert.ok(r.reasons.some((x) => /#8 není sloučená/.test(x)));
    assert.equal(ok(dep, { closedOrMerged: new Set([7, 8]) }).ok, true);
  });
  test('štítek prompt:bezi, prompt:blokovano, chybí prompt:pripraveno / prompt', () => {
    assert.ok(ok({ labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'] }).reasons.some((x) => /prompt:bezi/.test(x)));
    assert.ok(ok({ labels: ['prompt', 'prompt:pripraveno', 'prompt:blokovano'] }).reasons.some((x) => /prompt:blokovano/.test(x)));
    assert.ok(ok({ labels: ['prompt', 'prompt:navrh'] }).reasons.some((x) => /prompt:pripraveno/.test(x)));
    assert.ok(ok({ labels: ['prompt:pripraveno'] }).reasons.some((x) => /štítek prompt$/.test(x)));
    assert.equal(ok({ state: 'closed' }).ok, false);
  });
  test('překryv touches s běžícím issue (soubor i nadřazená složka)', () => {
    const r1 = ok({}, { running: [{ number: 55, touches: ['scripts/ops/a.mjs'] }] });
    assert.equal(r1.ok, false);
    assert.ok(r1.reasons.some((x) => /překryv touches s běžícím #55/.test(x)));
    const r2 = ok({}, { running: [{ number: 56, touches: ['scripts/ops'] }] });
    assert.ok(r2.reasons.some((x) => /běžícím #56/.test(x)), 'nadřazená složka');
    assert.equal(ok({}, { running: [{ number: 57, touches: ['site/'] }] }).ok, true, 'jiná složka nekoliduje');
  });
  test('sdílená cesta (shared) se do kolize nepočítá', () => {
    const rec = docP('platform/zapojeni/Z-X.md');
    const mine = { body: body({ meta: { touches: `${rec}, a/x.mjs`, shared: rec } }) };
    assert.equal(ok(mine, { running: [{ number: 58, touches: [rec, 'b/y.mjs'] }] }).ok, true);
  });
  test('issue bez touches = nespustitelné (fail closed); běžící bez touches taky', () => {
    const r = ok({ body: body({ meta: { touches: '' } }) });
    assert.equal(r.ok, false);
    assert.ok(r.reasons.some((x) => /touches je prázdné/.test(x)));
    assert.equal(ok({}, { running: [{ number: 59, touches: [] }] }).ok, false);
  });
  test('neplatná hlavička = nespustitelné', () => {
    assert.equal(ok({ body: 'bez hlavičky' }).ok, false);
  });
  test('strop paralelních session', () => {
    const running = [1, 2, 3].map((n) => ({ number: n, touches: [`x${n}/`] }));
    assert.ok(ok({}, { running }).reasons.some((x) => /maxParallelSessions/.test(x)));
  });
  test('noc: issue B, opus, po 05:00, uvnitř směny', () => {
    const night = day('2026-10-16T00:30:00+02:00'); // 00:30 v Praze
    const base = { night: true, now: night };
    assert.equal(ok({}, base).ok, true);
    assert.ok(ok({ body: body({ meta: { risk: 'B' } }) }, base).reasons.some((x) => /riziko A/.test(x)));
    assert.ok(ok({ body: body({ meta: { model: 'opus', modelReason: 'Těžké.' }, model: 'Opus' }) }, base).reasons.some((x) => /model sonnet/.test(x)));
    assert.ok(ok({}, { night: true, now: day('2026-10-16T05:30:00+02:00') }).reasons.some((x) => /po 05:00 nic nového/.test(x)));
    assert.ok(ok({}, { night: true, now: day('2026-10-16T12:00:00+02:00') }).reasons.some((x) => /mimo noční směnu/.test(x)));
    assert.equal(ok({}, { night: true, now: day('2026-10-15T22:00:00+02:00') }).ok, true);
    assert.equal(ok({}, { night: true, now: day('2026-10-16T05:00:00+02:00') }).ok, true);
    assert.ok(ok({}, { ...base, nightStarted: 3 }).reasons.some((x) => /noční strop/.test(x)));
    assert.ok(ok({}, { night: true, now: 'nesmysl' }).reasons.some((x) => /mimo noční směnu/.test(x)), 'neplatný čas = fail closed');
  });
  test('ve dne se noční pravidla neuplatní; B + opus s důvodem je ve dne v pořádku', () => {
    const b = body({ meta: { risk: 'B', model: 'opus', modelReason: 'Těžké.' }, model: 'Opus' });
    assert.equal(ok({ body: b }, { night: false, now: day('2026-10-16T12:00:00+02:00') }).ok, true);
  });
  test('časové pásmo: UTC čas se převede na Prahu (letní čas)', () => {
    assert.equal(inNightWindow(day('2026-10-15T20:30:00Z'), cfg), true); // 22:30 v Praze
    assert.equal(inNightWindow(day('2026-10-15T19:30:00Z'), cfg), false); // 21:30 v Praze
  });
  test('okno bez přechodu přes půlnoc (start < lastStart)', () => {
    const daytime = { ...cfg, limits: { ...cfg.limits, night: { ...cfg.limits.night, start: '08:00', lastStart: '17:00' } } };
    assert.equal(inNightWindow(day('2026-10-15T12:00:00+02:00'), daytime), true);
    assert.equal(inNightWindow(day('2026-10-15T08:00:00+02:00'), daytime), true);
    assert.equal(inNightWindow(day('2026-10-15T17:00:00+02:00'), daytime), true);
    assert.equal(inNightWindow(day('2026-10-15T07:59:00+02:00'), daytime), false);
    assert.equal(inNightWindow(day('2026-10-15T17:01:00+02:00'), daytime), false);
    assert.equal(inNightWindow(day('2026-10-15T23:00:00+02:00'), daytime), false, 'bez opravy by 23:00 prošlo (|| místo &&)');
  });
});

describe('řazení fronty', () => {
  const item = (number, meta, labels = []) => ({ number, meta: { priority: 2, label: 'P9', ...meta }, labels });
  test('oprava produkce → deadline → C8 → ostatní; uvnitř podle čísla', () => {
    const sorted = sortQueue([
      item(9, {}), item(3, { label: 'C8-R2' }), item(5, { deadline: '2026-10-20' }), item(4, {}, ['hotfix']), item(2, {}), item(6, { deadline: '2026-10-18' }),
    ], cfg).map((x) => x.number);
    assert.deepEqual(sorted, [4, 6, 5, 3, 2, 9]);
  });
  test('uvnitř třídy rozhoduje priorita 1–3, pak číslo', () => {
    assert.deepEqual(sortQueue([item(7, { priority: 3 }), item(8, { priority: 1 }), item(6, { priority: 3 })], cfg).map((x) => x.number), [8, 6, 7]);
  });
  test('priorityClass', () => {
    assert.equal(priorityClass({ label: 'c8-r3' }, cfg), 'c8');
    assert.equal(priorityClass({ label: 'X', deadline: '2026-10-20' }, cfg), 'deadline');
    assert.equal(priorityClass({ label: 'P2' }, cfg), 'ostatni');
  });
  test('C8 = prefix s hranicí: C8, C8-rez1 ano, C80 ne', () => {
    for (const l of ['C8', 'C8-rez1', 'c8-r3', 'C8 rez']) assert.equal(priorityClass({ label: l }, cfg), 'c8', l);
    for (const l of ['C80', 'C8x', 'C81-a', 'XC8', '']) assert.equal(priorityClass({ label: l }, cfg), 'ostatni', l);
  });
  test('oprava produkce = štítek z release-train.json (labels.hotfix), ne prefix labelu', () => {
    const hotfix = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy', 'release-train.json'), 'utf8')).labels.hotfix;
    assert.equal(hotfix, 'hotfix');
    assert.equal(priorityClass({ label: 'P2' }, cfg, [hotfix]), 'oprava-produkce');
    assert.equal(priorityClass({ label: 'P2', deadline: '2026-10-20' }, cfg, ['prompt', hotfix]), 'oprava-produkce');
    for (const l of ['P0', 'P0-FIX', 'P05', 'HOTFIX']) assert.equal(priorityClass({ label: l }, cfg, ['prompt']), 'ostatni', `${l} bez štítku není oprava produkce`);
    assert.equal(priorityClass({ label: 'P2' }, cfg, [hotfix], { hotfix: 'jiny-stitek' }), 'ostatni', 'čte se z předané konfigurace');
    assert.equal(priorityClass({ label: 'P2' }, cfg, ['jiny-stitek'], { hotfix: 'jiny-stitek' }), 'oprava-produkce');
  });
});
