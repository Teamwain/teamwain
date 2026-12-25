// scripts/release/repos.mjs — T28f (#470): ONE source of the repositories of a release (public repo, template repo, development repo).
// The development repo is read from teamwain.config.json (project.repo), so the live test is looked up there and never in whatever `origin` points to.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
/** The public repository: a history-free snapshot, tags and Releases (published by the company). */
export const PUBLIC_REPO = 'teamwain/teamwain';
/** The template repository ("Use this template") of the beginner path. */
export const TEMPLATE_REPO = 'teamwain/teamwain-start';
/** The development repository (private, history, issues, CI, the live test): `project.repo` of teamwain.config.json. */
export const DEV_REPO = JSON.parse(readFileSync(resolve(ROOT, 'teamwain.config.json'), 'utf8')).project.repo;
/** T42 (#511): the install wizard = GitHub Pages of the public repo under `/wizard/` (pages.yml); the last check of a release (check-pages.mjs). */
export const wizardUrlOf = (repo) => { const [owner, name] = repo.split('/'); return `https://${owner}.github.io/${name}/wizard/`; };
export const WIZARD_URL = wizardUrlOf(PUBLIC_REPO);
