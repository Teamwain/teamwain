// T88g (#835): every command a text tells a person to run must exist, and none may run a package of the npm registry: `teamwain` is not
// published there, so `npx teamwain` fails today and would run the code of whoever registers the name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { usageText } from '#bin/teamwain.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const list = (dir, re) => readdirSync(join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${String(f).replaceAll('\\', '/')}`).filter((f) => re.test(f));
const TEXTS = [...list('locales', /\.json$/), 'ui/js/strings.js', ...list('docs', /^docs\/(vydani\/)?[^/]+\.md$/), ...list('templates/template-repo', /\/README\.[a-z-]+\.md$/)];
/** Also read by people, but they name old commands on purpose: only the npm form is checked. */
const NPX_ONLY = ['CHANGELOG.md', 'INSTALL.md', 'README.md', 'README.cs.md', 'README.de.md'];

/** The commands of the CLI, from its own help. */
const KNOWN = new Set([...usageText('en').matchAll(/^ {2}teamwain ([a-z][a-z-]*)/gm)].map((m) => m[1]));
/** `teamwain <command>` at the start of a code span, also through `npx github:teamwain/teamwain[#ref]` and `node bin/teamwain.mjs`. */
const COMMAND = /`(?:npx (?:--yes |-y )?(?:github:teamwain\/)?|node bin\/)?teamwain(?:\.mjs)?(?:#[^\s`]+)? ([a-z][a-z-]*)/g;
const NPM_FORM = /(?:npx|npm exec|npm (?:i|install) (?:-g|--global)) (?:--yes |-y |-p |--package[ =]|-- )*teamwain\b|npm (?:i|install) teamwain\b|npx [^`\n]*github:(?!teamwain\/teamwain\b)/;
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

test('every `teamwain <command>` in the texts for people is a command of the CLI', () => {
  assert.ok(KNOWN.has('sync') && KNOWN.has('migrate') && !KNOWN.has('upgrade'), [...KNOWN].join(' '));
  const found = TEXTS.flatMap((f) => [...read(f).matchAll(COMMAND)].map((m) => ({ f, cmd: m[1] })));
  for (const f of ['docs/vydani/v0.4.0.md', 'ui/js/strings.js', 'locales/de/doctor.json', 'templates/template-repo/README.en.md']) assert.ok(found.some((x) => x.f === f), `no command found in ${f}`);
  assert.deepEqual(found.filter((x) => !KNOWN.has(x.cmd)).map((x) => `${x.f}: teamwain ${x.cmd}`), []);
});

test('no text sends a person to `npx teamwain` (the name is free on npm)', () => {
  assert.deepEqual([...TEXTS, ...NPX_ONLY].filter((f) => NPM_FORM.test(read(f))), []);
});
