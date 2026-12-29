// T5e: what `teamwain init --build <name>` writes. Generic: the placeholders are DATA of the adapter (adapters/build-<name>/starter.json), core knows no build service by name.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADAPTERS_DIR } from '#core/adapters/load.mjs';

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

const starterFile = (name, dir) => join(dir, `build-${name}`, 'starter.json');

/** `true` for an installed build adapter that ships a starter (`none` ships none: it needs no options). */
export function buildAdapterKnown(name, dir = ADAPTERS_DIR) {
  return typeof name === 'string' && NAME_RE.test(name) && existsSync(starterFile(name, dir));
}

/** @returns {{ adapterOptions: object }} the placeholder options of the adapter (throws when it is unknown) */
export function buildStarter(name, dir = ADAPTERS_DIR) {
  if (!buildAdapterKnown(name, dir)) throw new Error(`unknown build adapter: ${JSON.stringify(name)}`);
  return JSON.parse(readFileSync(starterFile(name, dir), 'utf8'));
}
