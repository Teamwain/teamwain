// T103a (#1203): behaviour of the office of the company, on made-up people and apps. OFFLINE.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { STARTERS, createWorld } from './internal-helpers.mjs';
import { NATIVE_STARTERS, starterFilesFor } from '../starter-native.mjs';
import { AUTH_PROFILE, STARTER_PROFILE, starterWebFiles } from '../starter-web.mjs';
import { OFFICE_SCENARIOS } from './office-base.mjs';
import { AI_SCENARIOS } from './office-ai.mjs';
import { BACKUP_SCENARIOS } from './office-backups.mjs';
import { CALENDAR_SCENARIOS } from './office-calendar.mjs';
import { DRIVE_SCENARIOS } from './office-drive.mjs';
import { GOOGLE_SCENARIOS } from './office-google.mjs';
import { KEYED_SCENARIOS } from './office-keyed.mjs';
import { LIBRARY_SCENARIOS } from './office-library.mjs';
import { LINK_SCENARIOS } from './office-links.mjs';
import { OWNER_SCENARIOS } from './office-owners.mjs';
import { PAPER_SCENARIOS } from './office-papers.mjs';
import { SITE_SCENARIOS } from './office-sites.mjs';
import { USAGE_SCENARIOS } from './office-usage.mjs';
import { WATCH_SCENARIOS } from './office-watch.mjs';

const SRC = join(STARTERS, 'web-internal-people/src/office');
describe('office', () => { for (const [name, run] of Object.entries({ ...OFFICE_SCENARIOS, ...WATCH_SCENARIOS, ...LIBRARY_SCENARIOS, ...LINK_SCENARIOS, ...DRIVE_SCENARIOS, ...GOOGLE_SCENARIOS, ...CALENDAR_SCENARIOS, ...KEYED_SCENARIOS, ...SITE_SCENARIOS, ...AI_SCENARIOS, ...BACKUP_SCENARIOS, ...PAPER_SCENARIOS, ...USAGE_SCENARIOS, ...OWNER_SCENARIOS })) test(name, async () => run(await createWorld())); });

test('every sentence is there in every language', async () => {
  const tables = await import(join(SRC, 'words.mjs'));
  for (const [name, table] of Object.entries({ OFFICE: tables.OFFICE, DESK: tables.DESK })) for (const [key, row] of Object.entries(table)) {
    assert.equal(row.length, tables.LANGS.length, `${name}.${key}`);
    assert.ok(row.every((s) => typeof s === 'string' && s.trim()), `${name}.${key}`);
    const names = row.map((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join());
    assert.equal(new Set(names).size, 1, `${name}.${key}: the same blanks`);
  }
});

test('the pages: no script, no foreign address, a colour people can read', async () => {
  const { PAGE_HEADERS, colours, esc, safeUrl } = await import(join(SRC, 'ui.mjs'));
  assert.match(PAGE_HEADERS['Content-Security-Policy'], /default-src 'none'/);
  assert.doesNotMatch(PAGE_HEADERS['Content-Security-Policy'], /script-src|unsafe/);
  for (const file of ['ui.mjs', 'pages.mjs', 'desk.mjs']) assert.doesNotMatch(readFileSync(join(SRC, file), 'utf8'), /<script| style="/);
  assert.equal(esc('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.deepEqual(['https://a.example/x', 'javascript:alert(1)', 'http://a.example', 'https://u:p@a.example', '', null].map(safeUrl), ['https://a.example/x', '', '', '', '', '']);
  assert.equal(colours({ accent: '#ffffff' }), ':root{--accent:#ffffff;--on-accent:#0b2236}');
  assert.equal(colours({ accent: '#102030' }), ':root{--accent:#102030;--on-accent:#ffffff}');
  assert.equal(colours({ accent: 'red;}body{' }), '');
});

test('T144: a project that did not switch the desk on gets nothing of it, whatever the app is', () => {
  const ours = readdirSync(join(STARTERS, 'web-internal-people'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name), 'utf8'));
  const starters = [...[STARTER_PROFILE, AUTH_PROFILE].map((profile) => [profile, starterWebFiles({ profile })]), ...Object.keys(NATIVE_STARTERS).map((profile) => [profile, starterFilesFor(profile)])]; assert.equal(starters.length, 7);
  for (const [profile, files] of starters) for (const [rel, { data }] of files) { const text = String(data); assert.ok(!ours.includes(text), `${profile} ${rel}`); assert.doesNotMatch(text, /web-internal-people|people-admin|company-desk/, `${profile} ${rel}`); }
});
