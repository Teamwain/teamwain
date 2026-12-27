// core/design/brief.mjs — the design input of a project: `design/brief.md` + `design/tokens.json` (T19b, issue #398; umbrella #390).
// The factory does not invent a look. The owner answers "Do you have a design?" (link | screenshots | brand | reference | none); the answer becomes a brief (a template per language) and
// the tokens the starter reads. Text from a person is DATA: it is shortened, cleaned, escaped and shown inside a code span, never placed as markdown, never executed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LANGUAGE, isLanguage, t } from '#core/i18n/index.mjs';
import { stateOf } from '#core/init/fs-safe.mjs';
import { TOKENS_PATH, buildTokens, parseBrand, tokensText } from './tokens.mjs';

export const DESIGN_CHOICES = Object.freeze(['link', 'screenshots', 'brand', 'reference', 'none']);
export const DEFAULT_DESIGN = 'none';
export const BRIEF_PATH = 'design/brief.md';
export const DESIGN_LIMITS = Object.freeze({ detailMax: 300 });
const TEMPLATES_DIR = join(fileURLToPath(new URL('../../templates', import.meta.url)), 'design');
/** Choices that need the detail (the link, the brand line, the reference); `screenshots` takes an optional note, `none` takes nothing. */
const DETAIL_REQUIRED = Object.freeze(['link', 'brand', 'reference']);
const CONTROL = /[\p{Cc}​-‏‪-‮⁠-⁩﻿]/gu;
const hasControl = (s) => /[\p{Cc}​-‏‪-‮⁠-⁩﻿]/u.test(s);

/** https/http link without credentials, one token, within the limit; `null` when it is not one. */
export function safeUrl(text) {
  const v = String(text ?? '').trim();
  if (!v || v.length > DESIGN_LIMITS.detailMax || /\s/.test(v) || hasControl(v)) return null;
  try { const u = new URL(v); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && u.hostname.includes('.') ? u.href : null; } catch { return null; }
}

/**
 * Problem of the answer pair as a developer sentence (same kind as the other answers of `normalizeAnswers`), or `null`. Length and shape only: what a brand line holds is judged later, as warnings.
 * @param {string} choice one of DESIGN_CHOICES
 * @param {string|undefined} detail
 */
export function designDetailProblem(choice, detail) {
  const text = String(detail ?? '').trim();
  if (text.length > DESIGN_LIMITS.detailMax) return `designDetail is longer than ${DESIGN_LIMITS.detailMax} characters`;
  if (hasControl(text)) return 'designDetail contains control characters';
  if (choice === 'none' && text) return 'designDetail does not apply when design is none';
  if (DETAIL_REQUIRED.includes(choice) && !text) return `designDetail is needed when design is ${choice} (${choice === 'link' ? 'the link' : choice === 'brand' ? 'primary=#hex; font=Name' : 'the app and why you like it'})`;
  if (choice === 'link' && !safeUrl(text)) return 'designDetail must be one http(s) link without spaces or a password when design is link';
  return null;
}

