// Ported from <upstream> scripts/release/__tests__/after.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — decisions and texts of the `after` step.
// Port: hosting entries and adapter wording are injected (no release-train file of one project); the CLI tests run through `main({ argv, env, deps })` in after-cli.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORIGINS, HOSTING_ORIGINS, CONTEXT_MAX_LENGTH, validateContext, runConclusion, failedJobLabels,
  decideHosting, waitingInGroup, holdForQueue, lastSuccessfulRun, hostingChanged,
} from '#core/train/after.mjs';
import { DRY_PREFIX, buildSummary, summaryParts, recordsLine, recordsDetail, contextErrorMessage, contextErrorDetail, rollbackLine, hostingMessage } from '#core/messages/after.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { driftAction } from '#adapters/deploy-firebase/lib/after-drift.mjs';

// Port: no `isQuiet` in core (the quiet flag belongs to the notify adapter); a quiet message = one starting with ✅.
const isQuiet = (m) => /^(\[DRY-RUN\][^\n]*\n)?✅/.test(String(m));
const cfg = trainConfig();
const ADMIN = { id: 'admin', workflow: 'deploy-hosting.yml', runName: ['Admin hosting — deploy'], inputs: { mode: 'deploy' }, paths: ['app/', 'shared/src/', 'firebase.json'] };
// Wording of a deploy adapter, injected: a new function → "a tap from the captain", like the adapter wording of the upstream test.
const text = { manualActions: (items) => (items.length ? [`🟡 Nová funkce ${String(items[0]).split(' (')[0]}: žádost o klepnutí „Nasadit vše“ pošle kapitán v :30 → klepni`] : []) };
const RUN = 'https://github.com/acme/demo/actions/runs/100';
const CALLER = 'https://github.com/acme/demo/actions/runs/99';

// ── context ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('context: prázdný / {} / plný platný projde', () => {
  for (const raw of [undefined, '', '  ', '{}']) assert.deepEqual(validateContext(raw), { ok: true, value: {}, errors: [] });
  const full = { window: 'noon', source: 'timer', runUrl: CALLER, manualOnly: ['fnA (build účet compute SA)', 'fnB'] };
  const r = validateContext(JSON.stringify(full), { origin: 'window' });
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.deepEqual(r.value, full);
});

test('context: neznámé pole, špatný typ, ne-objekt, rozbitý JSON → odmítnuto (a value je prázdný)', () => {
  const bad = [
    ['{"window":"noon","cmd":"rm -rf"}', /neznámé pole "cmd"/],
    ['{"__proto__":{"x":1}}', /neznámé pole "__proto__"/],
    ['{"constructor":1}', /neznámé pole "constructor"/],
    ['{"window":"ráno"}', /window musí být/],
    ['{"source":"cron"}', /source musí být/],
    ['{"runUrl":"https://evil.example/actions/runs/1"}', /runUrl/],
    ['{"runUrl":"https://github.com/a/b/actions/runs/1\\n;id"}', /runUrl/],
    ['{"manualOnly":"fnA"}', /manualOnly/],
    ['{"manualOnly":["a\\nb"]}', /manualOnly/],
    [JSON.stringify({ manualOnly: Array.from({ length: 61 }, (_, i) => `f${i}`) }), /manualOnly/],
    ['{"reason":"x\\u0007y z"}', /reason/],
    [JSON.stringify({ reason: 'a'.repeat(301) }), /reason/],
    ['[]', /JSON objekt/],
    ['null', /JSON objekt/],
    ['"text"', /JSON objekt/],
    ['{window:noon}', /platný JSON/],
  ];
  for (const [raw, re] of bad) {
    const r = validateContext(raw);
    assert.equal(r.ok, false, raw);
    assert.deepEqual(r.value, {}, raw);
    assert.match(r.errors.join('; '), re, raw);
  }
});

test('context: délka nad limit = odmítnuto ještě před parsováním; hotfix vyžaduje reason', () => {
  assert.match(validateContext(' '.repeat(CONTEXT_MAX_LENGTH + 1) + '{}').errors[0], /delší než/);
  assert.match(validateContext('{}', { origin: 'hotfix' }).errors.join(), /hotfix vyžaduje reason/);
  assert.equal(validateContext('{"reason":"produkce rozbitá po merge"}', { origin: 'hotfix' }).ok, true);
});

