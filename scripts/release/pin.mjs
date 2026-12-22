// scripts/release/pin.mjs — T24a (#565, audit K1/K2): the references of teamwain to ITSELF are pinned to the released full tag in the public snapshot.
// In the development repo the workflows call `<owner>/teamwain/actions/*@v<major>` (the moving tag; releasePlan in plan.mjs requires it). In the snapshot
// of vX.Y.Z every such reference becomes `@vX.Y.Z`, so a project that pins vX.Y.Z (or the SHA of its commit) runs ONLY that release, also in the inner
// steps that get secrets. Why the full tag and not a SHA: the snapshot is ONE commit and its SHA depends on its own content, so the commit cannot name
// itself; the full tag is created once, never moved, and the tag ruleset / immutable releases (docs/vydani.md) make it unchangeable.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { LineCounter, isAlias, isMap, parseAllDocuments, visit } from 'yaml';
import { tagsOf } from './plan.mjs';

/** Directories whose YAML may call teamwain itself (the same as `selfFiles` of tag.mjs). */
export const SELF_DIRS = ['.github/workflows', 'actions'];
/** `uses: <owner>/teamwain/<path>@<ref>` (one line; the ref is group 2). Same shape as SELF_USES in plan.mjs. */
const SELF_USES_G = /(uses:\s*[^\s/'"]+\/teamwain\/[^\s@'"]+@)([^\s'"#]+)/g;
/** A ref that moves: a major tag (`v0`) or a branch name. A full tag `vX.Y.Z` and a 40-hex SHA do not. */
export const isMovingRef = (ref) => !/^v\d+\.\d+\.\d+$/.test(ref) && !/^[0-9a-f]{40}$/.test(ref);

function yamlFiles(dir) {
  const out = [];
  const walk = (d) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.ya?ml$/.test(e.name)) out.push(p); }
  };
  for (const s of SELF_DIRS) walk(join(dir, s));
  return out.sort();
}

/** The text with every self reference to the moving `major` (`v0`) replaced by `tag` (`v0.3.2`), and how many. Commented lines stay as they are. */
export function pinText(text, tag) {
  const major = tagsOf(String(tag).replace(/^v/, ''))?.major;
  if (!major) throw new Error(`not a full tag: ${tag}`);
  let count = 0;
  const out = String(text).split('\n').map((line) => (line.trimStart().startsWith('#') ? line
    : line.replace(SELF_USES_G, (all, head, ref) => { if (ref !== major) return all; count += 1; return `${head}${tag}`; }))).join('\n');
  return { text: out, count };
}

/** Rewrites the snapshot in `dir` in place. @returns {{ files: number, refs: number }} changed files and references */
export function pinTree(dir, tag) {
  let files = 0;
  let refs = 0;
  for (const abs of yamlFiles(dir)) {
    const { text, count } = pinText(readFileSync(abs, 'utf8'), tag);
    if (!count) continue;
    files += 1;
    refs += count;
    writeFileSync(abs, text);
  }
  return { files, refs };
}

/** A `uses:` value or a `repository:` input that names teamwain itself (any owner, any case). Group 1 = the ref. */
const SELF_REF = /^[^/\s]+\/teamwain(?:\/[^@]*)?(?:@(.*))?$/i;
const SELF_REPOSITORY = /\/teamwain(?:\.git)?\/?$/i;
/** The only checkout of teamwain that may name another ref (ONE step, once per file, no YAML anchor around it): the weekly update fetches the NEW release to render it, in a job without any credential
 *  (teamwain-lib-update.yml; a test reads that whole job). Exact file, job and ref - anything else is a finding. */
export const ALLOWED_CHECKOUTS = Object.freeze([{ file: '.github/workflows/teamwain-lib-update.yml', job: 'render', ref: '${{ needs.prepare.outputs.target }}' }]);

/** The places of one parsed document that run teamwain at something else than `tag`. */
function documentFindings(doc, lines, file, tag, used) {
  const out = [];
  const value = (node) => (isAlias(node) ? node.resolve(doc) : node);
  /** `get` with a case-insensitive key (GitHub reads the input names so), aliases resolved */
  const field = (map, name) => value(map.items.find((p) => String(value(p.key)?.value ?? '').toLowerCase() === name)?.value);
  visit(doc, {
    Map(_, map, path) {
      const node = map.items.find((p) => value(p.key)?.value === 'uses')?.value;
      const uses = value(node)?.value;
      if (typeof uses !== 'string') return;
      const at = `${file}:${lines.linePos(node.range?.[0] ?? 0).line}`;
      const self = SELF_REF.exec(uses.trim());
      if (self && self[1] !== tag) out.push(`${at} @${self[1] ?? '(no ref)'}`);
      const inputs = field(map, 'with');
      if (!isMap(inputs) || !SELF_REPOSITORY.test(String(field(inputs, 'repository')?.value ?? '').trim())) return;
      const ref = String(field(inputs, 'ref')?.value ?? '');
      if (ref === tag) return;
      const jobs = path.findIndex((n) => n?.key?.value === 'jobs');
      const job = path.slice(jobs + 1).find((n) => n?.key)?.key.value;
      const allowed = ALLOWED_CHECKOUTS.find((a) => a.file === file && a.job === job && a.ref === ref);
      // an anchored step could be repeated by an alias, which is not visited
      if (allowed && !used.has(allowed) && ![...path, map].some((n) => n?.anchor)) { used.add(allowed); return; }
      out.push(`${at} checkout ref ${ref || '(none)'}`);
    },
  });
  return out;
}

/**
 * Self references that are not pinned to `tag` (a moving ref, a branch, another version), read from the PARSED YAML, so quotes, the case of the name,
 * line folding and aliases make no difference: every `uses` of teamwain and every checkout of it. A file that cannot be parsed is a finding (fails closed).
 * @param {Record<string,string>} texts { path: text }
 * @returns {string[]} places `file:line ref` (empty = pinned)
 */
export function unpinnedRefs(texts, tag) {
  const out = [];
  for (const [file, text] of Object.entries(texts)) {
    const lines = new LineCounter();
    const used = new Set();
    for (const doc of parseAllDocuments(String(text), { lineCounter: lines })) {
      if (doc.errors.length) out.push(`${file}:${lines.linePos(doc.errors[0].pos[0]).line} cannot be parsed`);
      else out.push(...documentFindings(doc, lines, file, tag, used));
    }
  }
  return out;
}

/** The self-calling YAML of a snapshot directory as { relative path: text }. */
export function selfTexts(dir) {
  return Object.fromEntries(yamlFiles(dir).map((abs) => [relative(dir, abs).split('\\').join('/'), readFileSync(abs, 'utf8')]));
}

/** The reverse of `pinText` for READING a snapshot like the development tree: self references to `@v<version>` become `@v<major>`.
 *  Only the workflow tests use it (their rules are about structure; the ref itself is checked by `unpinnedRefs` and release.test.mjs). */
export function unpinText(text, version) {
  const t = tagsOf(version);
  if (!t) return String(text);
  return String(text).replace(SELF_USES_G, (all, head, ref) => (ref === t.tag ? `${head}${t.major}` : all));
}
