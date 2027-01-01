// scripts/wizard/file-page.mjs — builds soubor.html (T73e, #842): the page that reads a file of the person, as ONE file with nothing to load.
// It runs in a frame without an origin (`sandbox="allow-scripts"`), where modules and fonts of the site cannot be fetched, so the reader (core/intake),
// the script, the look, the fonts and the texts are written into it. Its policy allows no connection and only this one script and style, by their hashes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { typeset } from '../../core/i18n/typography.mjs';
import { TEXTS } from '../../core/intake/xlsx/texts.mjs';
import langs from '../../wizard/js/langs.js';
import frame from '../../wizard/js/soubor-ram.js';

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
/** The source, and the name of the finished page in English; every other language has a page of its own (T89g, #1077), so a person never downloads the texts of all of them. */
export const FILE_PAGE = 'soubor.html';
/** The finished pages: name -> language. The wizard opens them by the same `pageOf`. */
export const FILE_PAGES = Object.freeze(Object.fromEntries(langs.LANGS.map((l) => [frame.pageOf(l), l])));
/** The scripts of the page in the order they need each other; they are written into it and not published on their own. */
export const FILE_SCRIPTS = Object.freeze(['js/soubor-prvni.js', 'js/soubor-davka.js', 'js/soubor.js']);
/** pdf.js of Mozilla (T100e, #1120): too large to be written into every page. The wizard hands its text over and the policy of the page lets exactly these two files run, nothing changed in them. */
export const PDF_SCRIPTS = Object.freeze(frame.PDF);
/** Only the texts of this page travel with it, in its one language. */
export const TEXT_PREFIX = 'file.';
/** What the page uses of the reader: module -> names. */
const READER = {
  'core/intake/batch/read.mjs': ['readFile'],
  'core/intake/batch/describe.mjs': ['prepareBatch', 'describeBatch', 'KINDS'],
  'core/intake/batch/limits.mjs': ['BATCH'],
  'core/intake/xlsx/limits.mjs': ['LIMITS'],
  'core/intake/xlsx/texts.mjs': ['say'],
  'core/intake/xlsx/cells.mjs': ['knownHeader'],
  'core/intake/xlsx/raw.mjs': ['rawOf'],
  'core/intake/sensitive.mjs': ['sensitiveTopics'],
  'core/redact/index.mjs': ['redactSecrets'],
};

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
/** Texts that leave the wizard: a message or an example that goes to an AI, the idea in the project, the sentences a person agrees to (the record of the consent in the project has them word for word). They stay as they are written, without the spaces that only hold a line of the page together. */
const SENT = /^(?:ai\.claude\.(?:message|when\.\w+)|build\.advisor\.(?:message|webMessage)|build\.example\.\w+\.(?:description|firstWin)|notoken\.claude\.text|file\.text\.\w+|file\.consent\.(?:description|public)|handover\.(?:title(?:\.wish)?|said|data(?:\.note)?|later|consent))$/;
/** The texts of the wizard in one language as they are published: with the marks nobody types into the files (T101f, #1161). */
export const catalogOf = (lang) => Object.fromEntries(Object.entries(JSON.parse(read(`locales/${lang}/wizard.json`))).map(([key, text]) => [key, SENT.test(key) ? text : typeset(text, lang)]));
const names = (list) => list.split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.split(/\s+as\s+/));

/**
 * ES modules -> one classic script that evaluates to an object with the names of `entries`. Knows the forms core/intake uses (named imports and exports on
 * one line, relative paths) and refuses anything else, so a new form fails the stage and never the page of a person.
 */
