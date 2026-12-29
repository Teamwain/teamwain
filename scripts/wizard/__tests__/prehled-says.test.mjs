// T86b5 (#978), review round 1: what the signed-in overview promises after an approval, at which change it says it, and what stays when the person, the project or the version changes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { OTHER, PULL, setup, SHA } from './desk-harness.mjs';
import { A, cs, F, LANGS, memory, mutant, P, page, ready, signed, written } from './prehled-page.mjs';

const NINE = { ...PULL, number: 9, title: 'Tisk', html_url: 'https://github.com/alice/proj/pull/9', created_at: '2026-12-24T10:00:00Z' };
const MAY_REFUSE = { en: /only if it passes.*writes the reason under the change on GitHub/, cs: /jen když projde.*napíše důvod pod změnu na GitHubu/, de: /nur, wenn sie besteht.*Grund auf GitHub unter die Änderung/ };
const TO_CHANGE = 'href="https://github.com/alice/proj/pull/7"';
const textOf = (html) => html.replace(/<[^>]+>/g, ' ');
const approve = async (p) => { await p.f.act('approve'); await p.f.act('approve-yes'); };

describe('what an approval promises', () => {
  for (const lang of LANGS) {
    test(`${lang}: the project may refuse and where it says so: in the question, after sending, after loading again and in a new page`, async () => {
      const p = await ready({}, { lang });
      const says = (html, where) => { assert.match(textOf(html), MAY_REFUSE[lang], where); assert.ok(html.includes(TO_CHANGE), `${where}: the way to the change`); };
      await p.f.act('approve'); says(p.html(), 'question');
      assert.ok(p.html().includes(P.esc(P.tr(lang, 'confirm.unknown'))), 'the second look is not known here');
      await p.f.act('approve-yes'); says(p.html(), 'sent');
      await p.f.act('reload'); says(p.html(), 'loaded again');
      const q = p.again(); await q.f.start(F.readHash('')); says(q.html(), 'a new page');
    });
  }
  test('an unknown check does not hide the button; when both are fine the question does not warn of an unknown one', async () => {
    const { s, f, html } = await ready();
    assert.equal(s.details[7].review, 'unknown'); assert.match(html(), /data-act="approve"/);
    s.details[7].review = 'ok'; await f.act('approve');
    assert.ok(html().includes(cs('confirm.text')) && !html().includes(cs('confirm.unknown')));
    s.details[7].tests = 'unknown'; assert.ok(P.render(s).includes(cs('confirm.unknown')));
  });
  test('the sentence belongs to the approved version only: a newer one is offered again', async () => {
    const run = async (render) => {
      const p = await ready(); await approve(p);
      p.h.st.pull = { ...PULL, head: { ...PULL.head, sha: OTHER } }; await p.f.act('reload');
      return render.render(p.s);
    };
    const good = await run(P);
    assert.match(good, /data-act="approve"/); assert.ok(!good.includes(cs('done.approve')));
    assert.ok((await run(mutant('render', 'if (sent && sent.sha === d.sha)', 'if (sent)'))).includes(cs('done.approve')), 'mutation');
  });
});

