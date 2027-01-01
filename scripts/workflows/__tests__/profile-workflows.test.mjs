// T14e (#319): the profile workflows of the superset (app-preview, app-build, app-schedule, backend-migrate, backend-keepalive) - skeletons with the profile gate of T14d.
// Pinned here: the job `profile` is the LITERAL pattern `profileGateJob(ids, { slug })`, every other job has `needs: profile` + PROFILE_ON_IF and the fork guard chosen
// for its trigger, which job runs for which profile, the triggers, least privilege, no secret, the light runner of a skeleton, and that only the BEGINNER template renders them.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs';
import { gateDecision } from '#core/profiles/gate.mjs';
import { teamwainSlug } from '#core/template/bootstrap.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { starterConfig } from '#core/init/init.mjs';
import {
  APP_BUILD_JOBS, FORK_GUARD, PROFILE_GATE_JOB, PROFILE_GATE_PROFILE_OUTPUT, PROFILE_ON_IF, PROFILE_WORKFLOWS, profileGateJob, profileIs,
} from '#core/init/workflows.mjs';
import { main } from '../profile-gate.mjs';
import { PROFILE_TEMPLATES, TEMPLATE_DIR, read, templateFiles, triggersOf } from './wf-helpers.mjs';

const tpl = (f) => read(join(TEMPLATE_DIR, f));
/** The teamwain repository the caller templates name (one spelling, the same way the template build finds it). */
const SLUG = teamwainSlug(new Map(templateFiles().map((f) => [f, { text: tpl(f) }])));
/** Raw text (comments included) of the job `id`: from `  id:` to the next job at indent 2 or the end. */
function rawJob(text, id) {
  const lines = text.split('\n');
  const start = lines.indexOf(`  ${id}:`);
  assert.ok(start >= 0, `job ${id} missing`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i]) || /^\S/.test(lines[i])) { end = i; break; }
  return `${lines.slice(start, end).join('\n').replace(/\n+$/, '')}\n`;
}
const DEFAULT_BRANCH_ONLY = 'github.ref_name == github.event.repository.default_branch';
const PR_FROM_SAME_REPO = "(github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository)";
/** The `if:` every work job must have, per workflow and job (the fork guard decided by the trigger). */
const EXPECTED_IF = {
  'app-preview.yml': { preview: `${PROFILE_ON_IF} && ${profileIs('expo')} && ${FORK_GUARD} && ${PR_FROM_SAME_REPO}`, 'preview-flutter': `${PROFILE_ON_IF} && ${profileIs('flutter')} && ${FORK_GUARD} && ${PR_FROM_SAME_REPO}` },
  'app-build.yml': Object.fromEntries(Object.entries(APP_BUILD_JOBS).map(([job, id]) => [job, `${PROFILE_ON_IF} && ${profileIs(id)} && ${FORK_GUARD}`])),
  'backend-migrate.yml': { plan: `${PROFILE_ON_IF} && ${FORK_GUARD}`, apply: `${PROFILE_ON_IF} && ${FORK_GUARD}` },
  'backend-keepalive.yml': { keepalive: `${PROFILE_ON_IF} && ${FORK_GUARD}` },
  // T17c (#419): the scheduled run and its report: only on the default branch (a manual run from another branch never meets the environment secrets)
  'app-schedule.yml': { run: `${PROFILE_ON_IF} && ${FORK_GUARD} && ${DEFAULT_BRANCH_ONLY}`, report: `${PROFILE_ON_IF} && ${FORK_GUARD} && ${DEFAULT_BRANCH_ONLY}` },
};
/** The paths of a pull request that changes an app: Expo (app.json, src) and Flutter (pubspec.yaml, lib; T16b). */
const PREVIEW_PATHS = ['app.json', 'src/**', 'pubspec.yaml', 'lib/**'];
const TRIGGERS = {
  'app-preview.yml': ['pull_request', 'workflow_dispatch'],
  'app-build.yml': ['workflow_dispatch', 'push'],
  'backend-migrate.yml': ['workflow_dispatch'],
  'backend-keepalive.yml': ['schedule', 'workflow_dispatch'],
  'app-schedule.yml': ['schedule', 'workflow_dispatch'],
};

/** Jobs that already carry real steps (T14j: android, T14i: ios, T14h1: app-preview › preview, T16b: app-build › flutter and app-preview › preview-flutter, T17b: app-build › python, T95a: app-build › eas = a red "no app was built", app-build-truth.test.mjs, T14g4: backend-migrate › plan + apply). Every other work job is still a skeleton: no permission, light runner, a plain echo. */
const REAL_JOBS = { 'app-preview.yml': { preview: { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_HOSTED__', maxMinutes: 15 }, 'preview-flutter': { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_HOSTED__', maxMinutes: 20 } }, 'backend-keepalive.yml': { keepalive: { permissions: {}, runsOn: '__RUNS_ON_LIGHT__', maxMinutes: 5 } }, 'app-schedule.yml': { run: { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_DEPLOY__', maxMinutes: 20 }, report: { permissions: { issues: 'write' }, runsOn: '__RUNS_ON_HOSTED__', maxMinutes: 5 } }, 'backend-migrate.yml': { plan: { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_LIGHT__', maxMinutes: 5 }, apply: { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_HOSTED__', maxMinutes: 15 } }, 'app-build.yml': { eas: { permissions: {}, runsOn: '__RUNS_ON_LIGHT__', maxMinutes: 5 }, flutter: { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_HOSTED__', maxMinutes: 30 }, android: { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_HOSTED__', maxMinutes: 30 }, python: { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_HOSTED__', maxMinutes: 15 }, ios: { permissions: { contents: 'read' }, runsOn: '__RUNS_ON_MACOS__', maxMinutes: 20 } } };
const isReal = (f, id) => REAL_JOBS[f]?.[id] !== undefined;
/** `needs` of a work job: the gate, except the job that applies the migration (T14g4): it also waits for the plan. */
const NEEDS = (f, id) => (f === 'backend-migrate.yml' && id === 'apply' ? [PROFILE_GATE_JOB, 'plan'] : f === 'app-schedule.yml' && id === 'report' ? [PROFILE_GATE_JOB, 'run'] : PROFILE_GATE_JOB);

