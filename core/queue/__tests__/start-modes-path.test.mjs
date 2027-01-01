// T214 (#1435): the whole way of a task in the modes without a Dispatcher, over a small fake of GitHub that moves `updated_at` as the real one does: the person labels it, the REAL workflow task `ack` answers, the role downloads
// (fetch-ideas.mjs -> claim-input.mjs) and runs `claim`. Seen in a copy of a project: our own message behind the label voided the consent, and the advice for a draft led in a circle.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { main as fetchIdeas } from '#core/connections/bin/fetch-ideas.mjs';
import { main as claimInput } from '#core/dispatch/bin/claim-input.mjs';
import { tmp } from '#core/init/__tests__/helpers.mjs';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { body, claimFile, person, project, viaAi } from './claim-project.mjs';

const { run: ack } = await import(pathToFileURL(join(TEMPLATES_DIR, '..', 'scripts', 'workflows', 'ack.mjs')).href); // computed: a literal import out of core/ is counted as coupling
const HAND = { actor: person.user }, AI = { actor: person.user, ...viaAi }, BOT = { login: 'github-actions[bot]', type: 'Bot' };
const TEXT = body({ idea: null }), OTHER = TEXT.replace('Names and days off.', 'Names and salaries.');

/** One task on GitHub. Every write takes a minute and moves `updated_at`; a rewritten text leaves no event, as in the REST API. */
function github(p, labels) {
  let clock = Date.parse('2026-12-28T08:00:00Z');
  const tick = () => new Date(clock += 60_000).toISOString().replace('.000', '');
  const issue = { number: 5, title: 'Step', state: 'open', labels: labels.map((name) => ({ name })), body: TEXT, updated_at: tick(), ...person, ...viaAi }, events = [], comments = [];
  const touch = () => { issue.updated_at = tick(); return issue.updated_at; };
  const say = (user, text, over = {}) => { const at = touch(); comments.push({ id: comments.length + 1, user, body: text, created_at: at, updated_at: at, ...over }); };
  const label = (name, by = HAND) => { issue.labels.push({ name }); events.push({ event: 'labeled', label: { name }, created_at: touch(), ...by }); return structuredClone({ action: 'labeled', label: { name }, issue }); };
  return {
    issue, comments, say, label,
    unlabel: (name, by = HAND) => { issue.labels = issue.labels.filter((l) => l.name !== name); events.push({ event: 'unlabeled', label: { name }, created_at: touch(), ...by }); },
    edit: (over) => { Object.assign(issue, over); touch(); },
    /** The workflow for one event; the event carries the task as it was then. */
    ack: async (event) => assert.equal(await ack({ env: { GITHUB_EVENT_NAME: 'issues', GITHUB_REPOSITORY: 'acme/demo', TEAMWAIN_PROJECT_ROOT: p.dir }, readEvent: () => event, out: () => {}, client: { paginate: async () => comments, call: async (_, __, sent) => say(BOT, sent.body) } }), 0),
    claim: async () => {
      const dir = tmp(), raw = join(dir, 'raw.json'), out = join(dir, 'issues.json');
      const get = (path) => ({ data: path.includes('/comments?') ? comments : path.includes('/events?') ? events : null, said: {} });
      writeFileSync(raw, JSON.stringify([issue]));
      assert.equal(await fetchIdeas(['--repo', 'acme/demo', '--out', dir, '--raw', raw], { write: () => {}, get }), 0);
      claimInput(['--raw', raw, '--deps', dir, '--out', out, '--ideas', 'yes']);
      return claimFile(p, out);
    },
  };
}
const starts = async (g) => assert.deepEqual(await g.claim(), { code: 0, out: '5' });
const refused = async (g, why) => { const r = await g.claim(); assert.equal(r.code, 2, r.out); assert.match(r.out, why); };
const CHANGED = /the task changed after your consent/, READY = 'prompt:ready', DRAFT = 'prompt:draft';

