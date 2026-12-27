// A made-up Cloudflare account for the setup of the office (T103j, #1203): it keeps what was made, refuses what the real one refuses, and writes down the order. Nothing goes out.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const TOKEN = 'made-up-setup-key-0123456789', ACCOUNT = 'c'.repeat(32), ADMIN = 'owner@acme.example', COMMIT = 'f'.repeat(40);
const RIGHTS = ['Workers Scripts Read', 'Workers Scripts Write', 'D1 Write', 'Account Settings Read'];
const hex = (n, text = randomUUID()) => createHash('sha256').update(text).digest('hex').slice(0, n);
const MIGRATIONS = new URL('../../../templates/starter-app/web-internal-people/migrations/', import.meta.url);

export function fakeCloudflare({ accounts = [{ id: ACCOUNT, name: 'Acme s.r.o.' }], team = 'acme.cloudflareaccess.com', sub = 'acme', storage = true, idps = [], refuse = null, github = { 'acme/stock': { id: 7, owner: { id: 9, login: 'acme' }, name: 'stock' } } } = {}) {
  const s = { log: [], d1: [], r2: [], workers: [], idps: [...idps], policies: [], apps: [], machines: [], tokens: [], buildTokens: [], builds: new Map(), secrets: new Map(), sub, team, storage, refuse, deployed: [], started: [], branches: [], full: new Set() }; // `full` = Workers somebody else put out
  const sqlite = new Map(), ok = (result, info) => Response.json({ success: true, errors: [], result, ...(info ? { result_info: info } : {}) }), no = (status, code = 1000) => Response.json({ success: false, errors: [{ code, message: TOKEN }] }, { status });
  const whole = (a) => ({ ...a, policies: a.policies.map((p) => ({ ...s.policies.find((x) => x.id === p.id), ...p })) }); // Cloudflare gives the rules of a lock with what is in them
  s.sql = (id) => { if (!sqlite.has(id)) { const db = new DatabaseSync(':memory:'); if (s.d1.find((d) => d.uuid === id)?.name === 'people') for (const f of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8')); sqlite.set(id, db); } return sqlite.get(id); };
  const add = (list, item) => { list.push(item); return ok(item); };
  const paged = (list, url) => { const page = Number(url.searchParams.get('page') ?? 1), size = Number(url.searchParams.get('per_page') ?? 20); return ok(list.slice((page - 1) * size, page * size), { page, total_count: list.length }); };
  const routes = [
    [/^\/accounts$/, { GET: (u) => paged(accounts, u) }],
    [/^\/access\/organizations$/, { GET: () => (s.team ? ok({ auth_domain: s.team }) : no(404)) }],
    [/^\/workers\/subdomain$/, { GET: () => (s.sub ? ok({ subdomain: s.sub }) : no(404)), PUT: (u, b) => { s.sub = b.subdomain; return ok(b); } }],
    [/^\/d1\/database$/, { GET: (u) => paged(s.d1.filter((d) => d.name.includes(u.searchParams.get('name') ?? '')), u), POST: (u, b) => { assert.equal(b.jurisdiction, 'eu', 'data stay in the EU'); return add(s.d1, { name: b.name, uuid: randomUUID() }); } }],
    [/^\/d1\/database\/([^/]+)\/query$/, { POST: (u, b, [, id]) => { const stmt = s.sql(id).prepare(b.sql); return ok([{ results: /^SELECT/i.test(b.sql) ? stmt.all(...b.params) : (stmt.run(...b.params), []) }]); } }],
    [/^\/r2\/buckets(?:\/([^/]+))?$/, { GET: (u, b, [, name]) => (!s.storage ? no(403, 10042) : s.r2.includes(name) ? ok({ name }) : no(404)), POST: (u, b, m, headers) => { assert.equal(headers['cf-r2-jurisdiction'], 'eu'); s.r2.push(b.name); return ok(b); } }],
    [/^\/r2\/buckets\/([^/]+)\/lifecycle$/, { PUT: () => ok({}) }],
    [/^\/workers\/workers$/, { GET: (u) => paged(s.workers, u), POST: (u, b) => add(s.workers, { name: b.name, id: hex(32) }) }],
    [/^\/workers\/workers\/([^/]+)\/versions$/, { GET: (u, b, [, id]) => ok(s.full.has(s.workers.find((w) => w.id === id).name) || s.deployed.includes(s.workers.find((w) => w.id === id).name) ? [{ id: 'v1' }] : []) }],
    [/^\/workers\/scripts\/([^/]+)\/secrets$/, { GET: (u, b, [, n]) => (s.workers.some((w) => w.name === n) ? ok([...(s.secrets.get(n) ?? new Map()).keys()].map((name) => ({ name, type: 'secret_text' }))) : no(404)), PUT: (u, b, [, n]) => { assert.ok(s.deployed.includes(n), `${n} has code before it gets a key`); assert.ok(b.text); s.secrets.set(n, (s.secrets.get(n) ?? new Map()).set(b.name, b.text)); return ok({}); } }],
    [/^\/access\/identity_providers$/, { GET: (u) => paged(s.idps, u), POST: (u, b) => add(s.idps, { id: randomUUID(), ...b }) }],
    [/^\/access\/policies$/, { GET: (u) => paged(s.policies, u), POST: (u, b) => add(s.policies, { id: randomUUID(), ...b }) }],
    [/^\/access\/policies\/([^/]+)$/, { PUT: (u, b, [, id]) => ok(Object.assign(s.policies.find((p) => p.id === id), b)) }],
    [/^\/access\/service_tokens$/, { GET: (u) => paged(s.machines, u), POST: (u, b) => { const m = { id: randomUUID(), name: b.name, client_id: `${hex(32)}.access` }; s.machines.push(m); return ok({ ...m, client_secret: hex(64) }); } }],
    [/^\/access\/service_tokens\/([^/]+)\/rotate$/, { POST: (u, b, [, id]) => { assert.ok(Date.parse(b.previous_client_secret_expires_at) > Date.now(), 'the old secret works until the new one is stored'); return ok({ ...s.machines.find((m) => m.id === id), client_secret: hex(64) }); } }],
    [/^\/access\/apps$/, { GET: (u) => paged(s.apps.map(whole), u), POST: (u, b) => { for (const p of b.policies) assert.ok(s.policies.some((x) => x.id === p.id), 'a known rule'); s.apps.push({ id: randomUUID(), aud: hex(64), ...b }); return ok(whole(s.apps.at(-1))); } }],
    [/^\/access\/apps\/([^/]+)$/, { PUT: (u, b, [, id]) => ok(whole(Object.assign(s.apps.find((a) => a.id === id), b))) }],
    [/^\/tokens\/permission_groups$/, { GET: (u) => paged(RIGHTS.map((name) => ({ id: hex(32, name), name, scopes: ['com.cloudflare.api.account'] })), u) }],
    [/^\/tokens$/, { GET: (u) => paged(s.tokens, u), POST: (u, b) => { const t = { id: hex(32), name: b.name, rights: b.policies[0].permission_groups.map((g) => RIGHTS.find((r) => hex(32, r) === g.id)) }; assert.deepEqual(b.policies[0].resources, { [`com.cloudflare.api.account.${ACCOUNT}`]: '*' }); s.tokens.push(t); return ok({ ...t, value: `made-up-${b.name}-${hex(8)}` }); } }],
    [/^\/tokens\/([^/]+)$/, { DELETE: (u, b, [, id]) => { s.tokens = s.tokens.filter((t) => t.id !== id); return ok({}); } }],
    [/^\/builds\/tokens$/, { GET: (u) => paged(s.buildTokens, u), POST: (u, b) => add(s.buildTokens, { build_token_name: b.build_token_name, build_token_uuid: randomUUID() }) }],
    [/^\/builds\/workers$/, { POST: (u, b) => { s.builds.set(b.script_tag, b); return ok(b); } }],
    [/^\/builds\/workers\/([^/]+)$/, { GET: (u, b, [, tag]) => (s.builds.has(tag) ? ok(s.builds.get(tag)) : no(404, 12000)), PATCH: (u, b, [, tag]) => { Object.assign(s.builds.get(tag).production_settings, b.production_settings); return ok({}); } }],
    [/^\/builds\/workers\/([^/]+)\/builds$/, { POST: (u, b, [, tag]) => { s.started.push(s.workers.find((w) => w.id === tag).name); s.branches.push(b.branch); return ok({}); } }],
  ];
  s.fetchImpl = async (href, init = {}) => {
    const url = new URL(href);
    if (url.host === 'api.github.com') { const sha = url.pathname.startsWith('/repos/teamwain/teamwain/commits/v') ? { sha: COMMIT } : github[url.pathname.slice('/repos/'.length)]; return sha ? Response.json(sha) : new Response('{}', { status: 404 }); }
    if (url.host.endsWith('.workers.dev')) { const part = url.host.split('.')[0]; return s.outside?.(part) ?? (part === 'people-gate' ? Response.json({ keys: [] }) : new Response(null, { status: 302, headers: { Location: `https://${s.team}/login` } })); }
    assert.equal(url.host, 'api.cloudflare.com', href); assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
    const path = url.pathname.replace('/client/v4', '').replace(new RegExp(`^/accounts/${ACCOUNT}(?=/)`), '');
    s.log.push(`${init.method} ${path}`);
    if (s.refuse?.(init.method, path)) return no(403, 9109);
    for (const [re, on] of routes) { const m = re.exec(path); if (m && on[init.method]) return on[init.method](url, init.body ? JSON.parse(init.body) : undefined, m, init.headers); }
    throw new Error(`the made-up Cloudflare does not know ${init.method} ${path}`);
  };
  s.run = async (cmd, args, { env }) => {
    assert.deepEqual([cmd, args[0], env.CLOUDFLARE_API_TOKEN, env.CLOUDFLARE_ACCOUNT_ID], ['npx', '--yes', TOKEN, ACCOUNT]); assert.match(args[1], /^wrangler@\d+\.\d+\.\d+$/);
    const step = args.slice(2).join(' '); s.log.push(`wrangler ${step}`);
    if (args[2] === 'deploy') s.deployed.push({ gate: 'people-gate', core: 'company-core', admin: 'people-admin', desk: 'company-desk' }[/wrangler\.(\w+)\.toml/.exec(step)[1]]);
    return s.breaks?.(step) ? { code: 1, log: `bad things\n${env.CLOUDFLARE_API_TOKEN}\nthe end` } : { code: 0, log: '' };
  };
  s.changed = () => s.log.filter((l) => !l.startsWith('GET') && !/\/query$/.test(l));
  return s;
}
