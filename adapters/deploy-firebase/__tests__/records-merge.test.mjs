// Parity port (part 2: fake GitHub client, no network) of upstream scripts/release/__tests__/records-merge.test.mjs @ 8e2a265.
// Same cases and names; the layout (`fingerprintsDir`, `buildMigrated`, `defaultBranch`) is passed in (project data), the content checks live in records-guard.mjs (unified), messages of the guard are English.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowRecordsAutoMerge, isRecordsFile, buildSaAddProblems, inspectRecordsPr, mergeRecordsPr, anchorsIntoRecords, layoutOf,
} from '../lib/records-merge.mjs';
import { fingerprintProblems as fpProblems, buildSaProblems as saProblems, MERGEABLE_WAIT_MS } from '../lib/records-guard.mjs';
import { FINGERPRINT_FORMAT } from '../lib/fingerprint.mjs';

// Generalised: the layout (directories, default branch) is project data; this is the layout of the upstream product.
const LAYOUT = { fingerprintsDir: 'deploy/fingerprints', buildMigrated: 'deploy/build-sa-migrated.json', defaultBranch: 'master' };
const BUILD_SA_FILE = LAYOUT.buildMigrated;
const EXPECTED_FINGERPRINT_FORMAT = FINGERPRINT_FORMAT;
const fingerprintProblems = (path, text) => fpProblems(path, text, LAYOUT.fingerprintsDir);
const buildSaProblems = saProblems;
const SHA = 'a'.repeat(40);
const fp = (over = {}) => JSON.stringify({ commit: SHA, recordedAt: '2026-10-11T08:00:00.000Z', codebase: 'mail', format: 3, functions: { mail_move: 'd31aebad0ea041f5' }, ...over });
const fpFile = (over = {}, name = 'mail') => ({ filename: `deploy/fingerprints/${name}.json`, status: 'modified', content: fp(over) });
const saFile = (over = {}) => ({ filename: BUILD_SA_FILE, status: 'modified', content: JSON.stringify({ schemaVersion: 1, buildAccount: 'fn-build', functions: ['a', 'b'], ...over }) });
const ok = (files) => allowRecordsAutoMerge(files, { mergeable: true, layout: LAYOUT });

const REPO = 'acme/demo';
function fakeGh({ pr = {}, files = [fpFile()], mergeSeq = [], failMerge = null, contents = null } = {}) {
  const calls = [];
  let polls = 0;
  const base = { merged: false, state: 'open', draft: false, mergeable: true, head: { ref: 'deploy-records/123', sha: 'b'.repeat(40), repo: { full_name: REPO } }, base: { ref: 'master', repo: { full_name: REPO } } };
  const gh = {
    repo: REPO,
    async call(method, path, body) {
      calls.push([method, path, body]);
      if (method === 'GET' && /^\/pulls\/\d+$/.test(path)) {
        const seq = mergeSeq.length ? mergeSeq[Math.min(polls++, mergeSeq.length - 1)] : undefined;
        return { ...base, ...pr, ...(mergeSeq.length ? { mergeable: seq } : {}), ...(failMerge === 'merged-after' && calls.some((c) => c[0] === 'PUT') ? { merged: true } : {}) };
      }
      if (method === 'GET' && path.startsWith('/contents/')) {
        const name = decodeURIComponent(path.slice('/contents/'.length).split('?')[0]);
        const f = files.find((x) => x.filename === name);
        const text = contents?.[name] ?? f?.content ?? '';
        return { type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64') };
      }
      if (method === 'PUT') { if (failMerge) { const e = new Error('HTTP 405: not mergeable'); e.status = 405; throw e; } return { merged: true }; }
      throw new Error(`neočekávané volání ${method} ${path}`);
    },
    // Port: the merge goes through `putMerge` (core/train/put-merge.mjs) = `gh.raw` (status + data, no throw).
    async raw(method, path, body) {
      if (method === 'PUT') { calls.push([method, path, body]); return failMerge ? { status: 405, data: { message: 'not mergeable' } } : { status: 200, data: { merged: true, sha: 'c'.repeat(40) } }; }
      try { return { status: 200, data: await gh.call(method, path, body) }; } catch (e) { return { status: e.status ?? 500, data: { message: e.message } }; }
    },
    async paginate(path) { calls.push(['PAGINATE', path]); return files.map(({ filename, status }) => ({ filename, status })); },
  };
  return { gh, calls };
}
const noSleep = async () => {};

test('A: čistý PR s otisky se slije squashem a sloučí se přesně ověřená hlava', async () => {
  const { gh, calls } = fakeGh();
  const r = await mergeRecordsPr({ gh, number: 7, layout: LAYOUT, sleep: noSleep });
  assert.deepEqual(r, { status: 'merged', reasons: [], url: `https://github.com/${REPO}/pull/7` });
  const put = calls.find((c) => c[0] === 'PUT');
  assert.deepEqual(put, ['PUT', '/pulls/7/merge', { merge_method: 'squash', sha: 'b'.repeat(40) }]);
});

test('A: soubor mimo seznam v PR → nesloučí se, PUT se nezavolá, obsah cizího souboru se ani nečte', async () => {
  const { gh, calls } = fakeGh({ files: [fpFile(), { filename: 'svc/src/index.ts', status: 'modified', content: 'x' }] });
  const r = await mergeRecordsPr({ gh, number: 7, layout: LAYOUT, sleep: noSleep });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /mimo povolený seznam/);
  assert.ok(!calls.some((c) => c[0] === 'PUT'));
  assert.ok(!calls.some((c) => String(c[1]).includes('functions')));
});

