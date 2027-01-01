// core/update/workflow-files.mjs - the installed workflow files of a project, read from the disk: for the weekly run "Teamwain update" and for `teamwain update`.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_FILES } from './constants.mjs';
import { isExact } from './sync-limits.mjs';

const WF_FILE = /^[A-Za-z0-9._-]+\.ya?ml$/;

/** The installed workflow files of the checkout (a plain directory listing; names are validated again before they become links). */
export function readWorkflows(root) {
  const dir = join(root, '.github', 'workflows');
  let names = [];
  try { names = readdirSync(dir).filter((f) => WF_FILE.test(f)).sort().slice(0, MAX_FILES * 2); } catch { /* no workflows installed */ }
  return names.map((name) => { const bytes = readFileSync(join(dir, name)); return { name, text: bytes.toString('utf8'), exact: isExact(bytes) }; });
}
