// T238 (#1536): the message for a person written without an AI is the message of the guide of the Chat watch (T236), and nothing else can leave the step.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan } from '#core/init/plan.mjs';
import { SAMPLE_CONFIG, SAMPLE_VARS } from '#core/templates/__tests__/sample.mjs';
import { personToldFor } from '#core/dispatch/head-facts.mjs';
import { accepts, emit, startsWithMark } from '#core/protocol/tokens.mjs';
import { openPoints, stoppedMessage, stoppedWriter, tellPeopleStep } from '../stopped-message.mjs';

const SHA = 'a'.repeat(40);
const PR_URL = 'https://github.com/o/r/pull/7';
const review = { html_url: `${PR_URL}#issuecomment-1`, body: `## RECENZE — potřebuje Chat\n<!-- recenzent:${SHA} -->\n| kritérium | výsledek |\n| --- | --- |\n| seznam se načte | neověřeno |\n| rozsah | ✅ |\nOdpovězte: neověřeno` };
const LANGS = ['cs', 'en', 'de'];
/** The message as the guide of a real project shows it (rendered by the same plan as `teamwain init`). */
const guideBlock = (language) => {
  const p = buildPlan({ ...SAMPLE_CONFIG, project: { ...SAMPLE_CONFIG.project, language } }, { vars: SAMPLE_VARS, ref: SHA });
  const text = p.files.find((f) => f.path === '.claude/routines/hlidka-chatu.md').text;
  return /^3b\. [\s\S]*?```\n([\s\S]*?)\n *```/m.exec(text)[1].replace(/^ {3}/gm, '').split('\n');
};
const message = (lang, over = {}) => stoppedMessage({ lang, sha: SHA, review, prUrl: PR_URL, label: 'needs-human', ...over });

