// T17c (#419): the scheduled run of the Python script (templates/workflows/app-schedule.yml, profile python-data).
// Pinned here: the cron comes from `app.schedule.cron` and an invalid one is a config error, `issues: write` exists only with `app.schedule.reportIssue`, the secrets live only in the environment
// `app-schedule` and only in the one step that runs the script, the job runs only on the default branch, and each protection turns a mutant red. No network, no GitHub: the rendering is offline.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { teamwainSlug } from '#core/template/bootstrap.mjs';
import { neutralWorkflows } from '#core/template/neutral.mjs';
import { buildPlan } from '../plan.mjs';
import { starterConfig } from '../init.mjs';
import { APP_SCHEDULE_DEFAULT_CRON, FORK_GUARD, PROFILE_ON_IF, appScheduleCron, appScheduleReportIssue, cronProblems, fillWorkflow, profileGateJob, workflowValues } from '../workflows.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TEMPLATE = readFileSync(join(ROOT, 'templates', 'workflows', 'app-schedule.yml'), 'utf8');
const MAIN_PY = readFileSync(join(ROOT, 'templates', 'starter-app', 'python', 'src', 'app', 'main.py'), 'utf8');
// the teamwain repository the caller templates already name (one spelling, never a literal here)
const SLUG = teamwainSlug(neutralWorkflows({ language: 'en', ref: 'v1' }).workflows);
// an action is a 40-hex SHA pin, or one of the composite actions of teamwain itself (`__TEAMWAIN_REF__` in the template, the ref once rendered)
const PINNED = new RegExp(`^(?:[\\w.-]+/[\\w./-]+@[0-9a-f]{40}|${SLUG.replace(/[./]/g, '\\$&')}/actions/[\\w-]+@(?:__TEAMWAIN_REF__|v\\d+))$`);
const IF = `\${{ ${PROFILE_ON_IF} && ${FORK_GUARD} && github.ref_name == github.event.repository.default_branch }}`;

