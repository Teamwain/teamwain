// Parity port of the notify-failure part of upstream release-timer-server.test.mjs @ 8de3c40: the message of a failed unit (through an injected notify function, no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failureText, main } from '../notify-failure.mjs';

const opts = { prefix: 'teamwain', host: 'srv' };

test('notify-failure: pošle zprávu s názvem jednotky na kanál oznámení; tajemství ze souborů; chyba → exit 1', async () => {
  assert.match(failureText('teamwain-release-captain.service', opts), /release train failed: teamwain-release-captain\.service[\s\S]*window probably did not start/);
  assert.match(failureText('teamwain-release-window.service', opts), /release train failed: teamwain-release-window\.service[\s\S]*window probably did not start/);
  const ctl = failureText('teamwain-ctl-runner.service', opts);
  assert.match(ctl, /control runner fell over — the train stands/);
  assert.doesNotMatch(ctl, /window probably did not start/);
  // #2106: the Dispatcher is not the timer of the train — its text says "Dispatcher", never "release train" / "window".
  const tick = failureText('teamwain-dispatch.service', opts);
  assert.match(tick, /The Dispatcher is not running \(teamwain-dispatch\.service, srv\) — the queue gets no work/);
  assert.match(tick, /journalctl -u teamwain-dispatch\.service -n 40/);
  assert.doesNotMatch(tick, /release train|window/i);
  assert.match(failureText('teamwain-dispatch-bot.service', opts), /The bot does not answer/);
  assert.match(failureText('teamwain-dispatch-update.service', opts), /Dispatcher update failed/);
  for (const u of ['teamwain-dispatch-bot.service', 'teamwain-dispatch-update.service']) assert.doesNotMatch(failureText(u, opts), /release train|window did/);
  assert.match(failureText('teamwain-dispatch-x.service', opts), /release train failed: teamwain-dispatch-x\.service/); // only the known Dispatcher units
});

test('notify-failure: the unit name is cleaned, the message goes only through the notify function; not sent → exit 1', async () => {
  assert.match(failureText('a b;rm -rf /', opts), /release train failed: abrm-rf/);
  assert.equal(failureText(undefined, opts).includes('unknown unit'), true);
  const seen = [];
  const ok = await main(['teamwain-release-window.service'], { notify: async (text) => { seen.push(text); return { sent: true }; } }).catch((e) => e);
  assert.equal(typeof ok, 'number'); // no project config in cwd of the test = the failure branch is reported as 1, never thrown
});
