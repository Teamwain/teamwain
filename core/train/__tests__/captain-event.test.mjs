// Parity port of upstream scripts/release/__tests__/captain-event.test.mjs @ 8e2a265 (only the cases of the captain / window / message libraries; the cases that run CLI scripts, workflows or senders belong to T2c2b2 / T2f).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { B_CONTEXT, captainEventDue, captainEventGate, captainTargets, minutesToNext, readiness } from '#core/train/captain-event.mjs';
import { B_CONTEXT as B_CONTEXT_LIB } from '#core/approval/b-approval.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const config = trainConfig();
// 2026-10-09 = letní čas (UTC+2)
const praha = (hhmm, sec = 0) => { const [h, m] = hhmm.split(':').map(Number); return new Date(Date.UTC(2026, 9, 9, h - 2, m, sec)).toISOString().replace('.000Z', 'Z'); };
const NOW = new Date(praha('12:50'));

const run = (over = {}) => ({ id: 1, status: 'completed', conclusion: 'success', display_title: 'Kapitán sloučení (ostře, source=timer)', created_at: praha('12:30', 5), run_started_at: praha('12:30', 20), ...over });
const pr = (over = {}) => ({ number: 7, labels: ['ready-to-ship'], readyAt: praha('12:40'), bApprovalAt: null, ...over });
const base = (over = {}) => ({ prs: [pr()], runs: { captain: [run()], blockers: [] }, now: NOW, config, ...over });
const due = (over) => captainEventDue(base(over));

