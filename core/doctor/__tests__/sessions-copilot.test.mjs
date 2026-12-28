import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCopilotEnabled, checkSessionsCopilot } from '../checks-sessions.mjs';
import { runInit } from '#core/init/init.mjs';
import { baseFacts, ids, tmp } from './helpers.mjs';

const copilot = (env, opts) => { const f = baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'github-copilot' } })); f.env = env; if (opts) f.config = { ...f.config, adapterOptions: { 'sessions-github-copilot': opts } }; return f; };
const fakeGh = (data) => ({ call: async () => { if (data instanceof Error) throw data; return data; } });

describe('doctor: sessions github-copilot', () => {
  test('other adapters: no finding', async () => {
    assert.deepEqual(checkSessionsCopilot(baseFacts()), []);
    assert.deepEqual(await checkCopilotEnabled(fakeGh([]), baseFacts()), []);
  });
  test('token variable set → only the standing approval hint; unset → also a token warning naming the variable (never a value)', () => {
    assert.deepEqual(ids(checkSessionsCopilot(copilot({ COPILOT_ASSIGN_TOKEN: 'v' }))), ['warn:sessions-copilot-approval']);
    const out = checkSessionsCopilot(copilot({}, { assignTokenEnv: 'MY_TOKEN' }));
    assert.deepEqual(ids(out), ['warn:sessions-copilot-token', 'warn:sessions-copilot-approval']);
    assert.match(out[0].message, /MY_TOKEN/);
  });
  test('online: Copilot assignable = ok; missing or unreadable = warning, never an error', async () => {
    const f = copilot({});
    assert.deepEqual(await checkCopilotEnabled(fakeGh([{ login: 'octo' }, { login: 'Copilot' }]), f), []);
    assert.deepEqual(ids(await checkCopilotEnabled(fakeGh([{ login: 'octo' }]), f)), ['warn:online-sessions-copilot-enabled']);
    assert.deepEqual(ids(await checkCopilotEnabled(fakeGh(Object.assign(new Error('x'), { status: 403 })), f)), ['warn:online-sessions-copilot-enabled']);
  });
});

describe('init --sessions copilot', () => {
  test('writes adapters.sessions github-copilot, the placeholder options and the attention line; unknown value → 2', () => {
    const dir = tmp();
    const r = runInit({ dir, repo: 'acme/app', sessions: 'copilot', teamwainDir: '/srv/pin', ref: 'v0.1.0' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(r.lines.some((l) => /COPILOT_ASSIGN_TOKEN/.test(l)));
    assert.equal(runInit({ dir: tmp(), repo: 'acme/app', sessions: 'gemini' }).code, 2);
  });
});
