// The release of a mobile version next to the other parts: the platform brake, a flood of comments, and the project's own dashboard. The real command, a small GitHub that remembers.
import assert from 'node:assert/strict';
import { ANSWER_MS } from '#core/mobile/reply.mjs';
import { built, story } from './mobile-release-helpers.mjs';

const ago = (ms) => new Date(Date.now() - ms).toISOString().replace(/\.\d+Z$/, 'Z');
const statusWrites = (w) => w.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/statuses/'));

for (const approve of ['on', 'none']) {
  const reply = approve === 'none';
  /** The person approves, by the button or in words. */
  const yes = async (w, between) => {
    if (reply) { const j = await w.answer(w.say('ano'), { between }); return { approved: j.answer.out.approved, tag: j.tag }; }
    const button = w.button();
    const tap = await w.tap(button);
    if (tap.out.approved === 'true') { await between?.(); return { approved: 'true', tag: await w.tag(button) }; }
    return { approved: tap.out.approved };
  };
  const how = reply ? 'an answer in words' : 'a button';

  story(`the brake is pulled (${how}): nothing is asked, and after it is released everything goes on`, { approve }, async (w) => {
    w.brake(true);
    assert.equal((await w.ask()).code, 1);
    assert.deepEqual([w.channel.sent.length, w.issues[40], statusWrites(w)], [0, undefined, []]);
    assert.match(w.messages.at(-1), /brake of the project is pulled/);
    w.brake(false);
    assert.equal((await w.ask({ GITHUB_RUN_ID: '101' })).code, 0);
  });

  story(`the brake is pulled between the request and the approval (${how}): it is not approved`, { approve }, async (w) => {
    await w.ask();
    w.brake(true);
    const r = await yes(w);
    assert.deepEqual([r.approved, r.tag, w.tagWrites()], ['false', undefined, []]);
    assert.ok(!w.statuses.some((s) => s.state === 'success'));
    assert.match(w.messages.at(-1), /brake of the project is pulled/);
  });

  story(`the brake is pulled between the approval and the tag (${how}): no tag`, { approve }, async (w) => {
    await w.ask();
    const r = await yes(w, () => w.brake(true));
    assert.deepEqual([r.approved, r.tag.code, w.tagWrites()], ['true', 1, []]);
    assert.match(w.messages.at(-1), /brake of the project is pulled/);
  });
}

story('a list of issues that cannot be read stops the request: a brake may be there', {}, async (w) => {
  w.brakeDown = true;
  assert.equal((await w.ask()).code, 1);
  assert.deepEqual([w.channel.sent.length, statusWrites(w)], [0, []]);
});

story('the brake has the label of the project; an issue or a pull request without that meaning is no brake', { brakeLabel: 'stop-all' }, async (w) => {
  w.brake(true, 'platform-brake');
  assert.equal((await w.ask()).code, 0);
  w.brake(true, 'stop-all');
  w.issues[9].pull_request = {};
  assert.equal((await w.ask({ GITHUB_RUN_ID: '101' })).code, 0);
  delete w.issues[9].pull_request;
  assert.equal((await w.ask({ GITHUB_RUN_ID: '102' })).code, 1);
});

story('a build that already runs is watched to the end, whatever the brake says', {}, async (w) => {
  await w.ask();
  const button = w.button();
  await w.tap(button);
  await w.tag(button);
  w.brake(true);
  w.checks.push(built('android', 'success'), built('ios', 'success'));
  assert.equal((await w.step('--watch', { inputs: button, GITHUB_RUN_ID: '200' })).code, 0);
  assert.match(w.messages.at(-1), /iPhone is with the testers/);
});

/** `count` runs of comments of anybody, newer than everything else. */
const flood = (w, count) => { for (let i = 0; i < count; i += 1) w.runs.unshift({ id: 5000 + i, event: 'issue_comment', status: 'completed', created_at: ago(0), display_title: `Mobile app - release a version (answer in #40) (c=${90000 + i})` }); };
/** The first "yes" was written long ago and its run crashed before it approved anything. */
async function crashed(w) {
  await w.ask();
  w.issues[40].created_at = ago(2 * ANSWER_MS);
  const first = w.say('ano', { at: ago(ANSWER_MS + 60_000) });
  Object.assign(w.runOf(first, 'completed', '150'), { created_at: ago(ANSWER_MS + 50_000) });
}

story('hundreds of comments of strangers do not hide the run of an earlier answer: the next "yes" goes on', { approve: 'none' }, async (w) => {
  await crashed(w);
  flood(w, 250);
  const { tag } = await w.answer(w.say('ano'));
  assert.equal(tag.code, 0);
  assert.equal(w.tagWrites().length, 1);
});

story('more runs than GitHub lists: nothing starts, the reading ends, and the text does not claim what we cannot know', { approve: 'none' }, async (w) => {
  await crashed(w);
  flood(w, 1200);
  const { answer, tag } = await w.answer(w.say('ano'));
  assert.deepEqual([answer.out.approved, tag, w.tagWrites()], ['false', undefined, []]);
  assert.match(w.room().last, /we do not see its run on GitHub, so we do not know how it ended\. This answer started nothing\. Send the request again/);
  assert.equal(w.pagesRead(), 10);
});

const EVENTS = { url: 'https://dash.example.test/in' };
/** Runs with the signing secret; `got` = what the dashboard received. */
const dashboard = () => { const got = []; return { got, env: { FACTORY_EVENT_HMAC: 'test-signing-value' }, deps: { eventFetch: async (_, init) => { got.push(JSON.parse(init.body)); return { ok: true, status: 204 }; } } }; };

for (const action of ['approve', 'reject']) story(`the dashboard hears that a tap (${action}) settled the request, once, after the status was written`, { events: EVENTS }, async (w) => {
  const d = dashboard();
  await w.ask();
  const button = w.button(action);
  const before = statusWrites(w).length;
  await w.tap(button, { ...d.env, deps: { eventFetch: async (u, init) => { assert.equal(statusWrites(w).length, before + 1, 'the result is on GitHub already'); return d.deps.eventFetch(u, init); } } });
  assert.deepEqual(d.got.map((e) => [e.kind, e.type, e.nonce]), [['approval-done', 'mr', button.nonce]]);
  await w.tap(button, { GITHUB_RUN_ID: '201', ...d.env, deps: d.deps });
  assert.equal(d.got.length, 1, 'a second tap settles nothing');
});

story('a refused tap is not announced, the request still waits; an answer in words announces nothing', { events: EVENTS }, async (w) => {
  const d = dashboard();
  await w.ask();
  w.brake(true);
  await w.tap(w.button(), { ...d.env, deps: d.deps });
  assert.deepEqual(d.got, []);
});
