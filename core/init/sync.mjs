// core/init/sync.mjs — `teamwain sync [--check]`: render again and compare. A file the user did not change since `init` / the last `sync` (fingerprint in
// the manifest) is updated; a changed one is only reported (diff, exit 1). An unchanged building block of another app profile is removed (T89d2), so is a file its block no longer has and a removed block with files (T96i). `--check` writes nothing and exits 1 when anything would change.
// T268 (#1611): in the other workflows of the project (own, changed, from the template repository) only the number of the Teamwain version moves (core/update/project-pins.mjs).
import { realRoot, readText, removeSafe, stateOf, isLink, writeSafe } from './fs-safe.mjs';
import { lineDiff } from './diff.mjs';
import { isDeepStrictEqual } from 'node:util';
import { MANIFEST_FILE, entryOf, fingerprint, manifestText, matchesRecorded, wasHere, wroteIt } from './manifest.mjs';
import { ORIGINALS_FILE, originalOf, originalsText, readOriginals } from './originals.mjs';
import { TEMPLATES_DIR, buildPlan } from './plan.mjs';
import { TAKEOVER_COMPARE_WORKFLOWS } from './workflows.mjs';
import { isAiWorkflow } from './ai-workflows.mjs';
import { loadProject } from './project.mjs';
import { AFTER_PUSH_CARRIERS, afterPushStands, isSmallTask } from './after-push.mjs';
import { takeoverLost, takeoverLostText } from './takeover-state.mjs';
import { renderStarter } from './starter.mjs';
import { hasOwnInstructions } from './instructions.mjs';
import { defaultRef } from './init.mjs';
import { afterTaking, withAdded } from '#core/blocks/added.mjs';
import { droppedBlockPaths, wholeBlocksOnly } from '#core/blocks/files.mjs';
import { compareTags, parseTag, pinsOf } from '#core/update/version.mjs';
import { pinMoves } from '#core/update/project-pins.mjs';
import { SMALL_RUNNER, STANDARD_RUNNER, rolesToOffer } from '#core/runners/job-sizes.mjs';
import { CAPTAIN_VARIABLE, TAKEOVER_PARTS, isTakenOver, partIsOn } from '#core/config/takeover.mjs';
import { pickLanguage, translator } from '#core/i18n/index.mjs';

/** Catalog key of the report line per kind (`apply` = what was done, `check` = what would be done). */
const SYNC_ACTION = { apply: { create: 'cli.sync.create', update: 'cli.sync.update', remove: 'cli.sync.remove' }, check: { create: 'cli.sync.wouldCreate', update: 'cli.sync.wouldUpdate', remove: 'cli.sync.wouldRemove' } };

/** M2: a file nobody recorded that is ours up to the ref of teamwain (`office.yml` added on the page of GitHub has the moving `@v0`): `sync` takes it over and pins it. Any other difference is work of the person. */
const onlyPin = (file, disk, recorded) => !recorded && fingerprint(disk) === fingerprint(file.text);

/**
 * Per file: `same` | `create` | `update` | `adopt` (identical to the template, not yet in the manifest) | `conflict` | `deleted` (user removed a tracked file).
 * @param {{ path: string, text: string }} file rendered file
 * @param {'missing'|'file'} state
 * @param {string|null} disk current text
 * @param {object|string|undefined} recorded manifest entry (`{ sha256, fingerprint? }`; a bare string = plain sha256)
 */
export function classify(file, state, disk, recorded) {
  if (state === 'missing') return recorded ? 'deleted' : 'create';
  if (disk === file.text) return matchesRecorded(recorded, disk) ? 'same' : 'adopt';
  return matchesRecorded(recorded, disk) || onlyPin(file, disk, recorded) ? 'update' : 'conflict';
}

/**
 * T74f: the release-train and queue data as they will be AFTER this run. The workflows are rendered from them, so a file this very run rewrites (e.g. a changed `project.timezone`) must
 * count with its new text, or the crons would follow the old one until the next `sync`. Data the person edited (or keeps as `own`, even with `--adopt`) are not rewritten and count as they are on disk.
 */
function dataAfterSync(root, { config, vars, manifest, releaseTrain, workQueue }) {
  const data = { releaseTrain, workQueue };
  let files;
  try { files = renderStarter(config, { templatesDir: TEMPLATES_DIR, vars }); } catch { return data; } // `buildPlan` renders them again and reports the problem
  for (const key of Object.keys(data)) {
    const f = files.find((x) => x.path === config.files?.[key]);
    if (!f) continue;
    const state = stateOf(root, f.path);
    if (state === 'file' && classify(f, state, readText(root, f.path), manifest.files[f.path]) === 'update') data[key] = JSON.parse(f.text);
  }
  return data;
}

