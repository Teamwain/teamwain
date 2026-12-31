// Shared helper of the T2l4 bot-command tests (ported from upstream scripts/ops/__tests__/dispatch-{prikazy,strop,tempo,pojistka}.test.mjs).
// Parity note: upstream `processUpdates` took raw chat updates and itself dropped messages from a foreign sender / a group. In the port the sender check is the ADAPTER's
// (the bot test of the notify adapter, bot.test.mjs: `authorized`, `pollUpdates`) and the core only gets the items of the authorised sender plus the number of dropped ones.
// `msg(text, { from, type, chat })` keeps the upstream call shape; `processUpdates` below drops what the adapter would drop (and counts it as `ignored`), then runs the core.
import { processCommands } from '../dispatch-control.mjs';

export const ME = 4242;

/** A message as the tests of the commands build it; `foreign` marks what the adapter drops (other sender, a group chat). */
export const msg = (text, o = {}) => ({ id: o.id ?? 1, text, date: 1, foreign: (o.from !== undefined && o.from !== (o.me ?? ME)) || (o.type !== undefined && o.type !== 'private') });

/** `processUpdates(updates, control, { allowedId, now, stav, strop, pojistka, tempo })` of the upstream tests, over the core. */
export function processUpdates(updates, control, { allowedId: _ignored, ...opts }) {
  const kept = updates.filter((u) => !u.foreign);
  return processCommands(kept.map(({ foreign: _f, ...item }) => item), control, { ...opts, ignored: updates.length - kept.length });
}
