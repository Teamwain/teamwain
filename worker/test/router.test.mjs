// The entry of the Worker (worker/src/index.mjs) loads with its real imports and takes no starting code (T78a, #728).
// Runs with the worker's own dependencies: `cd worker && npm ci && npm test`. The behaviour of the routes is tested in scripts/wizard/__tests__/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.mjs';
import { REQUIRED_ENV } from '../src/app.mjs';

const env = { ...Object.fromEntries(REQUIRED_ENV.map((n) => [n, 'x'])), RATE_LIMIT: { limit: async () => ({ success: true }) } };

test('PUT /api/projects/:repo/secret is not a route', async () => {
  const res = await worker.fetch(new Request('https://api.example.test/api/projects/proj/secret', { method: 'PUT', body: '{}' }), env);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'not-found' });
});
