// Ported from <upstream> scripts/release/__tests__/workflows-approval.test.mjs @ 9e9928a (UPSTREAM.md); fixtures: acme/demo, acme-owner.
// Workflow-PR approval (workflows-approval.mjs): marks, status rules, request through the channel contract (`deliver`), verify, close - node --test, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nonceMark, newNonce, pendingDescription, checkApprovalStatus,
  requestApproval, verifyApproval, closeApproval, gateStampOk, settledSince, APPROVAL_CONTEXT, APPROVAL_TTL_MS, AWAITING_APPROVAL_REASON,
} from '#core/approval/workflows-approval.mjs';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { OWNER, REPO } from './helpers.mjs';


const KEY = 'k'.repeat(32);
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const NONCE = 'N'.repeat(22);
const NOW = Date.parse('2026-10-13T12:00:00Z');
// Spočítáno nezávisle (node crypto).
// Čas vydání `t` = 2026-10-13T10:00:00Z; je v otisku i v popisu (SHIP-B-2), platnost 24 h se počítá z něj.
const T = 1791885600;
const MARK = '3a95dbed69746c44e77b53cd0ff975ea';

const pending = (over = {}) => ({
  context: APPROVAL_CONTEXT, state: 'pending', description: pendingDescription({ t: T, mark: MARK }),
  created_at: '2026-10-13T10:00:00Z', creator: { login: 'github-actions[bot]' }, ...over,
});

test('otisk: HMAC přes PR, sha, nonce a čas vydání; bez klíče (nebo s krátkým) nejde spočítat', () => {
  assert.equal(nonceMark(KEY, { n: 7, sha: SHA, nonce: NONCE, t: T }), MARK);
  assert.notEqual(nonceMark(KEY, { n: 7, sha: SHA, nonce: NONCE, t: T + 1 }), MARK, 'jiný čas vydání = jiný otisk');
  assert.notEqual(nonceMark(KEY, { n: 8, sha: SHA, nonce: NONCE, t: T }), MARK);
  assert.notEqual(nonceMark(KEY, { n: 7, sha: OTHER, nonce: NONCE, t: T }), MARK);
  assert.throws(() => nonceMark('', { n: 7, sha: SHA, nonce: NONCE, t: T }), /RELEASE_APPROVAL_HMAC_KEY/);
  assert.throws(() => nonceMark('krátký', { n: 7, sha: SHA, nonce: NONCE, t: T }), /kratší než 32/);
  assert.ok(pendingDescription({ t: T, mark: MARK }).length <= 140, 'popis statusu max. 140 znaků');
});

test('stav: platný / prošlý / uzavřený / cizí autor / jiný nonce / novější požadavek', () => {
  const ok = (statuses, input = {}, now = NOW) => checkApprovalStatus(statuses, { key: KEY, n: 7, sha: SHA, nonce: NONCE, ...input }, { now });
  assert.deepEqual(ok([pending()]), { ok: true, issuedAt: T * 1000 });
  assert.match(ok([pending()], {}, NOW + APPROVAL_TTL_MS).reason, /vypršela/);
  assert.match(ok([pending({ state: 'success' })]).reason, /uzavřené \(success\)/);
  assert.match(ok([pending({ creator: { login: OWNER } })]).reason, /nezaložil kapitán/);
  assert.match(ok([pending()], { nonce: 'M'.repeat(22) }).reason, /neodpovídá/);
  assert.match(ok([pending()], { n: 8 }).reason, /neodpovídá/);
  assert.match(ok([pending()], { sha: OTHER }).reason, /neodpovídá/);
  // Novější požadavek kapitána (jiný nonce) je první ve výpisu → staré tlačítko neplatí, i když jeho status ve výpisu je.
  assert.match(ok([pending({ description: pendingDescription({ t: T, mark: 'f'.repeat(32) }) }), pending()]).reason, /neodpovídá/);
  assert.match(ok([]).reason, /nečeká/);
  assert.match(ok([pending()], {}, NOW - 3 * 3600 * 1000).reason, /budoucnosti/, 'čas vydání z budoucnosti');
  // Platnost se počítá z `t` v otisku, ne z `created_at`: znovu zapsaný starý popis (nový created_at) platnost neprodlouží.
  assert.match(ok([pending({ created_at: '2026-10-14T11:59:00Z' })], {}, NOW + APPROVAL_TTL_MS).reason, /vypršela/);
  // Prodloužení `t` v popisu bez klíče nejde: otisk je přes `t`.
  assert.match(ok([pending({ description: pendingDescription({ t: T + 3600, mark: MARK }) })]).reason, /neodpovídá/);
});

