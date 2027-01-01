// One way to four kinds of AI (T103f, #1203): Claude, ChatGPT, Gemini with a key of the company, or a model of its own at an address with the common interface. All of them can do the same here (rule T59).
// Whoever asks gets a text and two numbers. The question and the answer are never written anywhere.
const LIMIT_MS = 120_000, MODELS_MS = 15_000, TRIAL_MS = 30_000;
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
const HEAD = 4000;
/** The beginning of a refusal 400, only to tell one reason from another; it goes neither to a page nor to the log. */
async function headOf(res) {
  if (res.status !== 400 || !res.body) { await res.body?.cancel(); return ''; }
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let text = '';
  try { for (let part; text.length < HEAD && !(part = await reader.read()).done;) text += decoder.decode(part.value, { stream: true }); } catch { /* what has come is enough */ }
  await reader.cancel().catch(() => {});
  return text;
}
/** Everybody says 401 to a wrong key, only Google says 400. Anthropic says 400 also when the company has reached the limit of money it set there. */
const WRONG_KEY = 'API_KEY_INVALID', MONEY = /credit balance|billing|spend(?:ing)? (?:limit|cap)|usage limit/i;
const odd = (text, trial) => (text.includes(WRONG_KEY) ? 'key' : !trial ? 'away' : MONEY.test(text) ? 'limit' : 'either');
const why = (status) => (status === 401 || status === 403 ? 'key' : status === 404 ? 'model' : status === 429 || status === 402 ? 'limit' : 'away');

/** @param {{ provider: string, model: string, address?: string }} ai @param {{ task: string, data: string, max?: number, trial?: boolean }} q `task` = a fixed text of the program, `data` = what people or files say; `trial` = an administrator waits for the answer and can choose another model
 *  @returns {Promise<{ text: string, cut: boolean, input: number, output: number }>} */
export async function callAi(ctx, ai, key, { task, data, max = 2000, trial = false }) {
  const form = FORMS[ai.provider](max), base = ai.provider === 'own' ? ai.address : HOST[ai.provider];
  let res;
  try { res = await ctx.fetch(`${base}${typeof form.path === 'function' ? form.path(ai) : form.path}`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', ...headers[ai.provider](key) }, body: JSON.stringify(form.body(ai, task, data)), signal: AbortSignal.timeout(trial ? TRIAL_MS : LIMIT_MS) }); } catch (e) { fail(trial && e?.name === 'TimeoutError' ? 'late' : 'away'); }
  if (!res.ok) { console.log(JSON.stringify({ event: 'ai-refused', provider: ai.provider, status: res.status })); const text = await headOf(res); fail(res.status === 400 ? odd(text, trial) : why(res.status)); }
  const got = form.read(await res.json().catch((e) => (trial && e?.name === 'TimeoutError' ? fail('late') : {})));
  const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0), used = { input: n(got.input), output: n(got.output) };
  if (typeof got.text !== 'string' || !got.text) fail('empty', used); // an empty answer is paid for too
  return { text: got.text, cut: got.cut === true, ...used };
}

/** Models that make pictures, sound, music or vectors, move a mouse or a robot, or do not talk this way: an administrator would only find out by trying (27. 12. 2026: the first of 53 names of Google only speaks). */
const NOT_FOR_TEXT = /(?:^|[-/.:])(?:tts|transcribe|whisper|audio|realtime|live|speech|images?|imagen|banana|dall-e|sora|veo|video|lyria|embed\w*|embedding|rerank\w*|moderation|robotics|computer-use|search|deep-research|antigravity|codex|instruct|davinci|babbage)(?:$|[-/.:\d])/i;
/** The small, fast and cheap one of each provider, enough for a start. It stands first, so it is chosen until somebody takes another. */
const SMALL = { anthropic: /haiku/i, openai: /^gpt-[\d.]+-(?:mini|luna)$/, gemini: /^gemini-[\d.]+-flash-lite$/ };
const versionOf = (name) => (/\d+(?:\.\d+)?/.exec(name)?.[0] ?? '0').split('.').reduce((sum, n, i) => sum + Number(n) / 1000 ** i, 0);
export const isSmall = (ai) => Boolean(SMALL[ai.provider]?.test(ai.models?.[0] ?? ''));
export function sorted(provider, names) {
  const text = names.filter((m) => !NOT_FOR_TEXT.test(m)), list = text.length && provider !== 'own' ? text : names; // a company gives its own models any name
  const small = SMALL[provider] && list.filter((m) => SMALL[provider].test(m)).toSorted((a, b) => versionOf(b) - versionOf(a))[0];
  return small ? [small, ...list.filter((m) => m !== small)] : list;
}

/** The models this key may use and that answer with a text: the small one first, the others newest first where the provider says so. */
export async function modelsOf(ctx, ai, key) {
  const base = ai.provider === 'own' ? ai.address : HOST[ai.provider];
  let res;
  try { res = await ctx.fetch(`${base}/models${ai.provider === 'openai' || ai.provider === 'own' ? '' : ai.provider === 'gemini' ? '?pageSize=200' : '?limit=100'}`, { redirect: 'manual', headers: headers[ai.provider](key), signal: AbortSignal.timeout(MODELS_MS) }); } catch { fail('away'); }
  if (!res.ok) { const text = await headOf(res); fail(res.status === 400 ? odd(text) : why(res.status)); }
  const said = await res.json().catch(() => ({}));
  const names = ai.provider === 'gemini' ? (said.models ?? []).filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => String(m.name).replace(/^models\//, '')) : (said.data ?? []).toSorted((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => String(m.id));
  return sorted(ai.provider, names.filter((m) => /^[\w./:@-]{1,120}$/.test(m))).slice(0, 200);
}
