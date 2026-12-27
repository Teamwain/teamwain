// Ported from <upstream> scripts/release/lib/dispatch-inputs.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/dispatch-inputs.mjs — vstupy workflow_dispatch přímo z udalosti běhu ($GITHUB_EVENT_PATH), ne přes `env:` kroku.
//
// SHIP-B-2: GitHub vypisuje `env:` kroku do hlavičky logu ještě před `::add-mask::`, takže nonce předaný přes `env:` je v logu běhu čitelný
// pro kohokoli s právem číst logy (workflow v PR s github.token ho přečte, smaže běh a oživí starou žádost). Soubor události v logu není.
// Skript si nonce přečte tady a hned ho zamaskuje; do GITHUB_OUTPUT, souhrnu ani logu nesmí.
import { readFileSync } from 'node:fs';

/** Vstupy dispatche jako prostý objekt řetězců; bez souboru události (ruční běh skriptu, testy) prázdný objekt. */
export function readDispatchInputs(path = process.env.GITHUB_EVENT_PATH) {
  if (!path) return {};
  try {
    const inputs = JSON.parse(readFileSync(path, 'utf8'))?.inputs;
    if (!inputs || typeof inputs !== 'object') return {};
    return Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, String(v ?? '')]));
  } catch {
    return {};
  }
}
