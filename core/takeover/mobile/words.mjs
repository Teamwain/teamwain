// core/takeover/mobile/words.mjs: what may leave the takeover of a recipe, and where a value of a secret is written in it (T95f1, #923). PURE.
// A recipe is a stranger's text. Out go names (of workflows, groups, variables), paths, line numbers and words from fixed tables; the value of a variable never.
import { redactSecrets } from '#core/redact/index.mjs';
import { scanText } from '#core/security/secrets.mjs';

const MAX_NAME = 120;
/** `MyCompany-Production-iOS17`: every part between dashes is made of words. In a random text the kind of a letter changes after one or two of them. */
const readable = (v) => v.split(/[-_]+/).filter(Boolean).every((part) => {
  const words = part.match(/i(?:OS|Phone|Pad)(?![a-z])\d{0,3}|[vV]\d+|[A-Z]?[a-z]+|[A-Z]+|\d+|[+=]/g);
  return words.length === 1 ? part.length <= 20 : !/[+=]/.test(part) && part.length / words.length >= (part.length > 14 ? 4 : 3);
});
const looksRandom = (v) => /^[\w+-]{24,}={0,2}$/.test(v) && /\d/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v) && !readable(v);
/** A name exactly as it is written, or null when it is too long, holds control characters or looks like a secret. Never a shortened one: a check on GitHub is found by the exact name. */
export function safeName(v) {
  if (typeof v !== 'string' || v.trim() === '' || v.length > MAX_NAME || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(v)) return null;
  return redactSecrets(v) === v && !v.split(/[\s=:/,;()*?!|<>{}"'[\]]+/).some(looksRandom) ? v : null;
}
/** A name of a variable or of a group of them. */
export const safeId = (v) => (typeof v === 'string' && /^[\w.-]{1,80}$/.test(v) ? safeName(v) : null);
export const namesOf = (list) => [...new Set((Array.isArray(list) ? list : []).map(safeId).filter(Boolean))];

/** Words of a name under which a secret is kept (the name is first brought to `STORE_PASS`). */
const SECRET = /TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|AUTHORIZATION|WEBHOOK|KEYSTORE|(?:API|PRIVATE|ACCESS|ENCRYPTION|SIGNING|AUTH)_?KEY|JSON_KEY_DATA|KEY_CONTENT|(?:^|_|STORE|KEY)PASS(?:_|$)|(?:^|_)PWD(?:_|$)|_KEY(?:_(?:PROD|PRODUCTION|DEV|STAGING|TEST|RELEASE|DEBUG|LIVE|ANDROID|IOS|B64|BASE64))?$/;
/** … but the name says it is only the path, the id or a property of one. */
const ABOUT = /(?:^MAX_.*|(?:^|_)(?:PATH|FILE|FILENAME|FILEPATH|IDS?|ALIAS|NAME|DIR|DIRECTORY|FOLDER|LOCATION|TYPE|URL|URI|HOST|SOURCE|PROVIDER|EXPIRY|EXPIRES|EXPIRATION|TTL|DURATION|TIMEOUT|LENGTH|COUNT|ISSUER|FORMAT|ALGORITHM|PROPERTIES|GROUP|REF|REFERENCE|VERSION|ENABLED|REQUIRED|STDIN))$/;
/** Words that only sound like a secret; the rest of the name still counts (`SECRETS_MANAGER_TOKEN`). */
const SOUNDS = /(?:^|_)(?:(?:CACHE|PUBLIC|PARTITION|SORT|PRIMARY|FOREIGN)_KEY(?=_|$)|TOKENIZ(?:ER|ERS|ATION)(?=_|$)|PASS_THROUGH|SECRETS?_MANAGER)/g;
const snake = (name) => name.replace(/([a-z\d])([A-Z])/g, '$1_$2').replaceAll('-', '_').toUpperCase();
function isSecretName(name) {
  const n = snake(name).replace(SOUNDS, '');
  return SECRET.test(n) && (!ABOUT.test(n) || /WEBHOOK_UR[LI]$/.test(n));
}

/** What the tools build into the app on purpose, so everybody can read it: not a secret by its name. A key that is really secret is found by the scan of values. */
const IN_APP = /^(?:EXPO_PUBLIC|NEXT_PUBLIC|VITE|REACT_APP)_/;
/** `your_api_key_here`: stands for a value that is not there. */
const STAND_IN = /^(?:(?:(?:insert|enter|paste|put|add|replace[_-]with)[_-])?your(?:[_-][a-z]{1,20}){1,8}|(?:change|replace)[_-]me|placeholder|x{4,})$/i;

const VALUE = String.raw`"(?:[^"\\]|\\.){0,1000}"|'[^']{0,1000}'|[^\s,;)}]{1,1000}`;
/** `name: value`, `NAME=value`, `"name": "value"`, `name("value")`. The value is only looked at, not passed: another pair may start in it (`script: TOKEN=… run`, `match(password: …)`). */
const PAIR = new RegExp(String.raw`(?<![\w$])["']?([A-Za-z_]\w{0,79})["']?(?:\s{0,5}(?:=>|\|\|=|[:=])\s{0,20}|\(\s{0,5}(?=["']))(?=(${VALUE}))`, 'g');
/** `--password value`, `-storepass value`, `--api-key=value`. */
const SWITCH = new RegExp(String.raw`(?<![\w-])--?([A-Za-z][\w-]{0,60})(?:\s{1,5}|=)(?!-)(?=(${VALUE}))`, 'g');
/** `Authorization: Bearer value`; the word before the value is not the value. */
const HEADER = /(?<![\w$])(authorization)["']?\s{0,5}(?:=>|[:=])\s{0,5}(["']?)(?:(?:bearer|basic|token)\s{1,5})?(?=((?:#\{[^}\n]{0,200}\}|[^\s"',;]){1,1000}))/gi;
/** Ruby: `ENV["NAME"] = value`, `ENV["NAME"] ||= value`, `ENV["NAME"] || value`, `ENV.fetch("NAME", value)`. */
const ENVS = new RegExp(String.raw`\bENV(?:\[\s{0,5}["'](\w{1,80})["']\s{0,5}\]\s{0,5}(?:\|\|=?|=(?![=~]))|\.fetch\(\s{0,5}["'](\w{1,80})["']\s{0,5},)\s{0,20}(?=(${VALUE}))`, 'g');

