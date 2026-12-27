<!-- Translated from docs/chat/recenze.md @ da61ccf330c6ac042ae881c0818fedd58807b71a -->
# Reviewing a PR (as an attacker)

A session never merges. Its result is a **draft PR** plus a comment with the heading `## REPORT for Chat`. The Chat reviews, and the Chat (with the owner's rules) merges. Things marked **(recommendation)** are habits of the Chat, not enforced by the factory.

## 1. Preconditions

- The PR has a REPORT (exact heading `## REPORT for Chat`) that is newer than the head commit.
- All check-runs **of the real head** are green. Read the head SHA from the API, never from a comment. If checks are red or pending, approve nothing: write what must be fixed, or wait.
- The facts are computed by scripts, not by the model: `teamwain touches-scope <PR>` (diff against `touches` of the issue in `Refs #N`) and, in the Dispatcher setup, `core/dispatch/bin/hlidka-fakta.mjs` (head, check-runs, REPORT freshness, last review, `outsideTouches`, files over 350 lines).

## 2. What to look for (read the diff like someone who wants it to break)

- **Holes of a port / fail-open.** A missing config, an unreadable file or a failed call must stop the flow (fail closed), never let it pass. Look for `catch {}` that continues, defaults that allow, checks that are skipped when a value is absent.
- **Workflow permissions.** `permissions:` as narrow as possible, no `pull_request_target` running code from the PR, no secrets in steps that run PR code, pinned `uses:` refs.
- **Secrets in logs.** Anything echoed, printed in errors or written to a file. A found secret is reported by place, never copied into a comment.
- **Untrusted input is data.** Issue text, PR text, comments, branch names and file names from GitHub never reach a shell, a `git` argument or a path without validation; they are only matched, never executed.
- **Changes outside `touches`.** Every extra file needs a reason; accept the scope explicitly or ask for removal.
- **Missing tests.** A new branch of logic without a test, a test that cannot fail, a test that was deleted or skipped to get green.
- **Limits.** Files that grow must stay under the line limit of the project (example: 350 lines, outside `.md` / `.json`).
- **The task's own STOP / DO NOT.** Compare the REPORT with them.
- **Run it** (**recommendation**): the tests of the touched folders, in a clean checkout of the PR head.

## 3. Verdict

- Good and all checks green → comment `## REVIEW — OK`, then the approval mark with the full head SHA:
  `teamwain chat-ok <PR> --hlava <sha> [--rozsah <path,...>] [--dry-run]` (`--rozsah` only when you accept files outside `touches`; the reason belongs in the review text).
- A problem → comment `## REVIEW — changes requested` with a concrete list of fixes. In the Dispatcher setup the comment carries `<!-- recenzent:<full head SHA> -->` on its second line.
- Something only the owner can decide (money, permissions, unclear risk) → list it, do not decide it.

**Small fixes (recommendation):** a typo, a comment, a missing line in a document the Chat may fix on the PR branch itself (a normal commit, no force push). Anything that changes behaviour goes back to the session.

## 4. Conflicts

**(recommendation)** Resolve a conflict by merging the default branch into the PR branch (never rebase or amend someone else's branch). JSON data files that several PRs extend (for example the parity lists in `docs/testy-parita-*.json`) are merged by keys (a deep merge: keep both sides' entries, the same key with different values is a real conflict); the generated table `docs/testy-parita.md` is not merged by hand but regenerated with `node scripts/parity/parity.mjs --md`.

## 5. Merge

Only after the review above. `node core/merge/bin/merge-pr.mjs <PR>` (from the pinned Teamwain checkout) does it in the documented order: approval check → PR ready → default branch into the PR branch → full gate → push → head check → gate stamp → **squash merge with `sha` = the verified head**. A head that changed after your review means the merge is refused (exit 12); review again. Never merge a PR that is labelled for a human (`labels.needsHuman`) or is in the release train.

## 6. After the merge

Close the issue and set the labels: the issue goes to `prompt:merged` (the `prompt-label-sync` workflow does it when it is installed; otherwise do it by hand). Check the flow after the merge when the task asked for a production check.

## 7. Two people in the Chat role (team)

With more than one person in `trust.actors` (see `docs/tym.md`), two people may look at the same PR. What the factory enforces is marked **(enforced)**; the rest is a habit **(recommendation)**. With one actor nothing below applies.

- **Roles (enforced).** When `trust.roles` is set, only a login from `reviewers` gives a verdict (`teamwain chat-ok` or `## REVIEW — changes requested`) and only an `approvers` login gives the tap; without roles every actor may do both.
- **Risk B: not your own task (enforced).** The author of the task (the issue from `Refs #N`) does not give `chat-ok` for it: `teamwain chat-ok` refuses with an explanation (exit 2), and a `chat-ok` of the author does not count. The author's tap counts only after a valid `chat-ok` of another reviewer; anyone may reject. If you wrote the issue, leave the review of a risk B PR to somebody else. Risk A may be approved by the author (the gate and the Reviewer B are the independent check).
- **The assignee is the lock (recommendation).** Before you review, assign yourself to the PR and comment "taking the review". If someone else is already the assignee, do not review and do not remove them; report it (`hlidka.md`).
- **The assignee gives the verdict.** The factory backs this up, only in the stricter direction (enforced): an `## REVIEW — OK` of an actor who is not the assignee does not count, and when one actor gave OK and another `## REVIEW — changes requested` (or "needs Chat") for the same head, the Dispatcher waits and names the assignee. A negative verdict of anyone always counts; the assignee does **not** override it. Another person who sees a problem writes it into a comment for the assignee; to change a verdict, agree first and change the assignee.
