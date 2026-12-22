// T4e (issue #154): the CLI wrapper core/approval/bin/review-model.mjs over the ported rule (upstream scripts/ops/review-model.mjs). A fake client, no network; the rule data are injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, main, verdictLine } from '../bin/review-model.mjs';
import { NEJDE_OVERIT } from '../review-model.mjs';

const cfg = { model: { reviewOpusPaths: ['core/approval/**'], reviewOpusContentPaths: ['src/**'], reviewOpusPatterns: ['permissions:'] } };
const wq = { limits: { day: { opusOnlyTouches: ['CLAUDE.md'] } }, repoCheck: { security: { paths: ['src/**/*payment*'] } } };
const load = () => ({ cfg, wq });
const gh = (files, fail = false) => ({ paginate: async () => { if (fail) throw new Error('HTTP 500'); return files; } });
const run = async (argv, opts) => { const out = []; const code = await main(argv, { write: (s) => out.push(s), load, ...opts }); return { code, text: out.join('\n') }; };

test('a path of the rules = opus with the reason from the config; an unrelated file = sonnet', async () => {
  assert.equal((await run(['7'], { gh: gh([{ filename: 'core/approval/x.mjs', patch: '@@\n+a' }]) })).text, 'opus cesta core/approval/**');
  assert.equal((await run(['#7'], { gh: gh([{ filename: 'docs/a.md', patch: '@@\n+a' }]) })).text, 'sonnet');
});

test('fail closed: an API error, unreadable project data and a missing token all answer opus nejde-overit (exit 0)', async () => {
  assert.equal((await run(['7'], { gh: gh([], true) })).text, `opus ${NEJDE_OVERIT}`);
  assert.deepEqual(await decide(gh([]), 7, { load: () => null }), { opus: true, duvod: NEJDE_OVERIT });
  const noToken = await run(['7'], { env: {} });
  assert.deepEqual([noToken.code, noToken.text], [0, `opus ${NEJDE_OVERIT}`]);
});

test('bad arguments = exit 1 with the usage (no number, 0, text, two numbers)', async () => {
  for (const argv of [[], ['0'], ['x'], ['1', '2']]) {
    const r = await run(argv, { gh: gh([]) });
    assert.equal(r.code, 1, argv.join(' '));
    assert.match(r.text, /použití: review-model\.mjs <PR>/);
  }
  assert.equal(verdictLine({ opus: false, duvod: '' }), 'sonnet');
});
