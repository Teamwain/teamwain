// core/doctor/checks-repo-ref.mjs — `repo-ref` check (T10b0, #261): `workflows.repoRef` lets the caller workflows name the repository by the expression
// `${{ github.repository }}`, so the repository guard of the reusable workflows (`github.repository == inputs.repo`) is always true; only the fork guard
// that follows it keeps a fork from running the jobs. Reads facts only.
//  1. An unknown value is an error (the schema refuses it too; this check names the allowed values even when the check runs on a hand-built config).
//  2. With `repoRef` set, every job of the pinned teamwain workflows that carries the repository guard must carry the fork guard right after it
//     (an older pin has none: the project would run without any protection against a fork).
import { FORK_GUARD, REPO_GUARD, REPO_REFS } from '#core/init/workflows.mjs';
import { error } from './finding.mjs';
import { trOf } from './msg.mjs';
import { jobsOf, withoutComments } from './yaml-lite.mjs';

const SHOWN = 8;

export function checkRepoRef(facts) {
  const ref = facts.config?.workflows?.repoRef;
  if (ref === undefined) return [];
  const tr = trOf(facts);
  if (!Object.hasOwn(REPO_REFS, ref)) return [error('repo-ref', tr('doctor.repoRef.unknown', { value: JSON.stringify(ref), allowed: Object.keys(REPO_REFS).join(', ') }))];
  const guarded = `${REPO_GUARD} && ${FORK_GUARD}`;
  const bare = [];
  for (const [file, text] of Object.entries(facts.teamwainWorkflows ?? {})) {
    for (const j of jobsOf(text)) {
      const code = withoutComments(j.text);
      if (code.split(REPO_GUARD).length !== code.split(guarded).length) bare.push(`${file} › ${j.id}`);
    }
  }
  if (!bare.length) return [];
  return [error('repo-ref', tr('doctor.repoRef.noForkGuard', { count: bare.length, jobs: `${bare.slice(0, SHOWN).join('; ')}${bare.length > SHOWN ? ' …' : ''}` }))];
}
