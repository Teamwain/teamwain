// T3a: structure of the reusable workflow teamwain-codex-session.yml and its caller template (text based, no YAML parser, like the other workflow tests).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TEMPLATE_DIR, WF_DIR, effectivePermissions, jobsOf, permissionsAt, read, runBlocks, stripComments, usesOf } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-codex-session.yml'));
const tpl = read(join(TEMPLATE_DIR, 'codex-session.yml'));
const code = stripComments(wf);
const jobs = jobsOf(wf);
const CODEX_ACTION = 'openai/codex-action@7c536bb5d85a1862fb9196883f1e73ac7f857114';

describe('shape', () => {
  test('workflow_call only, `permissions: {}` at the top, no own trigger / concurrency / run-name / inherit / id-token / write-all', () => {
    assert.match(code, /^on:\n {2}workflow_call:/m);
    assert.doesNotMatch(code, /\n {2}(push|pull_request|pull_request_target|schedule|workflow_dispatch):/);
    assert.match(code, /^permissions: \{\}$/m);
    assert.doesNotMatch(code, /^concurrency:|^run-name:|secrets:\s*inherit|id-token|write-all|read-all/m);
  });
  test('jobs are prepare, claim, codex, publish; on a server of the project ONE job instead of them (T59S)', () => {
    assert.deepEqual(Object.keys(jobs), ['own-server', 'prepare', 'claim', 'codex', 'publish']);
    const ifOf = (id) => /\n {4}if: \$\{\{ (.+) \}\}\n/.exec(`\n${jobs[id]}`)[1]; const own = "contains(inputs.runs-on, 'self-hosted')";
    assert.equal(ifOf('own-server').replace(` && ${own}`, ''), ifOf('prepare').replace(` && !${own}`, ''), 'the same guard'); assert.ok(ifOf('own-server').endsWith(` && ${own}`) && ifOf('prepare').endsWith(` && !${own}`));
    // the common workflow: the same commit, only inputs it knows, all it needs, no secret passed on
    const other = read(join(WF_DIR, 'teamwain-lib-agent-session.yml')); const job = jobs['own-server']; assert.match(job, /uses: \.\/\.github\/workflows\/teamwain-lib-agent-session\.yml\n/); assert.doesNotMatch(job, /secrets/);
    const known = [...other.matchAll(/^ {6}([a-z-]+): \{ .*?required: (true|false)/gm)].map((m) => [m[1], m[2] === 'true']); const given = [...job.slice(job.indexOf('with:')).matchAll(/^ {6}([a-z-]+): /gm)].map((m) => m[1]);
    for (const k of given) assert.ok(known.some(([n]) => n === k), k); for (const [k, needed] of known) if (needed) assert.ok(given.includes(k), k);
    assert.match(job, /agent: codex\n {6}auth: \$\{\{ inputs\.auth == 'chatgpt' && 'home' \|\| 'api-key' \}\}/);
    assert.match(job, /\n {6}agent-home: \$\{\{ inputs\.auth == 'chatgpt' && inputs\.codex-home \|\| '' \}\}\n {6}agent-key-env: \$\{\{ inputs\.auth == 'chatgpt' && '' \|\| 'OPENAI_API_KEY' \}\}\n/);
    assert.match(other, /process\.env\.AGENT === "codex" && c\.adapters\?\.sessions === "codex" \? "sessions-codex" : "sessions-agent-cli"/);
  });
  test('prepare carries the guard: dispatch, default branch, repository, first attempt, a non-empty environment (an empty one = refused); the others depend on it', () => {
    const g = /\n {4}if: (.+)\n/.exec(jobs.prepare ? `\n${jobs.prepare}` : '')[1];
    for (const part of ["github.event_name == 'workflow_dispatch'", "github.ref == format('refs/heads/{0}', inputs.default-branch)", 'github.repository == inputs.repo', 'github.run_attempt == 1', "inputs.codex-environment != ''"]) assert.ok(g.includes(part), part);
    assert.match(jobs.claim, /needs: prepare/); assert.match(jobs.codex, /needs: \[prepare, claim\]/); assert.match(jobs.publish, /needs: \[prepare, claim, codex\]/);
  });
});

describe('permissions job by job', () => {
  const eff = effectivePermissions(wf);
  test('prepare: contents read + issues read; claim: issues write only; codex: contents read only; publish: contents + pull-requests + issues write', () => {
    assert.deepEqual(eff.prepare, { contents: 'read', issues: 'read', 'pull-requests': 'read' }); // T257: a repair reads its pull request
    assert.deepEqual(eff.claim, { issues: 'write' });
    assert.deepEqual(eff.codex, { contents: 'read' });
    assert.deepEqual(eff.publish, { contents: 'write', 'pull-requests': 'write', issues: 'write' });
  });
  test('the caller job grants exactly the union (a called workflow may not ask for more)', () => assert.deepEqual(permissionsAt(tpl.split('\n').map((l) => l).join('\n'), 4), { contents: 'write', 'pull-requests': 'write', issues: 'write' }));
});

describe('the Codex job holds no GitHub token and no write', () => {
  const c = jobs.codex;
  test('no github.token / GH_TOKEN / secrets.GITHUB_TOKEN anywhere in the job; checkout keeps no credentials', () => {
    // T29: the hosted store adds exactly two secrets to this job, each read by ONE named step (see the next describe); GH_TOKEN exists only in the write-back step
    const noStore = stripComments(c).replace(/ {6}- name: Restore the ChatGPT login from the secret\n[\s\S]*?(?=\n {6}- name: Codex \(ChatGPT subscription\))/, '').replace(/ {6}- name: Write the renewed ChatGPT login back to the secret\n[\s\S]*?(?=\n {6}- name: Remove the ChatGPT login)/, '');
    assert.doesNotMatch(noStore, /github\.token|GH_TOKEN|GITHUB_TOKEN|secrets\.(?!OPENAI_API_KEY)/);
    assert.doesNotMatch(stripComments(c), /github\.token|GITHUB_TOKEN/);
    for (const m of stripComments(c).matchAll(/uses: actions\/checkout@[0-9a-f]{40}\n((?: {10}.+\n)+)/g)) assert.match(m[1], /persist-credentials: false/);
  });
  test('Codex steps: action pinned to the v1.15 commit, permission-profile `:workspace`, safety-strategy drop-sudo only, never unsafe / read-only', () => {
    const uses = usesOf(c).filter((u) => u.startsWith('openai/'));
    assert.deepEqual(uses, [CODEX_ACTION, CODEX_ACTION]);
    const strategies = [...stripComments(c).matchAll(/safety-strategy:\s*(\S+)/g)].map((m) => m[1]);
    assert.equal(strategies.length, 2);
    for (const s of strategies) assert.ok(['drop-sudo', 'unprivileged-user'].includes(s), s);
    assert.doesNotMatch(c, /\bunsafe\b|read-only/);
    assert.equal([...stripComments(c).matchAll(/permission-profile:\s*(\S+)/g)].filter((m) => m[1] === "':workspace'").length, 2);
  });
  test('the OpenAI key is read only by the api-key step (an environment secret), only there', () => {
    assert.equal([...stripComments(wf).matchAll(/secrets\.OPENAI_API_KEY/g)].length, 2); // the Codex step and the key check of the result (T24e)
    assert.match(c, /name: Codex \(OpenAI API key\)\n {8}id: codex_key\n {8}continue-on-error: true\n {8}if: \$\{\{ inputs\.auth == 'api-key' \}\}/);
    assert.match(c, /environment: \$\{\{ inputs\.codex-environment \}\}/);
  });
  test('.git is moved out of the workspace before Codex runs and the patch is made from it with hooks / fsmonitor / ext-diff / textconv off', () => {
    const i = c.indexOf('mv work/.git'); const j = c.indexOf('openai/codex-action'); const k = c.indexOf('Make the patch');
    assert.ok(i > 0 && i < j && j < k);
    assert.match(c, /GIT_DIR="\$RUNNER_TEMP\/gitdir"/);
    for (const flag of ['core.hooksPath=/dev/null', 'core.fsmonitor=false', '--no-ext-diff', '--no-textconv']) assert.ok(c.includes(flag), flag);
  });
  test('ChatGPT auth: a hosted runner needs an EMPTY home and a private repository (T29); the home on an own server is checked by the common workflow', () => {
    assert.match(jobs.prepare, /codex-home must be empty/);
    assert.match(jobs.prepare, /only for a private repository/);
  });
});

describe('inputs never reach a shell', () => {
  test('no `${{ inputs.* }}` / event data inside any run block (only through env)', () => {
    for (const [id, block] of Object.entries(jobs)) for (const r of runBlocks(block)) assert.doesNotMatch(String(r.text ?? r), /\$\{\{/, id);
  });
  test('inputs are validated: issue number, role, tier, kod (32 hex or empty), runs-on, auth', () => {
    for (const re of ['^[1-9][0-9]{0,9}$', '^[a-z][a-z0-9-]{0,30}$', 'small|medium|large', '^[0-9a-f]{32}$', 'chatgpt)', 'api-key)']) assert.ok(jobs.prepare.includes(re), re);
  });
  test('model comes from the config of the DEFAULT branch checkout; a tier without a model is refused (no model name in teamwain)', () => {
    assert.match(jobs.prepare, /models\?\.\[process\.env\.TIER\]/);
    assert.match(jobs.prepare, /is not set in teamwain\.config\.json of the default branch/);
    assert.doesNotMatch(code, /gpt-|\bo[0-9]-|codex-mini/i);
  });
});

describe('publish: data in, protected paths out, never merges', () => {
  const p = jobs.publish;
  test('refuses workflows, teamwain control files (config + files.*), links and submodules; resets and comments on refusal', () => {
    for (const part of ['.github/*', 'teamwain.config.json', 'Object.values(c.files', '120000|160000', 'git reset -q --hard', 'the patch touches protected paths']) assert.ok(p.includes(part), part);
  });
  test('the patch is applied only as data (git apply), no script / action of the project runs; an empty patch is a failed run with a comment, not a PR', () => {
    assert.match(p, /git apply --index result\/changes\.patch/);
    assert.doesNotMatch(p, /npm |node result|bash result|sh result|\.\/result/);
    assert.match(p, /nic nezměnila/);
  });
  test('draft PR into the default branch with `Refs #N`, comment `## REPORT pro Chat`, final message redacted and cut, labels like a Claude session; no merge anywhere', () => {
    for (const part of ['-F draft=true', 'Refs #%s', '## REPORT pro Chat', 'final.clean.md', 'secret-found.md', 'prompt:review'.replace('prompt:review', 'LABEL_REVIEW'), 'LABEL_RUNNING', 'LABEL_READY']) assert.ok(p.includes(part), part);
    assert.doesNotMatch(code, /\/merge|merge_method|gh pr merge|auto_merge|enable-auto/);
    assert.match(p, /Generated-By: OpenAI Codex/);
  });
  test('the branch is `codex/issue-<N>-<run_id>`, the other jobs run on GitHub-hosted runners, only the Codex job takes the caller runner', () => {
    assert.match(p, /branch="codex\/issue-\$ISSUE-\$GITHUB_RUN_ID"/);
    for (const id of ['prepare', 'claim', 'publish']) assert.match(jobs[id], /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-hosted\) \}\}/);
    assert.match(jobs.codex, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}/);
  });
});

