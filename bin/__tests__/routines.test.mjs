// T9f (#245): `teamwain routines` — the package of every Routine, the Chrome prompt, no secret values, one file written.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../teamwain.mjs';
import { runInit } from '#core/init/init.mjs';
import { tmp } from '#core/doctor/__tests__/helpers.mjs';

const REPO_ROOT = join(import.meta.dirname, '..', '..');
const proj = (extra = {}) => { const dir = tmp(); const r = runInit({ dir, repo: 'acme/demo', teamwainDir: REPO_ROOT, sessions: 'claude-routines', ...extra }); assert.equal(r.code, 0, r.lines.join('\n')); return dir; };
const ROLES = ['implementator-sonnet']; // T10c / T28b: only a role with a Routine of its own gets a package (the reviewer A and the idea role share this one)
const OFF = ['opravar-sonnet', 'dorovnani', 'hlidka-chatu-sonnet'];

describe('teamwain routines (T9f)', () => {
  test('en project: a package per role (model, no connectors, API, variable names, verbatim prompt), the Chrome prompt, the secret URL; file written', async () => {
    const dir = proj({ language: 'en' });
    const r = await run(['routines', '--dir', dir]);
    assert.equal(r.code, 0, r.lines.join('\n'));
    const text = readFileSync(join(dir, '.teamwain/routines-setup.md'), 'utf8');
    for (const role of ROLES) { assert.match(text, new RegExp(`## \\d\\. teamwain: ${role}\\n`)); assert.match(text, new RegExp(`ROUTINE_${role.toUpperCase().replaceAll('-', '_')}_ID`)); }
    for (const role of OFF) { assert.doesNotMatch(text, new RegExp(`teamwain: ${role}\\n`)); assert.doesNotMatch(text, new RegExp(`ROUTINE_${role.toUpperCase().replaceAll('-', '_')}_ID`)); } // T10c: a switched-off role has no package
    assert.equal((text.match(/Model: \*\*Sonnet\*\*/g) ?? []).length, ROLES.length);
    assert.equal((text.match(/Connectors: \*\*none/g) ?? []).length, ROLES.length);
    assert.equal((text.match(/Trigger: \*\*API\*\*/g) ?? []).length, ROLES.length);
    assert.match(text, /\[Claude in Chrome\]/); assert.match(text, /\[you\]/);
    assert.match(text, /Prompt for Claude in Chrome/);
    assert.match(text, /https:\/\/github\.com\/acme\/demo\/settings\/secrets\/actions/);
    assert.match(text, /TEAMWAIN_DISPATCH_ENV/);
    assert.match(text, /Routine/); // the rendered role prompt is inside
    assert.doesNotMatch(text, /\{\{/);
    assert.doesNotMatch(text, /trig_[A-Za-z0-9]{4,}|sk-ant-[A-Za-z0-9]/);
    assert.ok(r.lines.some((l) => l.includes('.teamwain/routines-setup.md')));
  });
  test('cs project: Czech texts', async () => {
    const dir = proj({ language: 'cs' });
    const r = await run(['routines', '--dir', dir]);
    assert.equal(r.code, 0);
    const text = readFileSync(join(dir, '.teamwain/routines-setup.md'), 'utf8');
    assert.match(text, /Kroky — kdo je dělá a proč/); assert.match(text, /Sonnet/); assert.match(text, /žádné/);
  });
  test('--print writes nothing; a project that is not claude-routines exits 2; bad usage exits 2', async () => {
    const dir = proj();
    assert.equal((await run(['routines', '--dir', dir, '--print'])).code, 0);
    assert.equal(existsSync(join(dir, '.teamwain/routines-setup.md')), false);
    const other = tmp();
    assert.equal(runInit({ dir: other, repo: 'acme/demo', teamwainDir: REPO_ROOT, sessions: 'copilot' }).code, 0);
    assert.equal((await run(['routines', '--dir', other])).code, 2);
    assert.equal((await run(['routines', 'extra'])).code, 2);
  });
});
