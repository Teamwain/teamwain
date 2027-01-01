// Parity port of upstream night-claim.test.mjs, part 1: night claim selection and spec-review validity. Names of the upstream tests are kept.
// `claim` is the claimNight harness (parity-helpers.mjs) over pickNightClaim; CLI-only tests are listed in docs/parity-skip/queue.json.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { reviewProblems } from '#core/queue/night-claim.mjs';
import { cfg, claimNight, DAY, NIGHT, nightBody as body, ready, review } from './parity-helpers.mjs';

const claim = (scenario, extra = []) => claimNight(scenario, { apply: extra.includes('--apply') });
const writes = (r) => r.writes;

describe('claim --night: výběr', () => {
  test('vezme první spustitelné issue (pořadí podle priority, pak čísla); bez --apply nic nezapisuje', async () => {
    const r = await claim({ issues: { 101: ready({}, body({ meta: { priority: 3 } })), 102: ready({}, body({ meta: { priority: 1, touches: 'console/src/b.ts' } })) } });
    assert.equal(r.code, 0);
    assert.equal(r.out, '102');
    assert.deepEqual(writes(r), []);
  });

  test('dvě rezervace za sebou (--apply) → různá issue; štítek prompt:bezi se opravdu zapíše', async () => {
    const scenario = { issues: { 101: ready({}, body({ meta: { touches: 'console/src/a.ts' } })), 102: ready({}, body({ meta: { touches: 'console/src/b.ts' } })) } };
    const first = await claim(scenario, ['--apply']);
    const second = await claim(scenario, ['--apply']);
    assert.equal(first.out, '101');
    assert.equal(second.out, '102');
    assert.deepEqual(scenario.issues[101].labels, ['prompt', 'prompt:pripraveno', 'prompt:bezi']);
    assert.deepEqual(writes(first).map((c) => `${c.method} ${c.path}`), ['POST /issues/101/labels']);
    assert.deepEqual(writes(first)[0].body, { labels: ['prompt:bezi'] });
    const third = await claim(scenario, ['--apply']);
    assert.equal(third.code, 2, 'třetí rezervace nemá co vzít');
  });

  test('kolize touches s běžícím issue → přeskočí, vezme další', async () => {
    const r = await claim({ issues: {
      100: ready({ labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'] }, body({ meta: { touches: 'console/src/x.ts' } })),
      101: ready({}, body({ meta: { touches: 'console/src/x.ts' } })),
      102: ready({}, body({ meta: { touches: 'console/src/jiny.ts' } })),
    } });
    assert.equal(r.code, 0);
    assert.equal(r.out, '102');
  });

  test('issue se štítkem prompt:bezi se nebere znovu', async () => {
    const r = await claim({ issues: { 100: ready({ labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'] }) } });
    assert.equal(r.code, 2);
    assert.match(r.out, /prompt:bezi/);
  });

  test('mimo noční okno → exit 2, nic se nezapíše', async () => {
    const r = claimNight({ issues: { 101: ready() } }, { now: DAY, apply: true });
    assert.equal(r.code, 2);
    assert.match(r.out, /mimo noční směnu/);
    assert.deepEqual(writes(r), []);
  });

  test('po 05:00 Praha už nic (poslední start)', async () => {
    const r = claimNight({ issues: { 101: ready() } }, { now: '2026-10-21T03:30:00Z' }); // 05:30 Praha
    assert.equal(r.code, 2);
  });

  test('riziko B → nikdy', async () => {
    const r = await claim({ issues: { 101: ready({}, body({ meta: { risk: 'B' } })) } });
    assert.equal(r.code, 2);
    assert.match(r.out, /riziko A/);
  });

  test('model ≠ sonnet → nikdy (haiku i opus)', async () => {
    const haiku = await claim({ issues: { 101: ready({}, body({ meta: { model: 'haiku' }, model: 'Haiku 5.5' })) } });
    assert.equal(haiku.code, 2);
    assert.match(haiku.out, /model sonnet/);
    const opus = await claim({ issues: { 101: ready({}, body({ meta: { model: 'opus', modelReason: 'důvod' }, model: 'Opus' })) } });
    assert.equal(opus.code, 2);
  });

  test('autor není OWNER → nikdy (MEMBER, CONTRIBUTOR, NONE i chybějící hodnota)', async () => {
    for (const author_association of ['MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'NONE', undefined]) {
      const r = await claim({ issues: { 101: ready({ author_association }) } });
      assert.equal(r.code, 2, String(author_association));
      assert.match(r.out, /autor issue není OWNER/);
    }
  });

  test('bez štítku prompt:pripraveno (neprošlo Revizorem zadání) → nikdy', async () => {
    const r = await claim({ issues: { 101: ready({ labels: ['prompt', 'prompt:navrh'] }) } });
    assert.equal(r.code, 2);
    assert.match(r.out, /prompt:pripraveno/);
  });

  test('nesplněná závislost → nikdy; splněná → bere', async () => {
    const dep = (state) => ({ state, labels: ['prompt'], body: body() });
    const blocked = await claim({ issues: { 101: ready({}, body({ meta: { depends: '#7' } })), 7: dep('open') } });
    assert.equal(blocked.code, 2);
    assert.match(blocked.out, /závislost #7/);
    const ok = await claim({ issues: { 101: ready({}, body({ meta: { depends: '#7' } })), 7: { ...dep('closed'), state_reason: 'completed' } } });
    assert.equal(ok.out, '101');
  });

  test('cizí issue (neplatná hlavička) a pull request se ignorují, prázdná fronta → exit 2', async () => {
    const r = await claim({ issues: { 101: ready({}, 'jen text bez hlavičky'), 102: ready({ pull_request: { url: 'x' } }) } });
    assert.equal(r.code, 2);
    assert.equal((await claim({ issues: {} })).code, 2);
  });
});

describe('claim --night: revize zadání platí pro dnešní text (štítek nestačí)', () => {
  const withComments = (comments, b = body()) => ({ issues: { 101: ready({ comments }, b) } });
  const r0 = review(body());

  test('bez komentářů (jen štítek) → nikdy', async () => {
    const r = await claim(withComments([]));
    assert.equal(r.code, 2);
    assert.match(r.out, /chybí revize zadání/);
  });

  test('text issue upraven po revizi (jiný otisk) → nikdy', async () => {
    const r = await claim({ issues: { 101: ready({ comments: [r0] }, body({ meta: { budget: 45 } })) } });
    assert.equal(r.code, 2);
    assert.match(r.out, /text issue se změnil po revizi/);
  });

  test('nový komentář od OWNER po poslední zahrnutém → nikdy; zahrnutý (id ≤) nebo cizí komentář nevadí', async () => {
    const fresh = { id: 1500, author_association: 'OWNER', user: { login: 'acme-owner' }, created_at: '2026-10-21T09:00:00Z', updated_at: '2026-10-21T09:00:00Z', body: 'doplnění zadání' };
    const r = await claim(withComments([r0, fresh]));
    assert.equal(r.code, 2);
    assert.match(r.out, /po revizi přibyl komentář od OWNER/);
    const included = review(body(), { id: 2000, body: review(body()).body.replace('žádný', '1500') });
    assert.equal((await claim(withComments([fresh, included]))).out, '101', 'komentář 1500 revize zahrnula');
    assert.equal((await claim(withComments([r0, { ...fresh, author_association: 'NONE' }]))).out, '101', 'cizí komentář se ignoruje');
    assert.equal((await claim(withComments([r0, { ...fresh, body: '## NOC rezervace s1' }]))).out, '101', 'vlastní komentáře noci nevadí');
  });

  test('komentář zahrnutý do revize UPRAVENÝ po revizi (id stejné, updated_at novější) → nikdy; bez updated_at taky', async () => {
    const included = review(body(), { id: 2000, body: review(body()).body.replace('žádný', '1500') });
    const old = { id: 1500, author_association: 'OWNER', user: { login: 'acme-owner' }, created_at: '2026-10-21T09:00:00Z', updated_at: '2026-10-21T09:00:00Z', body: 'doplnění zadání' };
    assert.equal((await claim(withComments([old, included]))).out, '101', 'neupravený projde');
    const edited = await claim(withComments([{ ...old, updated_at: '2026-10-21T10:30:00Z', body: 'jiný text' }, included]));
    assert.equal(edited.code, 2);
    assert.match(edited.out, /upraven/);
    const noTime = { ...old }; delete noTime.updated_at;
    assert.equal((await claim(withComments([noTime, included]))).code, 2, 'chybějící updated_at = upraveno (fail closed)');
  });

  test('upravená sama revize (verdikt přepsán po vzniku) → nikdy', async () => {
    assert.equal((await claim(withComments([{ ...r0, updated_at: '2026-10-21T10:05:00Z' }]))).code, 2);
  });

  test('verdikt DÍRY, chybějící otisk nebo řádek zahrnutého komentáře → nikdy', async () => {
    const mk = (fn) => review(body(), { body: fn(review(body()).body) });
    for (const [name, c] of [
      ['DÍRY', mk((t) => t.replace('**OK**', '**DÍRY (2)**'))],
      ['bez otisku', mk((t) => t.replace(/- body-sha256:.*\n/, ''))],
      ['bez zahrnutého komentáře', mk((t) => t.replace(/- Poslední zahrnutý komentář:.*\n/, ''))],
      ['otisk jiného textu', mk((t) => t.replace(/[0-9a-f]{64}/, 'a'.repeat(64)))],
    ]) {
      const r = await claim(withComments([c]));
      assert.equal(r.code, 2, name);
    }
  });

  test('platí poslední revize: starší OK nahradí novější DÍRY; podvržená revize od ne-OWNER se ignoruje', async () => {
    const dira = review(body(), { id: 1100, body: r0.body.replace('**OK**', '**DÍRY (1)**') });
    assert.equal((await claim(withComments([r0, dira]))).code, 2);
    const cizi = review(body(), { id: 900, author_association: 'CONTRIBUTOR' });
    assert.equal((await claim(withComments([cizi]))).code, 2, 'revize od ne-OWNER nestačí');
    assert.equal((await claim(withComments([dira, review(body(), { id: 1200 })]))).out, '101', 'nová OK revize platí');
  });

  test('reviewProblems: čistá funkce vrací důvody', () => {
    assert.deepEqual(reviewProblems({ body: body(), comments: [r0] }, cfg), []);
    assert.equal(reviewProblems({ body: body() }, cfg).length, 1);
  });
});
