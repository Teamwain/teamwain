// core/dispatch/ready.mjs — T19a (#391): "Definition of Ready". A PURE check (no network, no AI) of an idea / assignment text: which areas are missing,
// so the factory asks the person instead of guessing (who is it for, what exactly must work, how do I know it is done, which data, which design).
// The text is DATA: it is only searched for words, never obeyed and never copied anywhere. Heuristics are simple and explainable: every area has a list of cues (see CUES).
import { t } from '#core/i18n/index.mjs';
import { USE_DEFAULTS_MAX_CHARS } from '#core/human/constants.mjs';

/** The areas in the order of the questions. `design` is only reported for a UI task of a project without `design/` (the input itself comes in T19b). */
export const READY_AREAS = Object.freeze(['who', 'what', 'done', 'data', 'design']);
/** A text longer than this is cut before matching (the check must stay cheap and the text is never trusted). */
export const MAX_SCAN = 20000;

// Cues are word stems (a cue must start a word), matched case-insensitively without diacritics, in cs / en / de. A cue only says "the text talks about it", never "the text is good".
const CUES = Object.freeze({
  who: ['pro koho', 'uzivatel', 'zakaznik', 'klient', 'cilov', 'tym ', 'rodin', 'studen', 'ucitel', 'majitel', 'admin', 'for whom', 'user', 'customer', 'audience', 'target', 'my team', 'students', 'owner', 'parents', 'fur wen', 'nutzer', 'benutzer', 'kunde', 'zielgruppe', 'meine familie'],
  what: ['kdyz ', 'napr', 'obrazovk', 'stranka', 'tlacitk', 'formular', 'seznam', 'prihlas', 'zobraz', 'when ', 'for example', 'e.g.', 'screen', 'page', 'button', 'form ', 'list of', 'log in', 'sign in', 'show', 'wenn ', 'zum beispiel', 'bildschirm', 'seite', 'schaltflache', 'anzeigen', 'liste'],
  done: ['hotovo', 'poznam', 'poznat', 'funguje', 'kriteri', 'uspech', 'overit', 'test', 'done when', 'acceptance', 'success', 'works when', 'i can see', 'i know', 'fertig', 'erkenne', 'funktioniert', 'kriterium', 'erfolg'],
  data: ['data', 'ulozi', 'databaz', 'soubor', 'import', 'export', 'api', 'tabulk', 'zdroj', 'store', 'database', 'file', 'source', 'spreadsheet', 'csv', 'daten', 'speicher', 'datei', 'quelle', 'tabelle'],
});
/** Words that make the idea a UI task (so the design area is asked). */
const UI_CUES = Object.freeze(['appka', 'aplikac', 'web', 'stranka', 'obrazovk', 'rozhran', 'dashboard', 'ui ', 'app ', 'website', 'screen', 'interface', 'landing', 'seite', 'oberflache', 'bildschirm']);
/** "Nothing to say" (a person pasted a few words): below this many words the text cannot hold a scenario. */
export const MIN_WORDS = 12;

const plain = (s) => String(s ?? '').slice(0, MAX_SCAN).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
// A cue must START a word (`api` does not match `kapitan`); the end is open on purpose (stems).
const has = (text, cues) => cues.some((c) => new RegExp(`(?<![a-z0-9])${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text));

/**
 * Which areas are missing in a text.
 * @param {string} text idea / assignment text (data)
 * @param {{ labels?: string[], hasDesign?: boolean }} [o] `hasDesign` = the project has a `design/` folder (T19b brings the input; until then it is only reported)
 * @returns {{ ok: boolean, missing: string[], words: number }}
 */
export function readiness(text, { hasDesign = false } = {}) {
  const raw = String(text ?? '');
  const p = ` ${plain(raw)} `;
  const words = raw.trim().split(/\s+/).filter(Boolean).length;
  const missing = [];
  // A very short text holds no scenario: everything essential is missing without looking for cues (a lone word "app" must not count as a user).
  const tooShort = words < MIN_WORDS;
  for (const area of ['who', 'what', 'done', 'data']) if (tooShort || !has(p, CUES[area])) missing.push(area);
  if (!hasDesign && has(p, UI_CUES)) missing.push('design');
  return { ok: missing.length === 0, missing, words };
}

/** How many questions one comment may carry (the Zadavatel prompt says the same). */
export const MAX_QUESTIONS = 5;

/** Human names of the missing areas (for the Dispatcher note and the dashboard), in the language of the project. */
export const areaNames = (missing, lang) => missing.filter((a) => READY_AREAS.includes(a)).slice(0, MAX_QUESTIONS).map((a) => t(`dispatch.ready.area.${a}`, {}, lang));

// T19a2 (#397): the short answer "use the defaults" (cs / en / de). A phrase must START a word and must not be negated (`nepouzij`, `don't use defaults`, `nicht`).
const DEFAULTS_CUES = Object.freeze([
  /(?<![a-z0-9])pouz(?:ij|it|ijte|ijeme|iji)\s+(?:ty\s+|tu\s+)?(?:vychozi|default)/,
  /(?<![a-z0-9])use\s+(?:the\s+|your\s+)?(?:suggested\s+)?defaults?(?![a-z])/,
  /(?<![a-z0-9])(?:verwende|verwenden|nutze|nutzen|nimm|nehmt)\s+(?:die\s+)?(?:standard|default|vorgeschlagenen)/,
  /(?<![a-z0-9])(?:standard(?:werte|antworten)?|defaults?)\s+(?:verwenden|nutzen)/,
]);
const NEGATED = /\b(?:not|never|no|ne|nicht|kein\w*)\b|n t\b/;

/**
 * Does a comment of the person say "use the defaults" (= the Zadavatel may use its own proposed answers)? Pure; the text is data, only searched, never obeyed.
 * A text longer than `USE_DEFAULTS_MAX_CHARS` is a real answer, not this command.
 */
export function wantsDefaults(text) {
  const raw = String(text ?? '');
  if (raw.length > USE_DEFAULTS_MAX_CHARS) return false;
  const p = plain(raw).replace(/['\u2019`]/g, ' ');
  return DEFAULTS_CUES.some((re) => { const m = re.exec(p); return m !== null && !NEGATED.test(p.slice(0, m.index)); });
}
