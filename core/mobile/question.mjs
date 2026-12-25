// core/mobile/question.mjs: the texts of the request to release a version (T95c2 #924, T95c4 #936). Pure. One source for the message with buttons and for the issue answered in words.
import { t } from '#core/i18n/index.mjs';
import { clip } from '#core/messages/pr-ref.mjs';

const LINK = /[a-z][a-z0-9+.-]*:\/\/\S*/gi;
/** Text of other people (titles, names of checks) as one plain line: no code marks, mentions, markup, links or invisible characters. */
export const plain = (s, max) => clip(String(s ?? '').replace(/[\p{C}\p{Z}]+/gu, ' ').replace(/[`<>@[\]]/g, '').replace(LINK, '').trim(), max);
/** Names of checks go to channels that make a link of anything like `example.com` or `#12`, so nothing of that shape stays. */
export const plainNames = (list, max) => plain(plain(list.join(', '), Infinity).replace(/\.(?=\p{L})/gu, ' ').replace(/#(?=\d)/g, ''), max);

/** The question and what belongs to it. Only checked values and a link to the own repository, never a title or an author. */
export function requestLines({ version, tag, sha, platforms, inFiles, higher, compareUrl, changes, lang }) {
  const tr = (name, vars) => t(`mobile.${name}`, vars, lang);
  const news = !compareUrl ? tr('request.first') : Number.isInteger(changes) ? tr('request.newsCount', { count: changes, url: compareUrl }) : tr('request.news', { url: compareUrl });
  return [
    tr('request.ask', { version, platforms: platforms.map((p) => tr(`name.${p}`)).join(' + ') }), news,
    ...(inFiles === version ? [] : [inFiles ? tr('request.other', { inFiles }) : tr('request.unclear')]),
    ...(higher ? [tr('request.lower', { higher })] : []),
    tr('request.after'), tr('request.bound', { tag, sha: String(sha).slice(0, 12) }),
  ];
}

/** The request as an issue. The titles of the changes stand last, in a block of plain text under their own sentence: they can be neither a part of the question nor an instruction. */
export function requestIssue({ mark, titles = [], approvers, ...request }) {
  const tr = (name, vars) => t(`mobile.${name}`, vars, request.lang);
  const [ask, ...rest] = requestLines(request);
  const others = titles.length ? ['---', tr('reply.titles'), ['```text', ...titles.map((x) => `- ${x}`), '```'].join('\n')] : [];
  return {
    title: tr('reply.title', { version: request.version, tag: request.tag, sha: request.sha.slice(0, 7) }),
    body: [`${mark}\n**${ask}**`, tr('reply.how'), tr('reply.who', { names: approvers.map((a) => `\`${a}\``).join(', ') }), ...rest, ...others].join('\n\n'),
  };
}
