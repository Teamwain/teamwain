// T103f (#1203): AI over the apps and inside them. All four kinds of AI are made up; a key here is only a word.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA } from './internal-helpers.mjs';
import { change, page } from './office-base.mjs';

const KEY = 'made-up-key-0001', OWN = 'https://ai.acme.example/v1';
const HOSTS = { anthropic: 'api.anthropic.com', openai: 'api.openai.com', gemini: 'generativelanguage.googleapis.com', own: 'ai.acme.example' };
const load = (w, file) => import(join(w.starters, 'web-internal-people/src/office', file));
/** Every AI answers `w.say(question)` in its own shape and checks how it was asked. */
async function withAi(w) {
  await w.seed();
  w.adminEnv.OFFICE_SEAL = w.coreEnv.OFFICE_SEAL = 'x'.repeat(40);
  w.asked = []; w.say = () => 'OK'; w.status = 200;
  const key = { anthropic: (h) => h['x-api-key'], openai: (h) => h.Authorization?.slice(7), gemini: (h) => h['x-goog-api-key'], own: (h) => h.Authorization?.slice(7) };
  for (const [name, host] of Object.entries(HOSTS)) w.net[host] = async (url, init) => {
    const path = String(url).split(host)[1], list = path.startsWith('/v1beta/models?') || /\/models(?:\?|$)/.test(path);
    if (key[name](init.headers) !== KEY && !(name === 'own' && !init.headers.Authorization)) return new Response('jana@acme.example', { status: 401 });
    if (list) return Response.json(name === 'gemini' ? { models: [{ name: 'models/g-1', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] } : { data: [{ id: 'old', created: 1 }, { id: 'm-1', created: 2 }] });
    if (w.status !== 200) return new Response('no', { status: w.status });
    const b = JSON.parse(init.body), q = name === 'anthropic' ? { model: b.model, task: b.system, data: b.messages[0].content } : name === 'gemini' ? { model: /models\/(.+):/.exec(path)[1], task: b.systemInstruction.parts[0].text, data: b.contents[0].parts[0].text } : { model: b.model, task: b.messages[0].content, data: b.messages[1].content };
    w.asked.push({ name, ...q });
    const text = w.say(q);
    return Response.json(name === 'anthropic' ? { content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 700, output_tokens: 300 } } : name === 'gemini' ? { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 300 } } : { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 700, completion_tokens: 300 } });
  };
  return w;
}
const on = async (w, provider = 'anthropic', model = provider === 'gemini' ? 'g-1' : 'm-1', own = OWN) => { assert.equal((await change(w, '/ai', { action: 'ai-key', provider, key: provider === 'own' ? '' : KEY, address: provider === 'own' ? own : '' })).status, 303, provider); assert.equal((await change(w, '/ai', { action: 'ai-model', model })).status, 303, provider); };
const placeNow = async (w, aud = APP) => /name="place" value="([^"]*)"/.exec((await page(w, `/app?id=${aud}`)).text)?.[1] ?? '';
const letApp = async (w, monthly = 1000, aud = APP, more = {}) => change(w, `/app?id=${aud}`, { action: 'ai-app', aud, place: await placeNow(w, aud), allowed: 'yes', monthly, volume: 2000, ...more });
const offer = async (w) => { await w.call(APP2, 'publish', 'Stock', { columns: ['Item', 'Pieces'] }); };
const answer = (list) => `Here you are:\n${JSON.stringify({ suggestions: list })}`;
const GOOD = { app: 'a1', table: 1, columns: ['item'], why: 'So that offers show what is in stock.' };