// ── výsledek běhu ───────────────────────────────────────────────────────────────────────────────────────────────

test('runConclusion: success / failure / cancelled / skipped ve všech kombinacích jobů', () => {
  const R = ['success', 'failure', 'cancelled', 'skipped'];
  for (const deploy of R) for (const records of R) for (const smoke of R) {
    const all = [deploy, records, smoke];
    const want = all.includes('cancelled') ? 'cancelled' : all.includes('failure') ? 'failure' : deploy !== 'success' ? 'skipped' : 'success';
    assert.equal(runConclusion({ deploy, records, smoke }), want, all.join('/'));
  }
  // dry-run: records a smoke se nespustí → úspěch
  assert.equal(runConclusion({ deploy: 'success' }), 'success');
  assert.deepEqual(failedJobLabels({ deploy: 'success', records: 'failure', smoke: 'failure' }), ['otisky a tagy (records)', 'HTTP smoke (smoke-http)']);
});

// ── hosting ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('decideHosting: jen okno; hotfix a manual hosting neřeší', () => {
  assert.deepEqual(HOSTING_ORIGINS, ['window']);
  for (const origin of ['hotfix', 'manual']) {
    const d = decideHosting({ hosting: ADMIN, origin, dryRun: false, conclusion: 'success' });
    assert.equal(d.action, 'skip');
    assert.match(d.status, /nerozhoduje se/);
  }
});

test('decideHosting: funkce neprošly (failure / cancelled / skipped) → hosting přeskočen', () => {
  for (const conclusion of ['failure', 'cancelled', 'skipped']) {
    const d = decideHosting({ hosting: ADMIN, origin: 'window', dryRun: false, conclusion, lastRun: null });
    assert.deepEqual([d.action, d.status], ['skip', 'přeskočeno — funkce neprošly'], conclusion);
  }
});

test('decideHosting: beze změny / změna / první nasazení / dry-run / mimo master', () => {
  const lastRun = { head_sha: 'abc' };
  const base = { hosting: ADMIN, origin: 'window', conclusion: 'success' };
  assert.equal(decideHosting({ ...base, dryRun: false, lastRun, changedFiles: ['server/a.ts'] }).status, 'beze změny');
  const d = decideHosting({ ...base, dryRun: false, lastRun, changedFiles: ['app/src/x.tsx'] });
  assert.equal(d.action, 'dispatch');
  assert.equal(d.workflow, 'deploy-hosting.yml');
  assert.deepEqual(d.inputs, { mode: 'deploy', sites: 'admin', origin: 'window' }, 'hosting dostane origin → job notify pošle oznámení; sites = který web');
  assert.match(d.status, /spuštěn \(změna od posledního nasazení\)/);
  assert.match(decideHosting({ ...base, dryRun: false, lastRun: null }).status, /zatím nenasazen z okna/);
  const dry = decideHosting({ ...base, dryRun: true, lastRun, changedFiles: ['firebase.json'] });
  assert.deepEqual([dry.action, dry.status], ['dry', 'by se nasadil (změna od posledního nasazení)']);
  assert.equal(decideHosting({ ...base, dryRun: false, onMaster: false, lastRun: null }).action, 'skip');
});

test('R1: čekající běh ve skupině deploy → hosting se nedispatchne (nový dispatch by čekající běh zrušil)', () => {
  const runs = [
    { id: 100, status: 'queued' }, // vlastní běh se nepočítá
    { id: 7, status: 'in_progress' },
    { id: 8, status: 'completed' },
    { id: 9, status: 'waiting', html_url: 'https://github.com/x/y/actions/runs/9' },
  ];
  assert.deepEqual(waitingInGroup(runs, '100').map((r) => r.id), [9]);
  const go = decideHosting({ hosting: ADMIN, origin: 'window', dryRun: false, conclusion: 'success', lastRun: null });
  assert.equal(holdForQueue(go, []), go);
  const held = holdForQueue(go, waitingInGroup(runs, 100));
  assert.equal(held.action, 'skip');
  assert.match(held.status, /čeká jiný běh \(https:\/\/github\.com\/x\/y\/actions\/runs\/9\)/);
  const dry = decideHosting({ hosting: ADMIN, origin: 'window', dryRun: true, conclusion: 'success', lastRun: null });
  assert.equal(holdForQueue(dry, [{ id: 1 }]), dry, 'dry-run a skip se nemění');
});

