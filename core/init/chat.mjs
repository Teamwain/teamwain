// core/init/chat.mjs — `teamwain init --chat`: the files of the provider-independent Chat layer (T3b, issue #176) rendered into `.teamwain/chat/`.
// Pure apart from reading the two source directories: `templates/chat/*.md` (rendered with the usual `{{name}}` context) and the playbooks `docs/chat/*.md`
// (copied as they are: they are generic text, no placeholders; the language folder `docs/chat/<lang>/` wins, T7r). Documentation and instructions only - no behaviour of the factory.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { render } from '#core/templates/render.mjs';
import { TEMPLATES_DIR, TEAMWAIN_ROOT, localizedFiles, tokenContext } from './plan.mjs';
import { LEGACY_LANGUAGE } from '#core/i18n/index.mjs';

export const CHAT_DIR = '.teamwain/chat';
export const CHAT_TEMPLATES = ['project-instructions.md']; // rendered from templates/<lang>/chat/ (fallback cs)
export const CHAT_PLAYBOOKS = ['zadani.md', 'recenze.md', 'hlidka.md']; // copied from docs/chat/
export const LANGUAGE_PLACEHOLDER = '__CHAT_LANGUAGE__';
export const DEFAULT_CHAT_LANGUAGE = 'English';
const LANGUAGE_RE = /^[\p{L}][\p{L} -]{0,29}$/u; // a language name goes into a text, never into a command

/** A language name for the instructions (letters, spaces, hyphen; max 30), or an error text. */
export const chatLanguageProblem = (language) => (typeof language === 'string' && LANGUAGE_RE.test(language) ? null : `--chat-language must be a language name (letters, spaces, hyphen; max 30 characters), got ${JSON.stringify(language)}`);

/**
 * @param {object} context render context (`buildContext(...).context`; `repo`, `owner`, `defaultBranch`, `teamwainBin` are used)
 * @param {{ language?: string, lang?: string, templatesDir?: string, docsDir?: string }} [o] `language` = name of the language of the instructions (`English`); `lang` = project language code (`pickLanguage`; default `cs` = today's behaviour)
 * @returns {{ files: { path: string, text: string, mode: number }[], errors: string[] }}
 */
export function renderChat(context, { language = DEFAULT_CHAT_LANGUAGE, lang = LEGACY_LANGUAGE, templatesDir = TEMPLATES_DIR, docsDir = join(TEAMWAIN_ROOT, 'docs', 'chat') } = {}) {
  const files = [];
  const errors = [];
  const bad = chatLanguageProblem(language);
  if (bad) return { files, errors: [bad] };
  const read = (dir, name, produce) => {
    try { files.push({ path: `${CHAT_DIR}/${name}`, text: produce(readFileSync(join(dir, name), 'utf8')), mode: 0o644 }); } catch (e) { errors.push(`chat/${name}: ${e.message}`); }
  };
  const chatFiles = localizedFiles(templatesDir, 'chat', lang);
  for (const name of CHAT_TEMPLATES) read(chatFiles.has(name) ? dirname(chatFiles.get(name)) : join(templatesDir, 'chat'), name, (text) => render(text.split(LANGUAGE_PLACEHOLDER).join(language), { ...context, tokens: tokenContext(lang) }, `chat/${name}`));
  // T7r: the playbooks follow the project language: `docs/chat/<lang>/<file>` (translation, stamped), else the cs files `docs/chat/<file>` (they are the source and the fallback)
  for (const name of CHAT_PLAYBOOKS) read(existsSync(join(docsDir, lang, name)) ? join(docsDir, lang) : docsDir, name, (text) => text);
  return { files, errors };
}