test('A: konflikt (mergeable=false) → čeká; mergeable=null se počká a doptá', async () => {
  const c = fakeGh({ pr: { mergeable: false } });
  assert.match((await mergeRecordsPr({ gh: c.gh, number: 1, layout: LAYOUT, sleep: noSleep })).reasons.join(), /conflicts/);
  const p = fakeGh({ mergeSeq: [null, null, true] });
  assert.equal((await mergeRecordsPr({ gh: p.gh, number: 1, layout: LAYOUT, sleep: noSleep })).status, 'merged');
  const never = fakeGh({ mergeSeq: [null] });
  const r = await mergeRecordsPr({ gh: never.gh, number: 1, layout: LAYOUT, sleep: noSleep, waitMs: [1, 1, 1] });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /not decided/);
});

test('RECORDS-MERGE-POLL-1: mergeable přijde jako true až na 6. čtení → sloučí', async () => {
  const { gh } = fakeGh({ mergeSeq: [null, null, null, null, null, true] });
  assert.equal((await mergeRecordsPr({ gh, number: 1, layout: LAYOUT, sleep: noSleep })).status, 'merged');
});

test('RECORDS-MERGE-POLL-1: mergeable zůstane null → waiting s důvodem „neurčil“, součet pauz ≤ 3 min', async () => {
  const { gh } = fakeGh({ mergeSeq: [null] });
  const slept = [];
  const r = await mergeRecordsPr({ gh, number: 1, layout: LAYOUT, sleep: async (ms) => { slept.push(ms); } });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /GitHub has not decided yet whether the PR can be merged/);
  assert.deepEqual(slept, [...MERGEABLE_WAIT_MS]);
  assert.ok(slept.reduce((a, b) => a + b, 0) <= 180_000);
});

test('RECORDS-MERGE-POLL-1: konflikt (false) se hlásí hned, bez čekání', async () => {
  const { gh } = fakeGh({ pr: { mergeable: false } });
  let slept = 0;
  const r = await mergeRecordsPr({ gh, number: 1, layout: LAYOUT, sleep: async () => { slept += 1; } });
  assert.match(r.reasons.join(), /conflicts/);
  assert.equal(slept, 0);
});

test('A: špatná větev, fork, jiná základna, koncept, zavřený → čeká', async () => {
  const bad = [
    { head: { ref: 'claude/x', sha: 'b'.repeat(40), repo: { full_name: REPO } } },
    { head: { ref: 'deploy-records/1', sha: 'b'.repeat(40), repo: { full_name: 'evil/fork' } } },
    { base: { ref: 'release', repo: { full_name: REPO } } },
    { draft: true }, { state: 'closed' },
  ];
  for (const pr of bad) {
    const { gh, calls } = fakeGh({ pr });
    const r = await mergeRecordsPr({ gh, number: 2, layout: LAYOUT, sleep: noSleep });
    assert.equal(r.status, 'waiting', JSON.stringify(pr));
    assert.ok(!calls.some((c) => c[0] === 'PUT'));
  }
});

test('A: neplatný JSON na hlavě PR → čeká', async () => {
  const { gh } = fakeGh({ contents: { 'deploy/fingerprints/mail.json': '{"format":1}' } });
  const r = await mergeRecordsPr({ gh, number: 3, layout: LAYOUT, sleep: noSleep });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /format must be 3/);
});

