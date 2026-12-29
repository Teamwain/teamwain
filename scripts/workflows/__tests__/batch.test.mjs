// T2g3a: structure of the batch gate workflows (teamwain-batch.yml, teamwain-batch-gate.yml) and its wiring in the captain (job `batch` of teamwain-captain-after.yml, `--batch` of the plan).
// The upstream workflow tests of batch-workflow.test.mjs are re-pointed here (`// parity: <upstream test name>`); the generic rules (events, repository guard, permissions = upstream job by job,
// secrets only where upstream reads them, environments, run-task coverage of every upstream CLI call) are in captain.test.mjs, which covers these two files too (CAPTAIN_PORTS).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_PROBES } from '#core/train/batch-bisect.mjs';
import { ACTIONS_DIR, REPO, UPSTREAM_WF, WF_DIR, effectivePermissions, jobsOf, read, runBlocks, stripComments, usesOf, SKIP_NO_UPSTREAM , readUp } from './wf-helpers.mjs';

const wf = (f) => read(join(WF_DIR, f));
const BATCH = 'teamwain-batch.yml';
const GATE = 'teamwain-batch-gate.yml';
const AFTER = 'teamwain-captain-after.yml';
const CAPTAIN = 'teamwain-lib-captain.yml';
const SHIP = 'teamwain-ship-one.yml';
const job = (f, id) => jobsOf(wf(f))[id];
const code = (f) => stripComments(wf(f));
const SLOTS = Array.from({ length: 8 }, (_, i) => `slot${i + 1}`);

/** Evaluates the `if:` of a job of the captain-after workflow for given inputs (always() = true, schedule event, the repository equals the guard). Tiny, only for the expressions used there. */
function evalIf(block, inputs) {
  const raw = /^ {4}if: \$\{\{ (.*) \}\}$/m.exec(block)?.[1];
  assert.ok(raw, 'the job has an if');
  const expr = raw.replace(/always\(\)/g, 'true');
  return Boolean(new Function('github', 'inputs', 'fromJSON', `return (${expr});`)({ event_name: 'schedule', repository: 'o/r', event: { repository: { full_name: 'o/r', fork: false } } }, { repo: 'o/r', ...inputs }, JSON.parse));
}

