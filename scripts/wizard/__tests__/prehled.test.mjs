// T86b5 (#978): the signed-in overview (deploy/start/prehled/) against the REAL Worker with a made-up GitHub: what it says, what it sends, what it never does. The same in a browser: prehled-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIMITS } from '../../../worker/src/desk-text.mjs';
import { DESK_PATH } from '../../../worker/src/session.mjs';
import { headersFor } from '../../../deploy/start/headers.mjs';
import { deskCsp, deskPage, stageWizard, wizardCsp } from '../stage.mjs';
import { OTHER, PULL, setup, SHA } from './desk-harness.mjs';
import { ROOT } from './helpers.mjs';
import { A, cs, F, JS, LANGS, memory, mutant, orange, P, page, ready, S, signed, written } from './prehled-page.mjs';

describe('signing in', () => {
  test('switched off: a calm sentence and GitHub, no sign-in, also with a key from before', async () => {
    for (const area of [memory(), memory({ [A.SESSION_KEY]: 'old' })]) {
      const p = page(setup({}, { DESK: 'off' }), { area });
      await p.f.start(F.readHash(''));
      assert.equal(p.s.view, 'off');
      assert.ok(p.html().includes(cs('off.text')) && p.html().includes('https://github.com/pulls'));
      assert.doesNotMatch(p.html(), /api\/login|<button/);
    }
  });
  test('switched off while somebody is still signed in: the same sentence, not a question which app to open', async () => {
    const h = setup(); const p = await signed(h, page(h));
    h.env.DESK = 'off'; await p.f.act('reload');
    assert.deepEqual([p.s.view, p.s.data], ['off', null]);
    const q = p.again(); await q.f.start(F.readHash(''));
    assert.equal(q.s.view, 'off'); assert.doesNotMatch(q.html(), /<button|api\/login/);
  });
  test('a stranger gets one sentence and the sign-in, nothing else', async () => {
    const p = page(setup());
    await p.f.start(F.readHash('#repo=proj'));
    assert.equal(p.html(), `<div class="gate"><p class="lead">${cs('signin.text')}</p><a class="button primary" id="b-signin" href="https://api.example.test/api/login?to=desk">${cs('signin.go')}</a></div>`);
    assert.equal(P.nav(p.s), '');
    assert.ok(p.net.asked.every((c) => !c.auth));
  });
  test('the server does not answer: said, with a way to GitHub and another try', async () => {
    const p = page(setup()); p.net.down = true;
    await p.f.start(F.readHash(''));
    assert.equal(p.s.view, 'down');
    assert.ok(p.html().includes(cs('down.text')) && p.html().includes('data-act="retry"'));
    p.net.down = false; await p.f.act('retry');
    assert.equal(p.s.view, 'signin');
  });
  test('code -> session -> one project -> the overview; the key is new after opening, only in this tab, and the session of the wizard stays', async () => {
    const area = memory({ 'teamwain.wizard.session': 'wizard-key' });
    const { s, net, f } = await ready({}, { area });
    assert.equal(s.view, 'desk'); assert.equal(s.data.project, 'proj');
    assert.equal(area.getItem('teamwain.wizard.session'), 'wizard-key');
    const keys = [...new Set(net.asked.map((c) => c.auth).filter(Boolean))];
    assert.equal(keys.length, 2); assert.equal(keys[1], `Bearer ${area.getItem(A.SESSION_KEY)}`);
    assert.ok(net.asked.every((c) => !/key|token|code/.test(c.path)));
    await f.act('logout');
    assert.equal(s.view, 'signin'); assert.equal(s.data, null);
    assert.deepEqual([...area.m.keys()], ['teamwain.wizard.session']);
    assert.equal(net.asked.filter((c) => c.path === '/api/logout').length, 1);
  });
  test('the address: only the known words, nothing else is taken', () => {
    assert.deepEqual(F.readHash('#code=abc-1'), { code: 'abc-1', refused: '', repo: '' });
    assert.equal(F.readHash('#signin=denied').refused, 'denied'); assert.equal(F.readHash('#repo=my.app').repo, 'my.app');
    for (const bad of ['', '#code=', '#signin=x', '#repo=a/b', '#repo=<x>', '#code=a&repo=b']) assert.deepEqual(F.readHash(bad), { code: '', refused: '', repo: '' }, bad);
  });
  test('a project that cannot be opened: the reason, the name stays, another one may be written', async () => {
    for (const [st, why] of [[{ gone: true }, 'repo'], [{ admin: false }, 'not-admin']]) {
      const p = await ready(st);
      assert.deepEqual([p.s.view, p.s.why], ['pick', why]);
      assert.match(p.html(), /value="proj"/);
      p.f.type('repo', 'a b'); await p.f.act('open');
      assert.equal(p.s.why, 'repo-name');
    }
  });
  test('the public overview asks for another project than the open one: a new sign-in, never the wrong project', async () => {
    const h = setup(); const p = await signed(h, page(h));
    const q = p.again(); await q.f.start(F.readHash('#repo=other'));
    assert.deepEqual([q.s.view, q.s.why, q.s.data], ['signin', 'already-open', null]);
  });
});

