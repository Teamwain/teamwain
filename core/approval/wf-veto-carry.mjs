// Ported from <upstream> scripts/release/lib/wf-veto-carry.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// wf-veto-carry.mjs — VETO-WF-PODPIS-PO-DOROVNANI (#1441): does the reviewer signature of an earlier head `S`
// still hold for the current head `H` of a workflow PR after the captain's update-branch (a clean "merge default branch into branch")?
// Pure module, no IO: the caller (wf-veto-verify.mjs › gatherDecision) reads the chain, the files and the statuses through GET only.
// POUCENI(#1441): update-branch (CAPTAIN-WF-1 › prepare_wf) makes a new head → the signature on the exact head no longer matched and every
// workflow PR behind the default branch ended on a tap. A signature is carried ONLY across ≤ 3 clean merges with equal +/-/context lines; anything else = no.
// Tests: __tests__/wf-veto-carry.test.mjs.

export const MAX_CARRY_HOPS = 3;
const SHA_RE = /^[0-9a-f]{40}$/;
const isSha = (s) => typeof s === 'string' && SHA_RE.test(s);
const no = (reason) => ({ ok: false, reason });

/**
 * Added / removed AND context lines of a unified patch in order, without the line numbers of `@@` headers (a merge of the default branch only shifts them).
 * POUCENI(#1653): context counts — the same +/- lines moved to another job / step would otherwise pass as the signed change (test (m)).
 * `\ No newline at end of file` markers are kept (they change what the line means). Not a string = null.
 */
export function changedLines(patch) {
  if (typeof patch !== 'string') return null;
  const out = [];
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) { out.push('@@'); continue; }
    if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ') || line.startsWith('\\')) out.push(line);
  }
  return out;
}

const sameLines = (a, b) => a !== null && b !== null && a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * Do the PR files at `H` and at `S` carry the same change? Same set of `filename`, the same `status` and `previous_filename`
 * and for every file the same added / removed lines (hunk positions ignored). Missing patch on either side = no (fail closed).
 * @returns {{ ok: boolean, reason: string }}
 */
export function sameChange(filesNow, filesSigned) {
  if (!Array.isArray(filesNow) || !Array.isArray(filesSigned) || filesNow.length === 0) return no('seznam souborů chybí');
  if (filesNow.length !== filesSigned.length) return no(`jiný počet souborů (${filesSigned.length} → ${filesNow.length})`);
  const signed = new Map();
  for (const f of filesSigned) {
    if (typeof f?.filename !== 'string' || signed.has(f.filename)) return no('neplatný seznam souborů podepsané hlavy');
    signed.set(f.filename, f);
  }
  const seen = new Set();
  for (const f of filesNow) {
    if (typeof f?.filename !== 'string' || seen.has(f.filename)) return no('neplatný seznam souborů hlavy');
    seen.add(f.filename);
    const s = signed.get(f.filename);
    if (!s) return no(`soubor ${f.filename} u podepsané hlavy chybí`);
    if (f.status !== s.status || (f.previous_filename ?? null) !== (s.previous_filename ?? null)) return no(`${f.filename}: jiný stav nebo původní jméno`);
    if (!sameLines(changedLines(f.patch), changedLines(s.patch))) return no(`${f.filename}: jiné přidané, odebrané nebo kontextové řádky`);
  }
  return { ok: true, reason: 'ok' };
}

/**
 * Walk the first-parent chain from `head` through `commits` (GET /pulls/N/commits: `{ sha, parents: [{ sha }] }`): the merge commits
 * (exactly 2 parents) passed, at most MAX_CARRY_HOPS. Returns hops `{ sha, parents: [sha, sha] }` newest first; the candidates for `S`
 * are `hops[i].parents[0]`. Stops at the first commit that is not a 2-parent merge or is not in the list. Invalid input = [].
 */
export function mergeHops(head, commits) {
  if (!isSha(head) || !Array.isArray(commits)) return [];
  const byShas = new Map();
  for (const c of commits) if (isSha(c?.sha) && Array.isArray(c.parents)) byShas.set(c.sha, c.parents.map((p) => p?.sha));
  const hops = [];
  let cur = head;
  while (hops.length < MAX_CARRY_HOPS) {
    const parents = byShas.get(cur);
    if (!parents || parents.length !== 2 || !parents.every(isSha)) break;
    hops.push({ sha: cur, parents });
    cur = parents[0];
  }
  return hops;
}

/**
 * May the signature of `signedSha` be recognised for `head`? ALL must hold (anything missing = `ok: false`):
 * - `chain` = merge hops from `head` to `signedSha` (newest first, 1…MAX_CARRY_HOPS): `chain[0].sha === head`, every hop has EXACTLY
 *   2 parents, its first parent is the next hop (the last one's = `signedSha`), its second parent is an ancestor of the default branch
 *   (`masterAncestors` = Set of SHAs reachable from it, read by the caller);
 * - the PR change at `head` (`filesNow`) and at `signedSha` (`filesSigned`) is the same (`sameChange`: +/- and context lines).
 * Eligibility (`workflowVetoEligible` over the patches of `head`) stays in decideWorkflowVeto.
 * @returns {{ ok: boolean, signedSha?: string, reason: string }}
 */
export function carryFrom({ head, signedSha, chain, masterAncestors, filesNow, filesSigned } = {}) {
  try {
    if (!isSha(head) || !isSha(signedSha) || head === signedSha) return no('neplatná hlava nebo podepsaná SHA');
    if (!Array.isArray(chain) || chain.length === 0) return no('hlava nevznikla dorovnáním (žádný merge commit)');
    if (chain.length > MAX_CARRY_HOPS) return no(`víc než ${MAX_CARRY_HOPS} dorovnání`);
    if (!(masterAncestors instanceof Set) || masterAncestors.size === 0) return no('předky výchozí větve nejde zjistit');
    if (chain[0]?.sha !== head) return no('řetěz nezačíná na hlavě');
    for (let i = 0; i < chain.length; i++) {
      const hop = chain[i];
      const parents = hop?.parents;
      if (!Array.isArray(parents) || parents.length !== 2 || !parents.every(isSha)) return no(`${String(hop?.sha).slice(0, 8)}: není merge se 2 rodiči`);
      const next = i + 1 < chain.length ? chain[i + 1]?.sha : signedSha;
      if (parents[0] !== next) return no(`${hop.sha.slice(0, 8)}: první rodič není předchozí hlava`);
      if (!masterAncestors.has(parents[1])) return no(`${hop.sha.slice(0, 8)}: druhý rodič není předek výchozí větve`);
    }
    const same = sameChange(filesNow, filesSigned);
    if (!same.ok) return no(`změna PR se liší: ${same.reason}`);
    return { ok: true, signedSha, reason: `podpis z ${signedSha.slice(0, 8)} přenesen přes ${chain.length}× čisté dorovnání` };
  } catch (err) {
    return no(`přenos podpisu selhal: ${String(err?.message ?? err).slice(0, 120)} (fail closed)`);
  }
}
