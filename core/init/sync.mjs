// core/init/sync.mjs — `teamwain sync [--check]`: render again and compare. A file the user did not change since `init` / the last `sync` (fingerprint in
// the manifest) is updated; a changed one is only reported (diff, exit 1). `--check` writes nothing and exits 1 when anything would change.
import { realRoot, readText, stateOf, isLink, writeSafe } from './fs-safe.mjs';
import { lineDiff } from './diff.mjs';
import { isDeepStrictEqual } from 'node:util';
import { MANIFEST_FILE, entryOf, fingerprint, manifestText, matchesRecorded } from './manifest.mjs';
import { buildPlan } from './plan.mjs';
import { loadProject } from './project.mjs';
import { hasOwnInstructions } from './instructions.mjs';
import { defaultRef } from './init.mjs';
import { compareTags, parseTag, pinsOf } from '#core/update/version.mjs';
import { pickLanguage, translator } from '#core/i18n/index.mjs';

/** Catalog key of the report line per kind (`apply` = what was done, `check` = what would be done). */
const SYNC_ACTION = { apply: { create: 'cli.sync.create', update: 'cli.sync.update' }, check: { create: 'cli.sync.wouldCreate', update: 'cli.sync.wouldUpdate' } };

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
  return matchesRecorded(recorded, disk) ? 'update' : 'conflict';
}

/** A floating tag (`v0`, `v0.4`) follows the latest release by itself: kept as it is, with nothing to report. */
const FLOATING = /^v\d+(\.\d+)?$/;
const pinHeld = (p, useRef) => !parseTag(p) || compareTags(p, useRef) > 0;

/** T74a: pins of the teamwain on disk that a CLI at `useRef` must not move back: any pin newer than `useRef`, a floating tag, or one of an unknown shape (SHA, branch). One older pin = not held (an ordinary update). */
export function pinsAhead(disk, useRef) {
  const pins = pinsOf(disk).filter((p) => p !== useRef);
  return pins.some((p) => pinHeld(p, useRef)) && !pins.some((p) => parseTag(p) && compareTags(p, useRef) < 0);
}

/** Is there a held pin worth a report line (everything held except floating tags)? */
const pinsNewerNote = (disk, useRef) => pinsOf(disk).some((p) => p !== useRef && !FLOATING.test(p) && pinHeld(p, useRef));

