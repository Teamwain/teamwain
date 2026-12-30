// Ported from <upstream> scripts/release/lib/captain.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — part: marks and texts of a deferred PR (split from captain.mjs for the 350-line limit; re-exported there).
// Port generalisation: names of the environment / secrets / docs from `names`, the default branch in texts from `defaultBranch`.

import { DEFAULT_TRAIN_NAMES, validBranch } from './names.mjs';

const branchOf = (b) => validBranch(b) ?? '<výchozí větev>';

// Značka v komentáři „odloženo“: podle ní se pozná, že komentář už v PR je (další běh ho nepíše znovu).
export const DEFER_MARK = '<!-- captain:defer-workflows -->';
export const DEFER_REASON = 'odloženo (workflow, ruční update-branch)';
export const DEFER_SETUP_REASON = 'odloženo (workflow, identita s právem workflows není připravená)';
export const tokenNoWorkflows = (names = DEFAULT_TRAIN_NAMES) => `token ${names.secret} nemá právo Workflows (Read and write)`;
export const TOKEN_NO_WORKFLOWS = tokenNoWorkflows();

/** 403 z update-branch kvůli změně v `.github/workflows/` (token kapitána právo `workflows` nemá a mít nemá). */
export const isWorkflowsDenied = (r) => r.status === 403 && /without\s+`?workflows`?\s+permission/i.test(String(r.data?.message ?? ''));

// PR-CONFLICT-1b: konflikt přímo v souboru workflow — update-branch nepomůže, větev se musí sloučit s masterem ručně.
export const DEFER_CONFLICT_MARK = '<!-- captain:defer-workflows-conflict -->';

// CAPTAIN-WF-1 (cesta „workflow“, lib/workflows-path.mjs): environment cesty „workflow“ (names.environment) nebo jeho secret chybí / token nemá právo.
export const DEFER_SETUP_MARK = '<!-- captain:defer-workflows-setup -->';
// CAPTAIN-WF-1: během čekání na schválení se pohnul master — brána viděla jiný strom, než by se sloučil.
export const DEFER_STALE_MARK = '<!-- captain:defer-workflows-stale -->';
// CAPTAIN-STALE-WF-1: master přináší workflow a lokální sloučení s ním má konflikt — kapitán ho nepushne (token bez `workflows`).
export const DEFER_LOCAL_CONFLICT_MARK = '<!-- captain:defer-local-merge-conflict -->';
// SHIP-SHA-1: kontrola vazby review na SHA nejde provést (chybí klíč HMAC v environmentu captain-workflows) — nic se neodmítá, jen odkládá.
export const DEFER_REVIEW_SETUP_MARK = '<!-- captain:defer-review-setup -->';
export const DEFER_REVIEW_SETUP_REASON = 'odloženo (kontrola review na SHA není připravená)';
const DEFER_MARKS = { workflows: DEFER_MARK, 'workflows-conflict': DEFER_CONFLICT_MARK, 'workflows-setup': DEFER_SETUP_MARK, 'workflows-stale': DEFER_STALE_MARK, 'review-setup': DEFER_REVIEW_SETUP_MARK, 'local-merge-conflict': DEFER_LOCAL_CONFLICT_MARK };

/** Text postupu podle druhu odložení (exportovaný kvůli testům). */
export function deferStep(how, n, { files = [], detail = '', names = DEFAULT_TRAIN_NAMES, defaultBranch } = {}) {
  const br = branchOf(defaultBranch);
  if (how === 'workflows-conflict') return `Konflikt s výchozí větví je v souboru workflow (${files.map((f) => `\`${f}\``).join(', ')}) a ten kapitán neřeší. Ve větvi PR pod vlastním přihlášením: \`git fetch origin && git merge origin/${br}\`, vyřešte konflikt, \`git push\`. Pak ji kapitán vezme v dalším běhu.`;
  if (how === 'workflows-setup') return `PR mění workflow (nebo ho do větve přinese výchozí větev) a kapitán ho umí zpracovat jen identitou s právem workflows po schválení vlastníkem. Ta zatím není připravená${detail ? `: ${detail}` : ''}.\n\nBuď ji vlastník připraví (environment \`${names.environment}\` omezený na větev ${br} se secrety \`${names.secret}\` a \`${names.hmacSecret}\`, postup v \`${names.docs}\`), nebo PR slučte ručně: \`gh pr update-branch ${n}\` a sloučení pod vlastním přihlášením. Štítek \`ready-to-ship\` zůstává, kapitán to zkusí znovu v dalším běhu.`;
  if (how === 'review-setup') return `Kapitán ověřuje, že hlava PR je přesně to SHA, které prošlo review (status \`release-train/review-sha\`), a to teď nejde${detail ? `: ${detail}` : ''}.\n\nVlastník doplní secret \`${names.hmacSecret}\` do environmentu \`${names.environment}\` (postup v \`${names.docs}\`, oddíl o vazbě review na SHA). Štítek \`ready-to-ship\` zůstává, kapitán to zkusí znovu v dalším běhu.`;
  if (how === 'local-merge-conflict') return `Výchozí větev od rozvětvení změnil workflow a sloučení větve s výchozí větví má konflikt${files.length ? ` (${files.map((f) => `\`${f}\``).join(', ')})` : ''}. Kapitán ho nevyřeší ani nepushne (token bez práva workflows). Ve větvi PR pod vlastním přihlášením: \`git fetch origin && git merge origin/${br}\`, vyřešte konflikt, \`git push\`. Pak ji kapitán vezme v dalším běhu.`;
  if (how === 'workflows-stale') return 'Během čekání na schválení se pohnula výchozí větev, takže brána `check:full` viděla jiný strom, než by se teď sloučil. Nic se nesloučilo; kapitán PR vezme znovu v dalším okně (znovu aktualizace, brána a schválení).';
  return `Větev potřebuje aktualizaci pod účtem s právem workflows: \`gh pr update-branch ${n}\` (pod vlastním přihlášením). Pak ji kapitán vezme v dalším běhu.`;
}

/**
 * Odložení PR: štítek `ready-to-ship` ZŮSTÁVÁ (žádný ship-blocked), do PR jde jeden komentář s postupem.
 * `how` = 'workflows' (master přináší změnu workflow → `gh pr update-branch`) | 'workflows-conflict' (konflikt ve workflow → ruční merge)
 *       | 'workflows-setup' (cesta „workflow“ není připravená) | 'workflows-stale' (master se pohnul během čekání na schválení)
 *       | 'local-merge-conflict' (CAPTAIN-STALE-WF-1: master přináší workflow a sloučení s ním má konflikt → ruční merge).
 */
export async function deferPr(gh, n, runUrl, { how = 'workflows', files = [], detail = '', names = DEFAULT_TRAIN_NAMES, defaultBranch } = {}) {
  const mark = DEFER_MARKS[how] ?? DEFER_MARK;
  const comments = await gh.paginate(`/issues/${n}/comments`);
  if (comments.some((c) => String(c.body ?? '').includes(mark))) return { commented: false };
  const step = deferStep(how, n, { files, detail, names, defaultBranch });
  const body = `${mark}\n⏸️ Kapitán sloučení tohle PR v tomhle běhu odložil.\n\n${step}\n\n${runUrl ? `Běh: ${runUrl}\n\n` : ''}---\n_Generated by [Claude Code](https://claude.ai/code)_`;
  await gh.call('POST', `/issues/${n}/comments`, { body });
  return { commented: true };
}