describe('captain wiring: batch mode on / off', () => {
  // parity: kapitán BEZ CAPTAIN_BATCH je shodný s masterem: po odstranění dávkových doplňků vznikne přesně snímek
  test('without the batch mode (batch != true) the serial flow is as before: slots run, no batch job; with it no slot runs and the batch does (dry run never)', () => {
    const j = jobsOf(wf(AFTER));
    const base = { order: '[11,12,13]', workflows: '[]', window: 'noon', tap: '' };
    for (const dry of ['false', 'true']) {
      for (const batch of ['false', '', undefined]) {
        const inputs = { ...base, dry, ...(batch === undefined ? {} : { batch }) };
        assert.equal(evalIf(j.batch, inputs), false, `batch=${batch} dry=${dry}: no batch job`);
        for (const [i, s] of SLOTS.entries()) assert.equal(evalIf(j[s], inputs), dry === 'false' && i < 3, `batch=${batch} dry=${dry}: ${s}`);
        assert.equal(evalIf(j.report, inputs), true, 'the captain always reports without the batch');
      }
      const on = { ...base, dry, batch: 'true' };
      for (const s of SLOTS) assert.equal(evalIf(j[s], on), false, `batch=true dry=${dry}: ${s} does not run`);
      assert.equal(evalIf(j.batch, on), dry === 'false', `batch=true dry=${dry}: the batch runs only live`);
      assert.equal(evalIf(j.report, on), dry === 'true', 'the batch posts its own summary live; a dry run is reported by the captain');
    }
    // nothing to merge (empty order) = no batch job even with the mode on
    assert.equal(evalIf(j.batch, { ...base, dry: 'false', batch: 'true', order: '[]' }), false);
    // only the exact value `true` switches it on (a fail closed switch): any other string keeps the serial flow
    for (const odd of ['TRUE', 'yes', '1', ' true']) assert.equal(evalIf(j.batch, { ...base, dry: 'false', batch: odd }), false, odd);
  });
  test('the serial slots do not depend on anything else than the plan output `batch`; the repository variable is read by the plan only', () => {
    assert.equal((code(AFTER).match(/vars\./g) ?? []).length, 0, 'teamwain-captain-after.yml reads no repository variable');
    assert.equal((code(CAPTAIN).match(/vars\.CAPTAIN_BATCH/g) ?? []).length, 2, 'the plan: env BATCH (warning about an odd value) + the argument');
    for (const f of [BATCH, GATE, SHIP]) assert.doesNotMatch(code(f), /CAPTAIN_BATCH/, f);
  });
  // parity: kapitán: dávkové doplňky jsou přesně tyto — 8 slotů, plán, job batch, souhrn (a nic jiného neodkazuje na CAPTAIN_BATCH)
  test('the batch additions of the captain are exactly these: 8 slots, the plan, the job batch, the summary (+ after_merge result); the job workflows does not depend on the switch', () => {
    const j = jobsOf(wf(AFTER));
    assert.equal((code(AFTER).match(/inputs\.batch/g) ?? []).length, 8 + 1 + 1, '8 slots + batch (if) + report (if)');
    for (const s of SLOTS) {
      assert.match(/^ {4}if: (.*)$/m.exec(j[s])[1], /&& inputs\.batch != 'true' \}\}$/, `${s}: the serial flow only without the switch`);
      assert.match(j[s], /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-ship-one\.yml@v0/);
    }
    const b = j.batch;
    assert.match(b, /if: .*inputs\.batch == 'true'/);
    assert.match(b, /inputs\.dry != 'true'/, 'a dry run never starts the batch (inputs.dry = output of the guard)');
    assert.match(b, /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-batch\.yml@v0/);
    assert.doesNotMatch(stripComments(b), /workflows:\s*write/, 'the captain never has the workflows right');
    assert.doesNotMatch(/needs:.*/.exec(j.report)?.[0] ?? '', /batch/, 'the summary of the captain does not wait for the batch (it has its own summary)');
    assert.match(j.report, /dry == 'true'/, 'a dry run is reported by the captain summary even in the batch mode');
    assert.match(j.after_merge, /BATCH_RESULT: \$\{\{ needs\.batch\.result \}\}/);
    assert.match(j.after_merge, /needs: \[slot1, slot2, slot3, slot4, slot5, slot6, slot7, slot8, workflows, batch\]/);
    assert.match(code(CAPTAIN), /batch: \$\{\{ steps\.p\.outputs\.batch \}\}/);
    assert.match(code(CAPTAIN), /batch: \$\{\{ needs\.plan\.outputs\.batch \}\}/);
  });
  // parity: kapitán: plán dostane --batch jen z proměnné (nenastavená = prázdný řetězec = žádný argument)
  test('the plan gets --batch only from the exact value of the variable CAPTAIN_BATCH (unset / anything else = empty string = no argument); the odd value is reported through env BATCH', () => {
    const plan = job(CAPTAIN, 'plan');
    assert.match(plan, /BATCH: \$\{\{ vars\.CAPTAIN_BATCH \}\}/);
    assert.match(plan, /\$\{\{ vars\.CAPTAIN_BATCH == 'true' && '--batch' \|\| '' \}\}/);
    assert.match(plan, /task: captain-plan/);
    // the plan declares its `batch` output and the run-task action hands it over
    assert.match(plan, /batch: \$\{\{ steps\.p\.outputs\.batch \}\}/);
    assert.match(read(join(ACTIONS_DIR, 'run-task', 'action.yml')), /\n {2}batch:\n {4}description: [^\n]*\n {4}value: \$\{\{ steps\.run\.outputs\.batch \}\}/);
  });
  // parity: CAPTAIN-WF-1 (Z) beze změny: job `workflows` má stejnou podmínku a volá release-ship-one s workflows: true; navíc čeká na `batch`
  test('CAPTAIN-WF-1 unchanged: the job workflows has the same condition, calls ship-one with workflows: true and now also waits for `batch`; a PR with workflows never goes through the batch', () => {
    const w = job(AFTER, 'workflows');
    assert.match(w, /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-ship-one\.yml@v0/);
    assert.match(w, /workflows: true/);
    assert.match(w, /needs: \[slot1, slot2, slot3, slot4, slot5, slot6, slot7, slot8, batch\]/);
    assert.doesNotMatch(/^ {4}if: .*$/m.exec(w)[0], /batch/, 'the condition of the workflows path does not depend on the switch');
    assert.doesNotMatch(code(AFTER).replace(job(AFTER, 'batch'), ''), /teamwain-batch/, 'only the job batch calls the batch');
    assert.match(job(AFTER, 'report'), /needs: \[slot1, slot2, slot3, slot4, slot5, slot6, slot7, slot8, workflows\]/, 'the summary still waits for workflows');
    assert.deepEqual(effectivePermissions(wf(AFTER)).batch, { contents: 'write', 'pull-requests': 'write', issues: 'write', statuses: 'write', checks: 'read', actions: 'read' });
  });
});

