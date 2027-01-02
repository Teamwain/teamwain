// T35k (#1169): "waiting for its turn". With the label of the shared queue in the project (and the mark in its description) nothing here starts work by itself; without it everything is as before.
// Offline: a made-up GitHub that keeps the labels, the comments and who did what. The live behaviour is not verified (no project has the label yet).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadRisk } from '#core/risk/risk.mjs';
import { IDEA_ASK_MARK, WAITING_LABEL } from '#core/human/constants.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { t } from '#core/i18n/index.mjs';
import { wantedLabels } from '#core/setup/steps/labels.mjs';
import { issuesByState } from '#core/team/analyze.mjs';
import { APPROVE_MARK, FLEET_MARK, RISK_GUARD_MARK, fleetQueue, queuedLabelOf } from '../approve-reply.mjs';
import { ANSWER_ACK_MARK, zadavatelRiskStep } from '../dispatch-zadavatel.mjs';
import { ACTORS, FIXTURE_PROJECT, OWNER, wq } from './work-helpers.mjs';

const riskCfg = loadRisk(FIXTURE_PROJECT);
const { pripraveno, navrh, bezi } = wq.labels.state, QUEUED = emit('label.veFronte', 'cs'), PROMPT = wq.labels.prompt;
const PERSON = { user: { login: OWNER, type: 'User' } }, AI = { ...PERSON, performed_via_github_app: { id: 1, slug: 'claude' } }, BOT = { user: { login: 'github-actions[bot]', type: 'Bot' } };
const SENSITIVE = 'core/dispatch/x.mjs', PLAIN = 'docs/a.md';
const ON = `${FLEET_MARK} Čeká na řadu`;
const text = (touches, more = '') => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: ${touches}\n-->\n<!-- teamwain-idea-source: #7 -->\n# t${more}`;
const error = (status) => Object.assign(new Error('x'), { status });

/** `description` of the queue label: a text = the label exists, null = 404, a number = GitHub fails with it. `writer` = whose token the Dispatcher has. */
function world({ description = ON, touches = SENSITIVE, writer = PERSON } = {}) {
  const issue = { number: 5, state: 'open', title: 'T', body: text(touches), labels: [{ name: PROMPT }, { name: navrh }], comments: [] }, events = [], writes = [], asked = [], fail = new Set();
  let clock = Date.parse('2026-12-26T10:00:00Z'); const at = () => new Date((clock += 60_000)).toISOString();
  const names = () => issue.labels.map((l) => l.name);
  const event = (kind, name, who) => events.push({ event: kind, label: { name }, actor: who.user, performed_via_github_app: who.performed_via_github_app ?? null, created_at: at() });
  const label = (who, next) => { const old = names(); for (const n of old) if (!next.includes(n)) event('unlabeled', n, who); for (const n of next) if (!old.includes(n)) event('labeled', n, who); issue.labels = next.map((name) => ({ name })); };
  const say = (who, body) => { const time = at(); issue.comments.push({ id: issue.comments.length + 1, ...who, body, created_at: time, updated_at: time }); };
  const client = {
    paginate: async (path) => { if (fail.has(path)) throw error(502); return structuredClone(path.endsWith('/events') ? events : issue.comments); },
    call: async (method, path, body) => {
      if (path.startsWith('/labels/')) { asked.push(decodeURIComponent(path.slice(8))); if (typeof description === 'number') throw error(description); if (description === null) throw error(404); return { name: asked.at(-1), description }; }
      if (method !== 'GET') { if (fail.has(method)) throw error(500); writes.push([method, body.labels ?? body.body.split('\n')[0]]); }
      if (method === 'PUT') label(writer, body.labels);
      if (method === 'POST') say(writer, body.body);
      return structuredClone(issue);
    },
  };
  return {
    issue, client, label, say, writes, asked, events, fail,
    state: () => names().filter((n) => [pripraveno, navrh, bezi, QUEUED].includes(n)),
    rewrite: (more) => { issue.body = text(touches, more); },
    questions: () => issue.comments.filter((c) => c.body.startsWith(RISK_GUARD_MARK)).length,
    everReady: () => writes.some(([m, v]) => m === 'PUT' && v.includes(pripraveno)),
    /** The server gives the task its turn. */
    turn: () => label(BOT, [...names().filter((n) => n !== QUEUED), pripraveno]),
    /** One pass over a fresh snapshot; like the real one it has the comments only of a draft, ready or running task. true = the task may start. */
    async tick(o = {}) {
      const seen = structuredClone(issue); if (!names().some((n) => [pripraveno, navrh, bezi].includes(n))) seen.comments = [];
      const { lines } = await zadavatelRiskStep({ client, snap: { issues: [seen] }, wq, riskCfg, actors: ACTORS, write: true, ...o });
      return { lines, starts: seen.labels.some((l) => (l.name ?? l) === pripraveno) };
    },
  };
}
/** Asked by the guard, nothing answered yet. */
const askedWorld = async (o) => { const w = world(o); await w.tick(); assert.deepEqual([w.state(), w.questions()], [[navrh], 1]); return w; };