describe('the question and the version', () => {
  test('a new version read while the question is open closes it and says why; "Yes" is never a dead button', async () => {
    const { h, f, s, html } = await ready();
    await f.act('approve');
    await f.act('reload'); assert.equal(s.mode, 'confirm', 'the same version: the question stays');
    h.st.pull = { ...PULL, head: { ...PULL.head, sha: OTHER } }; await f.act('reload');
    assert.deepEqual([s.mode, s.confirmed, s.msg.key], ['', '', 'why.change-moved']);
    assert.ok(html().includes(cs('why.change-moved'))); assert.doesNotMatch(html(), /approve-yes/);
    await approve({ f }); assert.ok(written(h)[0].body.includes(`sha=${OTHER}`));
  });
  const newer = (p) => { p.h.st.pull = { ...PULL, head: { ...PULL.head, sha: OTHER } }; };
  test('T86m: a slow reading that ends while the approval is on its way never says "nothing was sent"', async () => {
    const run = async (flow) => {
      const p = await ready({}, { flow });
      let read, sent;
      p.net.hold = { path: '/changes/7', until: new Promise((ok) => { read = ok; }) };
      newer(p); const late = p.f.act('show', 7);
      while (!p.h.calls.some((c) => c.path.includes(OTHER))) await new Promise((ok) => { setTimeout(ok, 1); }); // the new version is read, its answer is on the way
      p.h.st.pull = PULL; await p.f.act('approve');
      p.net.hold = { path: '/approve', until: new Promise((ok) => { sent = ok; }) };
      const going = p.f.act('approve-yes'), from = p.views.length;
      read(); await late;
      const meanwhile = p.views.slice(from).join('');
      sent(); await going;
      assert.equal(written(p.h).length, 1);
      return meanwhile.includes(cs('why.change-moved'));
    };
    assert.equal(await run(F), false);
    assert.equal(await run(mutant('flow', 'if (!s.busy && s.mode', 'if (s.mode')), true, 'mutation');
  });
  test('T86m: the new version cannot be loaded: it is not claimed to be on the screen, and it can be loaded again', async () => {
    for (const full of ['/changes/7', '/overview']) {
      const p = await ready(); await p.f.act('approve');
      newer(p); p.net.full = full; await p.f.act('approve-yes');
      assert.deepEqual([p.s.msg.key, p.s.details[7], written(p.h)], ['why.change-unread', { problem: 'rate-limited' }, []], full);
      const html = p.html();
      assert.ok(html.includes(cs('why.change-unread')) && html.includes(cs('why.rate-limited')) && !html.includes(cs('why.change-moved')), full);
      assert.ok(!html.includes(cs('loading')) && html.includes('data-act="reload"'), full);
      p.net.full = ''; await p.f.act('reload');
      assert.equal(p.s.details[7].sha, OTHER); assert.match(p.html(), /data-act="approve"/);
    }
  });
  test('T86m: the version that is sent is the one of the detail on the screen, not the one of the list', async () => {
    const run = async (flow) => {
      const p = await ready({}, { flow });
      p.s.data.changes.find((c) => c.number === 7).sha = OTHER; // the list knows a newer one than the person saw
      await approve(p);
      return written(p.h).map((c) => /sha=([0-9a-f]{40})/.exec(c.body)[1]);
    };
    assert.deepEqual(await run(F), [SHA]);
    assert.deepEqual(await run(mutant('flow', "send('approve', { number: n, sha: d.sha }", "send('approve', { number: n, sha: s.data.changes.filter(function (c) { return c.number === n; })[0].sha }")), [], 'mutation: the server refuses it');
  });
});

describe('a sentence about one change is never said at another', () => {
  const two = (st) => ready({ others: [NINE], ...st });
  const parts = (html) => { const [top, card] = html.split('<section id="need"'); return { top, card: card.split('</section>')[0] }; };
  test('the approved change leaves the list: the sentence is at the top with its title, the next card is clean', async () => {
    const p = await two(); p.h.st.pull = { ...PULL, body: '' }; // read as before, but no longer waiting for the person
    await approve(p);
    assert.equal(p.s.shown, 9); assert.equal(written(p.h).length, 1);
    const { top, card } = parts(p.html());
    assert.ok(top.includes(`Export: ${cs('done.approve')}`) && top.includes('href="https://github.com/c"'));
    assert.ok(!card.includes(cs('done.approve')) && card.includes('data-act="approve"'));
    assert.equal(P.sayText(p.s), `Export: ${P.tr('cs', 'done.approve')}`);
  });
  test('a new version that does not wait any more: nobody is asked to decide about the other change', async () => {
    const p = await two(); await p.f.act('approve');
    p.h.st.pull = { ...PULL, body: '', head: { ...PULL.head, sha: OTHER } }; await p.f.act('approve-yes');
    assert.deepEqual([p.s.shown, written(p.h)], [9, []]);
    const { top, card } = parts(p.html());
    assert.ok(top.includes(`Export: ${cs('why.change-away')}`)); assert.ok(!card.includes('class="say'));
    assert.ok(!p.html().includes(cs('why.change-moved')));
  });
  test('T86m: the change stops waiting while the question is open: said at the top with its title, not a silent end', async () => {
    for (const others of [[NINE], []]) {
      const p = await ready({ others }); await p.f.act('approve');
      p.h.st.pull = { ...PULL, body: '' }; await p.f.act('reload');
      assert.deepEqual([p.s.mode, p.s.shown, written(p.h)], ['', others.length ? 9 : 0, []]);
      const { top, card } = parts(p.html());
      assert.ok(top.includes(`Export: ${cs('why.change-gone')}`) && top.includes(TO_CHANGE)); assert.ok(!card.includes('class="say'));
    }
    const calm = await two(); calm.h.st.pull = { ...PULL, body: '' }; await calm.f.act('reload');
    assert.equal(calm.s.msg, null, 'without a question there is nothing to explain');
  });
  test('while both wait, it is said at the change itself', async () => {
    const p = await two(); await approve(p);
    const { top, card } = parts(p.html());
    assert.ok(card.includes(cs('done.approve')) && !top.includes(cs('done.approve')));
  });
});