/** Falešný GitHub pro požadavek, ověření a uzavření. */
function fakeGh({ head = SHA, state = 'open', statuses = [pending()], gateOk = true } = {}) {
  const posted = [];
  return {
    repo: REPO, posted, gateOk,
    async paginate(path) { return this.call('GET', path); },
    async call(method, path, body) {
      if (method === 'GET' && path === '/pulls/7') return { state, head: { sha: head } };
      if (method === 'GET' && path.startsWith(`/commits/${SHA}/statuses`)) return statuses;
      if (method === 'GET' && path.startsWith('/commits/')) return [];
      if (method === 'POST' && path.startsWith('/statuses/')) { posted.push({ path, ...body }); statuses.unshift({ ...body, created_at: new Date(NOW).toISOString(), creator: { login: 'github-actions[bot]' } }); return {}; }
      throw new Error(`neočekávané ${method} ${path}`);
    },
  };
}
const stampOk = (gh) => async () => (gh.gateOk ? { ok: true } : { ok: false, reason: 'žádné razítko' });

test('požadavek: razítko → pending status s otiskem (bez nonce) → zpráva s tlačítkem; výsledek „awaiting“', async () => {
  const gh = fakeGh({ statuses: [] });
  const sent = [];
  const rand = () => Buffer.alloc(16, 0x33);
  const r = await requestApproval(gh, 7, SHA, { key: KEY, stampOk: stampOk(gh), rand, now: NOW, runUrl: 'https://run', deliver: async (req) => { sent.push(req); return { sent: true }; } });
  assert.deepEqual(r, { n: 7, status: 'awaiting', reason: AWAITING_APPROVAL_REASON });
  const nonce = Buffer.alloc(16, 0x33).toString('base64url');
  assert.equal(gh.posted.length, 1);
  assert.equal(gh.posted[0].state, 'pending');
  assert.equal(gh.posted[0].context, APPROVAL_CONTEXT);
  const tReq = Math.floor(NOW / 1000);
  assert.ok(gh.posted[0].description.includes(`t=${tReq} n=${nonceMark(KEY, { n: 7, sha: SHA, nonce, t: tReq })}`));
  assert.ok(!JSON.stringify(gh.posted).includes(nonce), 'nonce samotný do statusu nesmí');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { kind: 'workflows', repo: REPO, runUrl: 'https://run', items: [{ n: 7, sha: SHA }], tokens: { approve: nonce }, more: 0 });
  assert.ok(!JSON.stringify(sent).includes(KEY), 'klíč se kanálu nepředává');
  // Hned po požadavku platí (stejný klíč, stejný nonce).
  assert.equal(checkApprovalStatus(await gh.call('GET', `/commits/${SHA}/statuses`), { key: KEY, n: 7, sha: SHA, nonce }, { now: NOW }).ok, true);
});

