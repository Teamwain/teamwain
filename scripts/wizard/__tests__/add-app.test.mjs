// T73f (#844): "I already have a file" in the glue: wizard/js/app.js with the real screens (predat.js) in a fake browser, so CI (no browser there) guards the switch, the way back, the language lock and the picked file.
// Every protection is also run on a MUTANT with it switched off, where the check must fail. In a real browser: add-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { redactSecrets } from '#core/redact/index.mjs';
import { json, mutant, source, wiz, CLOSED_LINKS, stepsCfg, CLOSED_SIDE } from './helpers.mjs';

const en = json('locales/en/wizard.json');
const LOOK = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected' };
const DONE = { ...LOOK, private: true, installed: true, aiConnected: true };
const DRAFT = { solo: true, screen: 'project', projectName: 'sklad', build: { kind: 'web', description: 'Hlídat sklad' } };
const settle = () => new Promise((ok) => { setTimeout(ok, 15); });
const element = () => { const n = { on: {}, attrs: {}, nodes: [], textContent: '', append: (...c) => n.nodes.push(...c), setAttribute: (k, v) => { n.attrs[k] = v; }, getAttribute: (k) => n.attrs[k] ?? null, addEventListener: (k, f) => { n.on[k] = f; }, remove() {}, querySelector: () => null, contains: () => false, focus() {} }; return n; };
const text = (n) => [n.textContent, ...n.nodes.map(text)].join(' ');

/** The wizard after its start. `draft` null = an empty storage; `on` = `handover` of config.json; `cut` = [from, to] in app.js; `script` = predat.js; `demo` = a sending succeeds without a call. */
async function boot({ draft = DRAFT, on = true, look = DONE, progress = { steps: [] }, cut, demo = false, script = wiz('predat'), hours = true, office = false, hash = '', lang = 'en' } = {}) {
  const seen = { lookups: [], paints: 0, frames: [], closed: 0 }, handlers = {}, waits = new Map();
  let html = '', box = null, ids = 0, stored = draft && JSON.stringify(draft);
  const root = Object.assign(element(), { addEventListener: (type, fn) => { handlers[type] = fn; } });
  Object.defineProperty(root, 'innerHTML', { get: () => html, set: (v) => { html = v; seen.paints += 1; box = v.includes('id="add-box"') ? Object.assign(element(), { ownerDocument: { createElement: element } }) : null; } });
  const langs = [Object.assign(element(), { attrs: { 'data-lang-select': '' }, disabled: false })];
  const api = {
    handover: async () => ({ token: 't' }), endHandover: async () => {}, demo, hasSession: () => true, me: async () => ({ login: 'jana' }), loginUrl: () => '/api/login', startUrl: () => '/start', mine: async () => { throw Object.assign(new Error('404'), { status: 404 }); }, createProject: async () => { seen.created = (seen.created ?? 0) + 1; return {}; }, progress: async () => progress,
    lookup: async (name) => { seen.lookups.push(name); return typeof look === 'function' ? look(name) : look; },
  };
  const store = { getItem: (k) => (k === 'teamwain.wizard.draft' ? stored : null), setItem: (k, v) => { if (k === 'teamwain.wizard.draft') stored = v; }, removeItem() {} };
  const doc = { getElementById: (id) => (id === 'app' ? root : id === 'add-box' ? box : id === 'file-box' ? null : element()), querySelectorAll: () => langs, addEventListener() {}, documentElement: {}, activeElement: null };
  const win = {
    WizardModel: wiz('model'), WizardLangs: wiz('langs'), WizardPages: wiz('pages'), WizardConnections: CLOSED_LINKS, WizardSide: CLOSED_SIDE, WizardDefaults: wiz('defaults'), WizardPlan: wiz('plan'), WizardOffice: wiz('office'), WizardPlanDesk: { createDesk: () => ({ plan: async () => ({ state: 'none' }) }) }, WizardSky: wiz('sky'), WizardDraft: wiz('draft'), WizardProject: wiz('project'), WizardOwner: wiz('owner'), WizardMake: wiz('make'), WizardRender: wiz('render'), WizardApi: { createApi: () => api }, WizardAdvisor: { createAdvisor: () => ({ parse: async () => ({ ok: true }) }) }, WizardNoToken: wiz('notoken'), WizardServer: wiz('server'), WizardIdeas: wiz('ideas'), WizardBuild: wiz('build'), WizardInvite: wiz('invite'),
    WizardFirstFile: wiz('first-file'), WizardHandOver: script, WizardFileFrame: { mount: (b, o) => { seen.frames.push(o); return () => { seen.closed += 1; }; } },
    location: { hash, pathname: '/', search: '' }, history: { replaceState() {} }, addEventListener() {}, scrollTo() {}, sessionStorage: store, localStorage: store,
  };
  const src = source('js/app.js');
  if (cut) assert.equal(src.split(cut[0]).length, 2, `mutation anchor must occur once: ${cut[0]}`);
  runInNewContext(cut ? src.replace(...cut) : src, {
    window: win, document: doc, navigator: { language: lang }, Intl, Date, String, Array, Object, JSON, Math, setInterval: () => 1, clearInterval() {},
    fetch: async (url) => ({ ok: true, json: async () => (url === 'config.json' ? { ...stepsCfg(), handover: on, hours, officeSetup: office } : json(url)) }),
    setTimeout: (fn, ms, ...a) => { waits.set(++ids, () => fn(...a)); return ids; }, clearTimeout: (id) => waits.delete(id),
  });
  await settle();
  return {
    seen, langs, waits, html: () => html, box: () => box, draft: () => JSON.parse(stored),
    click: async (action) => { handlers.click({ target: { closest: () => ({ getAttribute: () => action }) } }); await settle(); },
    type: async (name, value, type = 'input', el = {}) => { handlers[type]({ type, target: { type: 'text', value, getAttribute: () => name, ...el } }); await settle(); },
    pause: async () => { const all = [...waits.values()]; waits.clear(); all.forEach((fn) => fn()); await settle(); },
  };
}
/** The check passes on the real script and fails on the mutant of app.js. */
const guarded = async (check, from, to) => { await check(); await assert.rejects(check([from, to]), assert.AssertionError); };
const onScreen = (p, id) => assert.ok(p.html().includes(`id="screen-${id}"`), `${id}: ${p.html().slice(0, 300)}`);

