// Scenarios of the jobs an internal app offers (T170, #1372). Part of SCENARIOS in internal-scenarios.mjs. OFFLINE, invented data.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ADMIN_APP, APP2, JANA, OTHER_TEAM, SIGNERS } from './internal-helpers.mjs';

const { ours, theirs } = SIGNERS;
const WATCH = `${'e'.repeat(32)}.access`;
const PATH = '/__teamwain/jobs', HERE = 'https://app.example';
const GOOD = `export const jobs = [
  { id: 'overview', title: 'Weekly overview', secret: 'x', run: async (env) => { env.RAN.push('overview'); return { subject: 'Orders', text: 'Open: 3 < 5\\nWrite to <jana@ucetni.example>', secret: 'x' }; } },
  { id: 'quiet', title: 'Nothing to say', run: (env) => { env.RAN.push('quiet'); return null; } },
];`;

/** The lock of `w` (its own, maybe broken copy) with another app behind it. -> ask(path, { claims, signer, token, method, body, origin }) */
async function withApp(w, code) {
  const dir = mkdtempSync(join(tmpdir(), 't170-'));
  try {
    cpSync(join(w.starters, 'web-internal', 'src'), dir, { recursive: true });
    writeFileSync(join(dir, 'app.mjs'), `export const handleApp = async (request, env) => { env.SERVED.push(request.method); return new Response('THE APP'); };\n${code}`);
    const { default: worker } = await import(pathToFileURL(join(dir, 'index.mjs')).href);
    Object.assign(w.appEnv, { WATCH_ID: WATCH, RAN: [], SERVED: [] });
    return async (path = PATH, { claims, signer = ours, token, method = 'GET', body, origin } = {}) => {
      const jwt = token === undefined ? await signer.sign(machine(w, claims)) : token;
      const init = { method, body: body === undefined || typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body), duplex: 'half', headers: { ...(jwt && { 'Cf-Access-Jwt-Assertion': jwt }), ...(origin && { Origin: origin }) } };
      const res = await w.during(() => worker.fetch(new Request(`${HERE}${path}`, init), w.appEnv));
      const text = await res.text();
      return { status: res.status, text, json: () => JSON.parse(text), headers: res.headers };
    };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
/** What Cloudflare signs for the machine of the company. */
const machine = (w, extra) => ({ ...w.appClaims({ common_name: WATCH, sub: '' }), email: undefined, ...extra });
const start = (id, more) => ({ method: 'POST', body: { id }, ...more });
const isLocked = (res, why) => { assert.equal(res.status, 403, why); assert.match(res.text, /<h1>Locked<\/h1>/, why); };
/** Neither the list nor a start gets through. */
async function shut(w, ask, more, why) {
  isLocked(await ask(PATH, more), `${why}: list`);
  isLocked(await ask(PATH, start('overview', more)), `${why}: start`);
  isLocked(await ask(PATH, start('overview', { origin: HERE, ...more })), `${why}: start from the address of the app`);
  assert.deepEqual(w.appEnv.RAN, [], `${why}: nothing ran`);
}
const oneJob = (run, title = "'T'") => `export const jobs = [{ id: 'a', title: ${title}, run: ${run} }];`;

export const JOBS = {
  'jobs: the machine of the company sees them and starts one': async (w) => {
    const ask = await withApp(w, GOOD), list = await ask();
    assert.deepEqual([list.status, list.json()], [200, { jobs: [{ id: 'overview', title: 'Weekly overview' }, { id: 'quiet', title: 'Nothing to say' }] }]);
    assert.equal(list.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(w.appEnv.RAN, []);
    const one = await ask(PATH, start('overview'));
    assert.deepEqual([one.status, one.json()], [200, { result: { subject: 'Orders', text: 'Open: 3 < 5\nWrite to <jana@ucetni.example>' } }]);
    assert.deepEqual((await ask(PATH, start('quiet', { origin: HERE }))).json(), { result: null });
    assert.deepEqual([w.appEnv.RAN, w.appEnv.SERVED], [['overview', 'quiet'], []]);
  },
  'jobs: a signed-in person gets the app, never the jobs': async (w) => {
    const ask = await withApp(w, GOOD);
    for (const claims of [{ email: JANA, common_name: undefined }, { email: JANA }]) {
      assert.equal((await ask(PATH, { claims })).text, 'THE APP');
      assert.equal((await ask(PATH, start('overview', { claims, origin: HERE }))).text, 'THE APP');
      isLocked(await ask(PATH, start('overview', { claims })), 'a write of a person without Origin');
    }
    await shut(w, ask, { claims: { email: 'nobody@else.example' } }, 'a person who is not on the list');
    assert.deepEqual(w.appEnv.RAN, []);
  },
  'jobs: another machine, another company, nobody': async (w) => {
    const ask = await withApp(w, GOOD);
    await shut(w, ask, { token: null }, 'no sign-in');
    await shut(w, ask, { token: 'a.b.c' }, 'garbage');
    await shut(w, ask, { claims: { common_name: `${'f'.repeat(32)}.access` } }, 'another machine');
    await shut(w, ask, { claims: { common_name: undefined } }, 'a machine without a name');
    await shut(w, ask, { signer: theirs, claims: { iss: `https://${OTHER_TEAM}` } }, 'another company');
    await shut(w, ask, { claims: { iss: `https://${OTHER_TEAM}` } }, 'another issuer');
    await shut(w, ask, { claims: { type: 'org' } }, 'another kind of token');
    await shut(w, ask, { token: await theirs.sign(machine(w), { kid: 'ours' }) }, 'a foreign key under our key name');
    await shut(w, ask, { token: await ours.sign(machine(w), { alg: 'none' }) }, 'no algorithm');
  },
  'jobs: a sign-in for another app': async (w) => {
    const ask = await withApp(w, GOOD);
    for (const aud of [[APP2], APP2, [ADMIN_APP], [], undefined, [w.appEnv.ACCESS_AUD, APP2]]) await shut(w, ask, { claims: { aud } }, JSON.stringify(aud) ?? 'no app');
  },
  'jobs: an expired sign-in': async (w) => {
    const ask = await withApp(w, GOOD);
    for (const claims of [{ exp: w.sec() }, { exp: w.sec() - 1 }, { exp: undefined }, { nbf: w.sec() + 3600 }]) await shut(w, ask, { claims }, JSON.stringify(claims));
  },
  'jobs: no machine set up': async (w) => {
    const ask = await withApp(w, GOOD);
    for (const id of [undefined, '']) for (const common_name of [undefined, '', 'undefined', WATCH]) { w.appEnv.WATCH_ID = id; await shut(w, ask, { claims: { common_name } }, `${id} ${common_name}`); }
    w.appEnv.WATCH_ID = WATCH;
    for (const aud of [undefined, null, '', 'SET_ACCESS_AUD']) { w.appEnv.ACCESS_AUD = aud; for (const more of [{}, { token: null }]) await shut(w, ask, more, `number of the app: ${aud}`); isLocked(await ask('/__teamwain/health', { token: null }), `health: ${aud}`); }
  },
  'jobs: a page of another site cannot ask': async (w) => {
    const ask = await withApp(w, GOOD);
    for (const origin of ['https://evil.example', 'null', 'http://app.example', 'https://app.example.evil.example']) { isLocked(await ask(PATH, { origin }), origin); isLocked(await ask(PATH, start('overview', { origin })), origin); }
    assert.deepEqual(w.appEnv.RAN, []);
  },
  'jobs: only this very address, GET starts nothing, other methods are locked': async (w) => {
    const ask = await withApp(w, GOOD);
    for (const path of ['?id=overview', '?id=quiet#x']) assert.equal((await ask(PATH + path)).json().jobs.length, 2);
    for (const path of ['/', '/api/me', `${PATH}/`, `${PATH}/overview`, '/__teamwain/', '/__TEAMWAIN/JOBS', '/__teamwain%2fjobs']) { isLocked(await ask(path), path); isLocked(await ask(path, start('overview')), path); }
    assert.equal((await ask(PATH, { method: 'HEAD' })).status, 403);
    for (const method of ['PUT', 'PATCH', 'DELETE', 'OPTIONS']) isLocked(await ask(PATH, start('overview', { method })), method);
    assert.deepEqual([w.appEnv.RAN, w.appEnv.SERVED], [[], []]);
  },
  'jobs: an unknown job, a broken question and a big one start nothing': async (w) => {
    const ask = await withApp(w, GOOD);
    for (const id of ['other', '', 'Overview', '__proto__', 'length', '0', 0, null, undefined, ['overview'], { id: 'overview' }]) assert.deepEqual([(await ask(PATH, start(id))).status, (await ask(PATH, start(id))).json()], [404, { error: 'unknown-job' }], JSON.stringify(id));
    for (const body of [undefined, '', 'null', 'overview', '{']) { const res = await ask(PATH, { method: 'POST', body }); assert.deepEqual([res.status, res.json()], [400, { error: 'bad-question' }], String(body)); }
    const broken = await ask(PATH, { method: 'POST', body: new ReadableStream({ pull(c) { c.error(new Error('gone')); } }) });
    assert.equal(broken.status, 400, 'the question did not arrive whole');
    const big = await ask(PATH, { method: 'POST', body: { id: 'overview', more: 'x'.repeat(1024) } });
    assert.deepEqual([big.status, big.json()], [413, { error: 'too-big' }]);
    assert.deepEqual(w.appEnv.RAN, []);
  },
  'jobs: an app without them is as before': async (w) => {
    const ask = await withApp(w, '');
    await shut(w, ask, {}, 'the machine');
    assert.equal((await ask(PATH, { claims: { email: JANA } })).text, 'THE APP');
    assert.deepEqual((await ask('/__teamwain/health')).json(), { ok: true, version: '' });
  },
  'jobs: a wrong list gives a fixed word and nothing of it runs': async (w) => {
    const job = (extra = '', id = 'a') => `{ id: '${id}', title: 'T', run: (env) => { env.RAN.push(1); return null; }, ${extra} }`;
    const five = ['a', 'b', 'c', 'd', 'e'].map((id) => job('', id));
    assert.equal((await (await withApp(w, `export const jobs = [${five}];`))()).json().jobs.length, 5);
    assert.deepEqual((await (await withApp(w, 'export const jobs = [];'))()).json(), { jobs: [] });
    const wrong = { 'six jobs': `[${five}, ${job('', 'f')}]`, 'the same id twice': `[${job()}, ${job()}]`, 'no list': 'null', 'one job without the list': job(), 'a function': '() => []', 'a number': '[1, null]', 'no run': `[${job('run: 1')}]`, 'no title': `[${job('title: " "')}]`, 'a long title': `[${job('title: "x".repeat(121)')}]`, 'a title over two lines': `[${job('title: "a\\nb"')}]`, 'HTML in a title': `[${job('title: "<img src=x>"')}]`, 'a wrong id': `[${job('', 'A b')}]`, 'a long id': `[${job('id: "a".repeat(41)')}]`, 'an id that is no text': `[${job('id: 1')}]`, 'a failing list': "[{ get id() { throw new Error('PRIVATE'); } }]" };
    for (const [why, code] of Object.entries(wrong)) {
      const ask = await withApp(w, `export const jobs = ${code};`);
      for (const res of [await ask(), await ask(PATH, start('a'))]) assert.deepEqual([res.status, res.text], [500, '{"error":"bad-jobs"}'], why);
      assert.deepEqual(w.appEnv.RAN, [], why);
    }
  },
  'jobs: a crash or a wrong result gives a fixed word, the reason stays in the log': async (w) => {
    const run = async (code) => { const res = await (await withApp(w, oneJob(code)))(PATH, start('a')); return [res.status, res.text]; };
    for (const code of ["() => { throw new Error('PRIVATE'); }", "async () => { throw new Error('PRIVATE'); }"]) {
      w.logs.length = 0; assert.deepEqual(await run(code), [500, '{"error":"failed"}']);
      assert.match(w.logs.join(), /PRIVATE/);
    }
    const result = (subject, text) => `() => ({ subject: ${subject}, text: ${text} })`;
    assert.equal((await run(result('"x".repeat(120)', '"x".repeat(10_000)')))[0], 200);
    for (const [subject, text] of [['"x".repeat(121)', '"x"'], ['"a\\r\\nBcc: x"', '"x"'], ['""', '"x"'], ['1', '"x"'], ['"x"', '"x".repeat(10_001)'], ['"x"', '" "'], ['"x"', '["x"]'], ['"x"', '"a <b>x</b>"'], ['"x"', '"<img src=x"'], ['"x"', '"</p>"'], ['"x"', '"<x:y onclick=z>"'], ['"<b>x</b>"', '"x"'], ['"x"', '"<!-- x"']]) assert.deepEqual(await run(result(subject, text)), [500, '{"error":"bad-result"}'], `${subject} ${text}`);
    assert.equal((await run(result('"x"', '"See <https://acme.example/x> or <jana@ucetni.example>"')))[0], 200, 'an address is no HTML');
    assert.deepEqual(await run("function () { return { subject: this.title, text: this.id }; }"), [200, '{"result":{"subject":"T","text":"a"}}'], 'a job may use its own fields');
    assert.equal((await run('() => {}'))[0], 500, 'a forgotten return is not "nothing to send"');
  },
  'jobs: one that never ends is given up': async (w) => {
    const ask = await withApp(w, oneJob('() => new Promise(() => {})')), waiting = new Promise((resolve) => { setTimeout(resolve, 1000, { status: 0, text: 'still waiting' }); });
    w.hurry = true; // the 20 s limit passes at once
    const res = await Promise.race([ask(PATH, start('a')), waiting]);
    assert.deepEqual([res.status, res.text], [500, '{"error":"too-late"}']);
    assert.match(w.logs.join(), /job a: not finished in 20000 ms/);
  },
};
