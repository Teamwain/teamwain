#!/usr/bin/env node
// Takes the copies of data from the cloud of the company to its own server (T103c, #1203). Run it by a timer of the server, once an hour is enough. The server asks, nothing is opened into the company.
// One file without any packages: copy it to the server, Node.js 22 is enough. The values come from the file `company-server.env` made by `teamwain office setup --server`:
// node --env-file=company-server.env pull-backups.mjs <folder>
// OFFICE_URL = the address of the administration, OFFICE_ID and OFFICE_SECRET = the machine sign-in.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const KEY = /^[0-9a-f]{64}\/\d{4}-\d\d-\d\d-\d{1,12}\.sql$/;
const APP = /^[0-9a-f]{64}$/, OURS = /^(\d{4}-\d\d-\d\d)-(\d{1,12})\.sql(\.part)?$/, DAY = 86_400_000;
/** The same period as in the cloud (COPY_DAYS in src/retention.mjs; a test compares them). */
export const COPY_DAYS = 90;

/** Deletes copies older than COPY_DAYS, only files this script made (their names say so). The last whole copy of each app stays whatever its age. @returns {number} how many went */
export function clean(folder, { now = Date.now(), say = console.log } = {}) {
  const inside = (path) => { try { return readdirSync(path, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
  let gone = 0;
  for (const app of inside(resolve(folder)).filter((d) => d.isDirectory() && APP.test(d.name))) {
    const files = inside(join(resolve(folder), app.name)).filter((f) => f.isFile()).map((f) => OURS.exec(f.name)).filter(Boolean).map(([name, day, id, part]) => ({ name, id: Number(id), part: Boolean(part), end: Date.parse(day) + (COPY_DAYS + 1) * DAY })).filter((f) => Number.isFinite(f.end)); // the name has only the day, so the whole of it counts
    const last = files.filter((f) => !f.part).sort((a, b) => b.end - a.end || b.id - a.id)[0];
    for (const f of files) {
      if (f === last || !(f.end <= now)) continue;
      rmSync(join(resolve(folder), app.name, f.name));
      say(`🗑 ${app.name}/${f.name} (older than ${COPY_DAYS} days)`);
      gone += 1;
    }
  }
  return gone;
}

/** @returns {Promise<number>} how many copies are new here. A file is called finished only after its fingerprint is right, and only then the cloud hears "I have it". */
export async function pull(folder, { url, id, secret, get = fetch, say = console.log, now = Date.now() }) {
  if (URL.parse(url)?.protocol !== 'https:') throw new Error('OFFICE_URL must start with https://');
  const ask = async (path, method = 'GET') => {
    const res = await get(new URL(path, url).href, { method, redirect: 'manual', headers: { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret, Origin: new URL(url).origin }, signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error(`the cloud answered ${res.status}${[302, 401, 403].includes(res.status) ? ': the machine sign-in is not valid' : ''}`);
    return res;
  };
  let taken = 0, failed = false;
  try {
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
  } catch (e) { failed = true; throw e; } finally { // also when the cloud does not answer: the period does not wait for it
    try { clean(folder, { now, say }); } catch (e) {
      const why = `old copies were not deleted: ${e.message}`;
      if (!failed) throw new Error(why, { cause: e });
      say(`❌ ${why}`); // the first failure is the one to be thrown
    }
  }
  return taken;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { OFFICE_URL: url, OFFICE_ID: id, OFFICE_SECRET: secret } = process.env, [folder] = process.argv.slice(2);
  if (!folder || !url || !id || !secret) { console.error('usage: OFFICE_URL=… OFFICE_ID=… OFFICE_SECRET=… node pull-backups.mjs <folder>'); process.exit(2); }
  try { console.log(`new copies: ${await pull(folder, { url, id, secret })}`); } catch (e) { console.error(`❌ ${e.message}`); process.exit(1); }
}
