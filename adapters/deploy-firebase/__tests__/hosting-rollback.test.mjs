// Ported from <upstream> scripts/deploy/__tests__/hosting-rollback.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// DLUH-18 cut 1 (#1230): Firebase Hosting rollback - target choice, approval target, a real run with a fake fetch (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalTarget, apply, pickTarget, plan, siteOf, sortReleases, checkSites } from '../lib/hosting-rollback.mjs';

// The sites are project data - the library takes them from the caller.
const SITES = { web: 'acme-web', admin: 'acme-admin-1a2b' };
const SITE = SITES.admin;
const TOKEN = 'ya29.secret-token-value';
const v = (id) => `sites/${SITE}/versions/${id}`;
let clock = Date.parse('2026-11-13T10:00:00Z');
const rel = (id, { type = 'DEPLOY', status = 'FINALIZED' } = {}) => ({ name: `sites/${SITE}/channels/live/releases/r${id}`, type, releaseTime: new Date((clock -= 60_000)).toISOString(), version: { name: v(id), status } });

/** Falešný Hosting API: drží seznam releases (nejnovější první); POST přidá ROLLBACK navrch, pokud `postWorks`. */
function fakeApi(releases, { postWorks = true, status = 200 } = {}) {
  const calls = [];
  const state = [...releases];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.Authorization });
    if (status !== 200) return { ok: false, status, json: async () => ({ error: { message: `denied for ${TOKEN}` } }) };
    if (init.method === 'GET') return { ok: true, status: 200, json: async () => ({ releases: [...state].reverse() }) }; // API pořadí nezaručuje
    const versionName = decodeURIComponent(new URL(url).searchParams.get('versionName'));
    const r = { name: `sites/${SITE}/channels/live/releases/new`, type: 'ROLLBACK', releaseTime: '2026-11-13T12:00:00Z', version: { name: versionName, status: 'FINALIZED' } };
    if (postWorks) state.unshift(r);
    return { ok: true, status: 200, json: async () => r };
  };
  return { fetchImpl, calls };
}

test('běžný seznam → cíl = předchozí jiná verze', () => {
  const r = pickTarget([rel('c3'), rel('b2'), rel('a1')]);
  assert.equal(r.current, v('c3'));
  assert.equal(r.target, v('b2'));
});

test('poslední release je ROLLBACK → cíl je verze před ním, ne ta, na kterou se už vrátilo', () => {
  // c3 nasazeno, rollback na b2 (navrchu ROLLBACK s b2) → cíl je release před ním (c3), ne znovu b2
  assert.equal(pickTarget([rel('b2', { type: 'ROLLBACK' }), rel('c3'), rel('b2'), rel('a1')]).target, v('c3'));
  assert.equal(pickTarget([rel('b2', { type: 'ROLLBACK' }), rel('b2'), rel('a1')]).target, v('a1'));
});

test('stejná verze nasazená 2× za sebou se přeskočí', () => {
  assert.equal(pickTarget([rel('c3'), rel('c3'), rel('b2')]).target, v('b2'));
});

test('verze DELETED / ABANDONED a release SITE_DISABLE se přeskočí', () => {
  const r = pickTarget([rel('d4'), rel('c3', { status: 'DELETED' }), rel('x9', { type: 'SITE_DISABLE' }), rel('b2', { status: 'ABANDONED' }), rel('a1')]);
  assert.equal(r.target, v('a1'));
});

test('SITE_DISABLE navrchu, prázdno, jeden release nebo žádný kandidát → chyba', () => {
  assert.throws(() => pickTarget([rel('x', { type: 'SITE_DISABLE' }), rel('a1')]), /SITE_DISABLE/);
  assert.throws(() => pickTarget([]), /no release/);
  assert.throws(() => pickTarget([rel('a1')]), /nowhere to go back/);
  assert.throws(() => pickTarget([rel('a1'), rel('a1'), rel('b2', { status: 'EXPIRED' })]), /nowhere to go back/);
});

