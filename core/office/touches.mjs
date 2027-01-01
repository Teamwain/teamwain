// core/office/touches.mjs — CH29: the files the conversion of an app for the colleagues changes (step 2 of core/setup/office-idea.mjs), one by one: `teamwain office files --touches` prints them as the ready line `touches:`, so no AI has to remember them. PURE.
import { APP_IDEA_MARK } from '#core/setup/office-idea.mjs';
import { starterInternalFiles } from '#core/template/starter-web.mjs';
import { forbiddenTouches } from '#core/risk/risk.mjs';

/** Of the files that are there: the code, the screens, the tests, and what built the app so far (with the settings of its personal address, CH43: they go away). */
const OLD = /^(?:src|public|tests?)\/|^(?:index\.html|package(?:-lock)?\.json|(?:tsconfig|vite\.config|vitest\.config)[\w.-]*|scripts\/check-starter\.mjs|wrangler\.jsonc)$/;
/** New files beside the base: screens in public/ and tests outside src/. A step may leave one out, it may not add one. */
const NEW = ['public/app.js', 'public/style.css', 'public/texts.js', 'public/import.js', 'tests/app.test.mjs', 'tests/import.test.mjs'];
const TEST = /^src\/(?:.*\/)?([\w-]+)\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** @param {string[]} repoFiles files of the default branch @returns {string[]} */
export function conversionFiles(repoFiles, protectedPaths = []) {
  const moved = repoFiles.map((f) => TEST.exec(f)?.[1]).filter(Boolean).map((n) => `tests/${n}.test.mjs`);
  const all = [...repoFiles.filter((f) => OLD.test(f)), ...starterInternalFiles({ appName: 'app', lang: 'en' }).keys(), ...NEW, ...moved];
  return [...new Set(all)].filter((p) => !/[,*?[\]{}\s]/.test(p) && forbiddenTouches([p], protectedPaths).length === 0);
}
/** Is this step the conversion? Its idea is the one the office made (its mark, the start of the text), the step runs the command, and its header already names something in src/: words alone never widen a step to the whole app. */
export const isConversion = (body, idea, paths) => String(idea?.body ?? '').startsWith(APP_IDEA_MARK) && /office files\b/.test(String(body)) && paths.some((p) => /^\+?src(?:\/|$)/.test(p));
