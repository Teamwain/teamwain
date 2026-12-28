// T109 (#1239): every `$NAME` a `run:` step reads must come from somewhere. The captain asked for the issues of the platform brake with `$BRAKE_LABEL`, which only
// another job had in its `env`: an empty label lists ALL open issues, so any open issue stopped the train. A text match of the command cannot see that.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { WF_DIR } from './wf-helpers.mjs';
import { assignedIn, exportedBy, scanShell } from './shell-vars.mjs';

const read = (f) => readFileSync(join(WF_DIR, f), 'utf8');
const CAPTAIN = 'teamwain-lib-captain.yml';
const WINDOW = 'teamwain-lib-window.yml';

/** Set by GitHub, the image of the hosted runner or bash itself. */
const PROVIDED = /^(?:GITHUB_\w+|RUNNER_\w+|CI|HOME|PATH|USER|PWD|OLDPWD|RANDOM|SECONDS|LINENO|IFS|HOSTNAME|BASH\w*|PIPESTATUS|OPTARG|OPTIND|EUID|UID|PPID|REPLY|ACTIONS_ID_TOKEN_REQUEST_(?:TOKEN|URL)|JAVA_HOME_21_X64)$/;

/** Set for the later steps of the job by an action. */
const BY_ACTION = [[/^google-github-actions\/auth@/, ['GOOGLE_APPLICATION_CREDENTIALS']]];

/** `job / step: $NAME` for every variable of a bash step that nothing sets. */
export function unsetVars(text) {
  const wf = parse(text);
  const out = [];
  for (const [id, job] of Object.entries(wf.jobs ?? {})) {
    const fromEarlier = new Set();
    for (const [n, step] of (job.steps ?? []).entries()) {
      for (const [action, names] of BY_ACTION) if (action.test(step.uses ?? '')) for (const v of names) fromEarlier.add(v);
      if (typeof step.run !== 'string') continue;
      const shell = step.shell ?? job.defaults?.run?.shell ?? wf.defaults?.run?.shell ?? 'bash';
      if (!/^(?:bash|sh)\b/.test(shell)) continue;
      const { reads, code } = scanShell(step.run);
      const known = new Set([...Object.keys(wf.env ?? {}), ...Object.keys(job.env ?? {}), ...Object.keys(step.env ?? {}), ...assignedIn(code), ...fromEarlier]);
      for (const v of reads) if (!known.has(v) && !PROVIDED.test(v)) out.push(`${id} / ${step.name ?? step.id ?? n}: $${v}`);
      for (const v of exportedBy(step.run)) fromEarlier.add(v);
    }
  }
  return out;
}

describe('variables of the run steps', () => {
  const files = readdirSync(WF_DIR).filter((f) => /^teamwain-.*\.yml$/.test(f)).sort();

  test('the captain and the window are among the checked files', () => {
    for (const f of [CAPTAIN, WINDOW]) assert.ok(files.includes(f), f);
  });

  for (const f of files) test(`${f}: every variable a step reads is set`, () => assert.deepEqual(unsetVars(read(f)), []));

  test('mutation: without BRAKE_LABEL in the env of its step the captain and the window are red', () => {
    for (const [f, step] of [[CAPTAIN, 'guard'], [WINDOW, 'guard']]) {
      const text = read(f);
      const without = text.replace(/^ +BRAKE_LABEL: \$\{\{ inputs\.brake-label \}\}\n/m, '');
      assert.notEqual(without, text, f);
      assert.deepEqual(unsetVars(without), [`${step} / Collect context for the window guard: $BRAKE_LABEL`], f);
    }
  });

  test('the env of ANOTHER job does not count (the original mistake)', () => {
    const line = '          BRAKE_LABEL: ${{ inputs.brake-label }}\n';
    const watched = '          WATCHED: ${{ inputs.window-workflow }} ${{ inputs.ship-workflows }}\n';
    const text = read(CAPTAIN).replace(line, '').replace(watched, watched + line); // the first WATCHED belongs to deploy_busy
    assert.deepEqual(unsetVars(text), ['guard / Collect context for the window guard: $BRAKE_LABEL']);
  });

  test('the captain refuses an empty or invalid brake label before it asks for the issues, as the window does', () => {
    const check = `case "$BRAKE_LABEL" in ''|*[!A-Za-z0-9._\\ :-]*) echo "::error::invalid brake-label"; exit 1 ;; esac`;
    for (const f of [CAPTAIN, WINDOW]) {
      const { run } = parse(read(f)).jobs.guard.steps.find((s) => s.id === 'ctx');
      assert.ok(run.includes(check), f);
      assert.ok(run.indexOf(check) < run.indexOf('gh api'), f);
    }
    assert.doesNotMatch(JSON.stringify(parse(read(CAPTAIN)).jobs.deploy_busy), /BRAKE_LABEL/);
  });
});

describe('the scanner of shell variables', () => {
  const reads = (s) => [...scanShell(s).reads].sort();
  const assigns = (s) => [...assignedIn(scanShell(s).code)].sort();

  test('reads: plain, in double quotes, in $( ), in an unquoted heredoc', () => {
    assert.deepEqual(reads('echo $A "x $B" "$(gh api "$C" --jq \'.[$no]\')" ${D%/} "it\'s $E"'), ['A', 'B', 'C', 'D', 'E']);
    assert.deepEqual(reads('cat <<EOF\n$A it\'s\nEOF\necho "$B"'), ['A', 'B']);
    assert.deepEqual(reads('x="$(case "$A" in a) echo "$B" ;; esac)"'), ['A', 'B']);
  });

  test('does not read: single quotes, comments, escapes, quoted heredoc, expressions, a default', () => {
    assert.deepEqual(reads("awk '{print $x}' # $c\necho \\$e \"\\$f\" ${{ env.G }} \"${H:-}\" $1 $? $@"), []);
    assert.deepEqual(reads("cat <<'EOF'\n$A\nEOF\necho \"$B\""), ['B']);
  });

  test('assigns: X=, for, read, mapfile; text in quotes is no assignment', () => {
    assert.deepEqual(assigns('A=1; for b in x; do :; done; while read -r c d; do :; done; mapfile -t e < f; g+=(1)'), ['A', 'b', 'c', 'd', 'e', 'g']);
    assert.deepEqual(assigns('echo "A=$A" \'B=1\''), []);
  });

  test('a variable written to GITHUB_ENV is known only to the later steps', () => {
    assert.deepEqual([...exportedBy('{ echo "A=$x"; echo "B=1"; } >> "$GITHUB_ENV"\necho "C=1" >> "$GITHUB_OUTPUT"')], ['A', 'B']);
    const wf = (steps) => JSON.stringify({ jobs: { j: { steps } } });
    const [set, use] = [{ name: 'set', run: 'echo "A=1" >> "$GITHUB_ENV"' }, { name: 'use', run: 'echo "$A"' }];
    assert.deepEqual(unsetVars(wf([set, use])), []);
    assert.deepEqual(unsetVars(wf([use, set])), ['j / use: $A']);
  });
});
