// Ported from <upstream> scripts/release/__tests__/b-veto-merge.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); generic fixture data (core/fixtures/project), default branch `main`.
// VETO-B2-5 (#1010): kontrola veta těsně před sloučením — vetoStillOpen / headChain / parseResolvedStrict, finishBatch s vetoCheck
// a zapojení ve skriptech (sebetest na zdroji). node --test, bez sítě; klíče za běhu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, REJECT_CONTEXT, publicKeyOf, signVerdict, signedDescription } from '#core/approval/recenzent-sign.mjs';
import { HEAD_EVENTS } from '#core/approval/b-veto.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { headChain, vetoStillOpen, parseResolvedStrict, UNREADABLE_REASON, RESOLVED_REASON } from '#core/approval/b-veto-merge.mjs';

import { cfg as baseCfg } from './helpers.mjs';
const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const OTHER_PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const REPO = 'acme/demo';
const HEAD = 'a'.repeat(40);
const PARENT = 'c'.repeat(40);
const MASTER = 'd'.repeat(40);
const N = 42;
const NOW = 1_800_000_000;
const T = NOW - 3600;
const NB = T + 50 * 60 + 120;
const cfg = { ...baseCfg, riskB: { ...baseCfg.riskB, mode: 'veto', recenzent: { ...baseCfg.riskB.recenzent, publicKey: publicKeyOf(PEM) } } };
const tapCfg = { ...cfg, riskB: { ...cfg.riskB, mode: 'tap' } };

const signed = ({ sha = HEAD, repo = REPO, n = N, t = T, nb = NB, tag = 'veto', pem = PEM } = {}) => ({
  context: RECENZENT_CONTEXT, state: 'success', description: signedDescription({ tag, t, nb, sig: signVerdict(pem, { tag, repo, n, sha, t, nb }) }),
});
const reject = (state = 'failure') => ({ context: REJECT_CONTEXT, state, description: '🚫 veto' });
const zamitnuto = { context: 'release-train/b-approval', state: 'failure', description: 'Zamítnuto klepnutím' };
const iso = (s) => new Date(s * 1000).toISOString();

/** Falešný GitHub: `statuses[sha]`, `parents[sha]` (výchozí jeden rodič), `labels`, `events`; `fail` = cesta, která vyhodí. */
function fakeGh({ statuses = {}, parents = {}, labels = ['ready-to-ship'], events = [], state = 'open', fail = null } = {}) {
  const log = [];
  const boom = (p) => { if (fail && p.includes(fail)) throw new Error(`HTTP 502 ${p}`); };
  return {
    repo: REPO, log,
    async call(method, path) {
      log.push([method, path]); boom(path);
      const c = /^\/commits\/([0-9a-f]{40})$/.exec(path);
      if (c) return { sha: c[1], parents: (parents[c[1]] ?? ['e'.repeat(40)]).map((sha) => ({ sha })) };
      if (path === `/pulls/${N}`) return { state, head: { sha: HEAD }, labels: labels.map((name) => ({ name })) };
      throw new Error(`neznámé ${method} ${path}`);
    },
    async paginate(path, opts) {
      log.push(['PAGINATE', path]); boom(path);
      assert.equal(opts?.strict, true, `${path} strict`);
      const s = /^\/commits\/([0-9a-f]{40})\/statuses$/.exec(path);
      if (s) return statuses[s[1]] ?? [];
      if (path === `/issues/${N}/timeline`) return events;
      throw new Error(`neznámé ${path}`);
    },
  };
}
const check = (gh, o = {}) => vetoStillOpen(gh, { n: N, sha: HEAD, cfg, repo: REPO, now: NOW, resolved: [], ...o });

test('headChain: jen 1. rodič dvourodičového commitu, nejvýš maxSteps; chyba = výjimka', async () => {
  assert.deepEqual(await headChain(fakeGh(), HEAD), [HEAD]);
  assert.deepEqual(await headChain(fakeGh({ parents: { [HEAD]: [PARENT, MASTER] } }), HEAD), [HEAD, PARENT]);
  const long = { [HEAD]: [PARENT, MASTER], [PARENT]: ['1'.repeat(40), MASTER], ['1'.repeat(40)]: ['2'.repeat(40), MASTER] };
  assert.deepEqual(await headChain(fakeGh({ parents: long }), HEAD, { maxSteps: 2 }), [HEAD, PARENT, '1'.repeat(40)]);
  await assert.rejects(headChain(fakeGh({ fail: '/commits/' }), HEAD));
  await assert.rejects(headChain(fakeGh({ parents: { [HEAD]: ['xyz', MASTER] } }), HEAD));
  await assert.rejects(headChain(fakeGh(), 'nope'));
});

test('b-reject na hlavě / na 1. rodiči merge kapitána / samotný success / Zamítnout → block (v obou režimech, s podpisem i bez)', async () => {
  const merge = { [HEAD]: [PARENT, MASTER] };
  const cases = [
    [{ [HEAD]: [signed(), reject()] }, {}],
    [{ [HEAD]: [reject('success')] }, {}],
    [{ [HEAD]: [], [PARENT]: [signed({ sha: PARENT }), reject()] }, merge],
    [{ [HEAD]: [zamitnuto] }, {}],
  ];
  for (const [statuses, parents] of cases) {
    for (const c of [cfg, tapCfg]) {
      const r = await check(fakeGh({ statuses, parents }), { cfg: c });
      assert.equal(r.ok, false); assert.equal(r.block, true); assert.match(r.reason, /veto vlastníka/);
    }
  }
});

