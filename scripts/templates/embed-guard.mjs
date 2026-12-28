#!/usr/bin/env node
// scripts/templates/embed-guard.mjs — T126 (#1277): puts the lock against connected apps (templates/hooks/connector-guard.mjs) into templates/settings.json, so a session runs the copy it has read at its start and not a file a branch can change.
//   node scripts/templates/embed-guard.mjs          checks (exit 1 = the two differ)
//   node scripts/templates/embed-guard.mjs --write  writes it
import { readFileSync, writeFileSync } from 'node:fs';
import { isDirectRun } from '../release/direct-run.mjs';

const at = (path) => new URL(`../../templates/${path}`, import.meta.url);
const SETTINGS = at('settings.json');

/** What only the lock inside the settings says. */
export const HERE = ' (lock in the settings)';
const EMPTY = "const WHERE = '';";

/** The code without its comments, with the words of its place. Claude Code fills `${NAME}` into the arguments of a hook, so the code must not have any. */
export function embedded(source) {
  if (source.includes('${')) throw new Error('connector-guard.mjs must not contain "${"');
  if (source.split(EMPTY).length !== 2) throw new Error(`connector-guard.mjs must have one line "${EMPTY}"`);
  return source.replace(EMPTY, `const WHERE = '${HERE}';`).split('\n').filter((line) => line.trim() && !/^\s*(?:\/\/|\/\*\*.*\*\/$)/.test(line)).join('\n');
}
/** The settings with the lock inside. */
export function withGuard(settings, source) {
  const next = structuredClone(settings);
  next.hooks.PreToolUse[0].hooks[0].args = ['--input-type=module', '-e', embedded(source)];
  return next;
}

if (isDirectRun(import.meta.url)) {
  const now = readFileSync(SETTINGS, 'utf8'), next = `${JSON.stringify(withGuard(JSON.parse(now), readFileSync(at('hooks/connector-guard.mjs'), 'utf8')), null, 2)}\n`;
  if (process.argv.includes('--write')) writeFileSync(SETTINGS, next);
  else if (now !== next) { console.error('templates/settings.json does not hold the present lock: run node scripts/templates/embed-guard.mjs --write'); process.exitCode = 1; }
}
