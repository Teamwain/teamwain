// Parity port of the self-test of upstream scripts/release/__tests__/trust-roots-keys.test.mjs @ 8de3c40 (AUDIT-BRANA-1C, #2016): every script a workflow runs in a step that holds the approval key
// or the workflows token must be in riskB.trustClosure. The line-based scanner is pure (no js-yaml) and is self-tested on a synthetic workflow.
// Port: the secret names are the teamwain ones (hmacSecret / secret of core/train/names.mjs); the part of the upstream test that scans the real workflows against the real
// trustClosure of the upstream product is its own data (docs/testy-parita-vynechano.json) - a project runs that scan over its own workflows and release-train data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TRAIN_NAMES } from '#core/train/names.mjs';

const KEY_RE = new RegExp(`\\$\\{\\{\\s*secrets\\.(${DEFAULT_TRAIN_NAMES.hmacSecret}|${DEFAULT_TRAIN_NAMES.secret})\\s*\\}\\}`);
const NODE_RE = /\bnode\s+(?:-\S+\s+)*["']?[^\s"']*?(scripts\/[\w./-]+\.mjs)/g;

const indent = (l) => l.match(/^ */)[0].length;
/** Splits lines[start, end) into sibling blocks at the indentation of the first line matching `isHead`. */
function blocks(lines, start, end, isHead) {
  const out = []; let level = -1;
  for (let i = start; i < end; i++) {
    const l = lines[i]; if (!l.trim()) continue;
    if (level < 0 && isHead(l)) level = indent(l);
    if (level < 0) continue;
    if (indent(l) < level) { if (out.length) out.at(-1).e = i; break; }
    if (indent(l) === level && isHead(l)) { if (out.length) out.at(-1).e = i; out.push({ s: i, e: end }); }
  }
  return out;
}

/** Steps holding a key (workflow, job or step env) → [{ job, scripts, run }]. */
export function keySteps(yamlText) {
  const lines = yamlText.split('\n').map((l) => l.replace(/(^|\s)#.*$/, ''));
  const jobsAt = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (jobsAt < 0) return [];
  const wfKey = KEY_RE.test(lines.slice(0, jobsAt).join('\n'));
  const out = [];
  for (const job of blocks(lines, jobsAt + 1, lines.length, (l) => /^\s+[\w-]+:\s*$/.test(l))) {
    const jl = lines.slice(job.s, job.e); const stepsAt = jl.findIndex((l) => /^\s+steps:\s*$/.test(l));
    if (stepsAt < 0) continue;
    const jobKey = wfKey || KEY_RE.test(jl.slice(0, stepsAt).join('\n'));
    for (const st of blocks(lines, job.s + stepsAt + 1, job.e, (l) => /^\s*- /.test(l))) {
      const text = lines.slice(st.s, st.e).join('\n');
      if (!jobKey && !KEY_RE.test(text)) continue;
      out.push({ job: lines[job.s].trim().replace(/:$/, ''), scripts: [...text.matchAll(NODE_RE)].map((m) => m[1]), run: /\brun:/.test(text) });
    }
  }
  return out;
}

/** Violations: key-holding step runs a script outside the closure. */
export function outsideClosure(files, closure) {
  const inCore = new Set(closure); const bad = [];
  for (const [name, text] of files) for (const s of keySteps(text)) for (const f of s.scripts) if (!inCore.has(f)) bad.push(`${name} › ${s.job}: ${f}`);
  return bad;
}

test('#2016 sebetest skeneru: syntetický workflow (klíč v kroku, v jobu, v komentáři, bez klíče)', () => {
  const wf = [
    'name: x', 'on: workflow_dispatch', 'jobs:',
    '  a:', '    runs-on: ubuntu-latest', '    steps:',
    '      - uses: actions/checkout@v4',
    '      - name: with key', '        env:', '          TEAMWAIN_APPROVAL_HMAC_KEY: ${{ secrets.TEAMWAIN_APPROVAL_HMAC_KEY }}',
    '        run: node "$M/scripts/x/outside.mjs" --flag', '      - run: node scripts/x/nokey.mjs',
    '  b:', '    environment: captain-workflows', '    env:', '      T: ${{ secrets.TEAMWAIN_WORKFLOWS_TOKEN }}', '    steps:',
    '      - run: |', '          node --no-warnings scripts/x/job.mjs', '  c:', '    steps:',
    '      - run: node scripts/x/comment.mjs # ${{ secrets.TEAMWAIN_WORKFLOWS_TOKEN }}',
  ].join('\n');
  assert.deepEqual(keySteps(wf).map((s) => [s.job, s.scripts]), [['a', ['scripts/x/outside.mjs']], ['b', ['scripts/x/job.mjs']]]);
  assert.deepEqual(outsideClosure([['w.yml', wf]], ['scripts/x/job.mjs']), ['w.yml › a: scripts/x/outside.mjs']);
  assert.deepEqual(outsideClosure([['w.yml', wf]], ['scripts/x/job.mjs', 'scripts/x/outside.mjs']), []);
  const wfLevel = wf.replace('on: workflow_dispatch', 'on: workflow_dispatch\nenv:\n  K: ${{ secrets.TEAMWAIN_APPROVAL_HMAC_KEY }}');
  assert.ok(keySteps(wfLevel).some((s) => s.job === 'c'), 'klíč v env workflow platí pro všechny joby');
});
