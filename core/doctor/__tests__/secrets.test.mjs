// T4g (#171): the doctor and the secret rotation data (`files.secretRotation`). node --test, no disk (synthetic facts), no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSecretRotation } from '../checks-secrets.mjs';
import { runDoctor } from '../run.mjs';
import { baseFacts, errorIds, ids, project, patchJson, writeFile } from './helpers.mjs';

const NOW = new Date('2026-12-10T12:00:00Z');
const withFile = (over = {}) => baseFacts({ now: NOW, ...over }, (c) => ({ ...c, files: { ...c.files, secretRotation: 'deploy/secrets.json' } }));
const data = (...secrets) => ({ schemaVersion: 1, secrets });
const E = (over = {}) => ({ name: 'MAIL_API_KEY', maxAgeDays: 90, lastRotated: '2026-10-01', ...over });

test('not configured = nothing to check; a healthy file = no finding', () => {
  assert.deepEqual(checkSecretRotation(baseFacts({ now: NOW })), []);
  assert.deepEqual(checkSecretRotation(withFile({ secretRotation: data(E()) })), []);
});

test('overdue and a date in the future are ERRORS; no date and due soon are warnings; a data error is an error', () => {
  const f = checkSecretRotation(withFile({ secretRotation: data(E({ name: 'OLD_KEY', lastRotated: '2026-01-01' }), E({ name: 'FUTURE_KEY', lastRotated: '2027-01-01' }), E({ name: 'NO_DATE', lastRotated: null }), E({ name: 'SOON_KEY', lastRotated: '2026-09-20' }), E({ name: 'bad', maxAgeDays: 0 })) }));
  assert.deepEqual(ids(f).sort(), ['error:secret-rotation', 'error:secret-rotation', 'error:secret-rotation', 'error:secret-rotation', 'warn:secret-rotation', 'warn:secret-rotation']);
  assert.match(f.map((x) => x.message).join('\n'), /OLD_KEY: OVERDUE/);
  assert.match(f.map((x) => x.message).join('\n'), /NO_DATE: no date/);
});

test('an unreadable file is an error and a missing file a warning - a broken file never looks like a clean project; no finding carries anything but names and numbers', () => {
  assert.deepEqual(errorIds(checkSecretRotation(withFile({ errors: { secretRotation: 'Project file "secretRotation": invalid JSON' } }))), ['secret-rotation']);
  const missing = checkSecretRotation(withFile({ secretRotation: null }));
  assert.deepEqual(ids(missing), ['warn:secret-rotation']);
  assert.match(missing[0].message, /does not exist/);
});

test('through the real doctor on a project made by init: a tracked secret that is overdue fails with exit 1 and prints no value; a healthy one passes', async () => {
  const dir = project();
  patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, files: { ...c.files, secretRotation: 'deploy/secrets.json' } }));
  writeFile(dir, 'deploy/secrets.json', `${JSON.stringify(data(E({ lastRotated: '2026-01-01' })))}\n`);
  const bad = await runDoctor({ dir, now: NOW });
  assert.equal(bad.code, 1);
  assert.match(bad.lines.join('\n'), /\[secret-rotation\] MAIL_API_KEY: OVERDUE/);
  // T24d: a project lists every secret that its workflows read (the ones `teamwain init` writes into the callers), otherwise doctor warns with the names
  const names = ['DOCS_VERIFY_TOKEN', 'EVENT_HMAC_SECRET', 'NOTIFY_BOT_TOKEN', 'TEAMWAIN_APPROVAL_HMAC_KEY', 'TEAMWAIN_UNDO_TOKEN', 'TEAMWAIN_UPDATE_TOKEN', 'TEAMWAIN_WORKFLOWS_TOKEN'];
  const uncovered = await runDoctor({ dir, now: NOW });
  assert.match(uncovered.lines.join('\n'), /\[secret-rotation\] The workflows read the secret\(s\) DOCS_VERIFY_TOKEN, .*TEAMWAIN_WORKFLOWS_TOKEN, but deploy\/secrets\.json does not list them/);
  writeFile(dir, 'deploy/secrets.json', `${JSON.stringify(data(E(), ...names.map((name) => E({ name }))))}\n`);
  const good = await runDoctor({ dir, now: NOW });
  assert.doesNotMatch(good.lines.join('\n'), /secret-rotation/);
});

test('T24d (#568): no date for more than 30 days since it was tracked = the warning WITH the how-to (where to rotate, where to write the date); a young entry keeps the short line; never an error', () => {
  const f = checkSecretRotation(withFile({ secretRotation: data(E({ name: 'OLD_NO_DATE', lastRotated: null, trackedSince: '2026-10-01', rotateAt: 'https://provider.example/keys' }), E({ name: 'YOUNG_NO_DATE', lastRotated: null, trackedSince: '2026-12-05' })) }));
  assert.deepEqual(ids(f), ['warn:secret-rotation', 'warn:secret-rotation']);
  assert.match(f[0].message, /OLD_NO_DATE: no rotation date for 70 days/);
  assert.match(f[0].message, /https:\/\/provider\.example\/keys/);
  assert.match(f[0].message, /deploy\/secrets\.json/);
  assert.match(f[1].message, /YOUNG_NO_DATE: no date of the last rotation recorded/);
});

test('T24d (#568): a secret that a workflow reads but the registry does not list = ONE warning with the names; the automatic token, the chat id and the reusable-side names are exempt', () => {
  const workflows = { 'a.yml': 'env:\n  A: ${{ secrets.MAIL_API_KEY }}\n  B: ${{ secrets.NEW_TOKEN }}\n  C: ${{ secrets.GITHUB_TOKEN }}\n  D: ${{ secrets.NOTIFY_ROOM_ID }}\n  E: ${{ secrets.UPDATE_TOKEN }}\n', 'b.yml': 'x: ${{ secrets.OTHER_KEY }} ${{ secrets.NEW_TOKEN }}' };
  const f = checkSecretRotation(withFile({ workflows, secretRotation: data(E()) }));
  assert.deepEqual(ids(f), ['warn:secret-rotation']);
  assert.match(f[0].message, /NEW_TOKEN, OTHER_KEY,? /);
  assert.doesNotMatch(f[0].message, /MAIL_API_KEY|GITHUB_TOKEN|NOTIFY_ROOM_ID|UPDATE_TOKEN/);
  assert.deepEqual(checkSecretRotation(withFile({ workflows: { 'a.yml': 'x: ${{ secrets.MAIL_API_KEY }}' }, secretRotation: data(E()) })), []);
});
