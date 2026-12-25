// Wizard backend (worker/, T78a #728): the server takes NO starting code of a task in the person's Claude account. The former
// PUT /api/projects/:repo/secret answers like any unknown path: the body is not read, GitHub is not called, the value reaches no log. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureConsole, harness, ORIGIN, ROUTINE_ID, ROUTINE_TOKEN, signIn } from './worker-harness.mjs';

const body = JSON.stringify({ routineUrl: `https://claude.ai/code/routines/${ROUTINE_ID}`, token: ROUTINE_TOKEN });
const request = (path, token) => new Request(`https://api.example.test${path}`, {
  method: 'PUT', body,
  headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'CF-Connecting-IP': '203.0.113.9' },
});
const shape = async (res) => ({ status: res.status, headers: [...res.headers], body: await res.text() });

test('PUT …/secret with a valid session and a valid body = the answer of an unknown path; no GitHub call, no read of the body, nothing logged or stored', async () => {
  const h = harness();
  const { token } = await signIn(h);
  const githubCalls = h.github.calls.length;
  const stored = [...h.kv.store.entries()];
  for (const repo of ['proj', encodeURIComponent('alice/proj')]) {
    const removed = request(`/api/projects/${repo}/secret`, token);
    const { result, lines } = await captureConsole(async () => [await h.app(removed, h.env), await h.app(request('/api/no-such-path', token), h.env)]);
    const [answer, unknown] = await Promise.all(result.map(shape));
    assert.equal(answer.status, 404);
    assert.deepEqual(answer, unknown);
    assert.equal(removed.bodyUsed, false, 'the body is never read');
    assert.ok(!lines.join('\n').includes(ROUTINE_TOKEN.slice(7)), 'the value is in no log line');
  }
  assert.equal(h.github.calls.length, githubCalls, 'no call to GitHub');
  assert.deepEqual([...h.kv.store.entries()], stored);
});
