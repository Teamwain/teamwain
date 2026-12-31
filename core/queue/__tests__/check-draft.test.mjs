// T98c (#1005): `check 0` = a draft without a number, only from a file. The command from the role instructions runs in core/templates/__tests__/routine-commands.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { queueProject, runCli } from './queue-cli-helpers.mjs';

test('without --issue-json the number 0 stays an error, before any call of GitHub', async () => {
  const root = queueProject();
  for (const argv of [['check', '0'], ['check', '0', '--repo'], ['risk', '0'], ['release', '0']]) {
    const { code, out, fake } = await runCli(main, root, argv, { issues: {} });
    assert.equal(code, 1, argv.join(' '));
    assert.match(out, new RegExp(`^CHYBA: ${argv[0]} chce číslo`));
    assert.equal(fake.calls.length, 0);
  }
});
