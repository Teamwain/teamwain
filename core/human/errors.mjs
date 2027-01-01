// core/human/errors.mjs — known failures of an installed factory, explained for a person (T10g, issue #257).
// The table: id -> pattern over the RAW log (English output of GitHub / the tools). The texts (title, what happened, what to do) are in locales/<lang>/human.json
// under `human.error.<id>.*`. Order matters: the specific causes first, the general 403 last.
import { t } from '#core/i18n/index.mjs';

export const KNOWN_ERRORS = Object.freeze([
  { id: 'missingTag', re: /(unable to (?:find|resolve) (?:version|action)|couldn'?t find remote ref|reference not found|no such ref|not a valid ref)/i },
  { id: 'secretInCode', re: /secret-scan: \d+ suspected keys?/i },
  // T88l: one id per kind of finding, because the advice differs. A changed approved add-on goes first: with several kinds in one log its "do not remove it" must win.
  { id: 'changedAddon', re: /ai-addon-guard: \d+ finding\(s\) \([^)\n]*\bchanged\b/ },
  { id: 'lookalikeAddon', re: /ai-addon-guard: \d+ finding\(s\) \([^)\n]*\blookalike\b/ },
  { id: 'unapprovedAddon', re: /ai-addon-guard: \d+ finding\(s\) \([^)\n]*\bunapproved\b/ },
  { id: 'linkedAddon', re: /ai-addon-guard: \d+ finding\(s\) \([^)\n]*\b(?:link|submodule)\b/ },
  { id: 'storedLibraries', re: /ai-addon-guard: \d+ finding\(s\) \([^)\n]*\bnode_modules\b/ },
  { id: 'addonCheckNotRun', re: /ai-addon-guard: the check did not run/i },
  // T88e: the security checks of a starter project (core/security): a vulnerable library, a hole in the code, a check that did not run.
  { id: 'vulnerableLibrary', re: /deps-audit: [1-9]\d* nálezů high\/critical/i },
  { id: 'riskyCode', re: /NOVÝ nález (?:no-unsafe-html|no-eval|no-browser-secret|no-rls-off)\b/ },
  { id: 'securityCheckNotRun', re: /(deps-audit: 0 nálezů high\/critical, [1-9]|semgrep-run: [^\n]*kontrola PŘESKOČENA)/ },
  { id: 'missingSecret', re: /(input required and not supplied|secret [^\n]{0,60}(?:is not set|not found|is missing|is empty)|missing required secret|(?:token|api[_ -]?key)[^\n]{0,40}(?:is not set|is missing|not provided))/i },
  { id: 'pagesOff', re: /(get pages site failed|pages (?:is|are) (?:not enabled|disabled)|ensure github pages has been enabled)/i },
  { id: 'aiLimit', re: /(credit balance is too low|usage limit|rate_limit_error|insufficient_quota|exceeded your (?:current )?quota|overloaded_error)/i },
  { id: 'forbidden', re: /(resource not accessible by integration|\bHTTP 403\b|\b403\b[^\n]{0,20}forbidden|\bforbidden\b|status:? ?403)/i },
]);
export const ERROR_IDS = Object.freeze(KNOWN_ERRORS.map((e) => e.id));

/** The id of the first known failure in a (raw) log, or `null`. */
export const classifyFailure = (log) => KNOWN_ERRORS.find((e) => e.re.test(String(log ?? '')))?.id ?? null;

/** The texts of a failure: what it is, why, what to do (`actionHelp` = the same inside a help issue, which must not send the person to open one). An unknown failure gets an honest "we do not know this one yet" with the way to ask for help. */
export function explainError(id, lang) {
  const key = ERROR_IDS.includes(id) ? id : 'unknown';
  return { id: ERROR_IDS.includes(id) ? id : null, title: t(`human.error.${key}.title`, {}, lang), explain: t(`human.error.${key}.explain`, {}, lang), action: t(`human.error.${key}.action`, {}, lang), actionHelp: t(`human.error.${key}.actionHelp`, {}, lang) };
}

/**
 * T206: one sentence about a library whose licence is not common. It names the licence and whom to ask, never what the licence allows.
 * @param {{ name: string, licence: string|null, group: 'conditional'|'unknown', change: 'added'|'changed' }} l `name` and `licence` already cleaned by the caller
 */
export function explainLicence({ name, licence, group, change }, lang) {
  const kind = licence ? group : 'missing';
  return t(`human.licence.${change}.${kind}`, { name, licence }, lang);
}
