// core/doctor/checks-endpoint.mjs — T76a: `auth: endpoint` of sessions-agent-cli. Calls `GET <endpoint>/models` (OpenAI-compatible: Ollama, vLLM, llama.cpp, OpenRouter) from THIS environment
// and checks that every configured model is served. Run locally or on a runner inside the network, never from a hosted runner against a private address. Messages carry the HOST only, never
// the whole address and never a key. The `fetch` is injected (tests use a fake; nothing here opens a socket on its own).
import { FORBIDDEN_KEY_ENV_RE, OPTIONS_KEY, parseEndpoint } from '#adapters/sessions-agent-cli/lib/constants.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { named, usesAi } from './account-name.mjs';

export const ENDPOINT_TIMEOUT_MS = 5000;
const usesEndpoint = (facts) => usesAi(facts, 'agent-cli') && facts.config.adapterOptions?.[OPTIONS_KEY]?.auth === 'endpoint';
const hostedRunner = (env) => env?.GITHUB_ACTIONS === 'true' && env?.RUNNER_ENVIRONMENT === 'github-hosted';

/** T258: the server of an account of the Dispatcher is asked as well; its findings name the account. */
export const checkEndpointOnline = async (facts, o) => named(facts, 'agent-cli', await askEndpoint(facts, o));

/** @returns {Promise<object[]>} findings: model listed = none; a model missing / login refused = error; no answer / timeout / unreadable = warning. */
async function askEndpoint(facts, { fetchImpl = globalThis.fetch, timeoutMs = ENDPOINT_TIMEOUT_MS } = {}) {
  const { config } = facts;
  if (!usesEndpoint(facts)) return [];
  const t = trOf(facts);
  const o = config.adapterOptions[OPTIONS_KEY];
  const ep = parseEndpoint(o.endpoint);
  if (!ep) return [error('sessions-agent-cli-endpoint', t('doctor.endpoint.invalid', { at: `adapterOptions.${OPTIONS_KEY}.endpoint` }))];
  if (o.endpoint.startsWith('http://') && !ep.private) return [error('sessions-agent-cli-endpoint', t('doctor.endpoint.clearText', { at: `adapterOptions.${OPTIONS_KEY}.endpoint` }))];
  if (ep.private && hostedRunner(facts.env)) return [warn('sessions-agent-cli-endpoint-skipped', t('doctor.endpoint.hosted', { host: ep.host }))];
  // the key is sent only when the project NAMED its variable (apiKeyEnv), and never in clear text (http) to a host outside the private ranges
  // the variable defaults to OPENAI_API_KEY, the same default as the workflow
  const keyEnv = typeof o.apiKeyEnv === 'string' && o.apiKeyEnv !== '' ? o.apiKeyEnv : 'OPENAI_API_KEY';
  const key = !FORBIDDEN_KEY_ENV_RE.test(keyEnv) && (o.endpoint.startsWith('https://') || ep.private) ? String(facts.env?.[keyEnv] ?? '').trim() : '';
  const url = `${o.endpoint.replace(/\/+$/, '')}/models`;
  let res;
  try {
    res = await fetchImpl(url, { method: 'GET', redirect: 'manual', headers: { accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return [warn('sessions-agent-cli-endpoint-unreachable', t(timeout ? 'doctor.endpoint.timeout' : 'doctor.endpoint.unreachable', { host: ep.host, ms: timeoutMs }))];
  }
  if (res.status === 401 || res.status === 403) return [error('sessions-agent-cli-endpoint-login', t('doctor.endpoint.login', { host: ep.host, status: res.status }))];
  if (!res.ok) return [warn('sessions-agent-cli-endpoint-status', t('doctor.endpoint.status', { host: ep.host, status: res.status }))];
  let ids;
  try { ids = ((await res.json())?.data ?? []).map((m) => m?.id).filter((x) => typeof x === 'string'); } catch { return [warn('sessions-agent-cli-endpoint-status', t('doctor.endpoint.unreadable', { host: ep.host }))]; }
  const wanted = [...new Set(Object.values(o.models ?? {}).filter((m) => typeof m === 'string' && m !== ''))];
  // Ollama lists ids with a tag (`qwen2.5-coder:latest`) and serves an untagged name as `:latest`
  const missing = wanted.filter((m) => !ids.includes(m) && (m.includes(':') || !ids.includes(`${m}:latest`)));
  return missing.length ? [error('sessions-agent-cli-endpoint-model', t('doctor.endpoint.model', { host: ep.host, models: missing.join(', ') }))] : [];
}
