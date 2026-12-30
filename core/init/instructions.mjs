// core/init/instructions.mjs — T91: may `init` / `sync` / `adopt` CREATE the project's root CLAUDE.md? Claude Code reads `AGENTS.md` only when a project has
// no CLAUDE.md (https://code.claude.com/docs/en/memory, "AGENTS.md"), so a new one would silently switch off the project's own instructions.
import { lstatSync } from 'node:fs';
import { AGENTS_FILE } from './agents-md.mjs';
import { readText, targetOf } from './fs-safe.mjs';
import { matchesRecorded } from './manifest.mjs';

/** Instruction files Teamwain never writes: either one means the project already has its instructions. */
const PROJECT_ONLY = Object.freeze(['.claude/CLAUDE.md', '.claude/AGENTS.md']);

const statOf = (root, rel) => { try { return lstatSync(targetOf(root, rel).abs); } catch { return null; } };

/**
 * True = do not create CLAUDE.md. An `AGENTS.md` Teamwain generated (unchanged since, or equal to the template) does not count:
 * with Claude the same rules and routines are installed under `.claude/`, so Claude does not need it.
 * @param {string} root
 * @param {{ recorded: object, own: Set<string>, planFiles: { path: string, text: string }[] }} o manifest entries, manifest `own`, rendered plan
 */
export function hasOwnInstructions(root, { recorded, own, planFiles }) {
  if (PROJECT_ONLY.some((p) => statOf(root, p))) return true;
  const st = statOf(root, AGENTS_FILE);
  if (!st) return false;
  if (own.has(AGENTS_FILE) || !st.isFile()) return true;
  const disk = readText(root, AGENTS_FILE);
  return !matchesRecorded(recorded[AGENTS_FILE], disk) && disk !== planFiles.find((f) => f.path === AGENTS_FILE)?.text;
}
