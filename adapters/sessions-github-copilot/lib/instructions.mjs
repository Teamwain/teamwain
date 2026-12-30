// Role instructions for Copilot = the SAME template as for Routines (`.claude/routines/<role>.md` rendered by init), else the `routine/<role>.md` section of AGENTS.md.
// Read from the project root the Dispatcher runs in. Nothing is invented here: no Copilot-specific rules, only the fixed output contract.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_INSTRUCTIONS_CHARS, OUTPUT_CONTRACT, ROLE_RE } from './constants.mjs';

const readIf = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };

/** Section of AGENTS.md that starts with `<!-- zdroj: routine/<role>.md -->` and ends at the next `<!-- zdroj:` marker (or the end). */
export function agentsSection(text, role) {
  const mark = `<!-- zdroj: routine/${role}.md -->`;
  const at = text.indexOf(mark);
  if (at < 0) return null;
  const rest = text.slice(at + mark.length);
  const next = rest.indexOf('<!-- zdroj:');
  return (next < 0 ? rest : rest.slice(0, next)).trim();
}

/** @returns {{ ok: true, text: string } | { ok: false, error: string }} */
export function buildInstructions({ root, role, n }) {
  if (!ROLE_RE.test(role)) return { ok: false, error: 'invalid role' };
  const dir = root || process.cwd();
  let body = readIf(join(dir, '.claude', 'routines', `${role}.md`));
  if (body === null) { const agents = readIf(join(dir, 'AGENTS.md')); body = agents === null ? null : agentsSection(agents, role); }
  if (!body || !body.trim()) return { ok: false, error: `no instructions for role "${role}" (.claude/routines/${role}.md or AGENTS.md section)` };
  const text = `${body.trim()}${OUTPUT_CONTRACT(n)}`;
  if (text.length > MAX_INSTRUCTIONS_CHARS) return { ok: false, error: `instructions of role "${role}" are longer than ${MAX_INSTRUCTIONS_CHARS} characters` };
  return { ok: true, text };
}
