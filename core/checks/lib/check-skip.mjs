// Ported from <upstream> scripts/lib/check-skip.mjs (generic part) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// DLUH-102 (#1225): switches `--no-sibling` / `--no-emulator`.
//   • parseSkipArgs — an unknown form (`--no-sibling=1`, `--no-siblings`) is an error, not a silent "nothing".
//   • skipLine      — the line "SKIPPED (--no-sibling: N checks)".
//   • needsSiblings  — a missing sibling repo is an error only when something that RUNS needs it.
//   • partialRun    — a partial run (either switch) never writes or reads the gate stamp.
// Not ported (project-specific, → example only): the narrower jest check `functions jest (sady čtoucí scripts/)` and its `--jest-scripts` command.

const SKIP_FLAGS = { '--no-sibling': 'noSibling', '--no-emulator': 'noEmulator' };

/** `--no-sibling` / `--no-emulator` → { noSibling, noEmulator }. Jiný přepínač začínající `--no-s…` / `--no-e…` s chybným tvarem = výjimka. */
export function parseSkipArgs(argv) {
  const out = { noSibling: false, noEmulator: false };
  for (const a of argv) {
    if (a in SKIP_FLAGS) { out[SKIP_FLAGS[a]] = true; continue; }
    if (/^--no-(sibling|emulator)/.test(a)) throw new Error(`neznámý tvar přepínače: ${a} (platí jen --no-sibling a --no-emulator, bez hodnoty)`);
  }
  return out;
}

/** Částečný běh = vynechán sourozenec nebo emulátor → razítko ani cache. */
export const partialRun = (skip) => Boolean(skip?.noSibling || skip?.noEmulator);

/** Řádek o vynechané části běhu. */
export const skipLine = (label, flag, count) => `\n── ${label} ── PŘESKOČENO (${flag}: ${count} kontrol)`;

/** Does anything that RUNS need the sibling repos? Sourozenec ano (bez `--no-sibling`), emulátor ano (mimo `--docs-only` a bez `--no-emulator`). */
export const needsSiblings = (skip, docsOnly = false) => !skip.noSibling || (!docsOnly && !skip.noEmulator);

/** Text oblastí do výpisu: `--areas=all` = `null` (POUCENI(#1225): `null.join` shodil běh `--areas=all`, jakmile se kontrola „jen s --areas“ vynechala i při `all`). */
export const areasLabel = (areas) => (areas === null ? 'all' : areas.join(','));

/** Sloupce `--list` pro kontrolu vynechanou přepínačem: `\t<oblasti>\tskipped (--no-…)`. */
export const listSkipped = (flag, areasText = '-') => `\t${areasText}\tskipped (${flag})`;
