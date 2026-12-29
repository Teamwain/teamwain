// core/setup/routines.mjs — T9f: the role map of the `claude-routines` sessions adapter and the "setup package" of `teamwain routines`.
// Pure functions: names of environment variables only (NEVER an id or a token); the one place where the default variable names are decided.
import { parseDotenv } from '#core/dispatch/actions-state.mjs';

/** Key of the adapter options in `adapterOptions` (the adapter's own constant is not imported: core never imports an adapter). */
export const OPTIONS_KEY = 'sessions-claude-routines';
/** Secret that carries the lines `NAME=value` of the Dispatcher (actions mode); the name comes from the dispatcher code (ACTIONS_SECRETS.env). */
export { ACTIONS_SECRETS } from '#core/dispatch/actions-config.mjs';
/** Routine kind (`druh` in dispatch.json) -> template of the role prompt in templates/<lang>/routines/. */
export const TEMPLATE_BY_KIND = Object.freeze({ implementator: 'implementator.md', recenzent: 'recenzent.md', opravar: 'opravar.md', dorovnani: 'dorovnani.md', chat: 'hlidka-chatu.md', zadavatel: 'zadavatel.md' });
/** Role names are short lower-case words (same rule as the adapter's ROLE_RE). */
export const ROLE_RE = /^[a-z][a-z0-9-]{0,39}$/;
/** Model of a package unless the dispatch data says otherwise; Opus only with a reason (`modelReason` of the routine). */
export const DEFAULT_MODEL = 'sonnet';

/**
 * Default variable names of a role: `ROUTINE_<ROLE>_ID` / `ROUTINE_<ROLE>_TOKEN`.
 * No `TEAMWAIN_` prefix on purpose: the Dispatcher refuses such names from the secret TEAMWAIN_DISPATCH_ENV (core/dispatch/actions-state.mjs, parseDotenv).
 */
export function envNamesOf(role) {
  const up = String(role).toUpperCase().replaceAll('-', '_');
  return { id: `ROUTINE_${up}_ID`, token: `ROUTINE_${up}_TOKEN` };
}

/** A routine is ON unless the data says `enabled: false` (the Dispatcher's own rule: `routineFor` / `routineCandidates` skip a disabled one). */
export const isEnabledRoutine = (routine) => routine?.enabled !== false;

/**
 * T10h (#281): a role may SHARE the Routine of another role (`sharesWith: "<role>"` in the dispatch data): one Routine in claude.ai, one id and one token, one prompt that holds both jobs.
 * Why: the beginner profile keeps ONE Routine (T28b; two before): the idea -> tasks job (`zadavatel`) and the review are short and run rarely, the implementer owns the Routine. A share counts only when the owner role is itself an enabled
 * role that does not share (no chains, no cycles); otherwise the role keeps its own Routine (fail safe: it is never silently left without one).
 */
export function sharedRolesOf(dispatchData) {
  const r = dispatchData?.routines;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return {};
  const owner = (k) => typeof r[k]?.sharesWith === 'string' ? r[k].sharesWith : null;
  const out = {};
  for (const k of Object.keys(r)) {
    const o = owner(k);
    if (ROLE_RE.test(k) && o && o !== k && ROLE_RE.test(o) && r[o] && isEnabledRoutine(r[k]) && isEnabledRoutine(r[o]) && owner(o) === null) out[k] = o;
  }
  return out;
}

/**
 * Names of the ENABLED routines (roles) in the Dispatcher data (`routines` keys, in file order); only names that are valid role names.
 * T10c (#258): a disabled role is never started, so it needs no Routine, no variables and no line in `teamwain routines`, the doctor or the overview.
 * T10h: a role that shares the Routine of another role is not in this list (it has no Routine of its own); see `sharedRolesOf`.
 * Switching one on later = `"enabled": true` in the dispatch data (the doctor then names the variables to add).
 */
export function rolesOf(dispatchData) {
  const r = dispatchData?.routines;
  const shared = sharedRolesOf(dispatchData);
  return r && typeof r === 'object' && !Array.isArray(r) ? Object.keys(r).filter((k) => ROLE_RE.test(k) && isEnabledRoutine(r[k]) && !(k in shared)) : [];
}

/**
 * T28b: the kind (`druh`) a SHARED Routine is started for, or null when `routine` is not part of a share (then the payload stays exactly `#N`).
 * The Dispatcher puts this kind on the first line of the run text (`role: <kind>`), so the one prompt of a shared Routine knows which role prompt to follow without guessing from the number.
 * Used for the owner too: `implementator-sonnet` serves three kinds, so it must say which one this run is.
 */
export function sharedKindOf(dispatchData, routine) {
  const shared = sharedRolesOf(dispatchData);
  const isPart = routine in shared || Object.values(shared).includes(routine);
  const druh = dispatchData?.routines?.[routine]?.druh;
  return isPart && typeof druh === 'string' && ROLE_RE.test(druh) ? druh : null;
}

