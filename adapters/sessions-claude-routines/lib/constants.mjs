// Constants of the Routines /fire API and the adapter options (one source; nothing project-specific, no ids, no tokens).
// Ported from <upstream> deploy/dispatch.json › api @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): docs https://platform.claude.com/docs/en/api/claude-code/routines-fire (verified upstream 4. 11. 2026).
export const OPTIONS_KEY = 'sessions-claude-routines';
export const ROUTINES_API = 'https://api.anthropic.com/v1/claude_code/routines';
export const ANTHROPIC_VERSION = '2026-10-21';
export const ANTHROPIC_BETA = 'experimental-cc-routine-2026-04-01';
export const FIRE_TIMEOUT_MS = 15000;
export const DEFAULT_TOKEN_ENV = 'CLAUDE_ROUTINE_TOKEN';
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Role names (keys of adapterOptions.routines) are short lower-case words, never an id. */
export const ROLE_RE = /^[a-z][a-z0-9-]{0,39}$/;
export const ROUTINE_ID_RE = /^trig_[A-Za-z0-9]+$/;
export const TOKEN_RE = /^sk-ant-[A-Za-z0-9_-]+$/;
/** No retry inside one call: the API has no idempotency key (a second /fire could start a second session), the next tick of the caller decides. */
export const FIRE_ATTEMPTS = 1;
export const RETRY_AFTER_DEFAULT_SEC = 3600;
