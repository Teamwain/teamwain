// T12b2 (#299): `teamwain doctor --online`: the setting "Allow GitHub Actions to create and approve pull requests" is needed by the undo button. READ-ONLY, only when `undo.yml` is installed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkUndoSettingOnline, settingsUrl } from '../checks-undo.mjs';
import { onlineChecks } from '../online.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { baseFacts, ids } from './helpers.mjs';

const client = (data) => { const calls = []; return { calls, call: async (m, p) => { calls.push(`${m} ${p}`); if (data instanceof Error) throw data; return data; } }; };
const withUndo = () => baseFacts({ workflows: { 'undo.yml': 'name: x\n' } });
const status = (n) => Object.assign(new Error('x'), { status: n });

describe('doctor: the undo setting of the repository (online)', () => {
  test('on = nothing; off = a warning (not an error) with the URL of the page; the right endpoint field is read', async () => {
    const on = client({ can_approve_pull_request_reviews: true, default_workflow_permissions: 'read' });
    assert.deepEqual(await checkUndoSettingOnline(on, withUndo()), []);
    assert.deepEqual(on.calls, ['GET /repos/acme/demo/actions/permissions/workflow']);
    const out = await checkUndoSettingOnline(client({ can_approve_pull_request_reviews: false }), withUndo());
    assert.deepEqual(ids(out), ['warn:undo-setting']);
    assert.ok(out[0].message.includes(settingsUrl('acme/demo')));
    assert.match(out[0].message, /Allow GitHub Actions to create and approve pull requests/);
  });
  test('403 / 404 (admins only) = an info, never a warning or a pass-as-fine; other errors and an answer without the field = a warning', async () => {
    assert.deepEqual(ids(await checkUndoSettingOnline(client(status(403)), withUndo())), ['info:undo-setting']);
    assert.deepEqual(ids(await checkUndoSettingOnline(client(status(404)), withUndo())), ['info:undo-setting']);
    assert.deepEqual(ids(await checkUndoSettingOnline(client(status(500)), withUndo())), ['warn:undo-setting']);
    assert.deepEqual(ids(await checkUndoSettingOnline(client({}), withUndo())), ['warn:undo-setting']);
  });
  test('T59W: a session that makes its own pull request needs it too, and its words are about the lost work', async () => {
    for (const f of ['agent-session.yml', 'codex-session.yml']) {
      const out = await checkUndoSettingOnline(client({ can_approve_pull_request_reviews: false }), baseFacts({ workflows: { [f]: 'name: x\n' } }));
      assert.deepEqual(ids(out), ['warn:undo-setting']); assert.match(out[0].message, /AI/);
    }
  });
  test('without undo.yml installed nothing is read or said', async () => {
    const gh = client({ can_approve_pull_request_reviews: false });
    assert.deepEqual(await checkUndoSettingOnline(gh, baseFacts()), []);
    assert.deepEqual(gh.calls, []);
  });
  test('wired into onlineChecks, which stays read-only (GET only)', async () => {
    const gh = client({ can_approve_pull_request_reviews: false, private: true });
    const out = await onlineChecks(withUndo(), gh);
    assert.ok(ids(out).includes('warn:undo-setting'));
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
  test('texts exist in every language', () => {
    for (const lang of LANGUAGES) for (const k of ['doctor.undo.off', 'doctor.undo.unreadable', 'doctor.undo.unreadableInfo']) {
      const text = t(k, { repo: 'a/b', url: 'u', status: '403' }, lang);
      assert.ok(text.length > 20 && !text.includes(k), `${lang} ${k}`);
    }
  });
});
