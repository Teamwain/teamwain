// T94o (#970): every message says whether it is an alarm, waits for a person or only informs. The lists of alarms below are complete: a new alarm text fails here until somebody adds it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALERTS, ATTENTION, MARKS, attentionOf } from '../attention.mjs';
import { notifyChannel } from '#core/dispatch/notify-channel.mjs';
import { stageAlert } from '#core/dispatch/dispatcher.mjs';
import { flowLivePlan } from '#core/dispatch/flow-report.mjs';
import { mergeMessage } from '#core/dispatch/merge-watch.mjs';
import { escalationMessage, startMessage } from '#core/dispatch/start-watch.mjs';
import { watchAlert } from '#core/dispatch/stall-watch.mjs';
import { ASK_TEXT } from '#core/dispatch/limit-ask.mjs';
import { failureText } from '#core/ops/notify-failure.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const ALARM = Object.keys(MARKS).filter((m) => MARKS[m] === 'alarm').join('|');

/** Alarm texts of the catalogs of messages (`after.conclusion.cancelled` is only the icon of a job in a detail). */
const CATALOG_ALARMS = {
  messages: 'after.conclusion.cancelled after.contextError.line after.haltFailed after.hosting.cancelled after.hosting.failed after.hosting.smokeFailed after.hosting.unknown after.hostingNotStarted after.note.alert after.rollback.done after.rollback.failed batch.blocked skip.crash window.head.failed window.ship.notMerged',
  mobile: 'no.actor no.badVersion no.environment no.failed no.noIssue no.noIssueRight no.noKey no.noTests no.nobody no.notApproved no.red no.repeated no.repeatedReply no.tagExists no.tagFailed no.tagRefused no.testsMissing no.tooLong no.unsent reply.notBuilt setup.stop tagMoved trial.failed trial.fault trial.faultBefore trial.faultKnown trial.faultNoTask trial.faultNotAdded trial.faultReopened trial.no.changed trial.no.noTrial trial.noIssues trial.noKey trial.notOpened trial.openFailed',
  train: 'masterHealth.redMessage',
};
/** Alarm texts written in the code: file -> how many (some go only to the log or the summary of a run). */
const CODE_ALARMS = {
  'adapters/deploy-firebase/bin/admin-notify.mjs': 5, 'adapters/deploy-firebase/bin/plan.mjs': 1, 'adapters/deploy-firebase/bin/rules-notify.mjs': 3,
  'core/approval/recenzent-signer.mjs': 4, 'core/dispatch/bin/wiring-watch.mjs': 1, 'core/dispatch/dispatch-control.mjs': 1, 'core/dispatch/merge-watch.mjs': 2, 'core/dispatch/stall-watch.mjs': 1,
  'core/dispatch/start-watch.mjs': 1, 'core/dispatch/token-watch.mjs': 4, 'core/ops/notify-failure.mjs': 6, 'core/security/deps-audit.mjs': 1, 'core/security/endpoint-probe-report.mjs': 4,
  'core/security/semgrep-report.mjs': 4, 'core/security/semgrep.mjs': 8, 'core/train/cli/batch-finish.mjs': 2, 'core/train/cli/hotfix-run.mjs': 1, 'core/train/cli/plan.mjs': 1,
  'core/train/cli/window-run.mjs': 2, 'core/train/day-summary.mjs': 1, 'core/train/dispatch-deploy.mjs': 1, 'core/train/flake-hunt.mjs': 1, 'core/train/minutes-watch.mjs': 1, 'core/train/newfn-run.mjs': 1, 'core/train/night-summary.mjs': 1,
  'core/train/pr-health.mjs': 1, 'core/train/rollback-alert.mjs': 1,
};
/** Catalog texts whose mark says nothing about the message: icons of a detail, a button, and 📱 (its callers pass `attention: 'waiting'`). */
const OTHER_MARKS = ['after.conclusion.skipped', 'tap.labeled', 'request.reject', 'trial.asked', 'trial.asked.draft'];