describe('is the shared queue on?', () => {
  const on = (answer) => fleetQueue({ call: async () => { if (answer instanceof Error) throw answer; return answer; } }, wq, 'cs')();
  test('only the label with the mark at the start of its description; anything else, an error included, is off', async () => {
    for (const description of [FLEET_MARK, ON]) assert.equal(await on({ name: QUEUED, description }), QUEUED);
    for (const description of [null, undefined, '', 'Čeká na řadu', `x ${FLEET_MARK}`, `${FLEET_MARK}0 x`, 'Teamwain-Fleet-V1']) assert.equal(await on({ name: QUEUED, description }), null, String(description));
    for (const bad of [error(404), error(502), undefined, null, {}, { name: 'jiny', description: ON }]) assert.equal(await on(bad), null);
  });
  test('GitHub is asked once however often the answer is needed, and not at all when nobody needs it', async () => {
    let calls = 0; const fleet = fleetQueue({ call: async () => { calls += 1; return { name: QUEUED, description: ON }; } }, wq, 'cs');
    assert.equal(calls, 0); assert.deepEqual([await fleet(), await fleet()], [QUEUED, QUEUED]); assert.equal(calls, 1);
    const w = world({ touches: PLAIN }); await w.tick(); assert.deepEqual(w.asked, []);
  });
  test('the name goes with the ready label of the project, then with its language', () => {
    const of = (ready, lang) => queuedLabelOf({ labels: { state: { pripraveno: ready } } }, lang);
    assert.deepEqual([of('prompt:pripraveno', 'en'), of('prompt:ready', 'cs'), of('own', 'cs'), of('own', 'en'), of('own', 'de')], ['prompt:ve-fronte', 'prompt:queued', 'prompt:ve-fronte', 'prompt:queued', 'prompt:queued']);
  });
});

