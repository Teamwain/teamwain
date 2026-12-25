// bin/commands/inspect.mjs — `teamwain inspect [--dir P] [--json] [--language en|cs|de]` (T94b, #903): a read-only look at an app that already exists, before Teamwain takes it over. With a recipe for a mobile app also how it is built today (T95f2, #955).
// Exit: 0 the inspection is done (also with findings: they are the result), 2 bad usage / not a folder. The logic lives in core/takeover/.
import { CONFIG_FILE } from '#core/config/index.mjs';
import { isLanguage, pickLanguage } from '#core/i18n/index.mjs';
import { inspectFolder, readInside } from '#core/takeover/disk.mjs';
import { parseObject } from '#core/takeover/parts.mjs';
import { reportLines } from '#core/takeover/report.mjs';
import { realRoot } from '#core/init/fs-safe.mjs';
import { parse, rootOf } from './common.mjs';

export const USAGE = 'teamwain inspect [--dir P] [--json] [--language en|cs|de]';
const OPTIONS = { json: { type: 'boolean', default: false }, language: { type: 'string' } };

export async function main(argv, { env = process.env, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  const problem = error ?? (positionals.length ? `unknown argument: ${positionals.join(' ')}` : values.language && !isLanguage(values.language) ? `unknown language: ${values.language}` : null);
  if (problem) { write(`${problem}\nusage: ${USAGE}`); return 2; }
  let root;
  try { root = realRoot(rootOf(values, env)); } catch (e) { write(e.message); return 2; }
  const report = inspectFolder(root);
  if (values.json) { write(JSON.stringify(report, null, 2)); return 0; }
  const config = parseObject(readInside(root, CONFIG_FILE) ?? '') ?? undefined;
  for (const line of reportLines(report, values.language ?? pickLanguage({ config }))) write(line);
  return 0;
}