/** Person's text -> one line of safe data: cleaned, shortened, `& < >` escaped, inside a code span whose fence is longer than any backtick run in it. */
export function dataSpan(text) {
  const one = String(text ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, DESIGN_LIMITS.detailMax);
  const esc = one.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fence = '`'.repeat(Math.max(0, ...(esc.match(/`+/g) ?? []).map((r) => r.length)) + 1);
  return `${fence}${esc.startsWith('`') || esc.endsWith('`') ? ` ${esc} ` : esc}${fence}`;
}

const T = (key, vars, lang) => t(`setup.design.${key}`, vars, lang);
const template = (lang) => readFileSync(join(TEMPLATES_DIR, `brief.${lang}.md`), 'utf8');

/** The tokens of an answer: only `brand` brings values; the other choices keep the defaults. @returns {{ tokens: object, warnings: {code: string, text: string}[], logo?: string }} */
function tokensFor(choice, detail, lang) {
  if (choice !== 'brand') return buildTokens({}, lang);
  const { values, ignored } = parseBrand(detail);
  const { logo, ...given } = values;
  const built = buildTokens(given, lang);
  if (ignored.length) built.warnings.push({ code: 'ignored', text: T('warn.ignored', { parts: ignored.map((p) => dataSpan(p)).join(', ') }, lang) });
  if (logo !== undefined) { const url = safeUrl(logo); if (url?.startsWith('https://')) built.logo = url; else built.warnings.push({ code: 'badLogo', text: T('warn.badLogo', {}, lang) }); }
  return built;
}

/**
 * The files of the design input for an answer: `design/brief.md` (the template of the language) and `design/tokens.json`.
 * @param {{ choice?: string, detail?: string, lang?: string }} o
 * @returns {{ files: Map<string, {data: string, mode: number}>, warnings: {code: string, text: string}[], choice: string }}
 */
export function designFiles({ choice = DEFAULT_DESIGN, detail = '', lang = DEFAULT_LANGUAGE } = {}) {
  if (!DESIGN_CHOICES.includes(choice)) throw new Error(`design choice must be one of ${DESIGN_CHOICES.join('|')}, got ${JSON.stringify(choice)}`);
  const L = isLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  const text = String(detail ?? '').trim();
  const { tokens, warnings, logo } = tokensFor(choice, text, L);
  const brandValue = choice === 'brand' ? [dataSpan(text), ...(logo ? [`logo: ${dataSpan(logo)}`] : [])].join(' ') : '';
  const source = choice === 'screenshots' ? (text ? T('source.screenshots', { value: dataSpan(text) }, L) : T('source.screenshotsNoNote', {}, L))
    : T(`source.${choice}`, { value: choice === 'brand' ? brandValue : dataSpan(choice === 'link' ? (safeUrl(text) ?? text) : text) }, L);
  const references = choice === 'reference' ? T('references.reference', { value: dataSpan(text) }, L) : T('references.none', {}, L);
  const notes = warnings.length ? `\n## ${T('heads', {}, L)}\n\n${warnings.map((w) => `- ${w.text}`).join('\n')}\n` : '';
  const brief = template(L).replace('__DESIGN_CHOICE__', () => choice).replace('__SOURCE__', () => source).replace('__REFERENCES__', () => references).replace('__WARNINGS__', () => notes);
  const left = brief.match(/__[A-Z][A-Z_]*__/);
  if (left) throw new Error(`design brief: unresolved placeholder ${left[0]}`);
  return { files: new Map([[BRIEF_PATH, { data: brief, mode: 0o644 }], [TOKENS_PATH, { data: tokensText(tokens), mode: 0o644 }]]), warnings, choice };
}

/**
 * What the bootstrap writes into the project at `root`. Never overwrites: a file that is already there is kept and named, so a second run changes nothing.
 * @returns {{ files: Map<string, {data: string, mode: number}>, kept: string[], warnings: {code: string, text: string}[], choice: string }}
 */
export function planDesignWrites({ root, choice, detail, lang }) {
  const made = designFiles({ choice, detail, lang });
  const files = new Map();
  const kept = [];
  for (const [rel, f] of made.files) { if (stateOf(root, rel) === 'missing') files.set(rel, f); else kept.push(rel); }
  return { files, kept, warnings: made.warnings, choice: made.choice };
}

/** Lines of the installation comment about the design (human, in the language of the project). @param {{ written: number, kept: string[], warnings: {text: string}[], choice: string } | undefined} d */
export function designLines(d, lang) {
  if (!d) return [];
  const out = ['', `### ${T('summary.header', {}, lang)}`, ''];
  if (d.written) out.push(T('summary.written', { count: d.written }, lang));
  if (d.kept?.length) out.push('', T('summary.kept', { files: d.kept.map((f) => `\`${f}\``).join(', ') }, lang));
  if (d.choice === 'none') out.push('', T('summary.none', {}, lang));
  for (const w of d.warnings ?? []) out.push('', `- ⚠️ ${T('summary.warn', { text: w.text }, lang)}`);
  return out;
}
