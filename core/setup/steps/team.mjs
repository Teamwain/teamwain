// core/setup/steps/team.mjs — step "team": who may start a night claim in a repository of an ORGANIZATION (T8c, issue #219; docs/rozhodnuti/T8-tym.md M1).
// `nightShift.authorAssociations` of the work queue is `["OWNER"]` in the starter. In an organization repo the colleagues are `MEMBER`, so their issues would be refused at the first run.
// Rules: personal repo = unchanged; organization = MEMBER is ADDED (COLLABORATOR only when asked); owner type unknown = fail closed (nothing is widened) + a hint; nothing is ever removed.
// The change is a local file edit (committed by the "files" step as part of the setup PR); the only GitHub call is the read-only `GET /repos/{repo}`.
import { readText, stateOf, writeSafe } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { recordLater } from '#core/init/record.mjs';
import { wantsCollaborators } from '../answers.mjs';
import { ghApi, stepT } from './exec.mjs';

/** Associations an organization repo adds to the default (one source; `COLLABORATOR` only on the question). */
export const ORG_ASSOCIATIONS = Object.freeze(['OWNER', 'MEMBER']);
export const COLLABORATOR = 'COLLABORATOR';

/** @returns {string[]} the associations an organization repository should accept */
export const wantedAssociations = (collaborators) => [...ORG_ASSOCIATIONS, ...(collaborators ? [COLLABORATOR] : [])];

/** `Organization` | `User` | null (not readable / unknown). Only a read. */
export function ownerType(exec, repo) {
  try { const t = ghApi(exec, 'GET', `/repos/${repo}`)?.owner?.type; return typeof t === 'string' ? t : null; } catch { return null; }
}

export const teamStep = {
  id: 'team',
  plan: (ctx) => [stepT(ctx)('setup.team.plan')],
  async apply(ctx) {
    const tr = stepT(ctx);
    const rel = ctx.config.files?.workQueue;
    if (!rel) return { status: 'nochange', lines: ['team: the config names no work queue file (nothing to adjust)'] };
    const type = ownerType(ctx.exec, ctx.repo);
    if (type === 'User') return { status: 'nochange', lines: ['team: personal repository, nightShift.authorAssociations stays as it is'] };
    if (type !== 'Organization') return { status: 'nochange', lines: ['team: the owner type of the repository could not be read, nightShift.authorAssociations stays OWNER only (fail closed)'], manual: [tr('setup.team.manualUnknown', { file: rel })] };
    if (stateOf(ctx.root, rel) !== 'file') return { status: 'nochange', lines: [`team: ${rel} not found (nothing to adjust)`] };
    let data; let before;
    try { before = readText(ctx.root, rel); data = JSON.parse(before); } catch (e) { return { status: 'failed', lines: [`team: ${rel} cannot be read (${String(e.message).split('\n')[0]})`], manual: [tr('setup.team.manualEdit', { file: rel })] }; }
    const have = data?.nightShift?.authorAssociations;
    if (!Array.isArray(have) || have.some((x) => typeof x !== 'string')) return { status: 'failed', lines: [`team: ${rel} has no nightShift.authorAssociations list`], manual: [tr('setup.team.manualEdit', { file: rel })] };
    const missing = wantedAssociations(wantsCollaborators(ctx.answers)).filter((x) => !have.includes(x));
    if (!missing.length) return { status: 'nochange', lines: ['team: nightShift.authorAssociations already complete'] };
    if (!(await ctx.confirm(tr('setup.team.confirm', { file: rel, add: missing.join(', ') })))) return { status: 'skipped', lines: ['team: declined'], manual: [tr('setup.team.manualEdit', { file: rel })] };
    data.nightShift.authorAssociations = [...have, ...missing];
    const after = `${JSON.stringify(data, null, 2)}\n`;
    writeSafe(ctx.root, rel, after, { overwrite: true });
    const written = [rel]; const lines = [`team: ${rel}: nightShift.authorAssociations += ${missing.join(', ')}`];
    try { if (recordLater(ctx.root, rel, before, after)) written.push(MANIFEST_FILE); } catch (e) { lines.push(`team: ${MANIFEST_FILE} could not be updated (${String(e.message).split('\n')[0]}); \`takeover remove\` will keep ${rel}`); }
    if (Array.isArray(ctx.files)) ctx.files.push(...written.filter((f) => !ctx.files.includes(f)));
    return { status: 'done', lines };
  },
};
