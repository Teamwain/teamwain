// Fake GitHub client for the T14k tests (#325): one config file, records every call, opens no socket.
const REPO = 'acme/demo';
const BASE = { schemaVersion: 1, project: { repo: REPO }, trust: { actors: ['acme-owner'] } };

/** A fake client over one config file; `calls` records every call, `put` the written file. */
export function fakeRepo({ cfg = BASE, open = [], failOn } = {}) {
  const calls = [];
  const state = { put: null, pr: null };
  return {
    calls, state,
    call: async (method, path, body) => {
      calls.push(`${method} ${path}`);
      if (failOn === `${method} ${path.split('?')[0]}`) throw Object.assign(new Error('Reference already exists ghp_abcdef123'), { status: 422 });
      if (method === 'GET' && path === `/repos/${REPO}`) return { default_branch: 'main' };
      if (method === 'GET' && path.startsWith('/contents/teamwain.config.json')) return { sha: 'blob1', content: Buffer.from(JSON.stringify(cfg)).toString('base64') };
      if (method === 'GET' && path.startsWith('/pulls?')) return open;
      if (method === 'GET' && path === `/repos/${REPO}/git/ref/heads/main`) return { object: { sha: 'abc123' } };
      if (method === 'POST' && path === `/repos/${REPO}/git/refs`) { state.ref = body; return {}; }
      if (method === 'PUT' && path === '/contents/teamwain.config.json') { state.put = body; return {}; }
      if (method === 'POST' && path === '/pulls') { state.pr = body; return { html_url: 'https://example/pr/7', number: 7 }; }
      throw Object.assign(new Error(`unexpected ${method} ${path}`), { status: 404 });
    },
  };
}
