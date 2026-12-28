// T84b (#811): the lock of the internal app and the company's list of people (templates/starter-app/web-internal, web-internal-people). OFFLINE, invented data.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STARTERS, createWorld } from './internal-helpers.mjs';
import { SCENARIOS } from './internal-scenarios.mjs';

const read = (rel) => readFileSync(join(STARTERS, rel), 'utf8');
const code = (toml) => toml.split('\n').map((l) => l.replace(/\s*#.*$/, '')).filter(Boolean).join('\n');

describe('internal app: behaviour', () => {
  for (const [name, scenario] of Object.entries(SCENARIOS)) test(name, async () => scenario(await (await createWorld()).seed()));
});

describe('internal app: files', () => {
  test('the lock runs before every file, previews are off, only public/ is served', () => {
    const app = code(read('web-internal/wrangler.toml'));
    assert.match(app, /^run_worker_first = true$/m);
    assert.match(app, /^directory = "\.\/public"$/m);
    assert.match(app, /^entrypoint = "PeopleList"$/m);
    for (const file of ['web-internal/wrangler.toml', 'web-internal-people/wrangler.gate.toml', 'web-internal-people/wrangler.admin.toml']) assert.match(code(read(file)), /^preview_urls = false$/m, file);
  });

  test('the app has no way to change the list, the public Worker has no code that does', () => {
    assert.doesNotMatch(code(read('web-internal/wrangler.toml')), /d1_databases/);
    assert.match(read('web-internal-people/src/gate.mjs'), /^import \{ closedFor, mayEnter, stoppedFor \} from '\.\/people\.mjs';$/m);
    assert.deepEqual(read('web-internal-people/src/proof.mjs').match(/(INSERT INTO|UPDATE|DELETE FROM) (?!SET)\w+/g), ['INSERT INTO gate_proof'], 'the proof is the only thing it writes');
    assert.doesNotMatch(read('web-internal-people/src/admin.mjs'), /signing/);
  });

  test('shared files are the same in both folders; every language has the same texts', async () => {
    for (const file of ['access-jwt.mjs', 'body.mjs', 'locked.mjs']) assert.equal(read(`web-internal/src/${file}`), read(`web-internal-people/src/${file}`), file);
    const { TEXTS } = await import(pathToFileURL(join(STARTERS, 'web-internal-people/src/texts.mjs')).href);
    assert.deepEqual(Object.keys(TEXTS), ['cs', 'en', 'de']);
    for (const lang of ['en', 'de']) assert.deepEqual(Object.keys(TEXTS[lang]), Object.keys(TEXTS.cs), lang);
    for (const dir of ['web-internal', 'web-internal-people']) assert.deepEqual(readdirSync(join(STARTERS, dir)).filter((f) => f.endsWith('.md')), ['README.cs.md', 'README.de.md', 'README.en.md']);
    assert.ok(read('web-internal-people/README.cs.md').includes('Nepřišel kód? Požádejte správce o přidání.'));
  });

  test('the look of the locked page is let in by its policy, and nothing else is', async () => {
    const { lockedResponse } = await import(pathToFileURL(join(STARTERS, 'web-internal/src/locked.mjs')).href);
    const quiet = console.log; console.log = () => {};
    const res = lockedResponse(new Request('https://x.example/'), 'not-on-the-list'); console.log = quiet;
    const styles = [...(await res.text()).matchAll(/<style>([^<]*)<\/style>/g)].map((m) => m[1]);
    assert.equal(styles.length, 1);
    assert.equal(res.headers.get('Content-Security-Policy'), `default-src 'none'; style-src 'sha256-${createHash('sha256').update(styles[0]).digest('base64')}'; frame-ancestors 'none'`);
    assert.doesNotMatch(styles[0], /url\(|@import/);
    assert.match(styles[0], /:root\{color-scheme:light dark\}/, 'dark where the person has it dark');
  });

  test('the guides start the version they come with, not the one before', () => {
    const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    for (const dir of ['web-internal', 'web-internal-people']) for (const lang of ['cs', 'en', 'de']) {
      const named = [...read(`${dir}/README.${lang}.md`).matchAll(/teamwain#v([\w.-]+)/g)].map((m) => m[1]);
      assert.ok(named.length, `${dir} ${lang}`);
      assert.deepEqual([...new Set(named)], [version], `${dir} ${lang}`);
    }
  });
});
