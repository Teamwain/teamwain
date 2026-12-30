// core/doctor/checks-gate.mjs — where may the gate run (decision BRANA-RUNNER, docs/rozhodnuti/BRANA-RUNNER.md). Pure: `(facts) => Finding[]`.
// Hosted runner: the gate job has no secret / write token and the verdict is taken by a separate job. Self-hosted runner: a runner of its own (not the control one),
// a root-owned Node, nothing else on the box. What a config cannot show (one-shot runner, egress limit) is a reminder, never a silent pass.
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { jobsOf, needsOf, usesRefs, withoutComments } from './yaml-lite.mjs';

/** `true` for `runners.gate` that names a self-hosted runner (`"self-hosted"` or a label list that contains it). */
export const isSelfHosted = (runner) => [].concat(runner ?? []).some((l) => String(l).toLowerCase() === 'self-hosted');
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Gate jobs of a reusable workflow: on `inputs.gate-runs-on` AND giving the verdict through `actions/gate-run` (the jobs that run PR code). Jobs on the gate runner that run only default-branch code (health, flake hunt) are not gates. */
const onGateRunner = (j) => /^ {4}runs-on:.*gate-runs-on/m.test(j.text);
const gateJobs = (text) => jobsOf(text).filter((j) => onGateRunner(j) && /actions\/gate-run@/.test(j.text));

/** Problems of one gate job: any secret, token, environment or a permission above `contents: read`. */
export function gateJobProblems(job, t = trOf()) {
  const code = withoutComments(job.text);
  const p = [];
  if (/\bsecrets\./.test(code)) p.push(t('doctor.gate.job.secret'));
  if (/github\.token|GH_TOKEN|GITHUB_TOKEN/.test(code)) p.push(t('doctor.gate.job.token'));
  if (/^ {4}environment:/m.test(code)) p.push(t('doctor.gate.job.environment'));
  const perms = /^ {4}permissions:\s*\n((?: {6}.*\n?)*)/m.exec(code);
  if (!perms) p.push(t('doctor.gate.job.noPermissions'));
  else if (/:\s*write\b/.test(perms[1]) || /^ {6}(?!contents:\s*read\b)\S/m.test(perms[1])) p.push(t('doctor.gate.job.permissionsAbove'));
  return p;
}

/** The verdict of a gate job must be taken by ANOTHER job (`needs` the gate, not on the gate runner), here or in the workflow that calls this file. */
export function verdictJobProblems(file, text, all, t = trOf()) {
  const jobs = jobsOf(text);
  const out = [];
  for (const g of gateJobs(text)) {
    const taken = (list) => list.some((j) => needsOf(j.text).includes(g.id) && !onGateRunner(j));
    let ok = taken(jobs);
    if (!ok) { // a reusable gate: the CALLING workflow has a job that `uses` this file and a later job that needs it
      for (const [, other] of Object.entries(all)) {
        const callers = jobsOf(other).filter((j) => new RegExp(`uses:\\s*\\S*/${file.replace(/[.]/g, '\\.')}@`).test(j.text));
        if (callers.some((c) => jobsOf(other).some((j) => needsOf(j.text).includes(c.id)))) ok = true;
      }
    }
    if (!ok) out.push(t('doctor.gate.verdict', { file, id: g.id }));
  }
  return out;
}

export function checkGate(facts) {
  const { config, workflows, teamwainWorkflows } = facts;
  const t = trOf(facts);
  const out = [];
  const selfHosted = isSelfHosted(config.runners?.gate);
  const wf = config.workflows ?? {};
  // T67: a workflow the project kept as its own (not managed) and the reusable LIBRARY workflows of a Teamwain repository (`teamwain-lib-*`, T63e) are not installed templates: the rule is for the installed ones.
  const own = new Set(facts.manifest?.own ?? []);
  for (const [file, text] of Object.entries(workflows).filter(([f]) => !own.has(`.github/workflows/${f}`) && !f.startsWith('teamwain-lib-'))) {
    if (/^\s*secrets:\s*inherit\b/m.test(withoutComments(text))) out.push(error('gate-secrets-inherit', t('doctor.gate.secretsInherit', { file })));
  }
  if (Object.keys(teamwainWorkflows).length === 0) out.push(warn('gate-job-secretless', t('doctor.gate.noTeamwainWorkflows')));
  for (const [file, text] of Object.entries(teamwainWorkflows)) {
    for (const j of gateJobs(text)) for (const why of gateJobProblems(j, t)) out.push(error('gate-job-secretless', t('doctor.gate.jobProblem', { file, id: j.id, why })));
    for (const why of verdictJobProblems(file, text, teamwainWorkflows, t)) out.push(error('gate-verdict-job', why));
  }
  if (!selfHosted) {
    if ((config.commands?.prepare ?? '') !== '') out.push(error('gate-prepare-hosted', t('doctor.gate.prepareHosted')));
    return out;
  }
  if (same(config.runners?.gate, config.runners?.control)) out.push(error('gate-runner-separate', t('doctor.gate.sameAsControl')));
  if (same(config.runners?.gate, config.runners?.deploy)) out.push(error('gate-runner-separate', t('doctor.gate.sameAsDeploy')));
  const node = wf.gateNode ?? '';
  if (node === '') out.push(error('gate-node', t('doctor.gate.nodeEmpty')));
  else if (!node.startsWith('/') || node.includes('..')) out.push(error('gate-node', t('doctor.gate.nodeAbsolute', { value: JSON.stringify(node) })));
  out.push(warn('gate-runner-manual', t('doctor.gate.manual')));
  return out;
}

/** The teamwain repository the callers use (`owner/repo`) and the refs they pin, from the `uses:` lines of the installed callers. */
export function teamwainPins(workflows) {
  const pins = [];
  for (const [file, text] of Object.entries(workflows)) {
    for (const u of usesRefs(text)) if (u.path.startsWith('.github/workflows/teamwain-') || u.path.startsWith('actions/')) pins.push({ file, slug: `${u.owner}/${u.repo}`, ref: u.ref });
  }
  return pins;
}
