// T3a: `adapters.sessions: codex` in init (runInit), the caller workflow is rendered only for it, and the agent rules are ONE source for Claude and Codex.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { runInit } from '../init.mjs';
import { runSync } from '../sync.mjs';
import { stripFrontMatter } from '../agents-md.mjs';
import { read, tmp, tree } from './helpers.mjs';

const base = (dir, extra = {}) => runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', ...extra });

describe('init --sessions codex', () => {
  test('writes the config placeholders and renders .github/workflows/codex-session.yml with values from the config (no placeholder left)', () => {
    const dir = tmp();
    const r = base(dir, { sessions: 'codex' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    assert.equal(cfg.adapters.sessions, 'codex');
    assert.equal(cfg.adapterOptions['sessions-codex'].auth, 'chatgpt');
    assert.deepEqual(cfg.adapterOptions['sessions-codex'].runsOn, ['self-hosted', 'Linux']);
    parseProjectConfig(cfg); // the schema accepts it
    const wf = read(dir, '.github/workflows/codex-session.yml');
    assert.doesNotMatch(wf, /__[A-Z_]+__/);
    assert.match(wf, /teamwain-lib-codex-session\.yml@v1\.2\.3/);
    assert.match(wf, /runs-on: '\["self-hosted","Linux"\]'/);
    assert.match(wf, /auth: chatgpt/);
    assert.match(wf, /codex-environment: 'codex-session'/);
    assert.match(r.lines.join('\n'), /attention: .*codex/);
    assert.match(r.lines.join('\n'), /without an own runner.*codex-login\.yml.*CODEX_SECRETS_TOKEN/i); // T29b: the hosted variant is named next to the self-hosted one
  });
  test('T59S: a project on an own server keeps its settings and its file; `sync` changes nothing and the installed file leads to the common workflow', () => {
    const dir = tmp(); assert.equal(base(dir, { sessions: 'codex' }).code, 0); const before = read(dir, '.github/workflows/codex-session.yml');
    const s = runSync({ dir, ref: 'v1.2.3', check: true }); assert.equal(s.code, 0, s.lines.join('\n'));
    assert.equal(runSync({ dir, ref: 'v1.2.3' }).code, 0); assert.equal(read(dir, '.github/workflows/codex-session.yml'), before);
    assert.match(before, /codex-home: '\/[^']+'/); assert.match(read(new URL('../../../', import.meta.url).pathname, '.github/workflows/teamwain-lib-codex-session.yml'), /contains\(inputs\.runs-on, 'self-hosted'\)[^\n]*\n(?: {4,}[^\n]*\n)+? {4}uses: \.\/\.github\/workflows\/teamwain-lib-agent-session\.yml/);
  });
  test('without codex the workflow is not installed (default, claude-routines, none)', () => {
    for (const sessions of [undefined, 'none', 'claude-routines']) {
      const dir = tmp();
      assert.equal(base(dir, { sessions }).code, 0);
      assert.ok(!tree(dir).includes('.github/workflows/codex-session.yml'), String(sessions));
    }
  });
  test('works together with the deploy adapter options (merged, none lost) and a wrong value is refused with exit 2', () => {
    const dir = tmp();
    assert.equal(base(dir, { sessions: 'codex', deploy: 'firebase' }).code, 0);
    const o = JSON.parse(read(dir, 'teamwain.config.json')).adapterOptions;
    assert.ok(o['sessions-codex'] && o['deploy-firebase']);
    assert.equal(base(tmp(), { sessions: 'gemini' }).code, 2);
  });
  test('the starter model names are visibly placeholders: no real OpenAI model name is built into the repository templates', () => {
    const dir = tmp();
    base(dir, { sessions: 'codex' });
    const models = JSON.parse(read(dir, 'teamwain.config.json')).adapterOptions['sessions-codex'].models;
    for (const v of Object.values(models)) assert.match(v, /^SET-/);
  });
});

describe('one source of rules for Claude and Codex', () => {
  test('agent: both - every rule and routine text of `.claude/**` is in AGENTS.md word for word (same renderer, same templates)', () => {
    const dir = tmp();
    assert.equal(base(dir, { agent: 'both', sessions: 'codex' }).code, 0);
    const agents = read(dir, 'AGENTS.md');
    const files = tree(dir).filter((p) => /^\.claude\/(rules|routines)\//.test(p));
    assert.ok(files.length >= 10);
    for (const f of files) assert.ok(agents.includes(stripFrontMatter(read(dir, f)).trim()), `${f} is missing in AGENTS.md`);
  });
  test('the role prompt of the Codex workflow is the same template as for Routines: the workflow reads .claude/routines/<role>.md or the AGENTS.md section, nothing Codex-specific', () => {
    const wf = readFileSync(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', 'teamwain-lib-codex-session.yml'), 'utf8');
    assert.ok(wf.includes('.claude/routines/$ROLE.md') && wf.includes('<!-- zdroj: routine/$ROLE.md -->'));
    const dir = tmp();
    base(dir, { agent: 'agents-md', sessions: 'codex' });
    const agents = read(dir, 'AGENTS.md');
    assert.ok(agents.includes('<!-- zdroj: routine/implementator.md -->'));
  });
});
