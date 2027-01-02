// T135 (#1291): the wizard asks for the watch of a finished app: once, after the person is signed out, and never holds the answer. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { offerWatch, WATCH_APP_LABEL } from '../../../worker/src/solo-watch.mjs';
import { harness, signIn } from './worker-harness.mjs';
import { json, wiz } from './helpers.mjs';

describe('the wizard asks for the watch', () => {
  const issue = (deploy) => ({ number: 1, title: '[teamwain:start] Install teamwain', user: { login: 'alice' }, body: `### Deployment\n\n${deploy}\n` });
  /** `labels` = what the project has; the answers of the shared harness stay as they are. */
  async function finish({ on = 'on', only = '', deploy = 'pages', priv = false, kv, labels = new Set(), secretExists = true, hang = false } = {}) {
    const h = harness({ gh: { issues: [issue(deploy)], configExists: true, secretExists, private: priv }, env: { SOLO_WATCH: on, SOLO_WATCH_ONLY: only } }), inner = h.github.fetch, writes = [], order = [];
    if (kv) for (const [k, v] of kv) h.kv.store.set(k, v);
    const { createApp } = await import('../../../worker/src/app.mjs');
    const fetch = async (url, init = {}) => {
      const m = /\/repos\/alice\/shop\/labels(?:\/(.+))?$/.exec(String(url));
      if (/\/applications\/[^/]+\/token$/.test(String(url)) && init.method === 'DELETE') order.push('sign-out');
      if (!m) return inner(url, init);
      order.push('label');
      if (hang) return new Promise(() => {}); // not even the abort ends it
      if (init.method === 'POST') { const { name } = JSON.parse(init.body); writes.push(name); labels.add(name); return new Response(JSON.stringify({ name }), { status: 201 }); }
      return new Response('{}', { status: labels.has(decodeURIComponent(m[1])) ? 200 : 404 });
    };
    const made = createApp({ fetch, kv: h.kv, sink: { log() {} }, sleep: async () => {}, limits: { general: async () => true, desk: async () => true } });
    const { token } = await signIn(h);
    const res = await made(new Request('https://api.example.test/api/projects/shop/progress', { headers: { Origin: h.env.WIZARD_ORIGIN, Authorization: `Bearer ${token}`, 'CF-Connecting-IP': '203.0.113.9' } }), h.env);
    return { body: await res.json(), writes, order, labels, mark: [...h.kv.store].filter(([k]) => k.startsWith('solo:')) };
  }
  test('a finished public web app gets the label once; deleted, it does not come back', async () => {
    const first = await finish();
    assert.deepEqual([first.body.watch, first.writes], [true, [WATCH_APP_LABEL]]);
    const again = await finish({ kv: first.mark });
    assert.deepEqual([again.body.watch, again.writes], [undefined, []]);
    assert.equal((await finish({ kv: first.mark, labels: new Set([WATCH_APP_LABEL]) })).body.watch, true);
  });
  test('the person is signed out first, and a call that hangs does not hold the answer', async () => {
    assert.deepEqual((await finish()).order, ['sign-out', 'label', 'label']);
    const from = Date.now(), r = await finish({ hang: true });
    assert.ok(Date.now() - from < 10_000); assert.deepEqual([r.order, r.body.watch, r.body.steps.every((x) => x.state === 'done'), r.mark], [['sign-out', 'label'], undefined, true, []]);
  });
  test('after the limit nothing more is written, whichever step was late', async () => {
    for (const late of ['get', 'mint', 'put']) {
      let free; const gate = new Promise((ok) => { free = ok; }), wrote = [];
      const kv = { get: async () => { if (late === 'get') await gate; return null; }, put: async () => { wrote.push('mark'); if (late === 'put') await gate; } };
      const fetch = async (_, init = {}) => { if (init.method === 'POST') wrote.push('label'); return new Response('{}', { status: 404 }); };
      const what = { repo: { id: 1, private: false }, body: issue('pages').body, readToken: 'r', mintWrite: async () => { if (late === 'mint') await gate; return 'w'; } };
      assert.equal(await offerWatch({ env: { SOLO_WATCH: 'on' }, fetch, kv, target: { owner: 'a', name: 'b' } }, what, 20), false);
      free(); await new Promise((ok) => { setTimeout(ok, 20); });
      assert.deepEqual(wrote, late === 'put' ? ['mark'] : [], late);
    }
  });
  test('off, private, a tool, or not finished yet: no label and the same answer as before', async () => {
    for (const o of [{ on: 'off' }, { priv: true }, { deploy: 'none' }, { secretExists: false }]) {
      const r = await finish(o);
      assert.deepEqual([Object.keys(r.body), r.writes, r.mark], [['steps', 'pulpitUrl'], [], []], JSON.stringify(o));
    }
  });
  test('T284: in the trial only a project of the list is offered the label', async () => {
    const listed = await finish({ on: 'trial', only: 'someone/else, Alice/Shop' });
    assert.deepEqual([listed.body.watch, listed.writes], [true, [WATCH_APP_LABEL]]);
    for (const only of ['', 'alice/shop2', 'someone/shop', 'shop']) {
      const r = await finish({ on: 'trial', only });
      assert.deepEqual([r.body.watch, r.writes, r.order, r.mark], [undefined, [], ['sign-out'], []], only);
    }
  });
  test('the last page says it in one sentence and leads to the label, in every language; without the word of the server nothing', () => {
    const M = wiz('model'), R = wiz('render'), steps = ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' }));
    for (const l of wiz('langs').LANGS) {
      const cat = json(`locales/${l}/wizard.json`), page = (watch) => R.render({ ...M.initialState(l), screen: 'building', login: 'alice', ai: { choice: 'claude', window: 'day' }, project: { name: 'shop', started: 'shop', lookup: { private: false } }, progress: { steps, pulpitUrl: '', ...(watch === undefined ? {} : { watch }) } }, cat, { claudeUrl: '' });
      const out = page(true);
      assert.ok(out.includes(R.esc(cat['building.done.watch'])), l); assert.equal(out.split('id="app-watch"').length, 2, l);
      assert.ok(out.includes(`href="https://github.com/alice/shop/labels?q=${encodeURIComponent(WATCH_APP_LABEL)}"`), l); assert.ok(out.includes(WATCH_APP_LABEL), l);
      for (const none of [undefined, false, 'yes']) assert.ok(!page(none).includes('app-watch'), l);
    }
  });
});
