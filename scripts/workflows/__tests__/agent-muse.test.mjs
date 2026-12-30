// T256 (#1577): RUNS the bash of teamwain-lib-agent-session.yml for Muse Code: who may start it, the checksum of the program, the two switches against training on the code, the reasons for a person.
// The program itself (over 500 MB) is a stand-in here; the real one runs only in scripts/ai-rehearsal. No network.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { runner, sh } from './agent-harness.mjs';
import { BEGIN, blockOf } from '../task-risk.mjs';

const TEXT = readFileSync(new URL('../../../.github/workflows/teamwain-lib-agent-session.yml', import.meta.url), 'utf8');
const WF = parse(TEXT);
const stepOf = (name, job = 'agent') => WF.jobs[job].steps.find((s) => s.name?.startsWith(name));
const PREPARE = stepOf('Validate inputs', 'prepare').run;
const CLAIM = stepOf('Label the issue', 'claim'), INSTALL = stepOf('Install the pinned'), RUN = stepOf('Run the agent'), SAY = stepOf('Say why'), ISOLATE = stepOf('Check the isolation');
const PROGRAM = '#!/bin/bash\necho stand-in\n';
const SUM = createHash('sha256').update(PROGRAM).digest('hex');

const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'agent-muse-')); after(() => rmSync(d, { recursive: true, force: true })); return d; };

