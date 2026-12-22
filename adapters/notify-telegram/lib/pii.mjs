// Ported from <upstream> scripts/release/lib/telegramRedact.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the REDACT-CORE block is verbatim.
// Personal-data filter for text leaving through Telegram (e-mail, phone, IP, Firebase uid, labelled PII fields). Pure, idempotent, never throws.
// Differences from upstream: none in the block; `redactMessage` (below) adds the shared credential redaction in front of it.
import { createHash } from 'node:crypto';
import { redactSecrets } from '#core/adapters/redact.mjs';

// REDACT-CORE:START
/** Jména polí, jejichž hodnota je osobní údaj (porovnává se bez diakritiky, velikost písmen nehraje roli). */
export const PII_FIELD_LABELS = [
    'email', 'e-mail', 'mail', 'phone', 'telefon', 'tel', 'mobil',
    'name', 'jmeno', 'prijmeni', 'author', 'authorname', 'autor',
    'from', 'od', 'ip', 'ipaddress', 'adresa', 'address',
    'message', 'zprava', 'commenttext', 'originaltext', 'entranslation', 'text komentare',
    'checkin', 'check-in', 'poznamka', 'note',
];
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// Telefon: mezinárodní tvar s „+“ nebo „00“, nebo české 3×3 číslice po mezerách / pomlčkách.
const PHONE_RE = /(?<![\w.])(?:\+|00)\d[\d\s().-]{7,17}\d(?![\w])|(?<![\w.-])\d{3}[ .-]\d{3}[ .-]\d{3}(?![\w-])/g;
const IPV4_RE = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\d)/g;
const IPV6_RE = /(?<![\w:])(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}(?![\w:])|(?<![\w:])(?:[0-9a-f]{1,4}:){0,6}:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5}(?![\w:])/gi;
// Firebase Auth uid = 28 znaků [A-Za-z0-9] (auto-ID dokumentů má 20 — to je pseudonymní odkaz a smí ven).
const UID_RE = /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9]{28}(?![A-Za-z0-9_-]))(?=[A-Za-z0-9]*[0-9])(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{28}/g;
const stripDiacritics = (s) => s.normalize('NFD').replace(/\p{M}/gu, '');
/** Zkrácený hash uid do zprávy (8 hex znaků sha256). */
export function shortUidHash(uid) {
    return `uid_${createHash('sha256').update(uid).digest('hex').slice(0, 8)}`;
}
/** Hodnota, která už je pseudonym / zakrytá (nic dalšího se s ní neděje). */
const PSEUDONYM_VALUE_RE = /^(?:uid_[0-9a-f]{8}|\[skryto\]|\[e-mail\]|\[telefon\]|\[ip\])(?:[\s,;]+(?:uid_[0-9a-f]{8}|\[skryto\]|\[e-mail\]|\[telefon\]|\[ip\]|×\d+))*$/;
/** Hodnota pole `Jméno pole: hodnota` na řádku (značky, odrážky a Markdown hvězdičky před ním nevadí); jinak `null`. */
function piiFieldOf(line) {
    const plain = line.replace(/<[^>]*>/g, '').replace(/[*_`]/g, '');
    const m = /^[^\p{L}\p{N}]*([\p{L}][\p{L}\p{N} -]{0,24}?)\s*[:=]\s*(\S.*)$/u.exec(plain);
    if (!m)
        return null;
    const label = stripDiacritics(m[1].trim()).toLowerCase();
    const value = m[2].trim();
    return PII_FIELD_LABELS.includes(label) && !PSEUDONYM_VALUE_RE.test(value) ? { label: m[1].trim(), value } : null;
}
const maskLabelLine = (line) => {
    const f = piiFieldOf(line);
    return f ? `${f.label}: [skryto]` : line;
};
/**
 * Jediný vstup do Telegramu: vrací text bez osobních údajů. Čistá, idempotentní (`f(f(x)) === f(x)`),
 * nikdy nehází; neřetězcový vstup převede na řetězec. Pořadí: nejdřív e-mail / uid / telefon / IP
 * (uid zůstane dohledatelný jako hash), pak zakrytí řádků s polem z `PII_FIELD_LABELS`.
 */
export function redactForTelegram(text) {
    return String(text ?? '')
        .replace(EMAIL_RE, '[e-mail]')
        .replace(UID_RE, (m) => shortUidHash(m))
        .replace(PHONE_RE, '[telefon]')
        .replace(IPV6_RE, '[ip]')
        .replace(IPV4_RE, '[ip]')
        .split('\n').map(maskLabelLine).join('\n');
}
/** Co v textu zbylo z osobních údajů (prázdné pole = čisté). Používá strážný test; stejná pravidla jako filtr. */
export function findTelegramPii(text) {
    const t = String(text ?? '');
    const found = [];
    if (new RegExp(EMAIL_RE.source).test(t))
        found.push('email');
    if (new RegExp(PHONE_RE.source).test(t))
        found.push('phone');
    if (new RegExp(UID_RE.source).test(t))
        found.push('uid');
    if (new RegExp(IPV4_RE.source).test(t) || new RegExp(IPV6_RE.source, 'i').test(t))
        found.push('ip');
    for (const line of t.split('\n')) {
        const f = piiFieldOf(line);
        if (f && f.value !== '[skryto]')
            found.push(`field:${f.label}`);
    }
    return found;
}
// REDACT-CORE:END

/** Everything that leaves the process: credentials first (so a token is never mistaken for a phone number), then personal data. */
export const redactMessage = (text) => redactForTelegram(redactSecrets(text));
