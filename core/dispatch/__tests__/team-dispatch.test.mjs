// T8g (#222) patch for core/dispatch: chat-ok counting in a team (head-facts › chatOksForHead) and STOP from any actor (actor-stop.mjs). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chatOksForHead } from '../head-facts.mjs';
import { actorStopStep } from '../actor-stop.mjs';
import { readControl, writeControl } from '../dispatch-control.mjs';

const SHA = 'c'.repeat(40);
const TEAM = { actors: ['anna', 'bob'] };
const ok = (login, over = {}) => ({ id: 1, user: { login }, created_at: '2026-12-11T10:00:00Z', updated_at: '2026-12-11T10:00:00Z', body: `## RECENZE — OK (Chat, riziko B)\n<!-- chat-ok:${SHA} -->`, ...over });
const pr = (comments, over = {}) => ({ number: 7, head: { sha: SHA }, headDate: '2026-12-11T09:00:00Z', comments, ...over });

test('chatOksForHead in a team: the author does not count, another reviewer does; unknown author = none; one actor unchanged', () => {
  assert.equal(chatOksForHead(pr([ok('anna')], { teamTrust: TEAM, issueAuthors: ['anna'] }), TEAM.actors).length, 0);
  assert.equal(chatOksForHead(pr([ok('bob')], { teamTrust: TEAM, issueAuthors: ['anna'] }), TEAM.actors).length, 1);
  assert.equal(chatOksForHead(pr([ok('bob')], { teamTrust: TEAM }), TEAM.actors).length, 0, 'snapshot without authors = fail closed');
  assert.equal(chatOksForHead(pr([ok('bob', { updated_at: '2026-12-11T11:00:00Z' })], { teamTrust: TEAM, issueAuthors: ['anna'] }), TEAM.actors).length, 0, 'edited');
  assert.equal(chatOksForHead(pr([ok('bob')], { teamTrust: { ...TEAM, roles: { reviewers: ['anna'] } }, issueAuthors: ['anna'] }), TEAM.actors).length, 0, 'not a reviewer');
  assert.equal(chatOksForHead(pr([ok('anna')]), ['anna']).length, 1, 'one actor = today');
});

test('STOP from any actor pauses (once per comment); a stranger / edited / start do nothing; resume stays with the admin channels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 't8g-stop-'));
  const controlFile = join(dir, 'control.json');
  const cfg = { commands: { enabled: true, issue: 3 } };
  const now = new Date('2026-12-11T10:30:00Z');
  const c = (id, login, body, edited = false) => ({ id, user: { login }, body, created_at: '2026-12-11T10:10:00Z', updated_at: edited ? '2026-12-11T10:20:00Z' : '2026-12-11T10:10:00Z' });
  const client = (list) => ({ call: async () => list });
  try {
    let r = await actorStopStep({ cfg, client: client([c(1, 'mallory', '/teamwain pauza'), c(2, 'bob', '/teamwain start'), c(3, 'bob', '/teamwain pauza', true)]), now, trust: TEAM, controlFile });
    assert.equal(r.paused, false);
    assert.equal(readControl(controlFile).paused, false);
    r = await actorStopStep({ cfg, client: client([c(4, 'bob', ' /teamwain pauza ')]), now, trust: TEAM, controlFile });
    assert.equal(r.paused, true);
    assert.equal(readControl(controlFile).paused, true);
    writeControl(controlFile, { ...readControl(controlFile), paused: false }); // the admin resumed (bot / signed pulpit)
    r = await actorStopStep({ cfg, client: client([c(4, 'bob', '/teamwain pauza')]), now, trust: TEAM, controlFile });
    assert.equal(readControl(controlFile).paused, false, 'the same comment does not pause again after a resume');
    assert.ok(existsSync(join(dir, 'actor-stop-state.json')) && readFileSync(join(dir, 'actor-stop-state.json'), 'utf8').includes('4'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
