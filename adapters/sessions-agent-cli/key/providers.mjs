// adapters/sessions-agent-cli/key/providers.mjs - T59W: an AI paid by a key, or a model of one's own, instead of a subscription. One table for all of them (rule of parity): where to ask which models there are, how to ask one of them, which program works with them.
// Names of models are never written here: they come from the provider at the moment of the setup, choose.mjs chooses. The versions of the programs are those tried by scripts/ai-rehearsal (a test keeps them the same).
export const TIERS = Object.freeze(['small', 'medium', 'large']);
export const VERSIONS = Object.freeze({ gemini: '0.74.1', opencode: '1.19.6' });

const HELLO = 'Say OK.';
/** `models(answer)` = names from the answer of the provider; `hello(name)` = the shortest question to one model; `catalogue` = its name in models.dev; `as(name)` = the name the program wants. */
export const PROVIDERS = Object.freeze({
  openai: {
    name: 'ChatGPT (OpenAI)', agent: 'codex', keyEnv: 'OPENAI_API_KEY', keys: 'https://platform.openai.com/api-keys', url: 'https://api.openai.com/v1/models', headers: (key) => ({ Authorization: `Bearer ${key}` }), models: (r) => (r?.data ?? []).map((m) => m?.id), catalogue: 'openai',
    hello: (model) => ({ url: 'https://api.openai.com/v1/responses', body: { model, input: HELLO, max_output_tokens: 16, store: false } }),
  },
  gemini: {
    name: 'Gemini (Google)', agent: 'gemini', keyEnv: 'GEMINI_API_KEY', keys: 'https://aistudio.google.com/apikey', url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', headers: (key) => ({ 'x-goog-api-key': key }), catalogue: 'google',
    models: (r) => (r?.models ?? []).filter((m) => (m?.supportedGenerationMethods ?? []).includes('generateContent')).map((m) => String(m.name).replace(/^models\//, '')),
    hello: (model) => ({ url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, body: { contents: [{ role: 'user', parts: [{ text: HELLO }] }], generationConfig: { maxOutputTokens: 16 } } }),
  },
  claude: {
    name: 'Claude (Anthropic)', agent: 'opencode', keyEnv: 'ANTHROPIC_API_KEY', keys: 'https://platform.claude.com/settings/keys', url: 'https://api.anthropic.com/v1/models?limit=1000', headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }), models: (r) => (r?.data ?? []).map((m) => m?.id), catalogue: 'anthropic', as: (n) => `anthropic/${n}`,
    hello: (model) => ({ url: 'https://api.anthropic.com/v1/messages', body: { model, max_tokens: 16, messages: [{ role: 'user', content: HELLO }] } }),
  },
  meta: { // T256: `soon` = being prepared; the command tries the key and shows the models, but writes nothing (Muse Code only builds, so it cannot be the one AI of a project)
    name: 'Muse Code (Meta)', soon: true, agent: 'muse', keyEnv: 'META_API_KEY', keys: 'https://developer.meta.com/ai/', url: 'https://api.meta.ai/v1/models', headers: (key) => ({ Authorization: `Bearer ${key}` }), models: (r) => (r?.data ?? []).map((m) => m?.id), catalogue: 'meta',
    hello: (model) => ({ url: 'https://api.meta.ai/v1/responses', body: { model, input: HELLO, max_output_tokens: 16, store: false } }),
  },
  own: { name: null, agent: 'opencode', keyEnv: 'OPENAI_API_KEY', models: (r) => (r?.data ?? []).map((m) => m?.id), headers: (key) => (key ? { Authorization: `Bearer ${key}` } : {}),
    hello: (model, base) => ({ url: `${base}/chat/completions`, body: { model, messages: [{ role: 'user', content: HELLO }], max_tokens: 16, stream: false } }) },
});
