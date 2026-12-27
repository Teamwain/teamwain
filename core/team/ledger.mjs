// core/team/ledger.mjs — T8i (issue #229): the dispatch ledger for the usage section of `teamwain team`. READ ONLY, same guards as the Dispatcher (one O_NOFOLLOW descriptor, path inside the project).
// No file / unreadable / empty = `null` = "unknown" (the section says so); never an empty list that would look like "zero sessions".
import { ledgerFile } from '#core/dispatch/ledger-path.mjs';
import { readLedger } from '#core/dispatch/dispatch-ledger.mjs';

/** @returns {object[]|null} the rows of `files.dispatchLedger` of the project at `root`, or null */
export function readTeamLedger(config, root) {
  try {
    const rows = readLedger(ledgerFile(config, root));
    return rows.length > 0 ? rows : null;
  } catch { return null; }
}
