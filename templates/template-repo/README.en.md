# teamwain-start — your own software factory in 4 steps

> **Did you come here from Teamwain?** Your project is made, and you are done on this page. **[Go back to Teamwain](https://start.teamwain.app)** — in the same browser it goes on where you stopped and guides you through the rest.

This repository is a **template**. In a few minutes it turns an empty GitHub repository into a small *factory*:
you write what you want, AI sessions do the work, and nothing reaches your project without your OK. You do not need a terminal.

[Česky](README.cs.md) · [Deutsch](README.de.md)

## The 4 steps without start.teamwain.app

**1. Click "Use this template".**
At the top right of this page there is a green button **Use this template**. It offers two choices: pick **Create a new repository** (not *Open in a codespace* — that one is for programmers). Pick a name and confirm. For company or personal data choose a private repository (**Private**). On free GitHub you open its app by a link under each change, save it as one file, or give it a permanent address on your own free Cloudflare account (below). The dashboard and an address on GitHub itself need a paid plan.
You now have your own copy. Nothing happens yet.

**2. Fill in the form.**
In your new repository open **Issues** → **New issue** → **__FORM_NAME__** → **Get started**. There are three questions and one optional field "Advisor result"; the defaults are fine, so you can just press **Submit new issue**. Do not know yet what to build? See "Not sure what to build?" below and paste the result into that field.
Do not type any password or key into it.

**3. Paste one token.**
After a minute or two the factory writes a comment under your issue and opens a second issue, the **checklist**. It has two lines for you. The first: create **one** Routine in Claude (it does every role: implementer, reviewer, task giver) and paste its id and token into **one repository secret**, `TEAMWAIN_DISPATCH_ENV` (the line links the page). That is the only thing you type; a key never travels through an issue.
Everything else on the checklist ticks itself. Lines marked ⚪ are optional extra security for advanced users (for example protected environments) and are not counted: the factory runs without them.

**4. Lock the main branch.**
The second line of the checklist. You do it once, and from then on a change gets into the project only through the checks; not even the AI can skip them by mistake. Do it after the installation. Download the [ready-made file](https://github.com/__SLUG__/blob/__REF__/templates/setup/main-lock.json) (the button **Download raw file**), open **Settings** → **Rules** → **Rulesets** in your project, choose **New ruleset** → **Import a ruleset**, pick the file and press **Create** at the bottom.
Free GitHub cannot do this for a private project, so the step is optional there.

## See your app on your own computer

The quickest way to use it: open your project in [start.teamwain.app](https://start.teamwain.app) under **My apps**. A new app without sign-in and shared data can be saved there as one file, or get a permanent address on your own free Cloudflare account, step by step. Anyone who knows that address can open the app, but not your entries. The file, the phone and the icon on an iPhone each keep entries of their own.

Just to look: under a change you accepted or are deciding about, a comment has **Open the app** (private project) or its address. You can also run a web or mobile app on your own computer, once the installation is finished. You do not need a paid plan or an address on the internet, and nobody else sees the app.

1. Install **Node.js**: open https://nodejs.org, download the version marked **LTS** and click through the installer. You do this once.
2. On the main page of your project on GitHub press the green button **Code** → **Download ZIP**. Unpack the downloaded file (on Windows: right-click it → **Extract All**).
3. Open the unpacked folder, the one with the file `package.json` in it, and open a command window there. Windows: click the address bar of the folder, type `cmd` and press Enter. Mac: right-click the folder → **Services** → **New Terminal at Folder**.
4. Type the first command, press Enter and wait until it finishes (a minute or two):

   ```
   npm install
   ```

5. Type the second command and press Enter:

   ```
   npm run dev
   ```

6. Open http://localhost:5173 in your browser: there is your app. If the window shows another address after `Local:`, use that one.

Keep the command window open while you look; closing it stops the app. The downloaded copy does not update itself: after a change, download the project again and repeat steps 2 to 6.

## Not sure what to build?

Open the advisor prompt ([English](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.en.md), [česky](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.cs.md), [Deutsch](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.de.md)), press **Copy raw file**, and paste it into a new chat with Claude or ChatGPT (no tools needed). It asks up to 8 plain questions (who uses the app, on what, whether it must be in a store, how much you want to pay), recommends the simplest fitting kind of app and ends with a block. Paste that whole block into the field **Advisor result** of the form. An empty field is fine: the factory then starts with the simplest kind, a web app, and you can change it later.

## Your dashboard

A page with a guide, the live checklist and what the AI is doing right now, at `https://<your-github-name>.github.io/<your-repository>/teamwain/` (it appears once the site is published to GitHub Pages). The factory comment under your form issue links to it. With a terminal, `npx github:teamwain/teamwain ui` opens the same page at http://localhost:3000.

## Who does what, and why

- 🤖 **The factory (GitHub Actions)** creates the files, the labels and the rules of the project, and writes the checklist. It uses only the token GitHub gives to a workflow.
- 🧠 **The AI sessions (Claude)** take a task from an issue, write the code in a draft pull request and write a report. They never merge.
- 👤 **You** decide: you write the tasks, you merge. And you do the two things the token of a workflow must not do: store your Claude token and lock the main branch. That is on purpose: a key never travels through an issue, and the factory has no admin right.

Have an idea? **Issues** → **New issue** → **What should the app do?**. The role "Task giver" turns it into small tasks for the AI and tells you in a comment how it split the idea (or asks you one question if the idea is unclear). A task that touches something sensitive (login, payments, settings of the factory) waits until you give it the label `prompt:ready`.

## Limits of this first version

- The AI that does the work is **Claude (Routines)**. ChatGPT / Codex and GitHub Copilot are not in this template yet: they need values a beginner does not have at this point. Use the classic installation with the `teamwain setup` command for them.
- Only two AI roles are on: the **implementer** and the **reviewer** for low-risk changes. The fixer, the sync and the watch roles are switched off (`"enabled": false` in `deploy/dispatch.json`); switch one on later by changing that one line.
- Deployment (Firebase and others) is off. The factory only builds, tests and reviews.
- The template is pinned to Teamwain **__REF__**. A new version of the template does not change your repository. You move to a newer Teamwain with the button **Update** in [start.teamwain.app](https://start.teamwain.app), by the steps "The update without a terminal" in the notes of the new version (Releases, the link is below), or with one command (`teamwain sync`).

Teamwain itself: https://github.com/__SLUG__