test('A: sloučení odmítnuto = čeká (ne výjimka); odmítnuto, ale PR už je sloučený (opakovaný PUT po 5xx) = merged', async () => {
  const f = fakeGh({ failMerge: true });
  const r = await mergeRecordsPr({ gh: f.gh, number: 4, layout: LAYOUT, sleep: noSleep });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /sloučení odmítnuto/);
  const g = fakeGh({ failMerge: 'merged-after' });
  g.gh.call = ((orig) => async (m, p, b) => { if (m === 'PUT') { await orig(m, p, b).catch(() => {}); const e = new Error('HTTP 405'); throw e; } return orig(m, p, b); })(g.gh.call);
  assert.equal((await mergeRecordsPr({ gh: g.gh, number: 4, layout: LAYOUT, sleep: noSleep })).status, 'merged');
});

test('A: výjimka z API (síť) = čeká, nikdy se nevyhodí', async () => {
  const gh = { repo: REPO, async call() { throw new Error('ECONNRESET'); }, async paginate() { return []; } };
  const r = await mergeRecordsPr({ gh, number: 5, layout: LAYOUT, sleep: noSleep });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /ECONNRESET/);
});

test('inspectRecordsPr: už sloučený PR → merged bez dalších kroků', async () => {
  const { gh, calls } = fakeGh({ pr: { merged: true, state: 'closed' } });
  const v = await inspectRecordsPr({ gh, number: 9, layout: LAYOUT, sleep: noSleep });
  assert.equal(v.merged, true);
  assert.ok(!calls.some((c) => c[0] === 'PAGINATE'));
});

// ── BĚH Y: razítko brány po pojistce (ruleset masteru) ──────────────────────────────────────────────────────────

test('BĚH Y: razítko se zapíše AŽ po pojistce a PŘED sloučením, na ověřenou hlavu', async () => {
  const { gh, calls } = fakeGh();
  const seen = [];
  const r = await mergeRecordsPr({ gh, number: 7, layout: LAYOUT, sleep: noSleep, stamp: async (sha) => { seen.push([sha, calls.length]); return { ok: true, notes: [] }; } });
  assert.equal(r.status, 'merged');
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], 'b'.repeat(40));
  const iPut = calls.findIndex((c) => c[0] === 'PUT');
  assert.ok(seen[0][1] <= iPut, 'razítko před sloučením');
});

test('BĚH Y protitest: pojistka odmítne → razítko se NEzapíše; razítko selže → nesloučí se (waiting)', async () => {
  const evil = fakeGh({ files: [fpFile(), { filename: 'svc/src/index.ts', status: 'modified', content: 'x' }] });
  let stamped = false;
  const r1 = await mergeRecordsPr({ gh: evil.gh, number: 7, layout: LAYOUT, sleep: noSleep, stamp: async () => { stamped = true; return { ok: true, notes: [] }; } });
  assert.equal(r1.status, 'waiting');
  assert.equal(stamped, false);
  const f = fakeGh();
  const r2 = await mergeRecordsPr({ gh: f.gh, number: 7, layout: LAYOUT, sleep: noSleep, stamp: async () => ({ ok: false, notes: ['HTTP 403'] }) });
  assert.equal(r2.status, 'waiting');
  assert.match(r2.reasons.join(), /razítko brány se nezapsalo: HTTP 403/);
  assert.equal(f.calls.some((c) => c[0] === 'PUT'), false);
});

test('BĚH Y + SMYČKA-1: kotvy dokumentace do otisků — v repu žádná (ani do build-sa-migrated); zmínka v expect: se nepočítá', () => {
  const lines = []; // port: no git grep over the repo here (the product's documents are not in the core); the synthetic anchors below carry the test
  assert.deepEqual(anchorsIntoRecords(lines, ['deploy/fingerprints/mail.json'], LAYOUT), []);
  // SMYČKA-1 (#924): kotva do build-sa-migrated.json blokovala Docs Verify u každého PR z deploy-new-fn (#920, #923) → kotvy sem jsou zakázané.
  assert.deepEqual(anchorsIntoRecords(lines, [BUILD_SA_FILE, 'deploy/fingerprints/default.json'], LAYOUT), [], 'nová kotva do souborů s otisky = PR z deploy-new-fn znovu nesloučí bot');
  // sebetest (záludnost 24): syntetická kotva do build-sa-migrated se najde
  assert.deepEqual(anchorsIntoRecords(['b.md:9:<!-- src: deploy/build-sa-migrated.json count:x n:1 -->'], [BUILD_SA_FILE], LAYOUT), ['b.md:9']);
  assert.deepEqual(anchorsIntoRecords(["a.md:1:<!-- src: scripts/x.mjs expect:\"deploy/fingerprints/**\" -->"], ['deploy/fingerprints/mail.json'], LAYOUT), []);
  // protitest: kotva přímo do otisku / do adresáře otisků
  assert.deepEqual(anchorsIntoRecords(['a.md:3:<!-- src: deploy/fingerprints/mail.json count:x n:1 -->'], ['deploy/fingerprints/mail.json'], LAYOUT), ['a.md:3']);
  assert.deepEqual(anchorsIntoRecords(['a.md:4:text <!-- src: deploy/fingerprints/tech.json expect:"1" -->'], ['deploy/fingerprints/mail.json'], LAYOUT), ['a.md:4']);
});