describe('pins', () => {
  test('every third-party action is pinned to a full SHA (the same pins as ci.yml for checkout)', () => {
    for (const u of usesOf(wf).filter((x) => !x.startsWith('./'))) assert.match(u, /@[0-9a-f]{40}$/, u); // `./` = the same commit of teamwain
    const ci = read(join(WF_DIR, 'ci.yml'));
    assert.ok(ci.includes('actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd') && wf.includes('actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd'));
    assert.match(wf, /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/);
  });
});

describe('caller template', () => {
  test('workflow_dispatch only with issue / role / tier / kod, `permissions: {}`, one session per issue, same inputs as the reusable workflow', () => {
    const c = stripComments(tpl);
    assert.match(c, /^on:\n {2}workflow_dispatch:/m);
    assert.doesNotMatch(c, /\n {2}(push|pull_request|pull_request_target|schedule):|\$\{\{ secrets|secrets:/);
    // T29: ChatGPT on a hosted runner (no codexHome) = ONE serial stream shared with codex-login.yml; otherwise one session per issue
    assert.match(c, /group: \$\{\{ '__CODEX_AUTH__' == 'chatgpt' && '__CODEX_HOME__' == '' && 'codex-auth' \|\| format\('codex-issue-\{0\}', inputs\.issue\) \}\}/);
    assert.match(c, /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-lib-codex-session\.yml@__TEAMWAIN_REF__/);
    for (const f of ['codex-session.yml', 'agent-session.yml', 'agent-session-google.yml']) assert.match(read(join(TEMPLATE_DIR, f)), /label-ready: '__STATE_READY__'\n +label-running: '__STATE_RUNNING__'\n +label-review: '__STATE_REVIEW__'\n/, `${f}: the names of the states come from the project`);
    const declared = [...wf.matchAll(/^ {6}([a-z-]+): \{/gm)].map((m) => m[1]);
    for (const k of ['repo', 'default-branch', 'runs-on', 'auth', 'codex-home', 'codex-environment', 'label-ready', 'label-running', 'label-review', 'issue', 'role', 'tier', 'kod']) assert.ok(declared.includes(k), k);
    for (const m of c.matchAll(/^ {6}([a-z-]+): /gm)) if (!['issue', 'role', 'tier', 'kod', 'repo', 'default-branch', 'runs-on', 'auth', 'codex-home', 'codex-environment', 'runs-on-hosted', 'label-ready', 'label-running', 'label-review', 'contents', 'pull-requests', 'issues', 'actions'].includes(m[1])) assert.fail(`unknown input ${m[1]}`);
  });
});

// T29 (#469): the HOSTED store of the ChatGPT login (auth.json in the environment secret CODEX_AUTH_JSON). Rules as a function of the workflow text so that a mutation (a protection switched off) must fail it.
const storeRules = (text) => {
  const code = stripComments(text);
  const codexJob = jobsOf(text).codex ?? '';
  const stepOf = (name) => { const m = new RegExp(` {6}- name: ${name}\\n([\\s\\S]*?)(?=\\n {6}- (?:name|uses): |$)`).exec(stripComments(codexJob)); return m ? m[1] : ''; };
  const restore = stepOf('Restore the ChatGPT login from the secret');
  const back = stepOf('Write the renewed ChatGPT login back to the secret');
  const cleanup = stepOf('Remove the ChatGPT login from the runner');
  const bad = [];
  if (!/if: \$\{\{ inputs\.auth == 'chatgpt' \}\}/.test(restore)) bad.push('restore only for the hosted store');
  if (!/umask 077/.test(restore) || !/mkdir -p -m 700/.test(restore) || !/chmod 600/.test(restore)) bad.push('private directory / file mode');
  if (!restore.includes('.auth_mode == "chatgpt" and ((.tokens.refresh_token // "") != "")')) bad.push('restore validates auth_mode + refresh token');
  if (!/::add-mask::/.test(restore)) bad.push('values are masked');
  if (!/if: \$\{\{ always\(\) && inputs\.auth == 'chatgpt' && steps\.restore_auth\.outcome == 'success' \}\}/.test(back)) bad.push('write-back runs always (even after a failed Codex step)');
  if (!/GH_TOKEN: \$\{\{ secrets\.CODEX_SECRETS_TOKEN \}\}/.test(back)) bad.push('write-back uses the token that may write secrets');
  if (!back.includes('.auth_mode == "chatgpt" and ((.tokens.refresh_token // "") != "")')) bad.push('a broken file never replaces the secret');
  if (!/sha256sum/.test(back) || !/left as it is/.test(back)) bad.push('unchanged file = secret untouched');
  if (!/older than the restored one/.test(back)) bad.push('an older file never replaces a newer login');
  if (!/gh secret set CODEX_AUTH_JSON --repo "\$GITHUB_REPOSITORY" --env "\$CODEX_ENVIRONMENT" < "\$f" > \/dev\/null/.test(back)) bad.push('secret written from the renewed file, output discarded');
  if (!/continue-on-error: true/.test(back)) bad.push('a failed write-back does not discard the finished session');
  if (!/if: \$\{\{ always\(\) && inputs\.auth == 'chatgpt' \}\}/.test(cleanup) || !/rm -rf "\$RUNNER_TEMP\/codex-home"/.test(cleanup)) bad.push('the login is removed from the runner');
  // auth.json never leaves the job: no upload / cache step may take the home or the seed
  if (/upload-artifact[\s\S]{0,200}(codex-home|auth\.json|codex-auth)/.test(code) || /actions\/cache/.test(code)) bad.push('no artifact / cache of auth.json');
  // the secrets are read by exactly these two steps, nowhere else in the whole workflow
  const reads = [...code.matchAll(/secrets\.(CODEX_AUTH_JSON|CODEX_SECRETS_TOKEN)/g)].map((m) => m[1]).sort();
  if (reads.join() !== 'CODEX_AUTH_JSON,CODEX_SECRETS_TOKEN') bad.push('each secret is read exactly once');
  // order: restore < Codex < write-back < patch
  const i = codexJob.indexOf('Restore the ChatGPT login'); const j = codexJob.indexOf('name: Codex (ChatGPT subscription)'); const k = codexJob.indexOf('Write the renewed ChatGPT login'); const l = codexJob.indexOf('Make the patch');
  if (!(i > 0 && i < j && j < k && k < l)) bad.push('step order');
  // the Codex step gets no token and works in the run directory of the hosted store
  if (!/codex-home: \$\{\{ runner\.temp \}\}\/codex-home/.test(stripComments(codexJob))) bad.push('codex-home of the run');
  return bad;
};

describe('T29: ChatGPT login in a secret on a hosted runner', () => {
  test('the real workflow satisfies every rule', () => assert.deepEqual(storeRules(wf), []));
  test('mutation: every protection switched off is caught', () => {
    const mutants = {
      'write-back not always': (t) => t.replace("if: ${{ always() && inputs.auth == 'chatgpt' && steps.restore_auth.outcome == 'success' }}", "if: ${{ inputs.auth == 'chatgpt' }}"),
      'no validation before write-back': (t) => t.replace(/\[ "\$\(\/usr\/bin\/jq -s [^\n]*? = true \]/, 'true'),
      'seed written back (unchanged check removed)': (t) => t.replace('left as it is', 'x'),
      'older login accepted': (t) => t.replace('older than the restored one', 'x'),
      'secret printed': (t) => t.replace('< "$f" > /dev/null || {', '< "$f" || {'),
      'file mode dropped': (t) => t.replace('chmod 600 "$home/auth.json"', 'true'),
      'no masking': (t) => t.replace('::add-mask::', '::debug::'),
      'artifact of the home': (t) => t.replace('path: result/', 'path: ${{ runner.temp }}/codex-home/auth.json'),
      'no clean-up': (t) => t.replace('rm -rf "$RUNNER_TEMP/codex-home"', 'true'),
      'token read twice': (t) => t.replace('CODEX_AUTH_JSON: ${{ secrets.CODEX_AUTH_JSON }}', 'CODEX_AUTH_JSON: ${{ secrets.CODEX_AUTH_JSON }}\n          X: ${{ secrets.CODEX_SECRETS_TOKEN }}'),
      'patch made before the write-back': (t) => t.replace('name: Move .git out of the workspace and check the Codex home', 'name: Make the patch (moved)'),
    };
    for (const [name, mutate] of Object.entries(mutants)) {
      const m = mutate(wf);
      assert.notEqual(m, wf, `${name}: the mutation changed nothing (the rule text moved)`);
      assert.notDeepEqual(storeRules(m), [], name);
    }
  });
  test('no GitHub token and no write in the Codex step itself; the secrets stay out of every step but the two named ones', () => {
    const codexStep = /- name: Codex \(ChatGPT subscription\)\n([\s\S]*?)\n {6}- name:/.exec(stripComments(jobs.codex))[1];
    assert.doesNotMatch(codexStep, /secrets\.|GH_TOKEN|github\.token|env:/);
  });
  test('the model is still taken from the default branch; a hosted ChatGPT run is for a PRIVATE repository only (guard in prepare)', () => {
    assert.match(jobs.prepare, /REPO_PRIVATE: \$\{\{ github\.event\.repository\.private \}\}/);
    assert.match(jobs.prepare, /\[ "\$REPO_PRIVATE" = "true" \] \|\| fail/);
  });
});
