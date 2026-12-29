// core/mobile/trial-text.mjs: the issue in which a person tries a version on a phone, and the task made from a fault (T95d1, #925). Pure.
import { t } from '#core/i18n/index.mjs';
import { accepts, emit } from '#core/protocol/tokens.mjs';
import { redactSecrets } from '#core/redact/index.mjs';
import { PLATFORMS } from './constants.mjs';
import { STATE } from './states.mjs';

/** The list is for 15 minutes: this many things at least and at most, and at most so many of them from the changes. */
export const MIN_ITEMS = 3;
export const MAX_ITEMS = 5;
const MAX_CHANGES = 3;
const MAX_FAULT = 2000;
/** Changes a person cannot see on a phone. */
const INNER = /^(?:merge\b|(?:chore|ci|tests?|docs|build|style|refactor)(?:\([^)]*\))?!?:)/i;

/** The technical beginning of a commit title (`feat(login): …`): the list is read by a person outside IT. Only known types, or a word with a scope: `Login: …` stays. */
const TYPE = /^(?:(?:feat|feature|fix|bugfix|hotfix|perf|revert|ui|ux|a11y|i18n|security)|[a-z][a-z0-9-]*(?=\())(?:\([^)]*\))?!?:\s*/i;
/** A draft is not with the testers yet: it has its own words. */
export const askedKey = (state) => (state === STATE.draft ? 'trial.asked.draft' : 'trial.asked');
export const whereKey = (state, platform) => `trial.where.${state === STATE.draft ? 'draft.' : ''}${platform}`;

/** The things to try, the first ones first: the release of a draft, a clean installation with signing in, the newest visible changes, then what every app needs. `titles` = cleaned by `plain`, the oldest first. */
export function trialItems({ platform, state, titles = [], lang }) {
  const row = (name, vars) => ({ do: t(`mobile.trial.do.${name}`, vars, lang), see: t(`mobile.trial.see.${name}`, vars, lang) });
  const first = [...(state === STATE.draft ? [row(`draft.${platform}`)] : []), row(`install.${platform}`)];
  const seen = [...new Set(titles.map((x) => x.replaceAll('|', ' ').trim()).filter((x) => !INNER.test(x)).map((x) => x.replace(TYPE, '')))].filter(Boolean).reverse();
  const changes = seen.slice(0, Math.min(MAX_CHANGES, MAX_ITEMS - first.length)).map((title) => row('change', { title: `\`${title}\`` }));
  const rest = [row('main'), row('reopen')].slice(0, Math.max(0, MIN_ITEMS - first.length - changes.length));
  return [...first, ...changes, ...rest];
}

export function trialIssue({ line, platform, state, version, tag, sha, approvers, titles, compareUrl, changes, lang }) {
  const tr = (name, vars) => t(`mobile.${name}`, vars, lang);
  const name = tr(`name.${platform}`);
  const news = !compareUrl ? tr('request.first') : Number.isInteger(changes) ? tr('request.newsCount', { count: changes, url: compareUrl }) : tr('request.news', { url: compareUrl });
  // no box: a tick changes the text of the issue, and the answer would no longer count
  const cells = PLATFORMS.map((p) => (p === platform ? tr('trial.col.here') : '–')).join(' | ');
  const table = [
    `| ${[tr('trial.col.do'), tr('trial.col.see'), ...PLATFORMS.map((p) => tr(`name.${p}`))].join(' | ')} |`, '|---|---|---|---|',
    ...trialItems({ platform, state, titles, lang }).map((x) => `| ${x.do} | ${x.see} | ${cells} |`),
  ].join('\n');
  return {
    title: tr('trial.title', { version, platform: name, tag }),
    body: [`${line}\n**${tr(state === STATE.draft ? 'trial.ask.draft' : 'trial.ask', { version, platform: name })}**`, tr('trial.how'), tr('trial.who', { names: approvers.map((a) => `\`${a}\``).join(', ') }),
      tr(whereKey(state, platform)), news, table, tr('trial.other', { platform: name }), tr('trial.bound', { platform: name, tag, sha: sha.slice(0, 12) })].join('\n\n'),
  };
}

