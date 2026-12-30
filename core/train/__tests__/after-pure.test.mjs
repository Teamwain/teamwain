// Pure decisions and texts of the `after` step that the upstream kept in window tests (names kept for parity). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitManual, rollbackOutcomeOf, hostingChanged, lastSuccessfulRun, validateContext } from '#core/train/after.mjs';
import { summaryParts } from '#core/messages/after.mjs';

const base = { origin: 'window', context: { window: 'noon', source: 'timer' }, jobs: { deploy: 'success', records: 'skipped', smoke: 'skipped' }, dryRun: false };
const WAVE = '🟡 Velká vlna: nasazeno 40 z 80, zbytek 40 kroků v dalším okně (nic nedělejte)';

test('T-OKNO-1 (TG-1, VELKA-VLNA-1): řádek velké vlny je v oznámení jako 🟡 bez akce navíc; okno se nezastavuje', () => {
  const p = summaryParts({ ...base, only: 'a,b', deployed: 'a,b', warning: WAVE });
  assert.ok(p.text.includes(WAVE));
  assert.match(p.text, /^✅ Okno 12:00/, 'okno je dál zelené, vlna je jen řádek');
  assert.equal(p.text.split('\n').filter((l) => l.startsWith('🟡')).length, 1);
});

test('lastSuccessfulRun rozliší ostré nasazení od dry-runu podle run-name', () => {
  const runs = [{ conclusion: 'success', display_title: 'Dry — deploy' }, { conclusion: 'failure', display_title: 'Real — deploy' }, { conclusion: 'success', display_title: 'Real — deploy', id: 3 }];
  assert.equal(lastSuccessfulRun(runs, 'Real — deploy').id, 3);
  assert.equal(lastSuccessfulRun(runs, 'Other'), null);
});

test('hostingChanged: prefix složky i přesný soubor', () => {
  assert.equal(hostingChanged(['site/a.html'], ['site/']), true);
  assert.equal(hostingChanged(['firebase.json'], ['site/', 'firebase.json']), true);
  assert.equal(hostingChanged(['sitemap.xml'], ['site/']), false);
  assert.equal(hostingChanged([], ['site/']), false);
});

test('T8-3 (krok 4, TG-1): souhrn okna ukáže skutečný počet z plánu serveru; prázdný výběr = žádná zpráva, jen souhrn běhu', () => {
  const some = summaryParts({ ...base, only: 'a,b,c', deployed: 'a,b,c' });
  assert.match(some.detail, /Funkce: a,b,c/);
  const none = summaryParts({ ...base, only: '', deployed: '' });
  assert.equal(none.text, '', 'tichá ✅ nic neposílá');
  assert.match(none.detail, /Nic k nasazení ze serveru/);
});

test('T8-3 (TG-1): STOP plánu je 🔴 verdikt, „ručně“ položky jsou 🟡 akce bez „notebooku“; varování a podrobnosti jen v souhrnu běhu', () => {
  const stop = summaryParts({ ...base, alert: 'plán potřebuje člověka', only: '', deployed: '' });
  assert.match(stop.text, /^🔴 Okno 12:00 — plán stojí/);
  assert.match(stop.detail, /STOP — plán vyžaduje člověka/);
  const manual = summaryParts({ ...base, only: 'a', deployed: 'a', planManual: ['krok A ručně'] });
  assert.match(manual.detail, /Ručně: krok A ručně/);
  assert.doesNotMatch(manual.text, /notebook/i);
  const warn = summaryParts({ ...base, only: 'a', deployed: 'a', warning: 'jiné varování plánu' });
  assert.doesNotMatch(warn.text, /jiné varování/);
  assert.match(warn.detail, /jiné varování plánu/);
});

test('T8-3 incident (TG-1): souhrn ručního okna (window=manual) projde validací a řekne „Okno manual“', () => {
  const v = validateContext(JSON.stringify({ window: 'manual', source: 'manual' }), { origin: 'window' });
  assert.equal(v.ok, true);
  const p = summaryParts({ ...base, context: v.value, only: 'a', deployed: 'a' });
  assert.match(p.text, /Okno manual/);
});

test('splitManual: položky oddělené „ · “, řídicí znaky pryč, nejvýš 60 položek se zbytkem', () => {
  assert.deepEqual(splitManual('a · b\u0007c ·  · d'), ['a', 'b c', 'd']);
  assert.deepEqual(splitManual(null), []);
  const many = splitManual(Array.from({ length: 70 }, (_, i) => `m${i}`).join(' · '));
  assert.equal(many.length, 60);
  assert.match(many.at(-1), /^… a 11 dalších/);
});

test('rollbackOutcomeOf (needs.rollback.result): success = done, failure = failed, skipped / cancelled / prázdné = none', () => {
  assert.deepEqual(['success', 'failure', 'skipped', 'cancelled', '', undefined].map(rollbackOutcomeOf), ['done', 'failed', 'none', 'none', 'none', 'none']);
});
