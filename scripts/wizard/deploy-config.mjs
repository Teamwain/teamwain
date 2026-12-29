#!/usr/bin/env node
// scripts/wizard/deploy-config.mjs — T28h (#476): fills the `SET_<NAME>` placeholders of worker/wrangler.toml from environment variables (the repository VARIABLES in the
// deploy-worker workflow), so nobody edits the file by hand. A missing or unsafe value stops BEFORE any deploy; the message names the variable, never its value.
//   node scripts/wizard/deploy-config.mjs worker/wrangler.toml     (reads process.env, rewrites the file, prints names only)
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The placeholders of wrangler.toml, one repository variable each, BUILD_* from public-check.mjs (a single source; a test keeps it equal to the file). */
export const CONFIG_VARS = Object.freeze(['WIZARD_ORIGIN', 'WIZARD_URL', 'WORKER_ORIGIN', 'GH_APP_ID', 'GH_APP_CLIENT_ID', 'GH_APP_SLUG', 'KV_NAMESPACE_ID', 'BUILD_VERSION', 'BUILD_COMMIT', 'BUILD_PUBLIC']);
/** A value is written into a TOML string and into a URL: no whitespace, control characters, quotes or backslashes (a newline or a quote would break out of the string). */
const SAFE_VALUE = /^[^\s"'\\\u0000-\u001f\u007f]{1,300}$/;

/** T61: optional own domain of the Worker (not a placeholder of the file): a bare lower-case hostname equal to the host of WORKER_ORIGIN. */
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** @returns {string} the `routes` line for WORKER_DOMAIN, or '' when it is unset. @throws {Error} naming WORKER_DOMAIN (never the value) */
function domainRoutes(env) {
  const d = env.WORKER_DOMAIN;
  if (d === undefined || d === '') return '';
  if (!HOSTNAME.test(d)) throw new Error('WORKER_DOMAIN must be a bare lower-case hostname (no scheme, port or path)');
  let host = '';
  try { host = new URL(env.WORKER_ORIGIN).hostname; } catch { /* reported below */ }
  if (host !== d) throw new Error('WORKER_DOMAIN must equal the host of WORKER_ORIGIN');
  return `routes = [{ pattern = "${d}", custom_domain = true }]\n`;
}

/** T73h (#843), T86b4 (#977): optional switches (`on` | `off`, unset = off as in the file). @throws {Error} naming the switch (never the value) */
function withSwitch(toml, env, name) {
  const v = env[name];
  if (v === undefined || v === '' || v === 'off') return toml;
  if (v !== 'on') throw new Error(`${name} must be exactly on or off`);
  const off = new RegExp(`^${name} = "off"$`, 'm');
  if (!off.test(toml)) throw new Error(`wrangler.toml has no ${name} = "off" line to switch on`);
  return toml.replace(off, `${name} = "on"`);
}

const D1_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** T92n (#1042): INVITES = on needs its database. Switched off with INVITES_D1_ID still set, the binding stays: the regular check goes on deleting what the privacy policy promises (T92v, #1079). A deploy that never had the database works without it. @throws {Error} naming the variable (never the value) */
function withInvites(toml, env) {
  const out = withSwitch(toml, env, 'INVITES');
  if (env.INVITES !== 'on' && !env.INVITES_D1_ID) return out;
  if (!D1_ID.test(env.INVITES_D1_ID ?? '')) throw new Error(`${env.INVITES === 'on' ? 'INVITES is on, but ' : ''}INVITES_D1_ID is not the id of a D1 database`);
  return `${out.trimEnd()}\n\n[[d1_databases]]\nbinding = "INVITES_DB"\ndatabase_name = "teamwain-invites"\ndatabase_id = "${env.INVITES_D1_ID}"\nmigrations_dir = "migrations"\n`;
}

/**
 * @param {string} toml  content of wrangler.toml
 * @param {Record<string, string | undefined>} env  values by variable name
 * @returns {{ toml: string, filled: string[] }}
 * @throws {Error} naming every missing / unsafe variable (names only, no values)
 */
export function fillConfig(toml, env) {
  const missing = CONFIG_VARS.filter((n) => typeof env[n] !== 'string' || env[n] === '');
  const unsafe = CONFIG_VARS.filter((n) => !missing.includes(n) && !SAFE_VALUE.test(env[n]));
  if (missing.length || unsafe.length) {
    const parts = [];
    if (missing.length) parts.push(`missing variable(s): ${missing.join(', ')}`);
    if (unsafe.length) parts.push(`unsafe value (space, newline, quote or backslash) in: ${unsafe.join(', ')}`);
    throw new Error(parts.join('; '));
  }
  let out = ['HANDOVER', 'DESK'].reduce((text, name) => withSwitch(text, env, name), withInvites(toml, env));
  const routes = domainRoutes(env);
  if (routes) {
    if (!/^workers_dev = .*$/m.test(out)) throw new Error('wrangler.toml has no workers_dev line to put routes after');
    out = out.replace(/^workers_dev = .*\n/m, (line) => line + routes);
  }
  const filled = [];
  for (const name of CONFIG_VARS) {
    const token = `"SET_${name}"`;
    if (!out.includes(token)) continue;
    out = out.split(token).join(`"${env[name]}"`); // split/join: a value like `$&` is written literally
    filled.push(name);
  }
  const left = [...new Set(out.match(/SET_[A-Z0-9_]+/g) ?? [])];
  if (left.length) throw new Error(`placeholder(s) without a variable: ${left.join(', ')}`);
  return { toml: out, filled };
}

/**
 * T24f (#570, audit S6): `https://<owner>.github.io` is ONE origin for every GitHub Pages site of the owner, so the Worker's CORS / Origin check would accept all of them.
 * Not an error (the session is a Bearer token the wizard page alone receives; see SECURITY.md), only a warning that points to an own domain (docs/domena.md).
 * @returns {string[]} warnings (names only, never values)
 */
export function originWarnings(env) {
  let host = '';
  try { host = new URL(String(env.WIZARD_ORIGIN ?? '')).hostname; } catch { return []; }
  return /(^|\.)github\.io$/i.test(host) ? ['WIZARD_ORIGIN is a shared github.io origin: every Pages site of the owner passes the Worker origin check; use an own domain for the wizard (docs/domena.md)'] : [];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node scripts/wizard/deploy-config.mjs <wrangler.toml>'); process.exit(2); }
  try {
    const { toml, filled } = fillConfig(readFileSync(file, 'utf8'), process.env);
    writeFileSync(file, toml);
    for (const w of originWarnings(process.env)) console.log(`::warning::${w}`);
    console.log(`wrangler.toml: filled ${filled.join(', ')}`); // names only
  } catch (e) {
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
