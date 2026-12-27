// core/setup/steps/files.mjs — step "files": branch `teamwain/setup-<date>`, commit, push, DRAFT PR into the default branch (T6b, issue #182).
// The default branch is never pushed to: the step refuses when the branch it would push equals it. Only the files `init` / the guide wrote are added (explicit paths, never `git add -A`).
// An open PR from the same branch = nothing to do (second run changes nothing).
import { ghApi, brief, stepT } from './exec.mjs';

export const SETUP_BRANCH_PREFIX = 'teamwain/setup-';
const repoOfUrl = (u) => (/[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(u).trim()) ?? [])[1];

export const filesStep = {
  id: 'files',
  plan: (ctx) => [stepT(ctx)('setup.files.plan', { branch: `${SETUP_BRANCH_PREFIX}${ctx?.date ?? stepT(ctx)('setup.files.planDate')}` })],
  async apply(ctx) {
    const tr = stepT(ctx);
    const git = (...args) => ctx.exec('git', args, { cwd: ctx.root });
    const def = ctx.config.project.defaultBranch;
    const branch = `${SETUP_BRANCH_PREFIX}${ctx.date}`;
    const fail = (msg) => ({ status: 'failed', lines: [`files: ${msg}`], manual: [tr('setup.files.manualFail', { branch, def })] });
    if (branch === def) return fail('refusing to push to the default branch');
    if (git('rev-parse', '--is-inside-work-tree').status !== 0) return fail(`${ctx.root} is not a git repository (clone ${ctx.repo} and run setup there)`);
    const origin = git('remote', 'get-url', 'origin');
    if (origin.status !== 0 || repoOfUrl(origin.stdout)?.toLowerCase() !== ctx.repo.toLowerCase()) return fail(`the remote "origin" is not ${ctx.repo}`);
    const open = ghApi(ctx.exec, 'GET', `/repos/${ctx.repo}/pulls?state=open&head=${encodeURIComponent(`${ctx.repo.split('/')[0]}:${branch}`)}`);
    if (Array.isArray(open) && open.length) return { status: 'nochange', lines: [`files: PR already open (${open[0].html_url})`] };
    const paths = ctx.files ?? [];
    if (!paths.length) return { status: 'nochange', lines: ['files: no file to commit'] };
    const dirty = git('status', '--porcelain', '--', ...paths);
    if (dirty.status !== 0) return fail(`git status: ${brief(dirty.stderr)}`);
    if (!dirty.stdout.trim()) return { status: 'nochange', lines: ['files: nothing to commit (the files are already committed)'] };
    if (!(await ctx.confirm(tr('setup.files.confirm', { branch, count: paths.length, def, repo: ctx.repo })))) return { status: 'skipped', lines: ['files: declined'], manual: [tr('setup.files.manualDeclined', { branch, def })] };
    const current = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
    const steps = [current === branch ? null : ['switch', '-c', branch], ['add', '--', ...paths], ['commit', '-m', tr('setup.files.commit'), '--', ...paths], ['push', '-u', 'origin', branch]].filter(Boolean);
    for (const s of steps) {
      if (s[0] === 'push' && (s.includes(def) || s.some((x) => x === '--force' || x === '-f'))) return fail('refusing an unsafe push');
      const r = git(...s);
      if (r.status !== 0) return fail(`git ${s[0]} failed: ${brief(r.stderr)}`);
    }
    try {
      const pr = ghApi(ctx.exec, 'POST', `/repos/${ctx.repo}/pulls`, { title: tr('setup.files.prTitle'), head: branch, base: def, draft: true, body: tr('setup.files.prBody') });
      return { status: 'done', lines: [`files: draft PR ${pr?.html_url ?? '(created)'}`], prUrl: pr?.html_url };
    } catch (e) { return { status: 'failed', lines: [`files: branch pushed, PR failed: ${e.message}`], manual: [tr('setup.files.manualPr', { branch, def })] }; }
  },
};