describe('the switch', () => {
  test('anything but exactly `true` in config.json: no choice, no card, no check while typing, no way to the screen from an old draft', async () => {
    await guarded(async (cut) => {
      for (const on of [false, 'true', null]) {
        const p = await boot({ on, cut, draft: { ...DRAFT, screen: 'file', hasFile: true } });
        assert.ok(!p.html().includes('screen-file'));
        const q = await boot({ on, cut });
        assert.doesNotMatch(q.html(), /add-file/);
        const before = q.seen.lookups.length;
        await q.type('repoName', 'jiny');
        assert.equal(q.waits.size, 0);
        assert.equal(q.seen.lookups.length, before);
        await q.click('add-file');
        assert.ok(!q.html().includes('screen-file'));
        assert.equal(q.seen.frames.length, 0);
      }
    }, 'c.handover === true && ', '');
  });
});

describe('a person who came back', () => {
  test('with an empty storage: after the name is typed the project is looked up and the way into it and to the file is there', async () => {
    await guarded(async (cut) => {
      const p = await boot({ draft: null, cut });
      onScreen(p, 'build');
      await p.click('came-back');
      onScreen(p, 'project');
      for (const name of ['s', 'skl', 'sklad']) await p.type('repoName', name);
      assert.deepEqual(p.seen.lookups, [], 'not after every letter');
      await p.pause();
      assert.deepEqual(p.seen.lookups, ['sklad']);
      assert.match(p.html(), /class="btn main" data-action="open-named"/); assert.match(p.html(), /class="btn" data-action="add-file"/); // T261: first what waits in it
    }, 'typing = setTimeout(startPolling, TYPING_MS, pollLookup)', 'typing = null');
  });
  test('T73i (#887): a late answer about the name typed before does not replace the newer one: neither a result nor an expired sign-in', async () => {
    const check = (settleOld) => async (cut) => {
      const old = {};
      const p = await boot({ cut, look: (name) => (name === 'sklad' ? new Promise((ok, no) => { Object.assign(old, { ok, no }); }) : DONE) });
      await p.type('repoName', 'jiny'); await p.pause();
      assert.deepEqual(p.seen.lookups, ['sklad', 'jiny']);
      const before = p.html();
      assert.match(before, /data-action="add-file"/);
      settleOld(old);
      await settle();
      assert.equal(p.html(), before);
    };
    const guard = "if (state.screen !== 'project' || state.project.name !== name) return;\n      var p = state.project;\n      ";
    const open = guard.replace(' || state.project.name !== name', '');
    await guarded(check((old) => old.ok({ ...LOOK, exists: false })), `${guard}p.lookup = r;`, `${open}p.lookup = r;`);
    await guarded(check((old) => old.no(Object.assign(new Error('401'), { status: 401 }))), `${guard}// never`, `${open}// never`);
  });
  test('T100b: the same answer again does not repaint the page', async () => {
    await guarded(async (cut) => {
      const p = await boot({ cut, look: { ...LOOK, appInstalled: false } });
      const { paints } = p.seen;
      await p.click('open-install');
      assert.equal(p.seen.lookups.length, 2);
      assert.ok(p.seen.paints <= paints + 1, 'once for the press');
      await p.click('open-install');
      assert.equal(p.seen.paints, paints);
    }, 'if (JSON.stringify(p) !== before) paint();', 'paint();');
  });
  test('a bad name or a screen that was left asks nothing', async () => {
    const p = await boot({ draft: null });
    await p.click('came-back');
    await p.type('repoName', 'a b');
    assert.equal(p.waits.size, 0);
    await p.type('repoName', 'sklad');
    await p.click('back');
    assert.equal(p.waits.size, 0);
  });
  test('the idea of another project of this tab is not filled in; the one confirmed for this project is, also after a reload', async () => {
    const idea = async (p) => { await p.click('add-file'); return p.seen.frames.at(-1).idea; };
    /** The way of a new person: the idea, the project, the installation starts. */
    const written = async (cut) => {
      const p = await boot({ cut, draft: null, look: (name) => (name === 'jiny' ? DONE : LOOK), progress: { steps: [] } });
      await p.type('description', 'Hlídat sklad'); await p.click('switch-owner');
      await p.click('next');
      onScreen(p, 'project');
      await p.type('repoName', 'sklad'); await p.pause();
      await p.click('next');
      onScreen(p, 'building');
      return p;
    };
    const p = await written();
    assert.equal(await idea(await boot({ draft: p.draft() })), 'Hlídat sklad');
    assert.equal(await idea(await boot({ draft: { ...p.draft(), screen: 'project', projectName: 'jiny' } })), '');
    await guarded(async (cut) => { const q = await written(cut); assert.equal(q.draft().ideaFor, 'sklad'); }, "state.ideaFor = name;", '');
  });
  test('T100b: a name that was only typed never starts an installation, however ready that project is; after GitHub was asked the page goes on by itself', async () => {
    await guarded(async (cut) => {
      const p = await boot({ cut, look: LOOK });
      await p.type('repoName', 'jiny'); await p.pause();
      onScreen(p, 'project');
      assert.match(p.html(), /class="btn main" data-action="next"/);
      assert.equal(p.seen.created, undefined);
    }, 'var on = p.waiting || M.isStarted(state);', 'var on = true;');
    let ready = false;
    const q = await boot({ look: () => ({ ...LOOK, appInstalled: ready, installUrl: 'https://github.com/apps/x' }), progress: { steps: [] } });
    ready = true;
    await q.click('open-install');
    onScreen(q, 'building');
    assert.equal(q.seen.created, 1);
  });
});

