// Ported from <upstream> scripts/ops/lib/limit-ask.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T2l4): the question goes through the notify channel (`notify.send`), not a chat client; the id of the message is `ref` of the result.
// limit-ask — SAMOCHOD-7 (#983): bot Teamwain se sám zeptá na týdenní limit, když je měření staré.
// POUCENI(#983): odhad bez čerstvého měření brzdil Teamwain (10. 11. falešné 🟡) → v pracovní den v okně askAt se bot zeptá (max 1× na okno, ≤ 3/den);
// odpověď číslem přijímá jen processCommands (dispatch-control.mjs) (autorizace beze změny). Žádný LLM, žádný síťový cíl mimo kanál notify.
import { readControl, writeControl } from './dispatch-control.mjs';

export const ASK_TEXT = '📏 Kolik je týdenní limit? Odpovězte číslem (0–100), nebo /limit NN.';
const DEFAULT_ASK_AT = ['09:00', '13:00', '17:00'];
const WINDOW_MIN = 30;
const MAX_PER_DAY = 3;

/** Místní den (YYYY-MM-DD), ISO den v týdnu (1 = po) a minuty od půlnoci v časovém pásmu. */
function localParts(now, timezone) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) + 1;
  return { day: `${p.year}-${p.month}-${p.day}`, dow, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** Klíč okna (`YYYY-MM-DD@HH:MM`), ve kterém se má teď zeptat, jinak null. Nečitelný control / chybějící workWeek = null (fail closed). */
export function dueWindow({ now, control, tw }) {
  if (!control || control.corrupt || !tw?.workWeek?.days || !tw.workWeek.timezone) return null;
  let lp;
  try { lp = localParts(now, tw.workWeek.timezone); } catch { return null; }
  if (!tw.workWeek.days.includes(lp.dow)) return null;
  const last = (control.measurements ?? []).at(-1);
  const ageH = last ? (now.getTime() - Date.parse(last.ts)) / 3_600_000 : Infinity;
  if (!(ageH > (tw.askAfterH ?? 4))) return null;
  for (const hhmm of Array.isArray(tw.askAt) ? tw.askAt : DEFAULT_ASK_AT) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm));
    if (!m) continue;
    if (Math.abs(lp.minutes - (Number(m[1]) * 60 + Number(m[2]))) > WINDOW_MIN) continue;
    const key = `${lp.day}@${hhmm}`;
    if (control.askWindow === key) return null;
    return key;
  }
  return null;
}

/** Jeden průchod: když je okno a měření staré, pošle otázku a zapíše askedAt / askId / askWindow do control.json. Chyby = řádek, nikdy výjimka. `notify` = kanál z notify-channel.mjs (send → { sent, ref }). */
export async function askStep({ notify, controlFile, now, tw }) {
  const control = readControl(controlFile);
  const key = dueWindow({ now, control, tw });
  if (!key) return { asked: false };
  const sentToday = control.askWindow?.startsWith(key.slice(0, 10)) ? 1 : 0;
  if (sentToday >= MAX_PER_DAY) return { asked: false };
  try {
    if (!notify?.ok) return { asked: false, error: 'kanál notify není k dispozici' };
    const sent = await notify.send(ASK_TEXT, { silent: false });
    if (sent?.sent !== true) return { asked: false, error: String(sent?.error ?? sent?.reason ?? 'neodesláno').slice(0, 120) };
    const id = Number(sent.ref); // the adapter returns the id of the message as a string (`ref`); the answer is matched by it (dispatch-control › isAnswer)
    writeControl(controlFile, { ...control, askedAt: now.toISOString(), askId: Number.isInteger(id) ? id : null, askWindow: key });
    return { asked: true, window: key };
  } catch (err) { return { asked: false, error: String(err?.message ?? err).slice(0, 120) }; }
}
