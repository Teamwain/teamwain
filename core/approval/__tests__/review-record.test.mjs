// Ported from <upstream> scripts/release/__tests__/review-record.test.mjs @ 8e2a265 (UPSTREAM.md); fixtures: acme/demo, acme-owner, default branch main.
// SHIP-SHA-1: record of the reviewed SHA, its verification, trust and rejection - node --test, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REVIEW_CONTEXT, REVIEW_LOOKBACK, REVIEW_MAX_CALLS, reviewMark, reviewDescription, parseReviewDescription, recordReview, checkRecord, findReviewRecord, verifyReview,
  isTrustedActor, rejectReviewPr, reviewChangedBody, reviewMissingBody, REVIEW_CHANGED_MARK, REVIEW_MISSING_MARK, baseRef,
} from '#core/approval/review-record.mjs';
import { cfg, OWNER, REVIEW_KEY as KEY, X, H, TRUST, status, reviewGh as fakeGh, repoWithPr, pullOf, BASE, REPO } from './helpers.mjs';

// SHIP-SHA-1: záznam zrevidovaného SHA, jeho ověření, důvěra a odmítnutí — node --test, bez sítě.
// Odvození hlavy (git) má vlastní soubor head-derivation.test.mjs, riziko pr-risk.test.mjs, job verify a tvar workflow captain-review.test.mjs.

// ── Záznam (review-record.yml) ───────────────────────────────────────────────────────────────────────────────────────

test('otisk: stejný vstup stejný otisk; jiné PR / SHA / login / klíč = jiný; krátký klíč vyhodí chybu', () => {
  const base = reviewMark(KEY, { n: 7, sha: X, login: TRUST.actors[0] });
  assert.match(base, /^[0-9a-f]{32}$/);
  assert.equal(base, reviewMark(KEY, { n: 7, sha: X, login: TRUST.actors[0] }));
  for (const alt of [{ n: 8, sha: X, login: TRUST.actors[0] }, { n: 7, sha: H, login: TRUST.actors[0] }, { n: 7, sha: X, login: 'jiny' }]) assert.notEqual(base, reviewMark(KEY, alt));
  assert.notEqual(base, reviewMark('j'.repeat(40), { n: 7, sha: X, login: TRUST.actors[0] }));
  assert.throws(() => reviewMark('krátký', { n: 7, sha: X, login: 'a' }), /RELEASE_APPROVAL_HMAC_KEY/);
});

test('popis statusu: tvar `by=… · r=…` do 140 znaků; cizí tvary se nečtou', () => {
  const d = reviewDescription({ login: TRUST.actors[0], mark: 'f'.repeat(32) });
  assert.ok(d.length <= 140);
  assert.deepEqual(parseReviewDescription(d), { by: TRUST.actors[0], mark: 'f'.repeat(32) });
  for (const bad of ['', 'by=x', `by=a b · r=${'f'.repeat(32)}`, `by=a · r=${'F'.repeat(32)}`, `by=a · r=${'f'.repeat(31)}`, `x by=a · r=${'f'.repeat(32)}`]) assert.equal(parseReviewDescription(bad), null, bad);
});

test('recordReview: zapíše success status na SHA z události s otiskem aktéra, který štítek dal', async () => {
  const gh = fakeGh();
  const r = await recordReview(gh, { n: 7, sha: X, login: TRUST.actors[0], label: 'ready-to-ship', readyLabel: 'ready-to-ship', headRepo: REPO, key: KEY });
  assert.equal(r.ok, true);
  const [method, path, body] = gh.log[0];
  assert.deepEqual([method, path], ['POST', `/statuses/${X}`]);
  assert.equal(body.state, 'success');
  assert.equal(body.context, 'release-train/review-sha');
  assert.deepEqual(parseReviewDescription(body.description), { by: TRUST.actors[0], mark: reviewMark(KEY, { n: 7, sha: X, login: TRUST.actors[0] }) });
});