/** A floating tag (`v0`, `v0.4`) follows the latest release by itself: kept as it is, with nothing to report. */
const FLOATING = /^v\d+(\.\d+)?$/;
const pinHeld = (p, useRef) => !parseTag(p) || compareTags(p, useRef) > 0;

/** T74a: pins of the teamwain on disk that a CLI at `useRef` must not move back: any pin newer than `useRef`, a floating tag, or one of an unknown shape (SHA, branch). One older pin = not held (an ordinary update). */
export function pinsAhead(disk, useRef) {
  const pins = pinsOf(disk).filter((p) => p !== useRef);
  return pins.some((p) => pinHeld(p, useRef)) && !pins.some((p) => parseTag(p) && compareTags(p, useRef) < 0);
}

/** The moving tags that lead to `useRef` anyway (`v0`, `v0.9` for v0.9.3) do not hold a file nobody recorded: it is pinned. A moving tag of another version stays held. */
const leadsHere = (disk, useRef) => pinsOf(disk).every((p) => p === useRef || (FLOATING.test(p) && useRef.startsWith(`${p}.`)));

/** Is there a held pin worth a report line (everything held except floating tags)? */
const pinsNewerNote = (disk, useRef) => pinsOf(disk).some((p) => p !== useRef && !FLOATING.test(p) && pinHeld(p, useRef));

/** T94j: what a taken-over project has switched on, and our files of the parts that are off (they stay as they are: neither updated nor deleted). */
function takeoverLines(config, staying, tr) {
  const on = TAKEOVER_PARTS.filter((p) => partIsOn(config, p));
  const parts = tr('cli.sync.parts', { on: on.join(', ') || '-', off: TAKEOVER_PARTS.filter((p) => !on.includes(p)).join(', ') || '-' });
  return staying.length ? [parts, tr('cli.sync.partsStay', { paths: staying.sort().join(', ') })] : [parts];
}

/** T94l: files of the project this run replaces with ours (`--adopt`) in a taken-over project: the originals to keep, together with the ones kept before; null = none. */
function originalsToKeep(root, todo, { config, manifest }) {
  const replaced = isTakenOver(config) ? todo.filter((t) => t.adopting && t.kind === 'update' && !wroteIt(manifest.files[t.f.path])).map((t) => t.f.path) : [];
  return replaced.length ? originalsText({ ...readOriginals(root), ...Object.fromEntries(replaced.map((path) => [path, originalOf(root, path)])) }) : null;
}

/** T94j: what the end of the takeover would do; nothing is written before the person writes the name of the repository. */
function askToEnd({ dir, ref, lang, repo, tr }) {
  const { lines } = runSync({ dir, ref, lang, check: true, endTakeover: true, confirm: repo });
  return { code: 2, lines: [...lines, '', tr('cli.sync.endWarning', { name: CAPTAIN_VARIABLE }), tr('cli.sync.endConfirm', { repo })] };
}

/** T94n: a file of the plan `--adopt` may name although the manifest does not list it as `own`: never the project's data or a file the project keeps by design. */
const adoptable = (f) => !f.starter && !f.keepExisting;
const isDeleted = (root, f, recorded) => Boolean(recorded[f.path]) && stateOf(root, f.path) === 'missing';
const inConflict = (root, f, recorded) => stateOf(root, f.path) === 'file' && classify(f, 'file', readText(root, f.path), recorded[f.path]) === 'conflict';

/** T281: the text of a workflow after this run: the template when the run writes it, else what is on the disk (own, edited or deleted file). */
function comesOut(root, f, { manifest, adopt }) {
  if (isLink(root, f.path)) return null; // never read through a link
  const state = stateOf(root, f.path);
  const disk = state === 'file' ? readText(root, f.path) : null;
  if (adopt.includes(f.path)) return f.text;
  if (manifest.own.includes(f.path)) return disk;
  return ['conflict', 'deleted'].includes(classify(f, state, disk, manifest.files[f.path])) ? disk : f.text;
}