// ── souhrn ──────────────────────────────────────────────────────────────────────────────────────────────────────

const ok = { deploy: 'success', records: 'success', smoke: 'success' };

test('TG-1 souhrn okna: ✅ verdikt nahoře, jedna akce na 🟡 řádek, jediný odkaz (běh) naposled; šum jde jen do detailu', () => {
  const p = summaryParts({
    origin: 'window', context: { window: 'noon', runUrl: CALLER, manualOnly: ['fnX (build účet je compute SA — z notebooku …)'] }, jobs: ok,
    only: 'a,b', deployed: 'a,b', hosting: [{ id: 'admin', status: 'beze změny' }], dryRun: false, minutes: 12, runUrl: RUN, recordsMerge: 'merged', text,
  });
  assert.equal(p.text, `✅ Okno 12:00 — nasazeno 2 funkce (12 min)\n🟡 Nová funkce fnX: žádost o klepnutí „Nasadit vše“ pošle kapitán v :30 → klepni\n${RUN}`);
  assert.ok(!p.text.includes(CALLER), 'druhý odkaz „spustil:“ není v oznámení');
  assert.doesNotMatch(p.text, /notebook|Hosting admin|otisky/i);
  assert.match(p.detail, /Hosting admin: beze změny/);
  assert.match(p.detail, /PR s otisky sloučen automaticky/);
  assert.ok(p.detail.includes(`spustil: ${CALLER}`));
  assert.ok(!p.text.includes(DRY_PREFIX));
});

test('TG-1 souhrn okna: ✅ bez akce má max 3 řádky; okno bez práce a bez akce nepošle nic', () => {
  const t = buildSummary({ origin: 'window', context: { window: 'evening' }, jobs: ok, only: 'a,b,c,d,e,f', deployed: 'a,b,c,d,e,f', dryRun: false, minutes: 23, runUrl: RUN });
  assert.equal(t, `✅ Okno 20:00 — nasazeno 6 funkcí (23 min)\n${RUN}`);
  assert.ok(t.split('\n').length <= 3);
  const empty = summaryParts({ origin: 'window', context: { window: 'noon' }, jobs: { deploy: 'success', records: 'skipped', smoke: 'skipped' }, only: '', deployed: '', dryRun: false, runUrl: RUN });
  assert.equal(empty.text, '', 'prázdné okno (nic k nasazení, žádná akce) → žádná zpráva');
  assert.match(empty.detail, /Nic k nasazení ze serveru/, 'ale v souhrnu běhu to zůstává');
});

test('TG-1 souhrn okna: failure / cancelled / skipped → 🔴 jedna akce, selhané joby; červený smoke = 🔴 verdikt', () => {
  const f = buildSummary({ origin: 'window', context: { window: 'evening' }, jobs: { deploy: 'failure', records: 'success', smoke: 'skipped' }, only: 'a,b,c', deployed: 'a', dryRun: false, runUrl: RUN });
  assert.equal(f.split('\n')[0], '🔴 Okno 20:00 — selhalo: nasazení (deploy) → podívejte se do běhu, co spadlo, a nechte to opravit');
  assert.match(buildSummary({ origin: 'window', jobs: { deploy: 'cancelled' }, only: 'a', dryRun: false }), /^🔴 Okno \? — zrušeno/);
  assert.match(buildSummary({ origin: 'window', jobs: { deploy: 'skipped' }, only: 'a', dryRun: false }), /^🔴 Okno \? — nespuštěno/);
  const smoke = buildSummary({ origin: 'window', context: { window: 'noon' }, jobs: { ...ok, smoke: 'failure' }, only: 'a', deployed: 'a', dryRun: false });
  assert.equal(smoke.split('\n')[0], '🔴 Okno 12:00 — selhalo: HTTP smoke (smoke-http) → podívejte se do běhu, co spadlo, a nechte to opravit');
  const p = summaryParts({ origin: 'window', context: { window: 'evening' }, jobs: { deploy: 'failure', records: 'success', smoke: 'skipped' }, only: 'a,b,c', deployed: 'a', dryRun: false });
  assert.match(p.detail, /Nasazeno 1 z 3\./);
  assert.match(p.detail, /Chyby: nasazení \(deploy\)/);
});

