// T50c (#528): `teamwain doctor --online` recognises the first run of the hourly routine and gives advice when none shows up. The signal is the ONE of core/dispatch/ai-mode.mjs
// (AI_FIRST_RUN_STATES: an issue / PR with a state label the task sets), the check exists only for `ai.mode: chat-task`.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHourlyRoutineOnline, firstRunLabels, HOURLY_FILE, FIRST_RUN_GRACE_MS } from '../checks-hourly.mjs';
import { onlineChecks } from '../online.mjs';
import { AI_FIRST_RUN_STATES } from '#core/dispatch/ai-mode.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { baseFacts, ids } from './helpers.mjs';

const INSTALLED = '2026-12-17T10:00:00Z';
const at = (ms) => new Date(Date.parse(INSTALLED) + ms);
const commit = (date) => ({ commit: { committer: { date } } });
const issue = (over = {}) => ({ number: 7, updated_at: '2026-12-17T11:00:00Z', ...over });
/** read-only fake client: `labelled` = { <label name>: [issues] } answers `/issues?...labels=<name>`; an Error value is thrown with its status */
function client({ commits = [commit(INSTALLED)], labelled = {} } = {}) {
  const calls = [];
  const pick = (v) => { if (v instanceof Error) throw v; return v; };
  return {
    calls,
    call: async (m, p) => {
      calls.push(`${m} ${p}`);
      if (p.includes('/commits?')) return pick(commits);
      const label = decodeURIComponent(p.match(/labels=([^&]+)/)?.[1] ?? '');
      if (p.includes('/issues?')) return pick(labelled instanceof Error ? labelled : labelled[label] ?? []);
      throw new Error(`unexpected ${p}`);
    },
  };
}
const status = (n) => Object.assign(new Error('x'), { status: n });
const facts = (now, mode = 'chat-task') => baseFacts({ now }, (c) => (mode ? { ...c, ai: { mode } } : c));

describe('doctor: first run of the hourly routine (online, ai.mode chat-task)', () => {
  test('one signal with the checklist: the state labels are exactly AI_FIRST_RUN_STATES (bezi, review, slouceno), asked after the install', async () => {
    assert.deepEqual(firstRunLabels(facts(at(0))), AI_FIRST_RUN_STATES.map((k) => emit(`label.${k}`, 'en')));
    assert.equal(firstRunLabels(facts(at(0))).length, AI_FIRST_RUN_STATES.length);
    const gh = client();
    await checkHourlyRoutineOnline(gh, facts(at(3600e3)));
    const asked = gh.calls.filter((c) => c.includes('/issues?'));
    assert.equal(asked.length, AI_FIRST_RUN_STATES.length);
    assert.ok(asked.every((c) => c.includes(`since=${encodeURIComponent('2026-12-17T10:00:00.000Z')}`)));
  });
  test('an issue / PR with a state label touched after the install = "AI is connected" (info, not a warning)', async () => {
    for (const label of firstRunLabels(facts(at(0)))) {
      const out = await checkHourlyRoutineOnline(client({ labelled: { [label]: [issue()] } }), facts(at(5 * 3600e3)));
      assert.deepEqual(ids(out), ['info:hourly-routine'], label);
      assert.match(out[0].message, /AI is connected ✓/);
      assert.match(out[0].message, /2026-12-17T11:00:00\.000Z/);
    }
  });
  test('a label that is not a state label of the task (idea, waiting) is no first run', async () => {
    const out = await checkHourlyRoutineOnline(client({ labelled: { 'teamwain:idea': [issue()], 'teamwain:ceka-na-info': [issue()] } }), facts(at(5 * 3600e3)));
    assert.deepEqual(ids(out), ['warn:hourly-routine']);
  });
  test('no trace more than 2 hours after the install = a warning with advice (reopen "Finish with Claude"); within 2 hours = a quiet info', async () => {
    const late = await checkHourlyRoutineOnline(client(), facts(at(FIRST_RUN_GRACE_MS + 60e3)));
    assert.deepEqual(ids(late), ['warn:hourly-routine']);
    assert.match(late[0].message, /Finish with Claude/);
    assert.match(late[0].message, /connect the repo/);
    assert.deepEqual(ids(await checkHourlyRoutineOnline(client(), facts(at(FIRST_RUN_GRACE_MS - 60e3)))), ['info:hourly-routine']);
  });
  test('the install time is the OLDEST commit of the routine file (a later edit does not restart the clock)', async () => {
    const out = await checkHourlyRoutineOnline(client({ commits: [commit('2026-12-17T12:00:00Z'), commit(INSTALLED)] }), facts(at(FIRST_RUN_GRACE_MS + 60e3)));
    assert.deepEqual(ids(out), ['warn:hourly-routine']);
  });
  test('no commit of the routine file on the default branch = not installed = nothing is said and nothing else is read', async () => {
    const gh = client({ commits: [] });
    assert.deepEqual(await checkHourlyRoutineOnline(gh, facts(at(9 * 3600e3))), []);
    assert.equal(gh.calls.length, 1);
    assert.ok(gh.calls[0].includes(encodeURIComponent(HOURLY_FILE)));
  });
  test('unreadable: 404 = nothing to judge, 403 = an info, anything else = a warning; never a silent pass', async () => {
    assert.deepEqual(ids(await checkHourlyRoutineOnline(client({ commits: status(500) }), facts(at(9 * 3600e3)))), ['warn:hourly-routine']);
    assert.deepEqual(ids(await checkHourlyRoutineOnline(client({ labelled: status(500) }), facts(at(9 * 3600e3)))), ['warn:hourly-routine']);
    assert.deepEqual(await checkHourlyRoutineOnline(client({ commits: status(404) }), facts(at(0))), []);
    assert.deepEqual(ids(await checkHourlyRoutineOnline(client({ commits: status(403) }), facts(at(0)))), ['info:hourly-routine']);
  });
});

describe('doctor: the hourly check is shown only for ai.mode chat-task', () => {
  test('no `ai` or `routines-api` = nothing is said and nothing is read (the old behaviour)', async () => {
    for (const mode of [null, 'routines-api']) {
      const gh = client();
      assert.deepEqual(await checkHourlyRoutineOnline(gh, facts(at(9 * 3600e3), mode)), [], String(mode));
      assert.equal(gh.calls.length, 0);
    }
  });
  test('wired into onlineChecks, which stays read-only (GET only); a chat-task project gets the line, another does not', async () => {
    const gh = client({ labelled: { [firstRunLabels(facts(at(0)))[0]]: [issue()] } });
    const out = await onlineChecks(facts(at(3600e3)), gh);
    assert.ok(ids(out).includes('info:hourly-routine'));
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
    assert.ok(!ids(await onlineChecks(facts(at(3600e3), null), client())).includes('info:hourly-routine'));
  });
  test('texts exist in every language', () => {
    for (const lang of LANGUAGES) for (const k of ['connected', 'waiting', 'noRun', 'unreadable', 'unreadableInfo']) assert.ok(t(`doctor.hourly.${k}`, { repo: 'a/b', status: 1, date: 'd', since: 's' }, lang).length > 10, `${lang} ${k}`);
  });
});