/** `endTakeover` (T94j): the section `takeover` was deleted on purpose: from now on the project is an ordinary one. `confirm` = the name of the repository, written by the person. */
/** `adopt` (T67): paths of the project's own files (manifest `own`) or of installed files in conflict (T94n) or deleted (T59W) that this run overwrites with the template and starts to manage. Only on explicit request; any other path is an error. */
/** `lang` forces the language of the lines (doctor filters them by their English prefix). @returns {{ code: number, lines: string[], conflicts?: number, pinsStay?: string[] }} `pinsStay` (T268) = workflows whose older version number this run leaves; 0 = in sync (or applied without conflicts), 1 = conflict, or drift under `--check`, 2 = input / render problem */
export function runSync({ dir, check = false, ref, lang, adopt = [], endTakeover = false, confirm }) {
  const lines = [];
  let unsure = false;
  const fail = (code, ...msgs) => ({ code, lines: [...lines, ...msgs] });
  let root; let project; let plan; let added; let ownPush = null; let tr = translator(pickLanguage());
  const useRef = ref ?? defaultRef();
  try {
    root = realRoot(dir);
    project = loadProject(root);
    tr = translator(lang ?? pickLanguage({ config: project.config })); // `lang` (doctor parses the English lines) > project.language, an existing config without it = cs
    const takenOver = isTakenOver(project.config);
    if (endTakeover && takenOver) return fail(2, tr('cli.sync.endFirst'));
    if (endTakeover && confirm?.toLowerCase() !== project.config.project.repo.toLowerCase()) return askToEnd({ dir, ref, lang, repo: project.config.project.repo, tr });
    const lost = endTakeover ? null : takeoverLost(root);
    unsure = lost === 'unknown'; // decided below: only a run that would add files needs an answer first
    if (lost && !unsure) return fail(2, takeoverLostText(lang ?? pickLanguage({ config: project.config }), lost));
    const input = { vars: project.vars, ref: useRef, ...dataAfterSync(root, project), dispatch: project.dispatch };
    plan = buildPlan(project.config, input);
    const comes = (f) => comesOut(root, f, { manifest: project.manifest, adopt });
    if (!afterPushStands(plan.files, comes)) { // T281: never take the triggers of the small tasks away before the job that replaces them is there
      plan = buildPlan(project.config, { ...input, afterPush: false });
      if (!takenOver && plan.files.some((f) => isSmallTask(f.path) && comes(f) !== null)) ownPush = plan.files.find((f) => AFTER_PUSH_CARRIERS.includes(f.path))?.path ?? null;
    }
    added = withAdded(root, plan.files, project.manifest.extras); // T99d: blocks added by hand stay in the index
    plan.files = added.files;
  } catch (e) { return fail(2, e.message); }
  if (plan.missing.length || plan.errors.length) return fail(2, ...plan.missing.map((m) => tr('cli.sync.missingVariable', { name: m })), ...plan.errors);
  const recorded = Object.fromEntries(Object.entries(project.manifest.files));
  const own = new Set(project.manifest.own);
  const notOwn = adopt.filter((p) => !own.has(p) && !plan.files.some((f) => f.path === p && adoptable(f)));
  if (notOwn.length) return fail(2, tr('cli.sync.notOwn', { paths: notOwn.join(', ') }));
  const off = new Set((plan.off ?? []).map((f) => f.path)); // T94j: a taken-over project
  const adoptOff = adopt.filter((p) => off.has(p));
  if (adoptOff.length) return fail(2, tr('cli.sync.adoptOff', { paths: adoptOff.join(', ') }));
  Object.assign(recorded, added.taken);
  const next = { ...recorded };
  const todo = [];
  const remove = [];
  const conflicted = new Set(); let pins = { moves: [], stay: [] };
  let conflicts = 0; let drift = 0; let migrated = added.rest !== null; let newer = false;
  try {
    for (const f of plan.files) {
      if (own.has(f.path) && !adopt.includes(f.path)) continue; // T67: the project's own file: not managed, never a conflict
      const adopting = own.has(f.path) || (adopt.includes(f.path) && adoptable(f) && (inConflict(root, f, recorded) || isDeleted(root, f, recorded)));
      if (f.handover && !adopting && isLink(root, f.path)) continue; // T91: a link (e.g. CLAUDE.md -> AGENTS.md) is the project's own file: not read, not written, not reported
      const state = stateOf(root, f.path);
      const disk = state === 'file' ? readText(root, f.path) : null;
      // T91: a new CLAUDE.md would switch off the project's own instructions (AGENTS.md), so it is not created and nothing is reported.
      if (f.handover && !adopting && state === 'missing' && !recorded[f.path] && hasOwnInstructions(root, { recorded, own, planFiles: plan.files })) continue;
      // T6e: a starter data file is the project's own data. Only one `init` wrote (it is in the manifest) is followed; the user's edits are never a conflict.
      if (f.starter && !recorded[f.path]) continue;
      if (f.knownOnly && !recorded[f.path] && !adopting) continue; // T94j: `sync` adds nothing the takeover did not write
      if (f.keepExisting && !recorded[f.path] && !adopting && state === 'file' && disk !== f.text) continue; // T74a: the project's own file of the same name (e.g. its Dependabot config)
      const kind = adopting ? (state === 'missing' ? 'create' : disk === f.text ? 'adopt' : 'update') : classify(f, state, disk, recorded[f.path]); // `--adopt`: the template wins, on request only
      if (adopting) own.delete(f.path);
      const entry = entryOf(f.text, kind === 'create' ? true : ['same', 'update'].includes(kind) || wasHere(recorded[f.path]) ? recorded[f.path]?.wrote : undefined); // T94h1: only a created file gets `true`; the mark (also `false`) survives an update, a file that was on the disk never gets `true`
      const later = recorded[f.path]?.later; // T94h1: our later write stays recorded until this run writes the file
      const kept = later === undefined ? entry : { ...entry, later };
      if (kind === 'same' && !isDeepStrictEqual(recorded[f.path], kept)) { next[f.path] = kept; migrated = true; } // T74a: an old entry gets the pin-normalized `fingerprint` next to the plain `sha256` (silently)
      if (kind === 'update' && !adopting && fingerprint(disk) === fingerprint(f.text) && pinsAhead(disk, useRef) && (recorded[f.path] || !leadsHere(disk, useRef))) { // T74a: only the pin differs and it is newer (Dependabot): never move it back
        next[f.path] = kept; migrated = true; newer ||= pinsNewerNote(disk, useRef); continue;
      }
      if (kind === 'same' || (f.starter && kind === 'conflict')) continue;
      if (f.handover && (kind === 'conflict' || kind === 'deleted')) continue; // T91: after the first edit (or removal) the file belongs to the project: not overwritten, not restored, not reported
      if (kind === 'conflict') { conflicts++; conflicted.add(f.path); lines.push(tr('cli.sync.conflict', { path: f.path }), lineDiff(disk, f.text, f.path).trimEnd()); continue; }
      if (kind === 'deleted') { lines.push(tr('cli.sync.skipped', { path: f.path })); continue; }
      if (kind === 'adopt') { next[f.path] = entry; lines.push(tr('cli.sync.adopt', { path: f.path })); drift++; continue; }
      drift++;
      lines.push(tr(SYNC_ACTION[check ? 'check' : 'apply'][kind], { path: f.path }));
      todo.push({ f, kind, adopting });
      next[f.path] = entry;
    }
    // T89d2: a building block made for another app profile. Only one we wrote and nobody changed is removed; an edited one stays and is reported as an orphan below.
    // T96i: the same for a file its block no longer has and for a removed block with files: steps never stay without the code they tell to copy, nor old code next to steps that do not know it.
    const paths = Object.keys(recorded);
    const isGone = (p) => stateOf(root, p) === 'missing';
    const isEdited = (p) => !isGone(p) && !matchesRecorded(recorded[p], readText(root, p));
    // T258: the workflow of an AI nobody names any more goes only when Teamwain certainly created it; one that was here before (or an old record without the mark) stays and is reported as an orphan.
    const mayGo = (p) => recorded[p] && (!isAiWorkflow(p) || wroteIt(recorded[p]) || isGone(p));
    const leaving = new Set([...plan.foreign.filter(mayGo), ...droppedBlockPaths(paths, plan.files.map((f) => f.path))]);
    for (const p of wholeBlocksOnly([...leaving], paths, isEdited)) {
      const gone = isGone(p);
      if (isEdited(p)) { if (p.endsWith('/proverene-weby.md')) lines.push(tr('cli.sync.sitesStay', { path: p })); continue; } // somebody changed it by hand: the permission in it still holds
      delete next[p];
      if (gone) { migrated = true; continue; } // already deleted by the person: only the record goes
      drift++;
      const why = p.endsWith('/proverene-weby.md') ? 'Sites' : isAiWorkflow(p) ? 'Ai' : null;
      lines.push(tr(why ? `cli.sync.${check ? 'wouldRemove' : 'remove'}${why}` : SYNC_ACTION[check ? 'check' : 'apply'].remove, { path: p }));
      remove.push(p);
    }
    // T94g4 (#959): the comparison was switched off and the person deleted its file, as doctor says: the record goes too, or it would be reported forever and never installed again.
    for (const p of TAKEOVER_COMPARE_WORKFLOWS.map((f) => `.github/workflows/${f}`)) {
      if (next[p] && !plan.files.some((f) => f.path === p) && stateOf(root, p) === 'missing') { delete next[p]; migrated = true; }
    }
    pins = pinMoves(root, { tag: useRef, skip: new Set([...todo.map((t) => t.f.path), ...remove]), keep: new Set(Object.keys(next).filter((p) => off.has(p))), conflicts: conflicted });
    for (const { path, before, text } of pins.moves) {
      drift++;
      lines.push(tr(check ? 'cli.sync.wouldMovePin' : 'cli.sync.movePin', { path }));
      const old = next[path];
      if (matchesRecorded(old, before)) next[path] = { ...entryOf(text, old.wrote), ...(old.later === undefined ? {} : { later: old.later }) }; // still a file nobody changed
    }
  } catch (e) { return fail(2, e.message); }
  if (unsure && todo.length) return { code: 2, lines: [takeoverLostText(lang ?? pickLanguage({ config: project.config }), 'unknown')] };
  if (newer) lines.push(tr('cli.sync.pinsNewer', { version: useRef }));
  for (const p of Object.keys(next)) if (!off.has(p) && !plan.files.some((f) => f.path === p)) lines.push(tr('cli.sync.orphan', { path: p }));
  // T111: with the part switched off nothing of it is touched, so the permission to read the websites holds on, also after the last of them was taken out of the config
  for (const p of plan.off ? Object.keys(next) : []) if (p.endsWith('/proverene-weby.md') && !plan.files.some((f) => f.path === p) && stateOf(root, p) === 'file') lines.push(tr('cli.sync.sitesOff', { path: p }));
  if (plan.off) lines.push(...takeoverLines(project.config, Object.keys(next).filter((p) => off.has(p)), tr));
  const takenOver = isTakenOver(project.config);
  if (takenOver && !project.manifest.takenOver) { drift++; lines.push(tr(check ? 'cli.sync.wouldMark' : 'cli.sync.mark')); } // T94j: from now on a lost section is noticed
  const manifestChanged = takenOver !== project.manifest.takenOver || project.manifest.ref !== useRef || JSON.stringify(next) !== JSON.stringify(recorded) || added.rest !== null || own.size !== project.manifest.own.length;
  if (!check) {
    try {
      const originals = originalsToKeep(root, todo, project);
      if (originals) writeSafe(root, ORIGINALS_FILE, originals, { overwrite: true }); // before the files themselves
      for (const { f, kind } of todo) writeSafe(root, f.path, f.text, { mode: f.mode, overwrite: kind === 'update' });
      for (const { path, text, mode } of pins.moves) writeSafe(root, path, text, { mode, overwrite: true });
      for (const p of remove) removeSafe(root, p);
      const { extras, write } = afterTaking(project.manifest.extras, added);
      if (manifestChanged && (todo.length || drift || migrated || takenOver !== project.manifest.takenOver || project.manifest.ref !== useRef)) writeSafe(root, MANIFEST_FILE, manifestText(useRef, next, [...own], extras, takenOver, project.manifest.emptyFolders), { overwrite: stateOf(root, MANIFEST_FILE) === 'file' });
      write(root);
    } catch (e) { return fail(2, e.message); }
  }
  if (ownPush) lines.push(tr('cli.sync.ownPush', { path: ownPush }));
  const offer = rolesToOffer(project.config); // T280: the config is the person's: say what would be cheaper, change nothing
  if (offer.length) lines.push(tr('cli.sync.smallRunner', { roles: offer.map((r) => `runners.${r}`).join(', '), old: STANDARD_RUNNER, small: SMALL_RUNNER, value: offer.map((r) => `"${r}": "${SMALL_RUNNER}"`).join(', ') }));
  lines.push(tr(check ? 'cli.sync.summaryCheck' : 'cli.sync.summary', { files: plan.files.length, changed: drift, conflicts }));
  return { code: conflicts || (check && drift) ? 1 : 0, lines, conflicts, pinsStay: pins.stay };
}
