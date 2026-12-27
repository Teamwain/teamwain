// T7n: texts that the workflow scripts write to GitHub (close comment, step summary) follow `project.language`; cs = unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeComment } from '../prompt-label-sync.mjs';
import { formatSummary } from '../repo-sweep.mjs';

const r = { closedIssues: [1, 2], syncedIssues: [3], deletedBranches: ['feat/a'], skipped: ['x (y)'], capped: ['c'], errors: ['#9: boom'] };

test('closeComment: cs (and the default) is the original text, en is English', () => {
  assert.equal(closeComment(55, null), 'Sloučeno v PR #55. Provozní ověření: registr zapojení.');
  assert.equal(closeComment(55, 'abcdef0123456', 'cs'), 'Sloučeno v PR #55 (abcdef01). Provozní ověření: registr zapojení.');
  assert.equal(closeComment(null, null, 'cs'), 'Sloučeno. Provozní ověření: registr zapojení.');
  assert.equal(closeComment(55, 'abcdef0123456', 'en'), 'Merged in PR #55 (abcdef01). Operational check: wiring registry.');
  assert.equal(closeComment(null, null, 'en'), 'Merged. Operational check: wiring registry.');
});

test('formatSummary cs: original lines with the label of the project', () => {
  const s = formatSummary(r, { dryRun: true });
  assert.match(s, /^### Úklid zadání a větví \(dry-run — nic nezapsáno\)\n- zavřená zadání prompt:slouceno: 2 \(#1, #2\)\n- zadání srovnaná ze sloučeného PR: 1 \(#3\)\n- by smazané větve: 1 \(feat\/a\)\n- přeskočené větve: 1 \(x \(y\)\)\n- ⚠️ limit dosažen: c\n- ⚠️ chyby: 1\n  - #9: boom$/);
  assert.match(formatSummary(r, { label: 'stav:hotovo' }), /zavřená zadání stav:hotovo: 2/);
});

test('formatSummary en: English texts, en token as default label, same structure', () => {
  const s = formatSummary(r, { lang: 'en' });
  assert.equal(s, ['### Clean-up of prompt issues and branches', '- closed issues prompt:merged: 2 (#1, #2)', '- issues synced from a merged PR: 1 (#3)', '- deleted branches: 1 (feat/a)', '- skipped branches: 1 (x (y))', '- ⚠️ limit reached: c', '- ⚠️ errors: 1', '  - #9: boom'].join('\n'));
  assert.match(formatSummary(r, { lang: 'en', dryRun: true }), /dry run — nothing written/);
  assert.match(formatSummary(r, { lang: 'en', label: 'prompt:slouceno' }), /closed issues prompt:slouceno: 2/);
});