export function linkModules(entries, readFile = read) {
  const order = [], state = new Map();
  const visit = (file) => {
    if (state.get(file) === 'open') throw new Error(`${file}: modules import each other in a circle`);
    if (state.has(file)) return state.get(file);
    state.set(file, 'open');
    const out = [];
    const from = (spec) => {
      if (!/^\.{1,2}\//.test(spec)) throw new Error(`${file}: only relative modules can be used in a browser, got ${spec}`);
      return visit(relative(ROOT, resolve(ROOT, dirname(file), spec)).split('\\').join('/'));
    };
    const body = readFile(file)
      .replace(/^import \{([^}]*)\} from '([^']+)';/gm, (_, list, spec) => `const { ${names(list).map(([a, b = a]) => `${a}: ${b}`).join(', ')} } = ${from(spec)};`)
      .replace(/^export \{([^}]*)\} from '([^']+)';/gm, (_, list, spec) => { const id = from(spec); for (const [a, b = a] of names(list)) out.push(`${b}: ${id}.${a}`); return ''; })
      .replace(/^export ((?:async )?function\*?|const|class) ([\w$]+)/gm, (_, kind, name) => { out.push(name); return `${kind} ${name}`; });
    const odd = /^\s*(?:import|export)\b.*$/m.exec(body);
    if (odd) throw new Error(`${file}: this form of import / export is not supported: ${odd[0].trim().slice(0, 80)}`);
    const id = `m${order.length}`;
    order.push(`const ${id} = (() => {\n${body}\nreturn { ${out.join(', ')} };\n})();`);
    state.set(file, id);
    return id;
  };
  const wanted = Object.entries(entries).flatMap(([file, list]) => { const id = visit(file); return list.map((n) => `${n}: ${id}.${n}`); });
  return `(() => {\n'use strict';\n${order.join('\n')}\nreturn { ${wanted.join(', ')} };\n})()`;
}

/** T100e (#1120): the words of sensitive topics as one module. The wizard loads it only when the idea changes after its files were approved (first-file.js, loadTopics): do the sentences the person agreed to still hold? */
export const TOPICS = 'vendor/topics.mjs';
export const topicsModule = () => `export const { sensitiveTopics } = ${linkModules({ 'core/intake/sensitive.mjs': ['sensitiveTopics'] })};\n`;

/** The repository files of the reader that end up in the page: the modules of READER and everything they import. */
export function readerFiles() {
  const seen = [];
  linkModules(READER, (file) => { seen.push(file); return read(file); });
  return seen;
}

/** The font of the big sentence of the wizard (app.css): this page has no such sentence and may not load anything. */
const BRAND_FONT = /^@font-face \{ font-family: Grenze;.*\n/gm;
const inlineFonts = (css) => css.replace(/url\((fonts\/[a-z0-9-]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${readFileSync(join(ROOT, 'brand', f)).toString('base64')})`);

const READER_TEXTS = 'core/intake/texts/index.mjs';
/** The list of the texts of the reader with only `lang` in it (nothing for cs, en and de, their texts are in the reader itself). */
function readerTexts(lang) {
  const own = read(READER_TEXTS).includes(`from './${lang}.mjs'`);
  return own ? `import { texts } from './${lang}.mjs';\nexport const MORE = { '${lang}': texts };\n` : 'export const MORE = {};\n';
}

function pageScript(lang) {
  if (!Object.hasOwn(TEXTS, lang)) throw new Error(`core/intake has no texts in ${lang}`); // never a consent in another language than the rest of the page
  const texts = { [lang]: Object.fromEntries(Object.entries(catalogOf(lang)).filter(([k]) => k.startsWith(TEXT_PREFIX))) };
  const reader = linkModules(READER, (rel) => (rel === READER_TEXTS ? readerTexts(lang) : read(rel)));
  return `${FILE_SCRIPTS.map((f) => read(`wizard/${f}`)).join('\n')}\nWizardFile.start(window, ${reader}, ${JSON.stringify(texts).replaceAll('<', '\\u003c')});\n`;
}

const hash = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/** The finished page in one language. The same sources give the same text, so the policy in `_headers` (fileCsp) is the one of the published page. */
export function filePage(lang = 'en') {
  const style = inlineFonts(`${['brand/theme.css', 'brand/components.css'].map(read).join('\n')}\n${read('wizard/app.css').replace(BRAND_FONT, '')}`);
  const script = pageScript(lang);
  if (/<\/style/i.test(style) || /<\/?script/i.test(script)) throw new Error(`${FILE_PAGE}: a text would close its own element`);
  const put = { SCRIPT_HASH: [script, ...PDF_SCRIPTS.map((f) => read(`wizard/${f}`))].map(hash).join(' '), STYLE_HASH: hash(style), SCRIPT: script, STYLE: style };
  return read(`wizard/${FILE_PAGE}`).replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => put[k]);
}

/** The policy of the finished page, as in its `<meta>`. */
export function fileCsp(lang = 'en') {
  return /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(filePage(lang))[1];
}
