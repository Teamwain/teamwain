# Teamwain

**Describe the tool your team is missing. An AI team plans it, builds it, checks it and fixes it, and you have the final say.**
Teamwain is an AI harness: a layer on top of the Claude plan you already pay for. It is at home with internal tools: holidays, orders, stock, reports. Your code stays in your own GitHub account. It is an open beta.

English · [Čeština](README.cs.md) · [Deutsch](README.de.md)

## Start

You need a GitHub account and a paid Claude plan. Nothing is installed on your computer. **Teamwain is an open beta: anybody can start, without an invitation.** Things can still change or break, so begin with made-up data. If you know your way around GitHub, you can also start from the template (below, "without the wizard").

1. Open **[start.teamwain.app](https://start.teamwain.app)** and sign in with GitHub.
2. Write what you need in your own words, add files if you have any, and press **Create**. The wizard makes a project in your account that only you can see.
3. Send Claude the message we have written for you.
4. You get a plan. Say yes, and the AI starts building.

## What works today

| | |
|---|---|
| Claude with a paid plan, your own GitHub account | Works, the wizard walks you through it |
| ChatGPT, GitHub Copilot, Gemini, a model on your own server | Coming soon |
| A project in your company's GitHub | Someone technical installs it |
| Data that colleagues share in one app | Coming soon |
| Independent security audit | Not yet ([what we do about security](SECURITY.md)) |

## What you get

- **Dashboard**: one page with a guide, a live checklist and what is happening right now, also on your phone. Needs a public project or a paid GitHub plan ([`docs/pulpit.md`](docs/pulpit.md)).
- **Preview** of the result before you commit to anything, under the same condition. The wizard makes a project only you can see: on free GitHub you follow the work in the project itself.
- **A plan first**: write what the app should do in plain words. You get one plan with suggested answers, and nothing is built before your "yes".
- **Help and undo**: a built-in help form, and every change arrives as a draft pull request you can reject.
- **Secret protection**: tokens never go into the repository, and the setup scans for them.

## What it costs

Teamwain itself is free to use (see License). Running it needs an AI subscription with its usage limits and GitHub Actions minutes. We keep no prices here because they change; the dashboard has a "How much does it cost" card with current links, described in [`docs/pulpit.md`](docs/pulpit.md).

## Advanced install

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/teamwain/teamwain)

- **In the browser, without the wizard**: open the template [teamwain/teamwain-start](https://github.com/teamwain/teamwain-start), click **Use this template**, then open in your new repository **Issues**, choose **Install teamwain** and answer 3 short questions. GitHub Actions sets everything up. Details: [`docs/zacatecnik.md`](docs/zacatecnik.md) (in Czech for now).
- **Codespaces**: click the badge. A browser-based Codespace opens (works on a tablet too) and a wizard starts in the terminal and asks which repository to install into. If the terminal closes, run `node scripts/setup/codespace-start.mjs`. Step by step: [`docs/instalace-codespace.md`](docs/instalace-codespace.md).
- **Command line** (Node 22+, `gh auth login`): run `npx github:teamwain/teamwain setup` in the root of the target repository (`--plan` only prints the steps).
- **AI agent**: tell it "install Teamwain following [INSTALL.md](INSTALL.md)".

What you will need (accounts, tokens, time estimate): [`docs/instalace.md`](docs/instalace.md). Overview of what happens and who does what: `teamwain overview`. The optional "Chat" layer (tasks, review, watch): [`docs/chat/README.md`](docs/chat/README.md).

## License

You can use, modify and share Teamwain for free for your own needs, including in a company. You may not sell it as a competing product or service. Each version becomes MIT licensed 2 years after its release.

Text: [LICENSE](LICENSE) (Functional Source License, FSL-1.1-MIT). Reporting vulnerabilities: [SECURITY.md](SECURITY.md). For IT admins: [what goes where](docs/for-it.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

## Contributing

Issues and ideas are welcome: bug reports, questions, feature ideas. We do not accept outside pull requests for now, so the license can stay as free as it is. Details: [CONTRIBUTING.md](CONTRIBUTING.md).

## Pro / for companies

A paid **Pro / for companies** tier is planned, run by Mood Al s.r.o. On top of the free core it adds delivery into your company's own organization, security for companies, more projects, other git services, stricter quality control and support. Your code and data stay in your company: the factory runs in your organization with your AI account, and we do not see your data. No prices and no dates yet; join the [waitlist](https://teamwain.app/#waitlist).

## Contact

Made by **Filip Hemerka** ([LinkedIn](https://www.linkedin.com/in/hemerka/)) and his company Mood Al s.r.o. in Prague, [more about us](https://teamwain.app/about). Questions and ideas: open an issue or write to hello@teamwain.app. Support the project: [GitHub Sponsors](https://github.com/sponsors/moodal-sro).
