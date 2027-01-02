// Ported from <upstream> scripts/security/__tests__/semgrep-flags.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// POUCENI(#661) guard: per-file Semgrep timeout must stay raised (default 5 s timed out taint rules on a shared runner and turned the default branch red).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEMGREP_FLAGS, scanArgs, TIMEOUTS } from '../semgrep.mjs';

test('scan and --test share the raised per-file timeout', () => {
  assert.ok(SEMGREP_FLAGS.includes('--timeout=30'));
  assert.ok(scanArgs('/cfg', ['api/src']).includes('--timeout=30'));
});

test('whole-scan timeout leaves room for slow server runs', () => {
  assert.ok(TIMEOUTS.scan >= 600_000);
});
