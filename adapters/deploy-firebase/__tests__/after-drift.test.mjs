// Ported from <upstream> scripts/release/__tests__/web-hosting.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) — the `buildSummary: rulesDrift` test: the Firebase wording of the
// rules / index drift (adapter `driftAction`) rendered through the core summary. Port change: the wording hook is injected (`text`), the first window of the day is `firstWindow`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryParts, buildSummary } from '#core/messages/after.mjs';
import { driftAction } from '../lib/after-drift.mjs';

const DRIFT = '⚠️ Pravidla v masteru ≠ živá: 12 řádků (+7 jen v masteru, −5 jen živě). Okno je NEnasazuje — po kontrole rozdílu workflow „Deploy rules“ (firestore-rules)';
const text = { manualActions: () => [], driftAction: (a, b, c) => driftAction(a, b, c) };
const parts = (o) => summaryParts({ ...o, text, firstWindow: '08:00' });

test('buildSummary: rulesDrift = věty oddělené „ · “ do souhrnu; prázdné nic nepřidá', () => {
  const base = { origin: 'window', context: { window: 'w0800' }, jobs: { deploy: 'success' }, only: 'a', deployed: 'a', dryRun: false };
  assert.ok(!/Pravidla|Indexy/.test(buildSummary({ ...base, text, firstWindow: '08:00' })));
  // only the first window of the day rings; the other windows put the drift into the detail
  const later = parts({ ...base, context: { window: 'evening' }, rulesDrift: DRIFT });
  assert.equal(later.text, '✅ Okno 20:00 — nasazeno 1 funkce');
  assert.match(later.detail, /Pravidla v masteru ≠ živá: 12 řádků/);
  assert.match(later.detail, /Indexy\/pravidla se liší od masteru/);
  const laterFail = parts({ ...base, context: { window: 'evening' }, rulesDrift: DRIFT, rulesDriftError: true });
  assert.match(laterFail.text, /Porovnání pravidel\/indexů se nepovedlo/, 'chyba porovnání zvoní z každého okna');
  const p = parts({ ...base, rulesDrift: `${DRIFT} · ⚠️ Indexy v masteru ≠ živé: 1 jen v masteru, 0 jen živě.` });
  assert.match(p.text, /^✅ Okno 08:00 — nasazeno 1 funkce\n🟡 Indexy\/pravidla se liší od masteru → v Actions spusťte „Deploy rules“ s dry-run; schválení pošle jeho zpráva$/);
  assert.match(p.detail, /⚠️ Pravidla v masteru ≠ živá: 12 řádků[^\n]*\n⚠️ Indexy v masteru ≠ živé: 1 jen v masteru/);
  assert.doesNotMatch(p.text, /notebook/i);
  // a difference only in field exceptions (both index counts 0) is noise; "the comparison failed" is an unknown production state → 🟡
  const noise = parts({ ...base, rulesDrift: '⚠️ Indexy v masteru ≠ živé: 0 jen v masteru, 0 jen živě; výjimky polí: 1 jen v masteru, 2 jen živě. Okno je NEnasazuje · ℹ️ Pravidla Firestore: porovnání s živými se nepovedlo (HTTP 403).' });
  assert.equal(noise.text, '✅ Okno 08:00 — nasazeno 1 funkce\n🟡 Porovnání pravidel/indexů se nepovedlo → podívejte se do běhu proč, a nechte to opravit');
  assert.match(noise.detail, /výjimky polí: 1 jen v masteru, 2 jen živě/);
  assert.match(noise.detail, /porovnání s živými se nepovedlo/);
  const pure = parts({ ...base, rulesDrift: '⚠️ Indexy v masteru ≠ živé: 0 jen v masteru, 0 jen živě; výjimky polí: 1 jen v masteru, 2 jen živě. Okno je NEnasazuje' });
  assert.equal(pure.text, '✅ Okno 08:00 — nasazeno 1 funkce');
});
