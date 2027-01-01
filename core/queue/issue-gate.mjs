// Ported from <upstream> scripts/ops/lib/issue-gate.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// scripts/ops/lib/issue-gate.mjs — DISPECER-AUTO-1 řez 2 (#999): brána validátoru pro zadání od OWNER bez komentáře `## REVIZE ZADÁNÍ`.
// gateProblems = ČISTÁ funkce nad tělem issue a vstupy repa; skládá STEJNÉ funkce jako `prompt-queue.mjs check --repo` (cmdCheck):
// validateIssue (hlavička, sekce, budget, MODEL:) + checkIssueAgainstRepo (touches, závislosti, model × cesty, commit, bezpečnostní kritérium).
// 🔴 FAIL CLOSED: chyby, varování o citlivém kódu bez bezpečnostního kritéria a „nejde ověřit“ blokují; chybějící vstupy nebo výjimka = blokuje.
// loadRepoInputs (git IO) žije v bin/repo-inputs.mjs a do gateFromClone se vkládá (`loadInputs`) — core lib nevolá git; vstupy přes REST API: issue-gate-api.mjs.

import { checkIssueAgainstRepo } from './issue-repo-check.mjs';
import { parseMeta, validateIssue } from './prompt-issue.mjs';
import { takesOwnWork } from '#core/dispatch/ai-mode.mjs';
import { LEGACY_LANGUAGE, translator } from '#core/i18n/index.mjs';

const labelsOf = (i) => (i?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/** Varování z checkIssueAgainstRepo, která bránu blokují (bez člověka se nedá spolehnout na „Chat to opraví“). */
// `removes nejde ověřit bez klonu` (API režim Dispečera) je jen varování — Chat ověří přes `check --repo` (DLUH-123 #1181).
export const blockingWarning = (w) => /^touches sahá na citlivý kód/.test(w) || (/nejde ověřit/.test(w) && !/^removes nejde ověřit bez klonu/.test(w));

/**
 * Zamítnutá revize: poslední `## REVIZE ZADÁNÍ` od OWNER existuje a nemá verdikt OK (problémy z reviewProblems). Rozhodnutí Chatu (#1003):
 * brána nahrazuje jen CHYBĚJÍCÍ revizi — zamítnutí od Revizora / Chatu dál blokuje.
 */
export const rejectedReview = (reviewProblemList) => (reviewProblemList ?? []).some((p) => /nemá verdikt OK/.test(p));

/** Platná konfigurace brány (limits.day.reviewByValidator), jinak null = brána vypnutá (fail closed: stará cesta s revizí). */
export function validatorConfig(config) {
  const V = config?.limits?.day?.reviewByValidator;
  return V && V.enabled === true && typeof V.label === 'string' && typeof V.labelActor === 'string' ? V : null;
}

/**
 * T155 (#1346): a project whose AI is ONE hourly task from a chat (`ai.mode: chat-task`) has no Dispatcher that would pass a number and no role that would write `## REVIZE ZADÁNÍ`, so without the validator no task could ever start there
 * (seen live 28. 12. 2026: the person said yes and nothing was built). There the validator checks the text instead, also when the task picks the work itself. A project that set `reviewByValidator` keeps its own setting, `enabled: false` too.
 * T214 (#1435): the same holds where a person starts ChatGPT or Copilot runs as an automation (`AI_QUEUE_MODES`); the name stays, "hourly" = the AI takes the work itself.
 */
export const isHourly = (project) => takesOwnWork(project);
export function hourlyConfig(config, project) {
  const day = config?.limits?.day;
  if (!isHourly(project) || !day || day.reviewByValidator !== undefined) return config;
  return { ...config, limits: { ...config.limits, day: { ...day, reviewByValidator: { enabled: true, label: config.labels.state.pripraveno, labelActor: project.trust?.actors?.[0] ?? '' } } } };
}

/**
 * Brána pro issue bez platné revize zadání.
 * @param issue  { body, labels, author_association? }
 * @param opts.cfg         work-queue.json
 * @param opts.repoInputs  vstupy checkIssueAgainstRepo (loadRepoInputs / loadRepoInputsApi) — chybí = blokuje
 * @param opts.labelEvents události issue (GET /issues/N/events) — je-li dáno, poslední `labeled` se štítkem V.label musí dát V.labelActor
 * @returns { problems: string[] } (prázdné = brána prošla)
 */
export function gateProblems(issue, { cfg, repoInputs, labelEvents, lang = LEGACY_LANGUAGE } = {}) {
  const problems = [];
  const T = translator(lang); // T7q: the texts for people; the warnings `blockingWarning` / `rejectedReview` match by text stay Czech (issue-repo-check, night-claim)
  try {
    const V = validatorConfig(cfg);
    if (!V) return { problems: [T('queue.gate.off')] };
    if (!labelsOf(issue).includes(V.label)) problems.push(T('queue.run.missingLabel', { label: V.label }));
    if (labelEvents !== undefined) {
      const last = (Array.isArray(labelEvents) ? labelEvents : []).filter((e) => e?.event === 'labeled' && e?.label?.name === V.label).at(-1);
      if (last?.actor?.login !== V.labelActor) problems.push(T('queue.gate.labelActor', { label: V.label, actor: V.labelActor, who: last?.actor?.login ?? T('queue.gate.nobody') }));
    }
    problems.push(...validateIssue(issue.body, cfg, { lang }));
    if (!repoInputs) return { problems: [...problems, T('queue.gate.noInputs')] };
    const meta = parseMeta(issue.body, cfg).meta;
    if (meta) {
      const rc = checkIssueAgainstRepo(meta, { body: issue.body, ...repoInputs }, cfg);
      problems.push(...rc.errors, ...rc.warnings.filter(blockingWarning));
    }
  } catch (err) {
    problems.push(T('queue.gate.error', { message: String(err?.message ?? err).slice(0, 160) }));
  }
  return { problems };
}

/**
 * `claim --day <model> N` v session: brána z AKTUÁLNÍHO těla a klonu `root` (async IO mimo čistou dayClaimProblems). Chyba = blokuje.
 * Autora štítku (labelActor) ověřuje jen Dispečer (události issue); session bez `label_events` ověřuje autora issue, štítek a tělo (#1003).
 */
export async function gateFromClone(issue, { client, cfg, root, knownDeps = null, loadInputs, lang = LEGACY_LANGUAGE }) {
  try {
    const meta = parseMeta(issue.body, cfg).meta ?? {};
    if (typeof loadInputs !== 'function') throw new Error('loadInputs není vložen');
    const repoInputs = await loadInputs(client, cfg, meta, root, knownDeps);
    return gateProblems(issue, { cfg, repoInputs, labelEvents: issue.label_events, lang });
  } catch (err) {
    return { problems: [translator(lang)('queue.gate.inputsFailed', { message: String(err?.message ?? err).slice(0, 160) })] };
  }
}
