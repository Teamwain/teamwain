// Starts a GitHub Copilot cloud agent session = assigns the issue to Copilot (REST `POST /repos/{repo}/issues/{n}/assignees`, 201 = accepted).
// One request per call, no retry. Never throws. The token goes only into the Authorization header: never argv, log, ledger or a returned value.
// Result classes equal the other sessions adapters (the ledger must not tell the provider): 201 = `ceka`, 4xx = `chyba`, 5xx / timeout / network = `nezname`, 429 / exhausted 403 = `retryAfterTs`.
import { redactSecrets } from '#core/adapters/redact.mjs';
import { COPILOT_ACTOR, COPILOT_ASSIGNEE, FIRE_TIMEOUT_MS, GITHUB_API, RETRY_AFTER_DEFAULT_SEC } from './constants.mjs';

export const redact = (text) => redactSecrets(text); // OpenAI / Anthropic keys, routine ids and the rest: core/redact (one source)

/** `#N` / `#N kod:<hex>` -> { n, kod } ; anything else null. */
export function parsePayload(text) {
  const m = /^#([1-9][0-9]{0,9})(?: kod:([0-9a-f]{32}))?$/.exec(typeof text === 'string' ? text : '');
  return m ? { n: Number(m[1]), ...(m[2] ? { kod: m[2] } : {}) } : null;
}

const clean = (text, secrets) => {
  let out = redact(String(text ?? ''));
  for (const s of secrets) if (s) out = out.replaceAll(s, '[REDACTED]');
  return out.slice(0, 120);
};

/** Seconds to wait from a rate-limit answer (429 / 403): Retry-After, else x-ratelimit-reset when remaining is 0, else the default. null = not a rate limit. */
export function retrySeconds(res, nowMs) {
  const h = (k) => res.headers?.get?.(k);
  const ra = Number(h('retry-after'));
  if (Number.isFinite(ra) && ra > 0) return ra;
  const limited = res.status === 429 || (res.status === 403 && h('x-ratelimit-remaining') === '0');
  if (!limited) return null;
  const reset = Number(h('x-ratelimit-reset'));
  return Number.isFinite(reset) && reset * 1000 > nowMs ? Math.ceil(reset - nowMs / 1000) : RETRY_AFTER_DEFAULT_SEC;
}

async function call({ url, body, token, fetchImpl, timeoutMs, headers = {} }) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'teamwain-sessions-github-copilot', ...headers },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
  } finally { clearTimeout(timer); }
}

/** Is Copilot assignable in the repo? true | false | null (could not tell - the assignment itself then decides). GraphQL `suggestedActors(capabilities: [CAN_BE_ASSIGNED])`. */
export async function copilotEnabled({ options, token, fetchImpl, timeoutMs }) {
  const [owner, name] = options.repo.split('/');
  const query = 'query($o:String!,$n:String!){repository(owner:$o,name:$n){suggestedActors(capabilities:[CAN_BE_ASSIGNED],first:100){nodes{login}}}}';
  try {
    const res = await call({ url: `${GITHUB_API}/graphql`, body: { query, variables: { o: owner, n: name } }, token, fetchImpl, timeoutMs });
    if (res.status !== 200) return null;
    const nodes = (await res.json())?.data?.repository?.suggestedActors?.nodes;
    return Array.isArray(nodes) ? nodes.some((x) => x?.login === COPILOT_ACTOR) : null;
  } catch { return null; }
}

/** Assign issue #n to Copilot with the role instructions. `instructions` is built by lib/instructions.mjs. */
export async function assignCopilot({ options, role, target, token, instructions, fetchImpl = fetch, timeoutMs = FIRE_TIMEOUT_MS, now = new Date() }) {
  if (await copilotEnabled({ options, token, fetchImpl, timeoutMs }) === false) return { fired: false, http: 0, outcome: 'chyba', error: 'Copilot cloud agent is not enabled for this repository' };
  const agent = { target_repo: options.repo, base_branch: options.defaultBranch, custom_instructions: instructions, custom_agent: options.customAgent, model: options.modelOf(role) };
  const url = `${GITHUB_API}/repos/${options.repo}/issues/${target.n}/assignees`;
  try {
    const res = await call({ url, body: { assignees: [COPILOT_ASSIGNEE], agent_assignment: agent }, token, fetchImpl, timeoutMs });
    if (res.status === 201) return { fired: true, started: true, http: 201, outcome: 'ceka' };
    let data = null;
    try { data = await res.json(); } catch { /* a body without JSON */ }
    const sec = retrySeconds(res, now.getTime());
    const msg = clean(data?.message ?? '', [token]);
    const unknown = res.status >= 500;
    return { fired: false, http: res.status, outcome: unknown ? 'nezname' : 'chyba', ...(sec !== null ? { retryAfterTs: new Date(now.getTime() + sec * 1000).toISOString() } : {}), error: sec !== null ? 'rate limit' : msg || (unknown ? 'server' : 'rejected') };
  } catch (e) {
    return { fired: false, http: 0, outcome: 'nezname', error: clean(e?.name === 'AbortError' ? 'timeout' : e?.message ?? e, [token]) };
  }
}
