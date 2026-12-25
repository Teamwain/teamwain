// Helpers for the queue CLI parity tests: a temp copy of the sample project whose queue config matches the upstream test setup
// (clock times in Europe/Prague, risk.json extended like parity-helpers.mjs) so ported cases keep their inputs.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { riskConfig } from './parity-helpers.mjs';

export const ACTOR = 'acme-owner';

/** Temp copy of the sample project; `mutate(workQueue)` may adjust the queue config. */
export function queueProject(mutate = () => {}) {
  const root = copyProject();
  const file = join(root, 'deploy', 'work-queue.json');
  const wq = { ...JSON.parse(readFileSync(file, 'utf8')), timezone: 'Europe/Prague' };
  mutate(wq);
  writeFileSync(file, JSON.stringify(wq));
  writeFileSync(join(root, 'deploy', 'risk.json'), JSON.stringify(riskConfig));
  return root;
}

/** Runs `main` against a fake GitHub; returns { code, out, fake }. */
export async function runCli(main, root, argv, scenario) {
  const fake = fakeGithub(scenario);
  const client = ghClient({ token: 'test-token-nesmi-uniknout', repo: 'o/r', fetchImpl: fake.fetchImpl, retries: 0 });
  const out = [];
  const code = await main(argv, { client, write: (s) => out.push(s), root });
  return { code, out: out.join('\n'), fake };
}
