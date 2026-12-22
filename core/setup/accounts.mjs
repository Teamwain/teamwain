// core/setup/accounts.mjs — what a person needs BEFORE `teamwain setup` starts: accounts, logins, keys (T6a, issue #178).
// DATA, not logic: every entry says when it applies (`when`), where to create it (`url`), whether it is a login (preferred) or a key, where it is stored and a time estimate.
// Sources: docs/adaptery.md (per adapter), docs/servery.md (server). The estimates are ours (minutes for someone who has never done it), not a promise.
// Secrets are never asked for or printed by the wizard: this table only NAMES them. Storing them is T6b (`gh secret set` from stdin).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { LEGACY_LANGUAGE, t } from '#core/i18n/index.mjs';

// T7d: every text for people comes from the catalog `locales/<lang>/setup.json` (`t()`) or from `text.<lang>` of accounts.json. `lang` defaults to the legacy language (cs):
// a caller that passes none (an existing config, the repo's own docs/instalace.md) gets today's output unchanged.
export const KIND_IDS = Object.freeze(['login', 'key', 'token', 'mixed', 'ssh']);
export const kindLabel = (kind, lang = LEGACY_LANGUAGE) => t(`setup.account.kind.${kind}`, {}, lang);
/** Kind labels in the legacy language (cs), as before T7d. */
export const KIND = Object.freeze(Object.fromEntries(KIND_IDS.map((k) => [k, kindLabel(k)])));
/** Id of the server entry in templates/setup/accounts.json. */
export const SERVER_ENTRY = 'server';
export const requiredNote = (lang = LEGACY_LANGUAGE) => t('setup.account.requiredNote', {}, lang);

const DATA = JSON.parse(readFileSync(join(TEMPLATES_DIR, 'setup', 'accounts.json'), 'utf8')); // provider names live in the data, not in core/ (coupling gate)
/** Notify choices of the wizard. */
export const NOTIFY_CHOICES = DATA.notifyChoices;
/** `when`: every listed key must match one of the values (keys: sessions, agent, run, deploy, notify, format, build). No `when` = always. */
export const ACCOUNTS = DATA.accounts;

const matches = (when, a) => !when || Object.entries(when).every(([k, vals]) => vals.includes(a[k]));

/** An entry with the texts of one language flattened onto it (`text.<lang>` -> `title`, `what`, `how`, `store`, `manual`); a missing language falls back to en. */
export const localize = (e, lang = LEGACY_LANGUAGE) => { const { text, ...rest } = e; return { ...rest, ...(text?.en ?? {}), ...(text?.[lang] ?? {}) }; };

/** Entries for the answers (`run`, `sessions`, `agent`, `deploy`, `notify`, `format`, `build`), `{repo}` filled in; `store` resolved for the `run` mode; texts in `lang`. */
export function accountsFor(answers, lang = LEGACY_LANGUAGE) {
  // T6e: without a server (`actions`, `manual`) the server entry is still listed, as OPTIONAL (the default run mode needs none).
  const server = answers.run !== 'server' ? ACCOUNTS.filter((e) => e.id === SERVER_ENTRY).map((e) => ({ ...e, required: false, optionalNote: true })) : [];
  return [...ACCOUNTS.filter((e) => matches(e.when, answers)), ...server].map((raw) => {
    const { optionalNote, ...e } = localize(raw, lang);
    return {
      ...e,
      ...(optionalNote ? { what: `${t('setup.account.serverOptionalNote', {}, lang)} ${e.what}` } : {}),
      store: typeof e.store === 'string' ? e.store : e.store[answers.run] ?? e.store.manual,
      commands: e.commands?.map((c) => c.replaceAll('{repo}', answers.repo)),
    };
  });
}

/** Text lines of the overview, printed BEFORE anything is created. */
export function accountsLines(answers, lang = LEGACY_LANGUAGE) {
  const list = accountsFor(answers, lang);
  const lines = [t('setup.account.heading', {}, lang), `  ${requiredNote(lang)}`];
  for (const e of list) {
    lines.push(
      t('setup.account.entry', { title: e.title, flag: t(e.required ? 'setup.account.required' : 'setup.account.optional', {}, lang), what: e.what }, lang),
      t('setup.account.where', { url: e.url ?? t('setup.account.byService', {}, lang), kind: kindLabel(e.kind, lang), how: e.how }, lang),
      t('setup.account.stored', { store: e.store, minutes: e.minutes }, lang));
    for (const c of e.commands ?? []) lines.push(`    $ ${c}`);
  }
  lines.push(t('setup.account.total', { total: list.reduce((s, e) => s + e.minutes, 0), required: list.filter((e) => e.required).reduce((s, e) => s + e.minutes, 0) }, lang));
  return lines;
}