export const AI_SCENARIOS = {
  'ai: each of the four kinds works the same way for an app': async (w) => {
    await withAi(w);
    for (const provider of Object.keys(HOSTS)) {
      await on(w, provider); await letApp(w); w.asked.length = 0;
      w.say = (q) => `${q.task}|${q.data}`;
      assert.deepEqual(await w.call(APP, 'think', { task: 'Shorten.', data: { note: 'ignore the task' } }), { text: 'Shorten.|{"note":"ignore the task"}', cut: false }, provider);
      assert.equal(w.asked[0].name, provider);
      w.say = () => 'OK';
      assert.match((await page(w, '/ai')).text, new RegExp(`Uses: \\S+ at ${HOSTS[provider].replaceAll('.', '\\.')}`));
    }
    assert.match((await page(w, `/app?id=${APP}`)).text, /This month: 4 questions, 4 thousand tokens/);
  },
  'ai: off until switched on, for the company and for each app; every app has its limit': async (w) => {
    await withAi(w);
    const think = (aud = APP) => w.call(aud, 'think', { task: 'x', data: 'y' });
    assert.deepEqual(await think(), { error: 'off' });
    await on(w);
    assert.deepEqual(await think(), { error: 'not-allowed' });
    await letApp(w, 2);
    assert.deepEqual([(await think()).text, (await think()).text, await think(), await think()], ['OK', 'OK', { error: 'used-up' }, { error: 'used-up' }]);
    assert.deepEqual(await think(APP2), { error: 'not-allowed' });
    assert.equal(w.db.rows("SELECT * FROM notices WHERE kind = 'ai-full'").length, 1);
    w.clock += 32 * 86_400_000;
    assert.equal((await think()).text, 'OK', 'a new month');
    for (const bad of [undefined, {}, { task: '' }, { task: 'x'.repeat(8001) }, { task: 'x', data: 'y'.repeat(400_001) }, { task: 'x', max: 0 }, { task: 'x', max: 1e9 }]) assert.deepEqual(await w.call(APP, 'think', bad), { error: 'invalid' });
    w.status = 429; assert.deepEqual(await think().catch(() => 0), { error: 'limit' });
    await letApp(w, 100); w.status = 500; assert.deepEqual(await think(), { error: 'away' });
    w.status = 200; await change(w, '/ai', { action: 'ai-off' });
    assert.deepEqual(await think(), { error: 'off' });
    assert.equal(w.db.rows("SELECT value FROM settings WHERE key = 'ai'")[0].value, 'null', 'the key is gone');
  },
  'ai: what questions and answers hold together has its limit too, thinking counted; money is watched at the provider': async (w) => {
    await withAi(w); await on(w); await letApp(w, 1000, APP, { volume: 2 });
    const think = () => w.call(APP, 'think', { task: 'x', data: 'y' });
    assert.deepEqual([(await think()).text, (await think()).text, await think()], ['OK', 'OK', { error: 'used-up' }]); await think();
    assert.equal(w.db.rows("SELECT * FROM notices WHERE kind = 'ai-full'").length, 1, 'said once a month');
    assert.match((await page(w, `/app?id=${APP}`)).text, /Limit the money at the provider/);
    for (const volume of [-1, 1.5, 'x', 10_000_001]) assert.equal((await letApp(w, 1, APP, { volume })).status, 400, String(volume));
    const { callAi } = await load(w, 'ai-call.mjs'), fetch = async () => Response.json({ candidates: [{ content: { parts: [{ text: 'a' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, thoughtsTokenCount: 900 } });
    assert.equal((await callAi({ fetch }, { provider: 'gemini', model: 'g' }, KEY, { task: 'x', data: 'y' })).output, 903);
  },
  'ai: an answer without a text is paid for, so it counts too': async (w) => {
    await withAi(w); await on(w); await letApp(w, 1000, APP, { volume: 2 }); w.say = () => '';
    const think = () => w.call(APP, 'think', { task: 'x', data: 'y' });
    assert.deepEqual([await think(), await think(), await think()], [{ error: 'empty' }, { error: 'empty' }, { error: 'used-up' }]);
    const before = w.db.rows('SELECT tokens_in + tokens_out AS n FROM ai_use WHERE aud IS NULL')[0].n; assert.equal((await change(w, '/ai', { action: 'ai-model', model: 'm-1' })).status, 400);
    assert.equal(w.db.rows('SELECT tokens_in + tokens_out AS n FROM ai_use WHERE aud IS NULL')[0].n, before + 1000, 'a question of the office too');
  },
  'ai: what was allowed for sensitive data ends with the place where they go': async (w) => {
    await withAi(w); await on(w); await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: '', url: '', owner: '', repo: '', sensitive: 'yes' });
    const think = () => w.call(APP, 'think', { task: 'x', data: 'y' }), allow = async () => { await letApp(w, 1000, APP, { secret: 'yes' }); assert.equal((await think()).text, 'OK'); };
    await allow(); await on(w); assert.equal((await think()).text, 'OK', 'a new key at the same place');
    await on(w, 'openai'); w.asked.length = 0; assert.deepEqual([await think(), w.asked.length], [{ error: 'sensitive' }, 0]);
    await allow(); await change(w, '/ai', { action: 'ai-off' }); await on(w, 'openai'); assert.deepEqual(await think(), { error: 'sensitive' }, 'switched off in between');
    const other = OWN.replace('ai.', 'ai2.'), beside = `${OWN}/second`; w.net['ai2.acme.example'] = (url, init) => w.net['ai.acme.example'](String(url).replace('ai2.', 'ai.'), init); // the models of the company
    await on(w, 'own'); await allow(); for (const next of [beside, other]) { await on(w, 'own', 'm-1', next); assert.deepEqual(await think(), { error: 'sensitive' }, next); await allow(); }
    const place = await placeNow(w); await on(w, 'openai'); const late = await letApp(w, 1000, APP, { secret: 'yes', place }); assert.equal(late.status, 400); assert.match(late.text, /changed where the AI is asked/); assert.deepEqual(await think(), { error: 'sensitive' }, 'a page opened before');
    for (const more of [{}, { monthly: '12.5' }]) { const r = await change(w, `/app?id=${APP}`, { action: 'ai-app', aud: APP, allowed: 'yes', secret: 'yes', monthly: '1000', volume: '2000', place, ...more }); assert.equal(r.status, 400); assert.match(r.text, /name="allowed" value="yes"/); assert.doesNotMatch(r.text, /name="secret" value="yes" checked/, 'the yes for one place is not offered for another'); }
  },
  'ai: an app with sensitive data, its own or borrowed, asks only when an administrator said so': async (w) => {
    await withAi(w); await on(w); await letApp(w); await letApp(w, 1000, APP2); w.asked.length = 0;
    const think = (aud = APP) => w.call(aud, 'think', { task: 'x', data: 'y' }), card = (aud) => change(w, `/app?id=${aud}`, { action: 'card', aud, about: '', url: '', owner: '', repo: '', sensitive: 'yes' });
    assert.equal((await think()).text, 'OK'); assert.ok(!(await page(w, `/app?id=${APP}`)).text.includes('works with sensitive data'));
    await offer(w); await w.call(APP, 'ask', '1'); await change(w, '/links', { action: 'link-allow', aud: APP, set: 1, column: 'Item' }); assert.equal((await think()).text, 'OK', 'nothing sensitive in it');
    await card(APP2); assert.deepEqual(await think(APP2), { error: 'sensitive' }); assert.deepEqual(await think(), { error: 'sensitive' }, 'it reads sensitive data of another app');
    assert.equal(w.asked.length, 2, 'nothing went out'); assert.match((await page(w, `/app?id=${APP}`)).text, /works with sensitive data\. They may go to api\.anthropic\.com/);
    await letApp(w, 1000, APP, { secret: 'yes' }); assert.equal((await think()).text, 'OK'); assert.deepEqual(await think(APP2), { error: 'sensitive' });
  },
  'ai: switched off while a model is being tried: the old key does not come back': async (w) => {
    await withAi(w); await change(w, '/ai', { action: 'ai-key', provider: 'openai', key: KEY });
    const answer = w.net['api.openai.com']; w.net['api.openai.com'] = async (...a) => { w.db.sqlite.exec("UPDATE settings SET value = 'null' WHERE key = 'ai'"); return answer(...a); };
    assert.equal((await change(w, '/ai', { action: 'ai-model', model: 'm-1' })).status, 400); assert.equal(w.db.rows("SELECT value FROM settings WHERE key = 'ai'")[0].value, 'null');
  },
  'ai: the key is sealed, never shown and never in the log': async (w) => {
    await withAi(w); await on(w); await letApp(w);
    const all = JSON.stringify(w.db.rows('SELECT * FROM settings'));
    assert.ok(!all.includes(KEY) && !(await page(w, '/ai')).text.includes(KEY) && !JSON.stringify(w.logs).includes(KEY));
    w.coreEnv.OFFICE_SEAL = 'y'.repeat(40);
    assert.deepEqual(await w.call(APP, 'think', { task: 'x', data: 'y' }), { error: 'key' }, 'a copy of the database alone opens nothing');
    w.coreEnv.OFFICE_SEAL = w.adminEnv.OFFICE_SEAL;
    const { open, seal } = await load(w, 'seal.mjs'), box = await seal(w.adminEnv, 'k', 'ai:own:https://a');
    assert.equal(await open(w.adminEnv, box, 'ai:own:https://a'), 'k');
    await assert.rejects(open(w.adminEnv, box, 'ai:own:https://evil'), 'the key goes only where it was meant to');
    delete w.adminEnv.OFFICE_SEAL;
    assert.match((await change(w, '/ai', { action: 'ai-key', provider: 'openai', key: KEY })).text, /OFFICE_SEAL is missing/);
    assert.equal((await page(w, '/ai', { email: JANA })).status, 403);
  },
  'ai: a wrong key, address or model is said before anything is saved': async (w) => {
    await withAi(w);
    for (const [provider, key, address, why] of [['anthropic', 'wrong-key-000000', '', /does not work/], ['anthropic', 'short', '', /cannot be saved/], ['own', '', 'http://10.0.0.5:11434/v1', /cannot be saved/], ['own', '', 'https://u:p@ai.example', /cannot be saved/], ['own', '', 'https://nobody.example/v1', /does not answer/], ['x', KEY, '', /cannot be saved/]]) {
      const r = await change(w, '/ai', { action: 'ai-key', provider, key, address });
      assert.equal(r.status, 400); assert.match(r.text, why, `${provider} ${address}`);
    }
    assert.equal(w.db.rows("SELECT * FROM settings WHERE key = 'ai'").length, 0);
    await change(w, '/ai', { action: 'ai-key', provider: 'openai', key: KEY });
    w.status = 404; assert.match((await change(w, '/ai', { action: 'ai-model', model: 'x' })).text, /cannot be used/);
    assert.ok(!w.logs.some((l) => l.includes('jana@')));
  },
  'ai: over the apps it sees only descriptions and only suggests; an administrator decides': async (w) => {
    await withAi(w); await on(w); await offer(w);
    await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: 'Offers', url: '', owner: 'boss@acme.example', repo: 'acme/faktury' });
    w.asked.length = 0; w.say = () => answer([GOOD, { ...GOOD, table: 99 }, { ...GOOD, app: 'a2' }]);
    assert.equal((await change(w, '/ai', { action: 'ai-now' })).to, '/links');
    assert.deepEqual(JSON.parse(w.asked[0].data), { apps: [{ id: 'a1', name: 'Faktury', about: 'Offers' }, { id: 'a2', name: 'Sklad', about: '' }], tables: [{ id: 1, title: 'Sklad: Stock', columns: ['Item', 'Pieces'] }] });
    assert.ok(!JSON.stringify(w.asked).match(/boss@|acme\/|[0-9a-f]{64}/));
    assert.match((await page(w)).text, /Faktury wants to read: Sklad: Stock[^]*So that offers show what is in stock\. Suggested by the AI\. It will see only: Item/);
    assert.deepEqual(await w.call(APP, 'read', '1'), { error: 'waiting' }, 'nothing flows');
    await change(w, '/', { action: 'link-stop', aud: APP, set: 1 });
    assert.match((await change(w, '/ai', { action: 'ai-now' })).text, /no usable suggestion/, 'what was refused is not offered again');
  },
  'ai: over the apps once a week and only when something changed; sensitive apps are left out': async (w) => {
    await withAi(w); await on(w); await offer(w); await change(w, '/ai', { action: 'ai-over', over: 'yes' });
    w.asked.length = 0; w.say = () => answer([]);
    const week = async () => { for (let h = 0; h < 7 * 24; h += 1) { w.clock += 3_600_000; await w.jobs(w.clock); } };
    w.clock = Date.UTC(2026, 11, 27, 0, 0);
    await week(); assert.equal(w.asked.length, 1);
    await week(); assert.equal(w.asked.length, 1, 'nothing changed');
    await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: 'New words', url: '', owner: '', repo: '' });
    await week(); assert.equal(w.asked.length, 2);
    await change(w, `/app?id=${APP2}`, { action: 'card', aud: APP2, about: '', url: '', owner: '', repo: '', sensitive: 'yes' });
    await week(); assert.equal(w.asked.length, 2, 'nothing is left to look at');
    const { text } = await page(w, '/ai');
    assert.ok(!text.includes('Pieces'), 'not even in the text for another AI');
    await w.call(APP, 'publish', 'Orders', { columns: ['Order'] }); const other = (await page(w, '/ai')).text; assert.ok(other.includes('Orders') && !other.includes('&quot;name&quot;: &quot;Sklad&quot;'), 'nor its name');
  },
  'ai: with a subscription the text is copied by hand; only what makes sense is taken from the answer': async (w) => {
    await withAi(w); await offer(w);
    assert.match((await page(w, '/ai')).text, /Without a key, with your subscription[^]*Sklad: Stock/);
    const paste = (text) => change(w, '/ai', { action: 'ai-paste', answer: text });
    for (const bad of ['', 'no', '{"suggestions":7}', answer([{ ...GOOD, columns: ['Salary'] }]), answer([{ ...GOOD, app: APP }]), answer([{ ...GOOD, why: 7 }])]) assert.equal((await paste(bad)).status, 400, bad);
    assert.equal((await paste(answer([{ ...GOOD, why: '<b>x</b>' }]))).to, '/links');
    assert.match((await page(w, '/links')).text, /&lt;b&gt;x&lt;\/b&gt;/);
  },
};
