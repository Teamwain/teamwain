// adapters/sessions-agent-cli/key/probe.mjs - T59W: does the key work, which models are there and do the chosen ones answer? Asked before anything is written, so a typing error or a model which this account may not use ends here and not in the first task. The key goes only to its own provider and only in a header; no answer is quoted.
import { parseEndpoint } from '../lib/constants.mjs';
import { CATALOGUE, MEMORY, pickWorking } from './choose.mjs';
import { PROVIDERS, TIERS } from './providers.mjs';

export { MEMORY };
const LIMIT_MS = 15_000, ANSWER_MS = 60_000, LOAD_MS = 300_000, AGAIN_MS = 3000, NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
export class AiKeyError extends Error { constructor(word, values = {}) { super(word); this.word = word; this.values = values; } }
const post = (body, headers) => ({ method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function send(fetchImpl, url, init, ms = LIMIT_MS) {
  try { return await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(ms), ...init }); } catch { throw new AiKeyError('away', { host: new URL(url).host }); }
}
async function list(fetchImpl, url, init, { own, key }) {
  const res = await send(fetchImpl, url, init), { host } = new URL(url);
  if (own && [401, 403].includes(res.status) && !key) throw new AiKeyError('wantsKey', { host });
  if (own && res.status === 404) throw new AiKeyError('address');
  if ([400, 401, 403].includes(res.status)) throw new AiKeyError('key', { host });
  if (res.status === 429) throw new AiKeyError('limit', { host });
  if (!res.ok) throw new AiKeyError('status', { host, status: res.status });
  try { return await res.json(); } catch { throw new AiKeyError('status', { host, status: res.status }); }
}
/** The public list of models with their prices; without it the person chooses. The key does not go there. */
async function prices(fetchImpl, provider) {
  try { const res = await send(fetchImpl, CATALOGUE, { headers: { Accept: 'application/json' } }, ANSWER_MS); return res.ok ? (await res.json())?.[provider]?.models ?? null : null; } catch { return null; }
}

/** Ollama says more about a model than the common interface: whether it can use tools (without them it changes no file) and how much it remembers; vLLM at least the latter. Any other server = nothing known. */
async function known(fetchImpl, base, headers, model, entry) {
  try {
    const res = await send(fetchImpl, `${base.replace(/\/v1$/, '')}/api/show`, post({ model }, headers)), said = res.ok ? await res.json() : null;
    if (Array.isArray(said?.capabilities)) return { tools: said.capabilities.includes('tools'), most: Object.entries(said.model_info ?? {}).find(([k]) => k.endsWith('.context_length'))?.[1] };
  } catch { /* not Ollama */ }
  return { most: entry?.max_model_len };
}

/** @returns {Promise<{ models: { small, medium, large }, all: string[], endpoint: string, notes: string[], refused: string[] }>} `models` as the program wants them; throws AiKeyError with a word for the person */
export async function probe({ provider, key = '', address = '', model = '', fetchImpl = fetch, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const p = PROVIDERS[provider], own = provider === 'own', endpoint = own ? String(address).replace(/\/+$/, '') : '', at = own ? parseEndpoint(endpoint) : null;
  if (own && (!at || (endpoint.startsWith('http://') && !at.private))) throw new AiKeyError('address');
  if (!own && !/^[\w.-]{16,300}$/.test(key)) throw new AiKeyError('noKey', { name: p.name, link: p.keys });
  const url = own ? `${endpoint}/models` : p.url, { host } = new URL(url), said = await list(fetchImpl, url, { headers: { Accept: 'application/json', ...p.headers(key) } }, { own, key });
  const all = [...new Set(p.models(said).filter((n) => typeof n === 'string' && NAME.test(n)))].sort((a, b) => b.localeCompare(a, 'en', { numeric: true })), shown = { list: all.slice(0, 40).join(', ') };
  if (!all.length) throw new AiKeyError('noModel', { host });
  const wanted = own && !model.includes(':') && !all.includes(model) ? `${model}:latest` : model; // Ollama serves a name without a tag as `:latest`
  if (model && !all.includes(wanted)) throw new AiKeyError('otherModel', { model, ...shown });
  const same = (n) => Object.fromEntries(TIERS.map((t) => [t, n])), notes = [];
  let last = 0;
  /** One short question to one model. A list of models says only what there is, not what this key may use. Busy (429, 5xx) = asked once more. */
  const answers = async (n) => {
    const { url: to, body } = p.hello(n, endpoint);
    for (let again = false; ;) {
      const res = await send(fetchImpl, to, post(body, p.headers(key)), own ? LOAD_MS : ANSWER_MS); await res.body?.cancel();
      if (res.ok) return true;
      last = res.status;
      if (own && last === 400 && body.max_tokens) { delete body.max_tokens; continue; } // some servers know this limit only by another name
      if (last !== 429 && last < 500) return false;
      if (again) { if (last === 429) return false; throw new AiKeyError('status', { host, status: last }); } // Google answers 429 for ever to a model which is not in the free plan
      again = true;
      await wait(AGAIN_MS);
    }
  };
  if (own) {
    if (!model && all.length > 1) throw new AiKeyError('which', shown);
    const one = model ? wanted : all[0], { tools, most } = await known(fetchImpl, endpoint, p.headers(key), one, said.data.find((m) => m?.id === one));
    if (tools === false) throw new AiKeyError('noTools', { model: one });
    if (Number.isInteger(most) && most < MEMORY) throw new AiKeyError('smallMemory', { model: one, most, need: MEMORY });
    if (!await answers(one)) throw [401, 403].includes(last) ? new AiKeyError(key ? 'key' : 'wantsKey', { host }) : new AiKeyError(last === 429 ? 'limit' : 'refused', { host, model: one, status: last });
    notes.push('memory'); // what the server really gives a model is seen only when it runs; the session itself measures it
    return { models: same(one), all, endpoint, notes, refused: [] };
  }
  if (model && !(await answers(model))) throw new AiKeyError('refused', { host, model, status: last });
  const { picked, refused } = model ? { picked: same(model), refused: [] } : await pickWorking(all, await prices(fetchImpl, p.catalogue), answers);
  if (!picked) throw refused.length ? new AiKeyError(last === 429 ? 'limit' : 'refused', { host, model: refused[0], status: last }) : new AiKeyError('which', shown);
  return { models: Object.fromEntries(Object.entries(picked).map(([t, n]) => [t, p.as?.(n) ?? n])), all, endpoint, notes, refused };
}
