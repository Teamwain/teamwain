# Teamwain

**Teamwain is an AI harness for building software:** you describe an idea, an AI session builds it as a pull request, you review it, merge it, and it gets deployed. No jargon needed to start.

English · [Čeština](README.cs.md) · [Deutsch](README.de.md)

## Start in 5 minutes

The easiest way needs no terminal and nothing installed on your computer:

1. Open the template repository [teamwain/teamwain-start](https://github.com/teamwain/teamwain-start) and click **Use this template** to create your own repository.
2. In your new repository open **Issues**, choose **Install teamwain** and answer the 3 short questions.
3. GitHub Actions sets everything up and posts a checklist in that issue.
4. Follow the checklist (it tells you what is done, what is left and who does it).
5. Open the dashboard, describe what your app should do, and the factory takes it from there.

Details for beginners: [`docs/zacatecnik.md`](docs/zacatecnik.md) (written in Czech for now).

## What you get

- **Dashboard**: one page with a guide, a live checklist and what is happening right now, also on your phone ([`docs/pulpit.md`](docs/pulpit.md)).
- **Setup checklist** that shows what is done, what is left and who does it: wizard, AI or you.
- **Free preview** of the result before you commit to anything.
- **Idea to tasks**: write what the app should do in plain words and the factory turns it into small, reviewable tasks.
- **Help and undo**: a built-in help form, and every change arrives as a draft pull request you can reject.
- **Secret protection**: tokens never go into the repository, and the setup scans for them.
- **Updates**: new versions of the factory can be pulled into your project with `teamwain sync`.

## What it costs

Teamwain itself is free to use (see License). Running it needs an AI subscription with its usage limits and GitHub Actions minutes. We keep no prices here because they change; the dashboard has a "How much does it cost" card with current links, described in [`docs/pulpit.md`](docs/pulpit.md).

## Advanced install

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/teamwain/teamwain)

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

A paid **Pro / for companies** tier is planned, run by Mood Al s.r.o. On top of the free core it adds delivery into your company's own organization, security for companies, more projects, other git services, stricter quality control and support. Your code and data stay in your company: the factory runs in your organization with your AI account, and we do not see your data. No prices and no dates yet; join the [waitlist](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml).

## Author

Created by **Filip Hemerka** ([LinkedIn](https://www.linkedin.com/in/hemerka/)), operated by Mood Al s.r.o. Built with AI in Prague.

## Contact

Mood Al s.r.o. ([LinkedIn of the author](https://www.linkedin.com/in/hemerka/)). Questions and ideas: open an issue. Support the project: [GitHub Sponsors](https://github.com/sponsors/moodal-sro).

## Hosted / Team waitlist

We are testing demand (no prices, no dates) for two branches: [Help with setup](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml), where we help you set up the factory in your organization with your own AI account; we do not see your data, and [Existing app](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml), for an app from Lovable, Bolt, Replit or v0 that you want in the App Store and Google Play and maintained. You can also support development on [GitHub Sponsors](https://github.com/sponsors/moodal-sro). Thank you!