/** Kinds (`druh`) served by the Routine of `role`: its own kind first, then the kinds of the roles that share it. */
export function kindsOf(dispatchData, role) {
  const r = dispatchData?.routines ?? {};
  const shared = sharedRolesOf(dispatchData);
  return [...new Set([r[role]?.druh, ...Object.entries(shared).filter(([, o]) => o === role).map(([k]) => r[k].druh)].filter(Boolean))];
}

/** `adapterOptions['sessions-claude-routines']` for the roles: id variable + token variable of every role. */
export function routinesOptions(roles, shared = {}) {
  const routines = {}; const tokenEnvByRole = {};
  for (const role of roles) { const n = envNamesOf(role); routines[role] = n.id; tokenEnvByRole[role] = n.token; }
  for (const [alias, owner] of Object.entries(shared)) { const n = envNamesOf(owner); routines[alias] = n.id; tokenEnvByRole[alias] = n.token; } // T10h: the same variables as the owner
  return { routines, tokenEnvByRole };
}

/** Existing options win: only roles that have no entry yet are added (an edited map is never overwritten). */
export function mergeRoutinesOptions(existing, roles, shared = {}) {
  const base = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
  const fresh = routinesOptions(roles, shared);
  return { ...base, routines: { ...fresh.routines, ...(base.routines ?? {}) }, tokenEnvByRole: { ...fresh.tokenEnvByRole, ...(base.tokenEnvByRole ?? {}) } };
}

/** `true` when the Dispatcher would refuse this variable name from the secret (the rule lives in parseDotenv; asked there, not copied here). */
export const forbiddenEnvName = (name) => typeof name === 'string' && parseDotenv(`${name}=x`).problems.length > 0;

const fence = (text) => '`'.repeat(Math.max(3, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length + 1)));

/**
 * The package of one role as data (no secrets): what to create in claude.ai and where the id / token belong.
 * @param {{ role: string, routine: { druh: string, model?: string, modelReason?: string }, prompt: string, repo: string, base: string }} o
 */
export function packageOf({ role, routine, prompt, repo, base, kinds = [routine.druh] }) {
  const n = envNamesOf(role);
  const model = routine.model === 'opus' && routine.modelReason ? 'opus' : DEFAULT_MODEL;
  return { role, kind: routine.druh, kinds, name: `teamwain: ${role}`, repo, base, model, opusReason: model === 'opus' ? routine.modelReason : null, connectors: [], trigger: 'API', idEnv: n.id, tokenEnv: n.token, prompt };
}

/** Markdown of the file `.teamwain/routines-setup.md` (and of the console output): packages + the prompt for Claude in Chrome. Texts via `tr` (catalog `setup.routines.*`). */
export function renderSetup({ packages, repo, secretName, secretUrl, tr }) {
  const L = [`# ${tr('setup.routines.title', { repo })}`, '', tr('setup.routines.intro'), '', `## ${tr('setup.routines.steps')}`, '', ...[1, 2, 3, 4, 5, 6].map((n) => `${tr(`setup.routines.step.${n}`, { secret: secretName, url: secretUrl })}`), '',
    `## ${tr('setup.routines.why')}`, '', `- ${tr('setup.routines.why.model')}`, `- ${tr('setup.routines.why.connectors')}`, ''];
  packages.forEach((p, i) => {
    const f = fence(p.prompt);
    L.push(`## ${i + 1}. ${p.name}`, '', `- ${tr('setup.routines.f.repo')}: \`${p.repo}\` (${tr('setup.routines.f.base')}: \`${p.base}\`)`, `- ${tr('setup.routines.f.model')}: **${p.model === 'opus' ? `Opus (${p.opusReason})` : 'Sonnet'}**`,
      `- ${tr('setup.routines.f.connectors')}: **${tr('setup.routines.f.none')}**`, `- ${tr('setup.routines.f.trigger')}: **API**`, ...(p.kinds?.length > 1 ? [`- ${tr('setup.routines.f.serves')}: **${p.kinds.join(' + ')}**`] : []), `- ${tr('setup.routines.f.idVar')}: \`${p.idEnv}\``, `- ${tr('setup.routines.f.tokenVar')}: \`${p.tokenEnv}\``, '', `${tr('setup.routines.f.prompt')}:`, '', `${f}markdown`, p.prompt.trimEnd(), f, '');
  });
  L.push(`## ${tr('setup.routines.chrome')}`, '', ...tr('setup.routines.chrome.text', { repo, count: packages.length }).split('\n'), '', `## ${tr('setup.routines.manual')}`, '', tr('setup.routines.manual.text', { secret: secretName, url: secretUrl, lines: packages.map((p) => `${p.idEnv}=<id>\n${p.tokenEnv}=<token>`).join('\n') }), '');
  return `${L.join('\n')}`;
}