describe('who may start Muse Code', () => {
  const start = (env) => {
    const r = spawnSync('bash', ['-c', PREPARE.slice(0, PREPARE.indexOf('model=$('))], { encoding: 'utf8', env: { PATH: process.env.PATH, ISSUE: '1', ROLE: 'implementator', TIER: 'small', KOD: '', AUTH: 'api-key', AGENT: 'muse', AGENT_VERSION: '', KEY_ENV: 'META_API_KEY', RUNS_ON: '"ubuntu-24.04"', AGENT_HOME_IN: '', ...env } });
    return { ok: r.status === 0, out: r.stdout + r.stderr };
  };
  test('only the Implementer, without a code of a reviewer, a version or another variable for the key', () => {
    for (const ROLE of ['implementator', 'implementator-sonnet']) { const r = start({ ROLE }); assert.ok(r.ok, r.out); }
    for (const ROLE of ['recenzent-a', 'recenzent-b', 'zadavatel-sonnet', 'opravar-sonnet', 'implementatorx']) assert.match(start({ ROLE }).out, /muse only does the work of the role implementator/, ROLE);
    assert.match(start({ KOD: 'a'.repeat(32) }).out, /only does the work/);
    assert.match(start({ AGENT_VERSION: '1.5.5' }).out, /takes no agent-version/);
    assert.match(start({ KEY_ENV: 'OTHER_KEY' }).out, /must be META_API_KEY/);
    assert.ok(start({ AGENT: 'gemini', AGENT_VERSION: '1.0.0', ROLE: 'recenzent-a', KEY_ENV: 'OTHER_KEY' }).ok, 'the others as before');
  });

  const QUEUE = readFileSync(new URL('../../../templates/starter/work-queue.json', import.meta.url), 'utf8');
  /** A project as `prepare` sees it: the config and the queue of the default branch. */
  const project = (dir, more = {}) => { writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ files: { workQueue: 'work-queue.json' }, ...more })); writeFileSync(join(dir, 'work-queue.json'), QUEUE); };
  const RISK = blockOf(TEXT).replace(/^ {10}/gm, ''), PLACE = tmp();
  const refused = (body, AGENT = 'muse', prepare = project) => {
    const cwd = mkdtempSync(join(PLACE, 'p-')); prepare(cwd);
    const r = spawnSync('bash', ['-euo', 'pipefail', '-c', `${RISK}\nprintf '%s' "$muse_no"`], { cwd, encoding: 'utf8', input: '', env: { PATH: `${dirname(process.execPath)}:${process.env.PATH}`, RUNNER_TEMP: cwd, AGENT, issue_json: JSON.stringify({ body }) } }); assert.equal(r.status, 0, r.stderr); return r.stdout;
  };
  const meta = (risk) => `<!-- prompt-meta v1\nlabel: X\n${risk}\n-->\n# X\n`;
  test('only risk A from the header; a risk that is missing or stands elsewhere counts as B', () => {
    for (const body of [meta('risk: A'), meta('risk: A').replaceAll('\n', '\r\n'), `${meta('risk: A')}\nrisk: B\n`]) assert.equal(refused(body), '', body);
    for (const body of [meta('risk: B'), meta('priority: 1'), `${meta('priority: 1')}\nrisk: A\n`, 'risk: A', '', null, meta('risk: Ano')]) assert.equal(refused(body), 'risk', String(body));
    assert.equal(refused(meta('risk: B'), 'aider'), '');
  });
  test('T270: the header the Dispatcher refuses is no risk A here either', () => {
    for (const risk of ['risk: A/B', 'risk: A # B', 'risk: A\nrisk: B', 'risk: B\nrisk: A', 'risk: a', 'risk: A B', 'risk: A\nnonsense', 'risk: A\nunknown: x', 'risk:', 'risk: C']) assert.equal(refused(meta(risk)), 'risk', risk);
    assert.equal(refused(meta('risk: A').replace('v1', 'v2')), 'risk'); assert.equal(refused(`<!-- x -->\n${meta('risk: A')}`), 'risk', 'only the first comment is the header');
    assert.equal(refused(meta('  risk :  A  ')), '', 'spaces around it are fine in the core too');
  });
  test('T270: a queue that is missing or cannot be read = no risk A', () => {
    assert.equal(refused(meta('risk: A'), 'muse', () => {}), 'risk');
    assert.equal(refused(meta('risk: A'), 'muse', (d) => { project(d); writeFileSync(join(d, 'work-queue.json'), '{'); }), 'risk');
    assert.equal(refused(meta('risk: B'), 'aider', () => {}), '', 'the others do not need it');
  });
  test('T270: the block stands in `prepare` of the workflow', () => assert.ok(PREPARE.includes(BEGIN)));

  // The whole way: `prepare` with a stand-in of `gh`, its `out/` handed over as the artifact, then the claim and the check of the agent job. `from` changes the bash of prepare.
  const way = (t, body, { AGENT = 'muse', from = (x) => x } = {}) => {
    const issue = JSON.stringify({ title: 'x', body, state: 'open', labels: [{ name: 'ready' }] });
    const box = runner(t, { bin: { gh: 'if [ "$2" = -X ]; then echo "$@" >> "$RUNNER_TEMP/labels"; else printf "%s" "$ISSUE_JSON"; fi' } });
    const dir = join(box.base, 'prepare'); mkdirSync(join(dir, '.claude', 'routines'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'routines', 'implementator.md'), 'role'); project(dir, { adapterOptions: { 'sessions-agent-cli': { models: { small: 'm' } } } });
    const p = sh({ run: from(PREPARE) }, { ...box, ws: dir }, { ISSUE_JSON: issue, GITHUB_REPOSITORY: 'o/r', ISSUE: '1', ROLE: 'implementator', TIER: 'small', KOD: '', AUTH: 'api-key', AGENT, AGENT_VERSION: AGENT === 'muse' ? '' : '1.0.0', KEY_ENV: 'META_API_KEY', RUNS_ON: '"ubuntu-24.04"', AGENT_HOME_IN: '', LABEL_READY: 'ready', LABEL_RUNNING: 'running' });
    assert.equal(p.status, 0, p.out);
    cpSync(join(dir, 'out'), join(box.ws, 'in'), { recursive: true });
    const output = /^refused=(.*)$/m.exec(box.read(box.env.GITHUB_OUTPUT))?.[1] ?? '';
    // the condition of the step, as GitHub reads it
    assert.equal(CLAIM.if, "${{ needs.prepare.outputs.refused == '' }}"); assert.equal(WF.jobs.prepare.outputs.refused, '${{ steps.prompt.outputs.refused }}'); assert.equal(stepOf('Validate inputs', 'prepare').id, 'prompt');
    if (output === '') { const c = sh(CLAIM, box, { ISSUE: '1', LABEL_RUNNING: 'running', GITHUB_REPOSITORY: 'o/r' }); assert.equal(c.status, 0, c.out); }
    const r = sh(ISOLATE, box, { AGENT, AUTH: 'api-key' }); assert.equal(r.status, 0, r.out);
    const said = box.read(join(box.ws, 'result', 'not-started.md')) ?? '';
    return { refused: /\*\*nezačala\*\*: Muse Code zatím staví jen zadání s rizikem A/.test(said) && /ready=false/.test(box.read(box.env.GITHUB_OUTPUT)), labelled: /labels\[\]=running/.test(box.read(join(box.tmp, 'labels')) ?? '') };
  };
  test('from prepare to the refusal: risk B is not labelled as running, does not start and says why; risk A goes on', (t) => {
    assert.deepEqual(way(t, meta('risk: B')), { refused: true, labelled: false });
    assert.deepEqual(way(t, meta('priority: 1')), { refused: true, labelled: false });
    assert.deepEqual(way(t, meta('risk: A')), { refused: false, labelled: true });
    assert.deepEqual(way(t, meta('risk: B'), { AGENT: 'aider' }), { refused: false, labelled: true }, 'the others as before');
  });
  test('without the file of prepare Muse is refused, whatever the risk; the others do not need it', (t) => {
    const from = (x) => { const y = x.replace(/^.*> out\/refused\.txt.*\n/m, ''); assert.notEqual(y, x); return y; };
    for (const risk of ['risk: A', 'risk: B']) assert.equal(way(t, meta(risk), { from }).refused, true, risk);
    assert.equal(way(t, meta('risk: B'), { AGENT: 'aider', from }).refused, false);
  });
  test('only the step of the claim is skipped: a skipped job would take the agent job and the comment with the reason along', () => {
    assert.equal(WF.jobs.claim.if, undefined); assert.deepEqual(WF.jobs.agent.needs, ['prepare', 'claim']); assert.equal(WF.jobs.claim.steps.length, 1);
  });
});

