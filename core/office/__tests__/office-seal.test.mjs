// T285 (#1650): OFFICE_SEAL is lost at one of its two places, and lists of Cloudflare that are not whole. OFFLINE: a made-up Cloudflare, invented names only.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { main } from '#bin/commands/office.mjs';
import { cloudflare } from '../cloudflare.mjs';
import { runOffice, SETUP_KEY, texts } from '../actions.mjs';
import { askTerminal } from '../office-seal.mjs';
import { setupOffice } from '../setup.mjs';
import { ACCOUNT, ADMIN, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';
import { project, REPO, SETUP } from './fake-project.mjs';

const CORE = 'company-core', PEOPLE = 'people-admin', SEAL = 'OFFICE_SEAL';
const office = async (cf, ...more) => { const said = [], code = await main(['setup', '--admin', ADMIN, '--lang', 'en', ...more], { env: { CLOUDFLARE_API_TOKEN: TOKEN }, write: (l) => said.push(l), deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {} } }); return { code, text: said.join('\n') }; };
const seals = (cf) => [CORE, PEOPLE].map((n) => cf.secrets.get(n).get(SEAL));
/** A finished office that has lost its seal at `lost`; `keys` = settings with a sealed key. */
const ready = async (lost, keys = ['ai']) => {
  const cf = fakeCloudflare(); assert.equal((await office(cf, '--yes')).code, 0);
  for (const k of keys) cf.sql(cf.d1[0].uuid).prepare("INSERT INTO settings (key, value, at, actor) VALUES (?, ?, 'x', 'x')").run(k, JSON.stringify({ provider: 'openai', key: 'made-up.sealed' }));
  for (const n of lost) cf.secrets.get(n).delete(SEAL);
  cf.log.length = 0; return cf;
};
const store = (cf, k) => cf.sql(cf.d1[0].uuid).prepare("INSERT OR IGNORE INTO settings (key, value, at, actor) VALUES (?, ?, 'x', 'x')").run(k, '{"key":"a.b"}');
/** The workflow: the plan (`approved` = null) or the real run after a yes to what `approved` says. */
const flow = (cf, approved = null) => runOffice({ what: 'setup', admin: ADMIN }, { yes: Boolean(approved), approved: approved ?? [], repo: REPO, lang: 'en', office: main, env: { [SETUP_KEY]: TOKEN }, deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {} } });
const direct = (cf, confirm, said = []) => setupOffice(cloudflare({ key: TOKEN, account: ACCOUNT, fetchImpl: cf.fetchImpl }), { token: TOKEN, admin: ADMIN, lang: 'en' }, { log: (...x) => said.push(x), run: cf.run, fetchImpl: cf.fetchImpl, wait: async () => {}, confirm });

