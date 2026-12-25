// core/takeover/wording.mjs: the wording shared by the reports of the takeover: the inspection, the plan, the removal and the mobile app (locales/<lang>/takeover.json).
import { t } from '#core/i18n/index.mjs';

/** Items shown in one line; the rest is a number (`--json` has more of them). */
const SHOWN = 6;
/** A path is a stranger's text: control and direction characters must not reach the terminal. */
export const plain = (s) => String(s).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '?');

/** `clean` = how a text of the project is shown; a comment on GitHub needs more than the terminal (inspect-comment.mjs). */
export function wordsIn(lang, clean = plain) {
  const T = (key, vars) => t(`takeover.${key}`, vars, lang);
  /** `left` = how many more there are that did not even get into `items`. */
  const some = (items, left = 0) => {
    const more = Math.max(0, items.length - SHOWN) + left;
    return items.slice(0, SHOWN).map(clean).join(', ') + (more ? ` ${T('more', { count: more })}` : '');
  };
  const section = (title, lines) => (lines.length ? ['', T(title), ...lines.map((l) => `- ${l}`)] : []);
  const items = (x) => some(x.items.map((i) => (i === '.' ? T('root') : i)));
  const question = (q) => T(`question.${q.code}`, { items: items(q) });
  const blocker = (b) => `${T(`level.${b.level}`)}: ${T(`blocker.${b.code}`, { items: items(b), count: b.items.length })}`;
  return { T, some, section, question, blocker, clean };
}
