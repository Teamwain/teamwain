// Ported from <upstream> scripts/ops/lib/dispatch-sign.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the veto log and the bot part (T2l4 split of dispatch-sign.mjs): the record of vetoes, the repeat of unwritten ones, `/veto_N` and `/unveto_N` of the bot.
// Port change (T2l4): the owner's shown name is a parameter (owner-names.mjs) - the status description and the unveto record `by` carry no first name; the redaction of errors is the caller's `redact`.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { REJECT_CONTEXT } from '#core/approval/recenzent-sign.mjs';
import { readOnlyGh, statusWriter } from '#core/approval/recenzent-signer.mjs';
import { applyVeto, vetoDescription } from './veto-bot.mjs';
import { DEFAULT_OWNER_NAME } from './owner-names.mjs';

const DAY_MS = 86_400_000;
const SHA_RE = /^[0-9a-f]{40}$/;

/**
 * Evidence vet: JSONL `{ ts, since, pr, written[], unwritten[] }`. Nečitelný / ořezaný řádek = `{ pr, corrupt: true }` (číslo PR z textu, jde-li),
 * jinak `{ pr: null, corrupt: true }`; nečitelný soubor = totéž. vetoedPrs z toho udělá blok kódů (fail closed).
 * POUCENI(#1068): dřív se nečitelný řádek přeskočil — ořezaný zápis veta (plný disk) tiše odblokoval další kódy pro vetované PR. Test: dispatch-sign.test.mjs.
 */
export function readVetoLog(file, fs = { existsSync, readFileSync }) {
  if (!fs.existsSync(file)) return [];
  let text;
  try { text = String(fs.readFileSync(file, 'utf8')); } catch { return [{ pr: null, corrupt: true }]; }
  return text.split('\n').filter((l) => l.trim() !== '').map((l) => {
    try { const e = JSON.parse(l); if (e && Number.isSafeInteger(e.pr)) return e; } catch { /* níž */ }
    const m = /"pr"\s*:\s*(\d{1,9})(?!\d)/.exec(l);
    return { pr: m ? Number(m[1]) : null, corrupt: true };
  });
}
export function appendVetoLog(file, entry) {
  mkdirSync(dirname(file), { recursive: true });
  // #1271: 0640 — démon podpisu (uživatel démona, člen skupiny Dispečera přes SupplementaryGroups) log veta jen čte a blokuje podle něj kódy.
  appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o640 });
}

/**
 * PR s vetem — nový kód pro ně nevznikne ani po novém pushi (recenze #1014 bod 4). Rozhoduje POSLEDNÍ platný záznam PR v pořadí souboru:
 * veto (vč. opakování a nečitelného řádku s číslem PR) = vetované; `{ unveto: true }` (DLUH-1B-UNVETO) = odblokováno. Nečitelný řádek bez čísla = všechna PR (beze změny).
 */
export function vetoedPrs(entries) {
  const list = entries ?? [];
  if (list.some((e) => e?.corrupt && !Number.isSafeInteger(e.pr))) return { has: () => true, all: true };
  const state = new Map();
  for (const e of list) state.set(e.pr, !(e.unveto === true && !e.corrupt));
  return new Set([...state].filter(([, v]) => v).map(([pr]) => pr));
}

/** Má PR `n` v evidenci aktivní veto? (bez ohledu na blok všeho z nečitelného řádku) */
export const hasActiveVeto = (entries, n) => {
  let v = false;
  for (const e of entries ?? []) if (e?.pr === n) v = !(e.unveto === true && !e.corrupt);
  return v;
};

/** Nezapsané SHA k opakování: poslední záznam každého PR, `since` mladší 24 h. → [{ pr, since, shas }] */
export function pendingVetoes(entries, now) {
  const last = new Map();
  for (const e of entries ?? []) if (!e?.corrupt) last.set(e.pr, e);
  for (const [pr, e] of last) if (e.unveto === true) last.delete(pr); // po /unveto se opakování zastaví
  return [...last.values()].filter((e) => now.getTime() - Date.parse(e.since ?? e.ts) < DAY_MS && Array.isArray(e.unwritten) && e.unwritten.length > 0)
    .map((e) => ({ pr: e.pr, since: e.since ?? e.ts, shas: e.unwritten.filter((s) => SHA_RE.test(s)) }));
}

