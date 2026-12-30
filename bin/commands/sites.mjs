// bin/commands/sites.mjs - `teamwain sites [check <website>]` (T104, #1228): the websites a person has checked, ready to be pasted where a project cannot set them by itself. Reads only; the list is changed by a person in teamwain.config.json.
// Exit: 0 fine, 1 a website where anybody may write, 2 no website / no project.
import { loadProjectConfig } from '#core/config/index.mjs';
import { isLanguage, pickLanguage } from '#core/i18n/index.mjs';
import { aiOfProject } from '#core/init/ai-text.mjs';
import { checkLines, siteLines } from '#core/sites/report.mjs';
import { parse, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain sites [check <website>] [--dir P] [--language en|cs|de]';

export async function main(argv, { env = process.env, write = (s) => console.log(s) } = {}) {
  const { values = {}, positionals = [], error } = parse(argv, { language: { type: 'string' } }), [action, what, ...rest] = positionals;
  const wrong = error ?? ((action !== undefined && action !== 'check') || (action === 'check') !== (what !== undefined) || rest.length ? 'expected: sites [check <website>]' : values.language && !isLanguage(values.language) ? `unknown language: ${values.language}` : null);
  if (wrong) { write(`${wrong}\nusage: ${USAGE}`); return 2; }
  let config = null;
  try { config = loadProjectConfig(rootOf(values, env)); } catch (e) { if (action !== 'check') { for (const line of String(e?.message ?? e).split('\n').slice(0, 20)) if (line.trim()) write(`sites: ${redact(line)}`); return 2; } } // a website can be checked anywhere
  const lang = values.language ?? pickLanguage({ config: config ?? undefined });
  const ai = aiOfProject(config ?? {}), ours = ['agent-cli', 'codex'].includes(config?.adapters?.sessions) && (ai !== 'codex' || config.trust?.codexNetwork === true);
  const { code, lines } = action === 'check' ? checkLines(what, lang) : { code: 0, lines: siteLines({ sites: config.trust?.sites, ai, repo: config.project?.repo, ours }, lang) };
  for (const line of lines) write(line);
  return code;
}
