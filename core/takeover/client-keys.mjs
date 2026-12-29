// core/takeover/client-keys.mjs — T94b (#903): the Firebase key of an app (`AIza…`) is meant to be shipped with the app and may be in the repository when it is restricted
// to Firebase services (https://firebase.google.com/docs/projects/api-keys). Telling a person to replace it would break the installed apps. PURE; the value never leaves this module.
import { PATTERNS } from '#core/security/secrets.mjs';
import { baseOf } from './parts.mjs';

const TYPE = 'google-api';
/** Files Firebase generates for the app: every key of this type in them is the key of the app. */
const CLIENT_FILES = new Set(['google-services.json', 'GoogleService-Info.plist', 'firebase_options.dart']);
/** How far around the key the object of the web `firebaseConfig` may reach. */
const REACH = 1500;
/** The key is the value of `apiKey` (also after a fallback: `apiKey: env.KEY || "…"`). */
const API_KEY = /\bapiKey["']?\s*:[^\n,{}]*["'`]$/;
/** Names only the Firebase config has; `projectId` alone could be anything. */
const FIREBASE_FIELD = /\b(?:authDomain|messagingSenderId)["']?\s*:/;

/** Is the key at `start`..`end` the `apiKey` of a Firebase config object? */
function inFirebaseConfig(text, start, end) {
  const before = text.slice(Math.max(0, start - REACH), start);
  const open = before.lastIndexOf('{');
  const head = before.slice(open + 1);
  if (open < 0 || head.includes('}') || !API_KEY.test(head.slice(-200))) return false;
  const after = text.slice(end, end + REACH);
  const close = after.indexOf('}');
  return FIREBASE_FIELD.test(head) || FIREBASE_FIELD.test(close < 0 ? after : after.slice(0, close));
}

/**
 * Which findings of `scanText` are the client key of a Firebase app? A line that also holds another key of the same type is not one.
 * @param {string} file @param {string} text @returns {(finding: { line: number, type: string }) => boolean}
 */
export function firebaseClientKeys(file, text) {
  if (CLIENT_FILES.has(baseOf(file))) return ({ type }) => type === TYPE;
  const client = new Set();
  const other = new Set();
  let line = 1;
  let next = text.indexOf('\n');
  for (const { re } of PATTERNS.filter((p) => p.type === TYPE)) {
    for (const m of text.matchAll(re)) {
      while (next >= 0 && next < m.index) { line += 1; next = text.indexOf('\n', next + 1); }
      (inFirebaseConfig(text, m.index, m.index + m[0].length) ? client : other).add(line);
    }
  }
  return (finding) => finding.type === TYPE && client.has(finding.line) && !other.has(finding.line);
}
