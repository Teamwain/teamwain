// core/ui/rules-card.mjs — the open rule proposals of T20b (#459) for the strip "Waiting for you" of the Pulpit (T20c, #483).
// PUBLIC document: only the number, the link and ONE sentence about the cause taken from the catalog `ui` (a closed list of causes). Never the title, the body, the area or a comment.
// No new state file and no new config key: the proposals are the open issues with the label of `retro-rules.mjs` (state lives in GitHub); a failed call = no proposals.
import { loadProjectFile } from '#core/config/index.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { RETRO_CAUSES } from '#core/dispatch/retro-ledger.mjs';
import { RULE_LABEL } from '#core/dispatch/retro-rules.mjs';
import { httpsUrl } from './status.mjs';

export const MAX_RULES = 5;
/** The causes a proposal may carry in public: the closed list of the retro ledger without `unknown` (nothing to say about it). */
export const RULE_CAUSES = Object.freeze(RETRO_CAUSES.filter((c) => c !== 'unknown'));
// The marker is written by `ruleMark` (retro-rules.mjs); a test pins that both stay in step. The area part is read only to be thrown away.
const MARK_RE = /<!--\s*retro-rule:\s*([a-z-]+)\s*\|\s*\S+\s*-->/u;
const RISK_B_RE = /^risk:\s*B\s*$/mu;
const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);
const githubUrl = (u) => { const s = httpsUrl(u); return s !== null && new URL(s).hostname === 'github.com' ? s : null; };

/** The sentence of a cause in every language (catalog `ui`, no model). */
export const causeSentences = (cause) => Object.fromEntries(LANGUAGES.map((l) => [l, { text: t(`ui.rules.cause.${cause}`, {}, l) }]));

/** `[{ number, url, text }]` of the open proposals of the rule label in the queue state `navrh` with risk B; at most MAX_RULES, oldest number first. Never throws. */
export async function buildRuleProposals({ api, repo, root }) {
  try {
    let wq = null; try { wq = loadProjectFile('workQueue', root); } catch { /* a project without the queue file: the default state label */ }
    const navrh = wq?.labels?.state?.navrh ?? null; // no queue file = no state label to require (the rule label, risk B and the marker still must match)
    const list = await api('GET', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(RULE_LABEL)}&per_page=30`);
    return (Array.isArray(list) ? list : []).filter((i) => i && !i.pull_request && Number.isInteger(i.number) && i.number > 0 && githubUrl(i.html_url))
      .filter((i) => (navrh === null || (i.labels ?? []).some((l) => (typeof l === 'string' ? l : l?.name) === navrh)) && RISK_B_RE.test(String(i.body ?? '')))
      .map((i) => ({ number: i.number, cause: MARK_RE.exec(String(i.body ?? ''))?.[1], url: githubUrl(i.html_url) }))
      .filter((i) => RULE_CAUSES.includes(i.cause)) // a cause outside the closed list is not published at all
      .sort((a, b) => a.number - b.number).slice(0, MAX_RULES)
      .map((i) => ({ number: i.number, url: i.url, text: causeSentences(i.cause) }));
  } catch { return []; }
}

/** Problems of `pulpit.rules` (optional, a list of 1 to MAX_RULES). @returns {string[]} */
export function ruleProblems(rules) {
  if (!Array.isArray(rules) || rules.length === 0 || rules.length > MAX_RULES) return [`rules: a list of 1 to ${MAX_RULES}`];
  const sentenceSet = new Set(RULE_CAUSES.flatMap((c) => LANGUAGES.map((l) => `${l}|${t(`ui.rules.cause.${c}`, {}, l)}`)));
  return rules.flatMap((r, n) => {
    const at = `rules[${n}]`;
    const out = only(r, ['number', 'url', 'text']).map((x) => `${at}: ${x}`);
    if (!Number.isInteger(r?.number) || r.number < 1) out.push(`${at}.number: positive integer`);
    if (githubUrl(r?.url) === null) out.push(`${at}.url: a github.com URL`);
    out.push(...only(r?.text, LANGUAGES).map((x) => `${at}.text: ${x}`));
    for (const l of LANGUAGES) {
      out.push(...only(r?.text?.[l], ['text']).map((x) => `${at}.text.${l}: ${x}`));
      if (!sentenceSet.has(`${l}|${r?.text?.[l]?.text}`)) out.push(`${at}.text.${l}.text: only a sentence of the cause catalog`); // the public text is a closed set
    }
    return out;
  });
}
