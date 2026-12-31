// A made-up Cloudflare account for the setup of the office (T103j, #1203): it keeps what was made, refuses what the real one refuses, and writes down the order. Nothing goes out.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const TOKEN = 'made-up-setup-key-0123456789', DEPLOY = 'made-up-deploy-key-0123456789', ACCOUNT = 'c'.repeat(32), ADMIN = 'owner@acme.example', COMMIT = 'f'.repeat(40);
const RIGHTS = ['Workers Scripts Read', 'Workers Scripts Write', 'D1 Write', 'Account Settings Read'];
const hex = (n, text = randomUUID()) => createHash('sha256').update(text).digest('hex').slice(0, n);
const MIGRATIONS = new URL('../../../templates/starter-app/web-internal-people/migrations/', import.meta.url);

export function fakeCloudflare({ accounts = [{ id: ACCOUNT, name: 'Acme s.r.o.' }], team = 'acme.cloudflareaccess.com', sub = 'acme', storage = true, idps = [], refuse = null, github = { 'acme/stock': { id: 7, owner: { id: 9, login: 'acme' }, name: 'stock' } } } = {}) {
  const s = { log: [], d1: [], r2: [], rules: new Map(), files: new Map(), workers: [], idps: [...idps], policies: [], apps: [], machines: [], tokens: [], buildTokens: [], builds: new Map(), secrets: new Map(), sub, team, storage, refuse, deployed: [], started: [], branches: [], full: new Set(), apart: false, texts: false, people: new Map([[TOKEN, { id: hex(32, TOKEN) }], [DEPLOY, { id: hex(32, DEPLOY) }]]), ran: new Map(), slow: 0 }; // `full` = Workers somebody else put out, `texts` = D1 gets every parameter as a text (its documentation says so), `apart` = the app of Cloudflare is not in the organization on GitHub, `people` = keys of persons (`gone`, `elsewhere`, `wide` = an older key of the setup, `more` = addresses it really sees, `odd` = an address with a number of its own, `blind` = the key of the setup without the right to the locks: their lists are empty), `ran` = the deploys, `slow` = how many looks before one ends
  const sqlite = new Map(), ok = (result, info) => Response.json({ success: true, errors: [], result, ...(info ? { result_info: info } : {}) }), no = (status, code = 1000) => Response.json({ success: false, errors: [{ code, message: TOKEN }] }, { status });
  const whole = (a) => ({ ...a, policies: a.policies.map((p) => ({ ...s.policies.find((x) => x.id === p.id), ...p })) }); // Cloudflare gives the rules of a lock with what is in them
  s.sql = (id) => { if (!sqlite.has(id)) { const db = new DatabaseSync(':memory:'); if (s.d1.find((d) => d.uuid === id)?.name === 'people') for (const f of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8')); sqlite.set(id, db); } return sqlite.get(id); };
  const add = (list, item) => { list.push(item); return ok(item); };
  const paged = (list, url) => { const page = Number(url.searchParams.get('page') ?? 1), size = Number(url.searchParams.get('per_page') ?? 20); return ok(list.slice((page - 1) * size, page * size), { page, total_count: list.length }); };
  const tooLong = (b) => (b.production_settings?.deploy_command ?? '').length > 512; // the real one says only "Invalid request body" (27. 12. 2026)
  // as the OpenAPI says (27. 12. 2026): a secret variable comes back as `null`, a change keeps what it does not name, `null` deletes
  const seen = (build) => { const b = structuredClone(build); for (const v of Object.values(b.production_settings?.environment_variables ?? {})) if (v.is_secret) v.value = null; return b; };
  const change = (now, { environment_variables: vars, ...b } = {}) => { Object.assign(now, b); if (vars) now.environment_variables = Object.fromEntries(Object.entries({ ...now.environment_variables, ...vars }).filter(([, v]) => v !== null)); };
  const routes = [
    [/^\/accounts$/, { GET: (u) => paged(accounts, u) }],
    [/^\/access\/organizations$/, { GET: () => (s.team ? ok({ auth_domain: s.team }) : no(404)) }],
    [/^\/workers\/subdomain$/, { GET: () => (s.sub ? ok({ subdomain: s.sub }) : no(404)), PUT: (u, b) => { s.sub = b.subdomain; return ok(b); } }],
    [/^\/d1\/database$/, { GET: (u) => paged(s.d1.filter((d) => d.name.includes(u.searchParams.get('name') ?? '')), u), POST: (u, b) => { assert.equal(b.jurisdiction, 'eu', 'data stay in the EU'); return add(s.d1, { name: b.name, uuid: randomUUID() }); } }],
    [/^\/d1\/database\/([^/]+)\/query$/, { POST: (u, b, [, id]) => { const db = s.sql(id), all = (b.batch ?? [b]).map(({ sql, params }) => [sql, db.prepare(sql), s.texts ? params.map((v) => (v === null ? v : String(v))) : params]), go = () => all.map(([sql, stmt, params]) => ({ results: /^SELECT/i.test(sql) ? stmt.all(...params) : (stmt.run(...params), []) })); if (!b.batch) return ok(go()); db.prepare('BEGIN').run(); try { const out = go(); db.prepare('COMMIT').run(); return ok(out); } catch (e) { db.prepare('ROLLBACK').run(); throw e; } } }],
    [/^\/r2\/buckets(?:\/([^/]+))?$/, { GET: (u, b, [, name]) => (!s.storage ? no(403, 10042) : s.r2.includes(name) ? ok({ name }) : no(404)), POST: (u, b, m, headers) => { assert.equal(headers['cf-r2-jurisdiction'], 'eu'); s.r2.push(b.name); s.rules.set(b.name, [{ id: 'Default Multipart Abort Rule', enabled: true, conditions: { prefix: '' }, abortMultipartUploadsTransition: { condition: { type: 'Age', maxAge: 604_800 } } }]); return ok(b); } }],
    [/^\/r2\/buckets\/([^/]+)\/lifecycle$/, { GET: (u, b, [, name], headers) => { assert.equal(headers['cf-r2-jurisdiction'], 'eu'); return ok({ rules: s.rules.get(name) ?? [] }); }, PUT: (u, b, [, name], headers) => { assert.equal(headers['cf-r2-jurisdiction'], 'eu'); s.rules.set(name, b.rules); return ok({}); } }],
    [/^\/r2\/buckets\/([^/]+)\/objects$/, { GET: (u, b, [, name]) => ok((s.files.get(name) ?? []).slice(0, Number(u.searchParams.get('per_page') ?? 20)).map((key) => ({ key }))) }],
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
    [/^\/tokens\/permission_groups$/, { GET: () => ok(RIGHTS.map((name) => ({ id: hex(32, name), name, scopes: ['com.cloudflare.api.account'] })), { total_count: RIGHTS.length + 10 }) }],
    [/^\/tokens$/, { GET: (u) => paged(s.tokens, u), POST: (u, b) => { const t = { id: hex(32), name: b.name, rights: b.policies[0].permission_groups.map((g) => RIGHTS.find((r) => hex(32, r) === g.id)) }; assert.deepEqual(b.policies[0].resources, { [`com.cloudflare.api.account.${ACCOUNT}`]: '*' }); s.tokens.push(t); return ok({ ...t, value: `made-up-${b.name}-${hex(8)}` }); } }],
    [/^\/tokens\/([^/]+)$/, { DELETE: (u, b, [, id]) => { s.tokens = s.tokens.filter((t) => t.id !== id); return ok({}); } }],
    [/^\/builds\/tokens$/, { GET: (u) => paged(s.buildTokens, u), POST: (u, b) => { assert.ok(b.build_token_secret); s.buildTokens.push({ build_token_name: b.build_token_name, build_token_uuid: randomUUID(), cloudflare_token_id: b.cloudflare_token_id, owner_type: 'user' }); return ok(s.buildTokens.at(-1)); } }],
    [/^\/builds\/tokens\/([^/]+)$/, { DELETE: (u, b, [, id]) => { s.buildTokens = s.buildTokens.filter((t) => t.build_token_uuid !== id); return ok({}); } }],
    [/^\/builds\/builds\/([^/]+)$/, { GET: (u, b, [, id]) => { const r = s.ran.get(id); r.looks += 1; return ok({ build_uuid: id, ...(r.looks > s.slow ? { status: 'stopped', build_outcome: r.outcome } : { status: 'running', build_outcome: null }) }); } }],
    [/^\/builds\/workers$/, { POST: (u, b) => { if (tooLong(b)) return no(400, 12002); if (s.apart) return no(404, 8000008); s.builds.set(b.script_tag, b); return ok(b); } }],
    [/^\/builds\/workers\/([^/]+)$/, { GET: (u, b, [, tag]) => (s.builds.has(tag) ? ok(seen(s.builds.get(tag))) : no(404, 12000)), PATCH: (u, b, [, tag]) => { if (tooLong(b)) return no(400, 12002); change(s.builds.get(tag).production_settings, b.production_settings); if (b.previews_enabled !== undefined) s.builds.get(tag).previews_enabled = b.previews_enabled; return ok({}); } }],
    [/^\/builds\/workers\/([^/]+)\/builds$/, { POST: (u, b, [, tag]) => { s.started.push(s.workers.find((w) => w.id === tag).name); s.branches.push(b.branch);
      // as on the real one (27. 12. 2026): it starts with any key and ends in six seconds when it is not the living key of a person
      const key = s.buildTokens.find((t) => t.build_token_uuid === s.builds.get(tag).production_settings.build_token_uuid), id = randomUUID(); s.ran.set(id, { outcome: [...s.people.values()].some((p) => p.id === key?.cloudflare_token_id && !p.gone) ? 'success' : 'fail', looks: 0 }); return ok({ build_uuid: id }); } }],
  ];
  s.fetchImpl = async (href, init = {}) => {
    const url = new URL(href);
    if (url.host === 'api.github.com') { if (s.github) return s.github(url.pathname, init.headers); const sha = url.pathname.startsWith('/repos/teamwain/teamwain/commits/v') ? { sha: COMMIT } : github[url.pathname.slice('/repos/'.length)]; return sha ? Response.json(sha) : new Response('{}', { status: 404 }); }
    if (url.host.endsWith('.workers.dev')) { const part = url.host.split('.')[0]; return s.outside?.(part) ?? (part === 'people-gate' ? Response.json({ keys: [] }) : new Response(null, { status: 302, headers: { Location: `https://${s.team}/login` } })); }
    assert.equal(url.host, 'api.cloudflare.com', href); const bearer = init.headers.Authorization.slice('Bearer '.length), person = s.people.get(bearer);
    if (url.pathname === '/client/v4/user/tokens/verify') return person && !person.gone ? ok({ id: person.id, status: 'active' }) : no(401);
    if (person && bearer !== TOKEN) { // the key that puts out the apps is only looked at; every number as the real one gave it to a narrow key on 30. 12. 2026 (CH32)
      const at = url.pathname.replace(`/client/v4/accounts/${ACCOUNT}`, ''), get = init.method === 'GET'; if (person.elsewhere || person.gone || !get) return no(403, 9109);
      if (person.odd?.[at]) return no(person.odd[at]);
      if (person.wide || person.more?.includes(at)) return at !== '/r2/buckets' ? s.fetchImpl(href, { ...init, headers: { Authorization: `Bearer ${TOKEN}` } }) : s.storage ? ok({ buckets: s.r2.map((name) => ({ name })) }) : no(403, 10042);
      return { '/workers/subdomain': () => ok({ subdomain: s.sub }), '/workers/scripts': () => ok(s.workers.map((w) => ({ id: w.name }))), '/access/policies': () => ok([]), '/access/apps': () => ok([]), '/access/service_tokens': () => ok([]), '/access/organizations': () => no(403, 10000), '/d1/database': () => no(401, 10000), '/r2/buckets': () => no(403, 10000), '/builds/tokens': () => no(403, 10000) }[at]?.() ?? no(403, 9109);
    }
    assert.equal(bearer, TOKEN);
    const path = url.pathname.replace('/client/v4', '').replace(new RegExp(`^/accounts/${ACCOUNT}(?=/)`), '');
    s.log.push(`${init.method} ${path}`);
    if (s.blind && /^\/access\/(?:policies|apps|service_tokens)$/.test(path)) return init.method === 'GET' ? ok([]) : no(403, 10000);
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
