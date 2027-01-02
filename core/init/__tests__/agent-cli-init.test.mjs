// T5b: `init --sessions agent-cli --agent <x>`: the config placeholders, the caller workflow rendered only for it, wrong combinations refused with exit 2.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectConfig } from '#core/config/index.mjs';
import { runInit } from '../init.mjs';
import { read, tmp, tree } from './helpers.mjs';

const base = (dir, extra = {}) => runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', ...extra });

describe('init --sessions agent-cli', () => {
  for (const agent of ['codex', 'opencode', 'gemini', 'aider', 'muse']) {
    test(`agent ${agent}: placeholders in the config (schema-valid), caller workflow rendered with no placeholder left`, () => {
      const dir = tmp();
      const r = base(dir, { sessions: 'agent-cli', agent });
      assert.equal(r.code, 0, r.lines.join('\n'));
      const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
      assert.equal(cfg.adapters.sessions, 'agent-cli');
      const o = cfg.adapterOptions['sessions-agent-cli'];
      assert.equal(o.agent, agent);
      for (const v of Object.values(o.models)) assert.match(v, /^SET-/);
      parseProjectConfig(cfg);
      const wf = read(dir, '.github/workflows/agent-session.yml');
      assert.doesNotMatch(wf, /__[A-Z_]+__/);
      assert.match(wf, /teamwain-lib-agent-session\.yml@v1\.2\.3/);
      assert.match(wf, new RegExp(`agent: ${agent}\\n`));
      assert.match(wf, /auth: api-key/);
      assert.match(wf, /agent-environment: 'agent-session'/);
      assert.match(r.lines.join('\n'), /attention: .*agent-cli/);
      assert.equal(cfg.agent, undefined); // `--agent` named the working agent, not the instruction files
    });
  }
  test('the workflow is installed only with agent-cli; the Codex one is not installed with it', () => {
    for (const sessions of [undefined, 'none', 'claude-routines', 'codex']) {
      const dir = tmp();
      assert.equal(base(dir, { sessions }).code, 0);
      assert.ok(!tree(dir).includes('.github/workflows/agent-session.yml'), String(sessions));
    }
    const dir = tmp();
    base(dir, { sessions: 'agent-cli', agent: 'aider' });
    assert.ok(!tree(dir).includes('.github/workflows/codex-session.yml'));
  });
  test('wrong combinations end with exit 2: no agent, unknown agent, a working agent without agent-cli; the old --agent values still work', () => {
    assert.equal(base(tmp(), { sessions: 'agent-cli' }).code, 2);
    assert.equal(base(tmp(), { sessions: 'agent-cli', agent: 'claude' }).code, 2);
    assert.equal(base(tmp(), { sessions: 'agent-cli', agent: 'x' }).code, 2);
    assert.equal(base(tmp(), { agent: 'aider' }).code, 2);
    assert.equal(base(tmp(), { sessions: 'codex', agent: 'opencode' }).code, 2);
    assert.equal(base(tmp(), { agent: 'both', sessions: 'codex' }).code, 0);
  });
});
