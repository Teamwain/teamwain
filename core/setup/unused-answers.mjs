// core/setup/unused-answers.mjs - `setup` never overwrites the settings of a project, so an answer that differs from them is not used. Which ones, and what to write to change them (review of #1620).
import { CONFIG_FILE } from '#core/config/index.mjs';
import { t } from '#core/i18n/index.mjs';
import { approverLogins } from './answers.mjs';

const at = (config, path) => path.reduce((o, k) => o?.[k], config);
const adapter = (kind, none = ['none']) => ({ path: ['adapters', kind], stored: (v) => (v === undefined || none.includes(v) ? 'none' : v), write: () => 'none' }); // `none` = not chosen: the next run fills in the answer and everything that belongs to it (adopt.mjs)
const command = (key) => ({ path: ['commands', key] });
/** Where an answer is stored. `stored` = the stored value as an answer, `write` = what to put there; without them the value itself. */
const PLACES = Object.freeze({
  projectLanguage: { path: ['project', 'language'] },
  sessions: adapter('sessions'), deploy: adapter('deploy'), notify: adapter('notify', ['none', 'console']), build: adapter('build'),
  agent: { path: ['adapterOptions', 'sessions-agent-cli', 'agent'] },
  format: { path: ['adapterOptions', 'notify-webhook', 'format'] },
  run: { path: ['dispatch', 'mode'], stored: (v, config) => v ?? (config.server ? 'server' : 'manual') },
  installCommand: command('install'), buildCommand: command('build'), checkCommand: command('check'), checkFullCommand: command('checkFull'),
});

/** @param {{ raw: object, a: object, config: object }} o `raw` = what the person answered (a default nobody chose is no answer), `a` = the same checked, `config` = the settings after the run
 * @returns {{ key: string, answer: any, stored: any, path: string, write: any }[]} */
export function unusedAnswers({ raw, a, config }) {
  const out = Object.entries(PLACES).filter(([key]) => raw?.[key] !== undefined && a[key] !== undefined).flatMap(([key, { path, stored = (v) => v, write = (v) => v }]) => {
    const have = stored(at(config, path), config);
    return have === a[key] ? [] : [{ key, answer: a[key], stored: have ?? null, path: path.join('.'), write: write(a[key]) }];
  });
  const actors = config.trust?.actors ?? [], known = new Set(actors.map((x) => x.toLowerCase()));
  const missing = [...(raw?.owner === undefined ? [] : [a.owner]), ...(raw?.approvers === undefined ? [] : approverLogins(a.approvers))].filter((x) => !known.has(x.toLowerCase()));
  if (missing.length) out.push({ key: 'approvers', answer: missing.join(', '), stored: actors.join(', '), path: 'trust.actors', write: [...new Set([...actors, ...missing])] });
  return out;
}

/** The sentence for the person; null = every answer was used. */
export function unusedText(list, lang) {
  if (!list.length) return null;
  const s = JSON.stringify, T = (k, v) => t(`setup.adopt.${k}`, v, lang);
  return T('unused', { items: list.map((u) => T('unusedItem', { key: u.key, answer: s(u.answer), stored: s(u.stored) })).join('; '), edits: list.map((u) => `\`${u.path}: ${s(u.write)}\``).join(', '), file: CONFIG_FILE });
}
