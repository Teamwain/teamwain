// core/takeover/owners.mjs — T94k (#966): CODEOWNERS of an existing project: which places are sensitive and who approves. PURE.
import { isLogin } from '#core/github/login.mjs';
import { isSafeGlob } from '#core/risk/risk.mjs';

/** Every path: with it in the sensitive paths no change is risk A. */
export const EVERYTHING = '**';
/** GitHub reads the first of them. */
export const OWNER_FILES = Object.freeze(['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']);

/** The only patterns that are certainly all files. `/*` is the main folder only. */
const ALL_FILES = Object.freeze(['*', EVERYTHING]);
/** Only stars and slashes, but not one of the above: it may cover everything, and nobody should become the approver because of a guess. */
const MAYBE_ALL = (pattern) => /^[*/]+$/.test(pattern) && !ALL_FILES.includes(pattern) && pattern !== '/*';

/** A pattern of CODEOWNERS as globs that cover at least the same files. Throws on a shape GitHub does not have. */
export function ownerGlobs(pattern) {
  if (/[[\]!\\]/.test(pattern)) throw new Error('pattern');
  const bare = pattern.replace(/^\//, '').replace(/\/$/, '');
  if (['', ...ALL_FILES].includes(bare)) return [EVERYTHING];
  const at = pattern.startsWith('/') || bare.includes('/') ? bare : `**/${bare}`; // without a slash it holds in every folder
  const globs = pattern.endsWith('/') ? [`${at}/**`] : [at, `${at}/**`];
  if (!globs.every(isSafeGlob)) throw new Error('pattern');
  return globs;
}

/**
 * @returns {{ globs: string[], everyone: string[], lines: { pattern: string, owners: string[] }[] }} `globs`: every pattern counts, also one a later line takes the owners from;
 *   `everyone` = the owners of the last line for all files (empty = we do not know), `lines` = the lines that still decide
 */
export function ownersOf(text) {
  const out = { globs: [], everyone: [], lines: [] };
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.replace(/(?:^|\s)#.*$/, '').trim()).filter(Boolean)) {
    const [pattern, ...owners] = line.split(/\s+/);
    out.globs.push(...ownerGlobs(pattern));
    if (ALL_FILES.includes(pattern)) { out.everyone = owners; out.lines = out.lines.filter((l) => !ALL_FILES.includes(l.pattern)); } else if (MAYBE_ALL(pattern)) out.everyone = [];
    out.lines.push({ pattern, owners });
  }
  return out;
}

/** The CODEOWNERS file GitHub uses, or undefined. A link counts: what it says we do not know, but the next file is not used. */
const usedFile = ({ files, links = [] }) => OWNER_FILES.find((f) => files.includes(f) || links.includes(f));
const read = (project) => { const source = usedFile(project); const text = source && project.files.includes(source) ? project.read(source) : undefined; return typeof text === 'string' && !text.includes('\0') ? { source, ...ownersOf(text) } : undefined; };

/** Accounts that own all files, from the CODEOWNERS file GitHub uses. A team or an e-mail among them = we do not know who that is, so nobody. @returns {{ value: string[], source: string } | undefined} */
export function approversOf(project) {
  try {
    const { source, everyone } = read(project);
    return everyone.length && everyone.every((o) => o.startsWith('@') && isLogin(o.slice(1))) ? { value: everyone.map((o) => o.slice(1)).filter((o, n, all) => all.findIndex((x) => x.toLowerCase() === o.toLowerCase()) === n), source } : undefined;
  } catch { return undefined; } // none, or one we do not understand (rulesOf names it)
}

/** Places that have other owners today than the accounts that will approve: Teamwain has one list for the whole project. @returns {{ path: string, patterns: string[] }[]} */
export function otherOwners(project, actors) {
  const same = (owners) => [...new Set(owners.map((o) => o.toLowerCase()))].sort().join() === [...new Set(actors.map((a) => `@${a.toLowerCase()}`))].sort().join();
  try {
    const { source, lines } = read(project);
    const patterns = [...new Set(lines.filter((l) => l.owners.length && !same(l.owners)).map((l) => l.pattern))];
    return patterns.length ? [{ path: source, patterns }] : [];
  } catch { return []; }
}
