// One way to four kinds of AI (T103f, #1203): Claude, ChatGPT, Gemini with a key of the company, or a model of its own at an address with the common interface. All of them can do the same here (rule T59).
// Whoever asks gets a text and two numbers. The question and the answer are never written anywhere.
const LIMIT_MS = 120_000, MODELS_MS = 15_000;
const fail = (why, used) => { throw Object.assign(new Error(why), { name: 'Ai', why, ...used }); };
export const PROVIDERS = Object.freeze(['anthropic', 'openai', 'gemini', 'own']);
const HOST = { anthropic: 'https://api.anthropic.com/v1', openai: 'https://api.openai.com/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta' };
/** The address of a model of the company: https, and no name or password in it. A Worker cannot see into the network of the company, so the address leads through a tunnel. */
export const ownAddress = (v) => { const url = URL.parse(String(v ?? '')); return url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url.href.replace(/\/+$/, '') : ''; };
export const hostOf = (ai) => URL.parse(ai.provider === 'own' ? ai.address : HOST[ai.provider])?.host ?? '';
/** Where the data go, exactly: two models of the company may stand at one server under two addresses. */
export const placeOf = (ai) => (ai.provider === 'own' ? ai.address : hostOf(ai));

const headers = { anthropic: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }), openai: (key) => ({ Authorization: `Bearer ${key}` }), gemini: (key) => ({ 'x-goog-api-key': key }), own: (key) => (key ? { Authorization: `Bearer ${key}` } : {}) };
const chat = (max, field) => ({ path: '/chat/completions', body: (ai, task, data) => ({ model: ai.model, [field]: max, messages: [{ role: 'system', content: task }, { role: 'user', content: data }] }),
  read: (r) => ({ text: r.choices?.[0]?.message?.content, cut: r.choices?.[0]?.finish_reason === 'length', input: r.usage?.prompt_tokens, output: r.usage?.completion_tokens }) });
const FORMS = {
  anthropic: (max) => ({ path: '/messages', body: (ai, task, data) => ({ model: ai.model, max_tokens: max, system: task, messages: [{ role: 'user', content: data }] }), read: (r) => ({ text: r.content?.filter((c) => c.type === 'text').map((c) => c.text).join(''), cut: r.stop_reason === 'max_tokens', input: r.usage?.input_tokens, output: r.usage?.output_tokens }) }),
  openai: (max) => chat(max, 'max_completion_tokens'),
  own: (max) => chat(max, 'max_tokens'),
  gemini: (max) => ({ path: (ai) => `/models/${encodeURIComponent(ai.model)}:generateContent`, body: (ai, task, data) => ({ systemInstruction: { parts: [{ text: task }] }, contents: [{ role: 'user', parts: [{ text: data }] }], generationConfig: { maxOutputTokens: max } }), read: (r) => ({ text: r.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join(''), cut: r.candidates?.[0]?.finishReason === 'MAX_TOKENS', input: r.usageMetadata?.promptTokenCount, output: (r.usageMetadata?.candidatesTokenCount ?? 0) + (r.usageMetadata?.thoughtsTokenCount ?? 0) }) }), // what it thinks is paid too
};
const why = (status) => (status === 401 || status === 403 ? 'key' : status === 404 ? 'model' : status === 429 ? 'limit' : 'away');

/** @param {{ provider: string, model: string, address?: string }} ai @param {{ task: string, data: string, max?: number }} q `task` = a fixed text of the program, `data` = what people or files say
 *  @returns {Promise<{ text: string, cut: boolean, input: number, output: number }>} */
export async function callAi(ctx, ai, key, { task, data, max = 2000 }) {
  const form = FORMS[ai.provider](max), base = ai.provider === 'own' ? ai.address : HOST[ai.provider];
  let res;
  try { res = await ctx.fetch(`${base}${typeof form.path === 'function' ? form.path(ai) : form.path}`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', ...headers[ai.provider](key) }, body: JSON.stringify(form.body(ai, task, data)), signal: AbortSignal.timeout(LIMIT_MS) }); } catch { fail('away'); }
  if (!res.ok) { await res.body?.cancel(); console.log(JSON.stringify({ event: 'ai-refused', provider: ai.provider, status: res.status })); fail(why(res.status)); }
  const got = form.read(await res.json().catch(() => ({})));
  const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0), used = { input: n(got.input), output: n(got.output) };
  if (typeof got.text !== 'string' || !got.text) fail('empty', used); // an empty answer is paid for too
  return { text: got.text, cut: got.cut === true, ...used };
}

/** The models this key may use, newest first where the provider says so. */
export async function modelsOf(ctx, ai, key) {
  const base = ai.provider === 'own' ? ai.address : HOST[ai.provider];
  let res;
  try { res = await ctx.fetch(`${base}/models${ai.provider === 'openai' || ai.provider === 'own' ? '' : ai.provider === 'gemini' ? '?pageSize=200' : '?limit=100'}`, { redirect: 'manual', headers: headers[ai.provider](key), signal: AbortSignal.timeout(MODELS_MS) }); } catch { fail('away'); }
  if (!res.ok) { await res.body?.cancel(); fail(why(res.status)); }
  const said = await res.json().catch(() => ({}));
  const names = ai.provider === 'gemini' ? (said.models ?? []).filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => String(m.name).replace(/^models\//, '')) : (said.data ?? []).toSorted((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => String(m.id));
  return names.filter((m) => /^[\w./:@-]{1,120}$/.test(m)).slice(0, 200);
}
