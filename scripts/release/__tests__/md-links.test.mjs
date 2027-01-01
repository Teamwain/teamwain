// T130: the links of the public project lead somewhere (three of them were dead in 0.7.1). Templates are left out: their links are for the project they are installed into.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deadLinks, linksOf } from '../md-links.mjs';
import { EXCLUDE_FILE, excludePatterns } from '../publish-public.mjs';

const ROOT = join(import.meta.dirname, '../../..');
const PAGES = ['README.md', 'README.cs.md', 'README.de.md'];

test('no public document links to a file a visitor does not have', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\n').filter((f) => f && !f.startsWith('templates/') && !f.includes('/fixtures/'));
  assert.ok(files.includes('README.md'));
  assert.deepEqual(deadLinks(ROOT, files, excludePatterns(readFileSync(join(ROOT, EXCLUDE_FILE), 'utf8'))), []);
});

test('a missing file, a file left out of the release and a path out of the project are found; code, anchors and web addresses are not links to files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'md-links-'));
  try {
    mkdirSync(join(dir, 'docs/private'), { recursive: true });
    for (const f of ['docs/b.md', 'docs/private/c.md']) writeFileSync(join(dir, f), '');
    writeFileSync(join(dir, 'docs/a.md'), '[1](b.md#x) [2](docs/b.md) [3](private/c.md) [4](../../x.md) [5](#here) [6](https://example.com/x.md) [7](private/)\n`[8](no.md)`\n```\n[9](no.md)\n```\n');
    assert.deepEqual(deadLinks(dir, ['docs/a.md', 'docs/b.md', 'docs/private/c.md'], excludePatterns('docs/private/')), ['docs/a.md -> docs/b.md', 'docs/a.md -> private/c.md', 'docs/a.md -> ../../x.md', 'docs/a.md -> private/']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(linksOf('[a](<x.md> "t")'), ['x.md']);
});

test('the front page of the project leads to the wizard first, before any other way, in every language', () => {
  for (const f of PAGES) {
    const text = readFileSync(join(ROOT, f), 'utf8'), at = ['https://start.teamwain.app', '|---|', 'teamwain/teamwain-start', 'npx github:'].map((s) => text.indexOf(s));
    assert.ok(at.every((i) => i > 0), `${f}: ${at}`); assert.deepEqual(at, [...at].sort((a, b) => a - b), f);
    const button = JSON.parse(readFileSync(join(ROOT, `locales/${f.split('.')[1] === 'md' ? 'en' : f.split('.')[1]}/wizard.json`), 'utf8'));
    if (button['project.make.button']) assert.ok(text.includes(`**${button['project.make.button']}**`), `${f}: the button is called as on the page`);
  }
});
