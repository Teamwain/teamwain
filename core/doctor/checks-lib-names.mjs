// core/doctor/checks-lib-names.mjs — `lib-name-mismatch` check (T63e, #622): the library workflows are `teamwain-lib-<x>.yml` since LIB_NAMES_SINCE
// (core/rename/lib-names.mjs). A caller that pins an exact tag must use the name that exists in that release; otherwise the `uses:` points at a file
// that is not there and the workflow fails when it starts. Reads facts only (the installed callers).
//  - `teamwain-<x>.yml@<tag >= LIB_NAMES_SINCE>`   -> run `teamwain migrate`
//  - `teamwain-lib-<x>.yml@<tag < LIB_NAMES_SINCE>` -> run `teamwain sync --ref <LIB_NAMES_SINCE or newer>` (or restore the old name)
//  - `teamwain-<x>.yml@<SHA>` / `@v0` -> WARNING (cannot be proven wrong offline)
import { LIB_NAMES_SINCE, LIB_WORKFLOWS, compareLibTags, isShaRef, isMovingRef } from '#core/rename/lib-names.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { usesRefs } from './yaml-lite.mjs';

const SHOWN = 8;
const FILE = /^\.github\/workflows\/(teamwain-(lib-)?([a-z0-9-]+)\.yml)$/;

export function checkLibNames(facts) {
  const tr = trOf(facts);
  const own = defaultRef(); // the release of this very tool renders the lib names: a lib-name pin to it is consistent by construction (a source tree before the release bump included)
  const bad = [];
  for (const [file, text] of Object.entries(facts.workflows ?? {})) {
    for (const u of usesRefs(text)) {
      const m = FILE.exec(u.path);
      if (!m) continue;
      const [, name, lib, x] = m;
      if (!lib && LIB_WORKFLOWS.includes(x)) { // T63e review: a SHA / moving tag with the old name is not provably wrong, but it breaks once the pin lands on v0.4.0+
        if (isShaRef(u.ref)) { bad.push({ file, name, ref: u.ref, id: 'sha' }); continue; }
        if (isMovingRef(u.ref)) { bad.push({ file, name, ref: u.ref, id: 'moving' }); continue; }
      }
      const rel = compareLibTags(u.ref, LIB_NAMES_SINCE);
      if (rel === null || (lib && u.ref === own) || !LIB_WORKFLOWS.includes(x)) continue; // branch / SHA / moving tag: nothing to compare; an internal reusable workflow keeps its name
      if (!lib && rel >= 0) bad.push({ file, name, ref: u.ref, id: 'new' });
      else if (lib && rel < 0) bad.push({ file, name, ref: u.ref, id: 'old' });
    }
  }
  const out = [];
  for (const id of ['new', 'old', 'sha', 'moving']) {
    const hits = bad.filter((b) => b.id === id);
    if (!hits.length) continue;
    const list = `${hits.slice(0, SHOWN).map((b) => `${b.file} → ${b.name}@${b.ref}`).join('; ')}${hits.length > SHOWN ? ' …' : ''}`;
    const key = { new: 'doctor.libNames.newTag', old: 'doctor.libNames.oldTag', sha: 'doctor.libNames.shaPin', moving: 'doctor.libNames.movingTag' }[id];
    const make = id === 'sha' || id === 'moving' ? warn : error;
    out.push(make('lib-name-mismatch', tr(key, { count: hits.length, files: list, since: LIB_NAMES_SINCE })));
  }
  return out;
}
