// T14g2 (#348): runs tests/rls.sql against a REAL Postgres.
//   node templates/backend-supabase/tests/run-rls.mjs
//       -> starts a throw-away local Postgres (unix socket only, no network port, temp dir),
//          applies stub-auth.sql + the migrations + seed.sql, runs rls.sql, deletes everything.
//   node templates/backend-supabase/tests/run-rls.mjs --url postgresql://postgres:postgres@127.0.0.1:54322/postgres
//       -> runs rls.sql against YOUR local `supabase start` (migrations already applied by it).
//          Refuses any host other than localhost: tests never touch a remote project.
// No Docker needed for the first mode: only the Postgres server binaries (initdb, pg_ctl, psql).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const HERE = import.meta.dirname;
const TEMPLATE = join(HERE, '..');
export const files = {
  stub: join(HERE, 'stub-auth.sql'),
  tests: join(HERE, 'rls.sql'),
  seed: join(TEMPLATE, 'supabase', 'seed.sql'),
  migrationsDir: join(TEMPLATE, 'supabase', 'migrations'),
};
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export const migrationSql = () =>
  readdirSync(files.migrationsDir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(join(files.migrationsDir, f), 'utf8')).join('\n');

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });

/** Directory with initdb, pg_ctl and psql, or null when no local Postgres server is installed. */
export function findPostgresBin() {
  // TEAMWAIN_PG_BIN overrides the search (empty value = pretend there is no Postgres; used to test the skip path).
  if (process.env.TEAMWAIN_PG_BIN !== undefined) return process.env.TEAMWAIN_PG_BIN && ['initdb', 'pg_ctl', 'psql'].every((b) => existsSync(join(process.env.TEAMWAIN_PG_BIN, b))) ? process.env.TEAMWAIN_PG_BIN : null;
  const candidates = [];
  const pgConfig = run('pg_config', ['--bindir']);
  if (pgConfig.status === 0) candidates.push(pgConfig.stdout.trim());
  const root = '/usr/lib/postgresql';
  if (existsSync(root)) candidates.push(...readdirSync(root).sort((a, b) => Number(b) - Number(a)).map((v) => join(root, v, 'bin')));
  for (const dir of candidates) if (['initdb', 'pg_ctl', 'psql'].every((b) => existsSync(join(dir, b)))) return dir;
  return null;
}

/** A host is "local" when it is localhost or a unix socket directory; anything else is refused. */
export function assertLocalUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('--url is not a valid postgresql:// URL'); }
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error('--url must start with postgresql://');
  const host = u.hostname || u.searchParams.get('host') || '';
  if (host && !LOCAL_HOSTS.has(host) && !host.startsWith('/')) throw new Error(`refusing to run against non-local host "${host}": RLS tests only run on your own computer`);
  return url;
}

/** Throw-away cluster. Postgres refuses to run as root, so as root every call goes through `runuser -u postgres`. */
export function createCluster(bin) {
  const asRoot = process.getuid?.() === 0;
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-pg-'));
  const data = join(dir, 'data');
  if (asRoot) { chmodSync(dir, 0o755); run('chown', ['postgres', dir]); }
  const wrap = (cmd, args) => (asRoot ? run('runuser', ['-u', 'postgres', '--', cmd, ...args]) : run(cmd, args));
  const must = (r, what) => { if (r.status !== 0) throw new Error(`${what} failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`); return r; };
  must(wrap(join(bin, 'initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8']), 'initdb');
  // unix socket only: listen_addresses is empty, so nothing is reachable over the network.
  must(wrap(join(bin, 'pg_ctl'), ['-D', data, '-w', '-l', join(dir, 'pg.log'), '-o', `-c listen_addresses='' -c unix_socket_directories='${dir}' -c fsync=off`, 'start']), 'pg_ctl start');
  const psqlBase = ['-h', dir, '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1'];
  return {
    dir,
    /** Runs a psql command; `input` is fed on stdin. Returns { status, out } (stdout+stderr: notices go to stderr). */
    psql(db, { input, file, args = [] }) {
      const a = [...psqlBase, '-d', db, ...args, ...(file ? ['-f', file] : [])];
      const r = asRoot ? run('runuser', ['-u', 'postgres', '--', join(bin, 'psql'), ...a], { input }) : run(join(bin, 'psql'), a, { input });
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    },
    /** A fresh database with stub auth, the migrations and (optionally) the seed applied. */
    newDb(name, { migration = migrationSql(), seed = false } = {}) {
      must(wrap(join(bin, 'psql'), [...psqlBase, '-d', 'postgres', '-c', `create database ${name}`]), 'create database');
      for (const input of [readFileSync(files.stub, 'utf8'), migration, ...(seed ? [readFileSync(files.seed, 'utf8')] : [])]) {
        const r = this.psql(name, { input });
        if (r.status !== 0) throw new Error(`applying SQL to ${name} failed: ${r.out.trim().slice(0, 400)}`);
      }
      return name;
    },
    stop() {
      wrap(join(bin, 'pg_ctl'), ['-D', data, '-m', 'immediate', 'stop']);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Runs rls.sql in `db`; ok = every scenario passed. */
export function runRlsTests(cluster, db) {
  const r = cluster.psql(db, { file: files.tests });
  return { ok: r.status === 0 && r.out.includes('ALL RLS TESTS PASSED'), output: r.out };
}

async function main() {
  const urlIdx = process.argv.indexOf('--url');
  if (urlIdx !== -1) {
    const url = assertLocalUrl(process.argv[urlIdx + 1] ?? '');
    const bin = findPostgresBin();
    const r = run(bin ? join(bin, 'psql') : 'psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', files.tests], { encoding: 'utf8' });
    process.stdout.write(`${r.stdout}${r.stderr}`);
    process.exit(r.status ?? 1);
  }
  const bin = findPostgresBin();
  if (!bin) { console.error('No local Postgres server found (need initdb, pg_ctl, psql). Install postgresql, or use `supabase start` and pass --url.'); process.exit(2); }
  const cluster = createCluster(bin);
  try {
    const db = cluster.newDb('rls_test', { seed: true });
    const res = runRlsTests(cluster, db);
    process.stdout.write(res.output);
    process.exit(res.ok ? 0 : 1);
  } finally {
    cluster.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e.message); process.exit(1); });
