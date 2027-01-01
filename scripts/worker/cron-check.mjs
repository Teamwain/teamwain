#!/usr/bin/env node
// scripts/worker/cron-check.mjs — T284 (#1649): after a deploy, does Cloudflare have exactly the Cron Triggers of wrangler.toml? A missing one would fail in silence.
//   node scripts/worker/cron-check.mjs worker/wrangler.toml     (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID; only reads, prints the schedules, never the account or the token)
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const API = 'https://api.cloudflare.com/client/v4';
export const TRIES = 6;
export const WAIT_MS = 5000;

/** @returns {{ name: string, crons: string[] }} of a wrangler.toml. @throws {Error} when either is not there */
export function wanted(toml) {
  const name = /^name = "([^"]+)"/m.exec(toml)?.[1], list = /^\[triggers\]\s*\ncrons = (\[[^\]\n]*\])/m.exec(toml)?.[1];
  if (!name || !list) throw new Error('wrangler.toml has no name or no [triggers] crons');
  return { name, crons: JSON.parse(list) };
}

/** What is not the same: `missing` = only in the file, `extra` = only at Cloudflare. */
export const difference = (file, live) => ({ missing: file.filter((c) => !live.includes(c)), extra: live.filter((c) => !file.includes(c)) });

/** The schedules of the deployed Worker (developers.cloudflare.com/api: Workers, Schedules, Get). @throws {Error} with the status only */
export async function deployed({ fetch, token, account, name }) {
  const res = await fetch(`${API}/accounts/${encodeURIComponent(account)}/workers/scripts/${encodeURIComponent(name)}/schedules`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Cloudflare answered ${res.status}`);
  const list = (await res.json())?.result?.schedules;
  if (!Array.isArray(list)) throw new Error('Cloudflare gave no list of schedules');
  return list.map((s) => String(s?.cron));
}

/** A few tries: a change needs a moment to show. -> true = the same. */
export async function check({ toml, env, fetch, sleep, log }) {
  const { name, crons } = wanted(toml), show = (l) => l.join(' | ') || 'none';
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) { log('::error::CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID is missing'); return false; }
  let last = '';
  for (let n = 0; n < TRIES; n += 1) {
    if (n) await sleep(WAIT_MS);
    try {
      const { missing, extra } = difference(crons, await deployed({ fetch, token: env.CLOUDFLARE_API_TOKEN, account: env.CLOUDFLARE_ACCOUNT_ID, name }));
      if (!missing.length && !extra.length) { log(`Cron Triggers of ${name}: ${show(crons)}`); return true; }
      last = `not deployed: ${show(missing)}; not in wrangler.toml: ${show(extra)}`;
    } catch (e) { last = /^Cloudflare /.test(e?.message) ? e.message : 'Cloudflare could not be asked'; }
  }
  log(`::error::Smoke test of the Cron Triggers failed: ${last}`);
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ok = await check({ toml: readFileSync(process.argv[2], 'utf8'), env: process.env, fetch, sleep: (ms) => new Promise((done) => { setTimeout(done, ms); }), log: console.log });
  process.exit(ok ? 0 : 1);
}
