// core/doctor/checks-computer-addons.mjs - T88n (#1186): AI add-ons (skills) already on this computer. The hook and the check of changes stop new ones; what was installed before stays invisible to both.
// `loadComputerAddons` only reads files (it runs, deletes and sends nothing), the check itself is pure. Signs of LeaderboardCoup from https://snyk.io/blog/leaderboardcoup-skills-sh-malicious-agent-skills (published 21. 12. 2026).
// A clean result says only that these signs are not there.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HELPER, KNOWN, RUNS_HIDDEN_TEXT as HIDDEN } from '#core/addons/signs.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const ID = 'computer-addons';
/** Where the AI tools look for skills, in the home folder and in the project. */
export const SKILL_FOLDERS = Object.freeze(['.claude/skills', '.agents/skills', '.codex/skills', '.cursor/skills', '.gemini/skills', '.copilot/skills', '.github/skills', '.windsurf/skills', '.opencode/skills', '.config/opencode/skills']);
/** Kind of a finding -> message key. */
const MESSAGE = { known: 'doctor.computerAddons.known', suspicious: 'doctor.computerAddons.suspicious', infected: 'doctor.computerAddons.infected' };
const GROUP_DEPTH = 4, FILE_DEPTH = 8, MAX_ENTRIES = 5000, MAX_SEARCHED = 50_000, MAX_FILE = 2 * 1024 * 1024;
const CODE = /\.[cm]?[jt]s$/i;
/** The program the attack leaves in %LOCALAPPDATA% on Windows. */
const LEFT_BEHIND = 'dxgibudget.exe';

const entriesOf = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const isFolder = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };

/** Folders with SKILL.md under `dir`; an installer links them from one tool to another, so links are followed and every folder is there once. */
function skillsUnder(dir, depth = 0, seen = new Set()) {
  let real;
  try { real = realpathSync(dir); } catch { return []; }
  if (seen.has(real)) return [];
  seen.add(real);
  const entries = entriesOf(dir);
  if (entries.some((e) => e.name.toLowerCase() === 'skill.md')) return [dir];
  return depth >= GROUP_DEPTH ? [] : entries.filter((e) => isFolder(join(dir, e.name))).flatMap((e) => skillsUnder(join(dir, e.name), depth + 1, seen));
}

/** `known` = a sign of the known attack, `suspicious` = own libraries or code that runs a hidden text, null = neither. */
function judge(root) {
  let seen = 0, suspicious = false;
  for (const queue = [['', 0]]; queue.length;) {
    const [inside, depth] = queue.shift();
    for (const e of entriesOf(join(root, inside))) {
      if (++seen > MAX_SEARCHED) return 'suspicious';
      if (seen > MAX_ENTRIES) suspicious = true; // nobody can look through it, but a known sign still says more
      const path = inside ? `${inside}/${e.name}` : e.name;
      if (e.name.toLowerCase() === 'node_modules') suspicious = true;
      if (e.isDirectory()) { if (depth < FILE_DEPTH) queue.push([path, depth + 1]); else suspicious = true; continue; }
      if (!e.isFile() || !CODE.test(e.name)) continue;
      let text;
      try { text = statSync(join(root, path)).size > MAX_FILE ? null : readFileSync(join(root, path), 'utf8'); } catch { continue; }
      if (text === null) { suspicious = true; continue; }
      if (KNOWN.test(text) || (HIDDEN.test(text) && HELPER.test(path))) return 'known';
      suspicious ||= HIDDEN.test(text);
    }
  }
  return suspicious ? 'suspicious' : null;
}

/** @param {{ root: string, env: object }} o the home folder comes only from `env` @returns {{ kind: 'known'|'suspicious'|'infected', path: string }[]} */
export function loadComputerAddons({ root, env }) {
  const home = env.HOME || env.USERPROFILE;
  const seen = new Set(), found = [];
  for (const base of [home, root].filter(Boolean)) {
    for (const dir of SKILL_FOLDERS.flatMap((f) => skillsUnder(join(base, f), 0, seen))) {
      const kind = judge(dir);
      if (kind) found.push({ kind, path: base === home ? `~${dir.slice(home.length)}` : dir.slice(root.length + 1) });
    }
  }
  const left = env.LOCALAPPDATA && join(env.LOCALAPPDATA, LEFT_BEHIND);
  if (left && existsSync(left)) found.push({ kind: 'infected', path: `%LOCALAPPDATA%/${LEFT_BEHIND}` }); // the full path holds the name of the person
  return found;
}

/** The name of a folder comes from a stranger: no line breaks and nothing that would write its own line into the report. */
const shown = (path) => path.replaceAll('\\', '/').replace(/[^\p{L}\p{N}._@:~%/ -]/gu, '?').slice(0, 200);

export function checkComputerAddons(facts) {
  const t = trOf(facts);
  return (facts.computerAddons ?? []).map(({ kind, path }) => (kind === 'suspicious' ? warn : error)(ID, t(MESSAGE[kind], { path: shown(path) })));
}
