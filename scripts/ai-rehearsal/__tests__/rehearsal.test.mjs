// T59R: the parts of the agent job that a rehearsal with the real programs has shown to be wrong. Here without the programs and without the internet; the real ones: scripts/ai-rehearsal/run.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { parse } from 'yaml';
import { runner, sh } from '../../workflows/__tests__/agent-harness.mjs';
import { FILE, MODES, REPORT, startModel } from '../fake-model.mjs';
import { PROGRAMS, judge } from '../run.mjs';

const wf = parse(readFileSync(new URL('../../../.github/workflows/teamwain-lib-agent-session.yml', import.meta.url), 'utf8'));
const stepOf = (name) => wf.jobs.agent.steps.find((s) => s.name?.startsWith(name));
/** For a step that talks to a server living in this process. */
const live = (step, box, env) => new Promise((done) => {
  const child = spawn('bash', ['-c', step.run], { cwd: box.ws, env: { ...box.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', ...env } }); let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
  child.on('close', (status) => done({ status, out }));
});

describe('a session without a result says why', () => {
  const say = (t, { log = '', final = '', why, env = {} }) => {
    const box = runner(t); if (log) writeFileSync(join(box.tmp, 'agent.log'), log); if (final) writeFileSync(join(box.tmp, 'final.md'), final); if (why) writeFileSync(join(box.tmp, 'why'), `${why}\n`);
    const r = sh(stepOf('Say why'), box, { AGENT: 'gemini', FINISHED: 'false', INSTALLED: 'true', BOX: 'true', AUTH: 'api-key', ...env }); assert.equal(r.status, 0, r.out);
    return { out: r.out, ready: /ready=true/.test(box.read(box.env.GITHUB_OUTPUT)), text: box.read(join(box.ws, 'result', 'not-started.md')) };
  };
  // the words of the real programs (gemini-cli 0.74.1, codex 0.180.0, opencode 1.19.6, aider 0.86.2), SAID-BACK stands for whatever they quote
  const KEY = /odmítl přihlášení/, LIMIT = /vyčerpaný limit nebo kredit/, MODEL = /nezná zvolený model/, NET = /nespojila se serverem modelu/;
  const WORDS = [
    [KEY, 'Error when talking to Gemini API _ApiError: {"error":{"code":400,"message":"API key not valid. Please pass a valid API key. SAID-BACK"'], [KEY, 'unexpected status 401 Unauthorized: Incorrect API key provided. SAID-BACK'], [KEY, 'litellm.AuthenticationError: AuthenticationError: OpenAIException - SAID-BACK'],
    [LIMIT, '"status":"RESOURCE_EXHAUSTED" SAID-BACK'], [LIMIT, 'ERROR: Quota exceeded. Check your plan and billing details. SAID-BACK'], [LIMIT, 'Error: You exceeded your current quota SAID-BACK'], [LIMIT, "You've hit your usage limit. SAID-BACK"], [LIMIT, 'litellm.RateLimitError: SAID-BACK'],
    [MODEL, 'ModelNotFoundError: models/SAID-BACK is not found for API version v1beta.'], [MODEL, 'The model does not exist or you do not have access to it. SAID-BACK'],
    [NET, 'Error: Unable to connect. Is the computer able to access the url? SAID-BACK'], [NET, 'connect ECONNREFUSED 127.0.0.1:1 SAID-BACK'],
    [/neumí nástroje.*`--enable-auto-tool-choice`/, '{"message":"registry.ollama.ai/library/SAID-BACK does not support tools"}'], [/neumí nástroje/, '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set SAID-BACK'],
    [/nestačila paměť počítače/, 'Error: llama-server process has terminated: signal: killed SAID-BACK'], [/nestačila paměť počítače/, 'torch.OutOfMemoryError: CUDA out of memory. SAID-BACK'],
    [/skončil chybou\. Podrobnosti jsou v záznamu běhu/, 'something else SAID-BACK'],
  ];
  test('the sentence follows from what the program wrote, and never repeats it', (t) => {
    for (const [want, words] of WORDS) for (const where of ['log', 'final']) {
      const r = say(t, { [where]: words }); assert.equal(r.ready, false); assert.match(r.text, want, words);
      assert.match(r.text, /^## REPORT pro Chat\n\nSession agenta `gemini` \*\*skončila bez výsledku\*\*: .* Nic se nezměnilo\.\n$/); assert.ok(!`${r.text}${r.out}`.includes('SAID-BACK'));
    }
  });
  test('what an earlier step found out comes first; an install and the action of Codex have their own sentence', (t) => {
    assert.match(say(t, { why: 'time', log: WORDS[0][1] }).text, /do 55 minut/);
    assert.match(say(t, { why: 'memory', env: { MODEL_CONTEXT: '4096' } }).text, /pamatuje jen 4096 tokenů.*32768.*`OLLAMA_CONTEXT_LENGTH=65536`/);
    assert.match(say(t, { why: 'python', env: { INSTALLED: 'false' } }).text, /Python 3\.10 až 3\.12/);
    assert.match(say(t, { env: { INSTALLED: 'false' } }).text, /nepodařilo nainstalovat/);
    assert.match(say(t, { env: { AGENT: 'codex', BOX: '' } }).text, /Codex skončil chybou\. Nejčastěji/);
  });
  test('a finished session goes on and leaves no message', (t) => { const r = say(t, { log: WORDS[0][1], env: { FINISHED: 'true' } }); assert.deepEqual([r.ready, r.text], [true, null]); });
  test('the comment links the run, also from the Codex workflow; an agent that changed nothing is quoted', () => {
    const codex = parse(readFileSync(new URL('../../../.github/workflows/teamwain-lib-codex-session.yml', import.meta.url), 'utf8'));
    for (const doc of [wf, codex]) { const run = doc.jobs.publish.steps.find((s) => s.id === 'publish').run; assert.match(run, /not-started\.md \]; then printf '[^']*Záznam běhu: %s\/%s\/actions\/runs\/%s/); assert.match(run, /sed 's\/\^\/> \/' result\/final\.clean\.md; \} >> result\/empty\.md/); }
    const steps = codex.jobs.codex.steps; const at = (id) => steps.findIndex((s) => s.id === id);
    for (const id of ['codex_chatgpt', 'codex_key']) { assert.equal(steps[at(id)]['continue-on-error'], true, id); assert.ok(at(id) < at('outcome')); }
    assert.match(steps[at('outcome') + 1].if, /steps\.outcome\.outputs\.ready == 'true'/);
  });
});

describe('the memory of a model on an own server', () => {
  const STEP = stepOf('Check that the assignment');
  const check = async (t, port, env = {}) => { const box = runner(t); const r = await live(STEP, box, { ENDPOINT: `http://127.0.0.1:${port}/v1`, MODEL: 'fake', AGENT_KEY: '', ...env }); assert.equal(r.status, 0, r.out); return { ...r, small: /small=true/.test(box.read(box.env.GITHUB_OUTPUT)), env: box.read(box.env.GITHUB_ENV), why: box.read(join(box.tmp, 'why')) }; };
  test('Ollama with 4096 tokens: the model is loaded first, then the session is refused', async (t) => {
    const model = await startModel({ mode: 'short' }); t.after(model.close);
    const r = await check(t, model.port); assert.deepEqual([r.small, r.why], [true, 'memory\n']); assert.match(r.env, /^MODEL_CONTEXT=4096$/m);
    assert.deepEqual(model.requests.map((q) => q.path), ['/api/version', '/api/generate', '/api/ps']);
  });
  test('a server that tells its size in the list of models (vLLM, OpenRouter, llama.cpp); one that says nothing is let through; the key goes only into the header', async (t) => {
    let list; const seen = [];
    const server = createServer((req, res) => { seen.push(req.headers.authorization); if (req.url !== '/v1/models') { res.statusCode = 404; return res.end('no'); } return res.end(JSON.stringify(list)); });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); }); t.after(() => server.close()); const { port } = server.address();
    for (const [data, small, size] of [[[{ id: 'fake', max_model_len: 32767 }], true, '32767'], [[{ id: 'fake', max_model_len: 32768 }], false, '32768'], [[{ id: 'fake', context_length: 8192 }], true, '8192'], [[{ id: 'fake', meta: { n_ctx: 4096, n_ctx_train: 40960 } }], true, '4096'], [[{ id: 'other', max_model_len: 10 }, { id: 'fake' }], false, null], [[], false, null]]) {
      list = { data }; const r = await check(t, port, { AGENT_KEY: 'my-key' }); assert.equal(r.small, small, JSON.stringify(data)); assert.equal(/^MODEL_CONTEXT=(.*)$/m.exec(r.env)?.[1] ?? null, size); assert.ok(!r.out.includes('my-key'));
    }
    assert.ok(seen.length > 0 && seen.every((key) => key === 'Bearer my-key'));
    assert.equal((await check(t, 1)).small, false, 'a server that does not answer: the agent itself says so');
  });
});

