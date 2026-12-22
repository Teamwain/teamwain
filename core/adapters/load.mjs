// Resolve config.adapters to adapter modules under adapters/<type>-<name>/index.mjs. Fail closed on any problem.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ADAPTER_TYPES, assertDeployAdapter, assertApproveAdapter, assertNotifyAdapter, assertSessionsAdapter, assertBuildAdapter,
  probeDeployAdapter, probeApproveAdapter, probeNotifyAdapter, probeSessionsAdapter, probeBuildAdapter,
} from './contract.mjs';

export const ADAPTERS_DIR = resolve(import.meta.dirname, '..', '..', 'adapters');
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

const CHECKS = {
  deploy: [assertDeployAdapter, probeDeployAdapter],
  approve: [assertApproveAdapter, probeApproveAdapter],
  notify: [assertNotifyAdapter, probeNotifyAdapter],
  sessions: [assertSessionsAdapter, probeSessionsAdapter],
  build: [assertBuildAdapter, probeBuildAdapter],
};
/** Adapter types that were added after the first contract: a config without them gets the inert default (existing projects keep working). */
const TYPE_DEFAULTS = { sessions: 'none', build: 'none' };

async function loadOne(type, name, dir, config) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new Error(`adapters.${type}: invalid adapter name ${JSON.stringify(name)}`);
  const file = resolve(dir, `${type}-${name}`, 'index.mjs');
  let mod;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (e) {
    throw new Error(`adapters.${type}: cannot load adapter "${name}" (${file}): ${e.message}`);
  }
  const [assertFn, probeFn] = CHECKS[type];
  // An adapter that needs the project config (adapterOptions, names of environment variables) exports `create(config)`; the others export a ready `default`.
  const adapter = assertFn(typeof mod.create === 'function' ? mod.create(config) : mod.default, name);
  await probeFn(adapter);
  return adapter;
}

/** @param config parsed teamwain.config.json; @returns {{deploy, approve, notify, sessions, build}} verified adapters */
export async function loadAdapters(config, { dir = ADAPTERS_DIR } = {}) {
  const wanted = config?.adapters;
  if (!wanted || typeof wanted !== 'object') throw new Error('config.adapters is missing');
  const out = {};
  for (const type of ADAPTER_TYPES) // An unset type added after the first contract = the built-in inert default (always from ADAPTERS_DIR, even when `dir` is a test stand-in directory).
    out[type] = wanted[type] === undefined && type in TYPE_DEFAULTS ? await loadOne(type, TYPE_DEFAULTS[type], ADAPTERS_DIR, config) : await loadOne(type, wanted[type], dir, config);
  return out;
}
