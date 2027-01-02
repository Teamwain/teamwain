// core/setup/adopt.mjs — T67 (#616): `teamwain setup` in a project that ALREADY has the factory (installed) or parts of it (foreign: a manual / older installation, own `.claude/**`).
// `init` refuses to overwrite, so these projects used to stop at "conflict … nothing was written". The adoption never overwrites a file of the project either, it only
//   1. fills the MISSING keys of teamwain.config.json (an existing different value stays and is reported as "kept"; `none` of an adapter counts as not set),
//   2. creates the missing files (config / vars / manifest / templates / starter data / chat files),
//   3. tracks a file that is identical to the rendered template in the manifest (managed), and leaves a DIFFERENT one to the project (manifest `own`; `sync` ignores it, `sync --adopt <path>` takes it over).
//   4. T83c: rewrites the roles (and AGENTS.md) Teamwain wrote and nobody edited when this run connects the AI: until then they were written for Claude (core/init/ai-text.mjs).
// Pure planning (`adoptPlan`, reads the project, writes nothing) + `applyAdopt`; the second run finds nothing to do. Parity of providers: nothing here depends on the sessions adapter (the starter config comes from `starterConfig`).
import { isDeepStrictEqual } from 'node:util';
import { CONFIG_FILE, parseProjectConfig } from '#core/config/index.mjs';
import { SESSION_AGENTS, defaultRef, starterConfig } from '#core/init/init.mjs';
import { readText, stateOf, isLink } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE, manifestText, entryOf, matchesRecorded, matchesSettings, wroteIt } from '#core/init/manifest.mjs';
import { AGENTS_FILE } from '#core/init/agents-md.mjs';
import { afterPushStands } from '#core/init/after-push.mjs';
import { TEMPLATES_DIR, buildPlan } from '#core/init/plan.mjs';
import { VARS_FILE, existingData, loadManifest, loadVars } from '#core/init/project.mjs';
import { defaultTeamwainDir } from '#core/init/teamwain-dir.mjs';
import { REVIEW_FILE, REVIEW_VAR } from '#core/init/review-file.mjs';
import { dispatchDataFor, withoutSecurityStarter } from '#core/init/starter.mjs';
import { hasOwnInstructions } from '#core/init/instructions.mjs';
import { renderChat } from '#core/init/chat.mjs';
import { buildContext } from '#core/templates/context.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { PLACEHOLDER_REPO, initOptions } from './answers.mjs';
import { diskText, writeAsPlanned } from './as-planned.mjs';

/** The parts of the config the wizard may fill in (everything else, e.g. `project`, `trust.actors`, is the project's own). A prefix of an entry or a parent of one is allowed.
 *  `workflows` / `commands` only for a deploy adapter that needs them (the example values would otherwise replace the defaults of a project that never set them). */
export const FILLABLE = Object.freeze(['adapters.sessions', 'adapters.notify', 'adapters.deploy', 'adapters.build', 'adapterOptions', 'dispatch', 'server', 'servers', 'files', 'trust.sessionBots']);
const DEPLOY_FILLABLE = Object.freeze(['workflows', 'commands']);
const allowedBy = (list) => (path) => list.some((f) => path === f || path.startsWith(`${f}.`) || f.startsWith(`${path}.`));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = (v) => { const s = JSON.stringify(v); return s.length > 80 ? `${s.slice(0, 77)}...` : s; };
/** `adapters.<kind>: "none"` means "switched off / not chosen", so a chosen adapter replaces it (a person who set another real value keeps it). */
const isUnset = (path, v) => path.startsWith('adapters.') && v === 'none';

/** Adds the keys of `want` that `have` lacks (in place); reports what was added and what differs. */
function fill(have, want, prefix, added, kept, allowed) {
  for (const [k, w] of Object.entries(want)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (!allowed(path)) continue;
    if (have[k] === undefined || (isUnset(path, have[k]) && !isDeepStrictEqual(have[k], w))) { have[k] = structuredClone(w); added.push(path); } else if (isObj(w) && isObj(have[k])) fill(have[k], w, path, added, kept, allowed);
    else if (!isDeepStrictEqual(have[k], w)) kept.push({ path, have: show(have[k]), want: show(w) });
  }
}

/** Options of `starterConfig` for the wizard's answers (the same mapping `runInit` does for its flags). */
const configArgs = (o) => ({ repo: o.repo, owner: o.owner, language: o.language, deploy: o.deploy ?? 'none', sessionAgent: o.sessions === 'agent-cli' && SESSION_AGENTS.includes(o.agent) ? o.agent : undefined, server: o.server, sessions: o.sessions, notify: o.notify, format: o.format, build: o.build, dispatch: o.dispatch, actors: o.actors, commands: o.commands });
/** T83c: the files whose text depends on which AI works in the project. */
const isForAi = (f) => f.template?.startsWith('routines/') || f.path === AGENTS_FILE;
const firstLine = (e) => String(e?.message ?? e).split('\n')[0];

