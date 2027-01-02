// T100d (#1117): the chat itself confirms the connection. The message for Claude says: the task first, then the mark in the installation issue, only then the first run. CH5: the mark is written with other connected apps too (the lock of the project holds them out of the hourly task since T126); the chat itself has no lock, so it reads no words of other people: no comments, no issues of others. The hourly task keeps its own writing as a safety net.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_CONNECTED_MARK, START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { harness, signIn } from './worker-harness.mjs';
import { json, wiz } from './helpers.mjs';
import { RULES, RULE_POINT } from './ai-now-rules.mjs';

const L = wiz('langs');
const M = wiz('model');
const template = (l) => json(`locales/${l}/wizard.json`)['ai.claude.message'];

/** The numbered points of the message; the text before `1)` is point 0. */
const points = (text) => text.split(/(?<![\p{L}\d])[1-9]\) ?/u);
/** The comment the hourly task of this language writes: `{ mark, sentence }`. */
function hourly(lang) {
  const text = readFileSync(new URL(`../../../templates/${lang}/routines/hodinova.md`, import.meta.url), 'utf8');
  const [, mark, sentence] = /```\n +(<!-- teamwain-ai-connected v1 -->)\n +([^\n]+)\n/.exec(text);
  return { mark, sentence };
}

function checkMessage(lang, text) {
  const p = points(text);
  assert.equal(p.length, 6, `${lang}: five points`);
  const [, access, task, mark, run, answer] = p;
  assert.ok(access.includes('add_repo'), `${lang}: 1 = access to the project`);
  assert.ok(task.includes('teamwain-{name}') && task.includes('hodinova.md'), `${lang}: 2 = the task`);
  const { mark: same, sentence } = hourly(L.projectLang(lang));
  assert.equal(same, AI_CONNECTED_MARK);
  for (const part of [`\`${START_TITLE_PREFIX}\``, `\`${AI_CONNECTED_MARK}\``, sentence]) assert.ok(mark.includes(part), `${lang}: 3 = the mark: ${part}`);
  assert.equal(text.split(AI_CONNECTED_MARK).length, 2, `${lang}: the mark is named only in its point`);
  assert.ok(run.length > 5 && !run.includes(START_TITLE_PREFIX), `${lang}: 4 = the run`);
  for (const [rule, at] of Object.entries(RULE_POINT)) assert.equal(p[at].split(RULES[lang][rule]).length, 2, `${lang}: point ${at} says "${rule}" once`);
  assert.ok(task.trim().endsWith(RULES[lang].stop), `${lang}: "stop" closes the point about the task, before the mark`);
  assert.ok(mark.indexOf(RULES[lang].others) < mark.indexOf(AI_CONNECTED_MARK), `${lang}: what not to open stands before the comment`);
  assert.ok(answer.trim().length > 5 && !text.includes('/code/routines'), `${lang}: 5 = the answer alone: with connected apps there is nothing more to do (T126)`);
}

describe('the message for Claude confirms the connection (T100d)', () => {
  for (const l of L.LANGS) test(`${l}: the task, the mark, the run, in this order`, () => checkMessage(l, template(l)));
  for (const l of L.LANGS) test(`${l}: mutations: each rule taken out of the message is caught`, () => {
    for (const rule of Object.keys(RULE_POINT)) assert.throws(() => checkMessage(l, template(l).replace(RULES[l][rule], '')), new RegExp(`says "${rule}" once`), rule);
  });
  test('mutations: the run before the mark, a lost mark and another sentence are caught', () => {
    const en = template('en'), p = points(en);
    const joined = (order) => p[0] + order.map((n, i) => `${i + 1}) ${p[n]}`).join('');
    checkMessage('en', joined([1, 2, 3, 4, 5]));
    for (const bad of [joined([1, 2, 4, 3, 5]), joined([1, 3, 2, 4, 5]), en.replace(AI_CONNECTED_MARK, ''), en.replace('I am starting', 'done')]) assert.throws(() => checkMessage('en', bad), assert.AssertionError);
  });
  test('with the longest names, hours and time zone it stays within both limits and the link carries it whole', () => {
    for (const l of L.LANGS) {
      const c = json(`locales/${l}/wizard.json`);
      const state = { ...M.initialState(l), hours: true, ai: { choice: 'claude', window: '23-22' }, tz: `Region/${'A'.repeat(56)}` };
      const msg = M.claudeMessage(c['ai.claude.message'], 'o'.repeat(39), 'r'.repeat(M.LIMITS.repo), M.claudeWhen(state, c['ai.claude.when.day'], c['ai.claude.when.night'], c['ai.claude.when.always']));
      assert.ok(Array.from(msg).length <= M.LIMITS.message, `${l}: ${Array.from(msg).length}`);
      const url = M.claudeLink('https://claude.ai/new', msg);
      assert.ok(url && url.length <= M.LIMITS.claudeUrl, `${l}: ${url.length}`);
      assert.equal(new URL(url).searchParams.get('q'), msg, l);
    }
  });
});

test('the server: the mark counts from the owner only; two marks (the chat and the hourly task at once) do no harm', async () => {
  const body = '### AI mode\n\nchat-task\n';
  const issues = [{ number: 7, state: 'closed', title: `${START_TITLE_PREFIX} x`, user: { login: 'alice' }, body }];
  const by = (login) => ({ user: { login }, body: `${AI_CONNECTED_MARK}\n${hourly('en').sentence}` });
  const ai = async (comments) => {
    const h = harness({ gh: { issues, comments, configExists: true } });
    const { token } = await signIn(h);
    return (await (await h.req('GET', '/api/projects/proj/progress', { token })).json()).steps.find((s) => s.id === 'ai').state;
  };
  assert.equal(await ai([]), 'pending');
  assert.equal(await ai([by('mallory')]), 'pending');
  assert.equal(await ai([by('alice')]), 'done');
  assert.equal(await ai([by('alice'), by('alice')]), 'done');
});
