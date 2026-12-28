// T45j (#1179): RUNS the bash of teamwain-lib-agent-session-google.yml: the login to Google Cloud with the real curl against a fake GitHub and a fake Google, the environment of the agent, the search of the result.
// Every value that looks like a login is made at run time. Nothing here talks to Google: the run was never tried with a real Google Cloud.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { parse } from 'yaml';
import { GOOGLE_CLOUD_FIELDS } from '#adapters/sessions-agent-cli/lib/google-cloud.mjs';
import { SOURCES, googleSession, render } from '../agent-google.mjs';
import { runner, sh } from './agent-harness.mjs';
import { REPO, read } from './wf-helpers.mjs';

const [LIB, CALLER] = Object.keys(SOURCES);
const readRepo = (p) => read(join(REPO, p));
const text = readRepo(LIB); const doc = parse(text); const common = parse(readRepo(SOURCES[LIB]));
const stepOf = (name, d = doc) => d.jobs.agent.steps.find((s) => s.name?.startsWith(name));
const PROVIDER = 'projects/123456789012/locations/global/workloadIdentityPools/github-pool/providers/github-acme';
const ACCOUNT = 'teamwain-ai@acme-ai-prod.iam.gserviceaccount.com';
const word = (n = 40) => randomBytes(n).toString('base64url');
const access = () => ['ya', '29.d.'].join('') + word(80);

