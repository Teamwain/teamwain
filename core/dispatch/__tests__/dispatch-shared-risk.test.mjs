// Ported from <upstream> scripts/ops/__tests__/dispatch-shared-risk.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - T2z-DOLADENI-PARITA-JMENA.
// DISPECER-SHARED-B-1 (#2021): a PR with a shared component is risk B for the Dispatcher. No network.
// Port change: the shared modules (`shared.basenames` / `prefixes`) and the files are the sample project's data (core-lib, llmRouter, docs); upstream used its own module paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { riskOf } from '../dispatcher-snapshot.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const train = trainConfig();
const riskCfg = loadRisk(FIXTURE_PROJECT);
const gh = async () => { throw new Error('offline'); };
const run = (title, files, tr = train) => riskOf({ call: gh, raw: gh, paginate: gh }, { title, head: { sha: 'h' }, base: { sha: 'b' } }, files, riskCfg, tr);

test('a) sdílený modul bez značky v titulku → B', async () => {
  assert.equal((await run('Úprava routeru', ['src/services/llmRouter.ts'])).level, 'B');
});

test('b) titulek [shared] + běžný soubor → B', async () => {
  assert.equal((await run('[shared] něco', ['docs/README.md', 'src/package.json'])).level, 'B');
});

test('c) obyčejný soubor bez [shared] → A (sebetest)', async () => {
  assert.equal((await run('Drobná úprava', ['docs/README.md'])).level, 'A');
});

test('d) chyba v classifyPr (vadný train) → B (fail closed)', async () => {
  assert.equal((await run('Drobná úprava', ['docs/README.md'], {})).level, 'B');
});
