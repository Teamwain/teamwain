// T5b: structure of the reusable workflow teamwain-agent-session.yml and its caller template (text based, no YAML parser, like codex-session.test.mjs). The Codex workflow itself is pinned by its own test.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TEMPLATE_DIR, WF_DIR, effectivePermissions, jobsOf, permissionsAt, read, runBlocks, stripComments, usesOf } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-agent-session.yml'));
const tpl = read(join(TEMPLATE_DIR, 'agent-session.yml'));
const code = stripComments(wf);
const jobs = jobsOf(wf);
const CODEX_ACTION = 'openai/codex-action@7c536bb5d85a1862fb9196883f1e73ac7f857114';

describe('shape', () => {
  test('workflow_call only, `permissions: {}`, no own trigger / concurrency / inherit / id-token / write-all', () => {
    assert.match(code, /^on:\n {2}workflow_call:/m);
    assert.doesNotMatch(code, /\n {2}(push|pull_request|pull_request_target|schedule|workflow_dispatch):/);
    assert.match(code, /^permissions: \{\}$/m);
    assert.doesNotMatch(code, /^concurrency:|^run-name:|secrets:\s*inherit|id-token|write-all|read-all/m);
  });
  test('jobs are prepare, claim, agent, publish; prepare carries the guard and the others depend on it', () => {
    assert.deepEqual(Object.keys(jobs), ['prepare', 'claim', 'agent', 'publish']);
    const g = /\n {4}if: (.+)\n/.exec(`\n${jobs.prepare}`)[1];
    for (const part of ["github.event_name == 'workflow_dispatch'", "github.ref == format('refs/heads/{0}', inputs.default-branch)", 'github.repository == inputs.repo', 'github.run_attempt == 1', "inputs.agent-environment != ''"]) assert.ok(g.includes(part), part);
    assert.match(jobs.claim, /needs: prepare/); assert.match(jobs.agent, /needs: \[prepare, claim\]/); assert.match(jobs.publish, /needs: \[prepare, claim, agent\]/);
  });
  test('the same permissions job by job as the Codex workflow; the caller grants exactly the union', () => {
    const eff = effectivePermissions(wf);
    assert.deepEqual(eff.prepare, { contents: 'read', issues: 'read', 'pull-requests': 'read' }); // T257: a repair reads its pull request
    assert.deepEqual(eff.claim, { issues: 'write' });
    assert.deepEqual(eff.agent, { contents: 'read' });
    assert.deepEqual(eff.publish, { contents: 'write', 'pull-requests': 'write', issues: 'write' });
    assert.deepEqual(permissionsAt(tpl, 4), { contents: 'write', 'pull-requests': 'write', issues: 'write' });
  });
});

