// Ported from <upstream> scripts/security/__tests__/endpoint-probe.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// SEC-PROBE-1: zkouška endpointů bez přihlášení — stub fetch, bez sítě. 2xx → červená, 401/403/UNAUTHENTICATED → OK, 404/5xx → žlutá, skip se nevolá.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, classify, probeOne, runPlan, summarize, probeMessage, toMarkdown, blindness, blindMessage, CALLABLE_BODY, HTTP_BODY } from '../endpoint-probe.mjs';

const fnUrl = (n) => `https://fn.example.test/${n}`;
const targets = (fns, checks = [], getQuery = {}) => ({ functions: fns.map((f) => ({ ...f, url: fnUrl(f.name) })), checks, getQuery, hosts: ['fn.example.test', 'site.example.test'] });
const scan = {
  endpoints: [
    { name: 'okCallable', protected: true },
    { name: 'openCallable', protected: true },
    { name: 'missingFn', protected: true },
    { name: 'oldFrozen', protected: true },
    { name: 'httpFn', protected: true },
    { name: 'pubUnprotected', protected: false },
  ],
  registry: [
    { name: 'pubUnprotected', probe: 'get-safe' },
    { name: 'webhook', probe: 'skip' },
    { name: 'frozenPublic', probe: 'get-safe' },
  ],
};
const functions = [
  { name: 'okCallable', trigger: 'callable', class: 'normal' },
  { name: 'openCallable', trigger: 'callable', class: 'critical' },
  { name: 'oldFrozen', trigger: 'callable', class: 'frozen' },
  { name: 'httpFn', trigger: 'http', class: 'normal' },
  { name: 'pubUnprotected', trigger: 'http', class: 'normal' },
  { name: 'frozenPublic', trigger: 'http', class: 'frozen' },
];
const res = (status, json) => ({ status, text: async () => (json === undefined ? '' : JSON.stringify(json)) });

describe('buildPlan', () => {
  const plan = buildPlan({ scan, targets: targets(functions) });
  const by = (n) => plan.find((p) => p.name === n);
  test('callable → POST {"data":{}}, http → POST {}, URL podle vzoru smoke', () => {
    assert.deepEqual([by('okCallable').mode, by('okCallable').url], ['callable', fnUrl('okCallable')]);
    assert.equal(by('httpFn').mode, 'http');
  });
  test('frozen, chybějící v registru funkcí a probe: skip se přeskočí; get-safe se zkouší přes GET', () => {
    assert.equal(by('oldFrozen').mode, 'skip');
    assert.equal(by('missingFn').mode, 'skip');
    assert.equal(by('webhook').mode, 'skip');
    assert.equal(by('frozenPublic').mode, 'skip');
    assert.equal(by('pubUnprotected').mode, 'get');
  });
  test('quizOgImage se zkouší s ?style=secure (bez něj trvale 400)', () => {
    const p = buildPlan({ scan: { endpoints: [], registry: [{ name: 'quizOgImage', probe: 'get-safe' }] }, targets: targets([{ name: 'quizOgImage', trigger: 'http', class: 'normal' }], [], { quizOgImage: '?style=secure' }) });
    assert.equal(p[0].url, `${fnUrl('quizOgImage')}?style=secure`);
  });
  test('URL ze smoke HTTP_CHECKS má přednost; cizí hostitel je chyba nástroje', () => {
    const p = buildPlan({ scan, targets: targets(functions, [{ name: 'pubUnprotected', url: 'https://site.example.test/api/x', expectStatus: 200 }]) });
    assert.equal(p.find((x) => x.name === 'pubUnprotected').url, 'https://site.example.test/api/x');
    assert.throws(() => buildPlan({ scan, targets: targets(functions, [{ name: 'pubUnprotected', url: 'https://evil.example/x', expectStatus: 200 }]) }), /mimo povolené/);
  });
});