describe('a picked file or a written wish', () => {
  test('T92r (#1052): the language of the app gets with a file into the task for the AI, among the words of the person and not the data of the file; T89g (#1077): not into a project they came back to', async (t) => {
    const L = wiz('langs'), build = { description: 'Ferie' }, sent = [];
    t.mock.method(globalThis, 'fetch', async (url, i) => { sent.push(JSON.parse(i.body)); return new Response('{"number":1}', { status: 201 }); });
    await guarded(async (cut) => {
      for (const lang of L.LANGS) for (const [ideaFor, idea] of [['sklad', 'Ferie'], ['', '']] /* set up in this tab, came back */) {
        const p = await boot({ cut, lang, draft: { ...DRAFT, build, hasFile: true, ideaFor } });
        await p.click('add-file');
        const texts = json(`locales/${L.projectLang(lang)}/wizard.json`), page = json(`locales/${lang}/wizard.json`), tr = (k, v) => page[k].replace('{text}', v?.text);
        const text = wiz('soubor').composeText({ idea: p.seen.frames[0].idea, use: 'Kusy', pain: '', description: 'DATA' }, { redactSecrets }, tr);
        p.seen.frames[0].onApproved({ text, consent: { at: 'T', lang, items: [] } });
        await settle();
        const note = L.PROJECT_LANGS.includes(lang) || !ideaFor ? '' : `(App language: ${L.LANG_NAMES[lang]}, ${lang})`, full = [idea, note].filter(Boolean).join(' ');
        const said = [full && tr('file.text.idea', { text: full }), tr('file.text.use', { text: 'Kusy' })].filter(Boolean).join('\n');
        assert.ok(sent.at(-1).body.includes(`**${texts['handover.said']}**\n\n\`\`\`text\n${said}\n\`\`\``), `${lang}: ${sent.at(-1).body}`);
      }
    }, 'R.makeTr(dicts[L.projectLang(state.lang)] || dicts.en)', 'R.makeTr(dicts[state.lang] || dicts.en)');
  });
  test('T92s (#1053): a wish written instead of the promised file says the language of the app too; in cs, de and en, and into a project the person came back to (T89g), it is sent as it was written', async (t) => {
    const L = wiz('langs'), sent = [];
    t.mock.method(globalThis, 'fetch', async (url, i) => { sent.push(JSON.parse(i.body)); return new Response('{"number":1}', { status: 201 }); });
    const check = async ({ cut, script }) => {
      for (const lang of L.LANGS) for (const ideaFor of ['sklad', '']) {
        const p = await boot({ cut, script, lang, draft: { ...DRAFT, build: { description: 'Ferie' }, hasFile: true, ideaFor } });
        await p.click('add-wish');
        const all = p.box().nodes, label = json(`locales/${lang}/wizard.json`)['handover.wish.send'];
        all.find((n) => n.attrs.id === 'wish').value = ' Hlídat sklad ';
        all.find((n) => n.textContent === label).on.click(); await settle();
        const note = L.PROJECT_LANGS.includes(lang) || !ideaFor ? '' : ` (App language: ${L.LANG_NAMES[lang]}, ${lang})`;
        assert.ok(sent.at(-1).body.includes(`\`\`\`text\nHlídat sklad${note}\n\`\`\``), `${lang}: ${sent.at(-1).body}`);
      }
    };
    await guarded((cut) => check({ cut }), 'return M.noteHere(state);', "return '';");
    await assert.rejects(check({ script: mutant('predat', "text: text + (o.langNote || '')", 'text') }), assert.AssertionError);
  });
  test('a repaint does not throw it away', async () => {
    await guarded(async (cut) => {
      const p = await boot({ cut });
      await p.click('add-file');
      const { paints } = p.seen, box = p.box();
      assert.equal(p.seen.frames.length, 1);
      await p.type('aiChoice', 'claude', 'change');
      assert.equal(p.seen.paints, paints);
      assert.equal(p.box(), box);
    }, 'if ((!add || !add.live()) && !', 'if (!');
  });
  test('the language cannot be switched while it is on the screen', async () => {
    await guarded(async (cut) => {
      const p = await boot({ cut });
      assert.deepEqual(p.langs.map((b) => b.disabled), [false]);
      await p.click('add-file');
      assert.deepEqual(p.langs.map((b) => b.disabled), [true]);
      await p.click('back');
      assert.deepEqual(p.langs.map((b) => b.disabled), [false]);
    }, 'b.disabled = !!add && add.live() || !!first && first.picking();', 'b.disabled = false;');
  });
  test('"Back" closes it and leads where the person came from', async () => {
    const steps = ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' }));
    await guarded(async (cut) => {
      const p = await boot({ cut });
      await p.click('add-file'); await p.click('back');
      onScreen(p, 'project');
      assert.equal(p.seen.closed, 1);
      const q = await boot({ cut, look: LOOK, progress: { steps }, draft: { ...DRAFT, screen: 'ai', aiWindow: '8-18' } });
      onScreen(q, 'building');
      await q.click('add-wish'); await q.click('back');
      onScreen(q, 'building');
    }, "go(state.progress ? 'building' : 'project')", 'step(-1)');
  });
  test('the installation ended the sign-in: the person signs in first and the server is not even asked', async () => {
    const steps = ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' }));
    await guarded(async (cut) => {
      const p = await boot({ cut, look: LOOK, progress: { steps }, draft: { ...DRAFT, screen: 'ai', aiWindow: '8-18' } });
      const before = p.seen.lookups.length;
      await p.click('add-file');
      assert.match(p.html(), /id="screen-file".*data-action="login"/);
      assert.deepEqual([p.seen.lookups.length, p.seen.frames.length], [before, 0]);
    }, "!api.demo && r.steps.every(function (s) { return s.state === 'done'; })) state.sessionOver = true;", 'false) state.sessionOver = true;');
  });
  test('T73i (#887): the start of the AI is promised only when the check of the project says that it is connected', async () => {
    const check = async (cut) => {
      for (const aiConnected of [true, false, undefined]) {
        const p = await boot({ cut, demo: true, look: { ...DONE, aiConnected } });
        await p.click('add-wish');
        const all = p.box().nodes, field = all.find((n) => n.attrs.id === 'wish'), send = all.find((n) => n.textContent === en['handover.wish.send']);
        field.value = 'Print the list';
        send.on.click(); await settle();
        const said = all.find((n) => n.attrs.role === 'status').textContent;
        if (aiConnected) assert.ok(said.startsWith(en['handover.done']), said); else assert.equal(said, en['handover.done.later'], `${aiConnected}`);
      }
    };
    const ready = 'ready: function () { return M.aiReady(state); }';
    await guarded(check, `, ${ready}`, '');
    await guarded(check, ready, 'ready: function () { return false; }');
  });
  test('a wish for a public project, or one nobody knows about, says that anybody can read it', async () => {
    const check = async (script) => {
      for (const [priv, key] of [[true, 'handover.wish.hint'], [false, 'handover.wish.public'], [undefined, 'handover.wish.public']]) {
        const p = await boot({ look: { ...DONE, private: priv }, script });
        await p.click('add-wish');
        assert.ok(text(p.box()).includes(en[key]), `${priv}`);
      }
    };
    await check();
    await assert.rejects(check(mutant('predat', 'isPublic: !(state.project.lookup && state.project.lookup.private === true)', 'isPublic: false')), assert.AssertionError);
  });
});

