// core/direct-run.mjs — T24a (#565), T88g (#835): "was this file started directly?" for the CLI (`npx` starts it through a link) and the release scripts (links of an `&&` chain):
// a wrong "no" would do nothing and still exit 0. Both sides are compared as REAL paths: a symlink, a space or a diacritic in the path must not change the answer.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** @param {string} metaUrl `import.meta.url` of the caller */
export function isDirectRun(metaUrl, started = process.argv[1]) {
  if (!started) return false;
  let real;
  try { real = realpathSync(started); } catch { return false; } // `node -e … word`: argv[1] is no file, so nothing was started from it
  return real === realpathSync(fileURLToPath(metaUrl));
}