test('T114: účet, který člověku spravuje firma, a robot: co se zapíše, to se i přečte; jiné jméno ne', async () => {
  for (const login of ['jana_acme', `${'j'.repeat(34)}_acme`, 'dependabot[bot]']) {
    const gh = fakeGh(), ok = { n: 7, sha: X, login, label: 'ready-to-ship', readyLabel: 'ready-to-ship', headRepo: REPO, key: KEY }; assert.equal((await recordReview(gh, ok)).ok, true, login); const { description } = gh.log[0][2];
    assert.deepEqual(parseReviewDescription(description), { by: login, mark: reviewMark(KEY, { n: 7, sha: X, login }) }); assert.ok(description.length <= 140);
  }
  for (const login of ['_acme', 'jana_a_b', 'jana@acme', 'x[bot]y', 'j'.repeat(40)]) assert.equal(parseReviewDescription(reviewDescription({ login, mark: 'f'.repeat(32) })), null, login);
});

test('recordReview: jiný štítek, fork, neplatné vstupy z události → nic se nezapíše', async () => {
  const ok = { n: 7, sha: X, login: TRUST.actors[0], label: 'ready-to-ship', readyLabel: 'ready-to-ship', headRepo: REPO, key: KEY };
  for (const [over, why] of [[{ label: 'bug' }, /jiný štítek/], [{ headRepo: 'cizi/fork' }, /fork/], [{ sha: 'nesha' }, /SHA/], [{ login: 'a;rm -rf' }, /login/], [{ n: 0 }, /číslo PR/], [{ n: Number('x') }, /číslo PR/]]) {
    const gh = fakeGh();
    const r = await recordReview(gh, { ...ok, ...over });
    assert.equal(r.ok, false);
    assert.match(r.reason, why);
    assert.equal(gh.log.length, 0);
  }
  await assert.rejects(() => recordReview(fakeGh(), { ...ok, key: 'krátký' }), /RELEASE_APPROVAL_HMAC_KEY/);
});

// ── Ověření záznamu (kapitán) ───────────────────────────────────────────────────────────────────────────────────────────

test('trust.actors: jen vyjmenovaní; chybějící nebo prázdný seznam = nikdo', () => {
  assert.equal(isTrustedActor(TRUST.actors[0], TRUST), true);
  assert.equal(isTrustedActor('jiny', TRUST), false);
  assert.equal(isTrustedActor(TRUST.actors[0], { actors: [] }), false);
  assert.equal(isTrustedActor(TRUST.actors[0], undefined), false);
  assert.deepEqual(cfg.trust.actors, [TRUST.actors[0]], 'deploy/release-train.json of the fixture: trust.actors = project owner');
});

test('findReviewRecord: štítek od aktéra mimo seznam → odmítnuto s důvodem', async () => {
  const gh = fakeGh({ commits: [X], statuses: { [X]: [status(X, { login: 'cizinec' })] } });
  const r = await findReviewRecord(gh, 7, { headSha: X, key: KEY, trust: TRUST });
  assert.equal(r.ok, false);
  assert.match(r.reason, /cizinec.*není v trust\.actors/);
});

test('findReviewRecord: status bez platného otisku (jiný klíč / podvržené SHA / popis) → odmítnuto', async () => {
  for (const st of [status(X, { key: 'j'.repeat(40) }), status(X, { mark: 'f'.repeat(32) }), status(X, { description: 'Čeká na schválení' }), status(X, { creator: TRUST.actors[0] }), status(X, { state: 'pending' })]) {
    const r = await findReviewRecord(fakeGh({ commits: [X], statuses: { [X]: [st] } }), 7, { headSha: X, key: KEY, trust: TRUST });
    assert.equal(r.ok, false, JSON.stringify(st));
  }
  // Záznam z jiného PR nebo SHA se otiskem neověří (otisk nese číslo PR i SHA).
  const moved = status(X, { n: 8 });
  assert.equal((await findReviewRecord(fakeGh({ commits: [X], statuses: { [X]: [moved] } }), 7, { headSha: X, key: KEY, trust: TRUST })).ok, false);
  const copied = status(X);
  assert.equal((await findReviewRecord(fakeGh({ commits: [X, H], statuses: { [H]: [copied] } }), 7, { headSha: H, key: KEY, trust: TRUST })).ok, false, 'status zkopírovaný na jiné SHA');
});

