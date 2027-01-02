// core/setup/steps/files.mjs — step "files": branch `teamwain/setup-<date>`, commit, push, DRAFT PR into the default branch (T6b, issue #182).
// What to do is decided by git, not by what this run wrote (review of #1620): files of the installation that are changed or saved here and are not on GitHub are sent, or said. What cannot be told is said too.
// The default branch is never pushed to and nothing is forced (`pushOf`); only files of the installation are added (explicit paths, never `git add -A`). An open installation PR, of any day, gets the new answers.
import { ghApi, brief, stepT } from './exec.mjs';
import { refOf, setupGit } from '../setup-git.mjs';
import { moveAnswers } from '../move-answers.mjs';

export const SETUP_BRANCH_PREFIX = 'teamwain/setup-';
const repoOfUrl = (u) => (/[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(u).trim()) ?? [])[1];
const isSetup = (name, def) => Boolean(name?.startsWith(SETUP_BRANCH_PREFIX)) && name !== def;

/** The only push there is: a branch of the installation to the branch of the same name, whatever git is set to do by itself. */
export function pushOf(branch, def) {
  if (!isSetup(branch, def)) throw new Error(`refusing to push to ${branch}: not a branch of the installation`);
  return ['push', '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`];
}

/** Everything the step decides by. `problem` = it cannot be told what GitHub has, `how` = the text about it. */
function lookAround(ctx, g, def) {
  const pulls = (query) => { const got = ghApi(ctx.exec, 'GET', `/repos/${ctx.repo}/pulls?${query}`); return Array.isArray(got) ? got : []; };
  const heads = g.onGithub(); if (!heads) return { problem: 'cannot ask GitHub what it has' };
  if (!heads.has(def)) return { problem: `origin has no branch ${def}`, how: 'manualNoDefault' };
  const open = pulls('state=open&per_page=100').filter((p) => isSetup(p.head?.ref, def) && p.head.repo?.full_name?.toLowerCase() === ctx.repo.toLowerCase()); // the newest is first
  const current = g.current(), local = g.branches(SETUP_BRANCH_PREFIX);
  const closed = new Map(); // a branch whose PR was merged or closed is never sent again
  for (const b of local.filter((x) => !open.some((p) => p.head.ref === x))) { const [pr] = pulls(`state=all&head=${encodeURIComponent(`${ctx.repo.split('/')[0]}:${b}`)}`); if (pr) closed.set(b, pr); }
  if (!g.fetch([...new Set([def, current, ...local, ...open.map((p) => p.head.ref)])].filter((b) => heads.has(b)))) return { problem: 'cannot get from GitHub what it has' };
  const inPrs = open.map((p) => refOf(p.head.ref)), places = inPrs.length ? inPrs : [refOf(def)];
  /** Files of the installation saved in commits of `from`, that no PR and not the default branch has; `null` = it cannot be told. `branch` = the branch of the installation it is, else what is on GitHub in any branch counts. */
  const unsent = (from, branch) => {
    const pr = closed.get(branch);
    if (pr) g.bring(pr.head?.sha); // still not here = git cannot answer below
    return g.unsent(from, [refOf(def), ...inPrs, ...(pr ? [pr.head.sha] : []), ...(branch ? [] : ['--remotes=origin'])], places);
  };
  const others = local.filter((b) => b !== current).map((b) => ({ branch: b, files: unsent(`refs/heads/${b}`, b) }));
  const free = (n = 1) => { const name = `${SETUP_BRANCH_PREFIX}${ctx.date}${n > 1 ? `-${n}` : ''}`; return heads.has(name) || g.has(name) ? free(n + 1) : name; };
  return { open, current, closed, places, unsent, others, free };
}

export const filesStep = {
  id: 'files',
  plan: (ctx) => [stepT(ctx)('setup.files.plan', { branch: `${SETUP_BRANCH_PREFIX}${ctx?.date ?? stepT(ctx)('setup.files.planDate')}` })],
  async apply(ctx) {
    const tr = stepT(ctx), def = ctx.config.project.defaultBranch, g = setupGit(ctx.exec, ctx.root), { git } = g;
    const failed = (msg, manual) => ({ status: 'failed', lines: [`files: ${msg}`], manual: [manual] });
    const byHand = (msg) => failed(msg, tr('setup.files.manualFail', { branch: `${SETUP_BRANCH_PREFIX}${ctx.date}`, def }));
    if (git('rev-parse', '--is-inside-work-tree').status !== 0) return byHand(`${ctx.root} is not a git repository (clone ${ctx.repo} and run setup there)`);
    const origin = git('remote', 'get-url', 'origin');
    if (origin.status !== 0 || repoOfUrl(origin.stdout)?.toLowerCase() !== ctx.repo.toLowerCase()) return byHand(`the remote "origin" is not ${ctx.repo}`);

    const { problem, how = 'manualNoAnswer', open, current, closed, places, unsent, others, free } = lookAround(ctx, g, def);
    if (problem) return failed(problem, tr(`setup.files.${how}`, { def }));
    const written = ctx.files ?? [], changed = g.changed(written), waiting = others.filter((o) => o.files?.length);
    const own = isSetup(current, def) && !closed.has(current), pr = own ? open.find((p) => p.head.ref === current) : open[0], url = pr?.html_url;
    const alsoIn = waiting.map(({ branch: b }) => { const its = open.find((p) => p.head.ref === b); return its ? `files: the branch ${b} holds answers that are not on GitHub yet, so not in the open PR (${its.html_url})` : `files: the branch ${b} holds installation files that are not on GitHub in any PR`; }), ignored = g.ignored(written);
    const notes = [...alsoIn, ...(ignored.length ? [`files: kept out by .gitignore, so not in any PR: ${ignored.join(', ')}`] : [])];
    /** Nothing to send from here. */
    const nothing = (...saved) => ({ status: 'nochange', ...(pr ? { waits: url } : {}), lines: [`files: ${pr ? `PR already open (${url})` : 'nothing to commit (the files are already committed)'}${saved.includes(null) ? '; whether it has everything saved here cannot be told' : ''}`, ...notes] });
    /** The answers are in the wrong place: how to get them to `branch`. */
    const move = (msg, key, o, vars = {}) => { const { commands, stashed } = moveAnswers(g, { def, changed: [], ...o }); return failed(msg, [tr(`setup.files.${key}`, { branch: o.branch, def, commands, ...vars }), ...(stashed ? [tr('setup.files.stashKept')] : [])].join(' ')); };
    /** `branch` with what is on it goes to GitHub; `files` are committed first. */
    const send = async (branch, { files, question, more }) => {
      if (!(await ctx.confirm(tr(`setup.files.${question}`, { branch, count: files.length, more, def, repo: ctx.repo, url })))) return { status: 'skipped', lines: ['files: declined'], manual: [tr('setup.files.manualDeclined', { branch, def })] };
      const push = pushOf(branch, def);
      for (const s of [...(own ? [] : [['switch', '-c', branch]]), ...(files.length ? [['add', '--', ...files], ['commit', '-m', tr('setup.files.commit'), '--', ...files]] : []), push]) {
        const r = git(...s);
        if (r.status !== 0) return s === push ? failed(`git push failed: ${brief(r.stderr)}`, tr('setup.files.manualPush', { branch })) : byHand(`git ${s[0]} failed: ${brief(r.stderr)}`);
      }
      if (own && pr) return { status: 'done', lines: [`files: ${branch} was sent into the open PR (${url})`, ...notes], prUrl: url };
      try {
        const made = ghApi(ctx.exec, 'POST', `/repos/${ctx.repo}/pulls`, { title: tr('setup.files.prTitle'), head: branch, base: def, draft: true, body: tr('setup.files.prBody') });
        return { status: 'done', lines: [`files: draft PR ${made?.html_url ?? '(created)'}`, ...notes], prUrl: made?.html_url };
      } catch (e) { return failed(`branch pushed, PR failed: ${e.message}`, tr('setup.files.manualPr', { branch, def })); }
    };
    const files = changed.length ? [...new Set([...written, ...changed])] : [];

    if (own) {
      const more = g.ahead('HEAD', refOf(pr ? current : def)), saved = pr ? [] : unsent('HEAD', current);
      if (more === null || saved === null) return failed(`cannot tell what of ${current} is not on GitHub yet`, tr('setup.files.manualPush', { branch: current }));
      return !files.length && !(pr ? more : saved.length) ? nothing(...others.map((o) => o.files)) : send(current, { files, more, question: pr ? 'confirmOpenPr' : 'confirmAgain' });
    }
    const saved = unsent('HEAD', isSetup(current, def) ? current : null), from = current ?? 'HEAD';
    const isNews = changed.length > 0 && places.every((p) => g.otherIn(null, changed, p).length), here = { changed: isNews ? changed : [], ...(saved?.length ? { saved: { from, files: saved } } : {}) };
    if (pr && (isNews || saved?.length)) return move(`the new answers are not in the open PR (${url})`, 'manualOpenPr', { branch: pr.head.ref, isNew: false, ...here }, { url });
    if (isNews) {
      const mine = g.ahead('HEAD', refOf(def)); // the PR would carry them too, and the question names only the files
      if (mine !== 0) return move(mine === null ? `cannot tell what is not in origin/${def} yet` : `${mine} commit(s) here are not in origin/${def} yet, the installation PR would carry them`, 'manualOwnWork', { branch: free(), isNew: true, ...here });
      if (g.isOlder(refOf(def))) return move(`origin/${def} has a newer installation than this copy`, 'manualOlder', { branch: free(), isNew: true, ...here });
      return send(free(), { files, question: 'confirm' });
    }
    if (saved?.length) return move(`the installation files saved in ${from} are not on GitHub in any PR`, 'manualSaved', { branch: free(), isNew: true, ...here }, { from });
    if (waiting.length) { const [{ branch, files: left }] = waiting; return { ...move('', 'manualSaved', closed.has(branch) ? { branch: free(), isNew: true, saved: { from: branch, files: left } } : { branch, isNew: false }, { from: branch }), lines: alsoIn }; }
    return nothing(saved, ...others.map((o) => o.files));
  },
};