describe('profile workflows (T14e)', () => {
  test('exactly the five profile workflows of the design exist, and no other template runs the profile gate', () => {
    assert.deepEqual([...PROFILE_TEMPLATES], ['app-build.yml', 'app-preview.yml', 'app-schedule.yml', 'backend-keepalive.yml', 'backend-migrate.yml']);
    const all = readdirSync(TEMPLATE_DIR).filter((f) => f.endsWith('.yml'));
    for (const f of PROFILE_TEMPLATES) assert.ok(all.includes(f), f);
    for (const f of all.filter((x) => !PROFILE_TEMPLATES.includes(x))) assert.doesNotMatch(tpl(f), /task: profile-gate/, f);
    assert.equal(SLUG, 'teamwain/teamwain');
  });

  test('the job `profile` is the literal pattern profileGateJob(ids, { slug }) of core/init/workflows.mjs (comments included) and the first job', () => {
    for (const [f, ids] of Object.entries(PROFILE_WORKFLOWS)) {
      assert.equal(rawJob(tpl(f), PROFILE_GATE_JOB), profileGateJob([...ids], { slug: SLUG }), f);
      assert.equal(Object.keys(parse(tpl(f)).jobs)[0], PROFILE_GATE_JOB, f);
    }
  });

  test('every other job: needs the gate, PROFILE_ON_IF first, the fork guard of its trigger (the PR preview also refuses a fork PR); app-build picks its job by the profile output', () => {
    for (const f of PROFILE_TEMPLATES) {
      const { jobs } = parse(tpl(f));
      const work = Object.keys(jobs).filter((id) => id !== PROFILE_GATE_JOB);
      assert.deepEqual(work.sort(), Object.keys(EXPECTED_IF[f]).sort(), f);
      for (const id of work) {
        assert.deepEqual(jobs[id].needs, NEEDS(f, id), `${f} › ${id}`);
        assert.equal(jobs[id].if, `\${{ ${EXPECTED_IF[f][id]} }}`, `${f} › ${id}`);
      }
    }
    assert.deepEqual(Object.values(APP_BUILD_JOBS).sort(), [...PROFILE_WORKFLOWS['app-build.yml']].sort(), 'every profile of the app-build gate has its job');
  });

  test('which job runs for which profile (gate decision + the job conditions)', () => {
    const runs = (profile) => {
      const config = parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'pages' }), app: { profile } });
      const out = [];
      for (const [f, ids] of Object.entries(PROFILE_WORKFLOWS)) {
        const d = gateDecision(config, [...ids]);
        const outputs = { on: String(d.on), [PROFILE_GATE_PROFILE_OUTPUT]: d.profile };
        for (const [job, cond] of Object.entries(EXPECTED_IF[f])) {
          // only the profile terms decide here (the fork terms are true in the repository itself, fork-guard.test.mjs)
          const terms = cond.split(' && ').filter((t) => t.startsWith(`needs.${PROFILE_GATE_JOB}.outputs.`));
          if (terms.every((t) => { const [, k, v] = /^needs\.profile\.outputs\.(\w+) == '([^']*)'$/.exec(t); return outputs[k] === v; })) out.push(`${f.replace('.yml', '')}/${job}`);
        }
      }
      return out.sort();
    };
    assert.deepEqual(Object.fromEntries(CONFIG_PROFILE_IDS.map((id) => [id, runs(id)])), {
      'web-pwa': [],
      'web-auth': ['backend-keepalive/keepalive', 'backend-migrate/apply', 'backend-migrate/plan'],
      expo: ['app-build/eas', 'app-preview/preview'],
      flutter: ['app-build/flutter', 'app-preview/preview-flutter'], // T16b
      'android-kotlin': ['app-build/android'],
      'ios-swift': ['app-build/ios'],
      'python-data': ['app-build/python', 'app-schedule/report', 'app-schedule/run'], // T17b, T17c
    });
  });

  test('the gate task writes the profile output app-build reads (one name)', () => {
    let written;
    const code = main(['--for=expo'], { env: {}, load: () => parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'pages' }), app: { profile: 'ios-swift' } }), out: () => {}, err: () => {}, output: (o) => { written = o; } });
    assert.equal(code, 0);
    assert.deepEqual(written, { on: 'false', [PROFILE_GATE_PROFILE_OUTPUT]: 'ios-swift' });
  });

  test('triggers: preview on a PR touching the app (never _target) + by hand; build by hand or a v* tag (never a branch push); migration by hand only; keepalive weekly + by hand', () => {
    for (const [f, want] of Object.entries(TRIGGERS)) {
      assert.deepEqual(triggersOf(tpl(f)), want, f);
      assert.doesNotMatch(tpl(f), /pull_request_target|workflow_run/, f);
    }
    const on = (f) => parse(tpl(f)).on;
    assert.deepEqual(on('app-preview.yml').pull_request, { paths: PREVIEW_PATHS });
    assert.deepEqual(on('app-build.yml').push, { tags: ['v*'] }, 'tags only: a push to a branch never builds');
    assert.equal(on('backend-keepalive.yml').schedule.length, 1);
    assert.equal(on('app-schedule.yml').schedule.length, 1, 'T17c: ONE schedule, its cron is the placeholder');
    assert.deepEqual(on('app-schedule.yml').schedule, [{ cron: '__APP_SCHEDULE_CRON__' }]);
  });

  test('least privilege and no secret: workflow `permissions: {}`, the gate reads contents only, the skeleton jobs have no permission (a real job only what REAL_JOBS lists), no environment, no secret, no token', () => {
    for (const f of PROFILE_TEMPLATES) {
      const wf = parse(tpl(f));
      assert.deepEqual(wf.permissions, {}, f);
      assert.deepEqual(wf.jobs[PROFILE_GATE_JOB].permissions, { contents: 'read' }, f);
      for (const [id, job] of Object.entries(wf.jobs)) {
        if (id !== PROFILE_GATE_JOB) assert.deepEqual(job.permissions, isReal(f, id) ? REAL_JOBS[f][id].permissions : {}, `${f} › ${id}`);
        // T14g4: the only job with an environment is the migration push (required reviewers = the approval); every other job has none
        assert.equal(job.environment, f === 'backend-migrate.yml' && id === 'apply' ? 'supabase-production' : f === 'app-schedule.yml' && id === 'run' ? 'app-schedule' : undefined, `${f} › ${id}: a skeleton has no environment (the real job adds it with required reviewers)`);
      }
      // the two Supabase secrets of the push are the only secrets of all profile workflows (pinned in the T14g4 tests below)
      // T17c: the two secrets of the script (APP_API_KEY, APP_BOT_TOKEN) and the token of the report job are the only other ones (pinned in the T17c tests below)
      const allowed = f === 'backend-migrate.yml' ? /\$\{\{ secrets\.SUPABASE_(ACCESS_TOKEN|DB_PASSWORD) \}\}/g : f === 'app-schedule.yml' ? /\$\{\{ (secrets\.APP_(API_KEY|BOT_TOKEN)|github\.token) \}\}/g : null;
      assert.doesNotMatch(allowed ? tpl(f).replace(allowed, '') : tpl(f), /secrets\.|secrets:|GITHUB_TOKEN|github\.token|id-token/, f);
    }
  });

  test('skeleton = a green no-op on the light runner (no macOS minutes), short timeout, every run step names bash and holds no expression', () => {
    for (const f of PROFILE_TEMPLATES) {
      for (const [id, job] of Object.entries(parse(tpl(f)).jobs)) {
        if (isReal(f, id)) { assert.equal(job['runs-on'], REAL_JOBS[f][id].runsOn, `${f} › ${id}`); assert.ok(job['timeout-minutes'] <= REAL_JOBS[f][id].maxMinutes, `${f} › ${id}`); continue; }
        assert.equal(job['runs-on'], '__RUNS_ON_LIGHT__', `${f} › ${id}`);
        assert.ok(job['timeout-minutes'] <= 15, `${f} › ${id}: ubuntu-slim caps a job at 15 min`);
        if (id === PROFILE_GATE_JOB) continue;
        for (const step of job.steps) {
          assert.equal(step.shell, 'bash', `${f} › ${id}`);
          assert.match(step.run, /^echo "[^"$`]*"$/, `${f} › ${id}: a plain echo, no expression`);
          assert.equal(step.uses, undefined, `${f} › ${id}`);
        }
      }
    }
  });

  test('T14j: the job android builds the Gradle starter: every action pinned to a SHA, no secret / environment, checkout without credentials, the APK uploaded (a missing one is an error)', () => {
    const job = parse(tpl('app-build.yml')).jobs.android;
    const steps = job.steps;
    for (const st of steps.filter((x) => x.uses)) assert.match(st.uses, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `pinned: ${st.uses}`);
    assert.equal(steps[0].uses.split('@')[0], 'actions/checkout');
    assert.equal(steps[0].with['persist-credentials'], false);
    const runs = steps.filter((x) => x.run).map((x) => x.run);
    assert.ok(runs.some((r) => /^\.\/gradlew\b.*\bassembleDebug\b.*\btest\b/m.test(r)), 'the build runs ./gradlew assembleDebug test');
    assert.doesNotMatch(runs.join('\n'), /--licenses|sdkmanager|assembleRelease|bundleRelease|signingConfig|\$\{\{/, 'a person accepts licences; no release build, no expression in a script');
    for (const st of steps.filter((x) => x.run)) assert.equal(st.shell, 'bash');
    const upload = steps.find((x) => x.uses?.startsWith('actions/upload-artifact@') && x.with.name === 'apk-debug');
    assert.equal(upload.with['if-no-files-found'], 'error');
    assert.match(upload.with.path, /\.apk$/);
    assert.ok(steps.some((x) => x.uses?.startsWith('actions/upload-artifact@') && x.if === '${{ failure() }}'), 'test reports after a red run');
    assert.equal(job.env.ANDROID_PLATFORM, 'android-35');
  });

  test('T14i: the job ios runs on macOS only after the gate, by hand or a tag: SHA pins, no secret / environment / signing, checkout without credentials, swift test + xcodebuild without signing, results only after a red run', () => {
    const wf = parse(tpl('app-build.yml'));
    const job = wf.jobs.ios;
    assert.equal(job['runs-on'], '__RUNS_ON_MACOS__', 'T14i2: the runner comes from runners.macos (no literal label; the default macos-15 is rendered)');
    assert.equal(job.needs, PROFILE_GATE_JOB);
    assert.deepEqual(Object.keys(wf.on).sort(), ['push', 'workflow_dispatch'], 'macOS minutes never on a branch push');
    assert.deepEqual(wf.on.push, { tags: ['v*'] });
    const steps = job.steps;
    for (const st of steps.filter((x) => x.uses)) assert.match(st.uses, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `pinned: ${st.uses}`);
    assert.equal(steps[0].uses.split('@')[0], 'actions/checkout');
    assert.equal(steps[0].with['persist-credentials'], false);
    const runs = steps.filter((x) => x.run).map((x) => x.run).join('\n');
    assert.match(runs, /^swift test$/m);
    assert.match(runs, /xcodebuild test .*CODE_SIGNING_ALLOWED=NO/);
    assert.doesNotMatch(runs, /archive|exportArchive|altool|notarytool|security (create|import)|certificate|provisioning|\$\{\{|DEVELOPMENT_TEAM/i, 'no signing, no upload to a store, no expression in a script');
    for (const st of steps.filter((x) => x.run)) assert.equal(st.shell, 'bash');
    assert.ok(steps.some((x) => x.uses?.startsWith('actions/upload-artifact@') && x.if === '${{ failure() }}' && /xcresult$/.test(x.with.path)), 'results after a red run');
    assert.ok(job['timeout-minutes'] <= 20, 'a strict cap: macOS minutes cost money');
  });

  /** What the job `preview` of app-preview.yml must keep (T14h1): the problems of a text, empty = fine. Used on the real file and on mutants. */
  const previewProblems = (text) => {
    const out = [];
    const wf = parse(text);
    const job = wf.jobs?.preview;
    if (!job) return ['no job preview'];
    if (job.if !== `\${{ ${EXPECTED_IF['app-preview.yml'].preview} }}`) out.push('if: the profile gate or the fork guard changed');
    if (job.needs !== PROFILE_GATE_JOB) out.push('needs');
    if (JSON.stringify(job.permissions) !== JSON.stringify({ contents: 'read' })) out.push('permissions');
    if (job.environment !== undefined) out.push('environment');
    if (/secrets\.|secrets:|EXPO_TOKEN\s*:|GITHUB_TOKEN|github\.token|id-token|pull_request_target|workflow_run/.test(text.replace(/^\s*#.*$/gm, ''))) out.push('secret or token');
    for (const st of job.steps ?? []) {
      if (st.uses && !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(st.uses)) out.push(`unpinned ${st.uses}`);
      if (st.uses && /deploy-pages|configure-pages|github-script|create-or-update-comment|sticky-pull-request/.test(st.uses)) out.push(`deploys or comments: ${st.uses}`);
      if (st.run && (st.shell !== 'bash' || /\$\{\{/.test(st.run))) out.push('run step: bash and no expression');
    }
    const steps = job.steps ?? [];
    if (steps[0]?.uses?.split('@')[0] !== 'actions/checkout' || steps[0].with?.['persist-credentials'] !== false) out.push('checkout keeps credentials');
    const runs = steps.filter((x) => x.run).map((x) => x.run).join('\n');
    if (!/^npm ci --ignore-scripts$/m.test(runs)) out.push('npm ci --ignore-scripts');
    if (!/^npx --no-install expo export -p web$/m.test(runs)) out.push('expo export');
    if (runs.indexOf('npm ci') > runs.indexOf('expo export')) out.push('order: install before export');
    const up = steps.find((x) => x.uses?.startsWith('actions/upload-artifact@'));
    if (up?.with?.name !== 'web-preview' || up.with.path !== 'dist' || up.with['if-no-files-found'] !== 'error') out.push('artifact web-preview');
    return out;
  };

  test('T14h1: the job preview exports the Expo web build: SHA pins, no secret / environment / token, no deploy or comment, npm ci --ignore-scripts then expo export, the artifact web-preview (a missing one is an error)', () => {
    assert.deepEqual(previewProblems(tpl('app-preview.yml')), []);
    const job = parse(tpl('app-preview.yml')).jobs.preview;
    assert.equal(job['runs-on'], '__RUNS_ON_HOSTED__');
    assert.ok(job['timeout-minutes'] <= 15);
    assert.equal(job.env.EXPO_NO_TELEMETRY, '1');
    assert.deepEqual(Object.keys(job.env).sort(), ['CI', 'EXPO_NO_TELEMETRY'], 'no other variable, above all no token');
  });

  test('T14h1 mutations: changing the `if:` of the job, dropping the fork guard or the profile gate, a secret, an environment, a write permission, an unpinned action or a deploy step each turn the check red', () => {
    const real = tpl('app-preview.yml');
    const mutate = (from, to) => { assert.ok(real.includes(from), `mutation anchor: ${from}`); return real.replace(from, to); };
    const PR_GUARD = " && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository)";
    const mutants = {
      'fork PR guard removed': mutate(PR_GUARD, ''),
      'repository fork guard removed': mutate(' && github.event.repository.fork == false', ''),
      'profile gate removed': mutate("needs.profile.outputs.on == 'true' && ", ''),
      'profile term removed (T16b: the expo job would run for flutter)': mutate("needs.profile.outputs.profile == 'expo' && ", ''),
      'if replaced': mutate(/    if: \$\{\{ needs\.profile[^\n]*\n(?=    # the hosted)/.exec(real)[0], '    if: ${{ true }}\n'),
      'secret': mutate('      CI: \'1\'', "      CI: '1'\n      EXPO_TOKEN: ${{ secrets.EXPO_TOKEN }}"),
      'environment': mutate('    timeout-minutes: 15\n    # contents: read only', '    timeout-minutes: 15\n    environment: preview\n    # contents: read only'),
      'write permission': mutate('    permissions:\n      contents: read\n    env:', '    permissions:\n      contents: write\n    env:'),
      'unpinned action': mutate('actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020', 'actions/setup-node@v4'),
      'credentials kept': mutate('          persist-credentials: false\n\n      # actions/setup-node', '          persist-credentials: true\n\n      # actions/setup-node'),
      'install scripts allowed': mutate('npm ci --ignore-scripts', 'npm ci'),
      'missing export is silent': mutate('          if-no-files-found: error', '          if-no-files-found: ignore'),
    };
    for (const [name, text] of Object.entries(mutants)) assert.notDeepEqual(previewProblems(text), [], `mutant stays green: ${name}`);
  });

  test('T14h1: the preview still refuses a fork: the trigger is a plain pull_request on app.json / src/** (never _target), the gate job is untouched', () => {
    const wf = parse(tpl('app-preview.yml'));
    assert.deepEqual(wf.on.pull_request, { paths: PREVIEW_PATHS });
    assert.deepEqual(wf.permissions, {});
    assert.deepEqual(wf.jobs[PROFILE_GATE_JOB].permissions, { contents: 'read' });
    assert.equal(wf.jobs.preview.needs, PROFILE_GATE_JOB);
  });

  /** What the two real jobs of backend-migrate.yml must keep (T14g4): the problems of a text, empty = fine. Used on the real file and on mutants. */
  const migrateProblems = (text) => {
    const out = [];
    const wf = parse(text);
    const { plan, apply } = wf.jobs ?? {};
    if (!plan || !apply) return ['jobs plan / apply'];
    const code = text.replace(/^\s*#.*$/gm, '');
    const IF = `\${{ ${EXPECTED_IF['backend-migrate.yml'].plan} }}`;
    if (plan.if !== IF || apply.if !== IF) out.push('if: the profile gate or the fork guard changed');
    if (plan.environment !== undefined) out.push('plan has an environment');
    if (apply.environment !== 'supabase-production') out.push('apply is not in the environment supabase-production');
    if (JSON.stringify(wf.on) !== JSON.stringify({ workflow_dispatch: null })) out.push('trigger: by hand only');
    if (JSON.stringify(wf.permissions) !== '{}' || JSON.stringify(plan.permissions) !== '{"contents":"read"}' || JSON.stringify(apply.permissions) !== '{"contents":"read"}') out.push('permissions');
    if (JSON.stringify(apply.needs) !== JSON.stringify([PROFILE_GATE_JOB, 'plan'])) out.push('apply must need the plan');
    if (wf.concurrency?.['cancel-in-progress'] !== false) out.push('a started migration is cancelled');
    if (/pull_request|workflow_run|schedule|push:/.test(code)) out.push('trigger');
    // secrets: none in the plan, none at the job level of apply, only the two named ones, only in the two CLI steps
    if (/secrets\./.test(JSON.stringify(plan))) out.push('secret in the plan');
    if (/secrets\./.test(JSON.stringify(apply.env ?? {}))) out.push('secret in the job env of apply');
    const withSecrets = (apply.steps ?? []).filter((x) => /secrets\./.test(JSON.stringify(x)));
    if (withSecrets.map((x) => x.name).join('|') !== 'Dry run (which migrations would be applied)|Push the migrations') out.push('secrets only in the dry run and the push');
    for (const st of withSecrets) if (JSON.stringify(Object.keys(st.env ?? {}).sort()) !== '["SUPABASE_ACCESS_TOKEN","SUPABASE_DB_PASSWORD"]' || /secrets\.(?!SUPABASE_(ACCESS_TOKEN|DB_PASSWORD) )/.test(JSON.stringify(st.env))) out.push(`secret names in ${st.name}`);
    if (/GITHUB_TOKEN|github\.token|id-token|secrets:\s*inherit/.test(code)) out.push('token');
    for (const [id, job] of Object.entries(wf.jobs)) {
      for (const st of job.steps ?? []) {
        if (st.uses && !/^[\w.-]+\/[\w./-]+@(?:[0-9a-f]{40}|__TEAMWAIN_REF__)$/.test(st.uses)) out.push(`unpinned ${id}: ${st.uses}`);
        if (st.run && (st.shell !== 'bash' || /\$\{\{/.test(st.run))) out.push(`run step of ${id}: bash and no expression`);
        if (st.uses?.startsWith('actions/checkout@') && (st.with?.['persist-credentials'] !== false)) out.push(`checkout of ${id} keeps credentials`);
      }
    }
    // the migration is read from the default branch (plan) and from the very commit the plan checked (apply)
    const [planCheckout, applyCheckout] = [plan.steps?.[0], apply.steps?.[0]];
    if (planCheckout?.with?.ref !== '__DEFAULT_BRANCH__') out.push('plan reads another ref than the default branch');
    if (applyCheckout?.with?.ref !== '${{ needs.plan.outputs.sha }}' || plan.outputs?.sha !== '${{ steps.sha.outputs.sha }}') out.push('apply does not take the commit of the plan');
    const planTask = (plan.steps ?? []).find((x) => x.with?.task === 'backend-plan');
    if (!planTask || planTask.with.args !== '--dir=${{ steps.dir.outputs.dir }}') out.push('plan runs no backend-plan');
    // the CLI: an exact version, no lifecycle scripts, installed before any step that holds a secret; a dry run before the push
    const runs = (apply.steps ?? []).map((x) => x.run ?? '');
    const at = (re) => runs.findIndex((r) => re.test(r));
    if (!/npm install --prefix "\$RUNNER_TEMP\/supabase-cli" --ignore-scripts [^\n]*supabase@3\.6\.0$/m.test(runs.join('\n'))) out.push('CLI: exact version, --ignore-scripts');
    const [install, dry, push] = [at(/supabase@\d/), at(/db push --dry-run/), at(/db push --remote/)];
    if (!(install >= 0 && install < dry && dry < push)) out.push('order: install, dry run, push');
    if (/--password|-p "|--db-url|--linked|--yes\b/.test(runs.join('\n'))) out.push('password or confirmation on the command line');
    if (/set -x|--debug|printenv|\benv\b\s*$/m.test(runs.join('\n'))) out.push('debug output near secrets');
    return out;
  };

  test('T14g4: backend-migrate = plan (no secret) → apply (environment supabase-production, the two secrets only in the CLI steps), pinned CLI, dry run before the push, the commit of the plan is the one pushed', () => {
    assert.deepEqual(migrateProblems(tpl('backend-migrate.yml')), []);
    const wf = parse(tpl('backend-migrate.yml'));
    assert.deepEqual(Object.keys(wf.jobs), ['profile', 'plan', 'apply']);
    assert.equal(wf.jobs.plan['runs-on'], '__RUNS_ON_LIGHT__');
    assert.equal(wf.jobs.apply['runs-on'], '__RUNS_ON_HOSTED__');
    assert.equal(wf.jobs.apply.env.SUPABASE_PROJECT_REF, '${{ vars.SUPABASE_PROJECT_REF }}', 'the project ref is a variable, not a secret');
  });

  test('T14g4 mutations: dropping the environment, the plan dependency, a secret in the plan or at the job level, an unpinned action or CLI, scripts allowed, the password on the command line, another trigger or ref each turn the check red', () => {
    const real = tpl('backend-migrate.yml');
    const mutate = (from, to) => { assert.ok(real.includes(from), `mutation anchor: ${from}`); return real.replace(from, to); };
    const SECRET = '${{ secrets.SUPABASE_ACCESS_TOKEN }}';
    const mutants = {
      'environment removed': mutate('    environment: supabase-production\n', ''),
      'another environment': mutate('environment: supabase-production', 'environment: staging'),
      'plan dependency removed': mutate('needs: [profile, plan]', 'needs: profile'),
      'fork guard removed': mutate(' && github.event.repository.fork == false }}\n    runs-on: __RUNS_ON_LIGHT__\n    timeout-minutes: 5\n    permissions:\n      contents: read\n    outputs:', ' }}\n    runs-on: __RUNS_ON_LIGHT__\n    timeout-minutes: 5\n    permissions:\n      contents: read\n    outputs:'),
      'secret in the plan': mutate('    outputs:\n      sha:', `    env:\n      X: ${SECRET}\n    outputs:\n      sha:`),
      'secret at the job level of apply': mutate("      SUPABASE_PROJECT_REF: ${{ vars.SUPABASE_PROJECT_REF }}", `      SUPABASE_PROJECT_REF: \${{ vars.SUPABASE_PROJECT_REF }}\n      LEAK: ${SECRET}`),
      'secret in the install step': mutate('        run: npm install --prefix', `        env:\n          T: ${SECRET}\n        run: npm install --prefix`),
      'another secret': mutate('${{ secrets.SUPABASE_DB_PASSWORD }}\n        run: |\n          status=0\n          out="$RUNNER_TEMP/db-push-dry-run.txt"', '${{ secrets.OTHER }}\n        run: |\n          status=0\n          out="$RUNNER_TEMP/db-push-dry-run.txt"'),
      'unpinned checkout': mutate('actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd', 'actions/checkout@v5'),
      'CLI not pinned': mutate('supabase@3.6.0', 'supabase@latest'),
      'install scripts allowed': mutate('--ignore-scripts --no-audit', '--no-audit'),
      'password on the command line': mutate('db push --remote="$SUPABASE_PROJECT_REF" --workdir', 'db push --remote="$SUPABASE_PROJECT_REF" --password "$SUPABASE_DB_PASSWORD" --workdir'),
      'push before the dry run': mutate('db push --dry-run --remote', 'db push --remote'),
      'credentials kept': mutate('          persist-credentials: false\n          ref: ${{ needs.plan.outputs.sha }}', '          persist-credentials: true\n          ref: ${{ needs.plan.outputs.sha }}'),
      'apply takes another ref': mutate('ref: ${{ needs.plan.outputs.sha }}', "ref: '__DEFAULT_BRANCH__'"),
      'plan reads another ref': mutate("ref: '__DEFAULT_BRANCH__'\n          sparse-checkout: |", 'ref: ${{ github.sha }}\n          sparse-checkout: |'),
      'a push trigger': mutate('on:\n  workflow_dispatch:\n', 'on:\n  workflow_dispatch:\n  push:\n    branches: [main]\n'),
      'a started migration can be cancelled': mutate('cancel-in-progress: false', 'cancel-in-progress: true'),
      'the plan task removed': mutate('task: backend-plan', 'task: profile-gate'),
      'an expression in a script': mutate('echo "sha=$(git rev-parse HEAD)"', 'echo "sha=${{ github.sha }}"'),
    };
    for (const [name, text] of Object.entries(mutants)) assert.notDeepEqual(migrateProblems(text), [], `mutant stays green: ${name}`);
  });

  /** What the two Flutter jobs must keep (T16b): the problems of a job, empty = fine. Used on the real file and on mutants. `want` = the command lines the job must run. */
  const FLUTTER_SHA = /^[0-9a-f]{40}$/;
  const flutterProblems = (text, jobId, want, artifact) => {
    const out = [];
    const wf = parse(text);
    const job = wf.jobs?.[jobId];
    if (!job) return [`no job ${jobId}`];
    if (job.if !== `\${{ ${EXPECTED_IF[wf.name === 'App · Build' ? 'app-build.yml' : 'app-preview.yml'][jobId]} }}`) out.push('if: the profile gate, the profile term or the fork guard changed');
    if (job.needs !== PROFILE_GATE_JOB) out.push('needs');
    if (JSON.stringify(job.permissions) !== JSON.stringify({ contents: 'read' })) out.push('permissions');
    if (job.environment !== undefined) out.push('environment');
    if (/secrets\.|secrets:|GITHUB_TOKEN|github\.token|id-token|pull_request_target|workflow_run/.test(text.replace(/^\s*#.*$/gm, ''))) out.push('secret or token');
    if (!FLUTTER_SHA.test(String(job.env?.FLUTTER_COMMIT)) || !/^\d+\.\d+\.\d+$/.test(String(job.env?.FLUTTER_VERSION))) out.push('the Flutter SDK is not pinned (exact version + 40-hex commit)');
    for (const k of Object.keys(job.env ?? {})) if (!['CI', 'FLUTTER_VERSION', 'FLUTTER_COMMIT'].includes(k)) out.push(`unexpected variable ${k}`);
    const steps = job.steps ?? [];
    for (const st of steps) {
      if (st.uses && !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(st.uses)) out.push(`unpinned ${st.uses}`);
      if (st.uses && !/^actions\/(checkout|upload-artifact)@/.test(st.uses)) out.push(`unexpected action ${st.uses}`);
      if (st.run && (st.shell !== 'bash' || /\$\{\{/.test(st.run))) out.push('run step: bash and no expression');
    }
    if (steps[0]?.uses?.split('@')[0] !== 'actions/checkout' || steps[0].with?.['persist-credentials'] !== false) out.push('checkout keeps credentials');
    const runs = steps.filter((x) => x.run).map((x) => x.run).join('\n');
    if (!/git clone --quiet --depth 1 --branch "\$FLUTTER_VERSION" https:\/\/github\.com\/flutter\/flutter\.git/.test(runs)) out.push('the SDK is not cloned by the pinned tag');
    if (!/test "\$actual" = "\$FLUTTER_COMMIT" \|\| \{[^\n]*exit 1; \}/.test(runs)) out.push('the commit of the clone is not verified');
    if (runs.indexOf('FLUTTER_COMMIT" ||') > runs.search(/^\s*flutter pub get --enforce-lockfile$/m)) out.push('order: verify the SDK before it runs');
    if (!/^\s*flutter pub get --enforce-lockfile$/m.test(runs)) out.push('flutter pub get --enforce-lockfile');
    for (const cmd of want) if (!new RegExp(`^\\s*${cmd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').test(runs)) out.push(`missing command: ${cmd}`);
    if (/licenses|sdkmanager|build (?:appbundle|apk --release)|signing|keystore|key\.properties/i.test(runs)) out.push('licence, release build or signing');
    const up = steps.find((x) => x.uses?.startsWith('actions/upload-artifact@'));
    if (up?.with?.name !== artifact.name || up.with.path !== artifact.path || up.with['if-no-files-found'] !== 'error') out.push(`artifact ${artifact.name}`);
    return out;
  };
  const BUILD_WANT = ['flutter analyze', 'flutter test', 'flutter build apk --debug'];
  const BUILD_ARTIFACT = { name: 'apk-debug', path: 'build/app/outputs/flutter-apk/app-debug.apk' };
  const PREVIEW_WANT = ['flutter build web'];
  const PREVIEW_ARTIFACT = { name: 'web-preview', path: 'build/web' };

  test('T16b: the jobs flutter (app-build) and preview-flutter (app-preview): pinned SDK (tag + verified commit), SHA-pinned actions, no secret / environment / token, lock file enforced, the right artifact (a missing one is an error)', () => {
    assert.deepEqual(flutterProblems(tpl('app-build.yml'), 'flutter', BUILD_WANT, BUILD_ARTIFACT), []);
    assert.deepEqual(flutterProblems(tpl('app-preview.yml'), 'preview-flutter', PREVIEW_WANT, PREVIEW_ARTIFACT), []);
    const b = parse(tpl('app-build.yml')).jobs.flutter;
    const p = parse(tpl('app-preview.yml')).jobs['preview-flutter'];
    assert.equal(b['runs-on'], '__RUNS_ON_HOSTED__');
    assert.ok(b['timeout-minutes'] <= 30 && p['timeout-minutes'] <= 20);
    assert.deepEqual([b.env.FLUTTER_VERSION, b.env.FLUTTER_COMMIT], [p.env.FLUTTER_VERSION, p.env.FLUTTER_COMMIT], 'one SDK for the build and the preview');
    assert.equal(String(b.env.FLUTTER_VERSION), '3.50.3');
  });

  test('T16b mutations: an unpinned SDK, a missing commit check, a secret, an environment, a write permission, an unpinned action, a dropped profile term or fork guard, a licence / release build and a silent missing artifact each turn the check red', () => {
    for (const [file, jobId, want, artifact] of [['app-build.yml', 'flutter', BUILD_WANT, BUILD_ARTIFACT], ['app-preview.yml', 'preview-flutter', PREVIEW_WANT, PREVIEW_ARTIFACT]]) {
      const real = tpl(file);
      const at = real.indexOf(`\n  ${jobId}:\n`);
      assert.ok(at > 0, jobId);
      // the mutation touches only the job under test (its text from its header to the next job at indent 2)
      const mutate = (from, to) => { const head = real.slice(0, at); const tail = real.slice(at); assert.ok(tail.includes(from), `${jobId} mutation anchor: ${from}`); return head + tail.replace(from, to); };
      const mutants = {
        'commit pin not a hash': mutate('FLUTTER_COMMIT: 493b58a7f990b9f69491a0116208c713946ece77', 'FLUTTER_COMMIT: main'),
        'commit check removed': mutate('test "$actual" = "$FLUTTER_COMMIT" ||', 'true ||'),
        'tag not pinned': mutate('--branch "$FLUTTER_VERSION"', '--branch stable'),
        'lock file not enforced': mutate('flutter pub get --enforce-lockfile', 'flutter pub get'),
        'profile term removed': mutate("needs.profile.outputs.profile == 'flutter' && ", ''),
        'profile gate removed': mutate("needs.profile.outputs.on == 'true' && ", ''),
        'repository fork guard removed': mutate(' && github.event.repository.fork == false', ''),
        'secret': mutate("      CI: '1'", "      CI: '1'\n      FLUTTER_TOKEN: ${{ secrets.FLUTTER_TOKEN }}"),
        'environment': mutate('    permissions:\n      contents: read\n    env:', '    environment: release\n    permissions:\n      contents: read\n    env:'),
        'write permission': mutate('    permissions:\n      contents: read\n    env:', '    permissions:\n      contents: write\n    env:'),
        'unpinned action': mutate('actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd', 'actions/checkout@v5'),
        'credentials kept': mutate('          persist-credentials: false', '          persist-credentials: true'),
        'another action': mutate('      - name: Prepare the project', '      - uses: actions/cache@0000000000000000000000000000000000000000\n\n      - name: Prepare the project'),
        'licences accepted': mutate('flutter config --no-analytics', 'flutter config --no-analytics\n          flutter doctor --android-licenses'),
        'missing artifact is silent': mutate('          if-no-files-found: error', '          if-no-files-found: ignore'),
      };
      for (const [name, text] of Object.entries(mutants)) assert.notDeepEqual(flutterProblems(text, jobId, want, artifact), [], `${jobId}: mutant stays green: ${name}`);
    }
  });

  test('T16b: the gates list flutter, the expo preview and the flutter job never run for the other profile, and a skeleton job is never mistaken for a real one', () => {
    assert.ok(PROFILE_WORKFLOWS['app-build.yml'].includes('flutter') && PROFILE_WORKFLOWS['app-preview.yml'].includes('flutter'));
    assert.equal(APP_BUILD_JOBS.flutter, 'flutter');
    assert.equal(parse(tpl('app-build.yml')).jobs.eas.if.includes("== 'expo'"), true);
    const previewIf = (id) => parse(tpl('app-preview.yml')).jobs[id].if;
    assert.match(previewIf('preview'), /outputs\.profile == 'expo'/);
    assert.match(previewIf('preview-flutter'), /outputs\.profile == 'flutter'/);
  });

  /** What the job `python` of app-build must keep (T17b): the problems of the job, empty = fine. Used on the real file and on mutants. */
  const pythonProblems = (text) => {
    const out = [];
    const wf = parse(text);
    const job = wf.jobs?.python;
    if (!job) return ['no job python'];
    if (job.if !== `\${{ ${EXPECTED_IF['app-build.yml'].python} }}`) out.push('if: the profile gate, the profile term or the fork guard changed');
    if (job.needs !== PROFILE_GATE_JOB) out.push('needs');
    if (JSON.stringify(job.permissions) !== JSON.stringify({ contents: 'read' })) out.push('permissions');
    if (job.environment !== undefined) out.push('environment');
    if (job['runs-on'] !== '__RUNS_ON_HOSTED__' || !(job['timeout-minutes'] <= 15)) out.push('runner or timeout');
    if (/secrets\.|secrets:|GITHUB_TOKEN|github\.token|id-token|pull_request_target|workflow_run/.test(text.replace(/^\s*#.*$/gm, ''))) out.push('secret or token');
    for (const k of Object.keys(job.env ?? {})) if (!['CI', 'PIP_DISABLE_PIP_VERSION_CHECK', 'PYTHON_MINOR'].includes(k)) out.push(`unexpected variable ${k}`);
    const steps = job.steps ?? [];
    for (const st of steps) {
      if (st.uses && !/^actions\/checkout@[0-9a-f]{40}$/.test(st.uses)) out.push(`unexpected or unpinned action ${st.uses}`);
      if (st.run && (st.shell !== 'bash' || /\$\{\{/.test(st.run))) out.push('run step: bash and no expression');
    }
    if (steps[0]?.uses?.split('@')[0] !== 'actions/checkout' || steps[0].with?.['persist-credentials'] !== false) out.push('checkout keeps credentials');
    const runs = steps.filter((x) => x.run).map((x) => x.run).join('\n');
    if (!/^\s*"\$RUNNER_TEMP\/venv\/bin\/pip" install --quiet --require-hashes --no-deps -r requirements\.txt$/m.test(runs)) out.push('install without --require-hashes --no-deps');
    if (/pip3? install(?![^\n]*--require-hashes)/.test(runs) || /--index-url|--extra-index-url|git\+|https?:\/\/[^\s"]*\.(?:whl|tar\.gz)/.test(runs)) out.push('install from outside the hashed lock file');
    if (!/test "\$actual" = "\$PYTHON_MINOR" \|\| \{[^\n]*exit 1; \}/.test(runs) || job.env?.PYTHON_MINOR !== '3.12') out.push('the Python version is not verified');
    for (const cmd of ['ruff check .', 'pytest']) if (!new RegExp(`^\\s*${cmd.replace(/[.]/g, '\\.')}$`, 'm').test(runs)) out.push(`missing command: ${cmd}`);
    if (steps.some((x) => x.uses?.startsWith('actions/upload-artifact') || /twine|publish|deploy|build\b/.test(x.run ?? ''))) out.push('the python job builds, uploads or publishes');
    return out;
  };

  test('T17b: the job python (app-build): runs only for python-data, hosted runner, read-only, no secret / environment / token, no unverified action, tools only from the hashed lock file, ruff + pytest, nothing built or uploaded', () => {
    assert.deepEqual(pythonProblems(tpl('app-build.yml')), []);
    assert.ok(PROFILE_WORKFLOWS['app-build.yml'].includes('python-data'));
    assert.equal(APP_BUILD_JOBS.python, 'python-data');
    assert.match(parse(tpl('app-build.yml')).jobs.profile.if, /"python-data"/, 'the fast path of the gate lists the profile');
    assert.match(tpl('app-build.yml'), /--for=expo,flutter,android-kotlin,ios-swift,python-data/);
    for (const other of ['eas', 'flutter', 'android', 'ios']) assert.doesNotMatch(parse(tpl('app-build.yml')).jobs[other].if, /python-data/, other);
  });

  test('T17b mutations: a range install, a dropped hash requirement, another index, an extra action, a secret, an environment, a write permission, a dropped profile term or fork guard, an artifact upload and an unverified Python each turn the check red', () => {
    const real = tpl('app-build.yml');
    const at = real.indexOf('\n  python:\n');
    assert.ok(at > 0);
    const mutate = (from, to) => { const tail = real.slice(at); assert.ok(tail.includes(from), `mutation anchor: ${from}`); return real.slice(0, at) + tail.replace(from, to); };
    const mutants = {
      'hashes not required': mutate('--quiet --require-hashes --no-deps', '--quiet --no-deps'),
      'dependencies of dependencies resolved': mutate('--quiet --require-hashes --no-deps', '--quiet --require-hashes'),
      'another index': mutate('-r requirements.txt', '-r requirements.txt --extra-index-url https://example.invalid/simple'),
      'a package from the network': mutate('          ruff check .', '          pip install --require-hashes https://example.invalid/x.whl\n          ruff check .'),
      'python version not verified': mutate('test "$actual" = "$PYTHON_MINOR" ||', 'true ||'),
      'another python': mutate("PYTHON_MINOR: '3.12'", "PYTHON_MINOR: '3.13'"),
      'lint dropped': mutate('          ruff check .\n', ''),
      'tests dropped': mutate('          pytest\n', ''),
      'profile term removed': mutate("needs.profile.outputs.profile == 'python-data' && ", ''),
      'profile gate removed': mutate("needs.profile.outputs.on == 'true' && ", ''),
      'repository fork guard removed': mutate(' && github.event.repository.fork == false', ''),
      'secret': mutate("      CI: '1'", "      CI: '1'\n      PYPI_TOKEN: ${{ secrets.PYPI_TOKEN }}"),
      'environment': mutate('    permissions:\n      contents: read\n    env:', '    environment: release\n    permissions:\n      contents: read\n    env:'),
      'write permission': mutate('    permissions:\n      contents: read\n    env:', '    permissions:\n      contents: write\n    env:'),
      'unpinned action': mutate('actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd', 'actions/checkout@v5'),
      'an invented setup action': mutate('      - name: Check the project and Python', '      - uses: actions/setup-python@0000000000000000000000000000000000000000\n\n      - name: Check the project and Python'),
      'credentials kept': mutate('          persist-credentials: false', '          persist-credentials: true'),
      'an artifact is uploaded': real.replace(/\n$/, '') + '\n\n      - uses: actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f\n        with:\n          name: x\n          path: dist\n',
      'light runner': mutate('__RUNS_ON_HOSTED__', '__RUNS_ON_LIGHT__'),
    };
    for (const [name, text] of Object.entries(mutants)) assert.notDeepEqual(pythonProblems(text), [], `mutant stays green: ${name}`);
  });

  test('T17b: the Python job and the Python starter agree (files the job checks, tools it runs, the Python version of pyproject.toml)', async () => {
    const dir = join(new URL('../../..', import.meta.url).pathname, 'templates', 'starter-app', 'python');
    const { readFileSync } = await import('node:fs');
    const py = readFileSync(join(dir, 'pyproject.toml'), 'utf8');
    const job = parse(tpl('app-build.yml')).jobs.python;
    const run = job.steps.filter((x) => x.run).map((x) => x.run).join('\n');
    for (const f of ['pyproject.toml', 'requirements.txt']) { assert.match(run, new RegExp(`test -f ${f.replace('.', '\\.')}`)); assert.ok(readFileSync(join(dir, f), 'utf8').length > 0, f); }
    assert.match(py, new RegExp(`requires-python = ">=${job.env.PYTHON_MINOR.replace('.', '\\.')},<3\\.13"`), 'the version the job verifies is the one the project asks for');
    assert.match(py, /\[tool\.ruff\]/);
    assert.match(py, /\[tool\.pytest\.ini_options\]/);
  });

  test('only the BEGINNER template (deploy adapter pages) renders them; an existing project with another deploy adapter gets no new file', () => {
    const rendered = (o) => {
      const plan = buildPlan(parseProjectConfig(starterConfig({ repo: 'acme/demo', ...o })), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
      assert.deepEqual([plan.errors, plan.missing], [[], []], JSON.stringify(o));
      return plan.files.filter((x) => x.path.startsWith('.github/workflows/')).map((x) => x.path.replace('.github/workflows/', ''));
    };
    const beginner = rendered(BEGINNER);
    for (const f of PROFILE_TEMPLATES) assert.ok(beginner.includes(f), f);
    const none = rendered({ deploy: 'none' });
    for (const f of PROFILE_TEMPLATES) assert.ok(!none.includes(f), `deploy none: ${f}`);
  });
});

// T14g5 (#410): the keepalive job touches the Supabase project with the PUBLISHABLE key from repository variables. No network here: the script of the job runs in bash with a stub `curl`.
describe('T14g5: backend-keepalive keepalive job', () => {
  const stepOf = (text) => parse(text).jobs.keepalive.steps[0];
  /** What the job must keep (empty = fine); used on the real file and on mutants. */
  const keepaliveProblems = (text) => {
    const out = [];
    const job = parse(text).jobs.keepalive;
    const step = job.steps[0];
    if (job.env?.SUPABASE_URL !== '${{ vars.SUPABASE_URL }}' || job.env?.SUPABASE_PUBLISHABLE_KEY !== '${{ vars.SUPABASE_PUBLISHABLE_KEY }}') out.push('values must come from repository variables');
    if (/secrets\./.test(text)) out.push('no secret');
    if (/service_role|sb_secret_|sbp_/.test(text)) out.push('no service key');
    if (!/--max-time \d+/.test(step.run)) out.push('timeout');
    if (!/for attempt in 1 2/.test(step.run)) out.push('two attempts');
    if (!/::notice::[^\n]*\n\s*exit 0/.test(step.run)) out.push('missing variable = notice, green');
    if (!/::error::The Supabase[^\n]*\n\s*exit 1/.test(step.run)) out.push('HTTP error = red with a human sentence');
    if (/\$\{\{/.test(step.run)) out.push('no expression in the script');
    if (step.shell !== 'bash') out.push('bash');
    if (!/\/rest\/v1\//.test(step.run)) out.push('REST endpoint');
    return out;
  };
  /** Runs the step script with the given variables and a stub curl that answers `status` with `body`; returns { code, out, url, headers }. */
  const runScript = (env, status, body = '[]') => {
    const dir = mkdtempSync(join(tmpdir(), 'keepalive-'));
    try {
      const bin = join(dir, 'bin');
      spawnSync('mkdir', ['-p', bin]);
      // stub curl: records its arguments, writes the body to the --output file, prints the status
      writeFileSync(join(bin, 'curl'), `#!/bin/bash\nprintf '%s\\n' "$@" > "${dir}/args.txt"\nwhile [ $# -gt 0 ]; do [ "$1" = --output ] && printf '%s' '${body}' > "$2"; shift; done\nprintf '%s' '${status}'\n`);
      chmodSync(join(bin, 'curl'), 0o755);
      writeFileSync(join(bin, 'sleep'), '#!/bin/bash\nexit 0\n'); // no waiting between the two attempts
      chmodSync(join(bin, 'sleep'), 0o755);
      const r = spawnSync('bash', ['-c', stepOf(tpl('backend-keepalive.yml')).run], { cwd: dir, env: { PATH: `${bin}:${process.env.PATH}`, ...env }, encoding: 'utf8' });
      let args = '';
      try { args = spawnSync('cat', [join(dir, 'args.txt')], { encoding: 'utf8' }).stdout; } catch { /* not called */ }
      return { code: r.status, out: r.stdout, args };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const VARS = { SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co/', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' };

  test('the real file passes every rule', () => assert.deepEqual(keepaliveProblems(tpl('backend-keepalive.yml')), []));

  test('mutations: dropping a protection is caught', () => {
    const real = tpl('backend-keepalive.yml');
    const mutants = [
      real.replace('SUPABASE_PUBLISHABLE_KEY: ${{ vars.SUPABASE_PUBLISHABLE_KEY }}', 'SUPABASE_PUBLISHABLE_KEY: ${{ secrets.SUPABASE_PUBLISHABLE_KEY }}'),
      real.replace('--max-time 20 ', ''),
      real.replace('for attempt in 1 2', 'for attempt in 1'),
      real.replace('exit 0\n          fi', 'exit 1\n          fi'),
      real.replace(/::error::The Supabase project[^\n]*\n\s*exit 1/, 'exit 0'),
    ];
    for (const m of mutants) { assert.notEqual(m, real); assert.notDeepEqual(keepaliveProblems(m), [], 'mutant survived'); }
  });

  test('no variable = a green run with a notice (never a crash, never a request)', () => {
    for (const env of [{}, { SUPABASE_URL: VARS.SUPABASE_URL }, { SUPABASE_PUBLISHABLE_KEY: VARS.SUPABASE_PUBLISHABLE_KEY }]) {
      const r = runScript(env, '200');
      assert.equal(r.code, 0);
      assert.match(r.out, /::notice::Keepalive skipped: set the repository variables SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY/);
      assert.equal(r.args, '', 'no request');
    }
  });

  test('with both variables it calls the REST endpoint of the project with the publishable key only', () => {
    const r = runScript(VARS, '200');
    assert.equal(r.code, 0);
    assert.match(r.args, /^https:\/\/abcdefghijklmnopqrst\.supabase\.co\/rest\/v1\/lists\?select=id&limit=1$/m);
    assert.match(r.args, /^apikey: sb_publishable_test$/m);
    assert.doesNotMatch(r.args, /Authorization/i, 'the key goes in the apikey header only');
  });

  test('the database answering "permission denied" for anon (42501) counts as alive; any other error is red with a human sentence', () => {
    assert.equal(runScript(VARS, '401', '{"code":"42501","message":"permission denied for table lists"}').code, 0);
    for (const status of ['401', '404', '500', '540', '000']) {
      const r = runScript(VARS, status, '{"message":"nope"}');
      assert.equal(r.code, 1, status);
      assert.match(r.out, /::error::The Supabase project did not answer correctly \(last HTTP status: \d+\)\. Check: 1\) the project is not paused/);
    }
  });

  test('a SUPABASE_URL that is not https is refused before any request', () => {
    const r = runScript({ ...VARS, SUPABASE_URL: 'http://example.com' }, '200');
    assert.equal(r.code, 1);
    assert.match(r.out, /must start with https:\/\//);
    assert.equal(r.args, '');
  });
});
