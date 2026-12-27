#!/usr/bin/env node
// Takes the copies of data from the cloud of the company to its own server (T103c, #1203). Run it by a timer of the server, once an hour is enough. The server asks, nothing is opened into the company.
// One file without any packages: copy it to the server, Node.js 22 is enough. The values come from the file `company-server.env` made by `teamwain office setup --server`:
// node --env-file=company-server.env pull-backups.mjs <folder>
// OFFICE_URL = the address of the administration, OFFICE_ID and OFFICE_SECRET = the machine sign-in.
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const KEY = /^[0-9a-f]{64}\/\d{4}-\d\d-\d\d-\d{1,12}\.sql$/;

/** @returns {Promise<number>} how many copies are new here. A file is called finished only after its fingerprint is right, and only then the cloud hears "I have it". */
export async function pull(folder, { url, id, secret, get = fetch, say = console.log }) {
  if (URL.parse(url)?.protocol !== 'https:') throw new Error('OFFICE_URL must start with https://');
  const ask = async (path, method = 'GET') => {
    const res = await get(new URL(path, url).href, { method, redirect: 'manual', headers: { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret, Origin: new URL(url).origin }, signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error(`the cloud answered ${res.status}${[302, 401, 403].includes(res.status) ? ': the machine sign-in is not valid' : ''}`);
    return res;
  };
  let taken = 0;
  for (const b of await (await ask('/server/backups')).json()) {
    if (!KEY.test(b.key) || !Number.isInteger(b.id)) throw new Error('the cloud named a file in an unexpected way');
    const to = join(resolve(folder), dirname(b.key), basename(b.key));
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    const { bavail, bsize } = statfsSync(dirname(to));
    if (bavail * bsize < 2 * b.size) throw new Error('not enough room on the disk');
    const bytes = Buffer.from(await (await ask(`/server/backups/${b.id}`)).arrayBuffer());
    if (bytes.length !== b.size || (b.sha256 && createHash('sha256').update(bytes).digest('hex') !== b.sha256)) throw new Error(`${b.key} did not arrive whole`);
    writeFileSync(`${to}.part`, bytes, { mode: 0o600 });
    try { renameSync(`${to}.part`, to); } catch (e) { rmSync(`${to}.part`, { force: true }); throw e; }
    await ask(`/server/backups/${b.id}`, 'POST');
    say(`✅ ${b.key} (${bytes.length} bytes)`);
    taken += 1;
  }
  return taken;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { OFFICE_URL: url, OFFICE_ID: id, OFFICE_SECRET: secret } = process.env, [folder] = process.argv.slice(2);
  if (!folder || !url || !id || !secret) { console.error('usage: OFFICE_URL=… OFFICE_ID=… OFFICE_SECRET=… node pull-backups.mjs <folder>'); process.exit(2); }
  try { console.log(`new copies: ${await pull(folder, { url, id, secret })}`); } catch (e) { console.error(`❌ ${e.message}`); process.exit(1); }
}