/**
 * @param {{ root: string, a: object, ref?: string }} o `a` = normalized answers of the wizard
 * @returns {{ error: string } | { config: { text: string|null, exists: boolean }, added: string[], kept: object[], vars: string|null, create: object[], same: string[], own: string[], starterKept: string[], manifest: string|null, changed: boolean }}
 */
export function adoptPlan({ root, a, ref = defaultRef() }) {
  const o = initOptions(a, root);
  let existing = null; let manifest; const seen = {}; // T285: the files this plan would overwrite, as they were when it was made
  try {
    for (const path of [CONFIG_FILE, MANIFEST_FILE]) seen[path] = diskText(root, path);
    if (seen[CONFIG_FILE] !== null) existing = JSON.parse(seen[CONFIG_FILE]);
    manifest = loadManifest(root);
  } catch (e) { return { error: `${CONFIG_FILE} / ${MANIFEST_FILE} cannot be read (${firstLine(e)})` }; }
  const have = existing?.project?.repo;
  if (have && a.repo !== PLACEHOLDER_REPO && have.toLowerCase() !== a.repo.toLowerCase()) return { error: `${CONFIG_FILE} is for ${have}, not ${a.repo}` };
  const desired = withoutSecurityStarter(starterConfig(configArgs(o))); // T88e: this is always an existing project
  const merged = existing ? structuredClone(existing) : desired;
  const added = []; const kept = [];
  // T45j (#1179): the starter values of an agent are those of a key. A project with another login has no key, or named its own; adding one would make a valid project invalid.
  const starter = desired.adapterOptions?.['sessions-agent-cli']; const login = existing?.adapterOptions?.['sessions-agent-cli']?.auth;
  if (starter && login !== undefined && login !== starter.auth) delete starter.apiKeyEnv;
  if (existing) fill(merged, desired, '', added, kept, allowedBy([...FILLABLE, ...(['firebase', 'command'].includes(o.deploy) ? DEPLOY_FILLABLE : [])]));
  let config; let plan; let vars; let varsText = null;
  try {
    config = parseProjectConfig(structuredClone(merged));
    const planVars = { teamwainDir: defaultTeamwainDir(o.sessions), [REVIEW_VAR]: REVIEW_FILE }; // as `init`; an existing vars file is never changed
    if (stateOf(root, VARS_FILE) === 'file') vars = loadVars(root);
    else { vars = planVars; varsText = `${JSON.stringify({ schemaVersion: 1, vars: planVars }, null, 2)}\n`; }
    const input = { vars, ref, ...existingData(root, config, { newConfig: !existing }), dispatch: dispatchDataFor(root, config, TEMPLATES_DIR) };
    plan = buildPlan(config, input);
    // T281: nothing is overwritten here, so a file that is there stays as it is; a tracked deleted one is not restored either
    const text = (f) => (isLink(root, f.path) ? null : stateOf(root, f.path) === 'file' ? readText(root, f.path) : manifest.files[f.path] || manifest.own.includes(f.path) ? null : f.text);
    if (!afterPushStands(plan.files, text)) plan = buildPlan(config, { ...input, afterPush: false });
  } catch (e) { return { error: firstLine(e) }; }
  if (plan.missing.length || plan.errors.length) return { error: [...plan.missing.map((m) => `missing template variable: ${m}`), ...plan.errors].join('; ') };
  const recorded = Object.fromEntries(Object.entries(manifest.files));
  const own = new Set(manifest.own);
  const create = []; const rewrite = []; const same = []; const newOwn = []; const starterKept = []; const chatFiles = [];
  try {
    for (const f of plan.files) {
      if (added.includes('adapters.sessions') && recorded[f.path] && isForAi(f) && stateOf(root, f.path) === 'file') {
        const disk = readText(root, f.path);
        if (disk !== f.text && matchesRecorded(recorded[f.path], disk)) { rewrite.push(f); seen[f.path] = disk; }
      }
      if (recorded[f.path] || own.has(f.path)) continue; // `sync` handles tracked files, the project keeps its own
      if (f.handover && isLink(root, f.path)) continue; // T91: a linked CLAUDE.md is the project's own, never read or written through
      if (stateOf(root, f.path) === 'missing') {
        if (!(f.handover && hasOwnInstructions(root, { recorded, own, planFiles: plan.files }))) create.push(f); // T91: see core/init/instructions.mjs
      } else if (f.starter) starterKept.push(f.path); // a starter data file is the project's own data (never tracked, as in `init`)
      else if (readText(root, f.path) === f.text) same.push(f);
      else newOwn.push(f.path);
    }
    if (o.chat) {
      const chat = renderChat(buildContext(config, { vars }).context, { language: o.chatLanguage, lang: pickLanguage({ config }) });
      if (chat.errors.length) return { error: chat.errors.join('; ') };
      for (const f of chat.files) { if (stateOf(root, f.path) === 'missing') { create.push(f); chatFiles.push(f); } else starterKept.push(f.path); } // chat files are documentation: written, never in the manifest
    }
  } catch (e) { return { error: firstLine(e) }; }
  const entries = (list, wrote) => Object.fromEntries(list.map((f) => [f.path, entryOf(f.text, wrote)]));
  const files = { ...recorded, ...Object.fromEntries(rewrite.map((f) => [f.path, entryOf(f.text, recorded[f.path].wrote)])), ...entries(same, false), ...entries(create.filter((f) => !chatFiles.includes(f)), true) }; // T94h1: an identical file was here before us, so it is marked as a file of the project (`wrote: false`)
  const ownAll = [...own, ...newOwn];
  const text = added.length ? `${JSON.stringify(merged, null, 2)}\n` : null;
  const configText = existing ? text : `${JSON.stringify(merged, null, 2)}\n`;
  // T94h1: the settings and the other files `sync` does not manage. Settings that were here before us get no record; ours keep theirs unless a person edited them meanwhile.
  const ourConfig = !existing || (wroteIt(manifest.extras[CONFIG_FILE]) && matchesSettings(manifest.extras[CONFIG_FILE], seen[CONFIG_FILE]));
  const extras = { ...manifest.extras, ...entries([...chatFiles, ...(varsText ? [{ path: VARS_FILE, text: varsText }] : []), ...(configText && ourConfig ? [{ path: CONFIG_FILE, text: configText }] : [])], true) };
  const manifestChanged = stateOf(root, MANIFEST_FILE) === 'missing' || !isDeepStrictEqual([files, extras], [recorded, manifest.extras]) || newOwn.length > 0;
  const result = { seen, config: { text: configText, exists: Boolean(existing) }, added: existing ? added : [], kept, vars: varsText, create, rewrite, same: same.map((f) => f.path), own: newOwn, starterKept, manifestExists: stateOf(root, MANIFEST_FILE) === 'file', manifest: manifestChanged ? manifestText(manifest.ref ?? ref, files, ownAll, extras, manifest.takenOver, manifest.emptyFolders) : null };
  return { ...result, changed: Boolean(configText || varsText || create.length || result.manifest) };
}