describe('the agent job holds no GitHub token and no write', () => {
  const a = jobs.agent;
  test('no github.token / GH_TOKEN / GITHUB_TOKEN; only AGENT_API_KEY as a secret; checkout keeps no credentials', () => {
    assert.doesNotMatch(stripComments(a), /github\.token|GH_TOKEN|GITHUB_TOKEN|secrets\.(?!AGENT_API_KEY|OPENAI_API_KEY)/); // the second one: a project of the adapter `codex` on its own server keeps the name it has (T59S)
    for (const m of stripComments(a).matchAll(/uses: actions\/checkout@[0-9a-f]{40}\n((?: {10}.+\n)+)/g)) assert.match(m[1], /persist-credentials: false/);
    assert.equal([...code.matchAll(/secrets\.AGENT_API_KEY/g)].length, 4); // the codex key step, the memory check, the clean-environment run step and the key check of the result (T24e)
    assert.match(a, /environment: \$\{\{ inputs\.agent-environment \}\}/);
  });
  test('T24d (S4): the key reaches the agent through its ENVIRONMENT of a subshell that drops everything but PATH - never in an argument list (`env -i NAME=value` is visible in `ps`); no secret in the install step', () => {
    assert.doesNotMatch(a, /env -i|keyarg/);
    assert.match(a, /for v in \$\(compgen -e\); do case "\$v" in PATH\) ;; \*\) export -n "\$v" ;;/);
    assert.match(a, /export HOME="\$home" LANG=C\.UTF-8 TERM=dumb CI=true\n\s+if \[ "\$AUTH" = "api-key" \]; then export "\$keyname=\$key"; fi\n\s+if \[ "\$AGENT" = codex \]; then export CODEX_HOME="\$home";[^\n]*\n\s+if \[ "\$AGENT" = gemini \]; then export GEMINI_CLI_TRUST_WORKSPACE=true; fi[^\n]*\n\s+exec timeout 55m bwrap "\$\{box\[@\]\}" -- "\$\{argv\[@\]\}"/);
    assert.match(a, /key="\$AGENT_KEY"; keyname="\$KEY_ENV"; unset AGENT_KEY/);
    assert.match(a, /\*\[!A-Z0-9_\]\*/); // the variable name is validated again before `export`
    const install = /- name: Install the pinned agent \(no secret\)[\s\S]*?(?=\n {6}- name: Check that the assignment)/.exec(a)[0];
    assert.doesNotMatch(install, /secrets\.|AGENT_KEY|KEY_ENV/);
  });
  test('Codex: the same pinned action and version as the Codex workflow, `:workspace`, drop-sudo only', () => {
    assert.deepEqual(usesOf(a).filter((u) => u.startsWith('openai/')), [CODEX_ACTION]);
    const version = (text) => /^ {2}CODEX_VERSION: '([\d.]+)'/m.exec(text)[1]; const other = read(join(WF_DIR, 'teamwain-lib-codex-session.yml'));
    assert.equal(version(wf), version(other)); for (const text of [wf, other]) assert.equal(text.split(CODEX_ACTION).length, text.split('codex-version: ${{ env.CODEX_VERSION }}').length, 'without it the action installs the newest one');
    for (const m of stripComments(a).matchAll(/safety-strategy:\s*(\S+)/g)) assert.equal(m[1], 'drop-sudo');
    assert.equal([...stripComments(a).matchAll(/permission-profile:\s*(\S+)/g)].filter((m) => m[1] === "':workspace'").length, 1);
    assert.doesNotMatch(a, /\bunsafe\b|read-only/);
  });
  test('installs are PINNED and without lifecycle scripts: npm --ignore-scripts with `@$AGENT_VERSION`, pip wheels only with `==$AGENT_VERSION`; never latest / unpinned', () => {
    assert.equal([...a.matchAll(/npm install [^\n]*--ignore-scripts[^\n]*@\$(?:AGENT|CODEX)_VERSION"/g)].length, 3);
    assert.match(a, /pip" install --no-input --only-binary=:all: "aider-chat==\$AGENT_VERSION"/);
    assert.doesNotMatch(code, /@latest|npm i |pip install (?!--no-input)|curl [^\n]*\| *(ba)?sh|npx /);
  });
  test('.git is moved out of the workspace before any agent step; the patch is made from it with hooks / fsmonitor / ext-diff / textconv off', () => {
    const i = a.indexOf('mv work/.git'); const j = a.indexOf('openai/codex-action'); const k = a.indexOf('Run the agent'); const l = a.indexOf('Make the patch');
    assert.ok(i > 0 && i < j && j < k && k < l);
    for (const flag of ['core.hooksPath=/dev/null', 'core.fsmonitor=false', '--no-ext-diff', '--no-textconv', 'GIT_DIR="$RUNNER_TEMP/gitdir"']) assert.ok(a.includes(flag), flag);
  });
  test('home auth: a hosted runner is refused in prepare; the home is outside the checkout and mode 700', () => {
    assert.match(jobs.prepare, /auth home needs a self-hosted runner/);
    for (const part of ['outside the checkout', '= "700"']) assert.ok(a.includes(part), part);
  });
  test('headless commands of the agents (the table in docs/adaptery.md)', () => {
    for (const part of ['"$AGENT_BIN" run --auto --model "$MODEL" "$prompt"', '--approval-mode=yolo --prompt "$prompt"', '--message-file "$GITHUB_WORKSPACE/in/prompt.md" --yes-always --no-auto-commits --no-gitignore --no-analytics', 'exec --skip-git-repo-check --color never "${rules[@]}" --model "$MODEL" "$prompt"']) assert.ok(a.includes(part), part);
  });
});

describe('inputs never reach a shell and are validated', () => {
  test('no `${{ inputs.* }}` inside any run block', () => {
    for (const [id, block] of Object.entries(jobs)) for (const r of runBlocks(block)) assert.doesNotMatch(String(r.text ?? r), /\$\{\{/, id);
  });
  test('allowlist of agents, exact version, key variable name (no GitHub / runner / loader variable), auth, issue, role, tier, kod', () => {
    for (const re of ['codex|opencode|gemini|aider|muse)', '^[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}$', '^[A-Z][A-Z0-9_]{0,63}$', 'GH_*|GITHUB_*|ACTIONS_*|RUNNER_*|NODE_*|NPM_*|LD_*|PATH|HOME|BASH_ENV|ENV|SHELL', 'home)', 'api-key)', '^[1-9][0-9]{0,9}$', 'small|medium|large', '^[0-9a-f]{32}$']) assert.ok(jobs.prepare.includes(re), re);
  });
  test('model comes from the config of the DEFAULT branch; a tier without a model is refused; no model name in the workflow', () => {
    assert.match(jobs.prepare, /adapterOptions\?\.\[k\]\?\.models\?\.\[process\.env\.TIER\]/);
    assert.match(jobs.prepare, /is not set in teamwain\.config\.json of the default branch/);
    assert.doesNotMatch(code, /gpt-|\bo[0-9]-|codex-mini|claude-|gemini-[0-9]/i);
  });
});

describe('publish: data in, protected paths out, never merges (same rules as Codex)', () => {
  const p = jobs.publish;
  test('refuses workflows, control files, links and submodules; applies the patch only as data; empty patch = comment, no PR', () => {
    for (const part of ['.github/*', 'teamwain.config.json', 'Object.values(c.files', '120000|160000', 'git reset -q --hard', 'the patch touches protected paths', 'git apply --index result/changes.patch', 'nic nezměnila']) assert.ok(p.includes(part), part);
    assert.doesNotMatch(p, /npm |node result|bash result|sh result|\.\/result/);
  });
  test('draft PR with `Refs #N`, `## REPORT pro Chat`, redacted + cut final message, state labels; branch carries the agent; no merge anywhere', () => {
    for (const part of ['-F draft=true', 'Refs #%s', '## REPORT pro Chat', 'final.clean.md', 'secret-found.md', 'LABEL_REVIEW', 'LABEL_RUNNING', 'LABEL_READY', 'branch="agent/$AGENT-issue-$ISSUE-$GITHUB_RUN_ID"', 'invalid agent']) assert.ok(p.includes(part), part);
    assert.doesNotMatch(code, /\/merge|merge_method|gh pr merge|auto_merge|enable-auto(?!-tool-choice)/);
  });
  test('only the agent job takes the caller runner; the others are GitHub-hosted', () => {
    for (const id of ['prepare', 'claim', 'publish']) assert.match(jobs[id], /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-hosted\) \}\}/);
    assert.match(jobs.agent, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}/);
  });
  test('every action is pinned to a full SHA', () => { for (const u of usesOf(wf)) assert.match(u, /@[0-9a-f]{40}$/, u); });
});

describe('caller template', () => {
  test('workflow_dispatch only with issue / role / tier / kod; the agent is NOT a dispatch input; one session per issue; same inputs as the reusable workflow', () => {
    const c = stripComments(tpl);
    assert.match(c, /^on:\n {2}workflow_dispatch:/m);
    assert.doesNotMatch(c, /\n {2}(push|pull_request|pull_request_target|schedule):|\$\{\{ secrets|secrets:/);
    assert.match(c, /group: agent-issue-\$\{\{ inputs\.issue \}\}/);
    assert.match(c, /agent: __AGENT__/);
    assert.match(c, /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-lib-agent-session\.yml@__TEAMWAIN_REF__/);
    const declared = [...wf.matchAll(/^ {6}([a-z-]+): \{/gm)].map((m) => m[1]);
    for (const m of c.matchAll(/^ {6}([a-z-]+): /gm)) if (!['issue', 'role', 'tier', 'kod', 'contents', 'pull-requests', 'issues', 'actions'].includes(m[1])) assert.ok(declared.includes(m[1]), `unknown input ${m[1]}`);
  });
});
