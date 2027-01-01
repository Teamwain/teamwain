// core/blocks/added-run.mjs — T99d (#1040): `teamwain blocks add | remove`: from the arguments to the result and its words. These blocks are paid know-how, so they go only into a project GitHub itself calls private, and only into a folder that is sent there.
import { realRoot } from '#core/init/fs-safe.mjs';
import { loadProject } from '#core/init/project.mjs';
import { t } from '#core/i18n/index.mjs';
import { ChangedSincePlan, NotPutBack, writeFault } from '#core/setup/as-planned.mjs';
import { onlySentTo } from './origin.mjs';
import { addPlan, readAdded, removePlan, writeAdded } from './added.mjs';

/** `private` | `public` | `unknown`: GitHub decides, never the settings of the project. */
export async function visibilityOf(gh, repo) {
  try { const data = await gh.call('GET', `/repos/${repo}`); return data?.private === true && data.visibility !== 'internal' ? 'private' : data?.private === false || data?.visibility === 'internal' ? 'public' : 'unknown'; } catch { return 'unknown'; }
}

/** @returns {Promise<{ state: 'refused'|'ready'|'done', action: 'add'|'remove', repo: string, problems: object[], add?: string[], update?: string[], same?: string[], skipped?: object[], remove?: string[] }>} without `yes` nothing is written */
export async function changeBlocks({ action, dir, source, ids = [], yes = false, gh }) {
  const root = realRoot(dir);
  const project = loadProject(root);
  const repo = project.config.project.repo;
  const { write, ...plan } = action === 'add' ? addPlan(root, source, project, ids) : removePlan(root, project, ids);
  const result = { action, repo, ...plan };
  if (action === 'add') {
    const seen = await visibilityOf(gh(repo), repo);
    if (seen !== 'private') return { ...result, state: 'refused', problems: [{ code: seen, items: [repo] }] };
    if (!onlySentTo(root, repo)) return { ...result, state: 'refused', problems: [{ code: 'otherOrigin', items: [repo] }] };
  }
  if (plan.problems.length) return { ...result, state: 'refused' };
  try { if (yes) writeAdded(root, project.manifest, write); } catch (e) { if (!(e instanceof ChangedSincePlan || e instanceof NotPutBack)) throw e; return { ...result, state: 'refused', problems: [{ code: e instanceof NotPutBack ? 'notPutBack' : 'changed', items: e.paths }], fault: e }; }
  return { ...result, state: yes ? 'done' : 'ready' };
}

/** @param {Awaited<ReturnType<typeof changeBlocks>>} r */
export function blocksLines(r, lang) {
  const T = (key, items) => t(`cli.blocks.${key}`, { items: items.join(', ') }, lang);
  if (r.state === 'refused') return r.problems.map((p) => (r.fault ? writeFault(r.fault, lang) : T(p.code, p.items)));
  const done = r.state === 'done' ? 'Done' : '';
  const part = (key, items = []) => (items.length ? [T(key, items)] : []);
  return [
    ...part(`add${done}`, r.add), ...part(`update${done}`, r.update), ...part('same', r.same), ...part(`remove${done}`, r.remove),
    ...part('skippedKnown', r.skipped?.filter((s) => s.why === 'known').map((s) => s.id)), ...part('skippedProfile', r.skipped?.filter((s) => s.why === 'profile').map((s) => s.id)),
    T(done ? 'next' : 'confirm', []),
  ];
}

/** For `doctor`: ids of the added blocks of a project; a damaged list = null. */
export const addedIds = (root) => { try { return readAdded(root).map((b) => b.id); } catch { return null; } };