describe('person-start: our own message under the task does not void the consent', () => {
  const p = project(undefined, { aiMode: 'person-start', sessions: 'codex' });
  /** The label by hand and the message behind it. */
  const agreed = async () => { const g = github(p, ['prompt']); await g.ack(g.label(READY)); assert.equal(g.comments.length, 1); return g; };

  test('label, message, `claim` starts; a later comment changes nothing on a text that is still the same', async () => {
    const g = await agreed();
    await starts(g);
    g.say(person.user, 'I will look at it', viaAi); await starts(g);
  });
  test('a text or a title rewritten before the message or behind it does not start; the advice then works', async () => {
    const before = github(p, ['prompt']), event = before.label(READY);
    before.edit({ body: OTHER }); await before.ack(event); await refused(before, CHANGED);
    for (const over of [{ body: OTHER }, { title: 'Another step' }]) { const g = await agreed(); g.edit(over); await refused(g, CHANGED); }
    const g = await agreed();
    g.edit({ body: OTHER }); g.unlabel(READY); await g.ack(g.label(READY));
    assert.equal(g.comments.length, 2, 'a new text = a new message'); await starts(g);
  });
  test('the same text gets no second message and still starts', async () => {
    const g = await agreed();
    g.unlabel(READY); await g.ack(g.label(READY)); assert.equal(g.comments.length, 1); await starts(g);
  });
  test('the fingerprint counts only from the bot of the workflows, unedited, behind the label and as the newest one', async () => {
    const mark = (await (async () => { const g = github(p, ['prompt']); g.issue.body = OTHER; await g.ack(g.label(READY)); return g.comments[0].body; })());
    for (const [user, over] of [[person.user, {}], [person.user, viaAi], [{ login: 'other[bot]', type: 'Bot' }, {}], [{ login: BOT.login, type: 'User' }, {}]]) {
      const g = await agreed(); g.edit({ body: OTHER }); g.say(user, mark, over); await refused(g, CHANGED);
    }
    const edited = await agreed(); edited.edit({ body: OTHER }); edited.comments[0].body = mark; edited.comments[0].updated_at = edited.issue.updated_at; await refused(edited, CHANGED);
    const old = github(p, ['prompt']); old.say(BOT, mark); old.label(READY); old.edit({ body: OTHER }); await refused(old, CHANGED);
    const late = github(p, ['prompt']); late.label(READY); late.say(BOT, mark); late.edit({}); await late.ack({ action: 'labeled', label: { name: READY }, issue: { ...late.issue } }); late.edit({ body: OTHER }); await refused(late, CHANGED);
  });
  test('the message is no consent: the label of an AI, also put back behind the one of the person', async () => {
    const ai = github(p, ['prompt']); await ai.ack(ai.label(READY, AI)); await refused(ai, /your consent is missing/);
    const g = await agreed(); g.edit({ body: OTHER }); g.unlabel(READY, AI); await g.ack(g.label(READY, AI)); await refused(g, /your consent is missing/);
  });
});

for (const [mode, options] of [['person-start', { aiMode: 'person-start', sessions: 'codex' }], ['github-automation', { aiMode: 'github-automation', sessions: 'copilot', isPrivate: true }]]) {
  test(`${mode}: the advice for a draft, step by step, starts the task`, async () => {
    const p = project(undefined, options);
    const advice = /first remove the label "prompt:draft" and then add "prompt:ready"/;
    const g = github(p, ['prompt', DRAFT]);
    await refused(g, advice);
    await g.ack(g.label(READY)); await refused(g, advice); // only the second half of the advice
    g.unlabel(DRAFT); g.unlabel(READY); await g.ack(g.label(READY)); await starts(g);
    const plain = github(p, ['prompt', DRAFT]);
    plain.unlabel(DRAFT); await plain.ack(plain.label(READY)); await starts(plain);
    assert.equal(plain.comments.length, mode === 'person-start' ? 1 : 0);
    assert.equal(JSON.parse(readFileSync(join(p.dir, 'teamwain.config.json'), 'utf8')).ai.mode, mode);
  });
}
