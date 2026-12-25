// core/template/bootstrap.mjs — `.github/workflows/teamwain-bootstrap.yml` of the template repository (T10b, #252): starts the installation from the filled form issue.
// The workflow is NOT part of the `init` plan (so `sync` never touches it); it calls the composite action `setup-ci` of #251 at the pinned ref. Who may start it is checked by the action
// (author_association OWNER / MEMBER / COLLABORATOR); the workflow only decides WHEN it runs.
import { START_LABEL, START_TITLE_PREFIX } from './profile.mjs';

export const BOOTSTRAP_FILE = '.github/workflows/teamwain-bootstrap.yml';
/** Pinned checkout action (the same commit as .github/workflows/ci.yml of teamwain; v4). */
const CHECKOUT = 'actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd';
const SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** The repository (`owner/name`) the reusable workflows are called from: read from a rendered caller workflow, so the bootstrap uses the very same one (never a second spelling). */
export function teamwainSlug(workflows) {
  const slugs = new Set();
  for (const { text } of workflows.values()) for (const m of text.matchAll(/^\s*uses:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/\.github\/workflows\/[^@\s]+@/gm)) slugs.add(m[1]);
  if (slugs.size !== 1) throw new Error(`the caller workflows call ${slugs.size} repositories (${[...slugs].join(', ') || 'none'}); expected exactly one teamwain`);
  return [...slugs][0];
}

/** @param {{ slug: string, ref: string }} o `ref` = the same tag the workflows are pinned to */
export function bootstrapWorkflow({ slug, ref }) {
  if (!SLUG_RE.test(slug)) throw new Error(`bootstrap: bad repository ${JSON.stringify(slug)}`);
  if (!REF_RE.test(ref)) throw new Error(`bootstrap: bad ref ${JSON.stringify(ref)}`);
  return `name: teamwain bootstrap

# Installs teamwain into THIS repository from the filled form issue "Start the factory" (T10b). No terminal, no secret: the job uses the token of the workflow only.
# What that token cannot do (environments, ruleset, secrets) comes back as a checklist with links. This file is yours to read; it is not managed by \`teamwain sync\`.
# Runs for an issue with the label ${START_LABEL} (or a title starting with ${START_TITLE_PREFIX}: a repository made from a template has no labels yet), or by hand with the issue number.
# T28a (#465): an EDIT of a still OPEN form issue runs it again (a form error leaves the issue open: "click ⋯ → Edit, fix the field, save" - the installation starts by itself); a successful run closes the issue,
# so a later edit of a finished one does nothing. Never in the template repository itself (\`is_template\`). The action refuses an author who is not OWNER, MEMBER or COLLABORATOR of the repository.

on:
  issues:
    types: [opened, edited]
  workflow_dispatch:
    inputs:
      issue-number:
        description: Number of the filled form issue (a manual run, when the issue did not start the installation by itself)
        required: true
        type: string

permissions:
  contents: write
  issues: write
  pull-requests: write

concurrency:
  group: teamwain-bootstrap
  cancel-in-progress: false

jobs:
  bootstrap:
    if: \${{ github.event.repository.is_template != true && (github.event_name == 'workflow_dispatch' || ((github.event.action != 'edited' || github.event.issue.state == 'open') && (contains(github.event.issue.labels.*.name, '${START_LABEL}') || startsWith(github.event.issue.title, '${START_TITLE_PREFIX}')))) }}
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      # The action commits the files it creates (never a workflow) with the token of this job.
      - uses: ${CHECKOUT}
      - uses: ${slug}/actions/setup-ci@${ref}
        with:
          issue-number: \${{ github.event.issue.number || inputs.issue-number }}
`;
}
