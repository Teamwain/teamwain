# REVIEW.md — the reviewer's checklist

The reviewer reads this file **from the default branch** (`git show origin/<default>:REVIEW.md`), never from the PR, so a PR cannot weaken it.
For every item whose **Trigger** matches the diff the review writes one line `<ID> ✅` or `<ID> ⚠️ <reason>`.
Mode (`recenzent.checklistMode` in the PR-repair data file): `stin` (default) = the lines are information only; `vynucovat` = a ⚠️ is a fixable finding.
`Paths:` limits an item to files (the task validator lists the items that match the `touches` of a task); no `Paths:` = every change.
A new item comes from a repeated cause (a retro rule proposal may target this file): one incident, one trigger readable from the diff, one check.

## R1 — A copy of a block elsewhere
Trigger: the diff adds or changes a block (function, table, constant list, config fragment) that the same text also has in another file.
Check: the other copy is changed in the same PR, or the block lives in one place and the rest imports it. A copy left behind drifts apart silently.

## R2 — Tests that import the changed file
Trigger: the diff changes or renames a source file, an exported name or a path.
Check: every test that imports it was found (search for the path and the name), run and is green; none was weakened (`skip`, fewer assertions, a higher timeout).

## R3 — Generated files in the PR
Paths: **/generated/**, **/dist/**, **/*.lock, package-lock.json, **/*.snap
Trigger: the diff contains a generated file, a lockfile or a snapshot.
Check: it was produced by the project's own command (named in the REPORT), not edited by hand, and its source changed too; an unrelated regeneration is a finding.

## R4 — The REPORT is older than the last commit
Trigger: always (every PR).
Check: the REPORT was written after the last commit of the head and names that state (tests run on the final commit). An older REPORT proves nothing about the current head.

## R5 — IO at the root of trust
Paths: .github/**, .claude/**, deploy/**, scripts/**, bin/**
Trigger: the diff reads or writes files, the network, environment variables or a process in code that runs with the project's trust (workflows, hooks, gate and release scripts).
Check: the input comes from the default branch or a pinned version, never from the PR; no secret reaches a log; failure ends closed (no label, no deploy).

## R6 — A new file without a caller
Trigger: the diff adds a file (code, workflow, template, script).
Check: something calls or loads it (name the caller in `## Wiring` of the PR), or it carries `NOT-WIRED(#N): <reason>` with the issue that will wire it. An unwired file is dead weight and hides that the feature does not work.

## R7 — The same bug elsewhere
Trigger: the PR fixes a bug that a person reported or that was found in production.
Check: the REPORT says how and where the same cause was searched for and how many places were found; all of them are fixed or have their own issue; the new test fails without the fix. In an app that was not searched, a person finds the bug a second time.
