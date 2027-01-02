// scripts/e2e/live/render.mjs - T22a (#420): renders the project of a profile through the SAME path as the bootstrap of the template repository:
// the neutral workflows + forms of `template build` (core/template/build.mjs), then the staged `init` of `setup --ci` (core/setup/ci.mjs) with the profile in `app`, design `none`.
// No token is needed (or present) here: this step runs before the one that holds E2E_TOKEN.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realRoot, writeSafe } from '#core/init/fs-safe.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { appSection } from '#core/profiles/catalog.mjs';
import { stagedInit } from '#core/setup/ci.mjs';
import { templateFiles } from '#core/template/build.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { E2E_REPO } from './constants.mjs';

const walk = (dir, base = dir) => readdirSync(dir).sort().flatMap((f) => {
  const p = join(dir, f);
  if (f === '.git') return [];
  return statSync(p).isDirectory() ? walk(p, base) : [p.slice(base.length + 1).split('\\').join('/')];
});

/** The files of a directory: relative path -> `{ data, mode }`. */
export function readTree(dir) {
  return new Map(walk(dir).map((p) => [p, { data: readFileSync(join(dir, p)), mode: statSync(join(dir, p)).mode & 0o777 }]));
}

const WORKFLOWS_DIR = '.github/workflows';
/**
 * T107 (#1235): the scratch repository keeps the last pushed project for weeks and its timers would run every day for nothing (measured: 0.25 USD a day), so its workflows have no `schedule:`.
 * The live test starts everything it judges by hand, so nothing it proves depends on a timer. Any other line stays as in a real project (a test compares them).
 */
export const withoutSchedules = (text) => text.replace(/^ {2}schedule:\n(?: {4,}.*\n| *#.*\n)*/m, '');

/**
 * Renders one profile into `out` (created). `lockfile` is injectable (offline tests); the default makes it with `npm install --package-lock-only`.
 * @returns {{ files: Map<string, { data: Buffer, mode: number }>, lines: string[] }} @throws {Error} when a step does not succeed
 */
export function renderProfile({ profile, out, ref = defaultRef(), repo = E2E_REPO, lockfile, keepSchedules = false }) {
  const tpl = templateFiles({ lang: 'en', ref });
  if (tpl.varying.length) throw new Error(`the template workflows differ per repository (${tpl.varying[0].path}): the live test would test something else than the template`);
  mkdirSync(out, { recursive: true });
  const root = realRoot(out);
  for (const [path, f] of tpl.files) writeSafe(root, path, f.text, { mode: f.mode });
  const owner = repo.split('/')[0];
  const r = stagedInit({ ...BEGINNER, dir: root, repo, owner, language: 'en', ref, app: appSection(profile), appName: `E2E ${profile}`, design: { choice: 'none', detail: '', lang: 'en' }, ...(lockfile ? { lockfile } : {}) });
  if (r.code !== 0) throw new Error(`init failed for ${profile} (exit ${r.code}): ${String(r.lines.at(-1)).slice(0, 200)}`);
  if (r.starter?.status === 'failed') throw new Error(`the starter of ${profile} was not written: ${r.starter.detail}`);
  for (const f of readdirSync(join(root, WORKFLOWS_DIR))) {
    const p = join(root, WORKFLOWS_DIR, f);
    const text = readFileSync(p, 'utf8');
    if (!keepSchedules) writeFileSync(p, withoutSchedules(text));
  }
  return { files: readTree(root), lines: r.lines };
}

/** A throw-away directory for tests and the CLI. */
export const tempOut = () => mkdtempSync(join(tmpdir(), 'teamwain-e2e-render-'));
export const removeDir = (dir) => rmSync(dir, { recursive: true, force: true });

/**
 * T22c (#453): the beginner scenario starts from the template repository `teamwain-start` itself: the files of `teamwain template build` (templateFiles, the same function) rendered from THIS checkout, nothing else.
 * No config, no manifest: the bootstrap workflow of the template writes them from the filled form (that is what is under test). @returns {{ files: Map<string, { data: Buffer, mode: number }> }}
 */
export function renderBeginner({ out, ref = defaultRef() }) {
  const tpl = templateFiles({ lang: 'en', ref });
  if (tpl.varying.length) throw new Error(`the template workflows differ per repository (${tpl.varying[0].path}): the live test would test something else than the template`);
  mkdirSync(out, { recursive: true });
  const root = realRoot(out);
  for (const [path, f] of tpl.files) writeSafe(root, path, f.text, { mode: f.mode });
  return { files: readTree(root) };
}