describe('classify', () => {
  const cb = { mode: 'callable' };
  test('2xx u chráněného endpointu = červená', () => {
    assert.equal(classify(cb, { status: 200 }).level, 'red');
    assert.equal(classify({ mode: 'http' }, { status: 204 }).level, 'red');
  });
  test('401, 403 a kód UNAUTHENTICATED / PERMISSION_DENIED = OK', () => {
    assert.equal(classify(cb, { status: 401 }).level, 'ok');
    assert.equal(classify(cb, { status: 403 }).level, 'ok');
    assert.equal(classify(cb, { status: 400, code: 'UNAUTHENTICATED' }).level, 'ok');
    assert.equal(classify(cb, { status: 400, code: 'PERMISSION_DENIED' }).level, 'ok');
  });
  test('callable bez přihlášení s JINÝM kódem chyby = červená (kód už běžel)', () => {
    for (const [status, code] of [[400, 'INVALID_ARGUMENT'], [404, 'NOT_FOUND'], [500, 'INTERNAL'], [429, 'RESOURCE_EXHAUSTED']]) assert.equal(classify(cb, { status, code }).level, 'red', code);
    assert.equal(classify({ mode: 'http' }, { status: 400, code: 'INVALID_ARGUMENT' }).level, 'yellow', 'onRequest nemá kód callable');
  });
  test('404, 5xx, jiné 4xx a síťová chyba bez kódu callable = žlutá', () => {
    for (const status of [404, 500, 503, 400, 405, 429]) assert.equal(classify(cb, { status }).level, 'yellow', String(status));
    assert.equal(classify(cb, { error: 'timeout' }).level, 'yellow');
  });
  test('get-safe: 2xx/3xx OK, 404 a 5xx žlutá, nikdy červená', () => {
    const g = { mode: 'get' };
    assert.equal(classify(g, { status: 200 }).level, 'ok');
    assert.equal(classify(g, { status: 302 }).level, 'ok');
    assert.equal(classify(g, { status: 404 }).level, 'yellow');
    assert.equal(classify(g, { status: 500 }).level, 'yellow');
  });
});

describe('probeOne / runPlan (stub fetch)', () => {
  test('tělo je vždy {} (callable {"data":{}}), bez Authorization, žádný jiný způsob než POST/GET', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, ...init }); return res(401, { error: { status: 'UNAUTHENTICATED' } }); };
    const plan = buildPlan({ scan, targets: targets(functions) });
    await runPlan(plan, { fetchImpl, sleep: async () => {} });
    assert.ok(calls.length >= 3);
    for (const c of calls) {
      assert.ok(['POST', 'GET'].includes(c.method));
      if (c.method === 'POST') assert.ok([CALLABLE_BODY, HTTP_BODY].includes(c.body), `tělo ${c.body}`);
      else assert.equal(c.body, undefined);
      const h = Object.keys(c.headers ?? {}).map((k) => k.toLowerCase());
      assert.ok(!h.includes('authorization') && !h.includes('cookie'));
    }
    assert.equal(calls.find((c) => c.url === fnUrl('okCallable')).body, '{"data":{}}');
    assert.equal(calls.find((c) => c.url === fnUrl('httpFn')).body, '{}');
  });
  test('stuby: 2xx → červená, 401 → OK, 404 → žlutá, skip se nevolá, nic se nevypíše z těla', async () => {
    const answers = { okCallable: res(401, { error: { status: 'UNAUTHENTICATED' } }), openCallable: res(200, { result: { secret: 'x' } }), httpFn: res(404), pubUnprotected: res(200) };
    const called = [];
    const fetchImpl = async (url) => { const n = url.split('/').pop(); called.push(n); return answers[n]; };
    const { results: out } = await runPlan(buildPlan({ scan, targets: targets(functions) }), { fetchImpl, sleep: async () => {} });
    const lv = Object.fromEntries(out.map((r) => [r.name, r.level]));
    assert.deepEqual([lv.okCallable, lv.openCallable, lv.httpFn, lv.pubUnprotected], ['ok', 'red', 'yellow', 'ok']);
    assert.equal(lv.oldFrozen, 'skip');
    assert.ok(!called.includes('oldFrozen') && !called.includes('missingFn') && !called.includes('webhook'));
    assert.ok(!JSON.stringify(out).includes('secret'), 'tělo odpovědi se do výsledku nedostane');
    assert.deepEqual(summarize(out), { total: out.length, probed: 4, ok: 2, red: 1, yellow: 1, skipped: out.length - 4 });
  });
  test('sekvenčně s pauzou 300 ms mezi požadavky (ne před prvním)', async () => {
    const sleeps = [];
    await runPlan([{ name: 'a', mode: 'callable', url: fnUrl('a') }, { name: 's', mode: 'skip', reason: 'x' }, { name: 'b', mode: 'http', url: fnUrl('b') }],
      { fetchImpl: async () => res(401), sleep: async (ms) => { sleeps.push(ms); } });
    assert.deepEqual(sleeps, [300]);
  });
  test('timeout a síťová chyba = žlutá, ne výjimka', async () => {
    const hang = (_u, { signal }) => new Promise((_r, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('abort'), { name: 'AbortError' }))));
    const r = await probeOne({ name: 'a', mode: 'callable', url: fnUrl('a') }, { fetchImpl: hang, timeoutMs: 20 });
    assert.equal(r.level, 'yellow');
    assert.match(r.why, /timeout/);
    const n = await probeOne({ name: 'a', mode: 'callable', url: fnUrl('a') }, { fetchImpl: async () => { throw new Error('ECONNRESET'); } });
    assert.equal(n.level, 'yellow');
  });
});