describe('the gate of the batch (teamwain-batch-gate.yml)', () => {
  // parity: brána dávky: contents: read, žádný token se zápisem, žádný github.token / GH_TOKEN, checkouty bez uložených přihlašovacích údajů
  test('contents: read, no write token, no github.token / GH_TOKEN, no secret, no environment; the checkout keeps no credentials; only workflow_call', () => {
    const c = code(GATE);
    assert.match(c, /^permissions: \{\}$/m);
    assert.deepEqual(effectivePermissions(wf(GATE)), { gate: { contents: 'read' } });
    assert.doesNotMatch(c, /github\.token|GITHUB_TOKEN|GH_TOKEN/, 'no github.token in the gate');
    assert.doesNotMatch(c, /\bsecrets\.|environment:|\bwrite\b|\badmin\b/, 'no secret, no environment, no write right');
    const checkouts = [...c.matchAll(/uses: actions\/checkout@[0-9a-f]{40}\n((?: {8}.*\n)+)/g)];
    assert.equal(checkouts.length, 1);
    for (const m of checkouts) assert.match(m[1], /persist-credentials: false/);
    assert.match(c, /runs-on: \$\{\{ fromJSON\(inputs\.gate-runs-on\) \}\}/, 'the runner of the gate comes from runners.gate, never a literal label');
    assert.match(c, /^on:\n {2}workflow_call:/m);
    assert.doesNotMatch(c, /\n {2}(push|pull_request|pull_request_target|schedule|workflow_dispatch):/, 'only workflow_call');
    assert.equal(c.split('\n').filter((l) => /^\s+secrets:/.test(l)).length, 0, 'the gate declares no secret');
  });
  // parity: brána dávky: vstupy (inputs.*) se nikdy nevkládají přímo do shellu (jen ref / env / name)
  test('inputs never go into a shell (`run:`) and never into `args`; only ref / with / env', () => {
    for (const line of code(GATE).split('\n').filter((l) => l.includes('${{ inputs.'))) {
      assert.match(line, /^\s*(ref|WANT_SHA|LABEL|PREPARED_KIND|default-branch|install-command|prepare-command|node-path|runs-on):\s/, `input in a forbidden place: ${line.trim()}`);
    }
    for (const body of runBlocks(wf(GATE))) assert.doesNotMatch(body, /\$\{\{/, 'no expression in run:');
    assert.doesNotMatch(code(GATE), /args:|format\('--/, 'the gate passes no argument built from an expression');
  });
  test('no dependency cache (not carried over: upstream actions/cache@v4 is not pinned to a SHA, the path list is product specific); the tree is printed BEFORE the code of the PR', () => {
    assert.doesNotMatch(code(GATE), /actions\/cache|hashFiles/);
    const c = code(GATE);
    assert.ok(c.indexOf('name: Tree of the batch') > 0 && c.indexOf('name: Tree of the batch') < c.indexOf('name: check:full'), 'the tree is printed before check:full');
    assert.ok(c.indexOf('id: kind') < c.indexOf('name: check:full'), 'the class is made before the PR code');
    // the outputs come only from steps before the step with the PR code (GITHUB_OUTPUT is per step); the only step after is check:full (gate-run)
    assert.match(c, /kind: \$\{\{ steps\.kind\.outputs\.kind \}\}\n {6}tree: \$\{\{ steps\.tree\.outputs\.tree \}\}/);
    assert.equal(c.slice(c.indexOf('name: check:full')).split('\n- name:').length, 1);
    assert.match(c, /WANT_SHA: \$\{\{ inputs\.sha \}\}/);
    assert.match(c, /\[ "\$HEAD_SHA" != "\$WANT_SHA" \]/, 'the checkout must give exactly the requested commit');
  });
  // parity: brána dávky: klasifikátor třídy je z origin/master (git archive), ne z checkoutu dávky
  test('the class comes from the trusted classifier of the default branch (trusted-classify, git archive), never from the checkout of the batch; docs only when both views agree', () => {
    const c = code(GATE);
    assert.match(c, /id: cls\n {8}uses: teamwain\/teamwain\/actions\/trusted-classify@v0\n {8}with:\n {10}default-branch: \$\{\{ inputs\.default-branch \}\}/);
    assert.match(c, /if \[ "\$PREPARED_KIND" = docs \] && \[ "\$GIT_KIND" = docs \]; then KIND=docs; fi/);
    assert.match(read(join(ACTIONS_DIR, 'trusted-classify', 'action.yml')), /trusted-project --ref "refs\/remotes\/origin\/\$BASE_BRANCH"/);
  });
  // parity: DLUH-121 (#1179) + DLUH-163 (#1287): obě brány volají runner z masteru s --retry-failed (i u třídy docs)
  test('both gates (batch, ship-one) run the TRUSTED copy through actions/gate-run with --retry-failed (also for the class docs) and never `npm run check:full` from the PR tree', () => {
    const a = stripComments(read(join(ACTIONS_DIR, 'gate-run', 'action.yml')));
    assert.match(a, /flags=\(--full --gate --root "\$PWD" --no-sibling --no-emulator --retry-failed\)/);
    assert.match(a, /if \[ "\$GATE_KIND" = docs \]; then flags\+=\(--docs-only\)/);
    for (const f of [GATE, SHIP]) {
      assert.match(code(f), /name: check:full\n {8}uses: teamwain\/teamwain\/actions\/gate-run@v0\n {8}with:\n {10}default-branch: \$\{\{ inputs\.default-branch \}\}\n {10}kind: \$\{\{ steps\.kind\.outputs\.kind \}\}/, f);
      assert.doesNotMatch(code(f), /npm run check:full|local-checks/, `${f}: no check:full from the tree of the PR`);
    }
    // the gate-run gets the install / prepare command and the root-owned Node from the inputs of the caller, never from the PR
    assert.match(code(GATE), /install-command: \$\{\{ inputs\.install-command \}\}\n {10}prepare-command: \$\{\{ inputs\.prepare-command \}\}\n {10}node-path: \$\{\{ inputs\.gate-node \}\}/);
  });
});

describe('the orchestration of the batch (teamwain-batch.yml)', () => {
  // parity: release-batch.yml: jen workflow_call, žádné právo workflows, žádné secrets: inherit, brány jen přes release-batch-gate.yml s contents: read
  test('only workflow_call, no workflows right, no `secrets: inherit`, the gates only through teamwain-batch-gate.yml with contents: read and no secret (the bisecting allows as many probes as the core does)', () => {
    const c = code(BATCH);
    assert.match(c, /^on:\n {2}workflow_call:/m);
    assert.doesNotMatch(c, /\n {2}(push|pull_request|pull_request_target|schedule|workflow_dispatch):/);
    assert.doesNotMatch(c, /\bworkflows:\s*write/, 'the right workflows is never granted');
    assert.doesNotMatch(c, /secrets: inherit/, 'secrets by name');
    const j = jobsOf(wf(BATCH));
    const gates = Object.keys(j).filter((k) => /^gate\d$/.test(k));
    assert.deepEqual(gates, ['gate0', 'gate1', 'gate2', 'gate3']);
    assert.equal(gates.length - 1, MAX_PROBES, 'as many probes as the bisecting allows');
    for (const g of gates) {
      assert.match(j[g], /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-batch-gate\.yml@v0/);
      assert.deepEqual(effectivePermissions(wf(BATCH))[g], { contents: 'read' }, `${g}: only contents: read`);
      assert.doesNotMatch(j[g], /secrets/, `${g}: no secret goes to the gate`);
    }
    assert.deepEqual(usesOf(wf(BATCH)).filter((u) => u.includes('/.github/workflows/')).sort(), Array(4).fill('teamwain/teamwain/.github/workflows/teamwain-batch-gate.yml@v0'));
  });
  // parity: release-batch.yml: kód z PR neběží nikde mimo bránu (řídicí joby: ubuntu-24.04 / CTL_RUNS_ON, checkout jen master, bez npm / cache / pm-arm64)
  test('PR code runs nowhere outside the gate (control jobs: GitHub-hosted or the control runner from inputs, checkout of the default branch only, no npm / cache, no literal self-hosted label)', () => {
    const CTL = new Set(['decide0', 'decide1', 'decide2', 'report']);
    const j = jobsOf(wf(BATCH));
    for (const [id, body] of Object.entries(j)) {
      if (/^gate\d$/.test(id)) continue;
      const c = stripComments(body);
      if (CTL.has(id)) assert.match(c, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}/, `${id}: the control runner from the input`);
      else assert.match(c, id === 'finish' ? /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-hosted\) \}\}\n/ : /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-light\) \}\}\n/, `${id}: GitHub-hosted`);
      assert.doesNotMatch(c, /self-hosted|pm-arm64|pm-ctl/, `${id}: no literal runner`);
      assert.doesNotMatch(c, /\b(npm|npx|yarn|pnpm)\b|actions\/cache|gate-run/, `${id}: no installs, no cache, no gate`);
      for (const m of c.matchAll(/ref:\s*(.+)/g)) assert.equal(m[1].trim(), '${{ inputs.default-branch }}', `${id}: checkout of the default branch only`);
      assert.doesNotMatch(c, /head\.sha|head_sha|github\.head_ref|event\.pull_request/, `${id}: no reference to the head of a PR`);
    }
    // only prepare and finish write; decide* and report read; the stamp is written by finish only
    for (const id of ['decide0', 'decide1', 'decide2', 'report']) assert.deepEqual(effectivePermissions(wf(BATCH))[id], { contents: 'read' }, id);
    assert.equal(effectivePermissions(wf(BATCH)).prepare.contents, 'write');
    assert.equal(effectivePermissions(wf(BATCH)).finish.statuses, 'write');
    assert.equal(effectivePermissions(wf(BATCH)).prepare.statuses, undefined, 'the stamp is written in finish');
    assert.equal(effectivePermissions(wf(BATCH)).verify.contents, 'read');
  });
  // parity: release-batch.yml: výsledky bran jdou do decide / finish pod správnými klíči (G0, P1..P3 ↔ gate0..gate3)
  test('the results of the gates go to decide / finish under the right keys (G0, P1..P3 <-> gate0..gate3); the next gate only when the decision said `probe`; a cancelled run merges nothing', () => {
    const j = jobsOf(wf(BATCH));
    for (const [k, g] of [['G0', 'gate0'], ['P1', 'gate1'], ['P2', 'gate2'], ['P3', 'gate3']]) {
      for (const [what, expr] of [['RESULT', 'result'], ['KIND', 'outputs.kind'], ['TREE', 'outputs.tree']]) {
        assert.match(j.finish, new RegExp(`${k}_${what}: \\$\\{\\{ needs\\.${g}\\.${expr.replace('.', '\\.')} \\}\\}`), `finish: ${k}_${what}`);
      }
    }
    assert.match(j.decide0, /args: --upto 0 --github-output/); assert.match(j.decide1, /args: --upto 1 --github-output/); assert.match(j.decide2, /args: --upto 2 --github-output/);
    assert.match(j.decide1, /P1_RESULT: \$\{\{ needs\.gate1\.result \}\}/);
    assert.match(j.decide2, /P2_RESULT: \$\{\{ needs\.gate2\.result \}\}/);
    assert.doesNotMatch(j.decide1, /P2_RESULT/, 'decide1 does not know probe 2 yet');
    assert.match(j.gate1, /needs\.decide0\.outputs\.state == 'probe'/);
    assert.match(j.gate2, /needs\.decide1\.outputs\.state == 'probe'/);
    assert.match(j.gate3, /needs\.decide2\.outputs\.state == 'probe'/);
    assert.match(j.finish, /!cancelled\(\)/, 'a cancelled run merges nothing');
    // the tested commit of a gate: the tip from the manifest, then the sha chosen by the previous decision (never anything else)
    assert.match(j.gate0, /sha: \$\{\{ fromJSON\(needs\.prepare\.outputs\.manifest\)\.tip \}\}/);
    for (const [g, d] of [['gate1', 'decide0'], ['gate2', 'decide1'], ['gate3', 'decide2']]) assert.match(j[g], new RegExp(`sha: \\$\\{\\{ needs\\.${d}\\.outputs\\.sha \\}\\}`), g);
  });
  // parity: skripty sloučení a rozhodnutí nespouští procesy (žádný child_process): kód z PR se v nich spustit nedá
  test('the scripts of the merge and the decision start no process (no child_process): PR code cannot be started from them', () => {
    const files = ['core/train/batch-finish.mjs', 'core/train/cli/batch-finish.mjs', 'core/train/cli/batch-decide.mjs', 'core/train/cli/batch-report.mjs', 'core/train/batch-manifest.mjs', 'core/train/batch-bisect.mjs', 'core/train/batch-plan.mjs', 'core/messages/batch.mjs'];
    for (const f of files) {
      assert.ok(existsSync(join(REPO, f)), `${f} exists`);
      const t = stripComments(read(join(REPO, f)));
      assert.doesNotMatch(t, /child_process|execSync|spawnSync|execFile|\bspawn\(/, `${f}: no process`);
      assert.doesNotMatch(t.replace(/await import\('node:fs'\)/g, ''), /import\(.*\)|eval\(|new Function/, `${f}: no dynamic code`);
    }
  });
  // parity: žádný soubor dávky nepřidává právo workflows ani nepouští kód z PR přes npm
  test('no file of the batch grants the right workflows or runs PR code through npm', () => {
    for (const f of [BATCH, GATE]) assert.doesNotMatch(wf(f), /^\s*workflows:\s*write/m, f);
    for (const f of [BATCH, GATE]) assert.doesNotMatch(code(f).replace(/install-command[^\n]*/g, ''), /\bnpm (ci|install|run)\b/, `${f}: npm only as the install command of the project given to gate-run`);
  });
  test('the secrets: the approval key only in verify, WORKFLOWS_TOKEN only in push_wf and finish (environment of the workflows), the notification secrets only in finish and report; the manifest is not signed (as upstream)', () => {
    const j = jobsOf(wf(BATCH));
    const where = (re) => Object.keys(j).filter((id) => re.test(stripComments(j[id])));
    assert.deepEqual(where(/secrets\.APPROVAL_HMAC_KEY/), ['verify']);
    assert.deepEqual(where(/secrets\.WORKFLOWS_TOKEN/), ['push_wf', 'finish']);
    assert.deepEqual(where(/secrets\.NOTIFY_BOT_TOKEN/), ['finish', 'report']);
    for (const id of ['verify', 'push_wf', 'finish']) assert.match(j[id], /environment: \$\{\{ inputs\.workflows-environment \}\}/, id);
    assert.match(j.report, /environment: \$\{\{ inputs\.notify-environment \}\}/);
    assert.doesNotMatch(code(BATCH), /DOCS_VERIFY_TOKEN|MANIFEST_SIG|manifest_sig|sign/i, 'no DOCS_VERIFY_TOKEN, no manifest signature (upstream has none)');
    assert.match(code(BATCH), /^ {6}WORKFLOWS_TOKEN: \{ required: false \}$/m);
  });
  test('the third-party actions are pinned to a full SHA (the bundle is passed between prepare and push_wf by upload / download-artifact); the teamwain refs are one `@v0`', () => {
    for (const f of [BATCH, GATE]) for (const u of usesOf(wf(f))) {
      if (u.startsWith('teamwain/teamwain/')) assert.match(u, /@v0$/, `${f}: ${u}`);
      else assert.match(u, /@[0-9a-f]{40}$/, `${f}: ${u}`);
    }
    assert.match(code(BATCH), /actions\/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f/);
    assert.match(code(BATCH), /actions\/download-artifact@37930b1c2abaa49bbe596cd826c3c89aef350131/);
  });
  test('every upstream `node scripts/release/X` of release-batch.yml is a run-task in the port; the output of the batch workflow is the result of finish; the gate stays out of the captain permissions race (finish reads jobs of the run)', { skip: SKIP_NO_UPSTREAM }, () => {
    const upstream = readUp(join(UPSTREAM_WF, 'release-batch.yml'));
    const expect = { 'captain-review': 'captain-review', 'batch-prepare': 'batch-prepare', 'batch-push-wf': 'batch-push-wf', 'batch-decide': 'batch-decide', 'batch-finish': 'batch-finish', 'batch-report': 'batch-report' };
    const called = [...stripComments(upstream).matchAll(/node scripts\/release\/([a-z-]+)\.mjs/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(called)].sort(), Object.keys(expect).sort());
    const named = [...code(BATCH).matchAll(/^\s+task:\s*(\S+)/gm)].map((m) => m[1]);
    for (const t of Object.values(expect)) assert.ok(named.includes(t), t);
    assert.match(code(BATCH), /outputs: \{ result: \{ value: '\$\{\{ jobs\.finish\.outputs\.result \}\}' \} \}/);
    assert.match(job(BATCH, 'verify'), /task: captain-review\n {10}args: --batch --github-output/);
    assert.match(job(BATCH, 'finish'), /actions: read/);
  });
});
