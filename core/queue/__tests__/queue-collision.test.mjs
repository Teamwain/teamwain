// Port of upstream ops/__tests__/fronta-bez-kolize.test.mjs (FRONTA-BEZ-KOLIZE-1, #1550) @ 8de3c4039e59f2457559709d3d91b41a889656c7. No network, synthetic data.
// Case (3) (dispatcher picks a non-colliding task) is not ported: dispatch-work is issue #54. Port-only tests: label config, mutation of the `Refs` comparison, online loader.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collisionWarnings, loadWaitFacts, loadWaitingPrs, queueSummary, waitingPrs, B_CONTEXT } from '#core/queue/queue-collision.mjs';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { body as issueBody } from './parity-helpers.mjs';

const FILE = 'core/queue/sample-a.mjs';
const pr = (number, over = {}) => ({ number, draft: true, title: 'T', body: `Refs #${number + 1000}`, labels: [], head: { sha: 'a'.repeat(40) }, files: ['src/other/a.ts'], risk: 'A', ...over });
const waitingSample = () => waitingPrs([pr(7, { labels: ['ready-to-ship'], risk: 'B', files: [FILE] }), pr(8, { labels: ['needs-human'], files: [FILE] }), pr(1100, { labels: ['ship-blocked'], files: [FILE], body: 'Refs #100' })]);

describe('FRONTA-BEZ-KOLIZE-1', () => {
  test('(1) kolize s PR čekajícím na klepnutí → KOLIZE-B; na štítek → KOLIZE-B; vlastní PR se přeskočí', () => {
    assert.deepEqual(collisionWarnings(100, { touches: [FILE] }, waitingSample()), ['⚠️ KOLIZE-B #100 ↔ PR #7 (čeká na klepnutí) — spustí se až po sloučení', '⚠️ KOLIZE-B #100 ↔ PR #8 (čeká na štítek) — spustí se až po sloučení']);
  });

  test('(2) PR v běžné recenzi / riziko A / klepnuto → nečeká, žádné varování', () => {
    const none = waitingPrs([pr(7, { files: [FILE] }), pr(8, { labels: ['ready-to-ship'], risk: 'A', files: [FILE] }), pr(9, { labels: ['ready-to-ship'], risk: 'B', bApproved: true, files: [FILE] })]);
    assert.deepEqual(none, []);
    assert.deepEqual(collisionWarnings(100, { touches: [FILE] }, none), []);
  });

  test('loadWaitFacts: klepnutí B z commit statusu, riziko z riskFn; chyba čtení = riziko B bez klepnutí', async () => {
    const ok = pr(7, { labels: ['ready-to-ship'], risk: undefined });
    await loadWaitFacts({ call: async () => ({ statuses: [{ context: B_CONTEXT, state: 'success' }] }) }, ok, { riskFn: async () => ({ level: 'B' }) });
    assert.equal(ok.bApproved, true);
    assert.equal(ok.risk, 'B');
    const bad = pr(8, { labels: ['ready-to-ship'], risk: undefined });
    await loadWaitFacts({ call: async () => { throw new Error('x'); } }, bad, { riskFn: async () => { throw new Error('y'); } });
    assert.deepEqual([bad.bApproved, bad.risk], [false, 'B']);
  });

  test('(4) fronta jen z kolidujících → souhrn X = 0 a řádek ❗; jinak jen souhrn', () => {
    assert.deepEqual(queueSummary([{ runnable: true, collides: true }, { runnable: false, collides: false }]), ['spustitelných hned: 0 z 2', '❗ Fronta bez nekolidujícího zadání — Implementátor bude stát']);
    assert.deepEqual(queueSummary([{ runnable: true, collides: true }, { runnable: true, collides: false }]), ['spustitelných hned: 1 z 2']);
  });

  test('CLI check --issue-json: pullRequests v souboru → KOLIZE-B ve výstupu, stále exit 0 (varování, ne NEPLATNÉ)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fbk-'));
    const f = join(dir, 'i.json');
    writeFileSync(f, JSON.stringify({ number: 100, body: issueBody({ meta: { touches: FILE } }), labels: ['prompt', 'prompt:pripraveno'], pullRequests: [{ number: 7, labels: ['ready-to-ship'], risk: 'B', files: [FILE], body: '' }] }));
    const out = [];
    const rc = await main(['check', '100', '--issue-json', f], { write: (s) => out.push(s) });
    assert.equal(rc, 0, out.join('\n'));
    assert.match(out.join('\n'), /KOLIZE-B #100 ↔ PR #7 \(čeká na klepnutí\)/);
  });
});