describe('what waits', () => {
  test('the card: the words of the report, three checks (only what the server knows), one orange button', async () => {
    const { html } = await ready();
    const out = html();
    assert.ok(out.includes('Z popisu.') && out.includes('id="b-approve"'));
    assert.match(out, /check-ok">Testy: <strong>/); assert.match(out, /check-unknown">Druhý pohled[^<]*: <strong>tady se neví/); assert.match(out, /check-unknown">V kódu není heslo ani klíč: <strong>tady se neví/);
    assert.equal(orange(out), 1);
  });
  test('approving: asked once more, then exactly this version is sent; "in the app" is never claimed', async () => {
    const { h, f, s, html, views } = await ready();
    await f.act('approve-yes');
    assert.deepEqual(written(h), [], 'without the question nothing is sent');
    await f.act('approve');
    assert.equal(s.mode, 'confirm'); assert.deepEqual(written(h), []); assert.equal(orange(html()), 1);
    await f.act('cancel'); await f.act('approve-yes'); assert.deepEqual(written(h), []);
    await f.act('approve'); await f.act('approve-yes');
    assert.equal(written(h).length, 1); assert.ok(written(h)[0].body.includes(`pr=7 sha=${SHA}`));
    assert.ok(views.some((v) => v.includes(cs('send.approve'))), 'said at once');
    assert.ok(html().includes(cs('done.approve'))); assert.match(P.tr('cs', 'done.approve'), /v appce ještě není/);
    assert.doesNotMatch(html(), /data-act="approve/);
    assert.equal(s.msg.url, 'https://github.com/c');
  });
  test('mutation: approving without the question is noticed', async () => {
    const bad = mutant('flow', "if (s.mode !== 'confirm' || !d || s.confirmed !== d.sha || whyNot(s.data, d)) return null;", '');
    const { h, f } = await ready({}, { flow: bad });
    await f.act('approve-yes');
    assert.equal(written(h).length, 1);
  });
  test('GitHub did not confirm our app: the approval is not called handed over', async () => {
    const { f, s, html } = await ready({ app: null });
    await f.act('approve'); await f.act('approve-yes');
    assert.deepEqual([s.msg.key, s.msg.kind, s.sent], ['done.approve-weak', 'bad', {}]);
    assert.ok(html().includes(cs('done.approve-weak')));
  });
  test('a new version meanwhile: nothing is written, the new one is loaded and has to be approved again', async () => {
    const { h, f, s, html } = await ready();
    await f.act('approve');
    h.st.pull = { ...PULL, title: 'Export 2', head: { ...PULL.head, sha: OTHER } };
    await f.act('approve-yes');
    assert.deepEqual(written(h), []);
    assert.deepEqual([s.details[7].sha, s.mode, s.msg.key], [OTHER, '', 'why.change-moved']);
    assert.ok(html().includes('Export 2') && html().includes(cs('why.change-moved')));
    await f.act('approve-yes'); assert.deepEqual(written(h), []);
  });
  test('the project cannot take approvals: no button and the reason; found out only when sending = the same', async () => {
    const a = await ready({ step: false });
    assert.equal(a.s.data.canApprove, false);
    assert.doesNotMatch(a.html(), /data-act="approve"/); assert.ok(a.html().includes(cs('why.no-approve-step')) && a.html().includes('data-act="note"'));
    const b = await ready();
    await b.f.act('approve'); b.h.st.step = false; await b.f.act('approve-yes');
    assert.deepEqual([b.s.msg.key, b.s.data.canApprove, written(b.h)], ['why.no-approve-step', false, []]);
    assert.doesNotMatch(b.html(), /data-act="approve"/);
  });
  test('a failed or running check, a closed change, no version: no way to approve', () => {
    const d = { open: true, sha: SHA, tests: 'ok', review: 'ok' }, data = { canApprove: true };
    assert.equal(F.whyNot(data, d), '');
    assert.deepEqual([{ tests: 'fail' }, { review: 'fail' }, { tests: 'pending' }, { open: false }, { sha: null }].map((o) => F.whyNot(data, { ...d, ...o })), ['check-fail', 'check-fail', 'check-pending', 'change-closed', 'change-closed']);
    for (const none of [undefined, null, {}, { canApprove: 'yes' }]) assert.equal(F.whyNot(none, d), 'no-approve-step');
  });
});

describe('writing', () => {
  test('"I want it different" and an idea: the text goes to the project, the sentence says where it is', async () => {
    const { h, f, s, html } = await ready();
    await f.act('note'); assert.match(html(), /id="note-text"/); assert.equal(orange(html()), 1);
    await f.act('note-send'); assert.equal(s.msg.key, 'why.note');
    f.type('note', 'větší tlačítko'); await f.act('note-send');
    assert.ok(written(h)[0].body.includes('větší tlačítko')); assert.ok(html().includes(cs('done.giveBack')));
    f.type('idea', 'tisk štítků'); await f.act('idea-send');
    assert.ok(written(h)[1].body.includes('tisk štítků')); assert.ok(html().includes(cs('done.idea'))); assert.equal(s.idea, '');
  });
  test('the sign-in expires: nothing read stays on the page, the text survives for the same person and project only', async () => {
    const h = setup(); const p = await signed(h, page(h));
    p.f.type('note', 'moje poznámka'); p.f.type('idea', 'můj nápad');
    h.kv.store.clear();
    await p.f.act('idea-send');
    assert.deepEqual([p.s.view, p.s.why, p.s.data, p.s.details], ['signin', 'expired', null, {}]);
    assert.doesNotMatch(p.html(), /proj|Export|můj nápad/);
    const q = await signed(h, p.again());
    assert.equal(q.s.mode, 'note');
    assert.ok(q.html().includes('můj nápad') && q.html().includes('moje poznámka'));
    const kept = JSON.parse(p.area.getItem(A.KEEP_KEY));
    p.area.setItem(A.KEEP_KEY, JSON.stringify({ ...kept, login: 'bob' }));
    const r = await signed(h, p.again());
    assert.doesNotMatch(r.html(), /můj nápad|moje poznámka/);
  });
  test('the answer got lost: "we do not know", never "failed" or "sent", and the text stays', async () => {
    const { f, s, net } = await ready();
    f.type('idea', 'tisk'); net.lost = true; await f.act('idea-send');
    assert.deepEqual([s.msg.key, s.idea], ['why.unsure', 'tisk']);
  });
  test('the limit, the language of the project, a branch elsewhere: a sentence each, the page stays', async () => {
    for (const [st, act, key] of [[{ full: ['desk-person:1'] }, 'approve-yes', 'why.rate-limited'], [{ labels: [] }, 'note-send', 'why.project-language'], [{ pull: { ...PULL, base: { ref: 'dev' } } }, 'approve-yes', 'why.change-elsewhere']]) {
      const { h, f, s, html } = await ready(st);
      if (act === 'note-send') { await f.act('note'); f.type('note', 'text'); } else await f.act('approve');
      await f.act(act);
      assert.deepEqual([s.view, s.msg.key, written(h)], ['desk', key, []]); assert.ok(html().includes(cs(key)));
    }
  });
  test('a second click while the first one is on its way sends nothing', async () => {
    const { h, f } = await ready();
    f.type('idea', 'jednou'); await Promise.all([f.act('idea-send'), f.act('idea-send')]);
    assert.equal(written(h).length, 1);
  });
  test('the rights are taken away: the page closes and shows nothing more', async () => {
    const { h, f, s, html } = await ready();
    h.st.admin = false; await f.act('reload');
    assert.deepEqual([s.view, s.why, s.data], ['signin', 'not-admin', null]); assert.doesNotMatch(html(), /Export/);
  });
});

describe('texts and links', () => {
  const BAD = '<img src=x onerror=alert(1)>"\'';
  const evil = (over = {}) => ({ view: 'desk', lang: 'en', project: BAD, login: BAD, mode: 'note', busy: '', msg: { at: 'change', n: 7, title: BAD, key: 'done.idea', kind: 'ok', url: 'javascript:alert(1)' }, notes: { 7: BAD }, idea: BAD, sent: {}, repo: BAD, shown: 7, details: { 7: { open: true, sha: SHA, tests: BAD, review: BAD, forYou: BAD } },
    data: { project: BAD, private: false, canApprove: true, more: true, changes: [{ number: 7, title: BAD, url: 'http://github.com/x', sha: SHA, state: 'review', task: 5 }, { number: 8, title: BAD, url: 'javascript:alert(1)', state: null }, { number: 9, title: BAD, state: 'review', createdAt: 'z' }], tasks: [{ number: 5, title: BAD, url: 'https://a@evil.example/', state: 'running' }], last: [{ number: 3, title: BAD, url: 'data:text/html,x', merged: true, at: BAD }] }, ...over });
  const unsafe = (html) => /<img|onerror=[^&]*>|="[^"]*'/.test(html);
  const badLink = (html) => [...html.matchAll(/href="([^"]*)"/g)].some((m) => !m[1].startsWith('https://') || m[1].includes('@'));
  test('everything from the server and from a person is plain text; a link only to a plain https address', () => {
    for (const html of [P.render(evil()), P.render(evil({ msg: { ...evil().msg, n: 9 } })), P.render(evil({ view: 'pick', why: 'repo' })), P.render(evil({ view: 'down' }))]) { assert.equal(unsafe(html), false); assert.equal(badLink(html), false); }
    assert.ok(P.render(evil()).includes('&lt;img src=x'));
  });
  test('mutation: a text left as it came, and a link without the check of its address, are noticed', () => {
    for (const from of ["'<h3 id=\"card\" tabindex=\"-1\">' + esc(c.title)", "'<p class=\"said\">' + esc(d.forYou)", "tabindex=\"-1\">' + esc(s.data.project)", "'>\\n' + esc(s.notes[n])"]) assert.equal(unsafe(mutant('render', from, from.replace('esc(', '(')).render(evil())), true, from);
    assert.equal(badLink(mutant('render', 'var u = safeUrl(url);', 'var u = url;').render(evil())), true);
  });
  test('at most one orange button in every state', () => {
    for (const mode of ['', 'note', 'confirm']) for (const busy of ['', 'approve']) assert.ok(orange(P.render(evil({ mode, busy }))) <= 1, `${mode} ${busy}`);
    for (const view of ['loading', 'off', 'down', 'signin', 'pick']) assert.ok(orange(P.render(evil({ view }))) <= 1, view);
  });
  test('three languages with the same keys; every answer the server gives has its own sentence', () => {
    for (const l of LANGS) assert.deepEqual(Object.keys(S[l]), Object.keys(S.en), l);
    const src = ['desk.mjs', 'projects.mjs'].map((f) => readFileSync(join(ROOT, 'worker', 'src', f), 'utf8'));
    const given = new Set([...src[0].matchAll(/(?:refuse\(\d+, |error: )'([a-z-]+)'/g), ...src[1].matchAll(/error: '(repo|not-admin|app-not-installed)'/g)].map((m) => m[1]));
    assert.ok(given.size >= 11);
    for (const c of [...given, 'session-kind']) if (!['unknown-field', 'lang'].includes(c)) assert.ok(A.KNOWN.includes(c), c); // those two would be a mistake of the page
    for (const k of [...A.KNOWN, 'expired', 'unsure', 'down', 'other', 'denied', 'failed']) assert.ok(S.en[`why.${k}`], k);
    assert.deepEqual([{ status: 401, code: 'x' }, { status: 409, code: 'change-moved' }, { status: 404, code: 'not-found' }, { status: 429 }, {}, { status: 502, code: 'pulls' }].map((e) => A.problemOf(e)), ['expired', 'change-moved', 'off', 'rate-limited', 'down', 'other']);
  });
  test('the longest text is the one of the server', () => { assert.deepEqual([LIMITS.note, LIMITS.idea], [A.TEXT_MAX, A.TEXT_MAX]); });
});

describe('the published page', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prehled-'));
  const names = stageWizard(dir, { backendUrl: 'https://api.example.com' });
  const html = readFileSync(join(dir, DESK_PATH, 'index.html'), 'utf8');
  test('it lies where the sign-in returns, with every file it asks for', () => {
    for (const [, f] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) assert.ok(names.includes(join(DESK_PATH, f)), f);
    assert.ok(!names.includes(`${DESK_PATH}package.json`));
  });
  test('its look: no colour written by hand, every variable is in the theme', () => {
    const css = readFileSync(join(dir, DESK_PATH, 'page.css'), 'utf8'), theme = readFileSync(join(dir, 'brand/theme.css'), 'utf8');
    assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,8}\b(?![\w-])|rgb|hsl/i);
    for (const m of css.matchAll(/var\(--([a-z0-9-]+)/g)) assert.ok(theme.includes(`--${m[1]}:`), m[1]);
  });
  test('its policy: our server only, no GitHub, no inline script; the wizard keeps its own; without the place for it nothing is published', () => {
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
    assert.equal(csp, deskCsp('https://api.example.com'));
    assert.match(csp, /connect-src 'self' https:\/\/api\.example\.com;/); assert.match(csp, /script-src 'self';/);
    assert.match(wizardCsp('https://api.example.com'), /https:\/\/api\.github\.com/);
    assert.throws(() => deskPage('<html></html>', ''), /no place/);
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)|\son[a-z]+=|style=/i);
  });
  test('nobody can put it in a frame: only the page for a file has an exception', () => {
    const h = headersFor('https://api.example.com');
    assert.match(h, /^\/\*\n {2}Content-Security-Policy: [^\n]*frame-ancestors 'none'/); assert.match(h, /X-Frame-Options: DENY/);
    assert.deepEqual([...h.matchAll(/^(\/\S*)$/gm)].map((m) => m[1].replace(/^\/soubor(-[a-zA-Z-]+)?(\.html)?$/, '/soubor')).filter((p, i, all) => all.indexOf(p) === i), ['/*', '/soubor']);
  });
  test('the page never asks GitHub, keeps nothing for good but the language and the time of the last visit, and nothing links to it yet', () => {
    const src = ['api', 'app', 'flow', 'render'].map((n) => readFileSync(join(JS, `${n}.js`), 'utf8')).join('\n');
    assert.doesNotMatch(src, /api\.github\.com|document\.cookie|indexedDB/);
    assert.deepEqual([...src.matchAll(/localStorage\.\w+\('([^']+)'/g)].map((m) => m[1]), ['teamwain.lang', 'teamwain.lang']);
    assert.equal(src.split("area('localStorage')").length, 2, 'T86n: the only other thing is the time of the last visit (prehled-team.test.mjs)');
    for (const f of names.filter((n) => !n.startsWith(DESK_PATH) && /\.(html|js|json)$/.test(n))) assert.ok(!readFileSync(join(dir, f), 'utf8').includes(DESK_PATH), f);
  });
});
