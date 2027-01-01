// scripts/release/image.mjs — T11r (#1190): the image of a release that a person approves. Everything the write job may use lies in one folder with a manifest;
// the fingerprint = sha256 of the manifest, the manifest holds the sha256 of every other file. The fingerprint travels as an output of the job, never inside the folder.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tagsOf } from './plan.mjs';
import { sbomName } from './sbom.mjs';

export const MANIFEST = 'manifest.json';
export const BUNDLE = 'image.bundle';
export const NOTES = 'notes.md';
export const CHANGES = 'changes.txt';
const SHA = /^[0-9a-f]{40}$/;
const MAX_IN_SUMMARY = 300;

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
/** Exactly the files an image has (next to the manifest). */
export const imageFiles = (tag) => [BUNDLE, CHANGES, NOTES, sbomName(tag)].sort();

/** Writes the manifest over the files that are already in `dir`. @returns {string} the fingerprint */
export function sealImage(dir, { tag, source, commit, tagObject, publicMain }) {
  const files = Object.fromEntries(imageFiles(tag).map((f) => [f, sha256(readFileSync(join(dir, f)))]));
  const text = `${JSON.stringify({ tag, source, commit, tagObject, publicMain, files }, null, 2)}\n`;
  writeFileSync(join(dir, MANIFEST), text);
  return sha256(text);
}

/** Opens an image: anything that is not exactly what was approved throws. @returns {object} the manifest */
export function openImage(dir, { tag, source, fingerprint }) {
  if (!/^[0-9a-f]{64}$/.test(fingerprint ?? '')) throw new Error('the approved fingerprint is missing');
  if (!existsSync(join(dir, MANIFEST))) throw new Error('the image has no manifest');
  const text = readFileSync(join(dir, MANIFEST));
  if (sha256(text) !== fingerprint) throw new Error('the image is not the approved one (another fingerprint)');
  const m = JSON.parse(text.toString('utf8'));
  if (m.tag !== tag || m.source !== source || !tagsOf(String(tag).slice(1))) throw new Error('the image is of another version or commit');
  if (![m.commit, m.tagObject, m.publicMain].every((s) => SHA.test(s))) throw new Error('the manifest names no commit');
  const want = imageFiles(tag);
  if (JSON.stringify(readdirSync(dir).filter((f) => f !== MANIFEST).sort()) !== JSON.stringify(want)) throw new Error('the image has other files than the approved one');
  for (const f of want) if (sha256(readFileSync(join(dir, f))) !== m.files?.[f]) throw new Error(`${f} is not the approved file`);
  return m;
}

/** `git ls-tree -r -z` -> { path: "mode sha" } */
export const treeOfGit = (out) => Object.fromEntries(String(out).split('\0').filter(Boolean).map((l) => { const [meta, path] = l.split('\t'); const [mode, , sha] = meta.split(' '); return [path, `${mode} ${sha}`]; }));

/** The answer of `GET /git/trees/<commit>?recursive=1` -> the same shape. A cut answer throws: a list that hides files must not be approved. */
export function treeOfApi(answer) {
  if (!Array.isArray(answer?.tree) || answer.truncated) throw new Error('the public tree cannot be read whole');
  return Object.fromEntries(answer.tree.filter((e) => e.type !== 'tree').map((e) => [e.path, `${e.mode} ${e.sha}`]));
}

/** @returns {string[]} `A path` / `M path` / `D path`, sorted by path */
export function changesOf(before, after) {
  const has = (o, p) => Object.hasOwn(o, p);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .flatMap((p) => (!has(before, p) ? [`A ${p}`] : !has(after, p) ? [`D ${p}`] : before[p] === after[p] ? [] : [`M ${p}`]));
}

/** What the person reads before approving. */
export function summaryOf({ tag, source, fingerprint, bytes, count, changes, warnings = [] }) {
  const n = (c) => changes.filter((l) => l.startsWith(c)).length;
  // a file name is data: no backtick or line break leaves the code block
  const shown = changes.slice(0, MAX_IN_SUMMARY).map((l) => l.replace(/[`\r\n]/g, '?'));
  return [
    `## ${tag}`, '', `- commit: \`${source}\``, `- fingerprint: \`${fingerprint}\``, `- size: ${(bytes / 1024 / 1024).toFixed(1)} MB, ${count} files`,
    `- changed files: ${changes.length} (A ${n('A ')}, M ${n('M ')}, D ${n('D ')})`, ...warnings.map((w) => `- ⚠ ${w}`), '',
    '```', ...shown, ...(changes.length > shown.length ? [`… ${changes.length - shown.length} more in ${CHANGES} of the artifact`] : []), '```', '',
  ].join('\n');
}