test('findReviewRecord: bez záznamu → důvod „žádný záznam“; bez klíče chyba (kontrola se nikdy nepřeskočí)', async () => {
  const r = await findReviewRecord(fakeGh({ commits: [X] }), 7, { headSha: X, key: KEY, trust: TRUST });
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'missing');
  assert.match(r.reason, /žádný záznam release-train\/review-sha/);
  await assert.rejects(() => findReviewRecord(fakeGh({ commits: [X], statuses: { [X]: [status(X)] } }), 7, { headSha: X, trust: TRUST }), /RELEASE_APPROVAL_HMAC_KEY/);
});

test('findReviewRecord: záznam je na starším commitu (push po štítku); podvržený novější se přeskočí, platný starší se najde', async () => {
  const forged = status(H, { mark: 'f'.repeat(32) });
  const gh = fakeGh({ commits: [X, H], statuses: { [X]: [status(X)], [H]: [forged] } });
  const r = await findReviewRecord(gh, 7, { headSha: H, key: KEY, trust: TRUST });
  assert.deepEqual(r, { ok: true, sha: X, by: TRUST.actors[0] });
  assert.deepEqual(checkRecord(status(X), { n: 7, sha: X, key: KEY, trust: TRUST }), { ok: true, by: TRUST.actors[0] });
});

test('verifyReview: push po štítku → odmítnuto; hlava = zrevidované SHA → přijato', async () => {
  const r = repoWithPr();
  try {
    const gh = (head) => fakeGh({ commits: [r.x, ...(head === r.x ? [] : [head])], statuses: { [r.x]: [status(r.x)] } });
    const same = await verifyReview(gh(r.x), r.git, { n: 7, pull: pullOf(r.x), key: KEY, trust: TRUST, base: `refs/heads/${BASE}` });
    assert.equal(same.ok, true);
    assert.equal(same.via, 'reviewed');
    const pushed = r.commit({ 'src/feature.ts': 'export const f = 2;\n' }, 'po review');
    const bad = await verifyReview(gh(pushed), r.git, { n: 7, pull: pullOf(pushed), key: KEY, trust: TRUST, base: `refs/heads/${BASE}` });
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /zrevidováno aaaa|zrevidováno [0-9a-f]{8}/);
    assert.match(bad.reason, /není merge commit/);
  } finally { r.cleanup(); }
});

test('verifyReview: merge masteru do X se stejným stromem → přijato; ruční změna v merge → odmítnuto; objekty se donačítají přes fetchObjects', async () => {
  const r = repoWithPr();
  try {
    r.git(['checkout', '-q', BASE]);
    r.commit({ 'other.md': 'm\n' }, 'master');
    r.git(['checkout', '-q', 'feat']);
    r.git(['merge', '-q', '--no-edit', BASE]);
    const h = r.git(['rev-parse', 'HEAD']).stdout.trim();
    const fetched = [];
    const gh = fakeGh({ commits: [r.x, h], statuses: { [r.x]: [status(r.x)] } });
    const ok = await verifyReview(gh, r.git, { n: 7, pull: pullOf(h), key: KEY, trust: TRUST, base: `refs/heads/${BASE}`, fetchObjects: (rec, head) => fetched.push([rec.sha, head]) });
    assert.equal(ok.ok, true);
    assert.equal(ok.via, 'derived');
    assert.deepEqual(fetched, [[r.x, h]]);

    r.git(['checkout', '-q', BASE]);
    r.commit({ 'other2.md': 'm2\n' }, 'master 2');
    r.git(['checkout', '-q', 'feat']);
    r.git(['merge', '-q', '--no-commit', '--no-ff', BASE]);
    const evil = r.commit({ 'src/evil.ts': 'x\n' }, 'merge + ruční změna');
    const bad = await verifyReview(fakeGh({ commits: [r.x, h, evil], statuses: { [r.x]: [status(r.x)] } }), r.git, { n: 7, pull: pullOf(evil), key: KEY, trust: TRUST, base: `refs/heads/${BASE}` });
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /evil\.ts/);
  } finally { r.cleanup(); }
});

