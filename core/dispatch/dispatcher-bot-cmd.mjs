// Ported from <upstream> scripts/ops/dispatcher.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) - `the bot command pass of the upstream loop`: one pass of the command channel of the bot (the `bot` subcommand of the loop; the CLI maps the upstream name onto it).
// Port change (T2l5): the chat service is behind the notify channel (notify-channel.mjs): `notify.poll` returns only the authorised sender's messages, `notify.send` delivers the replies; the credentials are the adapter's business
// (environment variables named in the config). Signed commands from the project's issue (commandsStep) run BEFORE the poll (one writer of the control file). Everything else 1:1.
// POUCENI(#947): always exit 0 - exit 1 would start the failure unit up to 60 times an hour (the pass runs every minute); an error is a journal line only.
import { ghClient } from '#core/github/gh.mjs';
import { commandsStep } from './dispatch-commands.mjs';
import { stropCeiling } from './dispatch-control.mjs';
import { pollStep } from './dispatch-poll.mjs';
import { askStep } from './limit-ask.mjs';
import { botUnveto, botVeto, retryVetoes } from './dispatch-veto-log.mjs';
import { loadCodeState } from './dispatch-sign.mjs';
import { ownerName } from './owner-names.mjs';
import { readLedger } from './dispatch-ledger.mjs';
import { tokensLine } from './token-watch.mjs';
import { readGithubToken, readJson, redactLine } from './dispatcher-io.mjs';
import { watchOf } from './dispatcher-tick.mjs';
import { actorStopStep } from './actor-stop.mjs';

/** @returns {Promise<number>} always 0 */
export async function botCmd(c, a, write, { notify, client: clientIn, makeClient } = {}) {
  if (!notify?.ok) { write('bot: kanál notify není k dispozici — nic se nečte'); return 0; }
  const redact = (s) => notify.redact(redactLine(s));
  // /veto (VETO-B2-3): b-reject is written with the existing PAT; an unreadable token = the veto is refused with ⚠️. Unwritten ones are repeated BEFORE new commands.
  let client = clientIn ?? null;
  if (!client) { try { client = makeClient ? makeClient() : ghClient({ token: readGithubToken(c.paths.githubToken), repo: c.cfg.repo }); } catch { client = null; } }
  const owner = ownerName({ names: c.names, actors: c.actors });
  try { for (const text of await retryVetoes({ client, now: a.now, vetoLog: c.files.vetoLog, owner })) await notify.send(text, { silent: false }); } catch (err) { write(`❌ bot (opakování veta): ${redact(err.message)}`); }
  const onVeto = (n) => botVeto({ client, n, now: a.now, state: loadCodeState(c.files.signState).state, vetoLog: c.files.vetoLog, owner });
  const onUnveto = (n) => botUnveto({ n, now: a.now, vetoLog: c.files.vetoLog });
  const strop = { def: c.wq.limits.maxParallelSessions, ceiling: stropCeiling(c.cfg) };
  try { for (const l of (await actorStopStep({ cfg: c.cfg, client, now: a.now, trust: c.trust ?? { actors: c.actors }, controlFile: c.files.control })).lines) write(l); } catch (err) { write(`❌ STOP: ${redact(String(err?.message ?? err))}`); } // T8g: STOP from any actor
  try { for (const l of (await commandsStep({ cfg: c.cfg, client, now: a.now, onVeto, onUnveto, strop, controlFile: c.files.control })).lines) write(l); } catch (err) { write(`❌ pulpit: ${redact(String(err?.message ?? err))}`); } // PULPIT-AKCE-3 #1713: signed commands from the issue BEFORE the poll
  const stav = () => {
    const w = readJson(c.files.watch);
    const fresh = tokensLine(watchOf(c.cfg, readLedger(c.files.ledger), a.now, { controlFile: c.files.control }), a.now);
    return `${String(w.stav ?? 'Teamwain: tick ještě neběžel').split('\n').filter((l) => !l.startsWith('Tokeny:')).join('\n')}\n${fresh}${w.ts ? `\n(poslední tick ${w.ts})` : ''}`;
  };
  try {
    const r = await pollStep({ notify, controlFile: c.files.control, now: a.now, stav, onVeto, onUnveto, strop });
    const q = await askStep({ notify, controlFile: c.files.control, now: a.now, tw: c.cfg.tokenWatch }); // #983
    for (const l of r.lines) write(l);
    if (r.replies || r.ignored || q.asked || q.error) write(`Bot: ${r.replies} odpovědí, ${r.ignored} zahozeno${q.asked ? ', dotaz na limit' : ''}${q.error ? `, dotaz selhal (${redact(q.error)})` : ''}`);
    return 0;
  } catch (err) { write(`❌ bot: ${redact(err.message)}`); return 0; }
}