test('řazení podle releaseTime; release bez času = chyba', () => {
  const s = sortReleases([{ releaseTime: '2026-01-01T00:00:00Z', n: 1 }, { releaseTime: '2026-02-01T00:00:00Z', n: 2 }]);
  assert.deepEqual(s.map((x) => x.n), [2, 1]);
  assert.throws(() => sortReleases([{ name: 'x' }]), /releaseTime/);
});

test('cíl schválení <web|admin>-<id verze>; cizí web, neplatné id a neznámý site → chyba', () => {
  assert.equal(approvalTarget('admin', v('abc123'), SITES), 'admin-abc123');
  assert.equal(approvalTarget('web', `sites/${SITES.web}/versions/f00d`, SITES), 'web-f00d');
  assert.throws(() => approvalTarget('web', v('abc'), SITES), /does not belong/);
  assert.throws(() => approvalTarget('admin', `sites/${SITE}/versions/a b`, SITES), /kind name/);
  assert.throws(() => siteOf('blog', SITES), /unknown site/);
  assert.throws(() => siteOf('__proto__', SITES), /unknown site/);
});

test('apply se správným --expect: GET, 1× POST na cílovou verzi, GET a ověření', async () => {
  const api = fakeApi([rel('c3'), rel('b2')]);
  const r = await apply({ fetchImpl: api.fetchImpl, token: TOKEN, siteKey: 'admin', sites: SITES, expect: 'admin-b2' });
  assert.deepEqual(api.calls.map((c) => c.method), ['GET', 'POST', 'GET']);
  assert.equal(new URL(api.calls[1].url).searchParams.get('versionName'), v('b2'));
  assert.equal(r.target, v('b2'));
});

test('apply s jiným --expect → chyba bez POST', async () => {
  const api = fakeApi([rel('d4'), rel('c3'), rel('b2')]);
  await assert.rejects(apply({ fetchImpl: api.fetchImpl, token: TOKEN, siteKey: 'admin', sites: SITES, expect: 'admin-b2' }), /the state changed, a new approval is needed/);
  await assert.rejects(apply({ fetchImpl: api.fetchImpl, token: TOKEN, siteKey: 'admin', sites: SITES, expect: '' }), /the state changed/);
  assert.ok(api.calls.every((c) => c.method === 'GET'));
});

test('POST OK, ale živá verze ≠ cíl → chyba', async () => {
  const api = fakeApi([rel('c3'), rel('b2')], { postWorks: false });
  await assert.rejects(apply({ fetchImpl: api.fetchImpl, token: TOKEN, siteKey: 'admin', sites: SITES, expect: 'admin-b2' }), /after the rollback the live version is/);
});

test('HTTP 403 / 503 → chyba s kódem, bez tokenu v textu; chybějící token → chyba bez volání', async () => {
  for (const status of [403, 503]) {
    const api = fakeApi([], { status });
    const err = await plan({ fetchImpl: api.fetchImpl, token: TOKEN, siteKey: 'web', sites: SITES }).catch((e) => e);
    assert.match(err.message, new RegExp(`HTTP ${status}`));
    assert.ok(!err.message.includes(TOKEN), err.message);
  }
  const api = fakeApi([rel('c3'), rel('b2')]);
  await assert.rejects(plan({ fetchImpl: api.fetchImpl, token: '', siteKey: 'web', sites: SITES }), /access token is missing/);
  assert.equal(api.calls.length, 0);
});


test('sites: prázdné, neplatný klíč nebo id webu = chyba (fail closed); bez sites se nic nevolá', async () => {
  assert.throws(() => checkSites(undefined), /non-empty object/);
  assert.throws(() => checkSites({}), /non-empty object/);
  assert.throws(() => checkSites({ web: 'A/b' }), /not valid/);
  const api = fakeApi([rel('c3'), rel('b2')]);
  await assert.rejects(plan({ fetchImpl: api.fetchImpl, token: TOKEN, siteKey: 'web' }), /non-empty object/);
  assert.equal(api.calls.length, 0);
});

test('bez vstříknutého klienta je chyba (žádný výchozí fetch, fail closed)', async () => {
  await assert.rejects(plan({ token: TOKEN, siteKey: 'web', sites: SITES }), /fetchImpl was not injected/);
});
