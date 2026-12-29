# The Chat layer (provider independent)

Sessions (the agents that implement tasks) can run on several providers (`adapters.sessions`: `claude-routines`, `codex`, `github-copilot`, `agent-cli`). The **Chat** is the other half: whoever writes the tasks, reviews the PRs, keeps watch over the queue and merges. For the user the Chat should feel the same on any provider, so its rules are plain files, not features of one account.

| file | content |
|---|---|
| [`zadani.md`](zadani.md) | how to write a task (issue with `prompt-meta v1`), validate it and file it |
| [`recenze.md`](recenze.md) | how to review a PR, resolve conflicts, merge, close |
| [`hlidka.md`](hlidka.md) | the regular watch over PRs and the queue; when to write to the owner |
| [`en/`](en/) | the English playbooks (`zadani.md`, `recenze.md`, `hlidka.md`, with the `en` protocol names: `prompt:ready`, `## REPORT for Chat`, `## STEP 0` …); `init --chat` copies them for `project.language: en`, the files above for `cs` |
| [`../../templates/cs/chat/project-instructions.md`](../../templates/cs/chat/project-instructions.md) | one instruction template for the project of the Chat (placeholders: repository, owner, language); the `en` version is `templates/en/chat/project-instructions.md`, chosen by `project.language` |

Rules that the factory enforces are stated as such; rules that are only a habit of the Chat are marked **(recommendation)**.

## Switch it on

`teamwain init --repo owner/name --chat [--chat-language <language>]` (also with `--dry-run`) renders into the project, next to the other files:

```
.teamwain/chat/project-instructions.md   instructions with your repository, owner, language
.teamwain/chat/zadani.md  recenze.md  hlidka.md   the three playbooks above
```

`init` never overwrites (an existing file is a conflict, exit 1, nothing written). The `--chat` files are not tracked by `teamwain sync`: to refresh them after a new Teamwain version, copy the changed files from `docs/chat/` and `templates/<lang>/chat/` (`cs` or `en`) by hand.

### In a Claude Project

1. Create a project; paste `.teamwain/chat/project-instructions.md` into the project instructions.
2. Add `zadani.md`, `recenze.md`, `hlidka.md` as project files (knowledge).
3. Give the project access to GitHub (the GitHub connection of Claude, or work through Claude Code in a clone of the repository).

### In a ChatGPT Project

1. Create a project; paste the same `project-instructions.md` into the project instructions.
2. Add the same three files as project files.
3. Give it access to GitHub (the GitHub connector of ChatGPT, or Codex working in a clone of the repository).

(The exact menu names differ between product versions; follow the provider's own documentation for them.)

## What is the same, what differs

Same: the files, the instructions, the rules, the commands (`prompt-queue.mjs`, `teamwain chat-ok`, `teamwain touches-scope`, `merge-pr.mjs`), the labels and the REPORT heading. Different: only **how the Chat reaches GitHub and the shell**. Without a shell the Chat cannot run the commands; then it reads issues and PRs through the connector, applies the same checks by hand and leaves the commands to a session or to the owner. The factory never relies on the Chat having a particular provider.
