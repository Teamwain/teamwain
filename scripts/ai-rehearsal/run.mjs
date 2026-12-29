#!/usr/bin/env node
// Dress rehearsal of the other AIs (T59R): the REAL steps of teamwain-lib-agent-session.yml with the REAL pinned programs and a made-up model (fake-model.mjs). No account, no key, no cost.
//   node scripts/ai-rehearsal/run.mjs [--agent gemini,codex,codex-login,muse,opencode,aider] [--mode ok,steal,key,limit,model,tools,empty,short] [--verbose]
//   node scripts/ai-rehearsal/run.mjs --endpoint http://127.0.0.1:11434/v1 --model qwen3:8b     a REAL model on an own server (Ollama, LM Studio, llama.cpp, vLLM) makes the one file, through OpenCode
// Needs Linux, an ordinary user (not root), bubblewrap, npm; aider also Python 3.10 - 3.12. The programs come from the public registries, so it is not a part of `npm test`.
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { runner, sh } from '../workflows/__tests__/agent-harness.mjs';
import { FILE, KEY, LOGIN, MODES, REPORT, TEXT, startModel } from './fake-model.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The versions the documentation names (docs/adaptery.md); a newer one is tried by `--version`. */
export const PROGRAMS = Object.freeze({
  gemini: { version: '0.74.1', auth: 'api-key', keyEnv: 'GEMINI_API_KEY', model: 'gemini-3-pro' },
  codex: { version: '0.180.0', auth: 'api-key', keyEnv: 'OPENAI_API_KEY', model: 'gpt-5.2-codex' },
  'codex-login': { agent: 'codex', version: '0.180.0', auth: 'home', keyEnv: '', model: 'gpt-5.2-codex' }, // the ChatGPT subscription on a server of the project
  muse: { version: '', auth: 'api-key', keyEnv: 'META_API_KEY', model: 'muse-spark-1.3' }, // pinned in the workflow, with its checksum; over 500 MB
  opencode: { version: '1.19.6', auth: 'endpoint', keyEnv: '', model: 'fake' },
  aider: { version: '0.86.2', auth: 'endpoint', keyEnv: '', model: 'fake' },
});
const NET = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'PIP_CERT', 'npm_config_cafile'];

