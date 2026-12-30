// core/connections/look.mjs — the look of an app inside its plan: colours, style, layout and the words on the main screen. The wizard draws it as a picture (wizard/js/look.js keeps the same rules; a test compares them),
// so one "yes" approves the plan and the look. The AI writes it, anybody with the right to write may change the comment: every value is checked when written AND when read back. PURE.
import { contrastRatio } from '#core/design/tokens.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { clean } from './clean.mjs';

/** One source of the limits. A style is real: it names the font and radius the built app gets in design/tokens.json. */
export const LOOK = Object.freeze({
  styles: Object.freeze({ calm: { font: 'Inter', radius: '12px' }, bold: { font: 'Inter', radius: '6px' }, playful: { font: 'system-ui', radius: '20px' }, classic: { font: 'Georgia', radius: '4px' } }),
  layouts: Object.freeze(['list', 'form', 'table', 'cards', 'calendar']),
  title: 30, menu: 4, label: 16, rows: 3, row: 40, button: 20, why: 140,
  /** WCAG AA: text 4.5, a coloured area against the page 3. `text` = the text colour of templates/design/tokens.json. */
  text: '#12151b', textContrast: 4.5, areaContrast: 3,
});
const COLOURS = Object.freeze(['primary', 'onPrimary', 'background']);
const HEX = /^#[0-9a-f]{6}$/;
const MACHINE = /^<!-- teamwain-look v1 (\{.*\}) -->$/;
const SEP = ' · ';

const words = (value, max, at) => {
  const text = typeof value === 'string' ? clean(value, max) : '';
  if (!text) throw new Error(`plan.look.${at}: a short text expected`);
  return text;
};
const listOf = (value, most, max, at) => {
  if (!Array.isArray(value ?? []) || (value ?? []).length > most) throw new Error(`plan.look.${at}: a list of at most ${most} expected`);
  return (value ?? []).map((x) => words(x, max, at));
};

/** The look checked and made harmless, always with its keys in this order (the print of the question counts them). Throws a sentence for the AI. */
export function readLook(look) {
  if (!look || typeof look !== 'object' || Array.isArray(look)) throw new Error('plan.look: an object expected');
  const colours = Object.fromEntries(COLOURS.map((k) => [k, typeof look[k] === 'string' ? look[k].toLowerCase() : '']));
  const bad = COLOURS.filter((k) => !HEX.test(colours[k]));
  if (bad.length) throw new Error(`plan.look: ${bad.join(', ')} must be a colour like #2f6b3a`);
  const { primary, onPrimary, background } = colours;
  if (contrastRatio(onPrimary, primary) < LOOK.textContrast) throw new Error(`plan.look: onPrimary on primary needs a contrast of at least ${LOOK.textContrast}:1`);
  if (contrastRatio(LOOK.text, background) < LOOK.textContrast) throw new Error(`plan.look: background must be light, the text ${LOOK.text} is on it`);
  if (contrastRatio(primary, background) < LOOK.areaContrast) throw new Error(`plan.look: primary must be seen on background (at least ${LOOK.areaContrast}:1)`);
  if (!Object.hasOwn(LOOK.styles, look.style)) throw new Error(`plan.look.style: one of ${Object.keys(LOOK.styles).join(', ')}`);
  if (!LOOK.layouts.includes(look.layout)) throw new Error(`plan.look.layout: one of ${LOOK.layouts.join(', ')}`);
  if (look.given !== undefined && typeof look.given !== 'boolean') throw new Error('plan.look.given: true or false');
  return {
    ...colours, style: look.style, layout: look.layout, title: words(look.title, LOOK.title, 'title'),
    menu: listOf(look.menu, LOOK.menu, LOOK.label, 'menu'), rows: listOf(look.rows, LOOK.rows, LOOK.row, 'rows'),
    button: words(look.button, LOOK.button, 'button'), why: words(look.why, LOOK.why, 'why'),
    ...(look.given ? { given: true } : {}), // the person's own design: the picture only informs, the task takes no colour from it
  };
}

const T = (key, lang, vars) => t(`connections.plan.look.${key}`, vars, lang);
/** Is this the label of the line a person reads, in any language? */
export const isLookLabel = (name) => LANGUAGES.some((lang) => T('label', lang) === name);
/** The two lines of the comment: one for people with every word and colour that is drawn or goes into a task, one for the machine (`<` and `>` cannot come out of `readLook`, so nothing ends the hidden comment early). */
export function lookLines(look, lang) {
  const quoted = (list, sep) => list.join(sep) || '-';
  const line = T('line', lang, {
    style: T(`style.${look.style}`, lang), layout: T(`layout.${look.layout}`, lang), primary: look.primary, onPrimary: look.onPrimary, background: look.background,
    title: look.title, menu: quoted(look.menu, ', '), rows: quoted(look.rows, '; '), button: look.button,
  });
  return [`**${T('label', lang)}:** ${[line, ...(look.given ? [T('given', lang)] : []), look.why].join(SEP)}`, `<!-- teamwain-look v1 ${JSON.stringify(look)} -->`];
}

const LINE = /^\*\*([^*]{1,60}):\*\* (.+?) *$/;
/** The look back from the lines of the comment, or null: not said once, not valid, or the line for people is not exactly the one of this look in some language (nobody confirms words they could not read). An ignored look leaves the plan as it is. */
export function parseLook(lines) {
  const machine = lines.map((l) => MACHINE.exec(l.trimEnd())?.[1]).filter((x) => x !== undefined);
  const seen = lines.map((l) => l.trimEnd()).filter((l) => isLookLabel(LINE.exec(l)?.[1]));
  if (machine.length !== 1 || seen.length !== 1) return null;
  try { const look = readLook(JSON.parse(machine[0])); return LANGUAGES.some((lang) => lookLines(look, lang)[0] === seen[0]) ? look : null; } catch { return null; }
}

/** The approved look as a decision for the task that builds the screen. */
export function lookContext(look, lang) {
  const { font, radius } = LOOK.styles[look.style];
  const colours = look.given ? [] : [
    `- ${T('task', lang, { primary: look.primary, onPrimary: look.onPrimary, background: look.background, font, radius, why: look.why })}`,
  ];
  return [
    ...colours,
    `- ${T('screen', lang, { layout: T(`layout.${look.layout}`, lang), title: look.title, menu: look.menu.join(SEP) || '-', button: look.button })}`,
  ];
}