describe('what stays and what goes', () => {
  test('the written text is not offered in another project of the same person', async () => {
    const kept = (project) => JSON.stringify({ login: 'alice', project, repo: 'proj', notes: { 7: 'moje poznámka' }, idea: 'můj nápad', sent: { 7: { sha: SHA, what: 'approve' } } });
    const read = async (project, flow = F) => { const h = setup(); return (await signed(h, page(h, { area: memory({ [A.KEEP_KEY]: kept(project) }), flow }))).s; };
    const same = await read('proj'), other = await read('jiny');
    assert.equal(same.login, 'alice');
    assert.deepEqual([same.idea, same.notes[7]], ['můj nápad', 'moje poznámka']);
    assert.deepEqual([other.idea, other.notes, other.sent], ['', {}, {}]);
    assert.equal((await read('jiny', mutant('flow', 'nameOf(s.project) !== nameOf(project)', 'false'))).idea, 'můj nápad', 'mutation');
  });
  test('"anybody can read it" is said on a public project and only there', async () => {
    const { s, f, html } = await ready(); await f.act('note');
    assert.equal(s.data.private, true); assert.ok(!html().includes(cs('public')));
    s.data.private = false; assert.equal(html().split(cs('public')).length, 3, 'at the note and at the idea');
  });
  test('an expired sign-in throws the key of the session away', async () => {
    const run = async (flow) => { const p = await ready({}, { flow }); p.h.kv.store.clear(); await p.f.act('reload'); return [p.s.view, p.area.getItem(A.SESSION_KEY)]; };
    assert.deepEqual(await run(F), ['signin', null]);
    assert.notEqual((await run(mutant('flow', 'api.forget(); drop();', 'drop();')))[1], null, 'mutation');
  });
  test('an answer that comes after signing out is thrown away', async () => {
    const run = async (flow) => {
      const p = await ready({ others: [NINE] }, { flow });
      let go; const wait = new Promise((ok) => { go = ok; }), app = p.h.app;
      p.h.app = async (req, env) => { const res = await app(req, env); if (req.url.endsWith('/changes/9')) await wait; return res; };
      const late = p.f.act('show', 9);
      await p.f.act('logout'); go(); await late;
      return p.s;
    };
    const s = await run(F);
    assert.deepEqual([s.view, s.why, s.data, s.details], ['signin', 'bye', null, {}]);
    assert.notDeepEqual((await run(mutant('flow', 'if (s.data !== read) return;\n', '\n'))).details, {}, 'mutation');
  });
  test('T86m: only invited people are let in: a sentence of its own when opening and in the middle of the work, and nothing read stays', async () => {
    const shut = (h) => { h.env.INVITES = 'on'; h.env.INVITES_DB = { prepare: () => ({ bind: () => ({ first: async () => null }) }) }; };
    const h = setup(); shut(h);
    const p = await signed(h, page(h)), q = await ready();
    shut(q.h); await q.f.act('reload');
    for (const x of [p, q]) {
      assert.deepEqual([x.s.view, x.s.why, x.s.data], ['signin', 'not-invited', null]);
      assert.ok(x.html().includes(cs('why.not-invited')));
    }
  });
  test('the server refused to sign out: said, and the key is gone from this tab', async () => {
    const p = await ready(); p.net.full = '/api/logout'; await p.f.act('logout');
    assert.deepEqual([p.s.view, p.s.why, p.area.getItem(A.SESSION_KEY)], ['signin', 'bye-unsure', null]);
    assert.ok(p.html().includes(cs('why.bye-unsure')));
  });
  test('nobody knows whether the idea got through: a way to the list where it would be', async () => {
    const p = await ready(); p.f.type('idea', 'tisk'); p.net.lost = true; await p.f.act('idea-send');
    assert.ok(p.html().includes(cs('why.unsure')) && p.html().includes('href="https://github.com/alice/proj/issues"'));
  });
});