// ── RECORDS-AUTO-1: build-sa-migrated.json smí jen PŘIBÝT jedno očekávané jméno ─────────────────────────────────────

const saDoc = (functions, over = {}) => JSON.stringify({ $comment: 'c', schemaVersion: 1, buildAccount: 'fn-build', verifiedAt: '2026-10-08', functions, ...over }, null, 2);
const saPair = (baseFns, nextFns, over = {}, status = 'modified') => ({ filename: BUILD_SA_FILE, status, baseContent: saDoc(baseFns), content: saDoc(nextFns, over) });
const withAdd = (files, add) => allowRecordsAutoMerge(files, { mergeable: true, buildSa: { add }, layout: LAYOUT });

test('RECORDS-AUTO-1: přidání právě očekávaného jména (spolu s otiskem) = OK', () => {
  assert.deepEqual(withAdd([fpFile(), saPair(['a', 'b'], ['a', 'b', 'newFn'])], 'newFn'), { ok: true, reasons: [] });
  assert.deepEqual(buildSaAddProblems(BUILD_SA_FILE, saDoc(['a']), saDoc(['a', 'newFn']), 'newFn'), []);
});

test('RECORDS-AUTO-1 protitesty: jiné jméno, dvě jména, odebrání, nic nepřibylo, změna jiného pole = odmítnuto', () => {
  const cases = {
    'jiné jméno': saPair(['a', 'b'], ['a', 'b', 'other']),
    'dvě jména': saPair(['a', 'b'], ['a', 'b', 'newFn', 'other']),
    'očekávané + odebrání': saPair(['a', 'b'], ['a', 'newFn']),
    'jen odebrání': saPair(['a', 'b'], ['a']),
    'nic nepřibylo': saPair(['a', 'b'], ['a', 'b']),
    'změna verifiedAt': saPair(['a', 'b'], ['a', 'b', 'newFn'], { verifiedAt: '2030-01-01' }),
    'změna buildAccount': saPair(['a', 'b'], ['a', 'b', 'newFn'], { buildAccount: 'evil' }),
    'nový klíč': saPair(['a', 'b'], ['a', 'b', 'newFn'], { extra: 1 }),
    'status added': saPair(['a', 'b'], ['a', 'b', 'newFn'], {}, 'added'),
    'chybí základna': { ...saPair(['a', 'b'], ['a', 'b', 'newFn']), baseContent: undefined },
    'základna není JSON': { ...saPair(['a', 'b'], ['a', 'b', 'newFn']), baseContent: 'x' },
  };
  for (const [name, f] of Object.entries(cases)) assert.equal(withAdd([fpFile(), f], 'newFn').ok, false, name);
  // jméno s duplicitou projde jen schématem, ne počtem (buildSaProblems hlásí duplicity)
  assert.equal(withAdd([saPair(['a'], ['a', 'newFn', 'newFn'])], 'newFn').ok, false);
});

test('RECORDS-AUTO-1: fail closed — prázdné / nevalidní / chybějící očekávané jméno nepustí ani správnou změnu', () => {
  const f = saPair(['a'], ['a', 'newFn']);
  for (const add of ['', undefined, null, 'new Fn', 'new-fn', 'x/y', 42]) assert.equal(withAdd([f], add).ok, false, String(add));
  assert.equal(allowRecordsAutoMerge([f], { mergeable: true, buildSa: undefined, layout: LAYOUT }).ok, true, 'cesta B (lokální record.mjs --pr) zůstává beze změny');
  assert.equal(allowRecordsAutoMerge([f], { mergeable: true, buildSa: {}, layout: LAYOUT }).ok, false, 'bez `add` nic');
  // otisky samotné (okno, AG-C) s prázdným add procházejí dál
  assert.equal(withAdd([fpFile()], '').ok, true);
});