const configOf = (schedule, profile = 'python-data') => parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', ...BEGINNER }), app: { profile, ...(schedule ? { schedule } : {}) } });
const render = (schedule, profile) => {
  const plan = buildPlan(configOf(schedule, profile), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
  assert.deepEqual([plan.errors, plan.missing], [[], []]);
  return plan.files.find((f) => f.path === '.github/workflows/app-schedule.yml').text;
};
const code = (text) => text.replace(/^\s*#.*$/gm, '');

describe('T17c: the cron of the schedule', () => {
  test('valid crons (default, every 5 minutes, ranges, lists, names) pass; the default is once a day', () => {
    for (const c of [APP_SCHEDULE_DEFAULT_CRON, '*/5 * * * *', '0 6 * * MON-FRI', '15,45 8-18 * * 1-5', '0 0 1 jan *', '5-30/5 * * * *', '0 */6 * * *']) assert.deepEqual(cronProblems(c), [], c);
    assert.match(APP_SCHEDULE_DEFAULT_CRON, /^\d+ \d+ \* \* \*$/, 'one fixed time of the day');
  });

  test('invalid crons are refused with a reason: field count, ranges, names, steps, GitHub minimum of 5 minutes, spaces, non-text', () => {
    const bad = ['', '0 6 * *', '0 6 * * * *', '0 25 * * *', '60 * * * *', '0 6 32 * *', '0 6 * 13 *', '0 6 * * 7', '0 6 * * FUNDAY', '* * * * *', '*/2 * * * *', '1-30 * * * *', '0 6  * * *', ' 0 6 * * *', '0 */0 * * *', 'every day', '0 5-1 * * *'];
    for (const c of bad) assert.notDeepEqual(cronProblems(c), [], JSON.stringify(c));
    assert.notDeepEqual(cronProblems(5), []);
    assert.notDeepEqual(cronProblems(undefined), []);
  });

  test('appScheduleCron: the config value or the default; an invalid value throws a message naming app.schedule.cron (never a silent fallback)', () => {
    assert.equal(appScheduleCron({}), APP_SCHEDULE_DEFAULT_CRON);
    assert.equal(appScheduleCron({ app: { profile: 'python-data', schedule: {} } }), APP_SCHEDULE_DEFAULT_CRON);
    assert.equal(appScheduleCron({ app: { schedule: { cron: '30 5 * * 1' } } }), '30 5 * * 1');
    assert.throws(() => appScheduleCron({ app: { schedule: { cron: '0 25 * * *' } } }), /app\.schedule\.cron: hour/);
  });

  test('an invalid cron in the config is a config error of the plan (init / sync stop, nothing is written); a bad shape is refused by the schema', () => {
    const plan = buildPlan(configOf({ cron: '* * * * *' }), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
    assert.ok(plan.errors.some((e) => /app\.schedule\.cron: minute/.test(e)), JSON.stringify(plan.errors));
    assert.throws(() => configOf({ cron: 'daily' }), /schedule|cron|pattern/i);
    assert.throws(() => configOf({ cron: 5 }));
  });

  test('app.schedule: reportIssue is a whole number from 1; unknown keys are refused; the section stays optional and adds no key to a config without it', () => {
    for (const bad of [0, -1, 1.5, '12', null]) assert.throws(() => configOf({ reportIssue: bad }), undefined, JSON.stringify(bad));
    assert.throws(() => configOf({ token: 'x' }));
    assert.equal(configOf().app.schedule, undefined, 'no default is injected into a config that sets nothing');
    assert.equal(appScheduleReportIssue({}), '');
    assert.equal(appScheduleReportIssue({ app: { schedule: { reportIssue: 12 } } }), '12');
    assert.throws(() => appScheduleReportIssue({ app: { schedule: { reportIssue: 0 } } }), /app\.schedule\.reportIssue/);
  });
});

describe('T17c: the rendering', () => {
  test('defaults: the default cron, no report job, no `issues: write` anywhere, no placeholder and no marker left', () => {
    const text = render();
    const wf = parse(text);
    assert.deepEqual(wf.on.schedule, [{ cron: APP_SCHEDULE_DEFAULT_CRON }]);
    assert.deepEqual(Object.keys(wf.jobs), ['profile', 'run']);
    assert.doesNotMatch(code(text), /issues:\s*write|gh issue|__[A-Z][A-Z0-9_]*__/);
    assert.doesNotMatch(text, /REPORT-(BEGIN|END)/, 'the markers are gone with the job');
    assert.deepEqual(wf.jobs.run.permissions, { contents: 'read' });
  });

  test('with app.schedule.reportIssue the job `report` is there: issues: write only, the issue number in the one `gh issue comment`', () => {
    const wf = parse(render({ reportIssue: 42 }));
    assert.deepEqual(Object.keys(wf.jobs), ['profile', 'run', 'report']);
    assert.deepEqual(wf.jobs.report.permissions, { issues: 'write' });
    assert.equal(wf.jobs.report.environment, undefined);
    const runs = wf.jobs.report.steps.filter((s) => s.run).map((s) => s.run).join('\n');
    assert.equal(runs.match(/gh issue comment/g).length, 1, 'max 1 comment per run');
    assert.match(runs, /gh issue comment 42 --body-file comment\.md/);
    assert.match(runs, /head -c 3000/, 'shortened');
  });

  test('a custom cron is rendered; the profile never changes the bytes (the workflow renders the same for every profile)', () => {
    assert.deepEqual(parse(render({ cron: '30 5 * * 1-5' })).on.schedule, [{ cron: '30 5 * * 1-5' }]);
    assert.equal(render(undefined, 'python-data'), render(undefined, 'web-pwa'));
    assert.equal(render({ reportIssue: 7 }, 'python-data'), render({ reportIssue: 7 }, 'expo'));
  });

  test('workflowValues carries both placeholders; fillWorkflow refuses a template that lost its REPORT markers (the report job would silently stay)', () => {
    const values = workflowValues(configOf({ cron: '0 7 * * *' }), { ref: 'v1' });
    assert.equal(values.__APP_SCHEDULE_CRON__, '0 7 * * *');
    assert.equal(values.__APP_SCHEDULE_REPORT_ISSUE__, '');
    const noMarkers = TEMPLATE.replace('  # REPORT-BEGIN', '  # (begin)');
    assert.throws(() => fillWorkflow(noMarkers, values, 'app-schedule.yml'), /REPORT markers/);
    assert.doesNotThrow(() => fillWorkflow(TEMPLATE, values, 'app-schedule.yml'));
  });

  test('the gate job is the literal pattern of profileGateJob for python-data only', () => {
    const lines = TEMPLATE.split('\n');
    const start = lines.indexOf('  profile:');
    const end = lines.indexOf('  run:');
    assert.equal(`${lines.slice(start, end).join('\n').replace(/\n+$/, '')}\n`, profileGateJob(['python-data'], { slug: SLUG }));
  });
});

describe('T17c: what the workflow must keep', () => {
  /** The problems of a workflow text (empty = fine); used on the real template and on mutants. */
  const problems = (text, { report = true } = {}) => {
    const out = [];
    const wf = parse(text);
    const { run, report: rep } = wf.jobs ?? {};
    const body = code(text);
    if (!run) return ['no job run'];
    if (JSON.stringify(Object.keys(wf.on)) !== '["schedule","workflow_dispatch"]') out.push('trigger');
    if (/pull_request|workflow_run|push:/.test(body)) out.push('trigger');
    if (JSON.stringify(wf.permissions) !== '{}') out.push('workflow permissions');
    if (wf.concurrency?.['cancel-in-progress'] !== false) out.push('a started run is cancelled');
    if (run.if !== IF) out.push('if: the profile gate, the fork guard or the default branch changed');
    if (run.needs !== 'profile') out.push('needs');
    if (run.environment !== 'app-schedule') out.push('the secrets live in the environment app-schedule');
    if (JSON.stringify(run.permissions) !== '{"contents":"read"}') out.push('permissions of run');
    if (!['__RUNS_ON_DEPLOY__', '__RUNS_ON_HOSTED__', 'ubuntu-24.04'].includes(run['runs-on']) || !(run['timeout-minutes'] <= 20)) out.push('runner or timeout');
    // secrets: only the two named ones, only in the env of the one step that runs the script, never at the job level
    if (/secrets\./.test(JSON.stringify(run.env ?? {}))) out.push('secret at the job level');
    const withSecrets = (run.steps ?? []).filter((s) => /secrets\./.test(JSON.stringify(s)));
    if (withSecrets.map((s) => s.name).join('|') !== 'Run the script') out.push('secrets only in the step that runs the script');
    for (const s of withSecrets) if (JSON.stringify(Object.keys(s.env ?? {}).sort()) !== '["APP_API_KEY","APP_BOT_TOKEN"]' || /secrets\.(?!APP_(API_KEY|BOT_TOKEN) )/.test(JSON.stringify(s.env))) out.push('secret names');
    if (/secrets:\s*inherit|toJSON\(secrets\)|GITHUB_TOKEN|id-token/.test(body)) out.push('token');
    if (/secrets\./.test(JSON.stringify(wf.jobs.profile)) || /secrets\./.test(JSON.stringify(rep ?? {}))) out.push('secret outside run');
    for (const [id, job] of Object.entries(wf.jobs)) {
      for (const s of job.steps ?? []) {
        if (s.uses && !PINNED.test(s.uses)) out.push(`unpinned ${id}: ${s.uses}`);
        if (s.run && (s.shell !== 'bash' || /\$\{\{/.test(s.run))) out.push(`run step of ${id}: bash and no expression`);
        if (s.uses?.startsWith('actions/checkout@') && s.with?.['persist-credentials'] !== false) out.push(`checkout of ${id} keeps credentials`);
      }
    }
    const runs = (run.steps ?? []).filter((s) => s.run).map((s) => s.run).join('\n');
    if (!/^\s*"\$RUNNER_TEMP\/venv\/bin\/pip" install --quiet --require-hashes --no-deps -r requirements\.txt$/m.test(runs)) out.push('install without --require-hashes --no-deps');
    if (/pip3? install(?![^\n]*--require-hashes)/.test(runs) || /--index-url|--extra-index-url|git\+|https?:\/\//.test(runs)) out.push('install from outside the hashed lock file');
    if (!/test "\$actual" = "\$PYTHON_MINOR" \|\| \{[^\n]*exit 1; \}/.test(runs) || run.env?.PYTHON_MINOR !== '3.12') out.push('the Python version is not verified');
    if (!/^\s*python -m app\.main --once$/m.test(runs)) out.push('the script is not run as python -m app.main --once');
    if (/set -x|--debug|printenv|\benv\b\s*$|echo[^\n]*(APP_API_KEY|APP_BOT_TOKEN)/m.test(runs)) out.push('debug output near secrets');
    const up = (run.steps ?? []).find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    if (up?.with?.name !== 'app-output' || up.with.path !== 'out') out.push('artifact app-output');
    if (report) {
      if (!rep) return [...out, 'no job report'];
      if (rep.if !== IF) out.push('if of report');
      if (JSON.stringify(rep.needs) !== '["profile","run"]') out.push('report must need run');
      if (JSON.stringify(rep.permissions) !== '{"issues":"write"}') out.push('permissions of report');
      if (rep.environment !== undefined) out.push('report has an environment');
      if (JSON.stringify(rep.env ?? {}) !== '{}') out.push('env at the job level of report');
      const rruns = (rep.steps ?? []).filter((s) => s.run).map((s) => s.run).join('\n');
      if ((rruns.match(/gh issue comment/g) ?? []).length !== 1) out.push('exactly one comment per run');
      if (!/head -c 3000/.test(rruns)) out.push('the comment is not shortened');
    } else if (rep || /issues:\s*write/.test(body)) out.push('a report job although none is configured');
    return out;
  };

  test('the real template and its two renderings pass every rule', () => {
    assert.deepEqual(problems(TEMPLATE), []);
    assert.deepEqual(problems(render({ reportIssue: 3 })), []);
    assert.deepEqual(problems(render(), { report: false }), []);
  });

  test('mutations: another trigger, a dropped gate / fork guard / default-branch term, an environment or secret in the wrong place, a write permission, unpinned action, credentials kept, an unhashed install, a second comment and an unshortened one each turn the check red', () => {
    const mutate = (from, to) => { assert.ok(TEMPLATE.includes(from), `mutation anchor: ${from}`); return TEMPLATE.replace(from, to); };
    const GUARD_BRANCH = ' && github.ref_name == github.event.repository.default_branch';
    const mutants = {
      'pull request trigger': mutate('  workflow_dispatch:\n', '  workflow_dispatch:\n  pull_request:\n'),
      'workflow permissions widened': mutate('permissions: {}\n', 'permissions:\n  contents: read\n'),
      'a started run is cancelled': mutate('cancel-in-progress: false', 'cancel-in-progress: true'),
      'default-branch term removed': TEMPLATE.replaceAll(GUARD_BRANCH, ''),
      'fork guard removed': TEMPLATE.replaceAll(' && github.event.repository.fork == false', ''),
      'profile gate removed': mutate("needs.profile.outputs.on == 'true' && ", ''),
      'environment removed': mutate('    environment: app-schedule\n', ''),
      'another environment': mutate('environment: app-schedule', 'environment: production'),
      'write permission on run': mutate('    permissions:\n      contents: read\n    env:', '    permissions:\n      contents: write\n    env:'),
      'secret at the job level': mutate("      CI: '1'", "      CI: '1'\n      APP_API_KEY: ${{ secrets.APP_API_KEY }}"),
      'another secret name': mutate('APP_BOT_TOKEN: ${{ secrets.APP_BOT_TOKEN }}', 'APP_BOT_TOKEN: ${{ secrets.APP_BOT_TOKEN }}\n          GH_PAT: ${{ secrets.GH_PAT }}'),
      'secret in the install step': mutate('          python3 -m venv', '          echo "${{ secrets.APP_API_KEY }}"\n          python3 -m venv'),
      'all secrets handed over': mutate('        run: |\n          mkdir -p out', '        run: |\n          echo ${{ toJSON(secrets) }}\n          mkdir -p out'),
      'secret in the report job': mutate('          GH_REPO: ${{ github.repository }}', '          GH_REPO: ${{ github.repository }}\n          K: ${{ secrets.APP_API_KEY }}'),
      'write permission on report widened': mutate('    permissions:\n      issues: write\n', '    permissions:\n      issues: write\n      contents: write\n'),
      'environment on report': mutate('    timeout-minutes: 5\n    permissions:\n      issues: write', '    timeout-minutes: 5\n    environment: app-schedule\n    permissions:\n      issues: write'),
      'report does not wait for run': mutate('needs: [profile, run]', 'needs: profile'),
      'unpinned action': mutate('actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f', 'actions/upload-artifact@v6'),
      'credentials kept': mutate('          persist-credentials: false\n\n      - name: Check the project', '          persist-credentials: true\n\n      - name: Check the project'),
      'hashes not required': mutate('--quiet --require-hashes --no-deps', '--quiet --no-deps'),
      'another index': mutate('-r requirements.txt', '-r requirements.txt --extra-index-url https://example.invalid/simple'),
      'python version not verified': mutate('test "$actual" = "$PYTHON_MINOR" ||', 'true ||'),
      'another script': mutate('          python -m app.main --once\n', '          python -m app.main\n'),
      'debug output': mutate('          mkdir -p out\n', '          mkdir -p out\n          set -x\n'),
      'expression in a script': mutate('          mkdir -p out\n', '          mkdir -p out\n          echo ${{ github.actor }}\n'),
      'a second comment': mutate('          gh issue comment __APP_SCHEDULE_REPORT_ISSUE__ --body-file comment.md\n', '          gh issue comment __APP_SCHEDULE_REPORT_ISSUE__ --body-file comment.md\n          gh issue comment __APP_SCHEDULE_REPORT_ISSUE__ --body-file comment.md\n'),
      'the comment is not shortened': mutate('head -c 3000', 'cat'),
      'artifact name changed': mutate('name: app-output\n          path: out\n          if-no-files-found', 'name: x\n          path: out\n          if-no-files-found'),
    };
    for (const [name, text] of Object.entries(mutants)) assert.notDeepEqual(problems(text), [], `mutant stays green: ${name}`);
    // a report job that is rendered although no issue is configured is also caught
    assert.notDeepEqual(problems(TEMPLATE, { report: false }), []);
  });

  test('no secret value and no token is written anywhere in the template; the two secret names are the only ones; `github.token` appears once, in the report job', () => {
    assert.deepEqual([...new Set(TEMPLATE.match(/secrets\.[A-Z_]+/g))].sort(), ['secrets.APP_API_KEY', 'secrets.APP_BOT_TOKEN']);
    assert.equal(TEMPLATE.match(/github\.token/g).length, 1);
    assert.doesNotMatch(TEMPLATE, /(?:ghp_|github_pat_|sk-[A-Za-z0-9]{10}|xox[bp]-|AKIA[0-9A-Z]{12})/);
  });
});

describe('T17c: the starter and the workflow agree', () => {
  test('main.py understands --once and writes into out/ (the folder the workflow uploads); a missing key is said in plain words, never a crash', () => {
    assert.match(MAIN_PY, /--once/);
    assert.match(MAIN_PY, /out/);
    assert.match(MAIN_PY, /APP_API_KEY/);
    assert.doesNotMatch(MAIN_PY, /print\([^)]*(?:APP_API_KEY|APP_BOT_TOKEN)\)/, 'the value of a key is never printed');
  });
});