for (const lang of ['cs', 'de', 'en']) test(`${lang}: the alarms of the message catalogs are the listed ones and no text has an unknown mark`, () => {
  for (const [file, keys] of Object.entries(CATALOG_ALARMS)) {
    const texts = Object.entries(JSON.parse(readFileSync(join(ROOT, 'locales', lang, `${file}.json`), 'utf8')));
    assert.deepEqual(texts.filter(([, v]) => attentionOf({ text: v }) === 'alarm').map(([k]) => k).sort(), keys.split(' ').sort(), file);
    const unknown = texts.filter(([, v]) => /^\p{Extended_Pictographic}/u.test(v) && !Object.keys(MARKS).some((m) => v.startsWith(m))).map(([k]) => k);
    assert.deepEqual(unknown.filter((k) => !OTHER_MARKS.includes(k)), [], file);
  }
});

test('the alarms written in the code are the listed ones', () => {
  const found = {};
  for (const dir of ['adapters', 'bin', 'core']) for (const f of readdirSync(join(ROOT, dir), { recursive: true })) {
    if (!f.endsWith('.mjs') || f.includes('__tests__')) continue;
    const code = readFileSync(join(ROOT, dir, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n');
    const n = code.match(new RegExp(`['"\`](?:${ALARM}) (?!≤)`, 'gu'))?.length;
    if (n) found[`${dir}/${f}`] = n;
  }
  assert.deepEqual(found, CODE_ALARMS);
});

test('messages of the Dispatcher and the server through the notify channel', async () => {
  const kindOf = async (text, opts) => { let got; await notifyChannel({ send: async (m) => { got = m; return { sent: true }; } }).send(text, opts); return got.attention; };
  const now = new Date('2026-12-23T12:00:00Z');
  const flow = flowLivePlan({ over: [{ key: 'k', sha: 's', state: 'nasazeni', target: 7, owner: 'x', since: '2026-12-23T11:00:00Z', limit: 90 }], now });
  assert.equal(await kindOf(flow.text, { alert: flow.alert }), 'alarm');
  const merged = mergeMessage([{ number: 7, title: 'x', login: 'y', mergedAt: now.toISOString(), reason: 'z' }]);
  assert.equal(await kindOf(merged, { alert: watchAlert.merge(merged) }), 'alarm');
  assert.equal(await kindOf(escalationMessage([7])), 'alarm');
  assert.equal(await kindOf('x', { alert: stageAlert('⛔') }), 'alarm');
  for (const unit of ['tw-dispatch', 'tw-dispatch-bot', 'tw-dispatch-update', 'tw-dispatch-usage', 'tw-ctl-runner', 'other']) assert.equal(await kindOf(failureText(unit, { prefix: 'tw', host: 'h' })), 'alarm', unit);
  assert.equal(await kindOf(startMessage({ target: 7, routine: 'x', firedAt: now.toISOString() })), 'waiting');
  assert.equal(await kindOf(ASK_TEXT), 'waiting');
  assert.equal(await kindOf('⏸️ x', { alert: 'ceka-na-vlastnika' }), 'waiting');
  assert.equal(await kindOf('⏸️ x', { alert: null }), 'info');
  assert.equal(await kindOf('⛔ paused', { attention: 'info' }), 'info', 'the answer to an own command');
});

test('the rules: the strongest signal wins, buttons wait, an unknown alert rings, there is always a kind', () => {
  for (const [msg, want] of [
    [{ text: '✅ a\n🟡 b' }, 'waiting'], [{ text: '✅ a\n🔴 b' }, 'alarm'], [{ text: '🟡 a', level: 'error' }, 'waiting'], [{ text: '✅ a', alert: 'bezpecnost' }, 'alarm'],
    [{ text: '[DRY-RUN — x]\n🔴 a' }, 'alarm'], [{ text: '[DRY-RUN] ✅ a', level: 'warn' }, 'info'], [{ text: '🔴 a', replyMarkup: {} }, 'waiting'], [{ text: 'a', alert: 'new-kind' }, 'alarm'],
    [{ text: 'a', level: 'error' }, 'alarm'], [{ text: 'a', level: 'warn' }, 'waiting'], [{ text: '🔴 a', attention: 'info' }, 'info'], [{ text: 'a', attention: 'nonsense' }, 'info'], [{}, 'info'],
  ]) assert.equal(attentionOf(msg), want, JSON.stringify(msg));
  for (const a of [...Object.values(MARKS), ...Object.values(ALERTS)]) assert.ok(ATTENTION.includes(a));
});
