// T86b3 (#976): the number of the overview app gets from the settings of the project to the "yes" under a waiting task; without it such a "yes" is refused as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { fingerprintLine, RISK_GUARD_MARK, taskFingerprint } from '../approve-reply.mjs';
import { loadDispatcherContext } from '../dispatcher-context.mjs';
import { main } from '../dispatcher.mjs';
import { OWNER, repair } from './work-helpers.mjs';

async function state(approvalAppId) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-app-'));
  try {
    const ctx = loadDispatcherContext(FIXTURE_PROJECT, { repair });
    for (const k of Object.keys(ctx.files)) ctx.files[k] = join(dir, `${k}.json`);
    ctx.config = { ...ctx.config, trust: { ...ctx.config.trust, ...(approvalAppId ? { approvalAppId } : {}) } };
    ctx.paths.mode = join(dir, 'mode'); writeFileSync(ctx.paths.mode, 'shadow');
    const issue = { title: 'T', body: 'text', labels: [ctx.wq.labels.prompt, ctx.wq.labels.state.navrh], user: { login: OWNER, type: 'User' } };
    const at = (n) => ({ user: { login: OWNER, type: 'User' }, created_at: `2026-12-15T0${n}:00:00Z`, updated_at: `2026-12-15T0${n}:00:00Z` });
    const comments = [{ id: 1, body: `${RISK_GUARD_MARK}\n${fingerprintLine(taskFingerprint(issue))}\n?`, ...at(1) }, { id: 2, body: 'ano', performed_via_github_app: { id: 777, slug: 'x' }, ...at(2) }];
    const gh = fakeGithub({ issues: { 5: issue }, comments: { 5: comments } });
    const out = [];
    await main(['tick', '--now', '2026-12-15T12:00:00Z', '--ledger', join(dir, 'ledger.jsonl')], { root: FIXTURE_PROJECT, write: (s) => out.push(s), env: {}, deps: { ctx, makeClient: () => ghClient({ token: 't', repo: 'acme/proj', fetchImpl: gh.fetchImpl, retries: 0 }), adapters: { notify: { send: async () => ({ sent: true }) }, sessions: {} }, check: () => ({ ok: true }), daemon: null } });
    return out.join('\n').includes('zadání #5: schváleno odpovědí');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('only the app named in the settings', async () => {
  assert.deepEqual([await state(777), await state(778), await state(undefined)], [true, false, false]);
});