test('b-reject na 2. stránce statusů (skutečné stránkování ghClient) → block', async () => {
  const filler = Array.from({ length: 100 }, (_, i) => ({ context: `ci/${i}`, state: 'success' }));
  const fetchImpl = async (url) => {
    const u = new URL(url);
    let body = [];
    if (u.pathname.endsWith(`/commits/${HEAD}`)) body = { sha: HEAD, parents: [{ sha: PARENT }] };
    else if (u.pathname.endsWith(`/commits/${HEAD}/statuses`)) body = u.searchParams.get('page') === '1' ? filler : [reject()];
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const gh = ghClient({ token: 'x', repo: REPO, fetchImpl, retries: 0 });
  const r = await check(gh, { cfg: tapCfg });
  assert.equal(r.block, true);
});

test('bez podpisu a bez b-reject → sloučí (cesta klepnutí / riziko A), bez čtení štítků a timeline', async () => {
  const gh = fakeGh({ statuses: { [HEAD]: [{ context: 'release-train/b-approval', state: 'success', description: 'ok=…' }] } });
  const r = await check(gh, { resolved: ['a.ts'] });
  assert.equal(r.ok, true);
  assert.ok(!gh.log.some((l) => l[1] === `/pulls/${N}` || String(l[1]).includes('timeline')));
  assert.equal((await check(fakeGh(), { cfg: tapCfg, resolved: null })).ok, true);
});

test('podpis + čisté vše → sloučí; podpis na 1. rodiči merge kapitána → sloučí', async () => {
  assert.equal((await check(fakeGh({ statuses: { [HEAD]: [signed()] } }))).ok, true);
  const gh = fakeGh({ statuses: { [PARENT]: [signed({ sha: PARENT })] }, parents: { [HEAD]: [PARENT, MASTER] } });
  assert.equal((await check(gh)).ok, true);
  assert.ok(gh.log.some((l) => l[1] === `/commits/${PARENT}/statuses`), 'čte statusy rodiče');
});

test('podpis: každá chybějící podmínka #1014 → nesloučí (quiet)', async () => {
  const st = (s) => ({ statuses: { [HEAD]: [s] } });
  const quietCases = [
    ['režim tap', fakeGh(st(signed())), { cfg: tapCfg }],
    ['jiné repo ve zprávě', fakeGh(st(signed({ repo: 'ACME/demo' }))), {}],
    ['jiné repo gh', fakeGh(st(signed())), { repo: 'acme/demo2' }],
    ['jiný klíč', fakeGh(st(signed({ pem: OTHER_PEM }))), {}],
    ['jiné PR', fakeGh(st(signed({ n: N + 1 }))), {}],
    ['před nb', fakeGh(st(signed())), { now: NB - 1 }],
    ['resolved soubor', fakeGh(st(signed())), { resolved: ['a.ts'] }],
    ['resolved nečitelné', fakeGh(st(signed())), { resolved: null }],
    ['resolved chybí', fakeGh(st(signed())), { resolved: undefined }],
    ['štítek sundán', fakeGh({ ...st(signed()), labels: [] }), {}],
    ['PR zavřené', fakeGh({ ...st(signed()), state: 'closed' }), {}],
  ];
  for (const [name, gh, o] of quietCases) {
    const r = await check(gh, o);
    assert.equal(r.ok, false, name); assert.equal(r.quiet, true, name); assert.ok(!r.block, name);
  }
  assert.equal((await check(fakeGh(st(signed())), { resolved: ['a.ts'] })).reason, RESOLVED_REASON);
});

test('podpis + ship-blocked / needs-human přidaný po verify → block', async () => {
  for (const labels of [['ready-to-ship', 'ship-blocked'], ['ready-to-ship', 'needs-human'], ['ship-blocked']]) {
    const r = await check(fakeGh({ statuses: { [HEAD]: [signed()] }, labels }));
    assert.equal(r.ok, false); assert.equal(r.block, true); assert.match(r.reason, /štítek/);
  }
});

test('timeline: každá z 5 událostí hlavy od t − 300 → block; starší nebo jiná událost → nevadí', async () => {
  const st = { [HEAD]: [signed()] };
  for (const event of HEAD_EVENTS) {
    const r = await check(fakeGh({ statuses: st, events: [{ event, created_at: iso(T - 300) }] }));
    assert.equal(r.block, true, event); assert.match(r.reason, /timeline/);
    assert.equal((await check(fakeGh({ statuses: st, events: [{ event, created_at: iso(T - 301) }] }))).ok, true, `${event} starší`);
  }
  assert.equal((await check(fakeGh({ statuses: st, events: [{ event: 'labeled', created_at: iso(NOW) }] }))).ok, true);
});

test('chyba statusů / timeline / řetězu / PR → quiet „veto nejde ověřit“', async () => {
  for (const fail of ['/statuses', '/timeline', `/commits/${HEAD}`, `/pulls/${N}`]) {
    const r = await check(fakeGh({ statuses: { [HEAD]: [signed()] }, fail }));
    assert.equal(r.ok, false, fail); assert.equal(r.quiet, true, fail); assert.equal(r.reason, UNREADABLE_REASON, fail);
  }
  assert.equal((await check(fakeGh(), { sha: 'x' })).quiet, true);
});

test('parseResolvedStrict: prázdné = [], JSON pole řetězců = pole, chybějící / vadné = null', () => {
  assert.deepEqual(parseResolvedStrict(''), []);
  assert.deepEqual(parseResolvedStrict('["a.ts"]'), ['a.ts']);
  for (const raw of [undefined, '{', '{"a":1}', '[1]', 'null']) assert.equal(parseResolvedStrict(raw), null, String(raw));
});