test('požadavek: bez razítka / s jinou hlavičkou / bez klíče / bez kanálu → bez tlačítka', async () => {
  const deliver = async () => assert.fail('tlačítko se nesmí poslat');
  const noStamp = fakeGh({ gateOk: false, statuses: [] });
  const a = await requestApproval(noStamp, 7, SHA, { key: KEY, stampOk: stampOk(noStamp), deliver });
  assert.equal(a.status, 'blocked');
  assert.match(a.reason, /razítko brány/);
  assert.equal(noStamp.posted.length, 0);
  const moved = fakeGh({ head: OTHER, statuses: [] });
  assert.equal((await requestApproval(moved, 7, SHA, { key: KEY, stampOk: stampOk(moved), deliver })).status, 'blocked');
  const noKey = fakeGh({ statuses: [] });
  const c = await requestApproval(noKey, 7, SHA, { key: '', stampOk: stampOk(noKey), deliver });
  assert.equal(c.status, 'deferred');
  assert.match(c.reason, /RELEASE_APPROVAL_HMAC_KEY/);
  // doručení selže → status hned uzavřený (error), ať nevisí „čeká“.
  const tg = fakeGh({ statuses: [] });
  const d = await requestApproval(tg, 7, SHA, { key: KEY, stampOk: stampOk(tg), deliver: async () => ({ sent: false, error: 'secrets chybí' }) });
  assert.equal(d.status, 'skipped');
  assert.deepEqual(tg.posted.map((p) => p.state), ['pending', 'error']);
});

test('ověření v běhu: platné projde; jiný nonce / jiné sha / prošlé / bez razítka / zavřené PR odmítnuto', async () => {
  const v = (gh, input = {}, now = NOW) => verifyApproval(gh, { n: 7, sha: SHA, nonce: NONCE, ...input }, { key: KEY, stampOk: stampOk(gh), now });
  assert.deepEqual(await v(fakeGh()), { ok: true });
  assert.match((await v(fakeGh(), { nonce: 'M'.repeat(22) })).reason, /neodpovídá/);
  assert.match((await v(fakeGh({ head: OTHER }))).reason, /hlavička PR se od brány změnila/);
  assert.match((await v(fakeGh(), {}, NOW + APPROVAL_TTL_MS + 1)).reason, /vypršela/);
  assert.match((await v(fakeGh({ gateOk: false }))).reason, /razítko brány/);
  const closed = await v(fakeGh({ state: 'closed' }));
  assert.equal(closed.quiet, true);
  // Druhé klepnutí: status už uzavřený prvním během → tiše (žádný komentář).
  const used = await v(fakeGh({ statuses: [pending({ state: 'success' })] }));
  assert.equal(used.ok, false);
  assert.equal(used.quiet, true);
  assert.match((await verifyApproval(fakeGh(), { n: 7, sha: SHA, nonce: NONCE }, { key: '', stampOk: async () => ({ ok: true }) })).reason, /RELEASE_APPROVAL_HMAC_KEY/);
  assert.match((await v(fakeGh(), { nonce: '../../etc' })).reason, /nonce/);
  assert.match((await v(fakeGh(), { sha: 'abc' })).reason, /sha/);
});

test('uzavření: jen status s tímto nonce; sloučeno = success, jinak failure; cizí klepnutí platný požadavek nezruší', async () => {
  const gh = fakeGh();
  assert.deepEqual(await closeApproval(gh, { key: KEY, n: 7, sha: SHA, nonce: NONCE, result: { n: 7, status: 'merged', reason: 'cccccccc' } }), { closed: true, state: 'success' });
  assert.match(gh.posted[0].description, /sloučeno \(cccccccc\)/);
  const stale = fakeGh();
  assert.deepEqual(await closeApproval(stale, { key: KEY, n: 7, sha: SHA, nonce: 'M'.repeat(22), result: { status: 'refused' } }), { closed: false });
  assert.equal(stale.posted.length, 0);
  const deferred = fakeGh();
  assert.equal((await closeApproval(deferred, { key: KEY, n: 7, sha: SHA, nonce: NONCE, result: { status: 'deferred', reason: 'x'.repeat(300) } })).state, 'failure');
  assert.ok(deferred.posted[0].description.length <= 140);
  const crashed = fakeGh();
  assert.equal((await closeApproval(crashed, { key: KEY, n: 7, sha: SHA, nonce: NONCE, result: null })).state, 'error');
});