describe('"yes" to a sensitive task', () => {
  test('on: it waits for its turn, the person is told so, and it starts only when the server lets it', async () => {
    const w = await askedWorld(); w.say(PERSON, 'ano');
    assert.equal((await w.tick()).starts, false);
    assert.deepEqual(w.state(), [QUEUED]); assert.equal(w.everReady(), false); assert.equal(w.asked.length, 1);
    const last = w.issue.comments.at(-1).body; assert.ok(last.startsWith(APPROVE_MARK) && last.includes(t('dispatch.approve.queued', {}, 'cs')) && last.includes('čeká na řadu'));
    const before = w.writes.length; await w.tick(); assert.deepEqual([w.state(), w.writes.length], [[QUEUED], before], 'an approved task stays in the line');
    w.turn(); assert.equal((await w.tick()).starts, true); assert.deepEqual([w.state(), w.questions()], [[pripraveno], 1]);
  });
  for (const [name, description] of [['no label', null], ['a label made by hand', 'Moje fronta'], ['GitHub fails', 502]]) test(`${name}: it starts at once, with the same writes as without the queue`, async () => {
    const w = await askedWorld({ description }); w.say(PERSON, 'ano'); await w.tick();
    assert.deepEqual(w.state(), [pripraveno]); assert.deepEqual(w.writes.slice(-2), [['PUT', [PROMPT, pripraveno]], ['POST', APPROVE_MARK]]);
    assert.ok(w.issue.comments.at(-1).body.includes(t('dispatch.approve.done', {}, 'cs')));
  });
  test('two "yes" in a row: one place in the line, one confirmation', async () => {
    const w = await askedWorld(); w.say(PERSON, 'ano'); w.say(PERSON, 'ano'); await w.tick(); const n = w.writes.length;
    w.say(PERSON, 'ano'); await w.tick(); await w.tick();
    assert.deepEqual([w.state(), w.writes.length], [[QUEUED], n]);
  });
  test('approved, then back in the draft: the old "yes" does not put it in the line again', async () => {
    const w = await askedWorld(); w.say(PERSON, 'ano'); w.fail.add('POST'); await w.tick(); w.fail.clear(); assert.deepEqual(w.state(), [QUEUED]);
    w.label(PERSON, [PROMPT, navrh]); const n = w.writes.length; await w.tick(); assert.deepEqual([w.state(), w.writes.length], [[navrh], n]);
    w.say(PERSON, 'ano'); await w.tick(); assert.deepEqual([w.state(), w.questions()], [[navrh], 2], 'a new one is asked about');
  });
  test('the text changed between the question and the answer: asked again, not in the line', async () => {
    const w = await askedWorld(); w.rewrite('\nnew'); w.say(PERSON, 'ano'); await w.tick();
    assert.deepEqual([w.state(), w.questions()], [[navrh], 2]);
  });
  test('the label cannot be written: no confirmation, a new question; the next "yes" works', async () => {
    const w = await askedWorld(); w.say(PERSON, 'ano'); w.fail.add('PUT'); await w.tick();
    assert.deepEqual([w.state(), w.questions()], [[navrh], 2]); assert.ok(!w.issue.comments.some((c) => c.body.startsWith(APPROVE_MARK)));
    w.fail.clear(); w.say(PERSON, 'ano'); await w.tick(); assert.deepEqual(w.state(), [QUEUED]);
  });
  for (const [name, writer] of [['a person', PERSON], ['a bot', BOT]]) test(`the confirmation cannot be written (the Dispatcher writes as ${name}): the task still gets its turn, without another question`, async () => {
    const w = await askedWorld({ writer }); w.say(PERSON, 'ano'); w.fail.add('POST'); await w.tick(); w.fail.clear(); assert.deepEqual(w.state(), [QUEUED]);
    for (let i = 0; i < 3 && !(w.state()[0] === pripraveno && (await w.tick()).starts); i += 1) { await w.tick(); if (w.state()[0] === QUEUED) w.turn(); }
    assert.deepEqual([w.state(), w.questions()], [[pripraveno], 1]);
  });
});