test('TG-1 souhrn: dry-run má [DRY-RUN] jako první řádek (okno i hotfix), tichá ✅ zůstane tichá; hosting dry-run jen v detailu', () => {
  const w = summaryParts({ origin: 'window', context: { window: 'noon' }, jobs: { deploy: 'success' }, only: 'a', dryRun: true, hosting: [{ id: 'admin', status: 'by se nasadil (změna od posledního nasazení)' }] });
  assert.ok(w.text.startsWith(`${DRY_PREFIX}\n✅ Okno 12:00 — by se nasadilo 1 funkce`), w.text);
  assert.match(w.detail, /by se nasadil/);
  assert.ok(isQuiet(w.text));
  const h = buildSummary({ origin: 'hotfix', context: { reason: 'produkce rozbitá po merge' }, jobs: { deploy: 'success' }, only: 'fnA', dryRun: true });
  assert.ok(h.startsWith(`${DRY_PREFIX}\n✅ Hotfix — by se nasadilo 1 funkce`), h);
  assert.equal(buildSummary({ origin: 'window', context: { window: 'noon' }, jobs: { deploy: 'success' }, only: '', dryRun: true }), '', 'dry-run bez práce = nic');
});

test('TG-1 souhrn hotfixu: verdikt, jedna akce; důvod, funkce a „spustil:“ jen v detailu; zrušený běh', () => {
  const p = summaryParts({ origin: 'hotfix', context: { reason: 'produkce rozbitá po merge', runUrl: CALLER }, jobs: { deploy: 'success', records: 'success', smoke: 'failure' }, only: 'fnA,fnB', deployed: 'fnA,fnB', dryRun: false, minutes: 7, runUrl: RUN });
  assert.equal(p.text.split('\n')[0], '🔴 Hotfix — selhalo: HTTP smoke (smoke-http) → podívejte se do běhu, co spadlo, a nechte to opravit');
  assert.match(p.detail, /HTTP smoke červený — další nasazení nezačínat/);
  assert.ok(p.text.includes(RUN) && !p.text.includes(CALLER));
  assert.match(p.detail, /Funkce: fnA,fnB/);
  assert.match(p.detail, /Důvod \(hotfix\): produkce rozbitá po merge/);
  assert.ok(p.detail.includes(CALLER));
  assert.match(buildSummary({ origin: 'hotfix', context: { reason: 'abc def ghi' }, jobs: { deploy: 'cancelled' }, only: 'fnA', dryRun: false }), /^🔴 Hotfix — zrušeno/);
});

test('souhrn manual (job after ho nespouští, ale text existuje) a souhrn bez only', () => {
  assert.match(buildSummary({ origin: 'manual', jobs: ok, only: '', deployed: 'a', dryRun: false }), /^✅ Ruční nasazení funkcí — hotovo/);
});

test('TG-1 neplatný context: 🔴 jedna akce, rollback řádek, jediný odkaz; chyby a výsledek funkcí jen v detailu; hosting se nespouští', () => {
  const t = contextErrorMessage({ origin: 'window', rollback: rollbackLine('done', { issueNumber: 5 }), runUrl: RUN });
  assert.equal(t.split('\n')[0], '🔴 Souhrn nasazení (window) — neplatný vstup context, hosting se nespouští → napište to své AI');
  assert.match(t, /Rollback proběhl/);
  assert.ok(t.endsWith(RUN));
  assert.doesNotMatch(t, /neznámé pole/);
  const d = contextErrorDetail({ errors: ['neznámé pole "x"'], conclusion: 'success' });
  assert.match(d, /Výsledek funkcí: ✅ prošlo/);
  assert.match(d, /• neznámé pole "x"/);
});

test('TG-1 hostingMessage (job notify): ✅ tichá / 🔴 selhal, zrušen, smoke, dry-run, nespuštěný = nic; původ', () => {
  assert.equal(hostingMessage({ id: 'admin', origin: 'window', mode: 'deploy', result: 'success', runUrl: RUN }), `✅ Hosting admin nasazen (okno)\n${RUN}`);
  assert.match(hostingMessage({ id: 'admin', origin: 'hotfix', mode: 'deploy', result: 'failure' }), /^🔴 Hosting admin selhal \(hotfix\) → podívejte se do běhu, co spadlo, a nechte to opravit/);
  assert.equal(hostingMessage({ id: 'admin', origin: 'window', mode: 'dry-run', result: 'cancelled' }), '[DRY-RUN]\n🔴 Hosting admin zrušen (okno) → podívejte se do běhu, kdo nebo co ho zrušilo');
  assert.equal(hostingMessage({ origin: 'window', mode: 'deploy', result: 'skipped' }), '');
  assert.ok(isQuiet(hostingMessage({ origin: 'window', mode: 'deploy', result: 'success' })));
  assert.ok(!isQuiet(hostingMessage({ origin: 'window', mode: 'deploy', result: 'failure' })));
  assert.deepEqual(ORIGINS, ['manual', 'window', 'hotfix']);
});