test('RECORDS-AUTO-1: mergeRecordsPr čte základnu build-sa z base.sha a sloučí jen s očekávaným jménem', async () => {
  const baseSha = 'c'.repeat(40);
  const files = [fpFile(), { filename: BUILD_SA_FILE, status: 'modified', content: saDoc(['a', 'newFn']) }];
  const mk = () => {
    const f = fakeGh({ files, pr: { base: { ref: 'master', sha: baseSha, repo: { full_name: REPO } } } });
    const orig = f.gh.call;
    f.gh.call = async (m, path, body) => (m === 'GET' && path.startsWith(`/contents/${encodeURIComponent('deploy').slice(0, 6)}`) && path.includes('build-sa-migrated') && path.endsWith(`ref=${baseSha}`)
      ? { type: 'file', encoding: 'base64', content: Buffer.from(saDoc(['a'])).toString('base64') } : orig(m, path, body));
    return f;
  };
  const good = mk();
  assert.equal((await mergeRecordsPr({ gh: good.gh, number: 9, layout: LAYOUT, sleep: noSleep, buildSa: { add: 'newFn' } })).status, 'merged');
  assert.ok(good.calls.some((c) => c[0] === 'PUT'));
  const bad = mk();
  const r = await mergeRecordsPr({ gh: bad.gh, number: 9, layout: LAYOUT, sleep: noSleep, buildSa: { add: 'jinaFunkce' } });
  assert.equal(r.status, 'waiting');
  assert.ok(!bad.calls.some((c) => c[0] === 'PUT'), 'jiné jméno = žádné sloučení');
  const none = mk();
  assert.equal((await mergeRecordsPr({ gh: none.gh, number: 9, layout: LAYOUT, sleep: noSleep, buildSa: { add: '' } })).status, 'waiting');
});

// ── RECORDS-AUTO-1: očekávaná hlava PR (zpevnění z recenze) ───────────────────────────────────────────────────────

const HEAD = 'b'.repeat(40); // hlava, kterou vrací fakeGh
test('očekávaná hlava PR: shoduje se → razítko i sloučení na přesně tu hlavu', async () => {
  const { gh, calls } = fakeGh();
  const stamped = [];
  const r = await mergeRecordsPr({ gh, number: 5, layout: LAYOUT, sleep: noSleep, expectedHeadSha: HEAD, stamp: async (sha) => { stamped.push(sha); return { ok: true, notes: [] }; } });
  assert.equal(r.status, 'merged');
  assert.deepEqual(stamped, [HEAD]);
  assert.deepEqual(calls.find((c) => c[0] === 'PUT'), ['PUT', '/pulls/5/merge', { merge_method: 'squash', sha: HEAD }]);
});

test('očekávaná hlava PR: jiná hlava (cizí push do deploy-records/<run>) → bez razítka, bez sloučení, bez čtení obsahu', async () => {
  const { gh, calls } = fakeGh({ pr: { head: { ref: 'deploy-records/123', sha: 'd'.repeat(40), repo: { full_name: REPO } } } });
  let stamped = 0;
  const r = await mergeRecordsPr({ gh, number: 5, layout: LAYOUT, sleep: noSleep, expectedHeadSha: HEAD, stamp: async () => { stamped += 1; return { ok: true, notes: [] }; } });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons[0], /hlava PR .* není commit pushnutý během běhu/);
  assert.equal(stamped, 0, 'razítko se nezapíše');
  assert.ok(!calls.some((c) => c[0] === 'PUT'), 'nesloučí se');
  assert.ok(!calls.some((c) => c[0] === 'GET' && c[1].startsWith('/contents/')), 'obsah cizí hlavy se nečte');
});

test('očekávaná hlava PR: fail closed — prázdná / neplatná / chybějící SHA odmítne i jinak platný PR', async () => {
  for (const expectedHeadSha of ['', 'abc', 'B'.repeat(40), null, 42]) {
    const { gh, calls } = fakeGh();
    const r = await mergeRecordsPr({ gh, number: 5, layout: LAYOUT, sleep: noSleep, expectedHeadSha });
    assert.equal(r.status, 'waiting', String(expectedHeadSha));
    assert.ok(!calls.some((c) => c[0] === 'PUT'), String(expectedHeadSha));
  }
  // bez volby (cesta B, lokální record.mjs --pr) se hlava nekontroluje
  const { gh } = fakeGh();
  assert.equal((await mergeRecordsPr({ gh, number: 5, layout: LAYOUT, sleep: noSleep })).status, 'merged');
});

test('očekávaná hlava PR: hlava se porovnává až po doptání mergeable (push během čekání se zachytí)', async () => {
  const { gh } = fakeGh({ mergeSeq: [null, true], pr: { head: { ref: 'deploy-records/123', sha: 'e'.repeat(40), repo: { full_name: REPO } } } });
  assert.equal((await mergeRecordsPr({ gh, number: 5, layout: LAYOUT, sleep: noSleep, expectedHeadSha: HEAD })).status, 'waiting');
});