describe('the seal is missing at one place', () => {
  test('a key is stored: nobody agreed, so nothing changes; the plan says it beforehand', async () => {
    for (const lost of [CORE, PEOPLE]) {
      const cf = await ready([lost], ['ai', 'slack']), before = seals(cf), plan = await office(cf); assert.equal(plan.code, 0); assert.match(plan.text, new RegExp(`${lost} at Cloudflare has lost the lock[^]*\\(AI, Slack\\) stop working`));
      const { code, text } = await office(cf, '--yes'); assert.equal(code, 1); assert.match(text, /No new lock was made/); assert.deepEqual(cf.changed(), [], 'it stops before the first change'); assert.deepEqual(seals(cf), before);
    }
  });
  test('asked in the window: only a clear yes goes on, and both places get the same new one', async () => {
    const cf = await ready([PEOPLE]), old = seals(cf)[0]; let asked = ''; await assert.rejects(direct(cf, async (q) => { asked = q; return false; }), { word: 'sealStop' }); assert.match(asked, /Write yes/); assert.deepEqual(cf.changed(), []);
    const said = []; await direct(cf, async () => { assert.ok(said.some(([w]) => w === 'sealNew'), 'said before the question'); return true; }, said); const [a, b] = seals(cf); assert.equal(a, b); assert.notEqual(a, old);
  });
  test('the workflow: the yes to the plan that says it is the agreement, a plan alone changes nothing', async () => {
    const cf = await ready([CORE]), plan = await flow(cf); assert.ok(plan.ok); assert.deepEqual(plan.said.find(([w]) => w === 'sealNew')?.[1], { where: CORE, what: 'AI' }); assert.deepEqual(cf.changed(), []);
    assert.ok((await flow(cf, plan.said)).ok); const [a, b] = seals(cf); assert.ok(a); assert.equal(a, b);
  });
  test('no stored key, or the seal lost at both places: it goes on as before, without a question', async () => {
    for (const [lost, keys] of [[[CORE], []], [[PEOPLE], []], [[CORE, PEOPLE], ['ai']]]) { const cf = await ready(lost, keys), { code, text } = await office(cf, '--yes'); assert.equal(code, 0, text); assert.doesNotMatch(text, /has lost the lock/); const [a, b] = seals(cf); assert.ok(a); assert.equal(a, b); }
  });
  test('a run that stops between the two places is seen by the next one: never two different seals', async () => {
    for (const lost of [CORE, PEOPLE]) { const cf = await ready([lost], []); cf.refuse = (m, p) => m === 'PUT' && p === `/workers/scripts/${lost}/secrets`; assert.equal((await office(cf, '--yes')).code, 1); cf.refuse = null; assert.equal((await office(cf, '--yes')).code, 0); const [a, b] = seals(cf); assert.ok(a); assert.equal(a, b, lost); }
  });
  test('the workflow: a yes holds only for the program and the keys the plan named; what to do then is said for a task, not for a window', async () => {
    const cf = await ready([PEOPLE]), before = seals(cf), { said: approved } = await flow(cf); store(cf, 'slack');
    for (const other of [approved, [], [['sealNew', { where: CORE, what: 'AI, Slack' }]]]) {
      const { ok, said } = await flow(cf, other); assert.equal(ok, false); assert.deepEqual(cf.changed(), []); assert.deepEqual(seals(cf), before);
      for (const [lang, here, window] of [['cs', /nový plán a odpovězte na něj ano/, /okně terminálu/], ['en', /have a new plan made here and answer yes/, /terminal window/], ['de', /neuen Plan erstellen und antworten Sie darauf mit ja/, /Terminalfenster/]]) { const text = texts({ repo: REPO, lang }).failed(said, 'https://x.example/run'); assert.match(text, here); assert.match(text, /AI, Slack/); assert.doesNotMatch(text, window); }
    }
    assert.ok((await flow(cf, (await flow(cf)).said)).ok, 'a yes to the new plan goes on');
  });
  test('agreed to lose one key, another one is stored while the setup runs: no new seal', async () => {
    const cf = await ready([PEOPLE]), before = seals(cf), run = cf.run; cf.run = async (...x) => { store(cf, 'slack'); return run(...x); };
    await assert.rejects(direct(cf, async () => true), { word: 'sealStop', values: { where: PEOPLE, what: 'AI, Slack' } }); assert.deepEqual(seals(cf), before);
  });
  test('the task: after the change it says what happened and what to enter again, not what would happen', async () => {
    const s = project(); await s.hand(SETUP); await s.say('yes'); store(s.cf, 'ai'); s.cf.secrets.get(CORE).delete(SEAL);
    await s.hand(SETUP); assert.match(s.last(), /To go on means to make a new one/); assert.equal((await s.say('yes')).code, 0, s.last());
    assert.match(s.last(), /A new lock OFFICE_SEAL was made\.[^]*\(AI\) stopped working, enter them at the desk again/); assert.doesNotMatch(s.last(), /To go on means/); const [a, b] = seals(s.cf); assert.ok(a); assert.equal(a, b);
  });
  test('the second place refuses the new seal: it is said that the old value must not be put back, and the next run asks again', async () => {
    for (const [lost, keys] of [[[CORE], ['ai']], [[PEOPLE], ['ai']], [[CORE, PEOPLE], ['ai']], [[CORE], []], [[PEOPLE], []]]) {
      const cf = await ready(lost, keys), old = seals(cf); let puts = 0; cf.refuse = (m, p) => m === 'PUT' && p.endsWith('/secrets') && (puts += 1) === 2; const said = [];
      await assert.rejects(direct(cf, async () => true, said), keys.length ? { word: 'sealHalf' } : { status: 403 }); cf.refuse = null;
      const now = seals(cf), empty = now.indexOf(undefined), kept = now[1 - empty]; assert.equal(now.filter(Boolean).length, 1, 'never two different ones'); assert.ok(!old.includes(kept)); if (lost.length === 1) assert.equal([CORE, PEOPLE][empty], lost[0], 'the one that had lost it is the last');
      if (keys.length) { const { code, text } = await office(cf, '--yes'); assert.equal(code, 1); assert.match(text, /did not stop in the middle of changing the lock/); assert.deepEqual(seals(cf), now); }
      await direct(cf, async () => true); const [a, b] = seals(cf); assert.ok(a); assert.equal(a, b);
    }
  });
  test('the task says the same about a change that stopped halfway', async () => {
    const cf = await ready([PEOPLE]), { said: approved } = await flow(cf); let puts = 0; cf.refuse = (m, p) => m === 'PUT' && p.endsWith('/secrets') && (puts += 1) === 2; const { ok, said } = await flow(cf, approved); assert.equal(ok, false);
    for (const [lang, words] of [['cs', /nový zámek už platí[^]*zadat v nástěnce znovu[^]*Starou hodnotu OFFICE_SEAL do Cloudflare nevkládejte[^]*potvrďte/], ['en', /the new lock already holds[^]*entered at the desk again[^]*Do not put the old value[^]*agree to a new lock/], ['de', /neue Schloss gilt schon[^]*neu eingeben[^]*alten Wert von OFFICE_SEAL nicht[^]*stimmen Sie/]]) { const text = texts({ repo: REPO, lang }).failed(said, 'https://x.example/run'); assert.match(text, words); assert.match(text, /people-admin[^]*403/); assert.doesNotMatch(text, /To go on means|Pokračovat znamená|Weitermachen heißt/); }
  });
  test('the question in the window: only the whole word yes, in any of the three languages; without a window it is a no', async () => {
    const answer = async (text, isTTY = true) => { const input = Object.assign(new PassThrough(), { isTTY }), output = new PassThrough(); let shown = ''; output.on('data', (d) => { shown += d; }); const got = askTerminal('Sure? ', { input, output }); input.write(`${text}\n`); return [await got, shown.includes('Sure?')]; };
    for (const yes of ['ano', 'Yes', ' JA ']) assert.deepEqual(await answer(yes), [true, true], yes);
    for (const no of ['', 'ne', 'no', 'y', 'a', 'yes please', 'anode', 'cokoli']) assert.deepEqual(await answer(no), [false, true], no);
    assert.deepEqual(await answer('ano', false), [false, false]);
  });
  test('a key stored while the setup was running is not lost either', async () => {
    const cf = await ready([PEOPLE], []), before = seals(cf), run = cf.run; cf.run = async (...x) => { cf.sql(cf.d1[0].uuid).exec(`INSERT OR IGNORE INTO settings (key, value, at, actor) VALUES ('ai', '{"key":"a.b"}', 'x', 'x')`); return run(...x); };
    const { code, text } = await office(cf, '--yes'); assert.equal(code, 1); assert.match(text, /No new lock was made/); assert.deepEqual(seals(cf), before);
  });
});