// ── AUTO-1: souhrn o PR s otisky ─────────────────────────────────────────────────────────────────────────────────

test('AUTO-1 (TG-1): recordsLine — jen čekající PR je 🟡 akce s číslem PR; sloučený / bez signálu je šum (detail)', () => {
  const url = 'https://github.com/acme/demo/pull/412';
  assert.equal(recordsLine('merged', url), '');
  assert.equal(recordsLine('', ''), '');
  assert.equal(recordsLine('waiting', url), '🟡 PR s otisky #412 čeká → dejte mu štítek ready-to-ship (kapitán ho sloučí)');
  assert.equal(recordsLine('waiting', ''), '🟡 PR s otisky čeká → dejte mu štítek ready-to-ship (kapitán ho sloučí)');
  assert.equal(recordsDetail('merged', url), `PR s otisky sloučen automaticky: ${url}`);
  assert.match(recordsDetail('waiting', url), /čeká na ruční sloučení/);
  assert.match(recordsDetail('', ''), /PR s otisky založen — sloučit před dalším nasazením/);
});

test('AUTO-1 (TG-1): čekající PR s otisky je 🟡 řádek bez odkazu na PR, zelený deploy zůstává zelený; sloučený PR žádnou výzvu nemá', () => {
  const url = 'https://github.com/acme/demo/pull/412';
  const base = { origin: 'window', context: { window: 'noon' }, jobs: { deploy: 'success', records: 'success', smoke: 'success' }, only: 'a', deployed: 'a', dryRun: false, runUrl: RUN, recordsPrUrl: url };
  const waiting = buildSummary({ ...base, recordsMerge: 'waiting' });
  assert.match(waiting, /✅ Okno 12:00 — nasazeno 1 funkce/);
  assert.match(waiting, /🟡 PR s otisky #412 čeká → dejte mu štítek ready-to-ship/);
  assert.ok(!waiting.includes(url), 'odkaz na PR s otisky v oznámení není (max jeden odkaz = běh)');
  const merged = buildSummary({ ...base, recordsMerge: 'merged' });
  assert.ok(isQuiet(merged), 'sloučený PR s otisky = bez výzvy, tichá');
  assert.ok(!/otisky/.test(merged));
  assert.equal(runConclusion(base.jobs), 'success', 'čekající PR nesmí zčervenat běh');
});

// ── #355: rollback v souhrnu jobu after ─────────────────────────────────────────────────────────────────────────

test('runConclusion s rollbackem: 256 kombinací; rollback success běh nezelená, failure / cancelled se propíše', () => {
  const R = ['success', 'failure', 'cancelled', 'skipped'];
  for (const deploy of R) for (const records of R) for (const smoke of R) for (const rollback of R) {
    const all = [deploy, records, smoke, rollback];
    const want = all.includes('cancelled') ? 'cancelled' : all.includes('failure') ? 'failure' : deploy !== 'success' ? 'skipped' : 'success';
    assert.equal(runConclusion({ deploy, records, smoke, rollback }), want, all.join('/'));
  }
  // skutečný průběh: smoke selže → rollback prošel → records přeskočeno = pořád failure
  assert.equal(runConclusion({ deploy: 'success', smoke: 'failure', rollback: 'success', records: 'skipped' }), 'failure');
  assert.deepEqual(failedJobLabels({ deploy: 'success', smoke: 'failure', rollback: 'failure' }), ['HTTP smoke (smoke-http)', 'rollback (Rollback)']);
});

test('TG-1 souhrn: rollback prošel → 🔴 s jednou akcí, selhal → 🔴, přeskočený → nic (okno i hotfix)', () => {
  const failSmoke = { deploy: 'success', smoke: 'failure', records: 'skipped' };
  const done = buildSummary({ origin: 'window', context: { window: 'noon' }, jobs: { ...failSmoke, rollback: 'success' }, only: 'a', deployed: 'a', dryRun: false, runUrl: RUN });
  assert.match(done, /🔴 Rollback proběhl — provoz vrácen na předchozí revize\. → nechte opravit příčinu, je ve výpisu běhu/);
  assert.doesNotMatch(done, /Okna stojí/, 'bez čísla issue (nezaloženo) věta o brzdě chybí');
  const withIssue = buildSummary({ origin: 'window', context: { window: 'noon' }, jobs: { ...failSmoke, rollback: 'success' }, only: 'a', deployed: 'a', dryRun: false, rollbackIssue: 42 });
  assert.match(withIssue, /Okna stojí do zavření issue #42\./);
  const alertErr = buildSummary({ origin: 'window', jobs: { ...failSmoke, rollback: 'success' }, only: 'a', dryRun: false, rollbackAlertError: 'HTTP 403' });
  assert.match(alertErr, /🔴 Issue release-halt se nepodařilo založit — okna NESTOJÍ → založte ho ručně/);
  const failed = summaryParts({ origin: 'hotfix', context: { reason: 'oprava X' }, jobs: { ...failSmoke, rollback: 'failure' }, only: 'a', deployed: 'a', dryRun: false });
  assert.match(failed.text, /🔴 Rollback selhal nebo něco vrátit nešlo/);
  assert.match(failed.detail, /Chyby: HTTP smoke \(smoke-http\), rollback \(Rollback\)/);
  for (const rollback of ['skipped', undefined]) {
    assert.doesNotMatch(buildSummary({ origin: 'window', jobs: { ...failSmoke, rollback }, only: 'a', dryRun: false }), /Rollback/);
  }
  for (const l of [done, withIssue, alertErr, failed.text]) for (const line of l.split('\n').filter((x) => /^(🟡|🔴)/u.test(x))) assert.equal(line.split('→').length, 2, `jedna akce na řádek: ${line}`);
});

// review #675 (2): příznak `drift_error` z rules-drift.mjs má přednost před hádáním z vět
test('driftAction: příznak chyby porovnání (drift_error) rozhoduje; bez příznaku platí text', () => {
  const sentence = 'ℹ️ Pravidla Storage: porovnání s živými se nepovedlo (HTTP 403).';
  assert.deepEqual(driftAction(sentence, true).actions, ['🟡 Porovnání pravidel/indexů se nepovedlo → podívejte se do běhu proč, a nechte to opravit']);
  assert.deepEqual(driftAction('', false).actions, []);
  assert.deepEqual(driftAction(sentence, false).actions, [], 'příznak false = porovnání proběhlo');
  assert.deepEqual(driftAction(sentence).actions, ['🟡 Porovnání pravidel/indexů se nepovedlo → podívejte se do běhu proč, a nechte to opravit'], 'starší volání bez příznaku');
  const storageDiff = '⚠️ Pravidla Storage v masteru ≠ živá: 3 řádků (+3 jen v masteru, −0 jen živě). Okno je NEnasazuje';
  assert.match(driftAction(storageDiff, false).actions[0], /^🟡 Indexy\/pravidla se liší/);
});

// OKNA-NASAZENI-DEN (#1325): context.window wHHMM jen pro okno z windows.deploy (fail closed, výchozí config z repa).
test('#1325 validateContext: w1400 projde, w1300 / w2130 / w1200 ne; bez configu wHHMM neplatí', () => {
  const v = (window, opts = {}) => validateContext(JSON.stringify({ window }), { origin: 'window', config: cfg, ...opts });
  for (const w of ['w0800', 'w1000', 'w1400', 'w1600', 'w1800', 'noon', 'evening', 'morning', 'manual']) assert.equal(v(w).ok, true, w);
  for (const w of ['w1300', 'w2130', 'w1200', 'w2000', 'w0300', 'W1400', 'w14000']) {
    const r = v(w);
    assert.equal(r.ok, false, w);
    assert.match(r.errors.join(' '), /wHHMM okna z windows\.deploy/);
  }
  assert.equal(v('w1400', { config: null }).ok, false);                                                  // nečitelný config = fail closed
  assert.equal(v('w0900', { config: { windows: { deploy: ['09:00'] } } }).ok, true);                     // okna z configu, ne natvrdo
  assert.equal(v('w1400', { config: { windows: { deploy: ['09:00'] } } }).ok, false);
});