/** `https://user:value@host` and `curl -u user:value`. */
const IN_URL = /:\/\/[^\s:@/"']{0,100}:([^\s@/"']{1,200})@/g;
const CURL_USER = /\s(?:-[fsSLvkigGNnlaj#\d]{0,10}u\s{0,5}|--user[\s=]\s{0,5})["']?[^\s:"']{1,100}:([^\s"']{1,200})/g;
/** `Missing token: please set`: a word in the middle of a sentence, not a key. */
const isProse = (before, pair, raw) => /^\w/.test(pair) && /[A-Za-z]\s+$/.test(before.slice(-40)) && /:\s+$/.test(pair) && /^[A-Za-z]+[.!?]?["']?$/.test(raw);

/** The value is elsewhere: a variable, a command, an alias, an encrypted text of the service, a variable of Ruby, a reference to a file. */
const ELSEWHERE = /^(?:$|[$*`<|>({[#&]|%[({]|Encrypted\(|ENV\b|@?(?:env|file):|(?:true|false|null|nil|~)$)/i;
/** The same for a text in quotes, where a bracket or a `$` may also be a letter of a password. */
const QUOTED = /^(?:Encrypted\(.*|ENV\b.*|@?(?:env|file):.*|true|false|null|nil|~|\*+|<[^<>]*>|`.*`|%[({].*|\{\{.*\}\}|(?:\$\w+|\$\{[^}]*\}|[\s/:._-])*)$/i;
const VARIABLE = /#\{|\$\(|\$\{\w|\$[A-Z][A-Z\d_]{2,}/;
const FILE = /^[\w.~/ @-]{0,200}\.(?:jks|keystore|json|p8|p12|pem|cer|key|properties|plist|mobileprovision|ya?ml|xml|txt|env|rb|sh)$/i;
const FOLDER = /^(?:\.{1,2}|~)?\/[\w./ @-]{0,200}$/;
const isPath = (v) => FILE.test(v) || (FOLDER.test(v) && !v.split('/').some((x) => x.length > 20 && /\d/.test(x) && /[a-z]/.test(x) && /[A-Z]/.test(x)));
const unquote = (v) => v.replace(/^(["'])(.*)\1$/, '$2').trim();
const MAX_LINE = 5000;

function literalSecret(name, raw, code) {
  const value = unquote(raw);
  const quoted = /^(["']).*\1$/.test(raw);
  if (value.length < 4 || isPath(value) || STAND_IN.test(value) || IN_APP.test(name)) return false;
  if (quoted ? QUOTED.test(value) || VARIABLE.test(value) : ELSEWHERE.test(value)) return false;
  if (code && !/^["']/.test(raw)) return false; // in Ruby a value without quotes is a name of something, not the value
  if (/KEYSTORE$/.test(snake(name)) && /^[\w.-]{1,60}$/.test(value)) return looksRandom(value); // a name the keystore has in the service; its content is long
  return isSecretName(name) || looksRandom(value);
}

/** The first line below `at` that belongs to the value of the key on it: `KEY:` or `KEY: |` with the value deeper; -1 = none. */
function valueBelow(lines, at) {
  const head = /^(\s*(?:-\s+)?)["']?([A-Za-z_]\w{0,79})["']?\s{0,5}:\s{0,20}(?:&[\w.-]{1,80}\s{0,5})?([|>][-+1-9]{0,2})?\s{0,20}(?:\s#.*)?$/.exec(lines[at].slice(0, MAX_LINE));
  if (!head || !isSecretName(head[2])) return null;
  let i = at + 1;
  while (i < lines.length && i < at + 20 && (!lines[i].trim() || (!head[3] && /^\s*#/.test(lines[i])))) i += 1;
  const line = lines[i]?.slice(0, MAX_LINE) ?? '';
  if (line.length - line.trimStart().length <= head[1].length) return null;
  if (!head[3] && /^\s*(?:-\s|["']?[\w.-]+["']?\s*:(?:\s|$))/.test(line)) return null; // a mapping or a list, looked at line by line
  return { name: head[2], line: i + 1, raw: head[3] ? line.trim() : line.trim().replace(/\s#.*$/, '') };
}

/**
 * Lines of a recipe on which the value of a secret is written directly.
 * @param {string} text @param {{ code?: boolean }} [o] `code` = Ruby (Fastfile)
 * @returns {{ line: number, name: string | null }[]} `name` = the name of the variable; never the value
 */
export function writtenSecrets(text, { code = false } = {}) {
  const lines = text.split(/\r?\n/);
  const found = new Map(scanText(text).map((f) => [f.line, null]));
  const anchors = new Map();
  lines.forEach((l, i) => { const m = /&([\w.-]{1,80})\s{1,20}(\S.{0,4000})$/.exec(l.slice(0, MAX_LINE)); if (m) anchors.set(m[1], { value: m[2].replace(/\s#.*$/, ''), line: i + 1 }); });
  let curl = false; // the line belongs to a command `curl`, also one written over more lines
  lines.forEach((full, i) => {
    if (/^\s*(?:#|$)/.test(full)) return; // a note is prose; a real key in it is found by the scan above
    const l = full.slice(0, MAX_LINE);
    const look = (name, raw, at = i + 1) => { if (literalSecret(name, raw, code)) found.set(at, safeId(name)); };
    curl = /\bcurl\b/.test(l) || (curl && /\\\s*$/.test(lines[i - 1]));
    for (const [, value] of [...l.matchAll(IN_URL), ...(curl ? l.matchAll(CURL_USER) : [])]) if (literalSecret('password', `"${value}"`, code)) found.set(i + 1, null);
    for (const { 0: pair, 1: name, 2: raw, index } of l.matchAll(PAIR)) {
      if (/^authorization$/i.test(name) || isProse(l.slice(0, index), pair, raw)) continue; // HEADER
      const alias = /^\*([\w.-]+)$/.exec(raw);
      const anchored = /^&[\w.-]+$/.test(raw) ? anchors.get(raw.slice(1)) : alias ? anchors.get(alias[1]) : null;
      if (anchored) look(name, anchored.value, anchored.line); else look(name, raw);
    }
    for (const [, name, raw] of l.matchAll(SWITCH)) look(name.replaceAll('-', '_'), code && !/^["']/.test(raw) ? `"${raw.replace(/["']+$/, '')}"` : raw); // in Ruby a switch stands inside the text of a command
    for (const [, name, quote, raw] of l.matchAll(HEADER)) if (!code || quote || /["'][^"']*$/.test(l.slice(0, l.indexOf(raw)))) look(name, `"${raw}"`);
    for (const [, set, fetched, raw] of l.matchAll(ENVS)) look(set ?? fetched, raw);
    const below = code ? null : valueBelow(lines, i);
    if (below) look(below.name, below.raw, below.line);
  });
  return [...found].map(([line, name]) => ({ line, name })).sort((a, b) => a.line - b.line);
}
