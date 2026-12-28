// Ported from <upstream> scripts/release/lib/batch-build.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Batch assembly (prepare_batch); the PR code is NOT run (git over a clone only). Logic 1:1; imports from core/merge.
import { mergeAndResolve, BOT_NAME, BOT_EMAIL } from '#core/merge/conflict-resolve.mjs';
import { CONFLICT_ALLOWLIST } from '#core/merge/conflict-allowlist.mjs';

const WORKFLOWS = '.github/workflows/';

/** Uklidí rozpracovaný merge a soubory vyrobené generátory (každé PR začíná z čistého stromu). */
function clean(git) {
  git(['reset', '-q', '--hard'], { allowFail: true });
  git(['clean', '-fdq'], { allowFail: true });
}

const lines = (r) => r.stdout.split('\n').filter(Boolean);

/**
 * @param git        makeGit(workdir, env) nad klonem, ve kterém jsou `refs/remotes/origin/<větev PR>` všech PR a objekt `baseSha`
 * @param baseSha    master, nad kterým se dávka staví
 * @param prs        [{ n, ref, head, title }] v pořadí slučování; `head` = hlavička PR, kterou prepare přečetl z API
 * @param generators async (workdir, files) => { ok } — přegenerování vygenerovaných oblastí (viz appGenerators)
 * @param allowWf    #1262: true = PR, kterému workflow přinesl master, v dávce zůstane s `needsWf` (push_wf + syncHead tokenem s právem
 *                   workflows); false = odloženo jako dřív (`how: 'workflows'`)
 * @returns { entries: [{ n, head, tree, commit, resolved?, needsWf? }], excluded: [{ n, status, reason, how?, files? }], tip }
 *   status excluded: 'blocked' (ship-blocked + komentář), 'deferred' (štítek zůstává, komentář s postupem), 'skipped' (tiše, štítek zůstává)
 */
export async function buildBatch({ git, workdir, baseSha, prs, generators, allowlist = CONFLICT_ALLOWLIST, allowWf = false }) {
  const entries = [];
  const excluded = [];
  let prev = baseSha;
  for (const pr of prs) {
    clean(git);
    const x = await addPr({ git, workdir, baseSha, prev, pr, generators, allowlist, allowWf });
    clean(git);
    if (x.entry) { entries.push(x.entry); prev = x.entry.commit; } else excluded.push({ n: pr.n, ...x.excluded });
  }
  return { entries, excluded, tip: prev };
}

async function addPr({ git, workdir, baseSha, prev, pr, generators, allowlist, allowWf }) {
  const headRef = `refs/remotes/origin/${pr.ref}`;
  const actual = git(['rev-parse', '--verify', '-q', `${headRef}^{commit}`], { allowFail: true }).stdout.trim();
  if (actual !== pr.head) return { excluded: { status: 'skipped', reason: `hlavička PR se změnila při přípravě dávky (${pr.head.slice(0, 8)} → ${actual ? actual.slice(0, 8) : '?'})` } };

  // Vlastní změna workflow v PR: do dávky nikdy (plán je odfiltruje už podle API, tohle je druhá pojistka podle gitu).
  const own = lines(git(['diff', '--name-only', '--no-renames', `${baseSha}...${pr.head}`, '--', WORKFLOWS], { allowFail: true }));
  if (own.length) return { excluded: { status: 'deferred', how: 'workflows-conflict', reason: `odloženo (PR mění workflow: ${own.join(', ')})`, files: own } };

  git(['checkout', '-q', '-f', '-B', 'captain-pr', pr.head]);
  // POUCENI(#2137): a conflict only in an allowlisted file + a workflow from the default branch must not defer the PR when push_wf is on (allowWf).
  const r = await mergeAndResolve({ git, workdir, ref: prev, generators, allowlist, workflowsAllowed: allowWf });
  if (!r.ok) {
    if (r.deferred) return { excluded: { status: 'deferred', how: r.how, reason: r.reason, ...(r.files ? { files: r.files } : {}) } };
    return { excluded: { status: 'blocked', reason: `konflikt s masterem — ${r.reason}`, ...(r.files ? { files: r.files } : {}) } };
  }
  const tree = git(['write-tree']).stdout.trim();

  // Push do větve PR (finish) by změnil workflow, když master od vzniku větve workflow změnil → tokenem bez `workflows` GitHub odmítne.
  // #1262: s `allowWf` položka zůstane a dostane `needsWf` (větev dávky pushne push_wf, větev PR syncHead tokenem s právem workflows).
  const wf = lines(git(['diff', '--name-only', '--no-renames', pr.head, tree, '--', WORKFLOWS]));
  if (wf.length && !allowWf) return { excluded: { status: 'deferred', how: 'workflows', reason: 'odloženo (workflow, ruční update-branch)', files: wf } };

  const prevTree = git(['rev-parse', `${prev}^{tree}`]).stdout.trim();
  if (tree === prevTree) return { excluded: { status: 'skipped', reason: 'PR nemění nic proti masteru s dosud přidanými PR (obsah už v něm je)' } };

  const msg = `captain: dávka — #${pr.n} ${String(pr.title ?? '').split('\n')[0]}`.slice(0, 200);
  const commit = git(['-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`, 'commit-tree', tree, '-p', prev, '-p', pr.head, '-m', msg]).stdout.trim();
  return { entry: { n: pr.n, head: pr.head, tree, commit, ...(r.clean ? {} : { resolved: r.files.map((f) => f.path) }), ...(wf.length ? { needsWf: true } : {}) } };
}
