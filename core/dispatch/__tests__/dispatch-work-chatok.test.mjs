// Ported from <upstream> scripts/ops/__tests__/dispatch-work-chatok.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); parity notes in work-helpers.mjs, T2l2 changes in docs/rozhodnuti/T2l2-vyber-prace.md
// ZAMEK-CERVENA (#1341): kandidát recenzenta nese `chatOk` a `hotfix` (podklad pro gateByStage ve 🔴). Bez sítě, syntetický snímek.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { recenzentCandidates } from '../dispatch-work.mjs';
import { ACTORS, OWNER, REPO, gateRisk, labels, repair } from './work-helpers.mjs';

const cfg = { repo: REPO };
const SHA = 'e'.repeat(40);
const OLD = 'a'.repeat(40);
const owner = (body, at) => ({ user: { login: OWNER }, body, created_at: at, updated_at: at });
const report = owner('## REPORT pro Chat\n- hotovo', '2026-11-10T09:00:00Z');
const chatOk = (sha, at = '2026-11-10T09:30:00Z') => owner(`## RECENZE — OK (Chat, riziko B) — hlava \`${sha.slice(0, 7)}\`\n<!-- chat-ok:${sha} -->`, at);
const approved = owner(`## RECENZE — schváleno (A)\n<!-- recenzent:${SHA} -->`, '2026-11-10T09:10:00Z');
const afterApproval = owner('## REPORT pro Chat — Dorovnání', '2026-11-10T09:20:00Z');
const pr = (over = {}) => ({
  number: 9, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: cfg.repo }, headDate: '2026-11-10T08:30:00Z',
  comments: [report], files: ['src/a.ts'], risk: 'B', statuses: [], ...over,
});
const snapOf = (prs) => ({ now: new Date('2026-11-10T10:00:00Z'), repo: cfg.repo, issues: [], closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0 } });
const run = (p, train = { riskB: { mode: 'tap' } }) => recenzentCandidates(snapOf([p]), { repair, labels, train, gateRisk, actors: ACTORS }).candidates;

describe('běžná větev', () => {
  test('platný chat-ok na hlavě → chatOk: true, hotfix: false', () => {
    const [c] = run(pr({ comments: [report, chatOk(SHA)] }));
    assert.equal(c.druh, 'recenzent');
    assert.equal(c.chatOk, true);
    assert.equal(c.hotfix, false);
  });
  test('riziko A bez chat-ok → chatOk: false', () => {
    const [c] = run(pr({ risk: 'A' }));
    assert.equal(c.chatOk, false);
  });
  test('chat-ok na staré hlavě → chatOk: false (kandidát u A vzniká dál)', () => {
    const [c] = run(pr({ risk: 'A', comments: [report, chatOk(OLD)] }));
    assert.equal(c.chatOk, false);
  });
  test('štítek hotfix → hotfix: true', () => {
    const [c] = run(pr({ risk: 'A', labels: ['hotfix'] }));
    assert.equal(c.hotfix, true);
  });
  test('režim veto nese stejnou pravdu v kod i v poli chatOk', () => {
    const p = pr({ vetoPlanOk: true, comments: [report, chatOk(SHA)] });
    const [c] = recenzentCandidates(snapOf([p]), { repair, labels, train: { riskB: { mode: 'veto' } }, codeAllowed: () => true, gateRisk, actors: ACTORS }).candidates;
    assert.equal(c.chatOk, true);
    assert.equal(c.kod, true);
  });
  test('režim veto bez chat-ok → chatOk: false', () => {
    const p = pr({ vetoPlanOk: true });
    const [c] = recenzentCandidates(snapOf([p]), { repair, labels, train: { riskB: { mode: 'veto' } }, codeAllowed: () => true, gateRisk, actors: ACTORS }).candidates;
    assert.equal(c.chatOk, false);
    assert.equal(c.kod, true);
  });
});

describe('větev relabel (vrať štítek)', () => {
  const relabelPr = (over = {}) => pr({ risk: 'A', comments: [report, approved, afterApproval], ...over });
  test('s chat-ok → relabel, chatOk: true', () => {
    const [c] = run(relabelPr({ comments: [report, approved, afterApproval, chatOk(SHA, '2026-11-10T09:40:00Z')] }));
    assert.equal(c.relabel, true);
    assert.equal(c.chatOk, true);
  });
  test('bez chat-ok → relabel, chatOk: false, hotfix podle štítku', () => {
    const [c] = run(relabelPr({ labels: ['hotfix'] }));
    assert.equal(c.relabel, true);
    assert.equal(c.chatOk, false);
    assert.equal(c.hotfix, true);
  });
});
