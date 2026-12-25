// T57 (#554): docs/pro-it.md and docs/for-it.md must agree with the workflows, the App manifest and the lines they cite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { END, LINE_TOLERANCE, PAGES, START, evidence, grants, renderBlock, sources } from '../render.mjs';

const root = new URL('../../../', import.meta.url);
const page = (f) => readFileSync(new URL(f, root), 'utf8');
const src = sources();
const block = (text) => text.slice(text.indexOf(START), text.indexOf(END) + END.length);

for (const [lang, file] of Object.entries(PAGES)) {
  test(`${file}: the permission block matches the workflows and the App manifest`, () => {
    assert.equal(block(page(file)), renderBlock(lang, src), 'run: node scripts/it-page/render.mjs --write');
  });
  test(`${file}: every cited line still says it`, () => {
    const found = evidence(page(file));
    assert.ok(found.length >= 10, 'the evidence links are not recognised');
    for (const e of found) {
      assert.ok(e.near, `"${e.anchor}" is no longer in ${e.file}: fix the claim`);
      assert.ok(Math.abs(e.near - e.line) <= LINE_TOLERANCE, `${e.file}#L${e.line} moved to ${e.near}: run node scripts/it-page/render.mjs --write`);
    }
  });
}

test('both languages cite the same evidence', () => {
  const keys = (f) => evidence(page(f)).map((e) => `${e.file} ${e.anchor}`).sort();
  assert.deepEqual(keys(PAGES.cs), keys(PAGES.en));
});

test('mutation: an added permission (workflow or App) changes the block, so the page test fails', () => {
  const [name, text] = [...src.fresh].find(([n]) => n === 'update.yml');
  const more = text.replace('      issues: write\n', '      issues: write\n      packages: write\n');
  assert.notEqual(more, text);
  assert.notEqual(renderBlock('en', { ...src, fresh: new Map(src.fresh).set(name, more) }), renderBlock('en', src));
  const app = { default_permissions: { ...src.app.default_permissions, contents: 'write' } };
  assert.notEqual(renderBlock('en', { ...src, app }), renderBlock('en', src));
});

test('mutation: a cron mode switched from shadow to live takes the cited assignment away', () => {
  for (const name of ['TICK_CRON_MODE', 'SCHED_CRON_MODE']) {
    const read = (f) => page(f).replace(`${name} = "shadow"`, `${name} = "live"`);
    for (const file of Object.values(PAGES)) assert.deepEqual(evidence(page(file), read).filter((e) => !e.near).map((e) => e.anchor), [`${name} = "shadow"`]);
  }
});

test('a job without an explicit permission map is an error, not a gap', () => {
  assert.throws(() => grants('x.yml', 'jobs:\n  a:\n    runs-on: x\n'), /no explicit permissions/);
  assert.throws(() => grants('x.yml', 'permissions: write-all\njobs:\n  a:\n    runs-on: x\n'), /no explicit permissions/);
});
