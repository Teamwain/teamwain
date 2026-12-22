// core/ui/server.mjs — `teamwain ui`: the dashboard on http://127.0.0.1:<port> (T10e, #259). Listens ONLY on the loopback address, serves ONLY the files of `pageFiles()` and `/status.json`.
// `/status.json` is computed from `getStatus()` (the rights of the signed-in person through `gh`); the server sends nothing anywhere, it has no other route and no write. A request whose Host is not
// 127.0.0.1 / localhost is refused (a web page of another site cannot read it through DNS rebinding).
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { MIME, UI_DIR, pageFiles } from './stage.mjs';

export const LOOPBACK = '127.0.0.1';
export const DEFAULT_PORT = 3000;
const CACHE_MS = 15000; // `gh` is asked at most every 15 s however often the page polls
const HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
});

/** `host:port` of the Host header is ours? */
export const hostAllowed = (host, port) => [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(String(host ?? '').toLowerCase());

/**
 * @param {{ getStatus: () => Promise<object>, dir?: string, now?: () => number }} o `getStatus` resolves to the status document or throws (the page then shows the `gh` hint, status 503)
 * @returns {import('node:http').Server} not listening yet; see `startUi`
 */
export function createUiServer({ getStatus, dir = UI_DIR, now = Date.now, port = () => 0 }) {
  const files = new Map(pageFiles(dir));
  let cached = null;
  const statusJson = async () => {
    if (cached && now() - cached.at < CACHE_MS) return cached.body;
    try { cached = { at: now(), body: { code: 200, text: JSON.stringify(await getStatus()) } }; } catch { cached = { at: now() - CACHE_MS + 2000, body: { code: 503, text: JSON.stringify({ error: 'gh' }) } }; } // a failure is retried after 2 s
    return cached.body;
  };
  return createServer(async (req, res) => {
    const send = (code, type, body) => { res.writeHead(code, { ...HEADERS, 'Content-Type': type }); res.end(body); };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain; charset=utf-8', 'method not allowed');
      if (!hostAllowed(req.headers.host, port())) return send(403, 'text/plain; charset=utf-8', 'forbidden host');
      const path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      if (path === '/status.json') { const r = await statusJson(); return send(r.code, MIME['.json'], r.text); }
      const name = path === '/' ? 'index.html' : path.slice(1);
      if (!files.has(name)) return send(404, 'text/plain; charset=utf-8', 'not found');
      return send(200, MIME[extname(name)] ?? 'application/octet-stream', readFileSync(files.get(name)));
    } catch { return send(400, 'text/plain; charset=utf-8', 'bad request'); }
  });
}

/** Starts the server on 127.0.0.1 only. @returns {Promise<{ server: import('node:http').Server, url: string, port: number }>} */
export function startUi({ getStatus, port = DEFAULT_PORT, dir, now }) {
  let actual = port;
  const server = createUiServer({ getStatus, dir, now, port: () => actual });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, LOOPBACK, () => { actual = server.address().port; resolve({ server, url: `http://localhost:${actual}`, port: actual }); });
  });
}