test('razítko brány (BĚH Y): nejnovější brana/check-full na přesném sha = success od kapitána; jinak ne', async () => {
  const at = (statuses) => ({ call: async (m, path) => { assert.equal(path, `/commits/${SHA}/statuses?per_page=100`); return statuses; } });
  const st = (over = {}) => ({ context: GATE_CONTEXT, state: 'success', creator: { login: 'github-actions[bot]' }, ...over });
  assert.equal(GATE_CONTEXT, 'brana/check-full');
  assert.deepEqual(await gateStampOk(at([st()]), SHA), { ok: true });
  assert.match((await gateStampOk(at([]), SHA)).reason, /žádný status brana\/check-full/);
  assert.match((await gateStampOk(at([st({ state: 'failure' }), st()]), SHA)).reason, /= failure/, 'rozhoduje nejnovější');
  assert.match((await gateStampOk(at([st({ creator: { login: OWNER } })]), SHA)).reason, /nezapsal kapitán/);
  assert.match((await gateStampOk(at([{ ...st(), context: 'release-train/gate' }]), SHA)).reason, /žádný status/, 'starý zástupný kontext neplatí');
});

// ── SHIP-B-2: jednorázovost ze statusů, které nejdou smazat ───────────────────────────────────────────────────────────────

test('jednorázovost: terminální status od času vydání → požadavek použitý, i když je nad ním znovu zapsaný starý pending', () => {
  const ok = (statuses, now = NOW) => checkApprovalStatus(statuses, { key: KEY, n: 7, sha: SHA, nonce: NONCE }, { now });
  const replay = pending({ created_at: '2026-10-13T11:30:00Z' }); // workflow v PR zapsalo stejný popis znovu
  const closed = pending({ state: 'failure', description: 'Schválení odmítnuto: x', created_at: '2026-10-13T10:20:00Z' });
  const result = ok([replay, closed, pending()]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /uzavřené/);
  // Totéž pro success a error; bez uzavření (jen replay nad původním pending) pořád platí.
  for (const state of ['success', 'error']) assert.equal(ok([replay, pending({ state, created_at: '2026-10-13T10:20:00Z' }), pending()]).ok, false, state);
  assert.equal(ok([replay, pending()]).ok, true);
  // Nový požadavek po zamítnutí (nové `t` i nonce novější než uzavření) platí.
  const t2 = T + 3 * 3600;
  const fresh = pending({ description: pendingDescription({ t: t2, mark: nonceMark(KEY, { n: 7, sha: SHA, nonce: 'M'.repeat(22), t: t2 }) }), created_at: '2026-10-13T13:00:00Z' });
  assert.equal(checkApprovalStatus([fresh, closed, pending()], { key: KEY, n: 7, sha: SHA, nonce: 'M'.repeat(22) }, { now: NOW + 3.5 * 3600 * 1000 }).ok, true);
  // Status bez čitelného času se bere jako vyřízený (fail-closed).
  assert.equal(settledSince([pending({ state: 'failure', created_at: 'nesmysl' })], T * 1000), true);
});

test('ověření v běhu čte všechny stránky statusů (paginate), ne jen prvních 100', async () => {
  const gh = fakeGh({ statuses: [pending()] });
  const paths = [];
  const base = gh.paginate.bind(gh);
  gh.paginate = async (path) => { paths.push(path); return base(path); };
  await verifyApproval(gh, { n: 7, sha: SHA, nonce: NONCE }, { key: KEY, stampOk: stampOk(gh), now: NOW });
  assert.deepEqual(paths, [`/commits/${SHA}/statuses`]);
});

test('SHIP-B-2: verifyApproval čte statusy ve strict režimu; oříznutý výpis (výjimka paginate) = odmítnuto', async () => {
  const gh = fakeGh();
  const modes = [];
  const inner = gh.paginate.bind(gh);
  gh.paginate = async (path, opts) => { modes.push(opts); return inner(path); };
  assert.deepEqual(await verifyApproval(gh, { n: 7, sha: SHA, nonce: NONCE }, { key: KEY, stampOk: stampOk(gh), now: NOW }), { ok: true });
  assert.deepEqual(modes, [{ strict: true }]);
  gh.paginate = async () => { throw new Error('výpis má víc než 30 stránek'); };
  const r = await verifyApproval(gh, { n: 7, sha: SHA, nonce: NONCE }, { key: KEY, stampOk: stampOk(gh), now: NOW });
  assert.equal(r.ok, false);
  assert.match(r.reason, /statusy nejdou načíst celé/);
});
