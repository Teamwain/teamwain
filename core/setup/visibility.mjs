// core/setup/visibility.mjs — T69a (#630): `setup` records the repository visibility it read from GitHub into `project.private` of an EXISTING config
// (a new project gets it from `init`), so `teamwain doctor` can estimate the GitHub-hosted minutes offline. Only an absent key is added; a value the person set is never changed.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE } from '#core/config/index.mjs';

/** @returns {boolean} true = the key was added (the file keeps its layout: the key goes right after `"project": {`). */
export function recordVisibility(root, isPrivate) {
  if (typeof isPrivate !== 'boolean') return false;
  const file = join(root, CONFIG_FILE);
  try {
    const text = readFileSync(file, 'utf8');
    const cfg = JSON.parse(text);
    if (!cfg.project || typeof cfg.project !== 'object' || 'private' in cfg.project) return false;
    const m = /"project"\s*:\s*\{(\s*)/.exec(text);
    if (!m) return false;
    const at = m.index + m[0].length;
    const sep = m[1].includes('\n') ? `\n${m[1].split('\n').pop()}` : ' ';
    const next = `${text.slice(0, at)}"private": ${isPrivate},${sep}${text.slice(at)}`;
    const check = JSON.parse(next);
    if (check.project.private !== isPrivate || check.project.repo !== cfg.project.repo) return false; // never write a file that does not say what it said
    writeFileSync(file, next);
    return true;
  } catch { return false; }
}
