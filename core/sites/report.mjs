// core/sites/report.mjs — T104 (#1228): what `teamwain sites` says. The project itself can tell only some of the AIs (`.claude/settings.json`, the rule in `AGENTS.md`); where the list has to be pasted by hand, it is printed ready with the place.
import { t } from '#core/i18n/index.mjs';
import { forCopilot, isOpen, isState, siteOf } from './sites.mjs';

/** Where the list is pasted (checked in the documentation 27 December 2026). */
export const PLACES = Object.freeze({ claudeTeam: 'https://claude.ai/admin-settings/cloud-environments', claude: 'https://claude.ai/code', copilot: 'https://github.com/{repo}/settings' });

/** `ai` = who works here: claude | copilot | another one. */
export function siteLines({ sites = [], ai = 'claude', repo = '' }, lang) {
  const say = (key, vars) => t(`sites.${key}`, vars, lang);
  if (!sites.length) return [say('none'), say('how')];
  const open = sites.filter(isOpen), states = ai === 'copilot' ? sites.filter(isState) : [], place = ai === 'claude' ? [say('claude', { url: PLACES.claude }), say('claudeTeam', { url: PLACES.claudeTeam })] : ai === 'copilot' ? [say('copilot', { url: PLACES.copilot.replace('{repo}', repo) })] : [say('other')];
  return [say('list', { count: sites.length }), '', ...(ai === 'copilot' ? forCopilot(sites) : sites), '', ...(ai === 'claude' ? [say('local')] : []), ...place, say('again'), say('limit'), ...(states.length ? [say('state', { sites: states.join(', ') })] : []), ...(open.length ? [say('open', { sites: open.join(', ') })] : [])];
}
/** What one address is: `{ code, lines }`, 0 = it can be added, 1 = it can, with a warning, 2 = it cannot. */
export function checkLines(text, lang) {
  const { site, why } = siteOf(text), say = (key, vars) => t(`sites.${key}`, vars, lang);
  if (why) return { code: 2, lines: [say(`why.${why}`)] };
  const warned = isOpen(site) ? 'open' : isState(site) ? 'state' : null;
  return { code: warned ? 1 : 0, lines: [say('ok', { site }), ...(warned ? [say(warned, { sites: site })] : [])] };
}
