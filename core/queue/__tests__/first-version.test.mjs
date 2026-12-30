// The one task that builds the whole first version of a new app: a longer time budget, and only for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_VERSION_BUDGET_MINUTES, FIRST_VERSION_MARK } from '#core/human/constants.mjs';
import { validateIssue } from '#core/queue/prompt-issue.mjs';

const cfg = JSON.parse(readFileSync(new URL('../../../templates/starter/work-queue.json', import.meta.url), 'utf8').replaceAll(/\{\{[^}]+\}\}/g, 'x'));
const task = (budget, mark) => `<!-- prompt-meta v1\nlabel: IDEA-1-1\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: +src/a.ts\nbudget: ${budget}\n-->\nMODEL: sonnet\n${mark}\n`;
const overBudget = (budget, mark) => validateIssue(task(budget, mark), cfg, { touchesRules: null, lang: 'en' }).some((e) => e.includes('whole minutes'));

test('the first version may ask for up to three hours, any other task keeps the project limit', () => {
  assert.equal(overBudget(FIRST_VERSION_BUDGET_MINUTES, FIRST_VERSION_MARK), false);
  assert.equal(overBudget(FIRST_VERSION_BUDGET_MINUTES + 1, FIRST_VERSION_MARK), true);
  for (const mark of ['', `\`\`\`\n${FIRST_VERSION_MARK}\n\`\`\``, `text ${FIRST_VERSION_MARK}`]) assert.equal(overBudget(91, mark), true, mark);
});

test('the routines of every language write and read the same mark, and the budget they name is the one the check takes', () => {
  for (const lang of ['cs', 'en', 'de']) for (const role of ['zadavatel', 'implementator', 'recenzent']) {
    const text = readFileSync(new URL(`../../../templates/${lang}/routines/${role}.md`, import.meta.url), 'utf8');
    assert.ok(text.includes(FIRST_VERSION_MARK), `${lang} ${role}`);
    if (role === 'zadavatel') assert.ok(text.includes(`${FIRST_VERSION_BUDGET_MINUTES}`), lang);
  }
});