describe('a list of Cloudflare', () => {
  /** `n` things in pages of what was asked for; `info` = what the answer says about them. */
  const listOf = async (n, info = () => undefined, { paged = true } = {}) => {
    const all = Array.from({ length: n }, (_, id) => ({ id })); let asked = 0;
    const out = await cloudflare({ key: 'k', account: ACCOUNT, fetchImpl: async (href) => { asked += 1; const q = new URL(href).searchParams, page = Number(q.get('page')), size = Number(q.get('per_page')); return Response.json({ success: true, result: paged ? all.slice((page - 1) * size, page * size) : all, result_info: info(page, size) }); } }).list('/things');
    assert.deepEqual(out, all); return asked;
  };
  test('a full page without `result_info` is not the end', async () => { assert.equal(await listOf(120), 3); assert.equal(await listOf(50), 2); assert.equal(await listOf(49), 1); assert.equal(await listOf(120, (page) => ({ page, per_page: 50 })), 3, 'nor one that does not say how many there are'); });
  test('a service without pages gives the same again: nothing is twice in the list', async () => { for (const n of [0, 50, 60]) await listOf(n, undefined, { paged: false }); });
  /** A service that does not know pages: `n` things, every time in another order and with a field that changes. */
  const shuffled = async (n, { rows = n, info } = {}) => {
    let asked = 0; const all = Array.from({ length: n }, (_, id) => ({ id: `n${id}` }));
    const out = await cloudflare({ key: 'k', account: ACCOUNT, fetchImpl: async () => { asked += 1; const turn = (asked * 7) % n; return Response.json({ success: true, result: [...all.slice(turn), ...all.slice(0, turn)].slice(0, rows).map((x) => ({ ...x, seen_at: asked })), ...(info ? { result_info: info } : {}) }); } }).list('/things');
    assert.deepEqual(out.map((x) => x.id).sort(), all.map((x) => x.id).sort(), 'everything, and nothing twice'); return asked;
  };
  test('a service without pages that answers in another order, with a field that changes: whole, once, and no error', async () => { assert.equal(await shuffled(300), 1); assert.equal(await shuffled(51), 1); assert.equal(await shuffled(50), 2); assert.equal(await shuffled(49), 1); });
  test('a thing that moved to the next page meanwhile is there once; a page that repeats while more is promised is an error', async () => {
    const page = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i })), of = (pages, info) => { let n = 0; return cloudflare({ key: 'k', account: ACCOUNT, fetchImpl: async () => Response.json({ success: true, result: pages[Math.min(n++, pages.length - 1)], result_info: info }) }).list('/things'); };
    assert.deepEqual((await of([page(0, 50), page(49, 11)])).map((x) => x.id), page(0, 60).map((x) => x.id));
    await assert.rejects(of([page(0, 50)], { total_count: 80 }), /same page again, 50 of 80 items, the list is not whole/);
  });
  test('when it is said how many there are, no question more is asked', async () => { assert.equal(await listOf(100, () => ({ total_count: 100 })), 2); assert.equal(await listOf(100, (page) => ({ page, total_pages: 2 })), 2); });
  test('more pages than we read: an error, never a part of the list; exactly as many is fine', async () => {
    assert.equal(await listOf(2500, () => ({ total_count: 2500 })), 50);
    await assert.rejects(listOf(2501, () => ({ total_count: 2501 })), /\/things has more than 2500 items/); await assert.rejects(listOf(2600), /not whole/);
  });
});
