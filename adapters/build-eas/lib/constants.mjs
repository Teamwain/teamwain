// build-eas: constants (one source). EAS Build through the EAS CLI (T14h3, #349; decision docs/rozhodnuti/2026-12-13-mobilni-appky.md § 4).
// VERIFIED vs UNVERIFIED: the JSON output of `eas build --json` / `eas build:view --json` is UNVERIFIED (spike T14h2 waits for an account) - everything below that reads it is tolerant.
export const OPTIONS_KEY = 'build-eas';
export const DEFAULT_TOKEN_ENV = 'EXPO_TOKEN';
/** The CLI binary, resolved through PATH. Not configurable from the project config (only the code / tests may pass another `bin`). Install it pinned: `npm i -g eas-cli@<version>`. */
export const DEFAULT_BIN = 'eas';
/** The ONLY subcommands that are ever run (first argument). Everything else is refused before a process starts. */
export const ALLOWED_SUBCOMMANDS = Object.freeze(['build', 'build:view']);
/** Shapes: the NAME of a variable; ids as written into an argument (never start with `-`); an eas.json profile; a profile name from the config; a ref; a label. */
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const PROFILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
export const WORKFLOW_NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;
export const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
export const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
export const MAX_LABELS = 10;
export const MAX_PROFILES = 20;
/** One platform per build (the contract returns ONE id). `all` is refused on purpose. */
export const PLATFORMS = Object.freeze(['android', 'ios']);
export const DEFAULT_PLATFORM = 'android';
/** The placeholder `teamwain init --build` writes (`SET-...`): doctor and the adapter refuse it. */
export const PLACEHOLDER_RE = /^SET[-_]/;
/** One attempt, no retry: a repeated `eas build` could start a second build. Timeouts are conservative (UNVERIFIED, no documented limit). */
export const START_TIMEOUT_MS = 120_000;
export const STATUS_TIMEOUT_MS = 60_000;
export const MAX_OUTPUT_BYTES = 1_000_000;
/** Environment handed to the CLI: nothing but these names (plus the token variable). No other secret of the parent process reaches it. */
export const CHILD_ENV_KEYS = Object.freeze(['PATH', 'HOME', 'LANG', 'TMPDIR']);
/** UNVERIFIED output fields; read tolerantly, an unknown field is ignored. */
export const ID_FIELDS = ['id', 'buildId'];
export const STATUS_FIELDS = ['status', 'state'];
export const URL_FIELDS = ['buildDetailsPageUrl', 'url'];
export const LIST_KEYS = ['builds', 'data', 'items'];
/** UNVERIFIED value names (EAS build statuses as far as known); lower-cased before lookup. An unknown value is `unknown`, never a guess. */
export const STATE_BY_STATUS = {
  new: 'queued', in_queue: 'queued', queued: 'queued', pending: 'queued',
  in_progress: 'building', building: 'building',
  finished: 'finished', success: 'finished',
  errored: 'failed', failed: 'failed', error: 'failed',
  canceled: 'canceled', cancelled: 'canceled', pending_cancel: 'canceled',
};
export const WEB_URL_RE = /^https:\/\/expo\.dev\/[^\s"'<>]*$/;
export const MAX_ERROR_CHARS = 300;
