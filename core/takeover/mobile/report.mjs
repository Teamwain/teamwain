// core/takeover/mobile/report.mjs: the part about the mobile app in the inspection and in the takeover plan, in words for a person (T95f1, #923; locales/<lang>/mobile.json, keys `takeover.*`). PURE.
import { t } from '#core/i18n/index.mjs';
import { wordsIn } from '../wording.mjs';
import { best, deliveryRank } from './limits.mjs';

const SERVICE = Object.freeze({ codemagic: 'Codemagic', eas: 'Expo EAS', fastlane: 'fastlane' });
/** Shown for a person; the rest is a number (`--json` has more of it). */
const SHOWN_WORKFLOWS = 10;
const SHOWN_PLACES = 6;

function toolsIn(lang) {
  const T = (key, vars) => t(`mobile.takeover.${key}`, vars, lang);
  const words = wordsIn(lang);
  return {
    ...words, T,
    phone: (p) => (p ? t(`mobile.name.${p}`, {}, lang) : T('app')),
    section: (key, lines) => (lines.length ? ['', T(key), ...lines.map((l) => `- ${l}`)] : []),
    rest: (count) => (count > 0 ? [words.T('more', { count })] : []),
  };
}

/** @param {object} r result of `takeoverMobile` with a recipe found @returns {string[]} */
export function mobileLines(r, lang) {
  const { T, some, clean, phone, section, rest } = toolsIn(lang);
  const goes = (d) => {
    const ways = [d.draft === true && 'draft', d.held && 'held', d.platform === 'ios' && ['testflight', 'app-store'].includes(d.to) && `review.${d.review}`, d.to === 'app-store' && d.review !== false && `release.${d.release ?? null}`, d.platform === 'android' && d.draft === null && 'draftUnknown'].filter(Boolean);
    return `${phone(d.platform)}: ${T(`to.${d.to}`)}${ways.length ? ` (${ways.map((w) => T(`way.${w}`)).join(', ')})` : ''}`;
  };
  const places = (w) => {
    const all = [...new Map(w.deliveries.map((d) => [goes(d), deliveryRank(d)]))]; // two places may differ only in what is not said here
    const shown = best(all, SHOWN_PLACES, ([, rank]) => rank).map(([text]) => text);
    return [shown.join('; '), ...rest(all.length - shown.length + (w.more?.deliveries ?? 0))].join(' ');
  };
  const flow = (file) => (w) => T('workflow', {
    name: w.name ? clean(w.name) : `${clean(file)}:${w.line ?? 1}`,
    starts: w.trigger.on.map((e) => T(`on.${e}`)).join(', '),
    platforms: w.platforms.length ? w.platforms.map(phone).join(' + ') : T('unknown'),
    goes: w.deliveries.length ? places(w) : T('to.nowhere'),
    number: T(`number.${w.buildNumber}`),
  });
  const recipe = (x) => {
    const shown = best(x.workflows, SHOWN_WORKFLOWS, (w) => Math.min(3, ...w.deliveries.map(deliveryRank)));
    return [
      T('recipe', { service: SERVICE[x.service], file: clean(x.file) }),
      ...[...shown.map(flow(x.file)), ...rest(x.workflows.length - shown.length + (x.more ?? 0))].map((l) => `- ${l}`),
      ...(x.separate === null ? [] : [`${x.separateSure === false ? `${T('look')} ` : ''}${T(`separate.${x.separate}`)}`]),
    ];
  };
  const warned = new Map(); // the same warning of more workflows is one line
  for (const w of r.warnings) {
    const text = T(`warning.${w.code}`, { items: some(w.items), platform: phone(w.platform), from: w.from, requires: w.requires, source: w.source });
    const key = `${w.certain} ${w.file} ${text}`;
    if (!warned.has(key)) warned.set(key, { sign: w.certain ? '⚠️' : `⚠️ ${T('look')}`, names: new Set(), text });
    if (w.file) warned.get(key).names.add(w.workflow ?? w.file);
  }
  return [
    '', T('heading'),
    ...r.recipes.flatMap(recipe),
    ...section('secretsHeading', [...r.secrets.map((s) => T('secret', { place: `${clean(s.file)}:${s.line}`, name: s.name ?? T('noName') })), ...rest(r.more?.secrets)]),
    ...section('warningsHeading', [...[...warned.values()].map(({ sign, names, text }) => `${sign} ${names.size ? `${some([...names])}: ` : ''}${text}`), ...rest(r.more?.warnings)]),
    ...section('questionsHeading', r.questions.map((q) => T(`question.${q.code}`, { items: some(q.items, q.more) }))),
    ...section('missingHeading', r.missing.map((code) => t(`mobile.setup.${code}`, {}, lang))),
  ];
}

/** The proposed settings of the release (`mobile.release`), for the plan. Only what we know is there; the rest is among the questions. @returns {string[]} */
export function proposalLines({ proposal }, lang) {
  if (!proposal) return [];
  const { T, clean, phone, section } = toolsIn(lang);
  return section('proposalHeading', [
    T('proposal.off'),
    ...(proposal.platforms ? [T('proposal.platforms', { platforms: proposal.platforms.map(phone).join(' + ') })] : []),
    ...(proposal.tagPattern ? [T('proposal.tag', { pattern: clean(proposal.tagPattern) })] : []),
    ...Object.entries(proposal.service.checks).map(([p, check]) => T(`proposal.check.${check.delivery ?? 'unknown'}`, { platform: phone(p), name: clean(check.name) })),
  ]);
}
