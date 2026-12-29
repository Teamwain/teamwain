---
paths: {{rulePaths.git}}
---
<!-- Translated from templates/cs/rules/brana-git.md @ 5130c4902dffe6e8bf4cb9436ad1ede4e39c3add -->
# Gate and git
- **Merge only after a green full gate** (`{{commands.checkFull}}`; `merge-pr` always runs it). A push to a branch is guarded by the fast `{{commands.check}}` — it has no anchors, generated blocks or rule tests, so run the full gate before merging (or let `merge-pr` do it). Open a PR once, not continuously; red CI over something that could have been found locally is a process error. The most expensive thing is the number of jobs (rounding per job); a second PR run is the whole suite again.
- **The full gate stamps by tree;** it can be bypassed only by `SKIP_FULL="<reason>"` (a real reason, belongs in the run log), never `--no-verify`.
- **Push gates and deploys from the default branch** do not start by themselves on a long branch → on a branch run the gates by hand regularly; before a deploy `git log <target>..<work> --oneline` must be empty.
- **`git worktree` has no `node_modules` or `.env`** → in a worktree run `{{commands.install}}` again; never a junction to the main repo's `node_modules`.
- **`git diff` on a branch compares against that branch's HEAD, not the default branch** → verify the scope with `git diff origin/{{defaultBranch}} --stat` or `git diff <A> <B> --stat`.
- Never `git config core.worktree` — it is written to the SHARED `.git/config` and redirects all checkouts · diagnose with `git rev-parse --show-toplevel` and `git config --show-origin --get-all core.worktree`; fix with `git config --unset core.worktree`.
- **A local session works in its OWN worktree** from `origin/{{defaultBranch}}`, never in the main checkout (`git fetch origin {{defaultBranch}} && git worktree add ../wt-<task> -b <branch> origin/{{defaultBranch}}`); two sessions in one checkout = interleaved commits.
- **A PR whose base is another PR's branch is CLOSED when that one is merged** (the captain squashes and deletes the branch) → open dependent PRs directly on `{{defaultBranch}}` with "Depends on #N — merge only after it"; for a closed one: `git merge origin/{{defaultBranch}}` (a conflict in the parent's files = the default branch's version) and a new PR.