/**
 * Bot: `/veto_N` → applyVeto (čtení přes readOnlyGh, zápis statusWriter), záznam do vetoLog (i bez nezapsaných — blokuje další kódy).
 * `client` null (token nejde přečíst) → ⚠️ odpověď a záznam bez SHA (PR i tak dostane blok kódů).
 */
export async function botVeto({ client, n, now, state, vetoLog, append = appendVetoLog, owner = DEFAULT_OWNER_NAME }) {
  // #1068 (ŘEZ 2 bod 3): selhání zápisu evidence po zapsaném b-reject → zpráva to řekne (blok dalších kódů ani opakování nejsou jisté).
  const logged = (entry) => { try { append(vetoLog, entry); return ''; } catch { return `\n⚠️ Evidenci veta #${n} nejde zapsat — Dispečer nemusí blokovat další kódy ani opakovat zápis → předejte to správci Dispečera`; } };
  if (!client) {
    const warn = logged({ ts: now.toISOString(), since: now.toISOString(), pr: n, written: [], unwritten: [] });
    return `⚠️ Veto #${n} NEZAPSÁNO (GitHub token nejde přečíst) → vypněte vlak (vlak-off) a předejte to správci Dispečera${warn}`;
  }
  const r = await applyVeto({ gh: readOnlyGh(client), writer: statusWriter(client), state, n, now, owner });
  return `${r.reply}${logged({ ts: now.toISOString(), since: now.toISOString(), pr: n, written: r.written, unwritten: r.unwritten })}`;
}

/** Bot, každý průchod: znovu zapsat nezapsaná veta (do 24 h od `since`). Vrací odpovědi jen při úspěchu (✅) — selhání se nehlásí každou minutu. */
export async function retryVetoes({ client, now, vetoLog, owner = DEFAULT_OWNER_NAME }) {
  if (!client) return [];
  const writer = statusWriter(client);
  const replies = [];
  for (const p of pendingVetoes(readVetoLog(vetoLog), now)) {
    const written = [];
    const unwritten = [];
    for (const sha of p.shas) {
      try { await writer.post(sha, { state: 'failure', context: REJECT_CONTEXT, description: vetoDescription(now, owner, 'opakování'), target_url: `https://github.com/${client.repo}/pull/${p.pr}` }); written.push(sha); } catch { unwritten.push(sha); }
    }
    // #1068 (ŘEZ 2 bod 4): řádek jen při změně stavu — dřív každou minutu 24 h tentýž neúspěch (1 440 řádků na PR).
    if (written.length > 0 || p.shas.length === 0) appendVetoLog(vetoLog, { ts: now.toISOString(), since: p.since, pr: p.pr, written, unwritten, retry: true });
    if (unwritten.length === 0 && written.length > 0) replies.push(`✅ Veto zapsáno (opakování): #${p.pr} — kapitán nesloučí`);
  }
  return replies;
}

/**
 * Bot: `/unveto_N` → append-only řádek `{ ts, pr, unveto: true, by: 'owner-bot' }` do vetoLog. Nic se nemaže, na GitHub se nezapisuje (b-reject na starých SHA zůstává).
 * Volající ověřil `authorized`; číslo PR je z regexu. Poškozená evidence (blok všeho) zůstává i po unveto — odpověď to řekne.
 */
export function botUnveto({ n, now, vetoLog, append = appendVetoLog }) {
  const entries = readVetoLog(vetoLog);
  const all = vetoedPrs(entries).all === true;
  const note = all ? '\n⚠️ Evidence veto.jsonl má nečitelný řádek — Dispečer dál blokuje kódy všech PR → předejte to správci Dispečera' : '';
  if (!hasActiveVeto(entries, n)) return `ℹ️ #${n} nemá veto${note}`;
  try { append(vetoLog, { ts: now.toISOString(), pr: n, unveto: true, by: 'owner-bot' }); } catch { return `⚠️ Veto #${n} NEZRUŠENO (evidenci nejde zapsat) → předejte to správci Dispečera`; }
  return `↩️ Veto #${n} zrušeno — Dispečer vydá kód Recenzenta B až pro novou hlavu. Staré SHA zůstávají zablokované.${note}`;
}
