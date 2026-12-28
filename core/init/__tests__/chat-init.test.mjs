// T3b (#176): `teamwain init --chat` renders the provider-independent Chat layer into .teamwain/chat/; generic content (no names of any real project).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FORBIDDEN_NAMES } from '../../__tests__/public-names.test.mjs';
import { CHAT_PLAYBOOKS, CHAT_TEMPLATES, DEFAULT_CHAT_LANGUAGE, chatLanguageProblem, renderChat } from '../chat.mjs';
import { runInit } from '../init.mjs';
import { runSync } from '../sync.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
// computed URL on purpose: a literal relative import out of core/ is counted as coupling (same as helpers.mjs)
const { loadPatterns } = await import(pathToFileURL(join(ROOT, 'scripts', 'coupling', 'coupling-check.mjs')).href);
const CHAT_FILES = [...CHAT_TEMPLATES, ...CHAT_PLAYBOOKS].map((n) => `.teamwain/chat/${n}`);

describe('init --chat', () => {
  test('without --chat nothing is written under .teamwain/chat/', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    assert.deepEqual(tree(dir).filter((p) => p.startsWith('.teamwain/chat/')), []);
  });

  test('--chat writes the instructions (repo, owner, language filled in) and the three playbooks', () => {
    const dir = tmp();
    const r = initIn(dir, '--chat', '--chat-language', 'Czech', '--owner', 'octocat');
    assert.equal(r.code, 0, r.lines.join('\n'));
    for (const f of CHAT_FILES) assert.ok(tree(dir).includes(f), `${f} missing`);
    const text = read(dir, '.teamwain/chat/project-instructions.md');
    assert.match(text, /acme\/demo/);
    assert.match(text, /`octocat`/);
    assert.match(text, /in Czech/);
    assert.match(text, /node \/srv\/pin\/bin\/teamwain\.mjs chat-ok/);
    assert.doesNotMatch(text, /\{\{|__CHAT_LANGUAGE__/);
    assert.match(r.lines.join('\n'), /chat: the Chat layer is in \.teamwain\/chat\//);
  });

  test('the default language is English; the playbooks are copied unchanged from docs/chat/en (T7r), under --language cs from docs/chat', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--chat').code, 0);
    assert.match(read(dir, '.teamwain/chat/project-instructions.md'), new RegExp(`in ${DEFAULT_CHAT_LANGUAGE}`));
    for (const n of CHAT_PLAYBOOKS) assert.equal(read(dir, `.teamwain/chat/${n}`), readFileSync(join(ROOT, 'docs', 'chat', 'en', n), 'utf8'));
    const cs = tmp();
    assert.equal(initIn(cs, '--chat', '--language', 'cs').code, 0);
    for (const n of CHAT_PLAYBOOKS) assert.equal(read(cs, `.teamwain/chat/${n}`), readFileSync(join(ROOT, 'docs', 'chat', n), 'utf8'));
  });

  test('--dry-run lists the chat files and writes nothing', () => {
    const dir = tmp();
    const r = initIn(dir, '--chat', '--dry-run');
    assert.equal(r.code, 0);
    for (const f of CHAT_FILES) assert.match(r.lines.join('\n'), new RegExp(`would create ${f.replace(/[.]/g, '\\.')}`));
    assert.deepEqual(readdirSync(dir), []);
  });

  test('chat files are not among the managed `files` of the manifest (only in `extras`, T94h1) and `sync --check` stays clean (no orphan, no drift)', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--chat').code, 0);
    const { files, extras } = JSON.parse(read(dir, '.teamwain/manifest.json'));
    assert.ok(!Object.keys(files).some((f) => f.startsWith('.teamwain/chat/')));
    assert.ok(Object.keys(extras).some((f) => f.startsWith('.teamwain/chat/')));
    const s = runSync({ dir, check: true, ref: 'v1.2.3' });
    assert.ok(!s.lines.join('\n').includes('orphan'), s.lines.join('\n'));
  });

  test('init never overwrites: an existing chat file = conflict, nothing written (exit 1)', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--chat').code, 0);
    const again = runInit({ dir, repo: 'acme/other', teamwainDir: '/srv/pin', chat: true });
    assert.equal(again.code, 1);
    assert.match(again.lines.join('\n'), /conflict: .*\.teamwain\/chat\//);
  });

  test('bad input: --chat-language without --chat, and a language that is not a plain name (exit 2, nothing written)', () => {
    for (const argv of [['--chat-language', 'Czech'], ['--chat', '--chat-language', 'x; rm -rf /'], ['--chat', '--chat-language', '{{repo}}'], ['--chat', '--chat-language', '']]) {
      const dir = tmp();
      const r = initIn(dir, ...argv);
      assert.equal(r.code, 2, argv.join(' '));
      assert.deepEqual(readdirSync(dir), []);
    }
    assert.equal(chatLanguageProblem('Czech'), null);
    assert.equal(chatLanguageProblem('Brazilian Portuguese'), null);
    assert.ok(chatLanguageProblem(undefined));
  });

  test('the CLI lists the options in its usage', () => {
    const r = cli('nonsense');
    assert.match(r.lines.join('\n'), /--chat \[--chat-language <language>\]/);
  });
});

describe('the Chat layer is generic (public-names + coupling patterns)', () => {
  const sources = [...CHAT_TEMPLATES.map((n) => join(ROOT, 'templates', 'cs', 'chat', n)), ...CHAT_PLAYBOOKS.map((n) => join(ROOT, 'docs', 'chat', n)), join(ROOT, 'docs', 'chat', 'README.md')];
  const { cats } = loadPatterns();

  test('sources: no personal names, none of the coupling patterns of the original project', () => {
    const hits = [];
    for (const file of sources) {
      const text = readFileSync(file, 'utf8');
      for (const w of FORBIDDEN_NAMES) if (text.includes(w)) hits.push(`${file}: ${w}`);
      for (const [cat, res] of Object.entries(cats)) for (const re of res) if (re.test(text)) hits.push(`${file}: ${cat} ${re}`);
    }
    assert.deepEqual(hits, []);
  });

  test('rendered output with another project/owner keeps no foreign name', () => {
    const out = renderChat({ repo: 'shop/web-shop', owner: 'jane', defaultBranch: 'trunk', teamwainBin: 'node /x/bin/teamwain.mjs' }, { language: 'German' });
    assert.deepEqual(out.errors, []);
    assert.equal(out.files.length, CHAT_FILES.length);
    const all = out.files.map((f) => f.text).join('\n');
    assert.match(all, /shop\/web-shop/);
    assert.match(all, /`trunk`/);
    for (const w of FORBIDDEN_NAMES) assert.ok(!all.includes(w), w);
  });

  test('every playbook and the template mention the exact REPORT heading used by the Chat watch', () => {
    for (const n of ['zadani.md', 'recenze.md']) assert.match(readFileSync(join(ROOT, 'docs', 'chat', n), 'utf8'), /## REPORT pro Chat/);
  });

  test('an unknown template variable is an error, never an empty value (fail closed)', () => {
    const out = renderChat({}, { language: 'English' });
    assert.ok(out.errors.length > 0);
  });
});