describe('T148: shared data come later', () => {
  test('the glue says it to the page for a file: only with the switch, about the idea of this project, and until its file is there', async () => {
    const check = async (cut) => {
      for (const office of [true, false]) {
        let o; const script = { ...wiz('predat'), createScreens: (given) => { o = given; return wiz('predat').createScreens(given); } }; await boot({ cut, office, script });
        const idea = (more) => { Object.assign(o.state, { hasFile: true, fileSent: '', ideaFor: 'sklad', ...more }); Object.assign(o.state.build, { kind: 'web', data: 'shared', description: 'Hlídat sklad' }, more?.build && { data: more.build }); return o.later(); };
        assert.deepEqual([idea(), idea({ ideaFor: 'jiny' }), idea({ hasFile: false }), idea({ fileSent: 'sklad' }), idea({ build: 'none' })], [office, false, false, false, false], String(office));
      }
    };
    await check(); for (const cut of [['return !!M.ideaHere(state) && ', 'return '], ['M.withFile(state) && !!M.sharedLater', '!!M.sharedLater'], ['!!M.sharedLater && M.sharedLater(state)', 'false'], ['!!M.sharedLater && M.sharedLater(state)', 'true'], [' later: function', ' latr: function']]) await assert.rejects(check(cut), undefined, cut[0]);
  });
});

describe('no sign-in from GitHub', () => {
  test('`#signin=denied|failed` shows its sentence on the step with the sign-in; anything else in the address is ignored', async () => {
    await guarded(async (cut) => {
      for (const [hash, key] of [['#signin=denied', 'err.denied'], ['#signin=failed', 'err.signin']]) for (const draft of [null, DRAFT]) {
        const p = await boot({ draft, hash, cut });
        onScreen(p, draft ? 'project' : 'build');
        assert.ok(p.html().includes(en[key]), key);
      }
    }, "|signin=(denied|failed))$/", ')$/');
    for (const hash of ['#signin=<b>x</b>', '#signin=denied&x=1', '#signin=', '#error=access_denied']) {
      const p = await boot({ draft: null, hash });
      onScreen(p, 'build');
      assert.ok(!p.html().includes(en['err.denied']) && !p.html().includes(en['err.signin']), hash);
    }
  });
});