test('verifyReview: bez záznamu, od cizího aktéra nebo s podvrženým otiskem se k derivaci vůbec nedojde', async () => {
  const r = repoWithPr();
  try {
    for (const statuses of [{}, { [r.x]: [status(r.x, { login: 'cizinec' })] }, { [r.x]: [status(r.x, { mark: 'f'.repeat(32) })] }]) {
      const v = await verifyReview(fakeGh({ commits: [r.x], statuses }), r.git, { n: 7, pull: pullOf(r.x), key: KEY, trust: TRUST, base: `refs/heads/${BASE}` });
      assert.equal(v.ok, false);
    }
  } finally { r.cleanup(); }
});

// ── Odmítnutí a hlášení ────────────────────────────────────────────────────────────────────────────────────────────────────

test('rejectReviewPr: sundá ready-to-ship (ship-blocked nedává), jeden komentář na SHA s podpisem Claude Code', async () => {
  const gh = fakeGh();
  const r = await rejectReviewPr(gh, cfg, 7, { reason: 'push po review', sha: H, runUrl: 'https://run' });
  assert.equal(r.commented, true);
  assert.ok(gh.log.some(([m, p]) => m === 'DELETE' && p === '/issues/7/labels/ready-to-ship'));
  assert.ok(!gh.log.some(([, p, b]) => /labels$/.test(p) && b?.labels?.includes('ship-blocked')), 'ship-blocked se nedává');
  const body = gh.log.find(([m, p]) => m === 'POST' && p === '/issues/7/comments')[2].body;
  assert.match(body, /^<!-- captain:review-changed b{40} -->/);
  assert.match(body, /push po review/);
  assert.match(body, /Recenzent nebo Chat \(nikdy vlastník projektu\)/);
  assert.match(body, /_Generated by \[Claude Code\]\(https:\/\/claude\.ai\/code\)_$/);
  const again = fakeGh({ comments: [{ body: reviewChangedBody({ reason: 'x', sha: H }) }] });
  assert.equal((await rejectReviewPr(again, cfg, 7, { reason: 'x', sha: H })).commented, false, 'komentář už v PR je');
  assert.ok(body.startsWith(REVIEW_CHANGED_MARK));
});




// ── Revize Chatu (#625): stránkování statusů, druhy odmítnutí, fail closed v přípravě ───────────────────────────────────────

test('bod 5: záznam je za 100+ statusy jiných kontextů (workflow v PR je nasázelo) → pořád se najde (stránkuje se vše, ne jen první stránka)', async () => {
  const flood = Array.from({ length: 150 }, (_, i) => ({ context: `ci/spam-${i}`, state: 'success', creator: { login: 'github-actions[bot]' }, description: 'x' }));
  const gh = fakeGh({ commits: [X], statuses: { [X]: [...flood, status(X)] } });
  assert.equal((await gh.call('GET', `/commits/${X}/statuses?per_page=100`)).some((st) => st.context === REVIEW_CONTEXT), false, 'první stránka záznam nemá');
  assert.deepEqual(await findReviewRecord(gh, 7, { headSha: X, key: KEY, trust: TRUST }), { ok: true, sha: X, by: TRUST.actors[0] });
});

test('bod 7: chybějící i neplatný záznam = kind `missing` s vlastním textem; odvození hlavy = kind `changed`', async () => {
  const none = await findReviewRecord(fakeGh({ commits: [X] }), 7, { headSha: X, key: KEY, trust: TRUST });
  assert.equal(none.kind, 'missing');
  assert.match(none.reason, /z doby před SHIP-SHA-1/);
  const bad = await findReviewRecord(fakeGh({ commits: [X], statuses: { [X]: [status(X, { mark: 'f'.repeat(32) })] } }), 7, { headSha: X, key: KEY, trust: TRUST });
  assert.equal(bad.kind, 'missing');
  assert.match(bad.reason, /je neplatný: .*otisk/);
  const r = repoWithPr();
  try {
    const pushed = r.commit({ 'src/feature.ts': 'export const f = 2;\n' }, 'po review');
    const v = await verifyReview(fakeGh({ commits: [r.x, pushed], statuses: { [r.x]: [status(r.x)] } }), r.git, { n: 7, pull: pullOf(pushed), key: KEY, trust: TRUST, base: `refs/heads/${BASE}` });
    assert.equal(v.ok, false);
    assert.equal(v.kind, 'changed');
  } finally { r.cleanup(); }
});

