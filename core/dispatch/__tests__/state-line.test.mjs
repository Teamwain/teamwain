// T94c (#904): the first word of the state line comes from the project config (`names.stateLine`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { CONFIG_FILE, stateLineName } from '#core/config/index.mjs';
import { stavText } from '../dispatcher-tick.mjs';

const base = { mode: 'live', entries: [], candidates: [], notes: [], now: new Date('2026-12-23T08:00:00Z'), cap: 3 };
const inProject = (names, fn) => {
  const root = copyProject();
  const file = join(root, CONFIG_FILE);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...(names ? { names } : {}) }));
  const before = process.env.TEAMWAIN_PROJECT_ROOT;
  process.env.TEAMWAIN_PROJECT_ROOT = root;
  try { return fn(root); } finally { if (before === undefined) delete process.env.TEAMWAIN_PROJECT_ROOT; else process.env.TEAMWAIN_PROJECT_ROOT = before; }
};

test('default `Teamwain`, also without a readable config', () => {
  assert.match(inProject(null, () => stavText(base)), /^Teamwain: režim live, /);
  assert.equal(stateLineName('/nonexistent'), 'Teamwain');
});
test('the project word starts the line; the rest is the same', () => {
  assert.equal(inProject({ stateLine: 'Dílna' }, () => stavText(base)), stavText({ ...base, name: 'Teamwain' }).replace(/^Teamwain/, 'Dílna'));
});
test('a word with a colon or a line break is refused by the schema (the default is used)', () => {
  for (const stateLine of ['a: b', 'a\nb', '']) assert.equal(inProject({ stateLine }, (root) => stateLineName(root)), 'Teamwain', JSON.stringify(stateLine));
});
