// Constants of the sessions-github-copilot adapter (one source; no ids, no tokens, no model names).
// Copilot model names are project data (`adapterOptions['sessions-github-copilot'].models`), never built in.
import { githubAddresses } from '#core/github/host.mjs';

export const OPTIONS_KEY = 'sessions-github-copilot';
export const GITHUB_API = githubAddresses().api;
export const FIRE_TIMEOUT_MS = 15000;
export const RETRY_AFTER_DEFAULT_SEC = 3600;
export const DEFAULT_TOKEN_ENV = 'COPILOT_ASSIGN_TOKEN';
/** REST login of the agent in the `assignees` array (docs.github.com, "Using Copilot cloud agent via the API"); the GraphQL actor login is `copilot-swe-agent` (no suffix). */
export const COPILOT_ASSIGNEE = 'copilot-swe-agent[bot]';
export const COPILOT_ACTOR = 'copilot-swe-agent';
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
export const ROLE_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._: -]{0,63}$/;
export const TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/;
/** Same tiers as core/dispatch/model-tier.mjs (adapters never import the dispatcher). */
export const TIERS = ['small', 'medium', 'large'];
export const DEFAULT_TIER = 'medium';
/** Upper bound of the rendered instructions we send (the API limit is not documented; a bigger text is refused, never silently cut). */
export const MAX_INSTRUCTIONS_CHARS = 60000;
/** Fixed output contract appended to every role template: Copilot cannot comment outside its own PR, so the REPORT goes into the PR body. */
export const OUTPUT_CONTRACT = (n) => `\n\n---\n## Povinný výstup (platí nad šablonou výše)\n- Otevři **draft PR** a v těle PR uveď \`Refs #${n}\`.\n- Nemáš možnost psát komentáře mimo vlastní PR: sekci \`## REPORT pro Chat\` napiš **do těla PR** (na začátek řádku).\n- Nic neslučuj, nenasazuj, nemaž větve.\n`;