describe('a sensitive task without approval never waits in the line', () => {
  test('the role put it there: back to the draft with the question; a shadow pass writes nothing', async () => {
    const w = world(); w.label(AI, [PROMPT, QUEUED]);
    await w.tick({ write: false }); assert.deepEqual([w.state(), w.writes], [[QUEUED], []]);
    await w.tick(); assert.deepEqual([w.state(), w.questions()], [[navrh], 1]);
    w.label(AI, [PROMPT, QUEUED]); await w.tick(); assert.deepEqual([w.state(), w.questions()], [[navrh], 1], 'an AI cannot push it there either');
  });
  test('a task on ordinary files stays; a queue that is off is not looked after', async () => {
    const plain = world({ touches: PLAIN }); plain.label(AI, [PROMPT, QUEUED]); await plain.tick(); assert.deepEqual([plain.state(), plain.writes], [[QUEUED], []]);
    const off = world({ description: 'Moje fronta' }); off.label(AI, [PROMPT, QUEUED]); await off.tick(); assert.deepEqual([off.state(), off.writes], [[QUEUED], []]);
  });
  test('a rewritten task that was approved before goes back and is asked about', async () => {
    const w = await askedWorld(); w.say(PERSON, 'ano'); await w.tick(); w.rewrite('\nnew'); await w.tick();
    assert.deepEqual([w.state(), w.questions()], [[navrh], 2]);
  });
  test('a person puts it in the line, or starts it at once, with their own hand: it is not taken back', async () => {
    const w = await askedWorld(); w.label(PERSON, [PROMPT, QUEUED]); await w.tick(); assert.deepEqual(w.state(), [QUEUED]);
    w.turn(); assert.equal((await w.tick()).starts, true);
    const now = await askedWorld(); now.label(PERSON, [PROMPT, QUEUED]); now.label(PERSON, [PROMPT, QUEUED, pripraveno]); now.label(PERSON, [PROMPT, pripraveno]);
    now.label(BOT, [PROMPT, bezi]); now.label(BOT, [PROMPT, pripraveno]); assert.equal((await now.tick()).starts, true, 'taking the other label away is not taking the task back');
  });
  test('the person takes it out of the line: a label of a machine does not start it', async () => {
    const w = await askedWorld(); w.label(PERSON, [PROMPT, QUEUED]); w.label(PERSON, [PROMPT]); w.label(BOT, [PROMPT, pripraveno]);
    assert.deepEqual([(await w.tick()).starts, w.state()], [false, [navrh]]);
  });
  test('comments that cannot be read: nothing is written, the next pass decides', async () => {
    const w = world(); w.label(AI, [PROMPT, QUEUED]); w.fail.add('/issues/5/comments');
    const { lines } = await w.tick(); assert.deepEqual([w.state(), w.writes], [[QUEUED], []]); assert.match(lines.join('\n'), /#5: čeká na řadu, komentáře nejdou přečíst \(HTTP 502\)/);
    w.fail.clear(); await w.tick(); assert.deepEqual(w.state(), [navrh]);
  });
});

describe('the answer to a question of the Implementer', () => {
  const answered = (o, state = bezi) => { const w = world({ touches: PLAIN, ...o }); w.label(AI, [PROMPT, state, WAITING_LABEL]); w.say(AI, `${IDEA_ASK_MARK}\n1. Jaká barva?`); w.say(PERSON, 'modrá'); return w; };
  for (const state of [bezi, pripraveno]) test(`on: from "${state}" it waits for its turn and the person is told so`, async () => {
    const w = answered({}, state); assert.equal((await w.tick()).starts, false);
    assert.deepEqual(w.writes, [['PUT', [PROMPT, QUEUED]], ['POST', ANSWER_ACK_MARK]]); assert.match(w.issue.comments.at(-1).body, /čeká na řadu/);
    await w.tick(); assert.equal(w.writes.length, 2);
  });
  test('off: straight back to the Implementer', async () => {
    for (const description of [null, 'Moje fronta', 502]) { const w = answered({ description }); assert.equal((await w.tick()).starts, true); assert.deepEqual(w.writes, [['PUT', [PROMPT, pripraveno]], ['POST', ANSWER_ACK_MARK]]); }
  });
  test('the label cannot be written: no comment, the next pass tries again', async () => {
    const w = answered(); w.fail.add('PUT'); await w.tick(); assert.deepEqual([w.writes, w.state()], [[], [bezi]]);
    w.fail.clear(); await w.tick(); assert.deepEqual(w.state(), [QUEUED]);
  });
});

test('the setup never creates the label (it is the switch); the team view names the state in every language', () => {
  const { names } = wantedLabels(FIXTURE_PROJECT); assert.ok(names.includes(pripraveno));
  for (const lang of ['cs', 'en', 'de']) { assert.ok(!names.includes(emit('label.veFronte', lang))); assert.notEqual(t('team.state.veFronte', {}, lang), 'team.state.veFronte'); }
  const issue = { number: 5, title: 'T', author: OWNER, assignees: [], labels: [PROMPT, QUEUED] };
  assert.deepEqual(issuesByState([issue], wq).veFronte.map((i) => i.number), [5]);
});
test('the role Zadavatel knows the queue in every language: the label, the mark, "instead of ready", never for a task that needs a "yes"', () => {
  for (const lang of ['cs', 'en', 'de']) {
    const role = readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', lang, 'routines', 'zadavatel.md'), 'utf8').replaceAll('{{tokens.label.veFronte}}', emit('label.veFronte', lang)).replaceAll('{{tokens.label.pripraveno}}', emit('label.pripraveno', lang));
    const rule = role.split('\n').find((l) => l.startsWith('5. **')), queued = emit('label.veFronte', lang);
    assert.ok(rule.includes(`/labels/${queued}`) && rule.includes(`\`${FLEET_MARK}\``), lang);
    assert.match(rule, new RegExp(`\`${queued}\` \\*\\*(místo|instead of|statt)\\*\\* \`${emit('label.pripraveno', lang)}\``), lang);
    assert.match(rule, new RegExp(`(Zadání s \`ask\` \`${queued}\` nikdy|A task with \`ask\` never gets \`${queued}\`|Eine Aufgabe mit \`ask\` bekommt \`${queued}\` nie)`), lang);
  }
});
