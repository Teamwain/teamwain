// bin/commands/blocks.mjs — `teamwain blocks add <folder> [--only id,id] [--yes]` and `teamwain blocks remove <id>... [--yes]` (T99d, #1040): building blocks that are not in the public release, by hand into one private project.
// `<folder>` holds `blocks/<id>/`. Without `--yes` it only shows. Files of the working folder only, no git; `add` asks GitHub whether the project is private (token in GH_TOKEN). Exit: 0 shown or done, 1 it could not be read or written, 2 refused / bad usage.
import { resolve } from 'node:path';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { blocksLines, changeBlocks } from '#core/blocks/added-run.mjs';
import { isLanguage, pickLanguage } from '#core/i18n/index.mjs';
import { parseObject } from '#core/takeover/parts.mjs';
import { readInside } from '#core/takeover/disk.mjs';
import { clientOf, parse, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain blocks add <folder> [--dir P] [--only id,id] [--yes] [--language en|cs|de]\n  teamwain blocks remove <id>... [--dir P] [--yes] [--language en|cs|de]';
const OPTIONS = { only: { type: 'string' }, yes: { type: 'boolean', default: false }, language: { type: 'string' } };

function problemOf([action, ...rest], values) {
  if (!['add', 'remove'].includes(action)) return 'expected: blocks add <folder> | blocks remove <id>...';
  if (action === 'add' ? rest.length !== 1 : !rest.length) return action === 'add' ? 'blocks add: one folder with blocks/<id>/' : 'blocks remove: which block?';
  if (action === 'remove' && values.only !== undefined) return '--only is only valid with blocks add';
  return values.language && !isLanguage(values.language) ? `unknown language: ${values.language}` : null;
}

export async function main(argv, { env = process.env, write = (s) => console.log(s), ...deps } = {}) {
  const { values = {}, positionals = [], error } = parse(argv, OPTIONS);
  const wrong = error ?? problemOf(positionals, values);
  if (wrong) { write(`${wrong}\nusage:\n  ${USAGE}`); return 2; }
  const [action, ...rest] = positionals;
  const dir = rootOf(values, env);
  let result;
  try {
    const ids = action === 'add' ? (values.only ?? '').split(',').map((x) => x.trim()).filter(Boolean) : [...new Set(rest)];
    result = await changeBlocks({ action, dir, source: action === 'add' ? resolve(rest[0]) : undefined, ids, yes: values.yes, gh: (repo) => clientOf(deps, { GH_TOKEN: env.GH_TOKEN || env.GITHUB_TOKEN }, repo) });
  } catch (e) { write(`blocks ${action}: ${redact(e)}`); return 1; }
  const lang = values.language ?? pickLanguage({ config: parseObject(readInside(dir, CONFIG_FILE) ?? '') ?? undefined });
  for (const line of blocksLines(result, lang)) write(line);
  return result.state === 'refused' ? 2 : 0;
}
