// bin/commands/template.mjs — `teamwain template build --out <dir> [--lang en|cs] [--ref vX.Y.Z]` (T10b, #252): the content of the template repository "teamwain-start".
// Thin: arguments -> core/template/build.mjs. Exit: 0 ok, 1 the workflows are not the same for every repository, 2 bad input.
import { buildTemplate } from '#core/template/build.mjs';
import { parse } from './common.mjs';

export const USAGE = 'teamwain template build --out <dir> [--lang en|cs] [--ref vX.Y.Z]';
const OPTIONS = { out: { type: 'string' }, lang: { type: 'string' }, ref: { type: 'string' } };

export async function main(argv, { write = console.log } = {}) {
  const p = parse(argv, OPTIONS);
  if (p.error) { write(p.error); write(USAGE); return 2; }
  if (p.positionals.length !== 1 || p.positionals[0] !== 'build' || p.values.dir !== undefined || !p.values.out) { write(USAGE); return 2; }
  const r = buildTemplate({ out: p.values.out, lang: p.values.lang, ref: p.values.ref });
  for (const l of r.lines) write(l);
  return r.code;
}