test('bod 7: odmítnutí `missing` má vlastní komentář („chybí záznam review — dejte štítek znovu“), vlastní značku a vlastní 🟡 řádek; `changed` zůstává', async () => {
  const gh = fakeGh();
  await rejectReviewPr(gh, cfg, 7, { reason: 'žádný záznam', sha: H, kind: 'missing' });
  const body = gh.log.find(([m, p]) => m === 'POST' && p === '/issues/7/comments')[2].body;
  assert.ok(body.startsWith(`${REVIEW_MISSING_MARK} ${H} -->`));
  assert.match(body, /chybí záznam review — dejte štítek znovu/);
  assert.doesNotMatch(body, /změněno po review/);
  assert.match(body, /Recenzent nebo Chat, nikdy vlastník projektu/);
  assert.ok(gh.log.some(([m, p]) => m === 'DELETE' && p === '/issues/7/labels/ready-to-ship'));
  const again = fakeGh({ comments: [{ body: reviewMissingBody({ reason: 'x', sha: H }) }] });
  assert.equal((await rejectReviewPr(again, cfg, 7, { reason: 'x', sha: H, kind: 'missing' })).commented, false);
  // komentář druhého druhu se nepovažuje za duplicitu
  const other = fakeGh({ comments: [{ body: reviewChangedBody({ reason: 'x', sha: H }) }] });
  assert.equal((await rejectReviewPr(other, cfg, 7, { reason: 'x', sha: H, kind: 'missing' })).commented, true);
});

// ── VETO-B2-1 (#1006): strop volání API ───────────────────────────────────────────────────────────────────────────────────────

test('VETO-B2-1: strop REVIEW_MAX_CALLS — PR s mnoha commity a nafouknutými statusy → fail closed (missing), dál se nečte; běžné PR strop nezasáhne', async () => {
  assert.equal(REVIEW_MAX_CALLS, 2 * (REVIEW_LOOKBACK + 1));
  const sha = (i) => i.toString(16).padStart(40, '0');
  const commits = Array.from({ length: 101 }, (_, i) => sha(i + 1)); // nejstarší první, hlava = poslední
  const head = commits.at(-1);
  const flood = Array.from({ length: 250 }, (_, i) => ({ context: `ci/spam-${i}`, state: 'success', creator: { login: 'github-actions[bot]' }, description: 'x' }));
  // Platný záznam leží až na nejstarším commitu; každý novější má 250 cizích statusů (3 stránky).
  const statuses = Object.fromEntries(commits.map((s, i) => [s, i === 0 ? [status(s)] : flood]));
  const gh = fakeGh({ commits, statuses });
  const r = await findReviewRecord(gh, 7, { headSha: head, key: KEY, trust: TRUST });
  assert.deepEqual(r, { ok: false, kind: 'missing', reason: 'příliš mnoho commitů/statusů — nelze ověřit' });
  const reads = gh.log.filter(([, p]) => /\/statuses$/.test(p)).length;
  // 2 stránky seznamu commitů + 3 stránky na commit: kontrola před dalším commitem → nejvýš ceil((202 - 2) / 3) = 67 commitů.
  assert.equal(reads, 67, 'čte se jen do stropu, ne všech 101 commitů');
  // Bez nafouknutí (1 stránka na commit) se záznam na nejstarším prohledávaném commitu (hlava + 100 → commits[1]) najde.
  const calm = Object.fromEntries(commits.map((s, i) => [s, i === 1 ? [status(s)] : []]));
  assert.deepEqual(await findReviewRecord(fakeGh({ commits, statuses: calm }), 7, { headSha: head, key: KEY, trust: TRUST }), { ok: true, sha: commits[1], by: OWNER });
});
