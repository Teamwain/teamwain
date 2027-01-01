// One pass of the command channel of the bot (T2l4; the general part of `pollOnce` of the chat-bot module of <upstream> scripts/ops/lib/, see docs/rozhodnuti/T2l4-stav-ovladani.md; @ 8de3c4039e59f2457559709d3d91b41a889656c7, UPSTREAM.md).
// The core does not know the chat service: `notify.poll({ offset })` (optional capability of a notify adapter) returns ONLY messages of an authorised sender and the cursor to store;
// `notify.send(text, { silent })` delivers the replies. Veto / unveto are written BEFORE the cursor moves - a crash in between repeats the veto (repeating is harmless), it is never lost.
// Fail closed: a missing capability, a failed poll or an unreadable control file = no change, one line for the journal. Never throws.
import { processCommands, readControl, vetoReply, writeControl } from './dispatch-control.mjs';
import { redactSecrets } from '#core/redact/index.mjs';

/**
 * @param {{ notify: channel of notify-channel.mjs { poll?, send, redact? }, controlFile: string, now: Date, stav: Function, strop?: object, pojistka?: object, tempo?: object, onVeto?: Function, onUnveto?: Function }} p
 * @returns {Promise<{ replies: number, ignored: number, lines: string[] }>}
 */
export async function pollStep({ notify, controlFile, now, stav, strop, pojistka = null, tempo = null, onVeto = null, onUnveto = null }) {
  if (typeof notify?.poll !== 'function') return { replies: 0, ignored: 0, lines: ['příkazy bota: kanál notify neumí poll — příkazy se nečtou (nic se nemění)'] };
  const redact = typeof notify.redact === 'function' ? notify.redact : (s) => redactSecrets(s);
  try {
    const control = readControl(controlFile);
    const got = await notify.poll({ offset: control.offset ?? 0 });
    if (got?.ok !== true) return { replies: 0, ignored: 0, lines: [`příkazy bota: ${redact(String(got?.error ?? 'poll selhal')).slice(0, 160)} — nic se nemění`] };
    const r = processCommands(got.items, control, { now, stav, nextOffset: got.nextOffset, ignored: got.ignored, ...(strop ? { strop } : {}), pojistka, tempo });
    for (const n of r.vetoes) r.replies.push(await vetoReply(n, onVeto, false, redact));
    for (const n of r.unvetoes) r.replies.push(await vetoReply(n, onUnveto, true, redact));
    writeControl(controlFile, r.control);
    const lines = [];
    for (const text of r.replies) {
      const sent = await notify.send(text, { silent: false, attention: 'info' }); // an answer to the person's own command never rings
      if (sent?.sent !== true) lines.push(`příkazy bota: odpověď se neodeslala (${redact(String(sent?.error ?? sent?.reason ?? '?')).slice(0, 80)})`);
    }
    return { replies: r.replies.length, ignored: r.ignored, lines };
  } catch (err) { return { replies: 0, ignored: 0, lines: [`příkazy bota: ${redact(String(err?.message ?? err)).slice(0, 160)} — nic se nemění`] }; }
}
