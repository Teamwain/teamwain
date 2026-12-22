// The theme of the app: reads `design/tokens.json` from the project root (T19c1, issue #412). Every screen takes colours, radius, spacing and font from `theme`; a colour written into src/ui is a finding (the factory test checks it).
// Why an import and no copy: Metro bundles a JSON file without any configuration, and the project has ONE file that the web starter, the brief and this app share (a copy would be a second source). The checks live in ../core/theme.ts.
import tokensFile from '../../design/tokens.json';
import { buildTheme } from '../core/theme';

const built = buildTheme(tokensFile);
if (built.skipped.length > 0) console.warn(`design/tokens.json: not used (not a valid value): ${built.skipped.join(', ')}`);

export const theme = built.theme;
// The starter loads no font file, and iOS reports an error for a family it does not know: `Inter` (the default of the tokens) stays the system font until the app loads it.
const NOT_BUNDLED = ['Inter'];
/** Font of the text, or nothing (the system font): spread into a style as `...font`. */
export const font = theme.fontFamily && !NOT_BUNDLED.includes(theme.fontFamily) ? { fontFamily: theme.fontFamily } : {};
