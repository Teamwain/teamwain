// Constants of the sessions-agent-cli adapter (T5b, #159): one source for the allowlist of agents. No model names, no versions, no tokens: those are project data.
import { ENV_NAME_RE, REPO_RE, BRANCH_RE, WORKFLOW_FILE_RE, TOKEN_RE, ROLE_RE, TIERS, DEFAULT_TIER, HOSTED_RUNNER_RE } from '#adapters/sessions-codex/lib/constants.mjs';

export { ENV_NAME_RE, REPO_RE, BRANCH_RE, WORKFLOW_FILE_RE, TOKEN_RE, ROLE_RE, TIERS, DEFAULT_TIER, HOSTED_RUNNER_RE };
/** Model name as the agent expects it; a `/` is allowed (OpenCode takes `provider/model`). Same rule as the workflow `prepare` and the schema. */
export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/;
export const OPTIONS_KEY = 'sessions-agent-cli';
export const DEFAULT_TOKEN_ENV = 'AGENT_DISPATCH_TOKEN';
export const DEFAULT_WORKFLOW_FILE = 'agent-session.yml';
/** Persistent home of the agent on a self-hosted runner: absolute, outside the checkout, no `..`. */
export const AGENT_HOME_RE = /^\/(?!.*(^|\/)\.\.?(\/|$))(?!.*\/\/)[A-Za-z0-9_./-]+(?<!\/)$/;
/** An exact version, no range / tag / URL (same rule as the workflow input `agent-version`). */
export const VERSION_RE = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/;
/** Variables an API key must never be exported as (GitHub / runner / loader). Same list as the workflow. */
export const FORBIDDEN_KEY_ENV_RE = /^(GH_|GITHUB_|ACTIONS_|RUNNER_|NODE_|NPM_|LD_)|^(PATH|HOME|BASH_ENV|ENV|SHELL)$/;
/** `api-key` = environment secret AGENT_API_KEY; `home` = persistent home of the agent on a self-hosted runner (only codex: the ChatGPT login; lib/stored-login.mjs refuses the others, T24r). */
export const AUTH_MODES = ['api-key', 'home', 'endpoint', 'google-cloud']; // T45i, T45j: google-cloud = lib/google-cloud.mjs
/** T76a: `endpoint` = an OpenAI-compatible server (a local Ollama / vLLM / llama.cpp, or an API such as OpenRouter). Only agents that take a custom base URL headlessly. */
export const ENDPOINT_AGENTS = Object.freeze(['aider', 'opencode']);
/** Only `http(s)://host[:port][/path]`: no user:password@, no query, no fragment. Same shape is checked by the workflow `prepare` step. */
export const ENDPOINT_RE = /^https?:\/\/(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:]{2,39}\])(?::[0-9]{1,5})?(?:\/[A-Za-z0-9._~/-]{0,200})?$/;
/** Private hosts (one source): localhost, 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, *.local, *.internal, a single-label intranet name, IPv6 ::1 and ULA fc00::/7. A hosted runner must never call these. */
// Numeric ranges count only for a complete IPv4 address: `10.evil.example.com` or `127.0.0.1.nip.io` are public names.
export const PRIVATE_HOST_RES = Object.freeze([
  /^localhost$/i, /^(127|10)(\.[0-9]{1,3}){3}$/, /^(192\.168|169\.254|172\.(1[6-9]|2[0-9]|3[01]))(\.[0-9]{1,3}){2}$/,
  /\.(local|internal)$/i, /^[^.:]+$/, /^::1$/, /^f[cd][0-9a-f]{0,2}:/i,
]);
/** @returns {{host: string, private: boolean} | null} null when the address does not match ENDPOINT_RE. */
export function parseEndpoint(url) {
  if (typeof url !== 'string' || !ENDPOINT_RE.test(url)) return null;
  let host = url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  host = host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.replace(/:[0-9]+$/, '');
  return { host, private: PRIVATE_HOST_RES.some((re) => re.test(host)) };
}
/**
 * Allowlist of agents. `pkg` = the pinned package (npm / pip) installed by the workflow; codex runs through its pinned action (no package, no version).
 * `keyEnv` = the usual API key variable (null = depends on the provider, the project names it). `status`: `overeno` = the headless command is documented by the vendor,
 * `experimentalni` = at least one flag / package was not verified against an official source (docs/adaptery.md, docs/rozhodnuti/T5b-agent-cli.md),
 * `pripravujeme` = being prepared (T256): never offered by the wizard, does only the work in `only` (lib/planned.mjs). `fixedKeyEnv` = the program reads (and hides from its commands) no other variable.
 */
export const AGENTS = Object.freeze({
  codex: { pm: null, pkg: null, keyEnv: 'OPENAI_API_KEY', status: 'overeno' },
  opencode: { pm: 'npm', pkg: 'opencode-ai', keyEnv: null, status: 'experimentalni' },
  gemini: { pm: 'npm', pkg: '@google/gemini-cli', keyEnv: 'GEMINI_API_KEY', status: 'experimentalni' },
  aider: { pm: 'pip', pkg: 'aider-chat', keyEnv: null, status: 'overeno' },
  // in no package registry: the exact build and its checksums are in teamwain-lib-agent-session.yml (MUSE_VERSION, MUSE_SHA256_*)
  muse: { pm: null, pkg: null, keyEnv: 'META_API_KEY', fixedKeyEnv: true, status: 'pripravujeme', only: Object.freeze({ role: 'implementator', risk: 'A' }) },
});
export const AGENT_NAMES = Object.freeze(Object.keys(AGENTS));
export const isPlanned = (agent) => Object.hasOwn(AGENTS, agent) && AGENTS[agent].status === 'pripravujeme';
