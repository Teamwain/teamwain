---
paths: {{rulePaths.train}}
---
<!-- Translated from templates/cs/rules/release-vlak.md @ 5130c4902dffe6e8bf4cb9436ad1ede4e39c3add -->
# Release train
- 🚂 **Release train:** deploys are windows ({{train.windows}}, {{timezone}}); the merge captain runs by `{{train.captainSchedule}}`. A hotfix any time by hand ({{train.hotfixWorkflow}}) — only for broken production or for security; otherwise the change waits for the window.
- 🔴 **A cloud PR NEVER merges itself.** Procedure: draft PR → the owner (or Chat on the owner's instruction) adds the label `{{labels.ready}}` → the captain merges it in the nearest window. A cloud session neither adds nor removes the labels `{{labels.ready}}` and `{{labels.blocked}}`.
- **A PR that changes a shared module** (`{{train.sharedModules}}`) has **`[shared]`** in its title. The captain orders by it (shared last, at most 1 per window) and also checks it by files.
- **`[docs-skip] <reason of at least 5 words>` belongs in the PR title** (the squash commit then has it in its subject). If the commit has it and the title does not, the captain adds it.
- **A PR that changes `.github/workflows/`** is not put into slots by the captain: after the slots it runs it through the gate and instead of merging sends an Approve button to the approval channel ({{approveChannel}}); it is merged only by the workflow `{{names.shipWorkflows}}` after the owner's tap (environment `{{names.environment}}` only from the default branch, a token with the workflows right only in the merge step, never in the gate). Without the environment = deferred with a comment.
- **A risk B PR** (after switching on `riskB.requireTap`): does not go into slots without the owner's tap. In the slots `riskB.tapSlots` and on a live manual run the captain sends ONE message, the `b-tap` workflow records the tap, and only a success status `release-train/b-approval` with a valid `ok=` on the exact head lets the PR through. An hourly slot outside `tapSlots` sends no request. A cloud session writes neither labels nor the status.
- **Do not copy a gate fix into another PR** — after the original is merged a conflict arises (HTTP 422 on branch update) · wait for the original to merge and then merge the default branch; the repair of a blocked PR is done by its original session.
- If you change the captain, update the golden snapshot of its workflow in the project's tests.
