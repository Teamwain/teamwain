// T256 (#1577): Muse Code of Meta is "coming soon": it only builds, only with its own key, the wizard does not offer it and a project without it stays as it was. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '#bin/commands/ai.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { checkSessionsAgentCli } from '#core/doctor/checks-sessions.mjs';
import { translator } from '#core/i18n/index.mjs';
import { runInit, starterConfig } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { QUESTIONS } from '#core/setup/answers.mjs';
import { createSessionsAgentCli } from '../index.mjs';
import { readOptions } from '../lib/options.mjs';

const SOON = { cs: /Připravujeme/, en: /coming soon/, de: /Kommt bald/ };
const UNTRIED = /nevyzkoušen|untested|experiment|nicht ausprobiert/i;
const env = { AGENT_DISPATCH_TOKEN: ['github', 'pat', 'A'.repeat(60)].join('_') };
const configOf = (o = {}, language = 'en') => {
  const c = starterConfig({ repo: 'acme/demo', deploy: 'none' });
  return parseProjectConfig({ ...c, project: { ...c.project, language }, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { ...c.adapterOptions, 'sessions-agent-cli': { agent: 'muse', agentEnvironment: 'agent-session', models: { small: 'm', medium: 'm', large: 'm' }, ...o } } });
};
const ACCOUNTS = [{ id: 'claude', adapter: 'claude-routines', secretEnv: 'A' }, { id: 'muse', adapter: 'agent-cli', secretEnv: 'B' }];
const KEPT = { accounts: ACCOUNTS, roles: { implementer: { account: 'muse' } } };
const found = (config, dispatch, lang = 'en') => checkSessionsAgentCli({ config, dispatch, tr: translator(lang) });
const ids = (list) => list.map((f) => f.id);
const project = (t, more = {}) => { const at = mkdtempSync(join(tmpdir(), 'muse-')); t.after(() => rmSync(at, { recursive: true, force: true })); const r = runInit({ dir: at, repo: 'acme/app', owner: 'anna', language: 'cs', ...more }); assert.equal(r.code, 0, r.lines.join('\n')); return { at, lines: r.lines }; };
const files = (at) => Object.fromEntries(readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).map((p) => [p.slice(at.length + 1), readFileSync(p, 'utf8')]));

describe('Muse Code', () => {
  test('the adapter starts only the Implementer; every other role is refused before anything goes out, in the language of the project', async () => {
    const calls = []; const fire = (routine, payload = '#7', lang) => createSessionsAgentCli({ config: configOf({}, lang), env, fetchImpl: async (url) => { calls.push(url); return new Response(null, { status: 204 }); } }).fire({ routine, payload });
    for (const r of ['implementator', 'implementator-sonnet']) assert.equal((await fire(r)).fired, true, r);
    assert.equal(calls.length, 2);
    for (const r of ['zadavatel', 'recenzent-a', 'recenzent-b', 'opravar', 'dorovnani']) assert.match((await fire(r)).error, /only does the work of the Implementer/, r);
    assert.match((await fire('implementator', `#7 kod:${'a'.repeat(32)}`)).error, /only does/); assert.match((await fire('zadavatel', '#7', 'cs')).error, /zatím dělá jen práci Implementátora/);
    assert.equal(calls.length, 2);
  });
  test('options: no version (the workflow holds it), only its own variable for the key, no address and no Google Cloud', () => {
    assert.equal(readOptions({ config: configOf() }).apiKeyEnv, 'META_API_KEY');
    for (const [o, want] of [[{ agentVersion: '1.5.5' }, /empty for muse/], [{ apiKeyEnv: 'OTHER_KEY' }, /must be META_API_KEY/], [{ auth: 'endpoint', endpoint: 'https://a.example/v1' }, /aider \| opencode/]]) assert.throws(() => readOptions({ config: configOf(o) }), want);
  });
  test('doctor says "coming soon", never "untested", and warns when Muse would get another role', () => {
    for (const [lang, soon] of Object.entries(SOON)) { const [f] = found(configOf(), KEPT, lang); assert.deepEqual([f.id, f.level], ['sessions-agent-cli-planned', 'warn']); assert.match(f.message, soon); assert.doesNotMatch(f.message, UNTRIED); }
    assert.deepEqual(ids(found(configOf(), KEPT)), ['sessions-agent-cli-planned']);
    for (const dispatch of [undefined, {}, { accounts: [...ACCOUNTS].reverse() }, { accounts: ACCOUNTS, roles: { reviewerB: { account: 'muse' } } }, { accounts: ACCOUNTS, roles: { fixer: { account: 'muse' } } }]) assert.deepEqual(ids(found(configOf(), dispatch)), ['sessions-agent-cli-planned', 'sessions-agent-cli-roles'], JSON.stringify(dispatch));
    const errors = (o) => ids(found(configOf(o), KEPT).filter((f) => f.level === 'error')); assert.deepEqual(errors({ agentVersion: '1.5.5' }), ['sessions-agent-cli-version']); assert.deepEqual(errors({ apiKeyEnv: 'OTHER_KEY' }), ['sessions-agent-cli-key-env']);
  });
  test('the wizard does not offer it; `init` takes it and says "coming soon"', (t) => {
    assert.ok(!QUESTIONS.find((q) => q.key === 'agent').choices.includes('muse'));
    const { at, lines } = project(t, { sessions: 'agent-cli', agent: 'muse' }); assert.match(lines.join('\n'), SOON.cs); assert.doesNotMatch(lines.join('\n'), /agentVersion/);
    const o = JSON.parse(files(at)['teamwain.config.json']).adapterOptions['sessions-agent-cli']; assert.deepEqual([o.apiKeyEnv, 'agentVersion' in o], ['META_API_KEY', false]);
  });
  test('a project without Muse: nothing in it speaks of Muse and `sync` changes no line', (t) => {
    for (const more of [{}, { sessions: 'claude-routines' }, { sessions: 'codex' }, ...['codex', 'opencode', 'gemini', 'aider'].map((agent) => ({ sessions: 'agent-cli', agent }))]) {
      const { at } = project(t, more), before = files(at); for (const [p, text] of Object.entries(before)) assert.doesNotMatch(text, /muse/i, `${JSON.stringify(more)} ${p}`);
      const r = runSync({ dir: at }); assert.equal(r.code, 0, r.lines.join('\n')); assert.deepEqual(files(at), before);
    }
  });
  test('`teamwain ai meta` tries the key only at Meta, says "coming soon" and writes nothing, with --yes neither', async (t) => {
    const KEY = 'made-up-key-0123456789', { at } = project(t), before = files(at);
    for (const [args, code] of [[[], 0], [['--yes'], 2]]) {
      const out = [], asked = [];
      const fetchImpl = async (url, init) => { asked.push([new URL(url).host, init.headers.Authorization ?? '']); return Response.json({ data: [{ id: 'muse-a' }] }); };
      assert.equal(await main(['meta', '--model', 'muse-a', ...args, '--dir', at], { env: { META_API_KEY: KEY }, deps: { fetchImpl }, write: (l) => out.push(l) }), code, out.join('\n'));
      assert.match(out.join('\n'), SOON.cs); assert.match(out.join('\n'), /Nic se nezměnilo/); assert.ok(!out.join('\n').includes(KEY));
      assert.ok(asked.length === 2 && asked.every(([host, key]) => host === 'api.meta.ai' && key === `Bearer ${KEY}`)); assert.deepEqual(files(at), before);
    }
  });
});
