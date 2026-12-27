// T29 (#469): teamwain-codex-login.yml (device login of Codex, auth.json -> the environment secret CODEX_AUTH_JSON) and its caller template. Text based like the other workflow tests.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TEMPLATE_DIR, WF_DIR, jobsOf, read, runBlocks, stripComments, usesOf } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-codex-login.yml'));
const tpl = read(join(TEMPLATE_DIR, 'codex-login.yml'));
const session = read(join(TEMPLATE_DIR, 'codex-session.yml'));
const code = stripComments(wf);
const login = jobsOf(wf).login;

/** rules as a function of the text: a mutation (a protection off) must be caught */
const rules = (text) => {
  const c = stripComments(text);
  const bad = [];
  const guard = /\n {4}if: (.+)\n/.exec(`\n${jobsOf(text).login ?? ''}`)?.[1] ?? '';
  for (const part of ["github.event_name == 'workflow_dispatch'", "github.ref == format('refs/heads/{0}', inputs.default-branch)", 'github.repository == inputs.repo', 'github.event.repository.fork == false', 'github.event.repository.private == true', 'github.run_attempt == 1']) if (!guard.includes(part)) bad.push(`guard: ${part}`);
  if (!/^permissions: \{\}$/m.test(c) || !/\n {4}permissions: \{\}\n/.test(c)) bad.push('no GITHUB_TOKEN permissions at all');
  if (!/cli_auth_credentials_store = "file"/.test(c)) bad.push('file-backed credentials');
  if (!/codex login --device-auth/.test(c)) bad.push('device login');
  if (!c.includes('.auth_mode == "chatgpt" and ((.tokens.refresh_token // "") != "")')) bad.push('only a ChatGPT login with a refresh token is stored');
  if (!/::add-mask::/.test(c)) bad.push('masking');
  if (!/gh secret set CODEX_AUTH_JSON --repo "\$GITHUB_REPOSITORY" --env "\$CODEX_ENVIRONMENT" < "\$f" > \/dev\/null/.test(c)) bad.push('secret set from the file, output discarded');
  if (!/CODEX_SECRETS_TOKEN is missing[\s\S]*stopping before it starts/.test(c)) bad.push('refuses BEFORE the login when the token that writes secrets is missing');
  if (!/npm install --global --ignore-scripts "@openai\/codex@\$CODEX_VERSION"/.test(c) || !/\^\[0-9\]\{1,3\}\\\.\[0-9\]\{1,3\}\\\.\[0-9\]\{1,3\}\$/.test(c)) bad.push('exact version, no install scripts');
  if (!/if: \$\{\{ always\(\) \}\}\n {8}run: rm -rf "\$RUNNER_TEMP\/codex-login-home"/.test(c)) bad.push('removed from the runner');
  if (/upload-artifact|actions\/cache/.test(c)) bad.push('no artifact / cache');
  if (/\$\{\{ *(inputs|github\.event)\./.test(runBlocks(text).map((r) => String(r.text ?? r)).join('\n'))) bad.push('inputs only through env');
  if (!/GITHUB_STEP_SUMMARY/.test(c) || !/::notice title=Codex login::/.test(c)) bad.push('the link and the code reach the summary and a notice (the wizard reads it)');
  return bad;
};

describe('teamwain-lib-codex-login.yml', () => {
  test('workflow_call only; one job; hosted runner; environment of the secrets; every action (none here) pinned', () => {
    assert.match(code, /^on:\n {2}workflow_call:/m);
    assert.doesNotMatch(code, /\n {2}(push|pull_request|pull_request_target|schedule|workflow_dispatch):|secrets:\s*inherit|id-token|write-all/);
    assert.deepEqual(Object.keys(jobsOf(wf)), ['login']);
    assert.match(login, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-hosted\) \}\}/);
    assert.match(login, /environment: \$\{\{ inputs\.codex-environment \}\}/);
    for (const u of usesOf(wf)) assert.match(u, /@[0-9a-f]{40}$/, u);
  });
  test('the real workflow satisfies every rule', () => assert.deepEqual(rules(wf), []));
  test('mutation: every protection switched off is caught', () => {
    const mutants = {
      'public repository allowed': (t) => t.replace(' && github.event.repository.private == true', ''),
      'token that writes secrets not checked first': (t) => t.replace('stopping before it starts', 'x'),
      'no validation of the login': (t) => t.replace('.auth_mode == "chatgpt" and ((.tokens.refresh_token // "") != "")', 'true'),
      'secret printed': (t) => t.replace('< "$f" > /dev/null', '< "$f"'),
      'no masking': (t) => t.replace('::add-mask::', '::debug::'),
      'keyring credentials': (t) => t.replace('cli_auth_credentials_store = "file"', 'cli_auth_credentials_store = "auto"'),
      'floating version, scripts on': (t) => t.replace('--ignore-scripts "@openai/codex@$CODEX_VERSION"', '"@openai/codex"'),
      'login left on the runner': (t) => t.replace('rm -rf "$RUNNER_TEMP/codex-login-home"', 'true'),
      'an artifact': (t) => t.replace('      - name: Remove the login from the runner', '      - uses: actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f\n        with: { path: x }\n      - name: Remove the login from the runner'),
      'token for GITHUB_TOKEN': (t) => t.replace('    permissions: {}\n    steps:', '    permissions:\n      contents: write\n    steps:'),
    };
    for (const [name, mutate] of Object.entries(mutants)) {
      const m = mutate(wf);
      assert.notEqual(m, wf, `${name}: the mutation changed nothing`);
      assert.notDeepEqual(rules(m), [], name);
    }
  });
  test('inputs reach a shell only through env; the secret that writes secrets is read by the two steps that need it and nothing else', () => {
    for (const r of runBlocks(login)) assert.doesNotMatch(String(r.text ?? r), /\$\{\{/);
    assert.equal([...code.matchAll(/secrets\.CODEX_SECRETS_TOKEN/g)].length, 2);
    assert.doesNotMatch(code, /secrets\.(?!CODEX_SECRETS_TOKEN)|github\.token|GITHUB_TOKEN/);
  });
});

describe('the link and the code are shown while the login still waits', () => {
  test('the summary is written by a step that ends before the waiting step (a run summary is rendered only when its step ends); the login runs detached in the background', () => {
    const i = wf.indexOf('name: Start the device login'); const j = wf.indexOf('name: Wait until the login is completed');
    assert.ok(i > 0 && j > i);
    const start = wf.slice(i, j);
    assert.match(start, /GITHUB_STEP_SUMMARY/); assert.match(start, /setsid nohup codex login --device-auth/); assert.doesNotMatch(start, /deadline|wait "\$pid"/);
  });
});

describe('caller template codex-login.yml', () => {
  const c = stripComments(tpl);
  test('workflow_dispatch only with the version input, `permissions: {}`, concurrency group `codex-auth` SHARED with codex-session.yml, never cancelling', () => {
    assert.match(c, /^on:\n {2}workflow_dispatch:/m);
    assert.doesNotMatch(c, /\n {2}(push|pull_request|pull_request_target|schedule):|secrets:/);
    assert.match(c, /^permissions: \{\}$/m);
    assert.match(c, /concurrency:\n {2}group: codex-auth\n {2}cancel-in-progress: false/);
    assert.match(stripComments(session), /'codex-auth'/);
  });
  test('calls the reusable workflow with every required input; version comes from the dispatch input (no version is built in)', () => {
    assert.match(c, /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-lib-codex-login\.yml@__TEAMWAIN_REF__/);
    for (const k of ['repo', 'default-branch', 'codex-environment', 'codex-version']) assert.match(c, new RegExp(`^ {6}${k}: `, 'm'));
    assert.match(c, /codex-version: \$\{\{ inputs\.codex-version \}\}/);
    assert.doesNotMatch(c, /@openai\/codex@/);
  });
});
