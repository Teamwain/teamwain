// T2i3: templates call the teamwain CLI as `{{teamwainBin}} <subcommand>` (never the old core/…/bin/*.mjs form, no `→ #13` marker),
// and every such subcommand exists in bin/teamwain.mjs (plain ones) or bin/commands/*.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '../render.mjs';
import { ROOT, sampleContext, templateFiles } from './sample.mjs';

const files = templateFiles();
const BIN_SRC = readFileSync(join(ROOT, 'bin', 'teamwain.mjs'), 'utf8');
/** Subcommand -> true when the CLI really dispatches it (`init`/`sync`/`doctor` inline, the others via `ASYNC` + bin/commands/<name>.mjs). */
const exists = (cmd) => (['init', 'sync', 'doctor'].includes(cmd) ? BIN_SRC.includes(`'${cmd}'`) || BIN_SRC.includes(`teamwain ${cmd}`) : existsSync(join(ROOT, 'bin', 'commands', `${cmd}.mjs`)) && new RegExp(`['"]?${cmd}['"]?\\s*:`).test(BIN_SRC));

describe('teamwain subcommands in templates', () => {
  test('no `→ #13` marker is left (the CLI exists)', () => {
    assert.deepEqual(files.filter((f) => /→\s*#13/.test(f.text)).map((f) => f.path), []);
  });
  test('no template names the old `core/…/bin/{chat-ok,require,touches-scope}.mjs` form', () => {
    assert.deepEqual(files.filter((f) => /(chat-ok|require|touches-scope)\.mjs/.test(f.text)).map((f) => f.path), []);
  });
  test('every `{{teamwainBin}} <subcommand>` names an existing subcommand', () => {
    const used = files.flatMap((f) => [...f.text.matchAll(/\{\{teamwainBin\}\}\s+([a-z][a-z-]*)/g)].map((m) => ({ file: f.path, cmd: m[1] })));
    assert.ok(used.length >= 4, 'the templates should call chat-ok (2x), approval require and touches-scope');
    assert.deepEqual(used.filter((u) => !exists(u.cmd)).map((u) => `${u.file}: ${u.cmd}`), []);
    assert.deepEqual([...new Set(used.map((u) => u.cmd))].sort(), ['addon', 'approval', 'chat-ok', 'office', 'profile', 'routines', 'touches-scope']);
  });
  test('the variable renders to the CLI of the pinned checkout (an existing file in bin/)', () => {
    const ctx = sampleContext();
    assert.equal(ctx.teamwainBin, `node ${ctx.teamwainDir}/bin/teamwain.mjs`);
    assert.ok(existsSync(join(ROOT, 'bin', 'teamwain.mjs')));
    const text = render('{{teamwainBin}} chat-ok 1', ctx, 't');
    assert.equal(text, `node ${ctx.teamwainDir}/bin/teamwain.mjs chat-ok 1`);
  });
});
