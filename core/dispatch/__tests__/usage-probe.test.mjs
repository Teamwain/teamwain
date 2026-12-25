// Ported from <upstream> scripts/ops/__tests__/usage-probe.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// TOKENY-AUTO-1 (#2167): parser of the CLI usage output (server template templates/server/dispatcher/usage-probe.mjs) and the atomic write.
// Not here: the systemd unit tests (pm-dispatch-usage.*) - units and the loop are slice #117. Nothing here runs a CLI or touches the network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const script = resolve(import.meta.dirname, '..', '..', '..', 'templates', 'server', 'dispatcher', 'usage-probe.mjs');
const { parseWeekPct, writePct } = await import(pathToFileURL(script).href);
const result = [
  'Current session: 14% used · resets 9pm (Europe/Prague)',
  'Current week (all models): 87% used · resets Dec 7, 10pm (Europe/Prague)',
  'Current week (Fable): 41% used · resets Dec 7, 10pm (Europe/Prague)',
].join('\n');
const out = (o) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, total_cost_usd: 0, result, ...o });

describe('parseWeekPct', () => {
  test('skutečný tvar .result (3 řádky) → 87', () => assert.equal(parseWeekPct(out()), 87));
  test('bez řádku týdne → null', () => assert.equal(parseWeekPct(out({ result: 'Current session: 14% used' })), null));
  test('řádek Fable se nepoužije', () => {
    assert.equal(parseWeekPct(out({ result: 'Current week (Fable): 41% used · resets Dec 7' })), null);
    assert.equal(parseWeekPct(out({ result: [result.split('\n')[2], result.split('\n')[1]].join('\n') })), 87);
  });
  test('101 % → null, 0 a 100 platí', () => {
    assert.equal(parseWeekPct(out({ result: 'Current week (all models): 101% used' })), null);
    assert.equal(parseWeekPct(out({ result: 'Current week (all models): 0% used' })), 0);
    assert.equal(parseWeekPct(out({ result: 'Current week (all models): 100% used' })), 100);
  });
  test('total_cost_usd > 0 → null', () => assert.equal(parseWeekPct(out({ total_cost_usd: 0.0123 })), null));
  test('nečitelný JSON / bez result → null', () => {
    assert.equal(parseWeekPct('Current week (all models): 50% used'), null);
    assert.equal(parseWeekPct(JSON.stringify({ total_cost_usd: 0 })), null);
    assert.equal(parseWeekPct(''), null);
  });
});

test('writePct: atomicky celé číslo, 0644, bez dočasných souborů; čitelné jako v dispatcher.mjs', () => {
  const d = mkdtempSync(join(tmpdir(), 'usage-probe-'));
  try {
    const f = join(d, 'pct');
    writePct(f, 87);
    writePct(f, 91);
    assert.equal(Number(readFileSync(f, 'utf8').trim()), 91);
    assert.equal(statSync(f).mode & 0o777, 0o644);
    assert.deepEqual(readdirSync(d), ['pct']);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

describe('port: parameters of the template (no CLI is started)', () => {
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 10_000 });
  test('--out must be an absolute path, --cli a bare command name; otherwise exit 1 before anything is started', () => {
    for (const args of [[], ['--out', 'relative/pct'], ['--out', '/tmp/pct', '--cli', '../evil'], ['--out', '/tmp/pct', '--cli', 'a b'], ['--out', '/tmp/pct', '--cli', '/usr/bin/x']]) {
      const r = run(...args);
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, /^usage-probe: ❌ /);
    }
  });
});
