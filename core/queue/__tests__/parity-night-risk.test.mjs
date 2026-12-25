// Parity port of upstream night-claim.test.mjs part 2 + night-claim-touches.test.mjs: risk-B touches, night cap, pure functions. Names of the upstream tests are kept.
// Paths of the upstream project are replaced by sample-project paths (see parity-helpers.mjs): scripts/release -> core/train, scripts/ops -> core/queue,
// .claude/routines -> templates/routines, firestore.rules -> rules/db.rules, functions/lib -> api, site/src/pages -> src/pages, modules-svc/*/src -> modules/*/src.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { releasedLabels, nightStart, pickNightClaim, sensitiveTouches } from '#core/queue/night-claim.mjs';
import { validateWorkQueue } from '#core/queue/prompt-issue.mjs';
import { cfg, claimNight, NIGHT, nightBody as body, ready, riskConfig } from './parity-helpers.mjs';

const claim = (scenario, extra = []) => claimNight(scenario, { apply: extra.includes('--apply') });
const risk = riskConfig;

describe('claim --night: riziko A z hlavičky se ověřuje proti deploy/risk.json', () => {
  const touch = (touches) => ({ issues: { 101: ready({}, body({ meta: { touches } })) } });
  for (const t of ['core/train/x.mjs', '.github/workflows/a.yml', 'deploy/risk.json', 'core/queue/**', 'core/queue/', 'templates/routines/night-shift.md', 'rules/db.rules', 'api/site/new.ts',
    'api/comments/', 'api/pipeline/**', 'src/pages/', 'modules/promo/src/', 'marketing/']) {
    test(`touches ${t} → nikdy`, async () => {
      const r = await claim(touch(t));
      assert.equal(r.code, 2);
      assert.match(r.out, /rizika B/);
    });
  }
  test('nerizikové cesty projdou; sensitiveTouches je čistá funkce', async () => {
    assert.equal((await claim(touch('console/src/a.ts, console/src/b.ts'))).out, '101');
    assert.deepEqual(sensitiveTouches(['console/src/a.ts'], risk), []);
    assert.ok(sensitiveTouches(['core/queue/lib/risk.mjs'], risk).length > 0);
  });
});

describe('claim --night: strop rezervací za noc (od 22:00 Praha)', () => {
  const rez = (id, created_at, over = {}) => ({ id, author_association: 'OWNER', user: { login: 'acme-owner' }, created_at, body: `## NOC rezervace s${id}`, ...over });
  const issuesWith = (comments) => ({ issues: {
    101: ready({}, body({ meta: { touches: 'console/src/a.ts' } })),
    200: ready({ labels: ['prompt', 'prompt:review'], comments }, body({ meta: { touches: 'console/src/zz.ts' } })),
  } });
  const night = '2026-10-21T20:10:00Z';

  test('nightStart je 22:00 Praha před teď', () => {
    assert.equal(nightStart(new Date(NIGHT), cfg).toISOString(), '2026-10-21T20:00:00.000Z', '22:30 Praha → začátek noci je dnes 22:00');
    assert.equal(nightStart(new Date('2026-10-22T03:00:00Z'), cfg).toISOString(), '2026-10-21T20:00:00.000Z', '05:00 Praha → včerejších 22:00');
  });
  test('3 rezervace od 22:00 → další issue se nebere; 2 ještě ano', async () => {
    const three = await claim(issuesWith([rez(1, night), rez(2, night), rez(3, night)]));
    assert.equal(three.code, 2);
    assert.match(three.out, /noční strop 3 issue/);
    assert.equal((await claim(issuesWith([rez(1, night), rez(2, night)]))).out, '101');
  });
  test('nepočítá se rezervace před 22:00, od ne-OWNER ani zrušená', async () => {
    const r = await claim(issuesWith([rez(1, '2026-10-21T15:00:00Z'), rez(2, night, { author_association: 'NONE' }), rez(3, night, { body: '## NOC rezervace-zrušena s3' }), rez(4, night), rez(5, night)]));
    assert.equal(r.out, '101');
  });
});

describe('čisté funkce a konfigurace', () => {
  test('releasedLabels vrací jen skutečnou změnu', () => {
    assert.deepEqual(releasedLabels(['prompt', 'prompt:bezi', 'prompt:pripraveno'], { withPr: true }, cfg), { remove: ['prompt:bezi', 'prompt:pripraveno'], add: ['prompt:review'] });
    assert.deepEqual(releasedLabels(['prompt', 'prompt:bezi', 'prompt:pripraveno'], { withPr: false }, cfg), { remove: ['prompt:bezi', 'prompt:pripraveno'], add: ['prompt:navrh'] });
    assert.deepEqual(releasedLabels(['prompt', 'prompt:review'], { withPr: true }, cfg), { remove: [], add: [] });
  });

  test('pickNightClaim: nic nespustitelného → number null a důvody u každého issue', () => {
    const r = pickNightClaim([{ number: 1, state: 'open', labels: ['prompt'], body: body(), author_association: 'OWNER' }], { now: new Date(NIGHT) }, cfg);
    assert.equal(r.number, null);
    assert.equal(r.rows[0].ok, false);
  });

  test('work-queue.json: nightShift je povinný; pravidla noci se nezměnila', () => {
    assert.doesNotThrow(() => validateWorkQueue(cfg));
    assert.throws(() => validateWorkQueue({ ...cfg, nightShift: undefined }), /nightShift/);
    assert.throws(() => validateWorkQueue({ ...cfg, nightShift: { ...cfg.nightShift, authorAssociations: [] } }), /nightShift/);
    assert.deepEqual(cfg.nightShift.authorAssociations, ['OWNER']);
    assert.deepEqual(cfg.limits.night, { start: '22:00', lastStart: '05:00', maxIssues: 3, models: ['sonnet'], risks: ['A'] });
  });
});

for (const t of ['core/train', 'core/queue', '.github', 'templates', 'api', 'api/web', 'deploy', 'core/train/', 'api/comments/', 'src/pages/', 'marketing/']) {
  test(`touches ${t} (soubor i složka) → citlivé`, () => {
    assert.ok(sensitiveTouches([t], risk).length > 0, t);
  });
}

test('konkrétní soubory mimo b.paths projdou (i s příponou ve složce, kterou by `**/…` zasáhl jako složku)', () => {
  assert.deepEqual(sensitiveTouches(['console/src/components/x.tsx', 'console/src/a.ts', 'docs/platform/routines.md'], risk), []);
});

test('soubory v b.paths a kód s endpointem jsou citlivé; smíšený seznam vrací jen citlivé položky', () => {
  const hits = sensitiveTouches(['console/src/a.ts', 'core/train/x.mjs', 'api/site/new.ts'], risk);
  assert.equal(hits.length, 2);
  assert.ok(hits.some((h) => h.startsWith('core/train/x.mjs')) && hits.some((h) => h.startsWith('api/site/new.ts')));
});