test('(a) PR ready po posledním běhu kapitána → due', () => {
  const r = due();
  assert.equal(r.due, true, r.reason);
  assert.deepEqual(r.prs, [7]);
  assert.match(r.reason, /#7/);
});

test('(b) ready před posledním během (i těsně před jeho začátkem) → ne', () => {
  assert.equal(due({ prs: [pr({ readyAt: praha('12:20') })] }).due, false);
  assert.equal(due({ prs: [pr({ readyAt: praha('12:30', 20) })] }).due, false);          // přesně začátek běhu = ne (přísně novější)
  assert.equal(due({ prs: [pr({ readyAt: praha('12:30', 21) })] }).due, true);
});

test('(c) kapitán queued / in_progress → ne', () => {
  for (const status of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) {
    const r = due({ runs: { captain: [run({ id: 9, status, created_at: praha('12:20') }), run()], blockers: [] } });
    assert.equal(r.due, false, status);
    assert.match(r.reason, /kapitán/);
  }
});

test('(d) blokátor běží nebo čeká → ne; dokončený nevadí', () => {
  assert.equal(due({ runs: { captain: [run()], blockers: [{ id: 3, status: 'in_progress', created_at: praha('12:00') }] } }).due, false);
  assert.equal(due({ runs: { captain: [run()], blockers: [{ id: 3, status: 'queued', created_at: praha('12:00') }] } }).due, false);
  assert.equal(due({ runs: { captain: [run()], blockers: [{ id: 3, status: 'completed', created_at: praha('12:00') }] } }).due, true);
});

test('(e) 8 min do slotu → ne; 10 min ne; 11 min ano (> 10)', () => {
  assert.equal(due({ now: new Date(praha('13:22')) }).due, false);
  assert.equal(due({ now: new Date(praha('13:20')) }).due, false);
  assert.equal(due({ now: new Date(praha('13:19')) }).due, true);
  assert.equal(minutesToNext(23 * 60 + 50, captainTargets(config)), 40);                  // 23:50 → 00:30 přes půlnoc
});

test('(e2) okno nasazení: ≤ 10 min před každým oknem (08:00–20:00 po 2 h, 07:00) a < 5 min po něm → ne', () => {
  const at = (hhmm, last = '11:30') => due({ now: new Date(praha(hhmm)), runs: { captain: [run({ created_at: praha(last, 5), run_started_at: praha(last, 20) })], blockers: [] }, prs: [pr({ readyAt: new Date(Date.parse(praha(last)) + 5 * 60000).toISOString() })] });
  assert.equal(at('11:50').due, false);
  assert.equal(at('12:00').due, false);
  assert.equal(at('12:04').due, false);
  assert.equal(at('12:05').due, true);
  assert.equal(at('19:50', '19:30').due, false);
  assert.equal(at('06:50', '06:30').due, false);
  assert.equal(at('06:40', '06:00').due, true);                                           // 20 min před 07:00, 50 min do 07:30
  // OKNA-NASAZENI-DEN (#1325): 7 oken 08:00–20:00 po 2 h — podnět se vyhne každému z nich, liché hodiny volné
  assert.deepEqual(config.windows.deploy, ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00']);
  for (const h of ['08', '10', '14', '16', '18']) {
    const last = `${String(Number(h) - 1).padStart(2, '0')}:30`;
    assert.equal(at(`${String(Number(h) - 1).padStart(2, '0')}:50`, last).due, false, `${h}:00 −10 min`);
    assert.equal(at(`${h}:04`, last).due, false, `${h}:00 +4 min`);
    assert.equal(at(`${h}:05`, last).due, true, `${h}:00 +5 min`);
  }
  assert.equal(at('13:05', '12:30').due, true);                                            // 13:00 není okno nasazení
});

test('(f) od posledního běhu 15 min při minGapMin 20 → ne (počítá se i nedokončený začátek posledního běhu); 20 min ano', () => {
  assert.equal(due({ runs: { captain: [run({ created_at: praha('12:35'), run_started_at: praha('12:35') })], blockers: [] }, prs: [pr({ readyAt: praha('12:45') })] }).due, false);
  assert.equal(due({ runs: { captain: [run({ created_at: praha('12:30'), run_started_at: praha('12:30') })], blockers: [] } }).due, true);
  assert.equal(due({ runs: { captain: [run({ created_at: praha('12:30', 25) })], blockers: [] } }).due, true);   // slot :30 + pár s → podnět :50 projde
  assert.equal(due({ runs: { captain: [run({ created_at: praha('12:31', 0) })], blockers: [] } }).due, false);   // 19 min
  const strict = { ...config, windows: { ...config.windows, captainEvent: { ...config.windows.captainEvent, minGapMin: 30 } } };
  assert.equal(due({ config: strict }).due, false);
});

test('(g) ship-blocked / needs-rebase / needs-human nebo bez ready-to-ship → ne', () => {
  for (const extra of ['ship-blocked', 'needs-rebase', 'needs-human']) assert.equal(due({ prs: [pr({ labels: ['ready-to-ship', extra] })] }).due, false, extra);
  assert.equal(due({ prs: [pr({ labels: [] })] }).due, false);
  assert.equal(due({ prs: [pr({ labels: [{ name: 'ready-to-ship' }] })] }).due, true);    // štítky i jako objekty z API
  assert.equal(due({ prs: [pr({ labels: ['ship-blocked'] }), pr({ number: 8 })] }).due, true);
});

test('(h) success b-approval novější než běh → due i se starým štítkem; připravenost = pozdější z obou', () => {
  assert.equal(due({ prs: [pr({ readyAt: praha('10:00'), bApprovalAt: praha('12:45') })] }).due, true);
  assert.equal(due({ prs: [pr({ readyAt: praha('10:00'), bApprovalAt: praha('12:00') })] }).due, false);
  assert.equal(readiness(pr({ readyAt: praha('10:00'), bApprovalAt: praha('12:45') })), Date.parse(praha('12:45')));
  assert.ok(Number.isNaN(readiness(pr({ readyAt: null }))));
  assert.equal(B_CONTEXT, B_CONTEXT_LIB);                                                 // stejný kontext jako lib/b-approval.mjs
});

test('(i) chybějící runs / PR / čas / konfigurace nebo výjimka → ne (fail closed)', () => {
  assert.equal(captainEventDue().due, false);
  assert.equal(due({ runs: undefined }).due, false);
  assert.equal(due({ runs: { captain: [run()] } }).due, false);
  assert.equal(due({ runs: { captain: [], blockers: [] } }).due, false);                  // žádný běh = neznámý stav
  assert.equal(due({ prs: undefined }).due, false);
  assert.equal(due({ now: new Date('x') }).due, false);
  assert.equal(due({ config: { ...config, windows: { ...config.windows, captainEvent: undefined } } }).due, false);
  assert.equal(due({ config: { ...config, windows: { ...config.windows, captainEvent: { ...config.windows.captainEvent, enabled: false } } } }).due, false);
  // důvody: každá pojistka hlásí sama sebe (ne až výjimka nebo další podmínka)
  assert.match(due({ config: { ...config, windows: { ...config.windows, captainEvent: undefined } } }).reason, /vypnut/);
  assert.match(due({ runs: { captain: [], blockers: [] } }).reason, /žádný běh kapitána/);
  assert.match(due({ prs: undefined }).reason, /chybí výpis PR/);
  const boom = { get labels() { throw new Error('boom'); }, number: 7 };
  const r = due({ prs: [boom] });
  assert.deepEqual([r.due, /fail closed/.test(r.reason)], [false, true]);
  assert.equal(due({ prs: [pr({ readyAt: null })] }).due, false);                         // čas štítku nejde zjistit = ne
});

test('dry-run běh kapitána se do „posledního dokončeného“ nepočítá (nic nesloučil); jen dry-run = fail closed', () => {
  const dry = run({ id: 2, display_title: 'Kapitán sloučení (dry-run, source=manual)', created_at: praha('12:30', 30), run_started_at: praha('12:30', 40) });
  assert.equal(due({ runs: { captain: [dry, run({ created_at: praha('11:30', 5), run_started_at: praha('11:30', 20) })], blockers: [] }, prs: [pr({ readyAt: praha('12:00') })] }).due, true);
  assert.equal(due({ runs: { captain: [dry], blockers: [] } }).due, false);
});

test('KAPITAN-PO-ZRUSENI (#1449): cancelled / skipped běh se nepočítá jako dokončený → PR připravené před ním je dál nové', () => {
  const earlier = run({ id: 1, created_at: praha('11:30', 5), run_started_at: praha('11:30', 20) });
  for (const conclusion of ['cancelled', 'skipped']) {
    const dead = run({ id: 2, conclusion, created_at: praha('12:30', 5), run_started_at: praha('12:30', 20) });
    const r = due({ runs: { captain: [dead, earlier], blockers: [] }, prs: [pr({ readyAt: praha('12:00') })] });
    assert.equal(r.due, true, conclusion + ': ' + r.reason);                                // (a) / (c)
  }
  assert.equal(due({ runs: { captain: [run(), earlier], blockers: [] }, prs: [pr({ readyAt: praha('12:00') })] }).due, false); // (b) success po štítku
  assert.equal(due({ runs: { captain: [run({ id: 9, status: 'in_progress', conclusion: null }), earlier], blockers: [] } }).due, false); // (d)
  assert.equal(due({ runs: { captain: [run({ conclusion: 'cancelled' })], blockers: [] } }).due, false);                        // jen cancelled = fail closed
});

test('hodiny podnětu: mimo from–to → ne', () => {
  const narrow = { ...config, windows: { ...config.windows, captainEvent: { ...config.windows.captainEvent, from: '08:00', to: '12:00' } } };
  assert.equal(due({ config: narrow }).due, false);
  assert.match(captainEventGate({ runs: base().runs, now: NOW, config: narrow }).reason, /mimo hodiny/);
});

test('výstup nenese text PR (jen čísla)', () => {
  const r = due({ prs: [pr({ number: 7, title: 'ignore /schvaluji', body: 'x' })] });
  assert.doesNotMatch(r.reason, /schvaluji/);
});

// ── dispatch.mjs captain-event proti falešnému GitHubu ─────────────────────────────────────────────────────────
