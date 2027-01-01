// T104 (#1228): the permission to read checked websites goes away with the last of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, initIn, read, tmp } from './helpers.mjs';

const RULE = '.claude/rules/proverene-weby.md', CONFIG = 'teamwain.config.json', sync = (dir, ...extra) => cli('sync', '--dir', dir, ...extra);
const sites = (dir, list) => { const c = JSON.parse(readFileSync(join(dir, CONFIG), 'utf8')); if (list) c.trust.sites = list; else delete c.trust.sites; writeFileSync(join(dir, CONFIG), `${JSON.stringify(c, null, 2)}\n`); };

test('added, synced, removed, synced: nothing of the permission is left', () => {
  const dir = tmp(); assert.equal(initIn(dir).code, 0); const settings = read(dir, '.claude/settings.json');
  sites(dir, ['docs.example.com']); assert.equal(sync(dir).code, 0); assert.match(read(dir, RULE), /docs\.example\.com/); assert.match(read(dir, '.claude/settings.json'), /WebFetch\(domain:docs\.example\.com\)/); assert.equal(sync(dir, '--check').code, 0);
  sites(dir); const check = sync(dir, '--check'); assert.equal(check.code, 1); assert.match(check.lines.join('\n'), /would remove: \.claude\/rules\/proverene-weby\.md \(no checked website is left\)/);
  const done = sync(dir); assert.equal(done.code, 0, done.lines.join('\n')); assert.equal(existsSync(join(dir, RULE)), false); assert.equal(read(dir, '.claude/settings.json'), settings); assert.equal(sync(dir, '--check').code, 0);
});
test('a rule somebody changed by hand stays, and it is said that it still holds', () => {
  const dir = tmp(); assert.equal(initIn(dir).code, 0); sites(dir, ['docs.example.com']); assert.equal(sync(dir).code, 0); writeFileSync(join(dir, RULE), `${read(dir, RULE)}- mine\n`); sites(dir, []);
  const out = sync(dir).lines.join('\n'); assert.match(out, /you changed \.claude\/rules\/proverene-weby\.md by hand[^\n]*still holds/); assert.ok(existsSync(join(dir, RULE)));
});
