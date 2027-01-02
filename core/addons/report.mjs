// core/addons/report.mjs - T88r (#1196): the verdict about an AI add-on in the words of a person. Quotes come from a foreign text: they are marked as such, because an AI may read this report too.
import { translator } from '#core/i18n/index.mjs';
import { quoteOf } from './quote.mjs';

const PLACES = 3, HOSTS = 12, FOLDERS = 40;
/** The author chooses the names of the files too: a name that could pass for a line of this report (spaces, line ends, codes of a terminal) stands in quotation marks. */
export const nameOf = (path) => (/^[\p{L}\p{N}._@+/\\:~-]{1,300}$/u.test(path) ? path : JSON.stringify(quoteOf(path)));

function placesOf(found, tr) {
  const lines = found.slice(0, PLACES).filter((f) => f.path).map((f) => {
    const at = f.line ? tr('addon.at', { path: nameOf(f.path), line: f.line }) : nameOf(f.path);
    return `    ${f.quote ? tr('addon.quote', { at, quote: f.quote }) : at}`;
  });
  return found.length > PLACES ? [...lines, `    ${tr('addon.more', { count: found.length - PLACES })}`] : lines;
}

/** @param {{ report: object, where: string, others: number, approval?: object }} r @param {string} lang */
export function addonLines({ report, where, others, approval }, lang) {
  const tr = translator(lang);
  const kinds = [...new Set(report.findings.map((f) => f.kind))];
  return [
    tr(`addon.verdict.${report.verdict}`),
    '',
    tr('addon.looked', { where: nameOf(where), files: report.files }),
    ...(others ? [tr('addon.others')] : []),
    ...(report.about ? [tr('addon.about', { about: report.about })] : []),
    ...(report.about || kinds.length ? [tr('addon.foreign')] : []),
    ...(kinds.length ? ['', tr('addon.found')] : []),
    ...kinds.flatMap((kind) => [`- ${tr(`addon.kind.${kind}`)}`, ...placesOf(report.findings.filter((f) => f.kind === kind), tr)]),
    ...(report.hosts.length ? ['', tr('addon.hosts', { hosts: `${report.hosts.slice(0, HOSTS).join(', ')}${report.hosts.length > HOSTS ? ', …' : ''}` })] : []),
    '',
    tr('addon.nothingRun'),
    ...(report.verdict === 'no' ? [] : [tr('addon.noGuarantee')]),
    ...(approval ? ['', tr('addon.approve'), `  ${JSON.stringify(approval)}`] : []),
  ];
}

/** Why nothing was checked. @param {{ code: string, vars: { folders?: string[] } }} e */
export function errorLines({ code, vars }, lang) {
  const tr = translator(lang), folders = vars.folders ?? [];
  return [tr(`addon.error.${code}`), ...folders.slice(0, FOLDERS).map((f) => `  ${nameOf(f || '.')}`), ...(folders.length > FOLDERS ? [`  ${tr('addon.more', { count: folders.length - FOLDERS })}`] : [])];
}