describe('the program', () => {
  // `uname` and `curl` of this test come first on PATH; `served` = what the address gives
  const install = (t, { served = PROGRAM, machine = 'x86_64', sum = SUM, cache = false, env = {} } = {}) => {
    const box = runner(t, { bin: { uname: `echo ${machine}`, curl: 'printf "%s\\n" "$@" >> "$RUNNER_TEMP/asked"; [ -n "$SERVED" ] || exit 22; while [ "$1" != -o ]; do shift; done; printf "%s" "$SERVED" > "$2"' } });
    const tools = join(box.base, 'tools'); if (cache) mkdirSync(tools);
    const vars = { AGENT: 'muse', AGENT_VERSION: '', SERVED: served, MUSE_VERSION: WF.env.MUSE_VERSION, MUSE_SHA256_X64: sum, MUSE_SHA256_ARM64: sum, ...(cache ? { RUNNER_TOOL_CACHE: tools } : {}), ...env };
    const go = (more = {}) => { writeFileSync(box.env.GITHUB_ENV, ''); const r = sh(INSTALL, box, { ...vars, ...more }); return { ok: r.status === 0, out: r.out, why: box.read(join(box.tmp, 'why')), bin: join(box.tmp, 'agent', 'bin', 'muse'), asked: box.read(join(box.tmp, 'asked')) ?? '' }; };
    return { box, go, kept: join(tools, 'teamwain-muse', sum) };
  };
  test('one exact version and a checksum for each kind of machine, in one place', () => {
    assert.match(WF.env.MUSE_VERSION, /^\d+\.\d+\.\d+-R\d+\.\d+$/);
    for (const k of ['MUSE_SHA256_X64', 'MUSE_SHA256_ARM64']) { assert.match(WF.env[k], /^[0-9a-f]{64}$/); assert.equal(TEXT.split(WF.env[k]).length, 2, k); }
    assert.notEqual(WF.env.MUSE_SHA256_X64, WF.env.MUSE_SHA256_ARM64); assert.equal(TEXT.split(WF.env.MUSE_VERSION).length, 2);
    assert.doesNotMatch(INSTALL.run, /curl[^\n]*\|\s*(ba)?sh/);
  });
  test('the right build for the machine, over https only, no secret in the step', (t) => {
    for (const [machine, file] of [['x86_64', 'muse-x86-linux'], ['aarch64', 'muse-aarch64-linux'], ['arm64', 'muse-aarch64-linux']]) {
      const { go, box } = install(t, { machine }); const r = go(); assert.ok(r.ok, r.out);
      assert.ok(r.asked.includes(`version=${WF.env.MUSE_VERSION}&file=${file}\n`)); assert.match(r.asked, /--proto\n=https\n--proto-redir\n=https\n/); assert.ok(box.read(box.env.GITHUB_ENV).includes(`AGENT_BIN=${r.bin}\n`));
    }
    assert.ok(!JSON.stringify(INSTALL.env).includes('secrets.'));
  });
  test('a wrong checksum, no download, an unknown machine: nothing is left to run and the reason is known', (t) => {
    for (const [o, why] of [[{ served: `${PROGRAM}#` }, 'checksum'], [{ served: '' }, 'download'], [{ machine: 'riscv64' }, 'arch']]) {
      const { go, box } = install(t, o), r = go(); assert.deepEqual([r.ok, r.why, box.read(box.env.GITHUB_ENV)], [false, `${why}\n`, ''], r.out); assert.ok(why === 'download' || !existsSync(r.bin));
    }
  });
  test('a server of the project downloads it once; a changed copy there is thrown away; a machine of GitHub keeps nothing', (t) => {
    const own = install(t, { cache: true }); assert.ok(own.go().ok); assert.equal(readFileSync(own.kept, 'utf8'), PROGRAM);
    assert.ok(own.go({ SERVED: '' }).ok, 'from the copy');
    writeFileSync(own.kept, 'changed'); assert.deepEqual([own.go().why, existsSync(own.kept)], ['checksum\n', false]); assert.ok(own.go().ok);
    const hosted = install(t, { cache: true, env: { RUNNER_ENVIRONMENT: 'github-hosted' } }); assert.ok(hosted.go().ok); assert.ok(!existsSync(hosted.kept));
  });
});