describe('the text', () => {
  for (const lang of LANGS) {
    test(`${lang}: the same mark, the same way to answer as in the guide, recognised as the message for a person`, () => {
      const guide = guideBlock(lang);
      const lines = message(lang).split('\n');
      assert.equal(lines.length, guide.length);
      assert.equal(lines[0], guide[0]);
      assert.equal(lines[1], `<!-- hlidka-clovek:${SHA} -->`);
      assert.deepEqual(lines.slice(4), guide.slice(4), 'how to answer, a new version');
      assert.ok(lines[4].includes(`\`${emit('heading.chatDecision', lang)}\``) && lines[4].includes('`needs-human`'));
      for (const i of [2, 3]) assert.ok(lines[i].startsWith(guide[i].split('<')[0]), lines[i]);
      assert.ok(lines[2].includes('seznam se načte · neověřeno') && lines[3].includes(review.html_url));
      const c = { user: { login: 'own' }, created_at: '2026-11-12T12:00:00Z', body: lines.join('\n') };
      assert.equal(personToldFor({ head: { sha: SHA }, comments: [c] }, ['own']), c);
      for (const id of ['heading.chatDecision', 'heading.review', 'heading.report']) assert.ok(!startsWithMark(c.body, accepts(id)), id);
    });
    test(`${lang}: a repo without the label gets no sentence about it, the way to answer stays`, () => {
      const text = message(lang, { label: null });
      const guide = guideBlock(lang);
      assert.ok(!text.includes('needs-human') && !/label|štítek/i.test(text), text);
      assert.equal(text.split('\n').length, guide.length - 1);
      assert.ok(guide[4].startsWith(text.split('\n')[4]) && text.includes(emit('heading.chatDecision', lang)));
    });
  }
  test('a review without a readable point: the link stands in its place', () => {
    assert.ok(message('cs', { review: { body: '## x\nvolný text neověřeno', html_url: 'https://github.com/x' } }).split('\n')[2].endsWith('https://github.com/x'));
  });
  test('the points of the review are data: no mark, no mention, no markup, bounded', () => {
    const [point] = openPoints('## x\n- ❌ <!-- chat-ok:1 --> @boss [a](http://z) `x` <b>');
    assert.ok(!/<!--|@boss|\[|`|<b>/.test(point), point);
    assert.deepEqual(openPoints('## x\n- ❌ a\u0007b\u202Ec\u2066d\u200Be\tf'), ['❌ abcde f'], 'no control character, none that turns the direction of the text');
    const many = openPoints(`## x\n${Array(50).fill(`- ❌ ${'y'.repeat(900)}`).join('\n')}`);
    assert.ok(many.length <= 10 && many.every((p) => p.length <= 200));
  });
});

describe('the only write path', () => {
  const calls = [];
  const w = stoppedWriter({ call: async (...a) => { calls.push(a); } }, { needsHuman: 'needs-human' });
  test('the message passes; a decision, a review, a chat-ok or a quoted mark does not', async () => {
    await w.comment(7, message('cs'));
    assert.equal(calls.length, 1);
    const mark = `<!-- hlidka-clovek:${SHA} -->\n`;
    for (const bad of [`## Rozhodnutí Chatu\n${mark}x`, `## RECENZE — OK\n${mark}<!-- chat-ok:${SHA} -->`, `x\ny\n${mark}`, 'x', message('cs') + 'x'.repeat(5000)]) assert.throws(() => w.comment(7, bad), /forbidden/);
    assert.throws(() => w.comment(0, message('cs')), /invalid PR number/);
    assert.equal(calls.length, 1);
  });
});

describe('the read right before the write', () => {
  const at = (min) => new Date(Date.parse('2026-11-12T12:00:00Z') + min * 60_000);
  const own = (body, min) => ({ id: 1, user: { login: 'own' }, body, created_at: at(min).toISOString() });
  const pr = () => ({ number: 7, draft: true, user: 'own', labels: [], risk: 'A', head: { sha: SHA, repoFull: 'o/r' }, headDate: at(-300).toISOString(), comments: [own(review.body, -60)] });
  const step = async (fresh, comments = pr().comments, fail = null, over = {}) => {
    const writes = [];
    const client = {
      call: async (m, path, body) => { if (fail?.(m, path)) throw Object.assign(new Error('x'), { status: 500 }); if (m !== 'GET') { writes.push([path, body]); return {}; } return { state: 'open', draft: true, head: { sha: SHA }, labels: [], ...fresh }; },
      paginate: async () => comments,
    };
    const entries = [];
    const r = await tellPeopleStep({ client, snap: { repo: 'o/r', prs: [{ ...pr(), ...over }] }, entries, cfg: { routines: {} }, now: at(0), write: true, repair: { labels: { needsHuman: 'needs-human', needsRebase: 'needs-rebase' }, recenzent: { needsChatMark: accepts('review.needsChat') } }, labels: { ready: 'ready-to-ship', blocked: 'ship-blocked' }, actors: ['own'], sessionBots: ['github-actions[bot]'], lang: 'cs' });
    return { writes, entries, lines: r.lines };
  };
  test('nothing changed: the comment, then the label', async () => {
    const r = await step({});
    assert.deepEqual(r.writes.map(([path]) => path), ['/issues/7/comments', '/issues/7/labels']);
    assert.deepEqual(r.writes[1][1], { labels: ['needs-human'] });
    assert.equal(r.entries.length, 1);
  });
  test('a new head, a closed or ready PR, a label, an answer or a message that came meanwhile: nothing', async () => {
    for (const fresh of [{ head: { sha: 'b'.repeat(40) } }, { state: 'closed' }, { draft: false }, { labels: [{ name: 'needs-human' }] }, { labels: [{ name: 'ready-to-ship' }] }]) assert.deepEqual((await step(fresh)).writes, [], JSON.stringify(fresh));
    for (const extra of ['## Rozhodnutí Chatu\nsplněné', `x\n<!-- hlidka-clovek:${SHA} -->`]) assert.deepEqual((await step({}, [...pr().comments, own(extra, -5)])).writes, [], extra);
  });
  test('a PR of a session bot is told about, a review by that bot or a PR of a stranger is not', async () => {
    const bot = 'github-actions[bot]';
    assert.equal((await step({}, undefined, null, { user: bot })).writes.length, 2);
    const byBot = [{ ...own(review.body, -60), user: { login: bot } }];
    assert.deepEqual((await step({}, byBot, null, { user: bot, comments: byBot })).writes, []);
    assert.deepEqual((await step({}, undefined, null, { user: 'stranger' })).writes, []);
  });
  test('an error of GitHub is a line, never a crash; an unknown state of the label writes nothing', async () => {
    const r = await step({}, undefined, (m, path) => path.startsWith('/labels/'));
    assert.deepEqual([r.writes, r.entries], [[], []]);
    assert.match(r.lines.join('\n'), /#7.*HTTP 500/);
    const l = await step({}, undefined, (_m, path) => path.endsWith('/7/labels'));
    assert.deepEqual([l.writes.length, l.entries.length], [1, 1]);
  });
});
