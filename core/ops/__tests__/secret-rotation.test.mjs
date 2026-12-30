// New in the port (T4g #171): the alert of secrets that are due / overdue goes through the NOTIFY adapter. node --test, no network: `send` is injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertMessage, notifyRotation } from '../secret-rotation.mjs';

const NOW = new Date('2026-12-10T12:00:00Z');
const E = (over = {}) => ({ name: 'MAIL_API_KEY', maxAgeDays: 90, lastRotated: '2026-10-01', ...over });
const data = (...secrets) => ({ schemaVersion: 1, secrets });

test('nothing due = no message (silence is the answer); overdue -> an error-level message with names and numbers only', () => {
  assert.equal(alertMessage(data(E()), { now: NOW }), null);
  const m = alertMessage(data(E(), E({ name: 'OLD_KEY', lastRotated: '2026-01-01' })), { now: NOW, project: 'acme/demo' });
  assert.equal(m.level, 'error');
  assert.match(m.text, /^🚨 Secret rotation \(acme\/demo\): 1 secret\(s\) need attention/);
  assert.match(m.text, /- OLD_KEY: OVERDUE by \d+ days/);
  assert.match(m.text, /teamwain secrets plan <NAME>/);
  assert.ok(!m.text.includes('MAIL_API_KEY'), 'a healthy secret is not listed');
});

test('--min widens the net: due-soon and no-date reach the message at the lower levels, never at the default', () => {
  const d = data(E({ lastRotated: '2026-09-20' }), E({ name: 'NO_DATE', lastRotated: null }));
  assert.equal(alertMessage(d, { now: NOW }), null);
  assert.equal(alertMessage(d, { now: NOW, min: 'due-soon' }).level, 'warn');
  assert.match(alertMessage(d, { now: NOW, min: 'due-soon' }).text, /MAIL_API_KEY: due in 9 days/);
  assert.doesNotMatch(alertMessage(d, { now: NOW, min: 'due-soon' }).text, /NO_DATE/);
  assert.match(alertMessage(d, { now: NOW, min: 'no-date' }).text, /NO_DATE: no date/);
  assert.throws(() => alertMessage(d, { now: NOW, min: 'whatever' }), /min must be one of/);
});

test('a data error is itself a message (a broken file must not look like "all fine"); the highest level wins', () => {
  const m = alertMessage(data(E({ maxAgeDays: 0 })), { now: NOW });
  assert.equal(m.level, 'error');
  assert.match(m.text, /1 data error/);
  assert.match(m.lines[0], /^data error: secrets\[0\] \(MAIL_API_KEY\): maxAgeDays/);
});

test('notifyRotation sends once through the injected channel; nothing to say = not sent; a refusing channel is reported', async () => {
  const sent = [];
  const send = async (text, o) => { sent.push([text, o]); return { sent: true }; };
  assert.deepEqual(await notifyRotation(data(E()), { send, now: NOW }), { sent: false, message: null });
  assert.equal(sent.length, 0);
  const r = await notifyRotation(data(E({ lastRotated: '2026-01-01' })), { send, now: NOW });
  assert.equal(r.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].alert, 'secret-rotation');
  const refused = await notifyRotation(data(E({ lastRotated: '2026-01-01' })), { send: async () => ({ sent: false, reason: 'no chat' }), now: NOW });
  assert.equal(refused.sent, false);
});