describe('the workflow made of the common one', () => {
  test('both files are what the generator writes, and it stops when the source changes under it', () => {
    for (const [path, want] of Object.entries(render(readRepo))) assert.equal(readRepo(path), want, 'run: node scripts/workflows/agent-google.mjs --write');
    const source = readRepo(SOURCES[LIB]);
    assert.throws(() => googleSession(source.replace('      # T59R: a session that ends without a result', '      # a session')), /agent-google:/);
    assert.throws(() => googleSession(source.replace('  publish:\n', '  publish:\n    # ${{ inputs.auth }}\n')), /a part of the common workflow stayed/);
  });
  test('only the job of the agent may prove who the run is, only one step does it, and no secret is read', () => {
    const rights = (d) => Object.fromEntries(Object.entries(d.jobs).map(([k, j]) => [k, j.permissions]));
    const { agent, ...others } = rights(doc); const { agent: was, ...same } = rights(common);
    assert.deepEqual([agent, was, others], [{ contents: 'read', 'id-token': 'write' }, { contents: 'read' }, same]);
    assert.deepEqual(doc.jobs.agent.steps.filter((s) => /ID_TOKEN/.test(JSON.stringify(s))).map((s) => s.name), ['Log in to Google Cloud (no stored key)']);
    for (const p of [LIB, CALLER]) assert.doesNotMatch(readRepo(p), /\$\{\{[^}]*\bsecrets\b/, p);
    assert.doesNotMatch(readRepo(SOURCES[CALLER]), /id-token/, 'a project with another login never gets the right');
    assert.deepEqual(parse(readRepo(CALLER)).jobs.session.permissions, { 'id-token': 'write', contents: 'write', 'pull-requests': 'write', issues: 'write' });
  });
  test('`prepare` takes and refuses the same values as the settings', () => {
    const run = doc.jobs.prepare.steps.find((s) => s.name?.startsWith('Validate')).run;
    const lines = run.split('\n').filter((l) => /^\s*\[\[ .*"\$(?:PROJECT|LOCATION|PROVIDER|SERVICE_ACCOUNT)"/.test(l)); assert.equal(lines.length, 4);
    const good = { PROJECT: 'acme-ai-prod', LOCATION: 'eu', PROVIDER, SERVICE_ACCOUNT: ACCOUNT };
    const values = { PROJECT: ['Acme', 'short', 'acme-prod-', '1abcdef', 'acme prod', 'a\nb'], LOCATION: ['us', 'global', 'europe-west4', 'northamerica-northeast1', 'EU', 'europe', 'eu;id', 'eu\n'], PROVIDER: [PROVIDER.replace('global', 'eu'), PROVIDER.replace('github-pool', 'gcp-pool'), PROVIDER.replace('github-acme', 'gcp-acme'), `${PROVIDER}/x`, `https://iam.googleapis.com/${PROVIDER}`, '$(id)'], SERVICE_ACCOUNT: ['', 'someone@example.com', `${ACCOUNT}.example.com`] };
    const names = { PROJECT: 'project', LOCATION: 'location', PROVIDER: 'provider', SERVICE_ACCOUNT: 'serviceAccount' };
    const box = { ws: REPO, env: { PATH: process.env.PATH } };
    for (const [k, list] of Object.entries(values)) for (const v of [good[k], ...list]) {
      const field = GOOGLE_CLOUD_FIELDS[names[k]]; const want = v === '' ? !field.required : field.re.test(v);
      assert.equal(sh({ run: `set -eu; fail() { exit 1; }\n${lines.join('\n')}` }, box, { ...good, [k]: v }).status === 0, want, `${k}=${JSON.stringify(v)}`);
    }
  });
});

describe('the login, before the agent is started', () => {
  const LOGIN = stepOf('Log in'); const HOSTS = { 'https://sts.googleapis.com': 'sts', 'https://iamcredentials.googleapis.com': 'iam' };
  let server; let base; let seen; let answer;
  before(async () => {
    server = createServer((q, r) => { let body = ''; q.on('data', (c) => { body += c; }); q.on('end', () => { seen.push({ url: q.url, auth: q.headers.authorization, body }); const [code, o] = answer(q.url.split('/')[1]); r.statusCode = code; r.end(JSON.stringify(o)); }); });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());
  /** The real curl, only the addresses of Google lead to the server above; its arguments are written down. */
  async function login(t, { account = '', replies = {}, right = true } = {}) {
    const [proof, bearer, first, second] = [['ey', 'J'].join('') + word(), word(), access(), access()];
    const ok = { gh: [200, { value: proof }], sts: [200, { access_token: first }], iam: [200, { accessToken: second }], ...replies };
    seen = []; answer = (who) => ok[who];
    const swap = Object.entries(HOSTS).map(([from, to]) => `a=\${a/${from.replaceAll('/', '\\/')}/${base.replaceAll('/', '\\/')}\\/${to}}`).join('; ');
    const box = runner(t, { bin: { curl: `printf '%s\\n' "$@" >> "$ARGV_LOG"; args=(); for a in "$@"; do ${swap}; args+=("$a"); done; PATH=\${PATH#*:} exec curl "\${args[@]}"` } });
    mkdirSync(join(box.ws, 'result'));
    const env = { ...box.env, PROVIDER, SERVICE_ACCOUNT: account, ARGV_LOG: join(box.base, 'argv'), no_proxy: '127.0.0.1', ...(right ? { ACTIONS_ID_TOKEN_REQUEST_URL: `${base}/gh/token?api-version=2.0`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: bearer } : {}) };
    const out = await new Promise((done) => { const p = spawn('bash', ['-c', LOGIN.run], { cwd: box.ws, env }); let o = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { o += c; }); p.on('close', (status) => done({ status, o })); });
    assert.equal(out.status, 0, out.o);
    const folder = join(box.tmp, 'agent-home', 'google');
    return { box, out: out.o, proof, bearer, first, second, folder, ready: /ready=true/.test(box.read(box.env.GITHUB_OUTPUT)), why: box.read(join(box.ws, 'result', 'not-started.md')), argv: box.read(env.ARGV_LOG) ?? '' };
  }
  const nowhere = (r) => { for (const v of [r.proof, r.bearer, r.first, r.second]) { assert.ok(!r.argv.includes(v), 'argv'); assert.ok(!(r.why ?? '').includes(v)); assert.ok(!r.out.replace(`::add-mask::${r.proof}`, '').includes(v), r.out); } };

  test('the agent gets one proof for one trust; the trial leaves no access behind', async (t) => {
    const r = await login(t);
    assert.deepEqual([r.ready, r.why], [true, null], r.out); nowhere(r);
    assert.deepEqual(seen.map((s) => s.url.split('?')[0]), ['/gh/token', '/sts/v1/token']);
    assert.equal(new URL(seen[0].url, base).searchParams.get('audience'), `https://iam.googleapis.com/${PROVIDER}`);
    assert.equal(seen[0].auth, `Bearer ${r.bearer}`);
    assert.deepEqual([JSON.parse(seen[1].body).subjectToken, JSON.parse(seen[1].body).audience, seen[1].auth], [r.proof, `//iam.googleapis.com/${PROVIDER}`, undefined]);
    assert.deepEqual(JSON.parse(readFileSync(join(r.folder, 'credentials.json'), 'utf8')), { type: 'external_account', audience: `//iam.googleapis.com/${PROVIDER}`, subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', token_url: 'https://sts.googleapis.com/v1/token', credential_source: { file: join(r.folder, 'proof'), format: { type: 'text' } } });
    assert.equal(readFileSync(join(r.folder, 'proof'), 'utf8'), r.proof);
    for (const n of ['proof', 'credentials.json']) assert.equal(statSync(join(r.folder, n)).mode & 0o777, 0o600, n);
    for (const n of ['ask', 'answer']) assert.ok(!existsSync(join(r.box.tmp, 'google', n)), n);
    assert.ok(r.out.includes(`::add-mask::${r.proof}`), 'the Gemini CLI prints the proof into the log when Google refuses it');
  });
  test('with a service account it is tried too, with the access that was just given', async (t) => {
    const r = await login(t, { account: ACCOUNT });
    assert.equal(r.ready, true, r.out); nowhere(r);
    const url = `/v1/projects/-/serviceAccounts/${ACCOUNT}:generateAccessToken`;
    assert.deepEqual([seen[2].url, seen[2].auth, JSON.parse(seen[2].body).lifetime], [`/iam${url}`, `Bearer ${r.first}`, '300s']);
    assert.equal(JSON.parse(readFileSync(join(r.folder, 'credentials.json'), 'utf8')).service_account_impersonation_url, `https://iamcredentials.googleapis.com${url}`);
  });
  const NO = {
    'the run may not prove who it is': [{ right: false }, /`id-token: write`.*`teamwain sync`/, 0],
    'GitHub gives no proof': [{ replies: { gh: [403, { message: 'no' }] } }, /GitHub nevydal potvrzení/, 1],
    'GitHub gives an empty proof': [{ replies: { gh: [200, { value: '' }] } }, /GitHub nevydal potvrzení/, 1],
    'Google does not know the project': [{ replies: { sts: [400, { error: 'invalid_grant $(id) `id`\n::x', error_description: 'SAID-BACK' }] } }, /Google Cloud nepoznal tento projekt \(odpověď 400 invalid_grantididx\)/, 2],
    'Google answers without an access': [{ replies: { sts: [200, { token_type: 'Bearer' }] } }, /Google Cloud odpověděl, ale přístup nedal/, 2],
    'the service account gives no access': [{ account: ACCOUNT, replies: { iam: [200, { accessToken: '' }] } }, /přístup přes servisní účet nedal/, 3],
    'Google has an outage': [{ replies: { sts: [503, {}] } }, /Google Cloud teď neodpovídá \(odpověď 503\)/, 2],
    'the service account is refused': [{ account: ACCOUNT, replies: { iam: [403, { error: { status: 'PERMISSION_DENIED', message: 'SAID-BACK' } }] } }, /servisní účet z nastavení \(odpověď 403 PERMISSION_DENIED\)/, 3],
  };
  for (const [name, [opts, why, calls]] of Object.entries(NO)) test(`${name}: one sentence, the agent does not start`, async (t) => {
    const r = await login(t, opts);
    assert.equal(r.ready, false); assert.match(r.box.read(r.box.env.GITHUB_OUTPUT), /ready=false/); assert.match(r.why, /^## REPORT pro Chat\n\n.*\*\*nezačala\*\*/); assert.match(r.why, why); assert.match(r.why, /Nic se nezměnilo\.\n$/);
    assert.ok(!`${r.out}${r.why}`.includes('SAID-BACK'), 'the answer of Google is not repeated'); assert.equal(seen.length, calls); nowhere(r);
    assert.ok(!existsSync(join(r.folder, 'credentials.json')));
  });
  test('nothing that follows runs without the login; both copies of it are removed always', (t) => {
    assert.equal(stepOf('Log in to Google').if, "${{ steps.install.outcome == 'success' }}"); assert.equal(stepOf('Run the agent').if, "${{ steps.login.outputs.ready == 'true' }}");
    assert.equal(stepOf('Say why').if, "${{ steps.install.outcome == 'failure' || steps.login.outputs.ready == 'true' }}", 'a refused login has said its reason already');
    for (const n of ['Make the patch', 'Withhold the result']) assert.equal(stepOf(n).if, "${{ steps.outcome.outputs.ready == 'true' }}", n);
    const box = runner(t); for (const d of ['google', 'agent-home/google', 'agent-home/copy']) { mkdirSync(join(box.tmp, d), { recursive: true }); writeFileSync(join(box.tmp, d, 'proof'), 'x'); }
    const step = stepOf('Remove the copy'); assert.equal(step.if, '${{ always() }}'); assert.equal(sh(step, box).status, 0);
    for (const d of ['google', 'agent-home']) assert.ok(!existsSync(join(box.tmp, d)), d);
  });
  test('a read-only folder left by the agent (Go makes them) does not stop the removal: after it the result is uploaded, before it the next run starts', (t) => {
    const line = stepOf('Check the isolation').run.split('\n').find((l) => l.includes('ah="$tmp/agent-home"'));
    for (const [name, run, left] of [['after', stepOf('Remove the copy').run, false], ['before', `tmp="$RUNNER_TEMP"\n${line}`, true]]) {
      const box = runner(t), home = join(box.tmp, 'agent-home'), folder = join(home, 'go', 'pkg', 'mod');
      mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, 'login'), 'x'); chmodSync(folder, 0o555); chmodSync(join(home, 'go'), 0o555);
      const root = process.getuid() === 0, user = root ? { uid: 65534, gid: 65534 } : {}; // root would not notice
      if (root) execFileSync('chown', ['-R', '65534:65534', box.base]);
      const r = spawnSync('bash', ['-c', `set -euo pipefail\n${run}`], { cwd: box.tmp, env: box.env, encoding: 'utf8', ...user });
      assert.deepEqual([r.status, r.stderr, existsSync(home), existsSync(join(home, 'go'))], [0, '', left, false], name);
    }
  });
});

describe('the agent and its result', () => {
  const ENV = 'env | cut -d= -f1 | grep -v "^_$" | sort';
  const start = (t, d, env) => {
    const box = runner(t, { bin: { bwrap: 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"', gemini: ENV } });
    writeFileSync(join(box.tmp, 'sandbox.nul'), '--x\0');
    const r = sh(stepOf('Run the agent', d), box, { AGENT_BIN: join(box.base, 'bin', 'gemini'), MODEL: 'm', GITHUB_TOKEN: 'x', ACTIONS_ID_TOKEN_REQUEST_URL: 'x', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'x', ...env }); assert.equal(r.status, 0, r.out);
    return box.read(join(box.tmp, 'final.md')).trim().split('\n').filter((n) => !['PWD', 'SHLVL', 'OLDPWD'].includes(n));
  };
  test('it sees the settings of Google and nothing of GitHub: it cannot ask for one more proof', (t) => {
    assert.deepEqual(start(t, doc, { PROJECT: 'acme-ai-prod', LOCATION: 'eu' }), ['CI', 'GEMINI_CLI_TRUST_WORKSPACE', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_GENAI_USE_VERTEXAI', 'HOME', 'LANG', 'PATH', 'TERM']);
  });
  test('it runs only inside the sandbox that was tried before, with the prompt and the model of the task; its login lies there', (t) => {
    const box = runner(t, { bin: { bwrap: 'printf "%s\\n" "$@" >&2; [ -f "$GOOGLE_APPLICATION_CREDENTIALS" ] && echo "with a login"', gemini: 'echo OUTSIDE' } });
    writeFileSync(join(box.tmp, 'sandbox.nul'), '--unshare-user\0--ro-bind\0/\0/\0'); mkdirSync(join(box.tmp, 'agent-home', 'google'), { recursive: true }); writeFileSync(join(box.tmp, 'agent-home', 'google', 'credentials.json'), '{}');
    const bin = join(box.base, 'bin', 'gemini'); const r = sh(stepOf('Run the agent'), box, { AGENT_BIN: bin, MODEL: 'm-1', PROJECT: 'acme-ai-prod', LOCATION: 'eu' }); assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.out.trim().split('\n'), ['--unshare-user', '--ro-bind', '/', '/', '--', bin, '--model', 'm-1', '--approval-mode=yolo', '--prompt', 'do it']);
    assert.equal(box.read(join(box.tmp, 'final.md')), 'with a login\n');
    writeFileSync(join(box.tmp, 'sandbox.nul'), ''); assert.notEqual(sh(stepOf('Run the agent'), box, { AGENT_BIN: bin, MODEL: 'm', PROJECT: 'p', LOCATION: 'eu' }).status, 0, 'no sandbox = no agent');
  });
  test('the common workflow: Gemini is told to trust the folder, or its CLI ends at once; the others are not', (t) => {
    const key = { AUTH: 'api-key', KEY_ENV: 'SOME_API_KEY', AGENT_KEY: 'k', LOGIN_HOME: '/srv/agent-home' };
    assert.deepEqual(start(t, common, { ...key, AGENT: 'gemini' }), ['CI', 'GEMINI_CLI_TRUST_WORKSPACE', 'HOME', 'LANG', 'PATH', 'SOME_API_KEY', 'TERM']);
    assert.deepEqual(start(t, common, { ...key, AGENT: 'aider' }), ['CI', 'HOME', 'LANG', 'PATH', 'SOME_API_KEY', 'TERM']);
  });
  test('a result with the proof or with an access of Google never leaves the machine; a clean one does', (t) => {
    const proof = ['ey', 'J'].join('') + word(120); const token = access();
    for (const [body, final, found] of [[`x ${proof}\n`, 'ok', 'changes.patch'], [`${Buffer.from(proof).toString('base64')}\n`, 'ok', 'changes.patch'], [`t = "${token}"\n`, 'ok', 'changes.patch'], ['x\n', `used ${token}`, 'final.md'], ['x\n', 'done', null]]) {
      const box = runner(t); mkdirSync(join(box.tmp, 'google')); writeFileSync(join(box.tmp, 'google', 'proof'), proof);
      writeFileSync(join(box.ws, 'work', 'b.txt'), body); writeFileSync(join(box.tmp, 'final.md'), final);
      for (const n of ['Make the patch', 'Withhold the result']) { const r = sh(stepOf(n), box); assert.equal(r.status, 0, r.out); assert.ok(!r.out.includes(proof) && !r.out.includes(token)); }
      const said = box.read(join(box.ws, 'result', 'secret-found.md')); const patch = box.read(join(box.ws, 'result', 'changes.patch'));
      if (found === null) { assert.equal(said, null); assert.match(patch, /b\.txt/); continue; }
      assert.equal(patch, null); assert.match(said, new RegExp(`přihlášení do Google Cloudu \\(soubory: \`${found}\``)); assert.ok(!said.includes(proof) && !said.includes(token));
    }
  });
});
