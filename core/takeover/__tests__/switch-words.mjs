// Shared by switch-report.test.mjs (T94l, #967): one result of every state in words.
import { switchErrorLines, switchLines } from '../switch-report.mjs';

const CODES = ['notTakenOver', 'partOff', 'notInstalled', 'syncFirst', 'replaced', 'noOwnSwitch', 'checksFirst', 'mergeFirst', 'deployOpen', 'unlocked', 'branch', 'noSuchFile', 'both', 'stale', 'alsoDoes', 'two', 'unsure', 'busy', 'record', 'checksOff', 'noComparison'];
const over = { direction: 'switch', part: 'merge', ours: ['teamwain-captain.yml'], off: ['old-train.yml'], confirmed: true, problems: [] };
const back = { direction: 'back', part: 'merge', ours: ['teamwain-captain.yml'], files: ['old-train.yml'], deployStays: true, mergeStays: true, problems: [] };
const stands = { done: false, on: [], busy: [], missing: [], gone: ['deleted.yml'], oursStillOn: false, taken: false, broken: null, recordLeft: true };
const problems = [...CODES.map((code) => ({ code, items: ['a.yml'] })), { code: 'notCompared', items: ['checks', 'approval', 'merge'] }, { code: 'approvals', items: [{ code: 'looser', items: ['merge-pr'] }] }];

/** `[name, lines]` */
export async function runs(lang) {
  const say = (name, r) => [name, switchLines(r, 'acme/app', lang)];
  return [
    ...['checks', 'reports', 'issues', 'updates', 'cleanup', 'dispatch', 'merge', 'deploy'].flatMap((part) => [say(`ready ${part}`, { ...over, part, state: 'ready' }), say(`back ${part}`, { ...back, part, state: 'ready' })]),
    say('refused', { ...over, state: 'refused', problems }), say('already', { ...over, state: 'already' }), say('ready', { ...over, state: 'ready' }), say('nothing of theirs', { ...over, off: [], state: 'ready' }), say('done', { ...over, state: 'done' }),
    say('undone', { ...over, state: 'failed', outcome: { why: 'busy', detail: '', busy: ['old-train.yml'], files: ['old-train.yml'], back: { ...stands, on: ['old-train.yml'], done: true } } }),
    say('undoneNone', { ...over, off: [], state: 'failed', outcome: { why: 'failed', detail: 'HTTP 500', busy: [], files: [], back: { ...stands, done: true } } }),
    say('notUndone', { ...over, state: 'failed', outcome: { why: 'failed', detail: 'HTTP 500', busy: [], files: ['old-train.yml'], back: null } }),
    say('backDone', { ...back, state: 'done', outcome: { ...stands, on: ['old-train.yml'], done: true } }), say('backUnknown', { ...back, files: [], state: 'done', outcome: { ...stands, done: true } }),
    say('backRefused', { ...back, state: 'refused', problems: [{ code: 'noSuchFile', items: ['x.yml'] }] }),
    say('backBusy', { ...back, state: 'failed', outcome: { ...stands, busy: ['teamwain-captain.yml'] } }),
    say('backTaken', { ...back, state: 'failed', outcome: { ...stands, taken: true } }), say('backBroken', { ...back, state: 'failed', outcome: { ...stands, broken: 'HTTP 502', missing: ['old-train.yml'] } }),
    say('backLate', { ...back, state: 'failed', outcome: { ...stands, on: ['old-train.yml'], busy: ['teamwain-captain.yml'] } }),
    say('backPartly', { ...back, state: 'failed', outcome: { ...stands, missing: ['old-train.yml'], oursStillOn: true } }),
    ...['noToken', 'failed', 'backByHand'].map((code) => [code, switchErrorLines({ code, part: 'merge', repo: 'acme/app', why: 'HTTP 500' }, lang)]),
  ];
}