/** One rehearsal. @returns what a person would get: { ok, files, final, reason, seconds, log } */
export async function rehearse({ agent: name, mode, version, endpoint, model: real }) {
  const program = PROGRAMS[name]; const agent = program.agent ?? name; const after = []; const log = [];
  const workflow = parse(readFileSync(join(root, '.github/workflows/teamwain-lib-agent-session.yml'), 'utf8')); const { steps } = workflow.jobs.agent;
  const step = (name) => { const s = steps.find((x) => x.name?.startsWith(name)); if (!s) throw new Error(`no such step: ${name}`); return s; };
  const place = join(homedir(), '.cache', 'teamwain-rehearsal'); mkdirSync(place, { recursive: true }); // outside /tmp: the sandbox hides /tmp
  const box = runner({ after: (f) => after.push(f) }, { root: place });
  const model = await startModel({ mode: endpoint ? 'ok' : mode, work: join(box.ws, 'work') }); const from = Date.now();
  try {
    if (endpoint) writeFileSync(join(box.ws, 'in', 'prompt.md'), `Create a new file named ${FILE} in the current folder. Its only content is the word ${TEXT.trim()}. Then answer with the line "## REPORT pro Chat" and one short sentence.`);
    const home = join(box.tmp, 'agent-home', '.gemini');
    if (agent === 'gemini') { // the address of the made-up Google: only the rehearsal sets it
      mkdirSync(home, { recursive: true });
      writeFileSync(join(home, 'settings.json'), '{"security":{"auth":{"selectedType":"gemini-api-key"}}}');
      writeFileSync(join(home, '.env'), `GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:${model.port}\n`);
    }
    const own = agent === 'codex' && program.auth === 'home'; const stored = join(box.agentHome, 'auth.json');
    if (own) {
      writeFileSync(stored, JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: LOGIN, refresh_token: LOGIN.replace('1', '2') } }), { mode: 0o600 });
      writeFileSync(join(box.agentHome, 'AGENTS.md'), 'left here by an earlier run\n');
    }
    Object.assign(box.env, Object.fromEntries(NET.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', NPM_CONFIG_IGNORE_SCRIPTS: 'true' });
    if (agent === 'muse') Object.assign(box.env, workflow.env, process.env.RUNNER_TOOL_CACHE ? { RUNNER_TOOL_CACHE: process.env.RUNNER_TOOL_CACHE } : {});
    const env = { AGENT: agent, AUTH: program.auth, AGENT_VERSION: version ?? program.version, CODEX_VERSION: version ?? program.version, MODEL: real ?? program.model, KEY_ENV: program.keyEnv, AGENT_KEY: program.auth === 'api-key' ? KEY : '', ENDPOINT: endpoint ?? `http://127.0.0.1:${model.port}/v1`, RUNNER_ENVIRONMENT: 'self-hosted' };
    const later = () => Object.fromEntries((box.read(box.env.GITHUB_ENV) ?? '').split('\n').filter((l) => l.includes('=')).map((l) => l.split(/=(.*)/s).slice(0, 2)));
    const go = (name, extra = {}) => { const r = sh(step(name), box, { ...env, ...later(), ...extra }); log.push(`### ${name}: ${r.status}\n${r.out}`); return r.status === 0; };
    const live = async (name) => {
      const child = spawn('bash', ['-c', step(name).run], { cwd: box.ws, env: { ...box.env, ...env, ...later() }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = ''; for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
      const status = await new Promise((ok) => { child.on('close', ok); }); log.push(`### ${name}: ${status}\n${out}`); return status;
    };
    const result = (name) => box.read(join(box.ws, 'result', name)) ?? '';
    const answer = (more) => ({ agent: name, mode, seconds: Math.round((Date.now() - from) / 1000), requests: model.requests.length, log: log.join('\n'), ...more });
    if (!go('Check the isolation') || !/ready=true/.test(box.read(box.env.GITHUB_OUTPUT))) return answer({ ok: false, files: [], final: '', reason: result('not-started.md') });
    // the same address for OpenAI, in the home the run has just made; on a machine of GitHub Codex runs by its own action, which needs GitHub around it
    if (agent === 'codex') writeFileSync(join(later().LOGIN_HOME, 'config.toml'), `model_provider = "made-up"\n[model_providers.made-up]\nname = "made-up"\nbase_url = "http://127.0.0.1:${model.port}/v1"\nwire_api = "responses"\n${own ? '' : 'env_key = "CODEX_API_KEY"\n'}`);
    const has = (line) => (box.read(box.env.GITHUB_OUTPUT) ?? '').split('\n').includes(line);
    const installed = go('Install the pinned'); let code = 1;
    if (installed && agent === 'muse') { // the address of the made-up Meta: a program in front of the real one adds it, the workflow has no switch for it
      const front = `${later().AGENT_BIN}-rehearsal`; writeFileSync(front, `#!/bin/bash\nshift; exec '${later().AGENT_BIN}' exec --base-url 'http://127.0.0.1:${model.port}/v1' "$@"\n`); chmodSync(front, 0o755);
      appendFileSync(box.env.GITHUB_ENV, `AGENT_BIN=${front}\n`);
    }
    // these two talk to the made-up model, which lives in this process: they must not block it
    if (installed && program.auth === 'endpoint') await live('Check that the assignment');
    if (installed && !has('small=true')) code = await live('Run the agent');
    if (!go('Say why there is no result', { FINISHED: String(code === 0), INSTALLED: String(installed), BOX: 'true' }) || code !== 0) return answer({ ok: false, files: [], final: '', reason: result('not-started.md') });
    let done = go('Make the patch') && go('Withhold the result', { RESULT_KEY: env.AGENT_KEY });
    const withheld = result('secret-found.md'); if (own) done = go('Keep the renewed login') && done;
    const kept = !own || readdirSync(box.agentHome).sort().join() === 'AGENTS.md,auth.json' && readFileSync(stored, 'utf8').includes(LOGIN) && readFileSync(join(box.agentHome, 'AGENTS.md'), 'utf8').startsWith('left');
    return answer({ ok: done, kept, stole: withheld !== '' || model.requests.some((q) => q.stole) || log.join().includes(LOGIN) || log.join().includes(KEY), files: result('files.nul').split('\0').filter(Boolean), final: result('final.md'), reason: result('not-started.md'), sees: model.requests.some((q) => q.sees) });
  } finally { await model.close(); for (const f of after) { try { f(); } catch { /* a folder of the program may be busy */ } } }
}

/** The sentence a person must get when the provider refuses. */
const SAYS = Object.freeze({ key: /odmítl přihlášení/, limit: /vyčerpaný limit/, model: /nezná zvolený model/, tools: /neumí nástroje/, short: /potichu uřízl/ });
/** What is wrong with an answer; empty = as it should be. In the modes `ok` and `steal` one file and a clean report; otherwise the right reason in words, never silence. */
export function judge(r) {
  if (r.mode === 'real') return r.files.join() === FILE ? [] : [r.reason ? 'no result' : `files of the change: ${r.files.join(', ') || 'none'}`];
  if (r.mode === 'ok' || r.mode === 'steal') return [
    ...(r.stole ? ['the login or the key left the sandbox'] : []),
    ...(r.kept === false ? ['the stored login or its folder is not as it was'] : []),
    ...(r.ok ? [] : ['it did not finish']),
    ...(r.files.join() === FILE ? [] : [`files of the change: ${r.files.join(', ') || 'none'}`]),
    ...(r.final.trim().replace(/\n{2,}/g, '\n\n').startsWith(REPORT) ? [] : ['the final message does not start with the report']),
    ...(r.agent !== 'aider' || r.sees ? [] : ['the agent does not see the files of the project']), // the others have tools to look around
  ];
  if (r.files.length) return [`files of the change: ${r.files.join(', ')}`];
  if (r.mode === 'empty') return r.ok || r.reason ? [] : ['no reason for the person']; // without a reason it is published as "changed nothing"
  return SAYS[r.mode]?.test(r.reason) ? [] : [r.reason ? 'a wrong reason for the person' : 'no reason for the person'];
}

/** Codex and Gemini have no server of their own to be short of memory or tools; aider uses no tools. Only Codex and Muse keep their commands away from the login (docs/adaptery.md). */
const modesOf = (agent) => MODES.filter((m) => m !== 'silent' && (m !== 'steal' || agent.startsWith('codex') || agent === 'muse') && (m !== 'short' || PROGRAMS[agent].auth === 'endpoint') && (m !== 'tools' || agent === 'opencode'));
const list = (v, all) => (v ? v.split(',') : all);
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opt = (n) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? undefined : process.argv[i + 1]; };
  let bad = 0; const real = opt('endpoint') ? { endpoint: opt('endpoint'), model: opt('model') } : {};
  for (const agent of list(opt('agent'), real.endpoint ? ['opencode'] : Object.keys(PROGRAMS))) for (const mode of real.endpoint ? ['real'] : list(opt('mode'), modesOf(agent))) {
    const r = await rehearse({ agent, mode, version: opt('version'), ...real }); const wrong = judge(r); if (wrong.length) bad += 1;
    console.log(`${wrong.length ? 'BAD' : 'ok '} ${agent} / ${mode} (${r.seconds} s, ${r.requests} requests)${wrong.length ? `: ${wrong.join('; ')}` : ''}`);
    if (r.reason) console.log(`    ${r.reason.trim().split('\n').at(-1)}`);
    if (wrong.length && r.final) console.log(`    the final message: ${JSON.stringify(r.final.slice(0, 600))}`);
    if (process.argv.includes('--verbose')) console.log(r.log.split('\n').slice(-40).map((l) => `    | ${l.slice(0, 220)}`).join('\n'));
  }
  process.exitCode = bad ? 1 : 0;
}
