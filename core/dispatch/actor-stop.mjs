// core/dispatch/actor-stop.mjs — T8g (#222) step 3: STOP (andon) from anyone of trust.actors, resume only admins.
// A comment in the state issue (`commands.issue`) whose WHOLE text is `/teamwain pauza` (or `/teamwain stop`) by an actor (team.mjs › canStop) pauses the factory.
// Unsigned on purpose: a pause is the safe direction (a false pause stops work, it never ships anything). Resuming stays where it is today: the bot (the admin's chat)
// or a signed command of the pulpit (the admin's key) — an unsigned `/teamwain start` is ignored here. Never throws; one writer of control.json (the bot unit).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { canStop } from '#core/approval/team.mjs';
import { readControl, writeControl } from './dispatch-control.mjs';

export const STOP_TEXT = /^\/teamwain (?:pauza|stop)$/;
const SEEN_MAX = 200;
export const actorStopStatePath = (controlFile) => (typeof controlFile === 'string' && controlFile !== '' ? join(dirname(controlFile), 'actor-stop-state.json') : null);
const readSeen = (file) => { try { const s = JSON.parse(readFileSync(file, 'utf8')); return Array.isArray(s?.seen) ? s.seen.filter(Number.isSafeInteger) : []; } catch { return []; } };

/** @returns {Promise<{ lines: string[], paused: boolean }>} */
export async function actorStopStep({ cfg, client, now, trust, controlFile, stateFile = actorStopStatePath(controlFile), maxAgeMin = 60 }) {
  const c = cfg?.commands;
  if (c?.enabled !== true || !Number.isInteger(c.issue) || !client || !stateFile) return { lines: [], paused: false };
  const since = new Date(now.getTime() - maxAgeMin * 60_000).toISOString();
  let comments;
  try { comments = await client.call('GET', `/issues/${c.issue}/comments?since=${encodeURIComponent(since)}&per_page=100`); } catch { return { lines: ['STOP: komentáře stavového issue nejdou přečíst — nic se nemění'], paused: false }; }
  if (!Array.isArray(comments)) return { lines: [], paused: false };
  const seen = existsSync(stateFile) ? readSeen(stateFile) : [];
  const hits = comments.filter((cm) => Number.isSafeInteger(cm?.id) && !seen.includes(cm.id) && STOP_TEXT.test(String(cm?.body ?? '').trim()) && cm.created_at === cm.updated_at);
  const ok = hits.filter((cm) => canStop(cm.user?.login, trust));
  if (hits.length === 0) return { lines: [], paused: false };
  if (ok.length > 0) { const ctl = readControl(controlFile); if (!ctl.paused) writeControl(controlFile, { ...ctl, paused: true }); }
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(`${stateFile}.tmp`, JSON.stringify({ seen: [...seen, ...hits.map((h) => h.id)].slice(-SEEN_MAX) }), { mode: 0o640 });
  renameSync(`${stateFile}.tmp`, stateFile);
  const who = ok.map((h) => h.user.login).join(', ');
  return { lines: [ok.length ? `STOP: Teamwain pozastavena (${who}); znovu rozjede jen admin (bot / podepsaný příkaz pulpitu)` : `STOP: ${hits.length}× od účtu mimo trust.actors — ignorováno`], paused: ok.length > 0 };
}
