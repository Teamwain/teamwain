// bin/commands/addon.mjs - `teamwain addon check <link or folder>` (T88r, #1196): reads an AI add-on before the AI does. Runs, installs and saves nothing.
// Exit: 0 only a text and no sign found, 1 there is something to look at, 2 nothing was checked. Never "safe".
import { existsSync, statSync } from 'node:fs';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { inspectAddon } from '#core/addons/inspect.mjs';
import { addonLines, errorLines } from '#core/addons/report.mjs';
import { AddonError, parseLink, readFolder, readFromGitHub } from '#core/addons/source.mjs';
import { isLanguage, pickLanguage } from '#core/i18n/index.mjs';
import { folderHash } from '#core/security/ai-addon-guard.mjs';
import { parseObject } from '#core/takeover/parts.mjs';
import { readInside } from '#core/takeover/disk.mjs';
import { parse, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain addon check <link or folder> [--into P] [--json] [--dir P] [--language en|cs|de]';
const OPTIONS = { json: { type: 'boolean', default: false }, into: { type: 'string' }, skill: { type: 'string', short: 's' }, language: { type: 'string' } };
const SKILLS = '.claude/skills';
const isFolder = (p) => existsSync(p) && statSync(p).isDirectory();

export async function main(argv, { env = process.env, write = (s) => console.log(s), read = readFromGitHub } = {}) {
  const { values = {}, positionals = [], error } = parse(argv, OPTIONS);
  const [action, ...rest] = positionals;
  const wrong = error ?? (action !== 'check' || !rest.length ? 'expected: addon check <link or folder>' : values.language && !isLanguage(values.language) ? `unknown language: ${values.language}` : null);
  if (wrong) { write(`${wrong}\nusage: ${USAGE}`); return 2; }
  const lang = values.language ?? pickLanguage({ config: parseObject(readInside(rootOf(values, env), CONFIG_FILE) ?? '') ?? undefined });
  const what = rest.join(' ');
  try {
    const local = isFolder(what);
    const link = local ? null : parseLink(values.skill ? `${what} --skill ${values.skill}` : what);
    if (!local && !link) throw new AddonError('notALink');
    const got = local ? readFolder(what) : await read(link);
    const report = inspectAddon(got.entries);
    const last = (got.folder || link?.repo || what).split(/[\\/]/).filter(Boolean).at(-1), name = /^[\w][\w.-]{0,63}$/.test(last) ? last : 'addon'; // the author names the folder
    const approval = got.commit && report.verdict !== 'no' && got.entries.every((e) => e.bytes) && !report.findings.some((f) => f.kind === 'tooMany') // only what was read in full
      ? { path: values.into ?? `${SKILLS}/${name}`, sha256: folderHash(got.entries.map((e) => ({ path: e.path, exec: e.exec, content: e.bytes }))), source: got.source, version: got.commit } : undefined;
    if (values.json) write(JSON.stringify({ ...report, source: got.source ?? what, ...(approval ? { approval } : {}) }, null, 2));
    else for (const line of addonLines({ report, where: got.source ?? what, others: got.others, approval }, lang)) write(line);
    return report.verdict === 'text' ? 0 : 1;
  } catch (e) {
    for (const line of e instanceof AddonError ? errorLines(e, lang) : [`addon check: ${redact(e)}`]) write(line);
    return 2;
  }
}
