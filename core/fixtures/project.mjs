// Shared test fixtures: a sample project (acme/demo) with teamwain.config.json and data files in core/fixtures/project.
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const FIXTURE_PROJECT = resolve(import.meta.dirname, 'project');

/** Copy of the sample project in a temp dir (code and project data live in different directories). */
export function copyProject() {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-proj-'));
  cpSync(FIXTURE_PROJECT, dir, { recursive: true });
  return dir;
}