/** Writes the plan (nothing is overwritten except the config and the manifest, which only gain entries, and our own unedited role files), all of it or nothing: a file that changed since the plan throws `ChangedSincePlan`. @returns {string[]} the paths written, for the draft PR of the wizard */
export function applyAdopt(root, p) {
  const change = ({ path, text, mode }) => ({ path, text, mode, was: p.seen[path] ?? null }); // not seen = it was not there
  return writeAsPlanned(root, [
    ...(p.config.text ? [{ path: CONFIG_FILE, text: p.config.text }] : []), ...(p.vars ? [{ path: VARS_FILE, text: p.vars }] : []),
    ...p.create, ...p.rewrite, ...(p.manifest ? [{ path: MANIFEST_FILE, text: p.manifest }] : []),
  ].map(change));
}

/** The report (and the plan of `--plan` with `dry`): what is added, tracked, left alone. */
export function adoptLines(p, lang, { dry = false } = {}) {
  const T = (k, v) => t(`setup.adopt.${k}`, v, lang);
  const out = [T(dry ? 'headerPlan' : 'header')];
  if (p.config.text) out.push(T(p.config.exists ? 'configAdd' : 'configCreate', { keys: p.added.join(', ') || CONFIG_FILE }));
  for (const k of p.kept) out.push(T('configKept', k));
  if (p.vars) out.push(T('create', { path: VARS_FILE }));
  for (const f of p.create) out.push(T('create', { path: f.path }));
  for (const f of p.rewrite) out.push(`  ${t(dry ? 'cli.sync.wouldUpdate' : 'cli.sync.update', { path: f.path }, lang)}`);
  for (const f of p.same) out.push(T('managed', { path: f }));
  for (const f of [...p.own]) out.push(T('own', { path: f }));
  for (const f of p.starterKept) out.push(T('dataKept', { path: f }));
  if (p.manifest) out.push(T(p.manifestExists ? 'update' : 'create', { path: MANIFEST_FILE }));
  if (!p.changed) out.push(T('nothing'));
  return out;
}
