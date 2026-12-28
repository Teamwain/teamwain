// T81a (#748): the current Claude versions live in one registry (`current.json`); nothing else in the product names a version number.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { wiz } from './helpers.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { isDevRepo } from '../../release/__tests__/dev-repo.mjs';

const ROOT = join(import.meta.dirname, '../../..');
// CLAUDE.md is not in the public snapshot; in the development repo a missing one still fails.
const SCANNED = ['templates', 'locales', 'wizard', 'core', ...(isDevRepo ? ['CLAUDE.md'] : [])];
/** What may stand between a class and its number: any space (also non-breaking), a space written as an entity or JSON escape, `-`, `_`, Markdown emphasis. */
const GAP = String.raw`(?:[\s_*~\x60-]|&nbsp;|&#160;|\\u00a0|\\u202f)+`;
const CLASS = '(?:opus|sonnet|haiku)';
/**
 * `Sonnet 5.5`, `Sonnetu 5.5` (Czech declension), `Sonnet **5.5**`, `claude-haiku-5-5`; reversed `Claude 5.6 Sonnet`, `claude-3-5-sonnet`, `5.6 Sonnet`.
 * Not a share such as "Opus 98 %" and not a plain count such as "3 Opus".
 */
const VERSION = new RegExp([
  String.raw`${CLASS}\p{L}{0,3}${GAP}v?\d+(?!\d|(?:[.,]\d+)?\s*%)`,
  String.raw`claude${GAP}\d+(?:[.-]\d+)?${GAP}${CLASS}`,
  String.raw`\d+\.\d+${GAP}${CLASS}`,
].join('|'), 'iu');
/** Whole files that may name versions: the registry, the retirement table (old names), the mirror in the wizard. */
const ALLOWED_FILES = new Set(['core/models/current.json', 'core/models/models-eol.json']);
/** Single lines: the wizard mirror and historical comments. */
const ALLOWED_LINES = {
  'wizard/js/model.js': /^\s*var CLAUDE_CHAT_MODEL = /,
  'core/dispatch/usage-estimate.mjs': /^\s*\* `model` matches as a case-insensitive part/,
  'core/queue/prompt-issue.mjs': /^\s*\/\/ Povolená tučná\/podtržená obalka/,
};

function* files(path) {
  let entries;
  try { entries = readdirSync(join(ROOT, path), { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOTDIR') throw e; yield path; return; }
  // Test folders hold fixtures with arbitrary (also old) model names.
  for (const e of entries) if (e.name !== '__tests__' && e.name !== 'node_modules') yield* files(`${path}/${e.name}`);
}

/** `file:line` of every version number outside the allowed places. */
function violations(file, text) {
  if (ALLOWED_FILES.has(file)) return [];
  return text.split('\n').flatMap((line, i) => (VERSION.test(line) && !ALLOWED_LINES[file]?.test(line) ? [`${file}:${i + 1}`] : []));
}

const CLAUDE_TIERS = ['opus', 'sonnet', 'haiku'];
const current = JSON.parse(readFileSync(join(ROOT, 'core/models/current.json'), 'utf8'));

describe('current Claude models', () => {
  test('the registry names all classes, name and id of one class saying the same version', () => {
    assert.equal(current.schemaVersion, 1);
    assert.deepEqual(Object.keys(current.claude).sort(), [...CLAUDE_TIERS].sort());
    for (const [tier, { name, id }] of Object.entries(current.claude)) {
      assert.match(name, new RegExp(`^${tier} \\d+(\\.\\d+)?$`, 'i'));
      assert.equal(id, `claude-${name.toLowerCase().replace(/[ .]/g, '-')}`);
    }
  });
  test('the wizard mirror equals the registry', () => assert.equal(wiz('model').CLAUDE_CHAT_MODEL, current.claude.sonnet.name));
  test('the "Finish with Claude" message asks for that model in every language', () => {
    const M = wiz('model');
    for (const l of LANGUAGES) {
      const template = JSON.parse(readFileSync(join(ROOT, `locales/${l}/wizard.json`), 'utf8'))['ai.claude.message'];
      assert.ok(M.claudeMessage(template, 'jana', 'muj-obchod').includes(current.claude.sonnet.name), l);
    }
  });
  test('a version number is found, a class or a share is not', () => {
    assert.deepEqual(violations('templates/x.md', 'Model: **Sonnet 5.5**\nclaude-opus-5\nSonnet, Opus 98 %'), ['templates/x.md:1', 'templates/x.md:2']);
  });
  test('declension, reversed order, emphasis and non-breaking spaces are found too', () => {
    const found = ['Sonnetu 5.5', 's Opusem 5', 'Claude 5.6 Sonnet', 'claude-3-5-sonnet', 'model 5.6 Sonnet', 'Sonnet **5.5**', '**Sonnet** 5.5', 'Sonnet `5.5`', 'Sonnet\u00a05.5', 'Haiku\u202f5.5', 'Sonnet&nbsp;5.5', 'Sonnet\\u00a05.5'];
    for (const text of found) assert.equal(violations('templates/x.md', text).length, 1, JSON.stringify(text));
    for (const text of ['Sonnetu i Opusu', 'Opus 98,5\u00a0%', '3 Opus', 'Claude Sonnet', 'Sonnet **98 %**']) assert.deepEqual(violations('templates/x.md', text), [], JSON.stringify(text));
  });
  test('Claude version numbers are only in the registry', () => {
    const found = SCANNED.flatMap((s) => [...files(s)]).flatMap((f) => violations(relative(ROOT, join(ROOT, f)), readFileSync(join(ROOT, f), 'utf8')));
    assert.deepEqual(found, [], 'name only the class (Opus / Sonnet / Haiku) or take the version from core/models/current.json');
  });
});
