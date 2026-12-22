// T36 (#491): the roles name the section about wiring (cs / en / de), the Reviewer returns a PR without it, the PR template has it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const HEADING = { cs: '## Zapojení', en: '## Wiring', de: '## Verdrahtung' };

for (const [lang, h] of Object.entries(HEADING)) {
  test(`${lang}: Implementer, Fixer and Reviewer name the section ${h}`, () => {
    for (const role of ['implementator', 'opravar', 'recenzent']) assert.ok(read('templates', lang, 'routines', `${role}.md`).includes(h), role);
    assert.ok(read('templates', lang, 'routines', 'implementator.md').includes('NOT-WIRED(#N)'));
    const rev = read('templates', lang, 'routines', 'recenzent.md').split('\n').find((l) => l.includes(h));
    assert.ok(rev && rev.includes('{{prSections}}'), 'the Reviewer line about the mandatory sections');
  });
}
test('the PR template has the section', () => assert.ok(read('.github', 'pull_request_template.md').includes('## Zapojení')));
