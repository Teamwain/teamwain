// notify-webhook: constants (one source). Limits marked UNVERIFIED are conservative choices, not documented numbers (docs/rozhodnuti/T5c-notify-webhook.md).
export const OPTIONS_KEY = 'notify-webhook';
/** Payload formats: Slack incoming webhook, Discord webhook, Teams (Workflows webhook), own server (plain JSON). */
export const FORMATS = ['slack', 'discord', 'teams', 'json'];
export const MENTIONS = ['none', 'here'];
export const DEFAULT_FORMAT = 'json';
export const DEFAULT_MIN_LEVEL = 'info';
export const DEFAULT_MENTION = 'none';
export const DEFAULT_URL_ENV = 'NOTIFY_WEBHOOK_URL';
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
export const MAX_TARGETS = 5;
/** Max characters of the message text per format. discord = documented (2000); teams = 5000 chars stay far under the documented 28 KB payload even at 4 bytes / char; slack, json = UNVERIFIED (no documented limit found). */
export const TEXT_MAX = { slack: 3000, discord: 2000, teams: 5000, json: 8000 };
/** Retry only on a network error, 5xx and 429; the gaps are capped, `Retry-After` is honoured up to RETRY_AFTER_MAX_MS. */
export const ATTEMPTS = 3;
export const RETRY_DELAYS_MS = [2000, 5000];
export const RETRY_AFTER_MAX_MS = 15000;
export const TIMEOUT_MS = 10000;
/** Discord message flags (documented): SUPPRESS_EMBEDS = 1 << 2, SUPPRESS_NOTIFICATIONS = 1 << 12. */
export const DISCORD_SUPPRESS_EMBEDS = 4;
export const DISCORD_SUPPRESS_NOTIFICATIONS = 4096;
/** Adaptive Card version shown in the official Teams example. */
export const TEAMS_CARD_VERSION = '1.0';
export const LEVEL_MARK = { info: 'ℹ️', warn: '🟡', error: '🔴' };