test('no decision by how jq ended: version 1.6 (Ubuntu 22.04, Debian 12) ends well also when there was no answer at all', () => {
  const dir = new URL('../../../.github/workflows/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => /^teamwain-lib-(agent|codex)/.test(n))) assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /jq -e /, f);
});

describe('servers with an own way to tell the memory', () => {
  const STEP = stepOf('Check that the assignment');
  const against = async (t, answers) => {
    const seen = []; const server = createServer((req, res) => { seen.push(`${req.method} ${req.url}`); const a = answers[req.url]; res.statusCode = a ? 200 : 404; res.end(JSON.stringify(a ?? {})); });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); }); t.after(() => server.close());
    const box = runner(t); const r = await live(STEP, box, { ENDPOINT: `http://127.0.0.1:${server.address().port}/v1/`, MODEL: 'fake', AGENT_KEY: '' }); assert.equal(r.status, 0, r.out);
    return { size: /^MODEL_CONTEXT=(.*)$/m.exec(box.read(box.env.GITHUB_ENV))?.[1] ?? null, seen };
  };
  test('LM Studio: the model is loaded by a tiny question; the size of the loaded one counts, not the most it could have', async (t) => {
    const models = { models: [{ key: 'other', loaded_instances: [{ id: 'other', config: { context_length: 1 } }] }, { key: 'fake', max_context_length: 131072, loaded_instances: [{ id: 'fake:2', config: { context_length: 65536 } }, { id: 'fake', config: { context_length: 4096 } }] }] };
    const { size, seen } = await against(t, { '/api/v1/models': models, '/v1/chat/completions': {} });
    assert.equal(size, '4096'); assert.ok(seen.indexOf('POST /v1/chat/completions') > 0 && seen.indexOf('POST /v1/chat/completions') < seen.lastIndexOf('GET /api/v1/models'));
  });
  test('an older llama.cpp says it only in /props', async (t) => { assert.equal((await against(t, { '/v1/models': { data: [{ id: 'fake' }] }, '/props': { default_generation_settings: { n_ctx: 2048 } } })).size, '2048'); });
});

