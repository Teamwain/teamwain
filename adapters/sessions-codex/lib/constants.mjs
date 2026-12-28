// Constants of the sessions-codex adapter (one source; nothing project-specific, no ids, no tokens, no model names).
// Model names of OpenAI are NOT here: they are project data (`adapterOptions['sessions-codex'].models`), documented in docs/adaptery.md.
import { githubAddresses } from '#core/github/host.mjs';

export const OPTIONS_KEY = 'sessions-codex';
export const GITHUB_API = githubAddresses().api;
export const FIRE_TIMEOUT_MS = 15000;
export const RETRY_AFTER_DEFAULT_SEC = 3600;
export const DEFAULT_TOKEN_ENV = 'CODEX_DISPATCH_TOKEN';
export const DEFAULT_WORKFLOW_FILE = 'codex-session.yml';
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Role names are short lower-case words (same rule as the workflow input `role`). */
export const ROLE_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
export const WORKFLOW_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/;
export const TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/;
/** Same tiers as core/dispatch/model-tier.mjs (a test pins the equality; an adapter never imports the dispatcher). */
export const TIERS = ['small', 'medium', 'large'];
export const DEFAULT_TIER = 'medium';
export const MODES = ['action', 'mention'];
/** chatgpt = ChatGPT subscription (default, same payment model as Claude); api-key = alternative billed by the OpenAI API. `oidc` (keyless) is NOT implemented in this version (docs/rozhodnuti/T3a-sessions-codex.md). */
export const AUTH_MODES = ['chatgpt', 'api-key'];
export const HOSTED_RUNNER_RE = /^(ubuntu|windows|macos)-/;
export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
/** Absolute persistent CODEX_HOME on the runner: outside the checkout, no `..`, no spaces. */
export const CODEX_HOME_RE = /^\/(?!.*(^|\/)\.\.?(\/|$))(?!.*\/\/)[A-Za-z0-9_./-]+(?<!\/)$/;
/** T29: ChatGPT login WITHOUT an own runner: auth.json lives in an ENVIRONMENT SECRET and a hosted runner restores it for one run (Codex renews it, the renewed file is written back). */
export const AUTH_SECRET_NAME = 'CODEX_AUTH_JSON';
/** Codex itself refreshes when last_refresh is older than about 8 days (OpenAI docs); no session for twice that long = a warning (the threshold is OUR choice, the expiry of the refresh token is not documented). */
export const AUTH_STALE_DAYS = 16;