describe('port: konfigurace a mutace', () => {
  test('názvy štítků jdou z parametrů (config), ne z kódu', () => {
    const prs = [pr(7, { labels: ['custom-ready'], risk: 'B', files: [FILE] }), pr(8, { labels: ['custom-hold'], files: [FILE] }), pr(9, { labels: ['ready-to-ship'], risk: 'B', files: [FILE] })];
    const w = waitingPrs(prs, { readyLabel: 'custom-ready', humanLabels: ['custom-hold'] });
    assert.deepEqual(w.map((x) => [x.number, x.kind]), [[7, 'klepnutí'], [8, 'štítek']]);
  });

  test('mutace: bez porovnání přes Refs (vlastní PR se nepřeskočí) by test (1) padl', async () => {
    const src = readFileSync(new URL('../queue-collision.mjs', import.meta.url), 'utf8');
    const line = '    if (w.refs.includes(n)) continue;\n';
    assert.ok(src.includes(line), 'řádek s porovnáním přes Refs musí existovat');
    const root = pathToFileURL(new URL('../../../', import.meta.url).pathname).href;
    const dir = mkdtempSync(join(tmpdir(), 'fbk-mut-'));
    const file = join(dir, 'mutant.mjs');
    writeFileSync(file, src.replace(line, '').replaceAll("'#core/", `'${root}core/`));
    const mutant = await import(pathToFileURL(file).href);
    const own = waitingPrs([pr(1100, { labels: ['ship-blocked'], files: [FILE], body: 'Refs #100' })]);
    assert.deepEqual(collisionWarnings(100, { touches: [FILE] }, own), []);
    assert.equal(mutant.collisionWarnings(100, { touches: [FILE] }, mutant.waitingPrs([pr(1100, { labels: ['ship-blocked'], files: [FILE], body: 'Refs #100' })])).length, 1);
  });

  test('shared: soubor ve `shared` zadání nekoliduje; PR bez souborů nekoliduje', () => {
    assert.deepEqual(collisionWarnings(100, { touches: [FILE], shared: [FILE] }, waitingSample()), []);
    assert.deepEqual(collisionWarnings(100, { touches: [FILE] }, waitingPrs([pr(5, { labels: ['needs-human'], files: [] })])), []);
  });

  test('loadWaitingPrs: jen GET; PR bez štítku se přeskočí; PR s nečitelnými soubory se přeskočí; výstup jen čísla', async () => {
    const calls = [];
    const client = {
      paginate: async () => [
        { number: 1, body: 'Refs #9', labels: [{ name: 'ready-to-ship' }], head: { sha: 'b'.repeat(40) } },
        { number: 2, body: '', labels: [{ name: 'other' }], head: { sha: 'c'.repeat(40) } },
        { number: 3, body: '', labels: [{ name: 'needs-human' }], head: { sha: 'd'.repeat(40) } },
      ],
      call: async (m, p) => { calls.push(`${m} ${p}`); return { statuses: [] }; },
    };
    const w = await loadWaitingPrs(client, { filesOf: async (p) => { if (p.number === 3) throw new Error('boom'); return [FILE]; }, riskFn: async () => ({ level: 'B' }) });
    assert.deepEqual(w, [{ number: 1, kind: 'klepnutí', files: [FILE], refs: [9] }]);
    assert.ok(calls.every((c) => c.startsWith('GET ')));
  });
});
