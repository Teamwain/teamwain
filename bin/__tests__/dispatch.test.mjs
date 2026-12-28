// T2l5: `teamwain dispatch <tick|stav|selftest|bot>` - the thin wrapper over core/dispatch/dispatcher.mjs. No network: the loop is injected, the subcommand mapping and the exit codes are checked.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { main, USAGE } from '../commands/dispatch.mjs';
import { BOT_ALIAS } from '#core/dispatch/cli-names.mjs';

const call = async (argv, dispatcher) => {
  const out = [];
  const seen = [];
  const code = await main(argv, { write: (s) => out.push(s), env: {}, deps: { dispatcher: async (a, o) => { seen.push({ a, o }); return (dispatcher ?? (async () => 0))(a, o); } } });
  return { code, out: out.join('\n'), seen };
};

describe('teamwain dispatch', () => {
  test('tick / stav / selftest pass the subcommand and the options on', async () => {
    for (const sub of ['tick', 'stav', 'selftest']) {
      const r = await call([sub, '--now', '2026-12-09T10:00:00Z', '--ledger', '/x/l.jsonl']);
      assert.equal(r.code, 0);
      assert.deepEqual(r.seen[0].a, [sub, '--now', '2026-12-09T10:00:00Z', '--ledger', '/x/l.jsonl']);
    }
  });
  test('the command-channel alias maps to the core subcommand `bot`', async () => {
    const r = await call([BOT_ALIAS]);
    assert.deepEqual(r.seen[0].a, ['bot']);
  });
  test('an unknown / missing subcommand or an extra positional is exit 1 with the usage, the loop is not called', async () => {
    for (const argv of [[], ['nope'], ['tick', 'extra']]) {
      const r = await call(argv);
      assert.equal(r.code, 1, argv.join(' '));
      assert.match(r.out, /usage: teamwain dispatch/);
      assert.equal(r.seen.length, 0);
    }
  });
  test('the exit code of the loop is returned as it is (selftest 2)', async () => assert.equal((await call(['selftest'], async () => 2)).code, 2));
  test('an exception of the loop is exit 1 with the redacted message', async () => {
    const r = await call(['tick'], async () => { throw new Error('boom ghp_SECRETTOKEN12345'); });
    assert.equal(r.code, 1);
    assert.ok(!r.out.includes('SECRETTOKEN'));
  });
  test('the usage lists every subcommand', () => { for (const w of ['tick', 'stav', 'selftest', BOT_ALIAS]) assert.ok(USAGE.includes(w)); });
});
