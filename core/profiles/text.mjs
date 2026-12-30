// core/profiles/text.mjs — texts for people about profiles and advisor verdicts (T14b, issue #316). Catalogs: `locales/<lang>/profiles.json` (en, cs, de).
// Only fixed texts and catalog titles are produced here; nothing the AI wrote is echoed except through `firstWin` / `why`, which the caller shows as quoted data.
import { t } from '#core/i18n/index.mjs';
import { isProfileId } from './catalog.mjs';

/** Title and one-sentence summary of a profile in a language. */
export function describeProfile(id, lang) {
  if (!isProfileId(id)) throw new Error(`unknown profile id: ${JSON.stringify(id)}`);
  return { id, title: t(`profiles.profile.${id}.title`, {}, lang), summary: t(`profiles.profile.${id}.summary`, {}, lang) };
}

/** Text of an error `{ code, path }` of the validator. */
export const errorText = (e, lang) => t(`profiles.error.${e.code}`, { path: e.path || '-' }, lang);

/** Text of a hint code returned by selectProfile (`notes`). */
export const noteText = (code, lang) => t(`profiles.note.${code}`, {}, lang);

/**
 * The decision in plain words, one line per item: what was chosen, why it differs from the AI's claim (decision D3: the simpler profile wins), then the hints.
 * @param {ReturnType<typeof import('./advisor-result.mjs').reconcile>} decision
 */
export function explainDecision(decision, lang) {
  const title = (id) => describeProfile(id, lang).title;
  const lines = [];
  if (decision.agreed) lines.push(t('profiles.explain.agreed', { chosen: title(decision.profile) }, lang));
  else {
    const key = decision.profile === decision.claimed ? 'profiles.explain.keptClaimed' : 'profiles.explain.usedRules';
    lines.push(t(key, { claimed: title(decision.claimed), computed: title(decision.computed), chosen: title(decision.profile) }, lang));
  }
  for (const code of decision.notes) lines.push(noteText(code, lang));
  return lines;
}