describe('slepota zkoušky', () => {
  const mk = (ok, yellow, red = 0, skip = 0) => [...Array(ok).fill({ level: 'ok' }), ...Array(yellow).fill({ level: 'yellow' }), ...Array(red).fill({ level: 'red' }), ...Array(skip).fill({ level: 'skip' })];
  test('prázdný plán, ok === 0 a žlutých nad 10 % = oslepla', () => {
    assert.match(blindness(mk(0, 0, 0, 5)), /prázdný/);
    assert.match(blindness(mk(0, 10)), /neodmítl/);
    assert.match(blindness(mk(89, 11)), /žlutých 11 z 100/);
  });
  test('přesně 10 % žlutých a červená nad nulou neoslepla', () => {
    assert.equal(blindness(mk(90, 10)), null);
    assert.equal(blindness(mk(0, 0, 2)), null);
  });
  test('zpráva: jedna 🟡 řádka s akcí, jediný odkaz', () => {
    const lines = blindMessage('https://run').split('\n');
    assert.deepEqual(lines, ['🟡 Zkouška endpointů oslepla, nevíme, jestli pouštějí jen přihlášené → důvod je v souhrnu běhu, nechte to opravit', 'https://run']);
  });
});

describe('zprávy', () => {
  const red = [{ name: 'a1', level: 'red', mode: 'callable', why: 'x' }, { name: 'b', level: 'ok' }, { name: 'c', level: 'yellow', why: 'y', mode: 'http' }];
  test('zelená / žlutá = ticho (TG-1)', () => {
    assert.equal(probeMessage([{ name: 'b', level: 'ok' }, { name: 'c', level: 'yellow' }], 'https://run'), '');
  });
  test('červená: verdikt 🔴 na prvním řádku, jedna akce na řádek, jediný odkaz naposled', () => {
    const lines = probeMessage(red, 'https://github.com/x/actions/runs/1').split('\n');
    assert.ok(lines[0].startsWith('🔴'));
    assert.equal(lines[1], '🔴 endpoint a1 → nechte ho opravit, nález je v issue SEC-PROBE');
    assert.equal(lines.filter((l) => /https?:\/\//.test(l)).length, 1);
    assert.match(lines.at(-1), /^https:/);
  });
  test('víc než 5 nálezů se shrne do jednoho řádku', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `f${i}`, level: 'red' }));
    const lines = probeMessage(many).split('\n');
    assert.equal(lines.length, 1 + 5 + 1);
    assert.match(lines.at(-1), /dalších 3/);
  });
  test('markdown nese jen jména, status a důvod', () => {
    const md = toMarkdown(red);
    assert.match(md, /`a1`/);
    assert.match(md, /Zkoušeno 3/);
  });
});

