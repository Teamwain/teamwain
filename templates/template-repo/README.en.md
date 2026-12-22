# teamwain-start — your own software factory in 3 steps

This repository is a **template**. In a few minutes it turns an empty GitHub repository into a small *factory*:
you write what you want, AI sessions do the work, and nothing reaches your project without your OK. You do not need a terminal.

[Česky](README.cs.md)

## The 3 steps

**1. Click "Use this template".**
At the top right of this page there is a green button **Use this template**. It offers two choices: pick **Create a new repository** (not *Open in a codespace* — that one is for programmers). Pick a name and confirm. Heads-up: on free GitHub a private repository has no app preview and no dashboard. We recommend a public repository, or a paid GitHub plan.
You now have your own copy. Nothing happens yet.

**2. Fill in the form.**
In your new repository open **Issues** → **New issue** → **__FORM_NAME__** → **Get started**. There are three questions and one optional field "Advisor result"; the defaults are fine, so you can just press **Submit new issue**. Do not know yet what to build? See "Not sure what to build?" below and paste the result into that field.
Do not type any password or key into it.

**3. Paste one token.**
After a minute or two the factory writes a comment under your issue and opens a second issue, the **checklist**. It has exactly one line for you: create **one** Routine in Claude (it does every role: implementer, reviewer, task giver) and paste its id and token into **one repository secret**, `TEAMWAIN_DISPATCH_ENV` (the line links the page). That is the only thing you type; a key never travels through an issue.
Everything else on the checklist ticks itself. Lines marked ⚪ are optional extra security for advanced users (protected environments, rules of the main branch) and are not counted: the factory runs without them.

## Not sure what to build?

Open the advisor prompt ([English](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.en.md), [česky](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.cs.md), [Deutsch](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.de.md)), press **Copy raw file**, and paste it into a new chat with Claude or ChatGPT (no tools needed). It asks up to 8 plain questions (who uses the app, on what, whether it must be in a store, how much you want to pay), recommends the simplest fitting kind of app and ends with a block. Paste that whole block into the field **Advisor result** of the form. An empty field is fine: the factory then starts with the simplest kind, a web app, and you can change it later.

## Your dashboard

A page with a guide, the live checklist and what the AI is doing right now, at `https://<your-github-name>.github.io/<your-repository>/teamwain/` (it appears once the site is published to GitHub Pages). The factory comment under your form issue links to it. With a terminal, `npx github:teamwain/teamwain ui` opens the same page at http://localhost:3000.

## Who does what, and why

- 🤖 **The factory (GitHub Actions)** creates the files, the labels and the rules of the project, and writes the checklist. It uses only the token GitHub gives to a workflow.
- 🧠 **The AI sessions (Claude)** take a task from an issue, write the code in a draft pull request and write a report. They never merge.
- 👤 **You** decide: you write the tasks, you merge. And you do the one thing the token of a workflow must not do: store your Claude token. That is on purpose: a key never travels through an issue.

Have an idea? **Issues** → **New issue** → **What should the app do?**. The role "Task giver" turns it into small tasks for the AI and tells you in a comment how it split the idea (or asks you one question if the idea is unclear). A task that touches something sensitive (login, payments, settings of the factory) waits until you give it the label `prompt:ready`.

## Limits of this first version

- The AI that does the work is **Claude (Routines)**. ChatGPT / Codex and GitHub Copilot are not in this template yet: they need values a beginner does not have at this point. Use the classic installation with the `teamwain setup` command for them.
- Only two AI roles are on: the **implementer** and the **reviewer** for low-risk changes. The fixer, the sync and the watch roles are switched off (`"enabled": false` in `deploy/dispatch.json`); switch one on later by changing that one line.
- Deployment (Firebase and others) is off. The factory only builds, tests and reviews.
- The template is pinned to Teamwain **__REF__**. A new version of the template does not change your repository. Moving to a newer Teamwain is not possible without a terminal in this first version (`teamwain sync`, see `docs/`).

Teamwain itself: https://github.com/__SLUG__