/** `adopt` (T67): paths of the project's own files (manifest `own`) that this run overwrites with the template and starts to manage. Only on explicit request; a path that is not an own file is an error. */
/** `lang` forces the language of the lines (doctor filters them by their English prefix). @returns {{ code: number, lines: string[] }} 0 = in sync (or applied without conflicts), 1 = conflict, or drift under `--check`, 2 = input / render problem */
export function runSync({ dir, check = false, ref, lang, adopt = [] }) {
  const lines = [];
  const fail = (code, ...msgs) => ({ code, lines: [...lines, ...msgs] });
  let root; let project; let plan; let tr = translator(pickLanguage());
  const useRef = ref ?? defaultRef();
  try {
    root = realRoot(dir);
    project = loadProject(root);
    tr = translator(lang ?? pickLanguage({ config: project.config })); // `lang` (doctor parses the English lines) > project.language, an existing config without it = cs
    plan = buildPlan(project.config, { vars: project.vars, ref: useRef, releaseTrain: project.releaseTrain, dispatch: project.dispatch });
  } catch (e) { return fail(2, e.message); }
  if (plan.missing.length || plan.errors.length) return fail(2, ...plan.missing.map((m) => tr('cli.sync.missingVariable', { name: m })), ...plan.errors);
  const recorded = Object.fromEntries(Object.entries(project.manifest.files));
  const own = new Set(project.manifest.own);
  const notOwn = adopt.filter((p) => !own.has(p));
  if (notOwn.length) return fail(2, tr('cli.sync.notOwn', { paths: notOwn.join(', ') }));
  const next = { ...recorded };
  const todo = [];
  let conflicts = 0; let drift = 0; let migrated = false; let newer = false;
  try {
    for (const f of plan.files) {
      if (own.has(f.path) && !adopt.includes(f.path)) continue; // T67: the project's own file: not managed, never a conflict
      const adopting = own.has(f.path);
      if (f.handover && !adopting && isLink(root, f.path)) continue; // T91: a link (e.g. CLAUDE.md -> AGENTS.md) is the project's own file: not read, not written, not reported
      const state = stateOf(root, f.path);
      const disk = state === 'file' ? readText(root, f.path) : null;
      // T91: a new CLAUDE.md would switch off the project's own instructions (AGENTS.md), so it is not created and nothing is reported.
      if (f.handover && !adopting && state === 'missing' && !recorded[f.path] && hasOwnInstructions(root, { recorded, own, planFiles: plan.files })) continue;
      // T6e: a starter data file is the project's own data. Only one `init` wrote (it is in the manifest) is followed; the user's edits are never a conflict.
      if (f.starter && !recorded[f.path]) continue;
      if (f.keepExisting && !recorded[f.path] && !adopting && state === 'file' && disk !== f.text) continue; // T74a: the project's own file of the same name (e.g. its Dependabot config)
      const kind = adopting ? (state === 'missing' ? 'create' : disk === f.text ? 'adopt' : 'update') : classify(f, state, disk, recorded[f.path]); // `--adopt`: the template wins, on request only
      if (adopting) own.delete(f.path);
      if (kind === 'same' && !isDeepStrictEqual(recorded[f.path], entryOf(f.text))) { next[f.path] = entryOf(f.text); migrated = true; } // T74a: an old entry gets the pin-normalized `fingerprint` next to the plain `sha256` (silently)
      if (kind === 'update' && !adopting && fingerprint(disk) === fingerprint(f.text) && pinsAhead(disk, useRef)) { // T74a: only the pin differs and it is newer (Dependabot): never move it back
        next[f.path] = entryOf(f.text); migrated = true; newer ||= pinsNewerNote(disk, useRef); continue;
      }
      if (kind === 'same' || (f.starter && kind === 'conflict')) continue;
      if (f.handover && (kind === 'conflict' || kind === 'deleted')) continue; // T91: after the first edit (or removal) the file belongs to the project: not overwritten, not restored, not reported
      if (kind === 'conflict') { conflicts++; lines.push(tr('cli.sync.conflict', { path: f.path }), lineDiff(disk, f.text, f.path).trimEnd()); continue; }
      if (kind === 'deleted') { lines.push(tr('cli.sync.skipped', { path: f.path })); continue; }
      if (kind === 'adopt') { next[f.path] = entryOf(f.text); lines.push(tr('cli.sync.adopt', { path: f.path })); drift++; continue; }
      drift++;
      lines.push(tr(SYNC_ACTION[check ? 'check' : 'apply'][kind], { path: f.path }));
      todo.push({ f, kind });
      next[f.path] = entryOf(f.text);
    }
  } catch (e) { return fail(2, e.message); }
  if (newer) lines.push(tr('cli.sync.pinsNewer', { version: useRef }));
  for (const p of Object.keys(recorded)) if (!plan.files.some((f) => f.path === p)) lines.push(tr('cli.sync.orphan', { path: p }));
  const manifestChanged = project.manifest.ref !== useRef || JSON.stringify(next) !== JSON.stringify(recorded) || own.size !== project.manifest.own.length;
  if (!check) {
    try {
      for (const { f, kind } of todo) writeSafe(root, f.path, f.text, { mode: f.mode, overwrite: kind === 'update' });
      if (manifestChanged && (todo.length || drift || migrated || project.manifest.ref !== useRef)) writeSafe(root, MANIFEST_FILE, manifestText(useRef, next, [...own]), { overwrite: stateOf(root, MANIFEST_FILE) === 'file' });
    } catch (e) { return fail(2, e.message); }
  }
  lines.push(tr(check ? 'cli.sync.summaryCheck' : 'cli.sync.summary', { files: plan.files.length, changed: drift, conflicts }));
  return { code: conflicts || (check && drift) ? 1 : 0, lines };
}