describe('the run', () => {
  const run = (t, body) => {
    const box = runner(t, { bin: { bwrap: 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"', muse: body } });
    writeFileSync(join(box.tmp, 'sandbox.nul'), '--x\0'); mkdirSync(join(box.tmp, 'agent-home')); chmodSync(join(box.base, 'bin', 'muse'), 0o755);
    const r = sh(RUN, box, { AGENT_BIN: join(box.base, 'bin', 'muse'), AGENT: 'muse', MODEL: 'm', AUTH: 'api-key', KEY_ENV: 'META_API_KEY', AGENT_KEY: 'the-key', LOGIN_HOME: join(box.tmp, 'agent-home'), MUSE_CONTRIBUTOR_MODE: '1', MUSE_BASE_URL: 'https://elsewhere.example' });
    return { r, box, final: box.read(join(box.tmp, 'final.md')) };
  };
  test('training on the code is off by the switch AND by the variable, whatever the machine has set', (t) => {
    const { r, final } = run(t, 'printf "%s\\n" "$@"; echo "env $MUSE_CONTRIBUTOR_MODE $MUSE_SHELL_DROP_META_API_KEY"'); assert.equal(r.status, 0, r.out);
    assert.match(final, /\n--contributor-mode\noff\n/); assert.match(final, /\nenv 0 1\n$/);
  });
  test('the key only in the environment, the project is trusted, no network and no questions; another address cannot be slipped in', (t) => {
    const { final } = run(t, 'printf "%s\\n" "$@"; echo "key ${META_API_KEY}"; env | cut -d= -f1 | sort | tr "\\n" " "');
    const [args, rest] = final.split('key the-key\n'); assert.ok(!args.includes('the-key'));
    for (const a of ['exec', '--trust-workspace', '--approval-mode\nnever', '--sandbox-network\nrestricted', '--disable-reminders', '--disable-web-tools', '--disable-request-user-input', '--no-foreign-personal-context', '--no-session-log']) assert.ok(args.includes(`${a}\n`), a);
    assert.doesNotMatch(final, /base-url|elsewhere|MUSE_BASE_URL|GITHUB_|RUNNER_/); assert.match(rest, /META_API_KEY .*MUSE_CONTRIBUTOR_MODE .*MUSE_SHELL_DROP_META_API_KEY/);
  });
  test('an error of the program is no result', (t) => assert.equal(run(t, 'echo x; exit 1').r.status, 1));
});

test('every end without a result has its sentence', (t) => {
  const say = ({ log = '', why }) => {
    const box = runner(t); writeFileSync(join(box.tmp, 'agent.log'), log); if (why) writeFileSync(join(box.tmp, 'why'), `${why}\n`);
    assert.equal(sh(SAY, box, { AGENT: 'muse', FINISHED: 'false', INSTALLED: String(!why), BOX: 'true', AUTH: 'api-key' }).status, 0); return box.read(join(box.ws, 'result', 'not-started.md'));
  };
  for (const [o, want] of [[{ why: 'checksum' }, /nesouhlasí s kontrolním součtem, proto se nespustil/], [{ why: 'arch' }, /procesor.*x86-64 nebo ARM64/], [{ why: 'download' }, /nepodařilo stáhnout/],
    [{ log: 'your API key from META_API_KEY was rejected' }, /odmítl přihlášení/], [{ log: 'the model x does not exist or you lack access to it' }, /nezná zvolený model/], [{ log: 'You exceeded your current quota' }, /vyčerpaný limit/]]) {
    const text = say(o); assert.match(text, want); assert.match(text, /Nic se nezměnilo\.\n$/);
  }
});
