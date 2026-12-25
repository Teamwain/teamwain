// Ported from <upstream> scripts/release/lib/notify.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - constants (one source).
export const TELEGRAM_API = 'https://api.telegram.org';
export const TELEGRAM_ATTEMPTS = 3;
// Three attempts = two gaps (5 and 15 s). Each attempt is capped by TELEGRAM_TIMEOUT_MS so retries cannot overrun the caller's job timeout.
export const TELEGRAM_RETRY_DELAYS_MS = [5000, 15000];
export const TELEGRAM_TIMEOUT_MS = 20000;
// TG-NEODESLANO-1 (#1537): a message with buttons (an approval request) gets a longer window - 5 attempts, gaps 5 / 15 / 45 / 90 s,
// and a budget: no further attempt starts if the gap plus the timeout would overrun it.
export const TELEGRAM_BUTTON_ATTEMPTS = 5;
export const TELEGRAM_BUTTON_RETRY_DELAYS_MS = [5000, 15000, 45000, 90000];
export const TELEGRAM_BUTTON_BUDGET_MS = 210000;
export const TELEGRAM_TEXT_MAX = 4000;
/** Quiet modes: 'always' = a ✅ message without an action is never sent from CI (TG-MENE-1, upstream default); 'night' = only inside quietHours; 'never' = no dropping. */
export const QUIET_MODES = ['always', 'night', 'never'];
export const DEFAULT_QUIET_MODE = 'always';
export const DEFAULT_TOKEN_ENV = 'TELEGRAM_BOT_TOKEN';
export const DEFAULT_CHAT_ID_ENV = 'TELEGRAM_CHAT_ID';
/** T2l4: the user whose commands the bot accepts (the `from.id` of a private chat); the NAME of the variable is an option, the id itself never appears in the config. */
export const DEFAULT_ALLOWED_USER_ENV = 'TELEGRAM_ALLOWED_USER_ID';
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
