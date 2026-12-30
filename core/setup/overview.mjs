// core/setup/overview.mjs — T9g (#246): the installation overview "what happens, who does what and why", in three columns: the wizard (🤖), the AI (🧠), you (👤).
// Built from `installItems()` (which is built from the wizard's STEPS) and from the roles of the starter dispatch data, so no list here can drift from the real steps.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { LEGACY_LANGUAGE, t } from '#core/i18n/index.mjs';
import { BEGINNER_PRE_STEPS, GROUP_ICON, OPTIONAL_GROUP, WHO, installItems, isBeginnerProfile, itemText, optionalRisk, providerOf } from './checklist.mjs';
import { isEnabledRoutine } from './routines.mjs';

/** Kinds (`druh`) of the ENABLED roles of the starter dispatch data (T10c: a disabled role is not started, so it is not promised): implementator, recenzent, ... (one source: the data the Dispatcher starts). */
export const roleKinds = () => [...new Set(Object.values(JSON.parse(readFileSync(join(TEMPLATES_DIR, 'starter', 'dispatch.json'), 'utf8')).routines ?? {}).filter(isEnabledRoutine).map((r) => r.druh))];

/** The AI provider label for the chosen sessions adapter (`overview.provider.<sessions>`, `none` when nothing starts sessions). */
export const providerLabel = (sessions, lang) => t(`overview.provider.${sessions ?? 'none'}`, {}, lang);

/** @returns {{ who: string, title: string, rows: { text: string, why: string, url?: string|null, minutes?: number }[] }[]} the three columns */
export function overviewColumns(profile, lang = LEGACY_LANGUAGE) {
  const items = installItems(profile);
  const provider = providerLabel(providerOf(profile), lang);
  const mk = (i) => ({ id: i.id, ...itemText(i, lang), url: i.url, minutes: i.minutes });
  const columns = WHO.map((who) => {
    const rows = items.filter((i) => i.who === who && !i.optional).map(mk);
    if (who === 'ai') for (const kind of roleKinds()) rows.push({ id: `role-${kind}`, what: t(`overview.role.${kind}.what`, {}, lang), why: t(`overview.role.${kind}.why`, {}, lang) });
    if (who === 'ai') rows.push({ id: 'ai-never', what: t('overview.ai.never', {}, lang), why: t('overview.ai.neverWhy', {}, lang) });
    return { who, title: t(`overview.group.${who}`, { provider }, lang), rows };
  });
  // T10c: the optional items ("security for advanced") are their own group; `why` of a row is the one-sentence risk of skipping it
  const optional = items.filter((i) => i.optional);
  if (optional.length) columns.push({ who: OPTIONAL_GROUP, title: t(`overview.group.${OPTIONAL_GROUP}`, {}, lang), rows: optional.map((i) => ({ ...mk(i), why: optionalRisk(i, lang) })) });
  return columns;
}

/** The beginner's own steps in one line each (before the checklist: the template and the form; then every mandatory manual item of the checklist); [] for any other profile. */
export const beginnerSteps = (profile, lang = LEGACY_LANGUAGE) => (isBeginnerProfile(profile)
  ? [...BEGINNER_PRE_STEPS.map((k) => t(`overview.beginner.step.${k}`, {}, lang)), ...installItems(profile).filter((i) => i.who === 'user' && !i.optional && !i.ongoing).map((i) => itemText(i, lang).what)]
  : []);

/** Text lines for the terminal / the guide. */
export function overviewLines(profile, lang = LEGACY_LANGUAGE) {
  const cols = overviewColumns(profile, lang);
  const out = [t('overview.heading', {}, lang)];
  for (const c of cols) {
    out.push('', `${GROUP_ICON[c.who]} ${c.title}`);
    for (const r of c.rows) out.push(`  - ${r.what}`, `    ${t('overview.why', {}, lang)}: ${r.why}`, ...(r.url || r.minutes ? [`    ${[r.url, r.minutes ? t('overview.minutes', { n: r.minutes }, lang) : null].filter(Boolean).join(' · ')}`] : []));
  }
  const steps = beginnerSteps(profile, lang);
  if (steps.length) out.push('', t('overview.beginner.heading', { n: steps.length }, lang), ...steps.map((x, i) => `  ${i + 1}. ${x}`), '', t('overview.beginner.note', {}, lang), t('overview.checklistNote', {}, lang));
  else out.push('', t('overview.onlyClick', {}, lang), t('overview.checklistNote', {}, lang));
  return out;
}

/** Markdown for docs/instalace.md (generated from the same columns). */
export function overviewMarkdown(profile, lang = LEGACY_LANGUAGE) {
  const out = [`## ${t('overview.heading', {}, lang)}`, ''];
  for (const c of overviewColumns(profile, lang)) {
    out.push(`### ${GROUP_ICON[c.who]} ${c.title}`, '');
    for (const r of c.rows) out.push(`- **${r.what}** — ${r.why}${r.url ? ` <${r.url}>` : ''}${r.minutes ? ` (${t('overview.minutes', { n: r.minutes }, lang)})` : ''}`);
    out.push('');
  }
  const steps = beginnerSteps(profile, lang);
  if (steps.length) out.push(`### ${t('overview.beginner.heading', { n: steps.length }, lang)}`, '', ...steps.map((x, i) => `${i + 1}. ${x}`), '', t('overview.beginner.note', {}, lang), '');
  return out;
}
