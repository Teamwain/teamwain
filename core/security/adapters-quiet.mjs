// core/security/adapters-quiet.mjs - loads the adapters for a CLI whose stdout is data (`--json`): the contract probe of the notify adapter prints
// a line, which must not end up in the JSON. Output of the load is dropped; errors still propagate.
import { loadAdapters } from '#core/adapters/load.mjs';

export async function loadAdaptersQuiet(config) {
  const log = console.log;
  console.log = () => {};
  try { return await loadAdapters(config); } finally { console.log = log; }
}
