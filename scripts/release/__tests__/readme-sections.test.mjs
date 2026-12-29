// T47 (issue #518): README in en/cs/de has Contributing and Pro sections, links the waitlist and says no outside PRs; no prices or SLA promises.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');
/** file -> headings that must exist (Contributing, Pro, Contact) */
const HEADINGS = {
  'README.md': ['## Contributing', '## Pro / for companies', '## Contact'],
  'README.cs.md': ['## Přispívání', '## Pro / Firmy', '## Kontakt'],
  'README.de.md': ['## Mitwirken', '## Pro / Firmen', '## Kontakt'],
};
// T237: the same waitlist as on the website, with a confirmation, in the language of the README; the public issue form only counts interest
const WAITLIST = { 'README.md': 'https://teamwain.app/#waitlist', 'README.cs.md': 'https://teamwain.app/cs/#waitlist', 'README.de.md': 'https://teamwain.app/de/#waitlist' };
/** Price or SLA wording that must not appear in the new sections. */
const FORBIDDEN = /[$€£]|\bKč\b|\bSLA\b|\/\s*(month|měsíc|Monat)/i;

/** Text of one `## ` section (up to the next `## ` heading). */
const section = (text, heading) => {
  const start = text.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `missing ${heading}`);
  const rest = text.slice(start + heading.length + 2);
  const end = rest.indexOf('\n## ');
  return end < 0 ? rest : rest.slice(0, end);
};

describe('README sections (T47)', () => {
  for (const [file, heads] of Object.entries(HEADINGS)) {
    test(`${file}: Contributing, Pro and Contact sections`, () => {
      const text = read(file);
      for (const h of heads) assert.ok(text.includes(`\n${h}\n`), `${file} lacks ${h}`);
      assert.ok(section(text, heads[0]).includes('CONTRIBUTING.md'), 'Contributing links CONTRIBUTING.md');
      const pro = section(text, heads[1]);
      assert.ok(pro.includes(`(${WAITLIST[file]})`), 'Pro links the waitlist');
      assert.ok(pro.includes('Mood Al s.r.o.'), 'Pro names the operator');
      const contact = section(text, heads[2]);
      assert.ok(contact.includes('linkedin.com/in/hemerka'), 'Contact has the LinkedIn link');
      assert.ok(contact.includes('Mood Al s.r.o.'), 'Contact names the operator');
      for (const h of heads) assert.ok(!FORBIDDEN.test(section(text, h)), `${file} ${h}: no prices or SLA`);
    });
  }
  // T51 (issue #534): the Hosted/Team branch must not promise that we run the factory for customers (data stays in their organization).
  test('README: no "we run the factory for you" wording in en/cs/de', () => {
    const RUN_FOR_YOU = /we run the factory for you|provozujeme za|betreiben[^.]{0,40}\bfür\b/i;
    for (const file of Object.keys(HEADINGS)) {
      assert.ok(!RUN_FOR_YOU.test(read(file)), `${file} says we operate the factory for the customer`);
    }
  });
  test('CONTRIBUTING.md says outside pull requests are not accepted and points to Pro', () => {
    const text = read('CONTRIBUTING.md');
    assert.match(text, /do not accept outside pull requests/i);
    assert.ok(text.includes('Pro / for companies'));
    assert.ok(!FORBIDDEN.test(text));
  });
});