describe('the programs of the agents', () => {
  const INSTALL = stepOf('Install the pinned'); const RUN = stepOf('Run the agent');
  test('OpenCode: the one script of its package that puts the program in place runs, nothing else does; it runs in the sandbox, without the login and without a network', (t) => {
    const box = runner(t, { bin: { bwrap: 'printf "%s\\n" "$@" > "$RUNNER_TEMP/box"; while [ "$1" != -- ]; do [ "$1" != --chdir ] || cd "$2"; shift; done; shift; exec "$@"', npm: 'd="$RUNNER_TEMP/agent/node_modules"; echo "$*" >> "$RUNNER_TEMP/npm"; mkdir -p "$d/opencode-ai" "$d/.bin"; echo "require(\'fs\').writeFileSync(\'../.bin/opencode\', \'x\', { mode: 0o755 })" > "$d/opencode-ai/postinstall.cjs"; echo "import \'./postinstall.cjs\'" > "$d/opencode-ai/postinstall.mjs"' } });
    writeFileSync(join(box.tmp, 'sandbox.nul'), '--x\0'); const r = sh(INSTALL, box, { AGENT: 'opencode', AGENT_VERSION: '1.2.3', LOGIN_HOME: '/srv/home of the agent' }); assert.equal(r.status, 0, r.out); assert.match(box.read(join(box.tmp, 'npm')), /^install .*--ignore-scripts.*opencode-ai@1\.2\.3\n$/); assert.match(box.read(box.env.GITHUB_ENV), /^AGENT_BIN=.*\.bin\/opencode$/m);
    assert.match(box.read(join(box.tmp, 'box')), /^--x\n--tmpfs\n\/srv\/home of the agent\n--bind\n[^\n]*\/agent\n[^\n]*\/agent\n--unshare-net\n--chdir\n[^\n]*\/opencode-ai\n--\nnode\n\.\/postinstall\.mjs\n$/);
  });
  test('Aider: a Python it can live in is found, or the reason is said', (t) => {
    assert.ok(INSTALL.run.includes('(3, 10) <= sys.version_info[:2] <= (3, 12)')); // the stand-ins below only repeat it
    const python = (v) => `if [ "$1" = -c ]; then exec "${process.execPath}" -e 'const [a, b] = "${v}".split(".").map(Number); process.exit(a === 3 && b >= 10 && b <= 12 ? 0 : 1)'; fi; echo "${v}" > "$RUNNER_TEMP/python"; mkdir -p "$3/bin"; for p in pip aider; do printf '#!/bin/bash\\n' > "$3/bin/$p"; chmod +x "$3/bin/$p"; done`;
    const all = (over) => Object.fromEntries(['python3.12', 'python3.11', 'python3.10', 'python3'].map((n) => [n, over[n] ? python(over[n]) : 'exit 127']));
    for (const [have, used] of [[{ 'python3.12': '3.12', python3: '3.14' }, '3.12'], [{ 'python3.10': '3.10', python3: '3.13' }, '3.10'], [{ python3: '3.11' }, '3.11'], [{ python3: '3.13' }, null], [{ python3: '3.9' }, null]]) {
      const box = runner(t, { bin: all(have) }); const r = sh(INSTALL, box, { AGENT: 'aider', AGENT_VERSION: '0.86.2' });
      assert.equal(r.status === 0, used !== null, r.out); assert.equal(box.read(join(box.tmp, 'python'))?.trim() ?? null, used); assert.equal(box.read(join(box.tmp, 'why')), used ? null : 'python\n');
    }
  });
  const start = (t, agent, body, env = {}) => { const box = runner(t, { bin: { bwrap: 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"', agent: body } }); writeFileSync(join(box.tmp, 'sandbox.nul'), '--x\0'); mkdirSync(join(box.tmp, 'agent-home')); return { box, r: sh(RUN, box, { AGENT_BIN: join(box.base, 'bin', 'agent'), AGENT: agent, MODEL: 'm', AUTH: 'api-key', KEY_ENV: 'SOME_KEY', AGENT_KEY: 'k', LOGIN_HOME: join(box.tmp, 'agent-home'), ...env }) }; };
  const TRIED = '[ "$1" != sandbox ] || { echo works; exit; }; '; // Codex first proves that its own sandbox holds (codex-own-server.test.mjs)
  test('Aider sees the files of the project through a throw-away git, which is gone afterwards; only its report is the message', (t) => {
    const { box, r } = start(t, 'aider', `git ls-files > ../seen; git log --oneline | wc -l >> ../seen; git remote >> ../seen; mkdir -p .aider.tags.cache.v4; echo x > .aider.tags.cache.v4/a; echo new > b.txt; printf 'Aider v0\\nModel: m\\n\\n${REPORT.replaceAll('\n', '\\n')}\\nTokens: 5 sent\\n'`);
    assert.equal(r.status, 0, r.out); assert.equal(box.read(join(box.ws, 'seen')).replaceAll(' ', ''), 'a.txt\n1\n'); assert.equal(box.read(join(box.tmp, 'final.md')), `${REPORT}\n`);
    for (const n of ['.git', '.aider.tags.cache.v4']) assert.ok(!existsSync(join(box.ws, 'work', n)), n); assert.ok(existsSync(join(box.ws, 'work', 'b.txt')));
  });
  test('Aider ends with 0 although the provider refused it: that is no result', (t) => {
    assert.equal(start(t, 'aider', 'echo "litellm.AuthenticationError: no"').r.status, 1); assert.equal(start(t, 'aider', 'echo "a note about litellm.AuthenticationError: no"').r.status, 0);
  });
  test('a program that ended with an error is a failed run, whatever it wrote before', (t) => { for (const agent of ['codex', 'gemini', 'opencode', 'aider', 'muse']) assert.equal(start(t, agent, `${TRIED}echo done; exit 3`).r.status, 1, agent); });
  test('no agent waits for its input (Codex would, for ever); the end by time has its reason; Codex gets its key and home', (t) => {
    for (const agent of ['codex', 'gemini', 'opencode', 'aider', 'muse']) assert.equal(start(t, agent, `${TRIED}cat > /dev/null; echo ok`).r.status, 0, agent);
    assert.match(RUN.run, /-- "\$\{argv\[@\]\}" < \/dev\/null > /);
    const late = start(t, 'gemini', 'exit 124'); assert.equal(late.r.status, 1); assert.equal(late.box.read(join(late.box.tmp, 'why')), 'time\n');
    const { box } = start(t, 'codex', `${TRIED}echo "$CODEX_API_KEY $SOME_KEY $([ "$CODEX_HOME" = "$HOME" ] && echo same)"`); assert.equal(box.read(join(box.tmp, 'final.md')), 'k k same\n');
  });
  test('OpenCode is told how much the model remembers, when it is known', (t) => {
    const limit = (env) => { const { box, r } = start(t, 'opencode', 'echo "$OPENCODE_CONFIG_CONTENT"', { AUTH: 'endpoint', ENDPOINT: 'http://127.0.0.1:1/v1', ...env }); assert.equal(r.status, 0, r.out); return JSON.parse(box.read(join(box.tmp, 'final.md'))).provider.teamwain.models.m; };
    assert.deepEqual(limit({ MODEL_CONTEXT: '65536' }), { limit: { context: 65536, output: 8192 } }); assert.deepEqual(limit({}), {});
  });
});

describe('the rehearsal itself', () => {
  test('it judges what a person gets', () => {
    const good = { agent: 'aider', mode: 'ok', ok: true, files: [FILE], final: REPORT, sees: true };
    assert.deepEqual(judge(good), []);
    assert.deepEqual(judge({ ...good, agent: 'codex-login', mode: 'steal', stole: false, kept: true }), []);
    for (const bad of [{ stole: true }, { kept: false }, { ok: false }, { files: [FILE, '.aider.chat.history.md'] }, { files: [] }, { final: `Aider v0\n${REPORT}` }, { sees: false }]) assert.equal(judge({ ...good, ...bad }).length, 1, JSON.stringify(bad));
    const no = { agent: 'gemini', mode: 'key', ok: false, files: [], final: '' };
    assert.deepEqual(judge({ ...no, reason: 'poskytovatel AI odmítl přihlášení.' }), []); assert.equal(judge({ ...no, reason: '' }).length, 1); assert.equal(judge({ ...no, reason: 'něco jiného' }).length, 1); assert.equal(judge({ ...no, files: ['a'], reason: 'odmítl přihlášení' }).length, 1);
  });
  test('the made-up Meta (T256): the one tool of Muse Code is asked for first, then comes the report; a refusal is the same as elsewhere', async (t) => {
    const ask = async (mode, input) => { const m = await startModel({ mode }); t.after(m.close); const r = await fetch(`http://127.0.0.1:${m.port}/v1/responses`, { method: 'POST', body: JSON.stringify({ model: 'x', input, tools: [{ type: 'namespace', name: 'muse' }] }) }); return { status: r.status, text: await r.text() }; };
    const events = (s) => s.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
    const first = events((await ask('ok', 'do it')).text), item = first.at(-1).response.output[0]; assert.deepEqual([item.namespace, item.name, first.map((e) => e.sequence_number).every((n, i) => n === i)], ['muse', 'bash', true]); assert.ok(JSON.parse(item.arguments).command.includes(FILE));
    assert.equal(events((await ask('ok', [{ type: 'function_call_output' }])).text).at(-1).response.output[0].content[0].text, REPORT);
    assert.match(events((await ask('steal', 'do it')).text).at(-1).response.output[0].arguments, /environ/); assert.equal((await ask('key', 'x')).status, 401); assert.equal((await ask('limit', 'x')).status, 429);
  });
  test('its programs are the ones the documentation names; the made-up model listens only on this machine and knows no other mode', async () => {
    const doc = readFileSync(new URL('../../../docs/adaptery.md', import.meta.url), 'utf8');
    for (const [name, { version }] of Object.entries(PROGRAMS)) assert.ok(doc.includes(version), `${name} ${version}`);
    assert.equal(wf.env.CODEX_VERSION, PROGRAMS.codex.version); await assert.rejects(startModel({ mode: 'other' }), /unknown mode/); assert.ok(MODES.includes('ok'));
  });
});