/** The words of the person are data: a block of plain text whose every line break is an ordinary one, with no hidden line, no end of the block and nothing that looks like a key; [] = there are none. */
export function faultWords(fault, lang) {
  const text = redactSecrets(fault).replaceAll('`', "'").replace(/~{3,}/g, "'''").replaceAll('<', '‹').replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, '\n').replace(/[^\P{C}\n]/gu, ' ');
  const words = [...text].slice(0, MAX_FAULT).join(''); // whole characters: half of one is no text
  return words ? [t('mobile.trial.fix.words', undefined, lang), ['```text', words, '```'].join('\n')] : [];
}

/** Is this the text of the task of one trial (`trial` = the number of its issue)? One trial has one task, and it is found by this. */
export const isTaskOf = (body, trial) => new RegExp(`^<!-- prompt-meta \\S+\nlabel: MOBILE-FIX-${trial}\n`).test(String(body ?? '').replace(/\r\n?/g, '\n'));
/** The sections of a task and the text of each one. */
const SECTIONS = { context: null, step0: 'step0', criteria: 'goal', production: 'production', stop: 'stop', doNot: 'doNot', report: 'report' };
const pick = (list, wanted) => (!list || list.includes(wanted) ? wanted : list[0]);

/** The header of the task: the fields the project requires, with values it allows. The label comes first (`isTaskOf`). */
function taskMeta(trial, { meta, limits } = {}) {
  const v = meta?.values;
  const budget = Math.min(60, meta?.budget?.max ?? 60, limits?.budgetMaxMinutes ?? 60);
  const all = { label: `MOBILE-FIX-${trial}`, model: pick(v?.model, 'sonnet'), priority: pick(v?.priority, 1), risk: pick(v?.risk, 'B'), budget, touches: '**', window: pick(v?.window, 'any') };
  const names = ['label', 'model', 'priority', 'risk', 'budget', 'touches', ...(meta?.required ?? [])];
  return { model: all.model, text: [`<!-- prompt-meta ${meta?.version ?? 'v1'}`, ...[...new Set(names)].map((k) => `${k}: ${all[k] ?? ''}`.trim()), '-->'].join('\n') };
}

/** The task to fix a fault, in the shape the queue of the project accepts (`queue` = its work-queue data; null = a project without a queue gets the usual sections). */
export function faultTask({ trial, platform, version, tag, sha, fault, issueUrl, queue = null, lang }) {
  const tr = (name, vars) => t(`mobile.${name}`, vars, lang);
  const name = tr(`name.${platform}`);
  const words = faultWords(fault, lang);
  const title = tr('trial.fix.title', { version, platform: name });
  const meta = taskMeta(trial, queue ?? undefined);
  const context = [tr('trial.fix.from', { platform: name, version, tag, sha, url: issueUrl }), ...(words.length ? words : [tr('trial.fix.noWords')])].join('\n\n');
  const ids = Object.keys(SECTIONS);
  const sections = (queue?.sections.required ?? ids.map((id) => emit(`section.${id}`, lang))).map((heading) => {
    const id = ids.find((x) => accepts(`section.${x}`).includes(heading));
    return `${heading}\n${id === 'context' ? context : tr(`trial.fix.${id ? SECTIONS[id] : 'own'}`)}`;
  });
  if (!sections.some((s) => s.includes(context))) sections.unshift(context); // a project may have no section for it
  const { state, prompt } = queue?.labels ?? {};
  return {
    title,
    body: [`${meta.text}\n# ${title}`, `${queue?.sections.modelLine ?? 'MODEL:'} ${meta.model}`, state ? tr('trial.fix.startQueue', { navrh: state.navrh, pripraveno: state.pripraveno }) : tr('trial.fix.start'), ...sections].join('\n\n'),
    labels: state ? [prompt, state.navrh] : [], // a proposal: a person starts it, words of a tester never start an AI session by themselves
  };
}
