// core/template/render.mjs — renders the beginner profile with the existing `runInit` into a throw-away directory and reads the files back (T10b, #252).
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInit } from '#core/init/init.mjs';
import { BEGINNER } from './profile.mjs';

const walk = (dir, base = dir) => readdirSync(dir).sort().flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p, base) : [p.slice(base.length + 1).split('\\').join('/')];
});

/**
 * @param {{ repo: string, owner: string, teamwainDir: string, language: string, ref: string, aiMode?: string }} o `aiMode` = `ai.mode` of the rendered project (T50g: the chat-task render is where `ack.yml` comes from)
 * @returns {Map<string, { text: string, mode: number }>} every file `init` wrote (path -> text and mode)
 * @throws {Error} when `init` does not succeed (the lines say why)
 */
export function renderProfile({ repo, owner, teamwainDir, language, ref, aiMode }) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-template-'));
  try {
    const r = runInit({ ...BEGINNER, dir, repo, owner, language, ref, teamwainDir, ...(aiMode ? { aiMode } : {}) });
    if (r.code !== 0) throw new Error(`init of the beginner profile failed (exit ${r.code}): ${r.lines.at(-1)}`);
    return new Map(walk(dir).map((p) => [p, { text: readFileSync(join(dir, p), 'utf8'), mode: statSync(join(dir, p)).mode & 0o777 }]));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export const isWorkflow = (path) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);
